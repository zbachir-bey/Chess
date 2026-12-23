// Plusieurs moteurs Stockfish côte à côte. Le multi-thread est impossible sur GitHub Pages, mais rien
// n'empêche de lancer plusieurs moteurs mono-thread : chacun évalue une position différente.
// Même interface que Engine (evaluate, cancel, terminate).
export class EnginePool {
  constructor(engines) {
    this.idle = [];
    this.engines = [];
    this.jobs = [];
    this.epoch = 0; // augmente à chaque annulation
    for (const e of engines) this.add(e);
  }

  get size() {
    return this.engines.length;
  }

  // Un moteur peut rejoindre le groupe en cours d'analyse : il prend tout de suite sa part.
  add(engine) {
    this.engines.push(engine);
    this.idle.push(engine);
    this._pump();
  }

  // opts.priority : la plus petite valeur passe d'abord (relue à chaque choix, donc modifiable).
  // opts.unwanted : fonction ; si elle répond vrai quand vient le tour de la recherche, elle est sautée.
  // opts.nodes    : plafond de positions explorées (voir searchPosition).
  evaluate(fen, depth = 14, multipv = 1, history = null, opts = {}) {
    return new Promise((resolve, reject) => {
      this.jobs.push({ args: [fen, depth, multipv, history, opts], opts, resolve, reject });
      this._pump();
    });
  }

  cancel() {
    this.epoch++;
    for (const j of this.jobs.splice(0)) j.resolve({ stale: true });
    for (const e of this.engines) e.cancel();
  }

  terminate() {
    this.cancel();
    for (const e of this.engines) e.terminate();
  }

  _next() {
    this.jobs = this.jobs.filter((j) => {
      if (!(j.opts.unwanted && j.opts.unwanted())) return true;
      j.resolve({ stale: true });
      return false;
    });
    let k = 0;
    this.jobs.forEach((j, i) => {
      if ((j.opts.priority || 0) < (this.jobs[k].opts.priority || 0)) k = i;
    });
    return this.jobs.splice(k, 1)[0];
  }

  _pump() {
    while (this.idle.length) {
      const job = this._next();
      if (!job) return;
      this._run(this.idle.shift(), job);
    }
  }

  async _run(engine, job) {
    try {
      job.resolve(await engine.evaluate(...job.args));
      this.idle.push(engine);
    } catch (e) {
      // Moteur mort (mémoire insuffisante sur un téléphone, par exemple) : les autres continuent.
      this.engines = this.engines.filter((x) => x !== engine);
      engine.terminate();
      if (this.engines.length) {
        this.jobs.unshift(job);
      } else {
        job.reject(e);
        for (const j of this.jobs.splice(0)) j.reject(e);
      }
    }
    this._pump();
  }
}

// Nombre de moteurs selon l'appareil : on laisse un cœur à la page, et on reste prudent sur
// téléphone (mémoire, chauffe).
export function poolSize({ cores, memory, mobile } = {}) {
  const free = (cores || 2) - 1;
  const max = mobile || (memory && memory <= 4) ? 3 : 6;
  return Math.max(1, Math.min(max, free));
}
