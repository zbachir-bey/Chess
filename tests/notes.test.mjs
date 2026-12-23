import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY, cleanNote, deleteNote, loadNotes, newRoot, restoreNotes, saveNote } from '../src/notes-store.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};
const note = (id, name = id) => ({ id, name, side: 'w', created: 1, updated: 1, root: newRoot() });
const names = (s) => loadNotes(s).map((n) => n.name).sort();
const move = (uci, extra = {}) => ({ id: uci, uci, children: [], ...extra });

test('deux onglets qui créent chacun une note gardent les deux', () => {
  const s = memory();
  saveNote(s, note('a'));
  saveNote(s, note('b'));
  assert.deepEqual(names(s), ['a', 'b']);
});

test('la même note modifiée dans deux onglets : aucune version n\'est perdue', () => {
  const s = memory();
  saveNote(s, note('a'));
  const [tab1] = loadNotes(s);
  const [tab2] = loadNotes(s);
  tab1.root.comment = 'un';
  tab2.root.comment = 'deux';
  assert.equal(saveNote(s, tab1).conflict, false);
  assert.equal(saveNote(s, tab2).conflict, true);
  assert.deepEqual(loadNotes(s).map((n) => n.root.comment).sort(), ['deux', 'un']);
  assert.equal(saveNote(s, tab2).conflict, false, 'la copie se modifie ensuite normalement');
  assert.equal(loadNotes(s).length, 2);
});

test('chaque enregistrement change la date, et supprimer ne touche que la note visée', () => {
  const s = memory();
  const a = note('a');
  saveNote(s, a);
  const before = a.updated;
  saveNote(s, a);
  assert.ok(a.updated > before);
  saveNote(s, note('b'));
  deleteNote(s, 'a');
  assert.deepEqual(names(s), ['b']);
});

test('un stockage illisible est mis de côté, pas écrasé', () => {
  const s = memory();
  s.setItem(KEY, '[{"id":');
  saveNote(s, note('a'));
  assert.equal(s.getItem(KEY + '-illisible'), '[{"id":');
});

test('fichier piégé : identifiants, positions et annotations sont refaits', () => {
  const bad = '"><img src=x onerror=alert(1)>';
  const n = cleanNote({ id: bad, name: 'x', side: bad, root: { fen: bad, children: [move('e2e4', { id: bad, san: bad, fen: bad, nag: bad })] } });
  assert.ok(!JSON.stringify(n).includes('<img'));
  assert.equal(n.root.children[0].san, 'e4');
});

test('un fichier invalide ne modifie rien', () => {
  const s = memory();
  saveNote(s, note('a'));
  const illegal = { ...note('b'), root: { children: [move('e2e5')] } };
  for (const data of [null, {}, [{}], [illegal]]) assert.throws(() => restoreNotes(s, data));
  assert.deepEqual(names(s), ['a']);
});

test('restaurer une ancienne sauvegarde garde la note plus récente', () => {
  const s = memory();
  const old = { ...note('a'), root: { ...newRoot(), comment: 'ancien' } };
  const a = note('a');
  a.root.comment = 'récent';
  saveNote(s, a);
  restoreNotes(s, { notes: [old] });
  assert.deepEqual(names(s), ['a', 'a (restaurée)']);
  assert.equal(loadNotes(s)[0].root.comment, 'récent');
});
