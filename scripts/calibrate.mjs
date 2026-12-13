// Compare les notes du site avec celles de Chess.com sur une partie, coup par coup.
//
//   npm run calibrate -- partie.pgn notes.txt [profondeur]
//
// notes.txt : une ligne par coup noté par Chess.com, "<demi-coup> <note>" (le demi-coup 1 est le
// premier coup des Blancs, 2 le premier des Noirs, etc.). Les lignes vides et celles qui commencent
// par # sont ignorées. Exemple :
//   16 brilliant
//   17 best
//   24 mistake
//   25 blunder
// Notes acceptées (anglais ou français) : brilliant/brillant, great/très bon coup, best/meilleur,
// excellent, good/bon, book/théorie, inaccuracy/imprécision, mistake/erreur, miss/occasion manquée,
// blunder/gaffe.
// Les coups absents de notes.txt ne sont pas comparés, mais le site signale ceux qu'il note
// Brillant, Très bon coup, Occasion manquée, Erreur ou Gaffe sans que Chess.com le fasse.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { parsePgn, runAnalysis } from '../src/analysis.js';
import { searchPosition } from '../src/uci.js';
import { summarize, CLASSES, CLASS_ORDER } from '../src/classify.js';

const [pgnFile, notesFile, depthArg] = process.argv.slice(2);
if (!pgnFile || !notesFile) {
  console.error('Usage : npm run calibrate -- partie.pgn notes.txt [profondeur]');
  process.exit(1);
}

const ALIASES = {
  brilliant: 'brilliant', brillant: 'brilliant',
  great: 'great', 'très bon coup': 'great', 'tres bon coup': 'great', 'très bon': 'great',
  best: 'best', meilleur: 'best', 'meilleur coup': 'best',
  excellent: 'excellent',
  good: 'good', bon: 'good', 'bon coup': 'good',
  book: 'book', théorie: 'book', theorie: 'book',
  inaccuracy: 'inaccuracy', imprécision: 'inaccuracy', imprecision: 'inaccuracy',
  mistake: 'mistake', erreur: 'mistake',
  miss: 'miss', 'occasion manquée': 'miss', 'occasion manquee': 'miss',
  blunder: 'blunder', gaffe: 'blunder',
};

const expected = new Map();
for (const raw of readFileSync(notesFile, 'utf8').split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const m = line.match(/^(\d+)\s+(.+)$/);
  const cls = m && ALIASES[m[2].trim().toLowerCase()];
  if (!cls) {
    console.error(`Ligne ignorée (incomprise) : « ${line} »`);
    continue;
  }
  expected.set(Number(m[1]), cls);
}

const require = createRequire(import.meta.url);
const listeners = new Set();
const sf = require('stockfish')('lite-single', (l) => {
  for (const f of [...listeners]) f(l);
});
const engine = {
  evaluate: (fen, depth, multipv = 1) =>
    searchPosition(
      (c) => sf.processCommand(c),
      (f) => {
        listeners.add(f);
        return () => listeners.delete(f);
      },
      fen,
      depth,
      multipv,
    ),
};
sf.processCommand('uci');

const game = parsePgn(readFileSync(pgnFile, 'utf8'));
const depth = Number(depthArg || 14);
console.log(`${game.moves.length} demi-coups, profondeur ${depth}, ${expected.size} notes de référence`);
await runAnalysis(game, engine, depth);

const label = (c) => CLASSES[c].label;
let ok = 0;
const confusion = new Map();
console.log('\nDemi-coup  Coup      Chess.com        Site');
for (const [ply, exp] of [...expected].sort((a, b) => a[0] - b[0])) {
  const r = game.results[ply - 1];
  const mv = game.moves[ply - 1];
  if (!r || !mv) {
    console.log(`${String(ply).padStart(4)}       (hors de la partie)`);
    continue;
  }
  const same = r.cls === exp;
  if (same) ok++;
  else confusion.set(`${exp} -> ${r.cls}`, (confusion.get(`${exp} -> ${r.cls}`) || 0) + 1);
  const num = `${Math.ceil(ply / 2)}${mv.color === 'w' ? '.' : '...'}${mv.san}`;
  console.log(`${String(ply).padStart(4)}       ${num.padEnd(9)} ${label(exp).padEnd(16)} ${label(r.cls).padEnd(16)} ${same ? 'ok' : 'DIFFÉRENT'}  (perte ${r.loss.toFixed(1)} %${r.gap != null ? `, écart 2e coup ${r.gap.toFixed(0)} %` : ''})`);
}
console.log(`\nAccord : ${ok}/${expected.size} (${expected.size ? Math.round((100 * ok) / expected.size) : 0} %)`);
if (confusion.size) {
  console.log('Écarts (Chess.com -> site) :');
  for (const [k, n] of [...confusion].sort((a, b) => b[1] - a[1])) {
    const [a, b] = k.split(' -> ');
    console.log(`  ${label(a)} -> ${label(b)} : ${n}`);
  }
}

const NOTABLE = new Set(['brilliant', 'great', 'miss', 'mistake', 'blunder']);
const extra = game.results
  .map((r, i) => ({ r, i }))
  .filter(({ r, i }) => r && NOTABLE.has(r.cls) && !expected.has(i + 1));
if (extra.length) {
  console.log('\nNotes du site absentes de ta liste (Chess.com les a peut-être notées autrement) :');
  for (const { r, i } of extra) {
    const mv = game.moves[i];
    console.log(`  ${i + 1}  ${Math.ceil((i + 1) / 2)}${mv.color === 'w' ? '.' : '...'}${mv.san}  ${label(r.cls)}`);
  }
}

const s = summarize(game);
console.log(`\nPrécision du site : Blancs ${s.w.accuracy.toFixed(1)} %, Noirs ${s.b.accuracy.toFixed(1)} %  (compare avec celle de Chess.com)`);
console.log('Répartition :', CLASS_ORDER.map((c) => `${label(c)} ${(s.w.counts[c] || 0)}/${(s.b.counts[c] || 0)}`).join(' · '), '(Blancs/Noirs)');
sf.terminate();
