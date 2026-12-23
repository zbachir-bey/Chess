import test from 'node:test';
import assert from 'node:assert/strict';
import { boardMarks, clearMarks, hasMarks, pgnMarks, toggleMark } from '../src/marks.js';
import { cleanNote, newRoot } from '../src/notes-store.js';

test('dessiner, recolorer, effacer', () => {
  const n = {};
  toggleMark(n, 'e2', 'e4', 'Y');
  toggleMark(n, 'e2', 'e4', 'R');
  toggleMark(n, 'd5', 'd5', 'G');
  assert.deepEqual(n, { arrows: [{ from: 'e2', to: 'e4', c: 'R' }], circles: [{ sq: 'd5', c: 'G' }] });
  assert.equal(pgnMarks(n), '[%csl Gd5][%cal Re2e4]');
  assert.equal(boardMarks(n)[0][0].color, '#d9534f');
  toggleMark(n, 'e2', 'e4', 'R');
  assert.equal(n.arrows, undefined);
  clearMarks(n);
  assert.equal(hasMarks(n), false);
});

test('sauvegarde : les flèches valides reviennent, le reste est ignoré', () => {
  const bad = '"><img src=x>';
  const arrows = [{ from: 'e2', to: 'e4', c: 'B', x: bad }, { from: bad, to: 'e4', c: 'B' }, { from: 'a1', to: 'a2', c: bad }, { from: 'a1', to: 'a2', c: 'toString' }, null];
  const n = cleanNote({ id: 'a', name: 'a', root: { ...newRoot(), circles: [{ sq: 'e5', c: 'Y' }], children: [{ uci: 'e2e4', arrows, circles: 'x', children: [] }] } });
  assert.deepEqual(n.root.circles, [{ sq: 'e5', c: 'Y' }]);
  assert.deepEqual(n.root.children[0].arrows, [{ from: 'e2', to: 'e4', c: 'B' }]);
  assert.ok(!('circles' in n.root.children[0]));
});
