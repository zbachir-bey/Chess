// Dernière partie ouverte : gardée dans le navigateur pour la retrouver après un rechargement.
import { Chess } from 'chess.js';
import { uciOf } from './classify.js';

const KEY = 'chess.session';

export function packSession({ pgn, depth, ply, flipped, variation, line }) {
  const s = { v: 1, pgn, depth, ply, flipped: !!flipped };
  if (variation && line === variation) {
    const { before, branchPly } = variation;
    s.variation = { fen: variation.fens[0], ucis: variation.moves.map(uciOf), before, branchPly };
  }
  return s;
}

// Reconstruit une variante enregistrée, ou null si elle est illisible.
export function unpackVariation(v, headers) {
  try {
    const c = new Chess(v.fen);
    const moves = v.ucis.map((u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }));
    if (!Number.isInteger(v.branchPly) || !Array.isArray(v.before.fens) || !Array.isArray(v.before.ucis)) return null;
    return {
      isVariation: true,
      headers: { ...headers, Result: '*' },
      moves,
      fens: [v.fen, ...moves.map((m) => m.after)],
      evals: [],
      results: [],
      before: v.before,
      branchPly: v.branchPly,
      run: 0,
      lastBy: 'script',
    };
  } catch {
    return null;
  }
}

// Chaque onglet retrouve sa propre partie (sessionStorage) ; une nouvelle visite retrouve la dernière.
const stores = () => [() => sessionStorage, () => localStorage];

export function saveSession(s) {
  const text = JSON.stringify(s);
  for (const get of stores()) {
    try {
      get().setItem(KEY, text);
    } catch {}
  }
}

export function loadSession() {
  for (const get of stores()) {
    try {
      const s = JSON.parse(get().getItem(KEY));
      if (s && s.v === 1 && typeof s.pgn === 'string') return s;
    } catch {}
  }
  return null;
}
