import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { offeredMaterial } from '../src/classify.js';
import { analyse, fromFen } from './helpers.mjs';

// Sacrifices célèbres que le moteur conseille de refuser : la suite prévue ne montre aucune perte.
for (const [name, fen, n, moves] of [
  ['Fischer 1956, 17...Be6', 'r3r1k1/pp3pbp/1qp3p1/2B5/2BP2b1/Q1n2N2/P4PPP/3RK2R w K - 2 17', 1, '17. Kf1 Be6 18. Bxb6'],
  ['Rubinstein 1907, 22...Rxc3', '2rr2k1/1b3ppp/pb2p3/1p2P3/1P2BPnq/P1N5/1B2Q1PP/R4R1K w - - 5 22', 1, '22. g3 Rxc3 23. gxh4'],
  ['Rubinstein 1907, 23...Rd2', '3r2k1/1b3ppp/pb2p3/1p2P3/1P2BPnq/P1r3P1/1B2Q2P/R4R1K w - - 0 23', 1, '23. gxh4 Rd2 24. Qxd2'],
  ['Kasparov 1999, 36.Bf1', '3r3r/1R3p1p/6p1/1p6/2q5/5PPB/1Q1k3P/1K6 b - - 3 35', 1, '35... Kd1 36. Bf1 Rd2'],
])
  test(`sacrifice célèbre brillant : ${name}`, async () => {
    const g = await analyse(fromFen(fen, moves), 14);
    assert.equal(g.results[n].cls, 'brilliant');
  });

const play = (fen, ...sans) => {
  const c = new Chess(fen);
  return sans.map((s) => c.move(s));
};

test('un échange de dames n\'est pas une pièce offerte', () => {
  const [m] = play('3qk3/8/8/8/8/8/8/3QK2R w K - 0 1', 'Qd4');
  assert.equal(offeredMaterial(m), 9, 'sans défense, la dame est offerte');
  const [d] = play('3qk3/8/8/8/8/4P3/8/3QK2R w K - 0 1', 'Qd4');
  assert.equal(offeredMaterial(d), 0, 'défendue, elle est échangée');
});

test('une pièce déjà en prise n\'est pas offerte une deuxième fois (Portisch - Fischer, 11...Qd7 12.Ba3 Re8)', () => {
  const [first, , second] = play('rn1q1rk1/p1p2ppp/bp2p3/8/2PPQ3/2P5/P4PPP/R1B1KB1R b KQ - 0 11', 'Qd7', 'Ba3', 'Re8');
  assert.equal(offeredMaterial(first), 5);
  assert.equal(offeredMaterial(second), 5);
  assert.equal(offeredMaterial(second, first.after), 0);
});
