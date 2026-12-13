// Test en ligne de commande : analyse la partie de l'Opéra (Morphy, 1858) avec Stockfish
// et affiche la classification de chaque coup. Lance avec : npm run selftest
import { createRequire } from 'node:module';
import { parsePgn, runAnalysis } from '../src/analysis.js';
import { searchPosition } from '../src/uci.js';
import { summarize, CLASSES, fmtEval } from '../src/classify.js';

const require = createRequire(import.meta.url);

const PGN = `[White "Paul Morphy"]
[Black "Duc de Brunswick et comte Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const listeners = new Set();
const sf = require('stockfish')('lite-single', (line) => {
  for (const l of [...listeners]) l(line);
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

const depth = Number(process.argv[2] || 10);
const game = parsePgn(PGN);
console.log(`${game.moves.length} coups, profondeur ${depth}`);
await runAnalysis(game, engine, depth);

game.moves.forEach((m, i) => {
  const r = game.results[i];
  const num = m.color === 'w' ? `${Math.floor(i / 2) + 1}.` : '   ';
  console.log(
    `${num} ${m.san.padEnd(7)} ${CLASSES[r.cls].label.padEnd(14)} perte ${r.loss.toFixed(1).padStart(5)}%  eval ${fmtEval(game.evals[i + 1].cp)}`,
  );
});
const s = summarize(game);
console.log('Precision blancs :', s.w.accuracy.toFixed(1), '| noirs :', s.b.accuracy.toFixed(1));
sf.terminate();
