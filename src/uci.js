// Petit utilitaire UCI partagé entre le navigateur (Worker) et le test Node.

export function parseInfoLine(line) {
  if (!line.startsWith('info') || !line.includes(' score ')) return null;
  if (/lowerbound|upperbound/.test(line)) return null;
  const s = line.match(/score (cp|mate) (-?\d+)/);
  const pv = line.match(/ pv (.+)$/);
  const d = line.match(/ depth (\d+)/);
  if (!s || !pv) return null;
  return { kind: s[1], value: Number(s[2]), pv: pv[1].trim().split(/\s+/), depth: d ? Number(d[1]) : 0 };
}

// Convertit un score (du point de vue du camp qui joue) en centipions du point de vue des Blancs.
// Les mats sont ramenés à +/-(10000 - 10*coups).
export function toWhiteRecord(raw, fen) {
  const turn = fen.split(' ')[1] || 'w';
  let cp;
  if (raw.kind === 'mate') {
    const v = raw.value;
    cp = v > 0 ? 10000 - v * 10 : v < 0 ? -(10000 - -v * 10) : -10000;
  } else {
    cp = raw.value;
  }
  if (turn === 'b') cp = -cp;
  return { cp, best: raw.best, pv: raw.pv, depth: raw.depth };
}

export function searchPosition(send, subscribe, fen, depth) {
  return new Promise((resolve) => {
    let last = null;
    const off = subscribe((line) => {
      const info = parseInfoLine(line);
      if (info) {
        last = info;
      } else if (line.startsWith('bestmove')) {
        off();
        const mv = line.split(/\s+/)[1];
        const best = mv && mv !== '(none)' ? mv : null;
        const raw = last || { kind: 'cp', value: 0, pv: [], depth: 0 };
        resolve(toWhiteRecord({ ...raw, best }, fen));
      }
    });
    send('position fen ' + fen);
    send('go depth ' + depth);
  });
}
