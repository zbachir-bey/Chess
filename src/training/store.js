// Données d'entraînement, dans IndexedDB. Rien n'est propre à l'appareil : identifiants stables (une
// partie réimportée garde le sien), date de modification sur chaque fiche, et réponses jamais réécrites.
// Un futur compte pourra donc envoyer ces fiches telles quelles et fusionner deux appareils.
const DB_NAME = 'chess-training';
const VERSION = 1;
// games     : partie analysée et ses erreurs
// exercises : position, bonnes réponses, et `progress` (calendrier)
// answers   : journal des réponses { id, exerciseId, day, at, ok, level }
export const STORES = ['games', 'exercises', 'answers'];

const wait = (rq) => new Promise((ok, ko) => {
  rq.onsuccess = () => ok(rq.result);
  rq.onerror = () => ko(rq.error);
});

function openDb() {
  return new Promise((ok, ko) => {
    if (typeof indexedDB === 'undefined') return ko(new Error('IndexedDB absent'));
    const rq = indexedDB.open(DB_NAME, VERSION);
    rq.onupgradeneeded = () => {
      for (const s of STORES) if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s, { keyPath: 'id' });
    };
    rq.onsuccess = () => {
      // Une version plus récente du site, ouverte dans un autre onglet, doit pouvoir faire évoluer la base.
      rq.result.onversionchange = () => rq.result.close();
      ok(rq.result);
    };
    rq.onerror = () => ko(rq.error);
    rq.onblocked = () => ko(new Error('Base occupée par un autre onglet'));
  });
}

// Même interface en mémoire : tests, et navigation privée sans IndexedDB (persistent vaut alors false).
export function memoryStore() {
  const data = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  return {
    persistent: false,
    all: async (s) => [...data[s].values()].map((x) => structuredClone(x)),
    get: async (s, id) => structuredClone(data[s].get(id)),
    write: async (changes) => {
      for (const [s, list] of Object.entries(changes)) for (const x of list) data[s].set(x.id, structuredClone(x));
    },
  };
}

export async function openStore() {
  let db;
  try {
    db = await openDb();
  } catch {
    return memoryStore();
  }
  return {
    persistent: true,
    all: (s) => wait(db.transaction(s).objectStore(s).getAll()),
    get: (s, id) => wait(db.transaction(s).objectStore(s).get(id)),
    // Tout est écrit, ou rien.
    write: (changes) =>
      new Promise((ok, ko) => {
        const tx = db.transaction(Object.keys(changes), 'readwrite');
        for (const [s, list] of Object.entries(changes)) for (const x of list) tx.objectStore(s).put(x);
        tx.oncomplete = () => ok();
        tx.onabort = tx.onerror = () => ko(tx.error);
      }),
  };
}

const stamp = (x) => ({ ...x, updated: Date.now() });

// Enregistre une partie et ses exercices, sans perdre la progression d'un exercice déjà travaillé.
export async function saveScan(store, { game, exercises }) {
  const kept = await withProgress(store, exercises);
  await store.write({ games: [stamp(game)], exercises: kept.map(stamp) });
}

export async function withProgress(store, exercises) {
  const old = await Promise.all(exercises.map((x) => store.get('exercises', x.id)));
  return exercises.map((x, i) => (old[i] && old[i].progress ? { ...x, progress: old[i].progress } : x));
}

export async function saveAnswer(store, exercise, progress, answer) {
  await store.write({ exercises: [stamp({ ...exercise, progress })], answers: [answer] });
}
