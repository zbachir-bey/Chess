// Logique commune aux échiquiers 2D et 3D : fait passer l'affichage d'une position à une autre
// en réutilisant les pièces existantes (pour pouvoir les animer).

export function parseFen(fen) {
  const map = new Map();
  fen
    .split(' ')[0]
    .split('/')
    .forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) f += Number(ch);
        else {
          const color = ch === ch.toUpperCase() ? 'w' : 'b';
          map.set('abcdefgh'[f] + (8 - i), color + ch.toLowerCase());
          f++;
        }
      }
    });
  return map;
}

// map : Map<case, {code, obj}>  (état actuel)
// desired : Map<case, code>      (état voulu)
// move : {from, to} | null       (coup à animer en priorité, avant ou arrière)
// h : { create(sq, code), place(entry, sq), remove(entry), setCode(entry, code) }
export function reconcile(map, desired, move, h) {
  if (move) {
    const mover = map.get(move.from);
    if (mover) {
      map.delete(move.from);
      const captured = map.get(move.to);
      if (captured) {
        map.delete(move.to);
        h.remove(captured);
      }
      const want = desired.get(move.to);
      if (want && mover.code !== want) {
        mover.code = want;
        h.setCode(mover, want);
      }
      map.set(move.to, mover);
      h.place(mover, move.to);
    }
  }

  const extras = [];
  for (const [sq, entry] of [...map]) {
    if (desired.get(sq) !== entry.code) {
      map.delete(sq);
      extras.push(entry);
    }
  }
  for (const [sq, code] of desired) {
    if (map.has(sq)) continue;
    const i = extras.findIndex((e) => e.code === code);
    if (i >= 0) {
      const [entry] = extras.splice(i, 1);
      map.set(sq, entry);
      h.place(entry, sq);
    } else {
      map.set(sq, h.create(sq, code));
    }
  }
  extras.forEach((e) => h.remove(e));
}
