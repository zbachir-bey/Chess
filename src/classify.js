import { Chess } from 'chess.js';

// Les dix notes de Game Review sur Chess.com, dans le même ordre.
export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

export const CLASSES = {
  brilliant: { label: 'Brillant', sym: '!!', color: '#1baca6' },
  great: { label: 'Très bon coup', sym: '!', color: '#5c8bb0' },
  best: { label: 'Meilleur coup', sym: '★', color: '#81b64c' },
  excellent: { label: 'Excellent', sym: '👍', color: '#96bc4b' },
  good: { label: 'Bon coup', sym: '✓', color: '#7d8f69' },
  book: { label: 'Théorie', sym: '📖', color: '#a88865' },
  inaccuracy: { label: 'Imprécision', sym: '?!', color: '#e6b422' },
  mistake: { label: 'Erreur', sym: '?', color: '#e58f2a' },
  miss: { label: 'Occasion manquée', sym: '✗', color: '#ee6b55' },
  blunder: { label: 'Gaffe', sym: '??', color: '#ca3431' },
};

/* ---------- Points attendus (« Expected Points » de Chess.com) ---------- */

// Chess.com convertit l'évaluation en points attendus (0 à 1) en tenant compte du classement du
// joueur : un pion de plus est presque une victoire pour un maître, beaucoup moins pour un débutant.
// La formule exacte n'est pas publiée. Ici : une courbe logistique dont la pente croît avec l'Elo.
// À ajuster avec `npm run calibrate` quand on dispose de parties notées par Chess.com.
export const K_DEFAULT = 0.003; // sans Elo connu (courbe plus plate que Lichess : 0.00368)
const K_LOW = 0.0024; // Elo <= 800
const K_HIGH = 0.0037; // Elo >= 2400

export function kForElo(elo) {
  const e = Number(elo);
  if (!isFinite(e) || e <= 0) return K_DEFAULT;
  const t = Math.max(0, Math.min(1, (e - 800) / (2400 - 800)));
  return K_LOW + t * (K_HIGH - K_LOW);
}

// Probabilité de gain (0-100) du point de vue des Blancs, à partir des centipions.
export const winPct = (cp, elo) => 100 / (1 + Math.exp(-kForElo(elo) * cp));

// Seuils de Chess.com (publiés) en points attendus perdus, exprimés en %.
// Les autres valeurs (Brillant, Très bon coup, Occasion manquée) suivent les définitions publiées
// de Chess.com, dont les chiffres ne le sont pas : ce sont des estimations à caler.
export const RULES = {
  excellent: 2, // perte <= 2 % : Excellent
  good: 5, // <= 5 % : Bon coup
  inaccuracy: 10, // <= 10 % : Imprécision
  mistake: 20, // <= 20 % : Erreur, au-delà : Gaffe
  sacrificeMaterial: 3, // matériel cédé pour parler de sacrifice de pièce (Chess.com : « good piece sacrifice »)
  brilliantMinAfter: 45, // « pas en mauvaise position après le coup »
  brilliantMaxAlt: 90, // « pas déjà gagnant sans le sacrifice » : la meilleure autre idée reste sous ce seuil
  greatGapLow: 10, // « seul bon coup » : écart avec le 2e meilleur coup, Elo <= 800 (plus généreux)
  greatGapHigh: 15, // idem, Elo >= 2000
  missWin: 70, // seuil de « position gagnante » pour une occasion manquée
  missMinLoss: 10,
  missPrevLoss: 10, // l'adversaire vient de commettre une erreur d'au moins ce poids
  missNotLost: 30, // en dessous, après le coup, on parle de gaffe et non d'occasion manquée
  missedMateBelow: 97,
  shortMate: 2, // mat en 2 coups ou moins : le laisser passer est toujours une occasion manquée
};

export const greatGap = (elo) => {
  const e = Number(elo);
  const t = isFinite(e) && e > 0 ? Math.max(0, Math.min(1, (e - 800) / 1200)) : 0.5;
  return RULES.greatGapLow + t * (RULES.greatGapHigh - RULES.greatGapLow);
};

export function fmtEval(cp) {
  if (Math.abs(cp) >= 9000) {
    const n = Math.round((10000 - Math.abs(cp)) / 10);
    return (cp < 0 ? '-' : '') + 'M' + Math.max(n, 0);
  }
  const v = (cp / 100).toFixed(1);
  return cp > 0 ? '+' + v : v;
}

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function material(chess, color) {
  let s = 0;
  for (const row of chess.board()) {
    for (const p of row) {
      if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
    }
  }
  return s;
}

export const uciOf = (m) => m.from + m.to + (m.promotion || '');
const toMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });

export function sanOf(fen, uci) {
  try {
    return new Chess(fen).move(toMove(uci)).san;
  } catch {
    return uci;
  }
}

function isCaptureUci(chess, uci) {
  try {
    const t = toMove(uci);
    return chess.moves({ verbose: true }).some((m) => m.from === t.from && m.to === t.to && !!m.captured);
  } catch {
    return false;
  }
}

// Matériel gagné (+) ou cédé (-) par le joueur à la fin de l'échange que prévoit le moteur après son
// coup : on suit la meilleure suite tant que le coup suivant est une prise (6 demi-coups au plus).
export function sacrificeDelta(move, pvAfter) {
  const base = material(new Chess(move.before), move.color);
  const c = new Chess(move.after);
  const pv = pvAfter || [];
  for (let k = 0; k < Math.min(pv.length, 6); k++) {
    try {
      c.move(toMove(pv[k]));
    } catch {
      break;
    }
    if (!(pv[k + 1] && isCaptureUci(c, pv[k + 1]))) break;
  }
  return material(c, move.color) - base;
}

// Gain net du camp au trait s'il prend sur `sq`, échange sur cette case compris.
function exchangeGain(c, sq) {
  const takes = c.moves({ verbose: true }).filter((m) => m.captured && m.to === sq).sort((a, b) => VAL[a.piece] - VAL[b.piece]);
  if (!takes.length) return 0;
  c.move(takes[0]);
  const gain = VAL[takes[0].captured] - exchangeGain(c, sq);
  c.undo();
  return Math.max(0, gain);
}

const bestGain = (c) => {
  const squares = new Set(c.moves({ verbose: true }).filter((m) => m.captured).map((m) => m.to));
  return Math.max(0, ...[...squares].map((sq) => exchangeGain(c, sq)));
};

// Matériel que le coup laisse prendre, même si l'adversaire a intérêt à refuser. On déduit ce que le
// joueur reprend sur la même case, et on ignore la prise s'il récupère autant ailleurs : un échange
// n'est pas un sacrifice.
// prevFen : position après le coup précédent du joueur. Une pièce déjà en prise à ce moment-là, que
// l'adversaire n'a pas prise, n'est pas offerte une deuxième fois.
export function offeredMaterial(move, prevFen) {
  const c = new Chess(move.after);
  const prev = prevFen ? new Chess(prevFen) : null;
  let most = 0;
  for (const m of c.moves({ verbose: true })) {
    if (!m.captured || VAL[m.captured] < RULES.sacrificeMaterial) continue;
    if (prev && m.to !== move.to && prev.get(m.to)?.color === move.color && exchangeGain(prev, m.to) >= RULES.sacrificeMaterial) continue;
    c.move(m);
    const traded = bestGain(c) >= VAL[m.captured];
    const net = VAL[m.captured] - exchangeGain(c, m.to);
    c.undo();
    if (!traded) most = Math.max(most, net);
  }
  return most - (move.captured ? VAL[move.captured] : 0);
}

// La ligne `ucis`, jouée depuis `fen`, coûte-t-elle une pièce à `color` ? On regarde le bilan à chaque
// position calme (hors échange en cours) : un échec intermédiaire ne cache pas la perte.
export function losesMaterial(fen, ucis, color) {
  const c = new Chess(fen);
  const base = material(c, color);
  const pv = ucis || [];
  let exchangeGoesOn = false;
  // Quatre demi-coups suffisent (un échec intermédiaire puis la prise), plus la fin de l'échange.
  for (let k = 0; k < pv.length && (k < 4 || exchangeGoesOn); k++) {
    try {
      c.move(toMove(pv[k]));
    } catch {
      break;
    }
    exchangeGoesOn = !!pv[k + 1] && isCaptureUci(c, pv[k + 1]);
    if (!exchangeGoesOn && material(c, color) - base <= -RULES.sacrificeMaterial) return true;
  }
  return false;
}

// move : coup chess.js (verbose), e0 : évaluation avant le coup (valeur après le meilleur coup),
// e1 : évaluation après le coup joué.
// opts : { elo, book: {name, eco}|null, prevLoss (perte de l'adversaire au coup précédent, en %),
//          other: { win, mates, losesMaterial } (meilleure suite sans le coup joué : % du joueur, mat
//          forcé ou non, perte de matériel ou non), recapture (reprise sur la case où l'adversaire vient de prendre : jamais
//          « Très bon coup »), gap (écart en % avec le 2e meilleur coup, si le coup joué est le premier) }
export function classifyMove(move, e0, e1, opts = {}) {
  const elo = opts.elo;
  const sgn = move.color === 'w' ? 1 : -1;
  const side = (w) => (sgn === 1 ? w : 100 - w);
  const mb = side(winPct(e0.cp, elo));
  const ma = side(winPct(e1.cp, elo));
  const played = uciOf(move);
  const isBest = move.san.endsWith('#') || played === e0.best;
  const loss = isBest ? 0 : Math.max(0, mb - ma);
  // La précision se calcule sur la courbe par défaut, indépendante de l'Elo (calée sur Chess.com).
  const accLoss = isBest || opts.book ? 0 : Math.max(0, side(winPct(e0.cp)) - side(winPct(e1.cp)));

  const near = loss <= RULES.excellent;
  const accepted = near && !opts.book && e1.pv && e1.pv.length ? sacrificeDelta(move, e1.pv) : 0;
  // Pièce offerte que le moteur conseille de laisser : c'est aussi un sacrifice, si le coup vaut le meilleur.
  const canOffer = (isBest || loss <= 0.5) && !opts.book && !move.san.endsWith('#');
  const sacrifice = canOffer ? Math.min(accepted, -offeredMaterial(move, opts.prevFen)) : accepted;
  // e0 se lit après le meilleur coup : il reste donc un coup de moins avant le mat.
  const mateLeft = (cp) => (sgn * cp >= 9000 ? Math.round((10000 - Math.abs(cp)) / 10) : Infinity);
  const shortMateMissed = !isBest && mateLeft(e0.cp) + 1 <= RULES.shortMate && mateLeft(e1.cp) > mateLeft(e0.cp);
  const isSacrifice = sacrifice <= -RULES.sacrificeMaterial && ma >= RULES.brilliantMinAfter;
  const gap = opts.gap ?? null;
  const other = opts.other || null;

  let cls;
  if (opts.book) {
    cls = 'book';
  } else if (shortMateMissed && ma >= RULES.missNotLost) {
    cls = 'miss';
  } else if (isSacrifice && other && !other.losesMaterial && (other.win < RULES.brilliantMaxAlt || (mateLeft(e1.cp) < Infinity && !other.mates))) {
    // Un sacrifice qui force le mat reste brillant même en position gagnante, si rien d'autre ne mate.
    // Sans autre suite connue (`other`), le sacrifice peut être une perte forcée : pas de Brillant.
    cls = 'brilliant';
  } else if ((isBest || loss <= 0.5) && !move.san.endsWith('#') && gap != null && gap >= greatGap(elo) && !opts.recapture) {
    cls = 'great';
  } else if (isBest) {
    cls = 'best';
  } else {
    const mateMissed = (sgn === 1 ? e0.cp >= 9000 : e0.cp <= -9000) && ma < RULES.missedMateBelow;
    const chanceMissed =
      (opts.prevLoss || 0) >= RULES.missPrevLoss && mb >= RULES.missWin && ma < RULES.missWin && loss >= RULES.missMinLoss;
    if ((mateMissed || chanceMissed) && ma >= RULES.missNotLost) cls = 'miss';
    else if (loss <= RULES.excellent) cls = 'excellent';
    else if (loss <= RULES.good) cls = 'good';
    else if (loss <= RULES.inaccuracy) cls = 'inaccuracy';
    else if (loss <= RULES.mistake) cls = 'mistake';
    else cls = 'blunder';
  }

  const accuracy = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * accLoss) - 3.1669));
  return {
    cls,
    loss: opts.book ? 0 : loss,
    mb,
    ma,
    accuracy,
    sacrifice,
    gap,
    opening: opts.book || null,
    bestUci: e0.best,
    bestSan: e0.best ? sanOf(move.before, e0.best) : null,
    // L'analyse a-t-elle besoin de la 2e meilleure ligne pour trancher (Très bon coup / Brillant) ?
    wantsAlt: !opts.book && !other && (isSacrifice || ((isBest || loss <= 0.5) && mb >= 12)),
  };
}

export function summarize(game) {
  const out = { w: { acc: [], counts: {} }, b: { acc: [], counts: {} } };
  game.moves.forEach((m, i) => {
    const r = game.results[i];
    if (!r) return;
    const s = out[m.color];
    s.acc.push(r.accuracy);
    s.counts[r.cls] = (s.counts[r.cls] || 0) + 1;
  });
  // Précision globale façon Lichess : moyenne de la moyenne pondérée (les moments tendus comptent
  // plus) et de la moyenne harmonique (une grosse erreur pèse lourd).
  const wp = game.evals.map((e) => (e ? winPct(e.cp) : null));
  const win = Math.max(2, Math.min(8, Math.floor(game.moves.length / 10)));
  const acc = { w: [], b: [] };
  game.moves.forEach((m, i) => {
    const r = game.results[i];
    if (!r) return;
    const seg = wp.slice(i, i + win).filter((x) => x != null);
    const mu = seg.reduce((a, b) => a + b, 0) / (seg.length || 1);
    const sd = Math.sqrt(seg.reduce((a, b) => a + (b - mu) ** 2, 0) / (seg.length || 1));
    acc[m.color].push([r.accuracy, Math.max(0.5, Math.min(12, sd))]);
  });
  const agg = (a) => {
    if (!a.length) return null;
    const wm = a.reduce((s, [x, w]) => s + x * w, 0) / a.reduce((s, [, w]) => s + w, 0);
    const hm = a.length / a.reduce((s, [x]) => s + 1 / Math.max(x, 1), 0);
    return (wm + hm) / 2;
  };
  return {
    w: { accuracy: agg(acc.w), counts: out.w.counts },
    b: { accuracy: agg(acc.b), counts: out.b.counts },
  };
}
