import { pieceSvg } from './boards/pieces.js';

// Chaque thème associe les couleurs de l'échiquier et celles des pièces qui vont avec.
// hl : dernier coup ; coord : coordonnées. wf, ws : fond et contour des Blancs ; bf, bs, bd : fond, contour et détails des Noirs.
export const THEMES = {
  lune: { name: 'Lune', light: '#a3a2a0', dark: '#7e7c79', hl: 'rgba(110, 172, 212, 0.62)', coord: '#262c3d', wf: '#fafafa', ws: '#161617', bf: '#4d4d50', bs: '#0e0e0f', bd: '#c9c9ce' },
  bleu: { name: 'Bleu', light: '#e6ebf2', dark: '#8ca0bc', night: ['#c6cfdc', '#6b7d99'], wf: '#ffffff', ws: '#000000', bf: '#3f4656', bs: '#10131b', bd: '#ececec' },
  ardoise: { name: 'Ardoise', light: '#dcd9d5', dark: '#7e7b78', wf: '#f6f5f3', ws: '#2b2a29', bf: '#55524f', bs: '#1d1c1b', bd: '#d8d4cf' },
  foret: { name: 'Forêt', light: '#eeeed2', dark: '#769656', wf: '#ffffff', ws: '#1f2a1a', bf: '#363b33', bs: '#141812', bd: '#e6e8dc' },
  bois: { name: 'Bois', light: '#f0d9b5', dark: '#b58863', wf: '#fffaf0', ws: '#3a2616', bf: '#4a3326', bs: '#20140c', bd: '#ecd9c0' },
  ocean: { name: 'Océan', light: '#dee3e6', dark: '#8ca2ad', wf: '#ffffff', ws: '#1b2a36', bf: '#2f4558', bs: '#0f1a23', bd: '#dbe6ee' },
  nuit: { name: 'Nuit', light: '#8e93a3', dark: '#454a5c', wf: '#eceef5', ws: '#12141c', bf: '#1b1d27', bs: '#0a0b10', bd: '#aab0c4' },
  sable: { name: 'Sable doré', light: '#efe6d0', dark: '#c2a878', wf: '#fffdf6', ws: '#3b2f17', bf: '#3d3a33', bs: '#17140d', bd: '#e8dfc8' },
};

// L'ancienne version enregistrait « ardoise » sans que personne ne l'ait choisi : on ne reprend de
// l'ancienne clé que les autres thèmes.
const KEY = 'chess-board';
let current = 'lune';
try {
  const old = localStorage.getItem('chess-theme');
  const s = localStorage.getItem(KEY) || (old !== 'ardoise' && old);
  if (s && THEMES[s]) current = s;
} catch {
  /* stockage indisponible : thème par défaut */
}
const night = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
if (night) night.addEventListener('change', () => paint());

const cache = new Map();
const listeners = new Set();
export const getThemeId = () => current;
export const onThemeChange = (fn) => listeners.add(fn);

// Adresse de l'image d'une pièce ("wk", "bp"...) aux couleurs du thème.
export function pieceUrl(code) {
  const key = current + code;
  if (cache.has(key)) return cache.get(key);
  const t = THEMES[current];
  const svg = pieceSvg(code, code[0] === 'w' ? { fill: t.wf, stroke: t.ws, detail: t.ws } : { fill: t.bf, stroke: t.bs, detail: t.bd });
  const url = 'data:image/svg+xml;base64,' + btoa(svg);
  cache.set(key, url);
  return url;
}

function paint() {
  const t = THEMES[current];
  const [light, dark] = night && night.matches && t.night ? t.night : [t.light, t.dark];
  const r = document.documentElement.style;
  r.setProperty('--light', light);
  r.setProperty('--dark', dark);
  for (const [name, value] of [['--hl', t.hl], ['--coord', t.coord]]) value ? r.setProperty(name, value) : r.removeProperty(name);
}

// Applique le thème enregistré, ou celui que l'utilisateur vient de choisir.
export function applyTheme(id) {
  if (id && !THEMES[id]) return;
  if (id) {
    current = id;
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* ignoré */
    }
  }
  paint();
  listeners.forEach((fn) => fn());
}
