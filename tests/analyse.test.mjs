import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { classifyMove } from '../src/classify.js';
import { historyAt } from '../src/history.js';
import { analyse, engine, fromFen } from './helpers.mjs';

test('une tour perdue sur une fourchette n\'est pas un sacrifice brillant', async () => {
  for (const [fen, kings] of [
    ['6k1/pp3ppp/8/8/1n6/2N5/PP3PPP/R3K3 b - - 0 1', ['Kd1', 'Kd2', 'Ke2']],
    ['5rk1/pp3ppp/8/8/1n6/4BN2/P4PPP/R3K2R b - - 0 1', ['Kd1']],
  ])
    for (const k of kings) {
      const g = await analyse(fromFen(fen, `1... Nc2+ 2. ${k}`));
      assert.notEqual(g.results[1].cls, 'brilliant', k);
    }
});

test('un vrai sacrifice reste brillant (Morphy, 16.Qb8+)', async () => {
  const g = await analyse('1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0');
  assert.equal(g.results[30].cls, 'brilliant');
});

test('un sacrifice qui force le mat est brillant même en position gagnante', async () => {
  const g = await analyse(fromFen('r3r1k1/ppp2ppp/5b1B/8/8/6Q1/PPb1qPPP/R5KR b - - 1 17', '17... Qe1+ 18. Rxe1 Rxe1#', '0-1'));
  assert.equal(g.results[0].cls, 'brilliant');
});

const QUEEN_UP = '6k1/5ppp/8/8/8/8/3Q1PPP/6K1 w - - 0 1';
const SHUFFLE = '1. Qd3 Kf8 2. Qd2 Kg8 3. Qd3 Kf8 4. Qd2 Kg8';

test('triple répétition : la partie finit à égalité et le camp gagnant est sanctionné', async () => {
  const g = await analyse(fromFen(QUEEN_UP, SHUFFLE, '1/2-1/2'));
  assert.equal(g.evals.at(-1).cp, 0);
  assert.ok(['miss', 'mistake', 'blunder'].includes(g.results[6].cls), g.results[6].cls);
  assert.ok(g.results[6].loss > 20);
  assert.equal(g.results[7].loss, 0, 'les Noirs ont raison de répéter');
});

test('une répétition non réclamée, dans une partie gagnée ensuite, reste gagnante', async () => {
  const g = await analyse(fromFen(QUEEN_UP, SHUFFLE, '1-0'));
  assert.ok(g.evals.at(-1).cp > 500);
});

test('historique : transmis au moteur seulement si une position est déjà apparue deux fois', () => {
  const c = new Chess();
  const fens = [c.fen()];
  const ucis = [];
  for (const m of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'e4']) {
    const v = c.move(m);
    ucis.push(v.from + v.to);
    fens.push(c.fen());
  }
  assert.equal(historyAt(fens, ucis, 3).replay, null);
  assert.deepEqual(historyAt(fens, ucis, 4), { count: 2, replay: { start: fens[0], moves: ucis.slice(0, 4) } });
  assert.deepEqual(historyAt(fens, ucis, 5), { count: 1, replay: null });
});

test('mat court manqué et reprise simple', () => {
  const m = new Chess().move('e4');
  const mate = { cp: 9990, best: 'd2d4' };
  assert.equal(classifyMove(m, mate, { cp: 9990, pv: [] }).cls, 'excellent', 'autre mat aussi rapide');
  assert.equal(classifyMove(m, mate, { cp: 9950, pv: [] }).cls, 'miss');
  assert.equal(classifyMove(m, mate, { cp: 3000, pv: [] }).cls, 'miss');
  const best = { cp: 50, best: 'e2e4' };
  const opts = { gap: 40, other: { win: 10, losesMaterial: false } };
  assert.equal(classifyMove(m, best, { cp: 50, pv: [] }, opts).cls, 'great');
  assert.equal(classifyMove(m, best, { cp: 50, pv: [] }, { ...opts, recapture: true }).cls, 'best');
});

test('une position reçoit la même évaluation quel que soit l\'ordre des recherches', async () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
  const first = await engine.evaluate(fen, 10);
  await Promise.all(['8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', '6k1/5ppp/8/8/8/8/3Q1PPP/6K1 w - - 0 1'].map((f) => engine.evaluate(f, 10)));
  const again = await Promise.all([1, 2, 3, 4].map(() => engine.evaluate(fen, 10)));
  for (const r of again) assert.deepEqual(r, first);
});
