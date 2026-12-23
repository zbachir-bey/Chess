// Stockfish en ligne de commande (scripts et tests), avec la même interface que src/engine.js.
import { createRequire } from 'node:module';
import { searchPosition } from '../src/uci.js';

export function startNodeEngine() {
  const listeners = new Set();
  const sf = createRequire(import.meta.url)('stockfish')('lite-single', (line) => {
    for (const l of [...listeners]) l(line);
  });
  const subscribe = (f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  };
  sf.processCommand('uci');
  return {
    evaluate: (fen, depth, multipv = 1, history = null) => searchPosition((c) => sf.processCommand(c), subscribe, fen, depth, multipv, history),
    stop: () => sf.terminate(),
  };
}
