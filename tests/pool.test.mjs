import test from 'node:test';
import assert from 'node:assert/strict';
import { EnginePool, poolSize } from '../src/pool.js';
import { parsePgn, runAnalysis } from '../src/analysis.js';

const tick = () => new Promise((r) => setTimeout(r, 1));

// Faux moteur : répond toujours la même chose, après `gate` si elle est fournie.
function fake(log, { gate, fail } = {}) {
  return {
    async evaluate(fen) {
      log.push(fen);
      if (fail) throw new Error('mort');
      await (gate || tick());
      return { cp: 0, best: null, pv: [], depth: 1 };
    },
    cancel() {},
    terminate() {},
  };
}

test('les recherches prioritaires passent devant', async () => {
  const log = [];
  let open;
  const pool = new EnginePool([fake(log, { gate: new Promise((r) => (open = r)) })]);
  const all = [['a', 0], ['partie', 5], ['variante', -10]].map(([f, priority]) => pool.evaluate(f, 1, 1, null, { priority }));
  open();
  await Promise.all(all);
  assert.deepEqual(log, ['a', 'variante', 'partie']);
});

test('une recherche devenue inutile est sautée, et une annulation vide la file', async () => {
  const log = [];
  let open;
  const pool = new EnginePool([fake(log, { gate: new Promise((r) => (open = r)) })]);
  const a = pool.evaluate('a');
  const useless = pool.evaluate('b', 1, 1, null, { unwanted: () => true });
  open();
  assert.equal((await useless).stale, true);
  await a;
  const c = pool.evaluate('c');
  const d = pool.evaluate('d');
  pool.cancel();
  assert.equal((await d).stale, true);
  await c;
  assert.deepEqual(log, ['a', 'c']);
});

test('un moteur qui meurt ne bloque pas les autres', async () => {
  const log = [];
  const pool = new EnginePool([fake(log, { fail: true }), fake(log)]);
  const recs = await Promise.all(['a', 'b', 'c'].map((f) => pool.evaluate(f)));
  assert.equal(recs.length, 3);
  assert.equal(pool.size, 1);
  const dead = new EnginePool([fake(log, { fail: true })]);
  await assert.rejects(Promise.all([dead.evaluate('a'), dead.evaluate('b')]));
});

test('nombre de moteurs selon l\'appareil', () => {
  assert.equal(poolSize({ cores: 1 }), 1);
  assert.equal(poolSize({ cores: 4 }), 3);
  assert.equal(poolSize({ cores: 16 }), 6);
  assert.equal(poolSize({ cores: 8, mobile: true }), 3);
  assert.equal(poolSize({}), 1);
});

test('importer la même partie pendant son analyse relance bien une analyse complète', async () => {
  const engine = new EnginePool([fake([]), fake([])]);
  const pgn = '1. a4 h5 2. a5 h4 3. Ra4 Rh5 *';
  let old = false;
  const first = runAnalysis(parsePgn(pgn), engine, 9, { shouldStop: () => old });
  await tick();
  old = true;
  engine.cancel();
  const again = parsePgn(pgn);
  assert.equal(await runAnalysis(again, engine, 9), true);
  assert.equal(await first, false);
  assert.equal(again.results.length, 6);
});
