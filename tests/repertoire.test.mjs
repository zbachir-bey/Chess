import test from 'node:test';
import assert from 'node:assert/strict';
import { notesFromPgn, parsePgn, toPgn } from '../src/notes-pgn.js';
import { REVIEW_KEY, addNotes, cleanNote, deleteNote, loadNotes, loadReview, restoreNotes, saveProgress } from '../src/notes-store.js';
import { answers, classify, countLines, dueKeys, keyOf, lineText, nextTrail, positions } from '../src/repertoire.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};
const make = (pgn, side = 'w', name = 'n') => notesFromPgn(pgn, { name, side }).notes[0];
const shape = (n) => [n.san, n.nag, n.comment, n.arrows, n.circles, n.children.map(shape)];

const STUDY = `[Event "Italienne"]

{ Idée générale [%csl Gf7] } 1. e4 $1 { [%cal Gd1h5,Re4e5] Centre } e5 (1... c5 { Sicilienne } 2. Nf3 (2. c3!? d5) d6) ({ Française } 1... e6 2. d4) 2. Nf3 Nc6 3. Bc4 *`;

test('PGN annoté : variantes imbriquées, commentaires, annotations et flèches', () => {
  const [{ root }] = parsePgn(STUDY);
  assert.equal(root.comment, 'Idée générale');
  assert.deepEqual(root.circles, [{ sq: 'f7', c: 'G' }]);
  const e4 = root.children[0];
  assert.equal(e4.nag, '!');
  assert.equal(e4.comment, 'Centre');
  assert.equal(e4.arrows.length, 2);
  assert.deepEqual(e4.children.map((c) => c.san), ['e5', 'c5', 'e6']);
  assert.equal(e4.children[2].comment, 'Française');
  assert.deepEqual(e4.children[1].children.map((c) => c.san + c.nag), ['Nf3', 'c3!?']);
  assert.equal(countLines(root), 4);
});

test('exporter puis réimporter redonne la même note, et elle passe le contrôle des sauvegardes', () => {
  const n = make(STUDY);
  assert.deepEqual(shape(make(toPgn(n)).root), shape(n.root));
  assert.deepEqual(shape(cleanNote(n).root), shape(n.root));
});

test('PGN : plusieurs parties, position de départ différente, coup nul, coup illégal', () => {
  const two = notesFromPgn('[Event "A"]\n\n1. e4 *\n\n[Event "B"]\n\n1.d4 d5 1-0\n\n[Event "C"]\n[FEN "8/8/8/8/8/8/8/K1k5 w - - 0 1"]\n\n1. Ka2 *', { name: 'Étude' });
  assert.deepEqual(two.notes.map((n) => n.name), ['Étude : A', 'Étude : B']);
  assert.equal(two.skipped, 1);
  assert.equal(countLines(make('1. e4 e5 (1... -- 2. d4) 2. Nf3').root), 1);
  assert.ok(toPgn(make('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. 0-0')).includes('O-O'));
  assert.throws(() => parsePgn('1. e4 e5 2. Ke3'), /2\. Ke3/);
});

test('classement : contre quoi je joue, et premiers coups sans réponse', () => {
  const s = classify([make('1. d4 d5', 'b', 'd'), make('1. e4 c5', 'b', 'e'), make('1. e4 e5', 'w', 'w'), make('1. c4', 'b', 'c')]);
  assert.deepEqual(s.map((x) => [x.side, x.groups.map((g) => g.san)]), [['w', ['e4']], ['b', ['e4', 'd4', 'c4']]]);
  assert.deepEqual(s[1].missing, ['c4', 'Nf3'], 'une note sans réponse ne couvre pas le coup');
});

test('la révision passe par toutes les variantes, en suivant la ligne en cours', () => {
  const n = make('1. e4 e5 (1... c5 2. Nf3 d6 3. d4) (1... e6 2. d4) 2. Nf3 Nc6 3. Bc4');
  const todo = new Set(positions(n.root, 'w').keys());
  const seen = [];
  let from = null;
  for (let t; (t = nextTrail(n.root, 'w', todo, from)); ) {
    const node = t[t.length - 1];
    seen.push(lineText(t));
    todo.delete(keyOf(node));
    from = [...t, node.children[0]];
  }
  assert.deepEqual(seen, ['', '1. e4 e5', '1. e4 e5 2. Nf3 Nc6', '1. e4 c5', '1. e4 c5 2. Nf3 d6', '1. e4 e6']);
});

test('une position atteinte par transposition n\'est demandée qu\'une fois et accepte les deux réponses', () => {
  const n = make('1. d4 Nf6 (1... e6 2. c4 Nf6 3. Nf3) 2. c4 e6 3. Nc3');
  const at = [...positions(n.root, 'w').values()].filter((t) => t.length === 5);
  assert.equal(at.length, 1);
  assert.deepEqual(answers(n.root, at[0]).map((a) => a.child.san), ['Nc3', 'Nf3']);
});

test('progression : échéances, suppression, sauvegarde et restauration', () => {
  const s = memory();
  const n = make('1. e4 e5 2. Nf3');
  addNotes(s, [n]);
  const before = JSON.stringify(loadNotes(s));
  const [a, b] = [...positions(n.root, 'w').keys()];
  saveProgress(s, n.id, a, { step: 1, due: '2026-01-02', seen: 1, failed: 0, done: false });
  assert.equal(JSON.stringify(loadNotes(s)), before, 'réviser ne modifie pas la note');
  const of = (day) => dueKeys(n, loadReview(s)[n.id], day);
  assert.deepEqual(of('2026-01-01'), { due: [], fresh: [b] });
  assert.deepEqual(of('2026-01-02'), { due: [a], fresh: [b] });

  const other = memory();
  restoreNotes(other, { notes: loadNotes(s), review: { ...loadReview(s), '<img>': { x: 1 }, z: { [a]: { due: '<b>' } } } });
  assert.deepEqual(loadReview(other)[n.id], loadReview(s)[n.id]);
  assert.ok(!other.getItem(REVIEW_KEY).includes('<'));

  deleteNote(s, n.id);
  assert.deepEqual(loadReview(s), {});
});
