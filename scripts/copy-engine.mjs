// Prépare le moteur Stockfish (version légère, mono-thread) :
//  1. copie les fichiers dans public/stockfish (chargement normal en Worker via http)
//  2. génère src/engine-data.js : le même moteur encodé en base64, utilisé par
//     src/engine-embedded.js en secours et dans la version "fichier unique" (file://).
import { copyFileSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules', 'stockfish', 'bin');
const to = join(root, 'public', 'stockfish');
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];

mkdirSync(to, { recursive: true });
for (const f of files) {
  const src = join(from, f);
  if (!existsSync(src)) {
    console.error(`Fichier manquant : ${src} (lance d'abord "npm install")`);
    process.exit(1);
  }
  copyFileSync(src, join(to, f));
}

const b64 = (f) => readFileSync(join(from, f)).toString('base64');
const out =
  '// Fichier généré par scripts/copy-engine.mjs : ne pas modifier à la main.\n' +
  '// Stockfish 19 (version légère, mono-thread) encodé en base64.\n' +
  `export const JS = '${b64(files[0])}';\n` +
  `export const WASM = '${b64(files[1])}';\n`;
writeFileSync(join(root, 'src', 'engine-data.js'), out);
console.log('Moteur Stockfish copie dans public/stockfish et embarque dans src/engine-data.js');
