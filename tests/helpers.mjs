import { after } from 'node:test';
import { parsePgn, runAnalysis } from '../src/analysis.js';
import { startNodeEngine } from '../scripts/node-engine.mjs';

// Le paquet stockfish n'accepte qu'un moteur par processus : les tests d'un fichier le partagent.
const engine = startNodeEngine();
after(() => engine.stop());

export async function analyse(pgn, depth = 12) {
  const game = parsePgn(pgn);
  await runAnalysis(game, engine, depth);
  return game;
}
export const fromFen = (fen, moves, result = '*') => `[SetUp "1"]\n[FEN "${fen}"]\n[Result "${result}"]\n\n${moves} ${result}`;
