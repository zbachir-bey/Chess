// Petit utilitaire UCI partagé entre le navigateur (Worker) et le test Node.

export function parseInfoLine(line) {
  if (!line.startsWith('info') || !line.includes(' score ')) return null;
  if (/lowerbound|upperbound/.test(line)) return null;
  const s = line.match(/score (cp|mate) (-?\d+)/);
  const pv = line.match(/ pv (.+)$/);
  const d = line.match(/ depth (\d+)/);
  const mp = line.match(/ multipv (\d+)/);
  if (!s || !pv) return null;
  return {
    kind: s[1],
    value: Number(s[2]),
    pv: pv[1].trim().split(/\s+/),
    depth: d ? Number(d[1]) : 0,
    multipv: mp ? Number(mp[1]) : 1,
  };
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

// Lance une recherche. Avec multipv > 1, le résultat contient aussi `alt` : la deuxième meilleure
// ligne ({ cp, best, pv, depth }, toujours du point de vue des Blancs), ou null s'il n'y a qu'un seul
// coup légal. history ({ start, moves }) rejoue les coups précédents, pour que le moteur connaisse
// les répétitions.
// Le moteur oublie tout avant chaque recherche : le résultat ne dépend alors que de la position, pas de
// l'ordre des recherches ni du nombre de moteurs. Une même partie reçoit donc les mêmes notes partout.
// nodes : plafond de positions explorées, pour qu'une position compliquée ne bloque pas l'analyse. Il
// se compte en positions et non en secondes, pour donner le même résultat sur un appareil lent.
export function searchPosition(send, subscribe, fen, depth, multipv = 1, history = null, { nodes } = {}) {
  return new Promise((resolve) => {
    const lines = new Map(); // numéro de ligne -> dernière info reçue
    const off = subscribe((line) => {
      const info = parseInfoLine(line);
      if (info) {
        lines.set(info.multipv, info);
      } else if (line.startsWith('bestmove')) {
        off();
        const mv = line.split(/\s+/)[1];
        const first = lines.get(1) || { kind: 'cp', value: 0, pv: [], depth: 0 };
        // Recherche plafonnée : le dernier coup annoncé peut ne pas correspondre au score affiché.
        const best = first.pv[0] || (mv && mv !== '(none)' ? mv : null);
        const rec = toWhiteRecord({ ...first, best }, fen);
        if (multipv > 1) {
          const second = lines.get(2);
          rec.alt = second && second.pv.length ? { ...toWhiteRecord({ ...second, best: second.pv[0] }, fen) } : null;
          // Au-delà de deux lignes (exercices) : toutes les lignes, de la meilleure à la moins bonne.
          if (multipv > 2) rec.lines = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => toWhiteRecord({ ...l, best: l.pv[0] }, fen));
        }
        resolve(rec);
      }
    });
    send('ucinewgame');
    send('setoption name MultiPV value ' + multipv);
    send('position fen ' + (history ? `${history.start} moves ${history.moves.join(' ')}` : fen));
    send('go depth ' + depth + (nodes ? ' nodes ' + nodes : ''));
  });
}
