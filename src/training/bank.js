// Problèmes de la base Lichess (CC0), pour travailler un motif sur des positions inconnues : revoir sa
// propre partie teste surtout la mémoire.
import { Chess } from 'chess.js';
import { uciMove } from '../facts.js';

export const BANK_TYPES = ['mate', 'fork', 'capture', 'tactic'];
export const BANK_LEVELS = [900, 1200, 1500, 1800, 2100]; // classement Lichess maximal de chaque niveau

let loading = null;
// Chargée à la demande, hors du paquet principal. Sans elle, les séances se font avec les seules parties.
export function loadBank() {
  if (!loading) loading = import('./bank-data.js').then((m) => m.default, () => ((loading = null), null));
  return loading;
}

// Une ligne de la base -> un exercice. La base donne la position avant le coup adverse.
export function toExercise(row, type, level) {
  const [code, fen, moves, rating] = row.split('|');
  const [first, ...line] = moves.split(' ');
  const c = new Chess(`${fen} 0 1`);
  c.move(uciMove(first));
  return { id: `lichess:${code}`, type: 'bank', motif: type, gameId: null, fen: c.fen(), last: first, answers: [line[0]], line, pv: line, level, rating: Number(rating), motifs: [] };
}

// Choisit `n` problèmes jamais faits, en alternant les motifs demandés (du plus utile au moins utile).
export function pickBank(bank, { types, level, n, seen }) {
  const out = [];
  if (!bank) return out;
  const order = [...new Set([...types.slice(0, 2), ...(types.length ? [] : ['capture', 'fork'])])];
  const queues = order.map((t) => {
    // Niveau visé, puis les voisins quand il est épuisé.
    const levels = [1, 2, 3, 4, 5].sort((a, b) => Math.abs(a - level) - Math.abs(b - level) || a - b);
    return levels.flatMap((l) => bank[t][l - 1].split('\n').filter((r) => r && !seen.has(`lichess:${r.split('|')[0]}`)).slice(0, n).map((r) => [r, t, l]));
  });
  for (let k = 0; out.length < n && queues.some((q) => q.length > k); k++) {
    for (const q of queues) if (q[k] && out.length < n) out.push(toExercise(...q[k]));
  }
  return out;
}
