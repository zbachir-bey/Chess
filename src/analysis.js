import { Chess } from 'chess.js';
import { classifyMove, winPct, RULES, greatGap, losesMaterial, uciOf } from './classify.js';
import { historyAt } from './history.js';
import { cacheKey, cacheGet, cachePut } from './evalcache.js';
import { loadBook, bookLookup } from './book.js';

// Découpe un fichier PGN contenant plusieurs parties (export Chess.com / Lichess).
export function splitPgn(text) {
  return text
    .replace(/\r/g, '')
    .split(/\n\s*\n(?=\[Event )/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function pgnMeta(pgn) {
  const get = (k) => (pgn.match(new RegExp(`\\[${k} "([^"]*)"\\]`)) || [])[1] || '?';
  const name = (side) => {
    const elo = get(side + 'Elo');
    return get(side) + (elo !== '?' ? ` (${elo})` : '');
  };
  return `${name('White')} - ${name('Black')} · ${get('Result')} · ${get('Date')}`;
}

export function parsePgn(pgn) {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const moves = chess.history({ verbose: true });
  if (!moves.length) throw new Error('Aucun coup trouvé dans ce PGN.');
  return {
    headers: chess.header(),
    moves,
    fens: [moves[0].before, ...moves.map((m) => m.after)],
    evals: [],
    results: [],
  };
}

const eloOf = (game, color) => {
  const h = game.headers || {};
  const v = Number(color === 'w' ? h.WhiteElo : h.BlackElo);
  return isFinite(v) && v > 0 ? v : undefined;
};

// Recherche brute d'une position (fin de partie gérée sans moteur). Les résultats sont gardés en
// cache, y compris d'une visite à l'autre (IndexedDB) : multipv = 2 donne aussi la 2e meilleure ligne.
// pos : { fen, replay, threefold } (voir positionAt).
async function rawEval(engine, pos, depth, multipv = 1) {
  const { fen } = pos;
  const c = new Chess(fen);
  let rec = null;
  if (c.isCheckmate()) rec = { cp: c.turn() === 'w' ? -10000 : 10000, best: null, pv: [], depth: 0 };
  else if (c.isDraw() || c.isStalemate() || pos.threefold) rec = { cp: 0, best: null, pv: [], depth: 0 };
  if (rec) return multipv > 1 ? { ...rec, alt: null } : rec;
  const key = cacheKey(fen, depth, multipv, pos.replay);
  const hit = await cacheGet(key);
  if (hit) return hit;
  rec = await engine.evaluate(fen, depth, multipv, pos.replay);
  if (!rec.stale) cachePut(key, rec); // une recherche interrompue n'est jamais mémorisée
  return rec;
}

// Évaluation d'une position = valeur de la position obtenue après le meilleur coup du moteur.
// Les évaluations "avant" et "après" un coup sont ainsi comparables (même type de recherche),
// et un coup identique au meilleur coup n'est jamais pénalisé par le bruit de la recherche.
async function evalPos(engine, line, i, depth) {
  const fen = line.fens[i];
  const raw = await rawEval(engine, positionAt(line, i), depth);
  if (!raw.best) return { ...raw, rawCp: raw.cp };
  const c = new Chess(fen);
  c.move({ from: raw.best.slice(0, 2), to: raw.best.slice(2, 4), promotion: raw.best.length > 4 ? raw.best[4] : undefined });
  const h = historyAt([...line.fens.slice(0, i + 1), c.fen()], [...line.ucis.slice(0, i), raw.best], i + 1);
  const child = await rawEval(engine, { fen: c.fen(), replay: h.replay, threefold: h.count >= 3 }, depth);
  return { ...raw, cp: child.cp, rawCp: raw.cp, stale: raw.stale || child.stale };
}

// Meilleure et deuxième meilleure ligne d'une position, en % de chances de gain du joueur au trait.
async function altOf(engine, line, i, depth, elo) {
  const fen = line.fens[i];
  const rec = await rawEval(engine, positionAt(line, i), depth, 2);
  if (rec.stale || !rec.alt) return null;
  const white = fen.split(' ')[1] !== 'b';
  const side = (cp) => (white ? winPct(cp, elo) : 100 - winPct(cp, elo));
  const mates = (cp) => (white ? cp : -cp) >= 9000;
  return { bestMates: mates(rec.cp), secondMates: mates(rec.alt.cp), best: side(rec.cp), second: side(rec.alt.cp), top: rec.best, pvBest: rec.pv, pvSecond: rec.alt.pv };
}

// La ligne analysée, précédée des coups de la partie quand c'est une variante : c'est elle qui
// permet de compter les répétitions. `offset` est l'indice de game.fens[0] dans la ligne complète.
function fullLine(game) {
  const before = game.before || { fens: [], ucis: [] };
  const h = game.headers || {};
  return {
    fens: [...before.fens, ...game.fens],
    ucis: [...before.ucis, ...game.moves.map(uciOf)],
    offset: before.fens.length,
    decisive: h.Result === '1-0' || h.Result === '0-1',
  };
}

// Triple répétition : nulle si la partie s'arrête là sans vainqueur. Si elle a continué, personne n'a
// réclamé la nulle : la position se juge normalement.
function positionAt(line, i) {
  const { count, replay } = historyAt(line.fens, line.ucis, i);
  return { fen: line.fens[i], replay, threefold: count >= 3 && i === line.fens.length - 1 && !line.decisive };
}

// Analyse toutes les positions de la partie, une par une, dans l'ordre : les résultats arrivent au
// fur et à mesure (onStep) et l'interface les affiche sans attendre la fin.
export async function runAnalysis(game, engine, depth, { onStep, shouldStop } = {}) {
  const stopped = () => !!(shouldStop && shouldStop());
  await loadBook();
  const line = fullLine(game);
  let opening = null; // dernier nom d'ouverture rencontré
  for (let i = 0; i < game.fens.length; i++) {
    if (stopped()) return false;
    const ev = await evalPos(engine, line, line.offset + i, depth);
    // La ligne a pu changer pendant la recherche : on ne garde pas un résultat périmé.
    if (stopped() || ev.stale) return false;
    game.evals[i] = ev;
    if (i > 0) {
      const move = game.moves[i - 1];
      const played = uciOf(move);
      const elo = eloOf(game, move.color);
      const hit = bookLookup(game.fens[i]);
      if (hit && hit.name) opening = hit;
      const book = hit ? { eco: hit.eco || (opening && opening.eco) || null, name: hit.name || (opening && opening.name) || null } : null;
      const prevLoss = i >= 2 && game.results[i - 2] ? game.results[i - 2].loss : 0;
      const last = game.moves[i - 2];
      const recapture = !!(last && last.captured && move.captured && last.to === move.to);
      const opts = { elo, book, prevLoss, recapture };

      let r = classifyMove(move, game.evals[i - 1], { cp: ev.rawCp, pv: ev.pv }, opts);

      // Très bon coup / Brillant : il faut connaître la 2e meilleure ligne. Un sondage rapide à
      // faible profondeur écarte les coups ordinaires sans payer une recherche complète.
      if (r.wantsAlt) {
        const sac = r.sacrifice <= -RULES.sacrificeMaterial && r.ma >= RULES.brilliantMinAfter;
        let alt = null;
        if (sac) {
          alt = await altOf(engine, line, line.offset + i - 1, depth, elo);
        } else {
          const probe = await altOf(engine, line, line.offset + i - 1, Math.max(8, depth - 4), elo);
          if (probe && probe.top === played && probe.best - probe.second >= 0.6 * greatGap(elo)) {
            alt = await altOf(engine, line, line.offset + i - 1, depth, elo);
          }
        }
        if (stopped()) return false;
        if (alt) {
          // `other` : la meilleure suite sans le coup joué. Si elle perd aussi du matériel, la perte
          // était forcée et le coup joué n'est pas un sacrifice.
          const isTop = alt.top === played;
          const other = { win: isTop ? alt.second : alt.best, mates: isTop ? alt.secondMates : alt.bestMates, losesMaterial: losesMaterial(game.fens[i - 1], isTop ? alt.pvSecond : alt.pvBest, move.color) };
          r = classifyMove(move, game.evals[i - 1], { cp: ev.rawCp, pv: ev.pv }, { ...opts, other, gap: isTop ? alt.best - alt.second : null });
        }
      }

      // Seconde vérification : une erreur, une gaffe ou une occasion manquée détectée à faible
      // profondeur est souvent un faux positif. On la recalcule plus profondément avant de la
      // confirmer (ou de l'annuler).
      if ((r.cls === 'mistake' || r.cls === 'blunder' || r.cls === 'miss') && depth < 22) {
        const deep = Math.min(depth + 4, 22);
        const d0 = await evalPos(engine, line, line.offset + i - 1, deep);
        const d1 = await evalPos(engine, line, line.offset + i, deep);
        if (stopped() || d0.stale || d1.stale) return false;
        r = classifyMove(move, d0, { cp: d1.rawCp, pv: d1.pv }, opts);
        r.deepDepth = deep;
        game.evals[i - 1] = d0;
        game.evals[i] = d1;
      }
      game.results[i - 1] = r;
    }
    if (onStep) onStep(i);
  }
  return true;
}
