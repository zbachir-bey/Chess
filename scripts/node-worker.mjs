// Un moteur Stockfish dans un fil d'exécution à part (le paquet n'en accepte qu'un par fil).
import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';

const sf = createRequire(import.meta.url)('stockfish')('lite-single', (line) => parentPort.postMessage(line));
parentPort.on('message', (cmd) => sf.processCommand(cmd));
