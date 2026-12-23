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

export const eloOf = (game, color) => {
  const h = game.headers || {};
  const v = Number(color === 'w' ? h.WhiteElo : h.BlackElo);
  return isFinite(v) && v > 0 ? v : undefined;
};

// Recherche brute d'une position (fin de partie gérée sans moteur). Les résultats sont gardés en
// cache, y compris d'une visite à l'autre (IndexedDB) : multipv = 2 donne aussi la 2e meilleure ligne.
// pos : { fen, replay, threefold } (voir positionAt).
// ask : { engine, priority, stopped, nodes }, la demande faite au moteur (voir runAnalysis).
async function rawEval(ask, pos, depth, multipv = 1) {
  const { fen } = pos;
  const c = new Chess(fen);
  let rec = null;
  if (c.isCheckmate()) rec = { cp: c.turn() === 'w' ? -10000 : 10000, best: null, pv: [], depth: 0 };
  else if (c.isDraw() || c.isStalemate() || pos.threefold) rec = { cp: 0, best: null, pv: [], depth: 0 };
  if (rec) return multipv > 1 ? { ...rec, alt: null } : rec;
  const key = cacheKey(fen, depth, multipv, pos.replay, ask.nodes);
  const hit = await cacheGet(key);
  if (hit) return hit;
  return search(ask, key, [fen, depth, multipv, pos.replay]);
}

// Évalue la position i d'une partie, pour un usage hors de l'analyse affichée (exercices). Une recherche
// interrompue par l'analyse d'une autre partie est relancée. Renvoie null si l'appelant s'est arrêté.
export async function evaluateAt(engine, game, i, { depth, multipv = 1, nodes, priority = 0, stopped = () => false }) {
  const line = fullLine(game);
  const ask = { engine, stopped, nodes, priority };
  while (!stopped()) {
    const rec = await rawEval(ask, positionAt(line, line.offset + i), depth, multipv);
    if (!rec.stale) return rec;
  }
  return null;
}

// Recherches en cours, par moteur : deux demandes de la même position partagent la même recherche.
const running = new WeakMap();

function search({ engine, priority = 0, stopped, nodes }, key, args) {
  if (!running.has(engine)) running.set(engine, new Map());
  const jobs = running.get(engine);
  const same = jobs.get(key);
  if (same && same.epoch === engine.epoch) {
    same.askers.push(stopped);
    same.opts.priority = Math.min(same.opts.priority, priority);
    return same.promise;
  }
  const askers = [stopped];
  const opts = { priority, nodes, unwanted: () => askers.every((s) => s()) };
  const promise = engine.evaluate(...args, opts).then((rec) => {
    if (!rec.stale) cachePut(key, rec); // une recherche interrompue n'est jamais mémorisée
    return rec;
  });
  const job = { promise, askers, opts, epoch: engine.epoch };
  const done = () => jobs.get(key) === job && jobs.delete(key);
  promise.then(done, done);
  jobs.set(key, job);
  return promise;
}

// Évaluation d'une position = valeur de la position obtenue après le meilleur coup du moteur.
// Les évaluations "avant" et "après" un coup sont ainsi comparables (même type de recherche),
// et un coup identique au meilleur coup n'est jamais pénalisé par le bruit de la recherche.
async function evalPos(ask, line, i, depth) {
  const fen = line.fens[i];
  const raw = await rawEval(ask, positionAt(line, i), depth);
  if (raw.stale || !raw.best) return { ...raw, rawCp: raw.cp };
  const c = new Chess(fen);
  c.move({ from: raw.best.slice(0, 2), to: raw.best.slice(2, 4), promotion: raw.best.length > 4 ? raw.best[4] : undefined });
  const h = historyAt([...line.fens.slice(0, i + 1), c.fen()], [...line.ucis.slice(0, i), raw.best], i + 1);
  const child = await rawEval(ask, { fen: c.fen(), replay: h.replay, threefold: h.count >= 3 }, depth);
  return { ...raw, cp: child.cp, rawCp: raw.cp, stale: raw.stale || child.stale };
}

// Meilleure et deuxième meilleure ligne d'une position, en % de chances de gain du joueur au trait.
async function altOf(ask, line, i, depth, elo) {
  const fen = line.fens[i];
  const rec = await rawEval(ask, positionAt(line, i), depth, 2);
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

// Plafond des revérifications : sans lui, une seule position compliquée peut coûter autant que toute
// la partie. Les recherches à la profondeur choisie par l'utilisateur ne sont jamais plafonnées.
const RECHECK_NODES = 1000000;
const needsRecheck = (cls, depth) => (cls === 'mistake' || cls === 'blunder' || cls === 'miss') && depth < 22;
const deeper = (depth) => Math.min(depth + 4, 22);

// 2e meilleure ligne de la position i, pour un coup joué qui pourrait être Très bon ou Brillant.
// Un sondage rapide à faible profondeur écarte les coups ordinaires sans payer une recherche complète.
async function altFor(ask, line, i, depth, elo, played, r) {
  const sac = r.sacrifice <= -RULES.sacrificeMaterial && r.ma >= RULES.brilliantMinAfter;
  if (!sac) {
    const probe = await altOf(ask, line, i, Math.max(8, depth - 4), elo);
    if (!probe || probe.top !== played || probe.best - probe.second < 0.6 * greatGap(elo)) return null;
  }
  return altOf(ask, line, i, depth, elo);
}

// Lance d'avance toutes les recherches de la partie, pour occuper tous les moteurs. Rien n'est noté
// ici : runAnalysis fait les mêmes demandes dans l'ordre et trouve les résultats prêts. Une recherche
// lancée pour rien coûte un peu de temps, jamais une note fausse.
function prefetch(game, line, depth, askAt) {
  const quiet = (p) => p.catch(() => null); // l'erreur éventuelle remonte par runAnalysis
  const at = game.fens.map((_, i) => quiet(evalPos(askAt(i), line, line.offset + i, depth)));
  game.moves.forEach(async (move, k) => {
    const [e0, e1] = await Promise.all([at[k], at[k + 1]]);
    const ask = askAt(k + 1);
    if (!e0 || !e1 || e0.stale || e1.stale || ask.stopped()) return;
    const elo = eloOf(game, move.color);
    const r = classifyMove(move, e0, { cp: e1.rawCp, pv: e1.pv }, { elo, book: bookLookup(game.fens[k + 1]), prevFen: game.fens[k - 1] });
    if (r.wantsAlt) quiet(altFor(ask, line, line.offset + k, depth, elo, uciOf(move), r));
    if (needsRecheck(r.cls, depth)) for (const i of [k, k + 1]) quiet(evalPos({ ...ask, nodes: RECHECK_NODES }, line, line.offset + i, deeper(depth)));
  });
}

// Analyse toutes les positions de la partie. Les recherches se font en parallèle, mais les notes
// tombent dans l'ordre : elles arrivent au fur et à mesure (onStep) et l'interface les affiche sans
// attendre la fin. urgent : passe devant une analyse déjà en cours (variante jouée par l'utilisateur).
export async function runAnalysis(game, engine, depth, { onStep, shouldStop, urgent = false } = {}) {
  const stopped = () => !!(shouldStop && shouldStop());
  await loadBook();
  if (stopped()) return false;
  const line = fullLine(game);
  const askAt = (i) => ({ engine, stopped, priority: urgent ? i - 100000 : i });
  prefetch(game, line, depth, askAt);
  let opening = null; // dernier nom d'ouverture rencontré
  for (let i = 0; i < game.fens.length; i++) {
    if (stopped()) return false;
    const ask = askAt(i);
    const ev = await evalPos(ask, line, line.offset + i, depth);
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
      const opts = { elo, book, prevLoss, recapture, prevFen: game.fens[i - 2] };

      let r = classifyMove(move, game.evals[i - 1], { cp: ev.rawCp, pv: ev.pv }, opts);

      // Très bon coup / Brillant : il faut connaître la 2e meilleure ligne.
      if (r.wantsAlt) {
        const alt = await altFor(ask, line, line.offset + i - 1, depth, elo, played, r);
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
      if (needsRecheck(r.cls, depth)) {
        const deep = deeper(depth);
        const deepAsk = { ...ask, nodes: RECHECK_NODES };
        const d0 = await evalPos(deepAsk, line, line.offset + i - 1, deep);
        const d1 = await evalPos(deepAsk, line, line.offset + i, deep);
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
