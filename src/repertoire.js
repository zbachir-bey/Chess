// Lecture d'une note comme répertoire : ce que je joue contre quoi, et quelles positions réviser.
// Fonctions pures : ni écran, ni stockage. Un « trajet » est la liste des nœuds depuis la racine.
import { epdKey } from './book-hash.js';

export const SESSION_MAX = 20; // positions par séance de révision

const turnOf = (n) => n.fen.split(' ')[1];
export const keyOf = (n) => epdKey(n.fen);

// Numéro devant un coup ; i : rang du coup dans la partie, à partir de 0.
export const moveNumber = (i) => (i % 2 === 0 ? `${i / 2 + 1}.` : `${(i - 1) / 2 + 1}...`);

// « 1. e4 c5 2. Nf3 » pour un trajet.
export const lineText = (trail) =>
  trail.slice(1).map((n, i) => (i % 2 === 0 ? `${moveNumber(i)} ${n.san}` : n.san)).join(' ');

// Coups communs à toute la note, avant le premier embranchement.
export function trunk(root) {
  const t = [root];
  while (t[t.length - 1].children.length === 1) t.push(t[t.length - 1].children[0]);
  return t;
}

const FIRST = ['e4', 'd4', 'c4', 'Nf3'];

// Classe les notes : par camp, puis par premier coup. Pour les Noirs, c'est « contre quoi » je joue.
// Rend [{ side, groups: [{ san, notes }], missing }] ; san vaut null si la note est vide ou commence
// par plusieurs coups ; missing : premiers coups courants sans réponse avec les Noirs.
export function classify(notes) {
  return ['w', 'b']
    .map((side) => {
      const mine = notes.filter((n) => n.side === side);
      const by = new Map();
      for (const n of mine) {
        const first = n.root.children;
        const san = first.length === 1 ? first[0].san : null;
        if (!by.has(san)) by.set(san, []);
        by.get(san).push(n);
      }
      const rank = (s) => (s === null ? 99 : FIRST.includes(s) ? FIRST.indexOf(s) : 50);
      const groups = [...by].map(([san, list]) => ({ san, notes: list })).sort((a, b) => rank(a.san) - rank(b.san) || String(a.san).localeCompare(String(b.san)));
      // Un premier coup n'est couvert que si la note contient une réponse.
      const covered = new Set(mine.flatMap((n) => n.root.children.filter((c) => c.children.length).map((c) => c.san)));
      return { side, groups, missing: side === 'b' && covered.size ? FIRST.filter((s) => !covered.has(s)) : [] };
    })
    .filter((s) => s.groups.length);
}

export const countMoves = (n) => n.children.reduce((s, c) => s + 1 + countMoves(c), 0);
export const countLines = (n) => (n.children.length ? n.children.reduce((s, c) => s + countLines(c), 0) : 1);

// Positions où c'est à moi de jouer et où la note a une réponse, sans doublon : clé -> premier trajet.
export function positions(root, side, from = [root]) {
  const out = new Map();
  const walk = (trail) => {
    const n = trail[trail.length - 1];
    if (n.children.length && turnOf(n) === side && !out.has(keyOf(n))) out.set(keyOf(n), trail);
    for (const c of n.children) walk([...trail, c]);
  };
  walk(from);
  return out;
}

const isDue = (p, today) => !!p && !p.done && p.due <= today;

// Ce qu'il y a à réviser : { due, fresh } (clés à revoir, clés jamais vues). progress : clé -> état.
export function dueKeys(note, progress, today) {
  const keys = [...positions(note.root, note.side).keys()];
  return { due: keys.filter((k) => isDue(progress[k], today)), fresh: keys.filter((k) => !progress[k]) };
}

// Prochaine position à demander : d'abord dans la suite de la ligne en cours, sinon ailleurs dans la note.
export function nextTrail(root, side, todo, current = null) {
  for (const start of current ? [current, [root]] : [[root]]) {
    for (const [key, trail] of positions(root, side, start)) if (todo.has(key)) return trail;
  }
  return null;
}

// Réponses acceptées à une position, y compris celles notées ailleurs après une transposition.
// Rend [{ child, trail }], celles du trajet demandé en premier.
export function answers(root, trail) {
  const here = trail[trail.length - 1];
  const key = keyOf(here);
  const out = here.children.map((child) => ({ child, trail }));
  const walk = (t) => {
    const n = t[t.length - 1];
    if (n !== here && keyOf(n) === key) {
      for (const child of n.children) if (!out.some((x) => x.child.uci === child.uci)) out.push({ child, trail: t });
    }
    for (const c of n.children) walk([...t, c]);
  };
  walk([root]);
  return out;
}
