// Motifs d'erreur : ce qu'un coup a permis à l'adversaire, et ce qu'il a laissé passer.
// Un motif n'est retenu que si la ligne de Stockfish le confirme par un gain réel. Dans le doute, on dit
// seulement « gain tactique » : une étiquette fausse coûte plus cher qu'une étiquette vague.
import { Chess } from 'chess.js';
import { uciMove, SIDE_FR } from '../facts.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE = { p: 'le pion', n: 'le cavalier', b: 'le fou', r: 'la tour', q: 'la dame', k: 'le roi' };
const other = (c) => (c === 'w' ? 'b' : 'w');
const MIN_GAIN = 2; // points de matériel

// kind : 'allowed' (l'erreur a laissé l'adversaire le faire) ou 'missed' (le joueur aurait pu le faire).
export const MOTIFS = {
  'mate-allowed': { label: 'Mat subi', plural: 'Mats subis' },
  'mate-missed': { label: 'Mat raté', plural: 'Mats ratés' },
  'capture-allowed': { label: 'Pièce laissée en prise', plural: 'Pièces laissées en prise' },
  'capture-missed': { label: 'Pièce gratuite ratée', plural: 'Pièces gratuites ratées' },
  'fork-allowed': { label: 'Fourchette subie', plural: 'Fourchettes subies' },
  'fork-missed': { label: 'Fourchette ratée', plural: 'Fourchettes ratées' },
  'tactic-allowed': { label: 'Gain tactique permis', plural: 'Gains tactiques permis' },
  'tactic-missed': { label: 'Gain tactique raté', plural: 'Gains tactiques ratés' },
};

export function material(fen, color) {
  let s = 0;
  for (const row of new Chess(fen).board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}

function play(fen, ucis, max = 8) {
  const c = new Chess(fen);
  const moves = [];
  for (const u of (ucis || []).slice(0, max)) {
    try {
      moves.push(c.move(uciMove(u)));
    } catch {
      break;
    }
  }
  return moves;
}

// Cibles d'une pièce qui vient de jouer : le roi, une pièce de plus grande valeur, ou une pièce sans défense.
function targets(move) {
  const c = new Chess(move.after);
  const opp = other(move.color);
  const mine = VAL[move.promotion || move.piece];
  return c
    .board()
    .flat()
    .filter((p) => p && p.color === opp && p.type !== 'p' && c.attackers(p.square, move.color).includes(move.to))
    .filter((p) => p.type === 'k' || VAL[p.type] > mine || !c.attackers(p.square, opp).length);
}

// Lit la ligne `pv`, jouée depuis `fen` par le camp au trait. `base` : matériel de référence de ce camp.
// Renvoie { type, gain, text } ou null si la ligne ne gagne rien de net.
export function readLine(fen, pv, base) {
  const moves = play(fen, pv);
  if (!moves.length) return null;
  const first = moves[0];
  const side = first.color;
  const start = base == null ? material(fen, side) : base;

  // Matériel compté seulement quand l'échange est fini : après une réponse adverse, sans prise à suivre.
  let now = null;
  let last = 0;
  for (let k = 1; k < moves.length; k += 2) {
    const next = moves[k + 1];
    if (next && next.captured) continue;
    last = material(moves[k].after, side) - start;
    if (now == null) now = last;
  }
  // Ligne trop courte pour voir une réponse : on ne conclut pas.
  if (now == null) return null;

  if (first.captured && first.captured !== 'p' && now >= MIN_GAIN) {
    const free = !new Chess(first.before).attackers(first.to, other(side)).length;
    return { type: 'capture', gain: now, text: `${first.san} prend ${PIECE[first.captured]} en ${first.to}${free ? ', que rien ne défendait' : ' et garde l\'avantage après les échanges'}.` };
  }
  const hit = targets(first);
  const cashed = moves.find((m, k) => (k === 2 || k === 4) && m.captured && m.captured !== 'p' && m.from === first.to);
  if (hit.length >= 2 && cashed && last >= MIN_GAIN) {
    return { type: 'fork', gain: last, text: `${first.san} attaque à la fois ${hit.slice(0, 2).map((p) => `${PIECE[p.type]} en ${p.square}`).join(' et ')}.` };
  }
  if (last >= MIN_GAIN) return { type: 'tactic', gain: last, text: `${first.san} gagne environ ${last} points de matériel dans la suite (pion = 1).` };
  return null;
}

// before / after : évaluations (centipions, vues des Blancs) avant et après le coup.
// Renvoie au plus un motif permis et un motif raté : [{ id, text }].
export function motifsOf(move, before, after) {
  const s = move.color === 'w' ? 1 : -1;
  const out = [];
  const add = (type, kind, text) => out.push({ id: `${type}-${kind}`, text });

  if (s * after.cp <= -9000 && s * before.cp > -9000) {
    const n = Math.max(1, Math.round((10000 - Math.abs(after.cp)) / 10));
    add('mate', 'allowed', `Après ${move.san}, les ${SIDE_FR[other(move.color)]} ont un mat forcé en ${n}.`);
  } else {
    // Référence : le matériel avant le coup, pour ne pas compter une simple reprise comme un gain.
    const r = readLine(move.after, after.pv, -material(move.before, move.color));
    if (r) add(r.type, 'allowed', r.text);
  }
  if (s * before.cp >= 9000 && s * after.cp < 9000) {
    const n = Math.max(1, Math.round((10000 - Math.abs(before.cp)) / 10));
    add('mate', 'missed', `Il y avait un mat forcé en ${n}.`);
  } else {
    const r = readLine(move.before, before.pv);
    if (r) add(r.type, 'missed', r.text);
  }
  return out;
}
