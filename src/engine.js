import { searchPosition } from './uci.js';
import { EnginePool, poolSize } from './pool.js';

const BASE = (import.meta.env && import.meta.env.BASE_URL) || '/';
// Pour un moteur plus fort : copie stockfish-19-single.js/.wasm (94 Mo) dans public/stockfish
// et change ce nom de fichier.
export const ENGINE_FILE = 'stockfish-19-lite-single.js';

export class Engine {
  // makeWorker : fonction qui renvoie un Worker Stockfish.
  constructor(makeWorker, initTimeout = 20000) {
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.dead = null;
    this.epoch = 0; // augmente à chaque annulation : un résultat obtenu entre-temps est périmé
    this.worker = makeWorker();
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const l of [...this.listeners]) l(line);
    };
    // Fichier introuvable, bloqué (file://), etc. : on prévient tout de suite ceux qui attendent.
    this.worker.onerror = (ev) => {
      // Erreur gérée ici (on essaie la solution de repli) : ne pas la remonter à la page.
      if (ev && ev.preventDefault) ev.preventDefault();
      this.dead = new Error('Le moteur Stockfish n\'a pas pu démarrer' + (ev && ev.message ? ' : ' + ev.message : ''));
      for (const l of [...this.listeners]) l(null);
    };
    this.ready = this._init(initTimeout);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  terminate() {
    try {
      this.worker.terminate();
    } catch {}
  }

  _waitFor(pred, ms) {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(this.dead);
      const timer = setTimeout(() => {
        off();
        reject(new Error('Stockfish ne répond pas (moteur bloqué ou introuvable)'));
      }, ms);
      const off = this.subscribe((line) => {
        if (line === null) {
          clearTimeout(timer);
          off();
          reject(this.dead);
        } else if (pred(line)) {
          clearTimeout(timer);
          off();
          resolve(line);
        }
      });
    });
  }

  async _init(ms) {
    const uciok = this._waitFor((l) => l === 'uciok', ms);
    this.send('uci');
    await uciok;
    // Table de hachage modeste : elle est vidée avant chaque recherche, et chaque moteur a la sienne.
    this.send('setoption name Hash value 16');
    const ready = this._waitFor((l) => l === 'readyok', ms);
    this.send('isready');
    await ready;
  }

  // Interrompt la recherche en cours (le résultat renvoyé est alors marqué `stale`).
  cancel() {
    this.epoch++;
    if (!this.dead) this.send('stop');
  }

  // Si le moteur meurt pendant la recherche, on le signale au lieu d'attendre sans fin.
  _search(...args) {
    return new Promise((resolve, reject) => {
      const off = this.subscribe((l) => {
        if (l !== null) return;
        off();
        reject(this.dead);
      });
      searchPosition((c) => this.send(c), (f) => this.subscribe((l) => l !== null && f(l)), ...args).then((rec) => {
        off();
        resolve(rec);
      });
    });
  }

  // Évalue une position. Retourne { cp (du point de vue des Blancs), best (uci), pv, depth }
  // et, avec multipv = 2, `alt` : la deuxième meilleure ligne.
  evaluate(fen, depth = 14, multipv = 1, history = null, opts = {}) {
    const run = () => {
      if (this.dead) return Promise.reject(this.dead);
      const epoch = this.epoch;
      return this.ready
        .then(() => this._search(fen, depth, multipv, history, opts))
        .then((rec) => (epoch === this.epoch ? rec : { ...rec, stale: true }));
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
}

// Démarre Stockfish avec plusieurs solutions de repli :
//  1. le fichier du moteur servi avec la page (rapide), sauf si la page est ouverte en file://
//  2. le moteur embarqué dans la page (marche partout, même en double-clic sur le fichier HTML)
// Renvoie un groupe de moteurs, utilisable dès que le premier est prêt : les autres le rejoignent ensuite.
export async function startEngine(onStatus = () => {}) {
  const attempts = [];
  if (location.protocol !== 'file:') {
    attempts.push(['fichier', async () => () => new Worker(`${BASE}stockfish/${ENGINE_FILE}`), 15000]);
  }
  attempts.push(['embarqué', async () => (await import('./engine-embedded.js')).makeEmbeddedWorker, 30000]);

  let lastErr = null;
  for (const [name, loadFactory, timeout] of attempts) {
    onStatus('loading', name);
    let engine = null;
    try {
      const factory = await loadFactory();
      engine = new Engine(factory, timeout);
      await engine.ready;
      onStatus('ready', name);
      const pool = new EnginePool([engine]);
      addEngines(pool, factory, timeout);
      return pool;
    } catch (e) {
      lastErr = e;
      if (engine) engine.terminate();
    }
  }
  onStatus('error', lastErr && lastErr.message);
  throw lastErr || new Error('Stockfish introuvable');
}

async function addEngines(pool, factory, timeout) {
  const size = poolSize({
    cores: navigator.hardwareConcurrency,
    memory: navigator.deviceMemory,
    mobile: matchMedia('(pointer: coarse)').matches,
  });
  // Un par un : si l'appareil n'en supporte pas davantage, on garde ceux qui tournent déjà.
  while (pool.size < size) {
    let extra = null;
    try {
      extra = new Engine(factory, timeout);
      await extra.ready;
    } catch {
      if (extra) extra.terminate();
      return;
    }
    pool.add(extra);
  }
}
