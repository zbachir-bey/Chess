// Stockfish en ligne de commande (scripts et tests), avec le même groupe de moteurs que le site.
import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { Engine } from '../src/engine.js';
import { EnginePool, poolSize } from '../src/pool.js';

function makeNodeWorker() {
  const w = new Worker(new URL('./node-worker.mjs', import.meta.url));
  // Même forme que le Worker du navigateur.
  const face = { postMessage: (m) => w.postMessage(m), terminate: () => w.terminate() };
  w.on('message', (data) => face.onmessage && face.onmessage({ data }));
  w.on('error', (e) => face.onerror && face.onerror(e));
  return face;
}

export function startNodeEngine(size = poolSize({ cores: availableParallelism() })) {
  const pool = new EnginePool(Array.from({ length: size }, () => new Engine(makeNodeWorker)));
  return Object.assign(pool, { stop: () => pool.terminate() });
}
