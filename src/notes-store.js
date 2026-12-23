// Stockage des notes, sans interface. Le navigateur partage le localStorage entre onglets : chaque
// écriture repart donc de ce qui est enregistré, au lieu de réécrire la liste chargée au démarrage.
import { Chess } from 'chess.js';
import { cleanMarks } from './marks.js';

export const KEY = 'chess-notes-v1';
export const REVIEW_KEY = 'chess-notes-review-v1';
export const ANNOTS = ['!!', '!', '!?', '?!', '?', '??'];
const START = new Chess().fen();

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const newRoot = () => ({ id: 'root', fen: START, comment: '', nag: '', children: [] });

export function loadNotes(storage) {
  const raw = storage.getItem(KEY);
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) return v;
  } catch {}
  // Illisible : on met le contenu de côté, sinon la prochaine écriture l'effacerait.
  storage.setItem(KEY + '-illisible', raw);
  return [];
}

const write = (storage, notes) => storage.setItem(KEY, JSON.stringify(notes));

// Enregistre une note sans toucher aux autres. Si un autre onglet l'a modifiée depuis que celui-ci
// l'a lue (note.updated), sa version reste en place et la nôtre devient une copie.
// Peut lever une erreur (stockage plein ou bloqué).
export function saveNote(storage, note) {
  const notes = loadNotes(storage);
  const i = notes.findIndex((n) => n.id === note.id);
  const conflict = i >= 0 && notes[i].updated !== note.updated;
  const saved = { ...note, updated: Math.max(Date.now(), (note.updated || 0) + 1) };
  if (conflict) {
    saved.id = uid();
    saved.name = note.name + ' (copie)';
  }
  if (i >= 0 && !conflict) notes[i] = saved;
  else notes.push(saved);
  write(storage, notes);
  // La note ouverte à l'écran suit ce qui a été écrit.
  Object.assign(note, { id: saved.id, name: saved.name, updated: saved.updated });
  return { notes, conflict };
}

export function deleteNote(storage, id) {
  const notes = loadNotes(storage).filter((n) => n.id !== id);
  write(storage, notes);
  const review = loadReview(storage);
  if (review[id]) {
    delete review[id];
    storage.setItem(REVIEW_KEY, JSON.stringify(review));
  }
  return notes;
}

// Ajoute plusieurs notes nouvelles en une seule écriture : tout est enregistré, ou rien.
export function addNotes(storage, list) {
  const notes = [...loadNotes(storage), ...list];
  write(storage, notes);
  return notes;
}

/* ---------- Progression des révisions ---------- */
// { id de note: { position: { step, due, seen, failed, done } } }. Rangée à part : réviser ne modifie
// pas la note, donc ne crée pas de conflit entre deux onglets.
export function loadReview(storage) {
  try {
    return cleanReview(JSON.parse(storage.getItem(REVIEW_KEY)));
  } catch {
    return {};
  }
}

export function saveProgress(storage, noteId, key, progress) {
  const review = loadReview(storage);
  review[noteId] = { ...review[noteId], [key]: progress };
  storage.setItem(REVIEW_KEY, JSON.stringify(review));
  return review;
}

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
function cleanReview(src) {
  const entries = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : []);
  return Object.fromEntries(
    entries(src)
      .filter(([id]) => /^[\w-]{1,40}$/.test(id))
      .map(([id, list]) => [
        id,
        Object.fromEntries(
          entries(list)
            .filter(([k, p]) => /^[\w/ -]{10,100}$/.test(k) && p && (p.done === true || /^\d{4}-\d\d-\d\d$/.test(p.due)))
            .map(([k, p]) => [k, { step: Math.min(count(p.step), 5), due: p.done === true ? null : p.due, seen: count(p.seen), failed: count(p.failed), done: p.done === true }]),
        ),
      ]),
  );
}

/* ---------- Restauration d'un fichier ---------- */
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const time = (v) => (Number.isFinite(v) && v > 0 ? v : Date.now());
const safeId = (v) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : uid());

// Reconstruit une note à partir d'un fichier dont on ne sait rien : seuls les champs connus sont
// repris, et chaque coup est rejoué, ce qui redonne une notation et une position justes.
export function cleanNote(n) {
  if (!n || typeof n !== 'object' || !n.root || !Array.isArray(n.root.children)) throw new Error('format');
  const ids = new Set(['root']);
  const node = (src, fen) => {
    if (!src || typeof src.uci !== 'string') throw new Error('format');
    const m = new Chess(fen).move({ from: src.uci.slice(0, 2), to: src.uci.slice(2, 4), promotion: src.uci[4] });
    let id = safeId(src.id);
    if (ids.has(id)) id = uid();
    ids.add(id);
    return {
      id,
      san: m.san,
      uci: m.from + m.to + (m.promotion || ''),
      fen: m.after,
      comment: text(src.comment, 20000),
      nag: ANNOTS.includes(src.nag) ? src.nag : '',
      ...cleanMarks(src),
      children: (Array.isArray(src.children) ? src.children : []).map((c) => node(c, m.after)),
    };
  };
  return {
    id: safeId(n.id),
    name: text(n.name, 80).trim() || 'Note sans nom',
    side: n.side === 'b' ? 'b' : 'w',
    created: time(n.created),
    updated: time(n.updated),
    root: { ...newRoot(), comment: text(n.root.comment, 20000), ...cleanMarks(n.root), children: n.root.children.map((c) => node(c, START)) },
  };
}

const content = (n) => JSON.stringify([n.name, n.side, n.root]);

// Ajoute les notes d'un fichier. Une note plus récente dans le navigateur n'est jamais remplacée :
// celle du fichier est alors ajoutée à côté. Lève une erreur, sans rien écrire, si le fichier est invalide.
export function restoreNotes(storage, data) {
  const list = Array.isArray(data) ? data : data && data.notes;
  if (!Array.isArray(list)) throw new Error('format');
  const incoming = list.map(cleanNote);
  const notes = loadNotes(storage);
  for (const n of incoming) {
    const i = notes.findIndex((x) => x.id === n.id);
    if (i < 0) notes.push(n);
    else if (n.updated >= notes[i].updated) notes[i] = n;
    else if (content(n) !== content(notes[i])) notes.push({ ...n, id: uid(), name: n.name + ' (restaurée)' });
  }
  write(storage, notes);
  // La progression déjà présente dans ce navigateur l'emporte sur celle du fichier.
  const review = { ...cleanReview(data.review), ...loadReview(storage) };
  if (Object.keys(review).length) storage.setItem(REVIEW_KEY, JSON.stringify(review));
  return { notes, count: incoming.length };
}
