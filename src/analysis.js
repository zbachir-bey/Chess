import { Chess } from 'chess.js';
import { classifyMove } from './classify.js';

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
  return `${get('White')} - ${get('Black')} (${get('Result')}, ${get('Date')})`;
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

const cache = new Map();

// Recherche brute d'une position (fin de partie gérée sans moteur).
async function rawEval(engine, fen, depth) {
  const key = depth + '|' + fen;
  if (cache.has(key)) return cache.get(key);
  const c = new Chess(fen);
  let rec;
  if (c.isCheckmate()) rec = { cp: c.turn() === 'w' ? -10000 : 10000, best: null, pv: [], depth: 0 };
  else if (c.isDraw() || c.isStalemate()) rec = { cp: 0, best: null, pv: [], depth: 0 };
  else rec = await engine.evaluate(fen, depth);
  cache.set(key, rec);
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
  return { ...raw, cp: child.cp, rawCp: raw.cp };
}

// Analyse toutes les positions de la partie, une par une.
export async function runAnalysis(game, engine, depth, { onStep, shouldStop } = {}) {
  for (let i = 0; i < game.fens.length; i++) {
    if (shouldStop && shouldStop()) return false;
    const ev = await evalPos(engine, game.fens[i], depth);
    // La ligne a pu changer pendant la recherche : on ne garde pas un résultat périmé.
    if (shouldStop && shouldStop()) return false;
    game.evals[i] = ev;
    if (i > 0) {
      const move = game.moves[i - 1];
      let r = classifyMove(move, game.evals[i - 1], { cp: game.evals[i].rawCp, pv: game.evals[i].pv });
      // Seconde vérification : une erreur ou une gaffe détectée à faible profondeur est souvent un
      // faux positif. On la recalcule plus profondément avant de la confirmer (ou de l'annuler).
      if ((r.cls === 'mistake' || r.cls === 'blunder') && depth < 22) {
        const deep = Math.min(depth + 4, 22);
        const d0 = await evalPos(engine, game.fens[i - 1], deep);
        const d1 = await evalPos(engine, game.fens[i], deep);
        if (shouldStop && shouldStop()) return false;
        r = classifyMove(move, d0, { cp: d1.rawCp, pv: d1.pv });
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
