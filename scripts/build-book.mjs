// Génère src/book-data.js : la liste des positions d'ouverture connues ("Théorie"), à partir de la
// base libre lichess-org/chess-openings (licence CC0).
// Usage : node scripts/build-book.mjs <dossier contenant a.tsv ... e.tsv>
//   git clone --depth 1 https://github.com/lichess-org/chess-openings /tmp/openings
//   node scripts/build-book.mjs /tmp/openings
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { epdKey, hashKey } from '../src/book-hash.js';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage : node scripts/build-book.mjs <dossier des fichiers a.tsv ... e.tsv>');
  process.exit(1);
}

const keys = new Set();
const names = new Map(); // hash -> { eco, name, plies } (on garde la ligne la plus longue)
let lines = 0;

for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const p = join(dir, f + '.tsv');
  if (!existsSync(p)) continue;
  const rows = readFileSync(p, 'utf8').split('\n').slice(1).filter(Boolean);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    if (!pgn) continue;
    // Les "mats du berger" et "mats de l'imbécile" figurent dans la base mais ne sont pas de la théorie.
    if (/Fool's Mate|Scholar's Mate/i.test(name)) continue;
    const c = new Chess();
    try {
      c.loadPgn(pgn);
    } catch {
      continue;
    }
    lines++;
    const hist = c.history({ verbose: true });
    let last = null;
    for (const m of hist) {
      last = hashKey(epdKey(m.after));
      keys.add(last);
    }
    if (last != null) {
      const cur = names.get(last);
      if (!cur || hist.length > cur.plies) names.set(last, { eco, name, plies: hist.length });
    }
  }
}

const sorted = Uint32Array.from([...keys].sort((a, b) => a - b));
const b64 = Buffer.from(sorted.buffer, sorted.byteOffset, sorted.byteLength).toString('base64');
const nameLines = [...names.entries()].map(([h, v]) => `${h.toString(36)}|${v.eco}|${v.name}`).join('\n');

const out =
  '// Fichier généré par scripts/build-book.mjs : ne pas modifier à la main.\n' +
  '// Source : lichess-org/chess-openings (CC0). Positions d\'ouverture connues (empreintes 32 bits).\n' +
  `export const KEYS = '${b64}';\n` +
  `export const NAMES = ${JSON.stringify(nameLines)};\n`;
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'book-data.js'), out);
console.log(`${lines} lignes d'ouverture, ${keys.size} positions, ${names.size} noms`);
