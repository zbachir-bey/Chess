// Flèches et cercles dessinés sur une note : { arrows: [{ from, to, c }], circles: [{ sq, c }] }.
// `c` est la lettre de couleur du PGN (R, B, Y, G), pas une couleur CSS : une note importée ne peut
// donc rien injecter dans la page. L'export utilise %cal et %csl, compris par Lichess et ChessBase.
export const MARK_COLORS = { Y: '#e0a030', R: '#d9534f', B: '#4a90d9', G: '#7fb069' };
export const MARK_NAMES = { Y: 'Orange', R: 'Rouge', B: 'Bleu', G: 'Vert' };
export const letterOf = (color) => Object.keys(MARK_COLORS).find((k) => MARK_COLORS[k] === color) || 'Y';
const MAX = 64;
const isSq = (s) => typeof s === 'string' && /^[a-h][1-8]$/.test(s);
const isColor = (c) => typeof c === 'string' && Object.hasOwn(MARK_COLORS, c);

export const hasMarks = (n) => !!((n.arrows && n.arrows.length) || (n.circles && n.circles.length));

// Ajoute une marque ; la redessiner à l'identique l'efface, dans une autre couleur la recolore.
// from === to : un cercle.
export function toggleMark(node, from, to, c) {
  const circle = from === to;
  const key = circle ? 'circles' : 'arrows';
  const list = node[key] || [];
  const same = (m) => (circle ? m.sq === from : m.from === from && m.to === to);
  const old = list.find(same);
  const next = list.filter((m) => !same(m));
  if (!old || old.c !== c) next.push(circle ? { sq: from, c } : { from, to, c });
  if (next.length) node[key] = next.slice(-MAX);
  else delete node[key];
}

export function clearMarks(node) {
  delete node.arrows;
  delete node.circles;
}

// Marques d'un fichier inconnu : seules les entrées valides sont gardées.
export function cleanMarks(src) {
  const out = {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const arrows = arr(src.arrows).filter((a) => a && isSq(a.from) && isSq(a.to) && a.from !== a.to && isColor(a.c));
  const circles = arr(src.circles).filter((x) => x && isSq(x.sq) && isColor(x.c));
  if (arrows.length) out.arrows = arrows.slice(0, MAX).map(({ from, to, c }) => ({ from, to, c }));
  if (circles.length) out.circles = circles.slice(0, MAX).map(({ sq, c }) => ({ sq, c }));
  return out;
}

// Au format attendu par les plateaux (setArrows).
export const boardMarks = (n) => [
  (n.arrows || []).map((a) => ({ from: a.from, to: a.to, color: MARK_COLORS[a.c] })),
  (n.circles || []).map((x) => ({ sq: x.sq, color: MARK_COLORS[x.c] })),
];

export function pgnMarks(n) {
  const out = [];
  if (n.circles && n.circles.length) out.push(`[%csl ${n.circles.map((x) => x.c + x.sq).join(',')}]`);
  if (n.arrows && n.arrows.length) out.push(`[%cal ${n.arrows.map((a) => a.c + a.from + a.to).join(',')}]`);
  return out.join('');
}
