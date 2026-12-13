import { Chess } from 'chess.js';
import { classifyMove, winPct, RULES, greatGap } from './classify.js';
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
async function rawEval(engine, fen, depth, multipv = 1) {
  const c = new Chess(fen);
  let rec = null;
  if (c.isCheckmate()) rec = { cp: c.turn() === 'w' ? -10000 : 10000, best: null, pv: [], depth: 0 };
  else if (c.isDraw() || c.isStalemate()) rec = { cp: 0, best: null, pv: [], depth: 0 };
  if (rec) return multipv > 1 ? { ...rec, alt: null } : rec;
  const key = cacheKey(fen, depth, multipv);
  const hit = await cacheGet(key);
  if (hit) return hit;
  rec = await engine.evaluate(fen, depth, multipv);
  if (!rec.stale) cachePut(key, rec); // une recherche interrompue n'est jamais mémorisée
  return rec;
}

// Évaluation d'une position = valeur de la position obtenue après le meilleur coup du moteur.
// Les évaluations "avant" et "après" un coup sont ainsi comparables (même type de recherche),
// et un coup identique au meilleur coup n'est jamais pénalisé par le bruit de la recherche.
async function evalPos(engine, fen, depth) {
  const raw = await rawEval(engine, fen, depth);
  if (!raw.best) return { ...raw, rawCp: raw.cp };
  const c = new Chess(fen);
  c.move({ from: raw.best.slice(0, 2), to: raw.best.slice(2, 4), promotion: raw.best.length > 4 ? raw.best[4] : undefined });
  const child = await rawEval(engine, c.fen(), depth);
  return { ...raw, cp: child.cp, rawCp: raw.cp, stale: raw.stale || child.stale };
}

// Meilleure et deuxième meilleure ligne d'une position, en % de chances de gain du joueur au trait.
async function altOf(engine, fen, depth, elo) {
  const rec = await rawEval(engine, fen, depth, 2);
  if (rec.stale || !rec.alt) return null;
  const white = fen.split(' ')[1] !== 'b';
  const side = (cp) => (white ? winPct(cp, elo) : 100 - winPct(cp, elo));
  return { best: side(rec.cp), second: side(rec.alt.cp), top: rec.best };
}

// Analyse toutes les positions de la partie, une par une, dans l'ordre : les résultats arrivent au
// fur et à mesure (onStep) et l'interface les affiche sans attendre la fin.
export async function runAnalysis(game, engine, depth, { onStep, shouldStop } = {}) {
  const stopped = () => !!(shouldStop && shouldStop());
  await loadBook();
  let opening = null; // dernier nom d'ouverture rencontré
  for (let i = 0; i < game.fens.length; i++) {
    if (stopped()) return false;
    const ev = await evalPos(engine, game.fens[i], depth);
    // La ligne a pu changer pendant la recherche : on ne garde pas un résultat périmé.
    if (stopped() || ev.stale) return false;
    game.evals[i] = ev;
    if (i > 0) {
      const move = game.moves[i - 1];
      const played = move.from + move.to + (move.promotion || '');
      const elo = eloOf(game, move.color);
      const hit = bookLookup(game.fens[i]);
      if (hit && hit.name) opening = hit;
      const book = hit ? { eco: hit.eco || (opening && opening.eco) || null, name: hit.name || (opening && opening.name) || null } : null;
      const prevLoss = i >= 2 && game.results[i - 2] ? game.results[i - 2].loss : 0;
      const opts = { elo, book, prevLoss };

      let r = classifyMove(move, game.evals[i - 1], { cp: ev.rawCp, pv: ev.pv }, opts);

      // Très bon coup / Brillant : il faut connaître la 2e meilleure ligne. Un sondage rapide à
      // faible profondeur écarte les coups ordinaires sans payer une recherche complète.
      if (r.wantsAlt) {
        const sac = r.sacrifice <= -RULES.sacrificeMaterial && r.ma >= RULES.brilliantMinAfter;
        let alt = null;
        if (sac) {
          alt = await altOf(engine, game.fens[i - 1], depth, elo);
        } else {
          const probe = await altOf(engine, game.fens[i - 1], Math.max(8, depth - 4), elo);
          if (probe && probe.top === played && probe.best - probe.second >= 0.6 * greatGap(elo)) {
            alt = await altOf(engine, game.fens[i - 1], depth, elo);
          }
        }
        if (stopped()) return false;
        if (alt && alt.top === played) r = classifyMove(move, game.evals[i - 1], { cp: ev.rawCp, pv: ev.pv }, { ...opts, alt });
      }

      // Seconde vérification : une erreur, une gaffe ou une occasion manquée détectée à faible
      // profondeur est souvent un faux positif. On la recalcule plus profondément avant de la
      // confirmer (ou de l'annuler).
      if ((r.cls === 'mistake' || r.cls === 'blunder' || r.cls === 'miss') && depth < 22) {
        const deep = Math.min(depth + 4, 22);
        const d0 = await evalPos(engine, game.fens[i - 1], deep);
        const d1 = await evalPos(engine, game.fens[i], deep);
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
