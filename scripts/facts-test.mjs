// Vérifie le module de faits sur la partie de l'Opéra (sans navigateur). npm run facts-test
import { createRequire } from 'node:module';
import { parsePgn, runAnalysis } from '../src/analysis.js';
import { searchPosition } from '../src/uci.js';
import { autoComment, buildContext, moveFacts, allowedSans, findUnverifiedMoves, playLine } from '../src/facts.js';

const require = createRequire(import.meta.url);
const PGN = `[White "Paul Morphy"]
[Black "Duc de Brunswick et comte Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;
const listeners = new Set();
const sf = require('stockfish')('lite-single', (l) => { for (const f of [...listeners]) f(l); });
const engine = { evaluate: (fen, d) => searchPosition((c) => sf.processCommand(c), (f) => { listeners.add(f); return () => listeners.delete(f); }, fen, d) };
sf.processCommand('uci');
const game = parsePgn(PGN);
await runAnalysis(game, engine, 12);
console.log("15.Bxd7+ :", game.results[28].cls, "| perte", game.results[28].loss.toFixed(1), "| verifie a la profondeur", game.results[28].deepDepth || "-");
for (const ply of [8, 12, 29]) {
  const m = game.moves[ply - 1];
  const c = autoComment(game, ply);
  console.log(`\n== ply ${ply} ${m.san} (${game.results[ply - 1].cls})`);
  c.paragraphs.forEach((p) => console.log('  -', p));
  if (c.showBest) console.log('  meilleur :', c.bestSan, '|', c.bestLine.text, '| apres :', c.refut && c.refut.text);
}
console.log('\n--- contexte LLM (ply 29) ---\n' + buildContext(game, game, 29));
const allowed = allowedSans(game, game, 29);
console.log('\nverif :', findUnverifiedMoves('Après Bxd7+ la suite Qb8+ est forte, mais Qh7 et Nf6 sont inventés, la case e4 ok, exd5 aussi.', allowed));
sf.terminate();
