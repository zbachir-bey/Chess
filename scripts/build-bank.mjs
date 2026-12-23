// Génère src/training/bank-data.js : un extrait de la base de problèmes de Lichess (licence CC0),
// rangé par motif et par niveau.
// Usage : node scripts/build-bank.mjs <lichess_db_puzzle.csv>
//   Fichier : https://database.lichess.org/lichess_db_puzzle.csv.zst (à décompresser ; le début suffit,
//   les problèmes n'y sont pas classés)
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Chess } from 'chess.js';
import { BANK_LEVELS, BANK_TYPES } from '../src/training/bank.js';

const file = process.argv[2];
if (!file) {
  console.error('Usage : node scripts/build-bank.mjs <lichess_db_puzzle.csv>');
  process.exit(1);
}
const PER_CELL = 120; // problèmes par motif et par niveau
const THEMES = {
  mate: ['mateIn1', 'mateIn2', 'mateIn3'],
  fork: ['fork'],
  capture: ['hangingPiece'],
  tactic: ['pin', 'skewer', 'discoveredAttack', 'deflection', 'trappedPiece'],
};
const cells = Object.fromEntries(BANK_TYPES.map((t) => [t, BANK_LEVELS.map(() => [])]));
const full = () => BANK_TYPES.every((t) => cells[t].every((c) => c.length >= PER_CELL));

const move = (c, u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

for await (const row of createInterface({ input: createReadStream(file) })) {
  if (full()) break;
  const [id, fen, moves, rating, deviation, popularity, plays, themes] = row.split(',');
  if (!themes || Number(deviation) > 90 || Number(popularity) < 90 || Number(plays) < 500) continue;
  const level = BANK_LEVELS.findIndex((max) => Number(rating) < max);
  if (level < 0) continue;
  const tags = themes.split(' ');
  // Un seul motif par problème : deux motifs à la fois brouilleraient l'entraînement ciblé.
  const types = BANK_TYPES.filter((t) => THEMES[t].some((x) => tags.includes(x)));
  if (types.length !== 1 || cells[types[0]][level].length >= PER_CELL) continue;
  const line = moves.split(' ');
  if (line.length > 6) continue; // trois coups à trouver au plus
  try {
    const c = new Chess(fen);
    for (const u of line) move(c, u);
  } catch {
    continue;
  }
  cells[types[0]][level].push([id, fen.split(' ').slice(0, 4).join(' '), line.join(' '), rating].join('|'));
}

for (const t of BANK_TYPES) console.log(t.padEnd(8), cells[t].map((c) => c.length).join(' '));
const data = Object.fromEntries(BANK_TYPES.map((t) => [t, cells[t].map((c) => c.join('\n'))]));
writeFileSync(
  new URL('../src/training/bank-data.js', import.meta.url),
  `// Généré par scripts/build-bank.mjs. Problèmes de https://database.lichess.org (licence CC0).\nexport default ${JSON.stringify(data)};\n`,
);
