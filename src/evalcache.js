// Cache des évaluations Stockfish : en mémoire, et dans IndexedDB pour survivre au rechargement
// de la page. Une partie déjà analysée (ou une ouverture déjà vue) ne se recalcule pas.
// Sans IndexedDB (tests en ligne de commande, navigation privée), seul le cache mémoire sert.
import { epdKey } from './book-hash.js';

// À changer si le moteur change : les anciennes évaluations ne sont alors plus utilisées.
export const ENGINE_TAG = 'sf19-lite-2';

const DB_NAME = 'chess-analyzer';
const STORE = 'evals';
const MAX_ENTRIES = 60000;

const mem = new Map();
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const rq = indexedDB.open(DB_NAME, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
      rq.onerror = () => resolve(null);
      rq.onblocked = () => resolve(null);
      rq.onsuccess = () => {
        const db = rq.result;
        // Cache devenu trop gros : on repart de zéro plutôt que de gérer une éviction fine.
        try {
          const c = db.transaction(STORE, 'readwrite').objectStore(STORE);
          c.count().onsuccess = (e) => {
            if (e.target.result > MAX_ENTRIES) c.clear();
          };
        } catch {}
        resolve(db);
      };
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

// L'évaluation dépend aussi des répétitions (replay) et, vers la fin, de la règle des 50 coups.
export const cacheKey = (fen, depth, multipv, replay = null, nodes = 0) => {
  const halfmoves = Number(fen.split(' ')[4]) || 0;
  const context = replay ? `|${epdKey(replay.start)} ${replay.moves.join(' ')}` : halfmoves >= 60 ? `|${halfmoves}` : '';
  return `${ENGINE_TAG}|${multipv}|${depth}${nodes ? `n${nodes}` : ''}|${epdKey(fen)}${context}`;
};

export async function cacheGet(key) {
  if (mem.has(key)) return mem.get(key);
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const rq = db.transaction(STORE).objectStore(STORE).get(key);
      rq.onsuccess = () => {
        if (rq.result) mem.set(key, rq.result);
        resolve(rq.result);
      };
      rq.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

// On ne garde que ce dont l'interface a besoin (ligne raccourcie) pour limiter l'espace.
const slim = (r) => ({
  cp: r.cp,
  best: r.best,
  pv: (r.pv || []).slice(0, 10),
  depth: r.depth,
  ...(r.alt !== undefined ? { alt: r.alt ? { cp: r.alt.cp, best: r.alt.best, pv: (r.alt.pv || []).slice(0, 6), depth: r.alt.depth } : null } : {}),
  ...(r.lines ? { lines: r.lines.map((l) => ({ cp: l.cp, best: l.best })) } : {}),
});

export function cachePut(key, rec) {
  const val = slim(rec);
  mem.set(key, val);
  openDb().then((db) => {
    if (!db) return;
    try {
      db.transaction(STORE, 'readwrite').objectStore(STORE).put(val, key);
    } catch {}
  });
}
