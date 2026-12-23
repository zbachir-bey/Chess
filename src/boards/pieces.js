// Pièces dessinées pour ce site : un croissant de lune à la place de la croix du roi.
// Repère de 45 x 45. Couleurs : voir THEMES (src/themes.js).
const base = '<rect x="10" y="33.6" width="25" height="6" rx="2.4"/>';
const collar = (x, w) => `<rect x="${x}" y="29.4" width="${w}" height="4.4" rx="2"/>`;

// Croissant ouvert vers le haut à droite. Sur le roi noir, il est clair : on le voit même en petit.
const MOON = '<path d="M23 1.700a6.3 6.3 0 1 0 5.6 7.8 4.9 4.9 0 1 1-5.6-7.800z"/>';

// Corps de chaque pièce : formes pleines à contour, de l'arrière vers l'avant.
const BODY = {
  p:
    '<path d="M22.5 20c-3.4 0-4.4 3.6-5.6 7-1 2.9-4 4.3-4 7.600h19.200c0-3.3-3-4.7-4-7.6-1.2-3.4-2.2-7-5.6-7z"/>' +
    '<circle cx="22.5" cy="14.2" r="5.3"/><rect x="16.7" y="19" width="11.6" height="3.4" rx="1.7"/><rect x="11.5" y="34" width="22" height="5.6" rx="2.3"/>',
  r:
    '<path d="M15.8 17.500h13.400l1.3 12.500h-16z"/>' +
    '<path d="M12.6 8.600h3.900c.6 0 1 .4 1 1v2h2.700v-2c0-.6.4-1 1-1h2.600c.6 0 1 .4 1 1v2h2.700v-2c0-.6.4-1 1-1h3.900c.6 0 1 .4 1 1v5.600c0 2-1.7 3.6-3.7 3.600H15.300c-2 0-3.7-1.6-3.7-3.600V9.600c0-.6.4-1 1-1z"/>' +
    collar(13, 19) + base,
  n:
    '<path d="M14.2 34c0-5.8 6.9-7.8 7.5-12.4-2.3 1.9-4.9 1.8-6.7 3.9-1.3 1.6-3.8 1.8-5.1.1-1.2-1.5-.7-3.2.4-4.6 2-2.6 2.5-5.5 4.6-8.2.8-1 1.6-1.8 2.3-2.400l-.4-4c-.1-.8.7-1.3 1.4-.9 1.7.9 3.1 2 4 3.300C30.9 9.6 35.4 18 33.2 34z"/>' + base,
  b:
    '<path d="M22.5 9.800c-5.8 3.8-9 8.2-9 12.7 0 3.5 2.3 6 4.7 7.500h8.600c2.4-1.5 4.7-4 4.7-7.5 0-4.5-3.2-8.9-9-12.700z"/>' +
    '<circle cx="22.5" cy="7.9" r="2.7"/>' + collar(14.5, 16) + base,
  q:
    '<path d="M8.9 15.200l4.7 15.300h17.800l4.7-15.3-6.5 6.3-.9-9.8-4.3 8.3-1.9-9.5-1.9 9.5-4.3-8.3-.9 9.800z"/>' +
    '<circle cx="8.3" cy="13.8" r="2.3"/><circle cx="15.9" cy="10" r="2.3"/><circle cx="22.5" cy="8.4" r="2.3"/><circle cx="29.1" cy="10" r="2.3"/><circle cx="36.7" cy="13.8" r="2.3"/>' +
    collar(12.5, 20) + base,
  k:
    '<path d="M21 13h3v7h-3z"/>' +
    '<path d="M22.5 19.2c-2.9-4-13.5-3.9-13.5 3.2 0 3.2 2.6 5 4 8.100h19c1.4-3.1 4-4.9 4-8.1 0-7.1-10.6-7.2-13.5-3.200z"/>' +
    MOON +
    collar(12.5, 20) + base,
};
// Traits intérieurs.
const LINES = {
  p: '',
  r: '',
  n: '<path d="M25.5 13.500c4 3.3 5.3 9 4.7 16"/>',
  b: '<path d="M25.6 15.400l-4.2 5.8"/>',
  q: '',
  k: '<path d="M22.5 19.500v7"/>',
};
const EYE = '<circle cx="17.5" cy="15.7" r="1.3"/>';

// Image d'une pièce (« wk », « bp »...). c : { fill, stroke, detail }.
export function pieceSvg(code, c) {
  const t = code[1];
  const dark = code[0] === 'b';
  // Ombre douce à droite, reflet à gauche : la forme est reprise comme masque.
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45" width="180" height="180">' +
    `<defs><clipPath id="c">${BODY[t]}</clipPath></defs>` +
    `<g fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5" stroke-linejoin="round">${BODY[t]}</g>` +
    `<g clip-path="url(#c)"><path d="M28.5 0c-1.5 12 3 20 1 33l-1 12H45V0z" fill="#000" opacity="${dark ? 0.24 : 0.12}"/>` +
    (dark ? '<path d="M0 0h18c-3 14-1 22-4 45H0z" fill="#fff" opacity="0.1"/>' : '') +
    '</g>' +
    (dark && t === 'k' ? `<g fill="${c.detail}" stroke="${c.stroke}" stroke-width="1.5" stroke-linejoin="round">${MOON}</g>` : '') +
    `<g fill="none" stroke="${c.detail}" stroke-width="1.5" stroke-linecap="round">${LINES[t]}</g>` +
    (t === 'n' ? `<g fill="${c.detail}">${EYE}</g>` : '') +
    '</svg>'
  );
}
