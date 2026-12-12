import { Chess } from 'chess.js';

export const CLASS_ORDER = ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];

export const CLASSES = {
  brilliant: { label: 'Brillant', sym: '!!', color: '#1baca6' },
  best: { label: 'Meilleur coup', sym: '★', color: '#7fb069' },
  excellent: { label: 'Excellent', sym: '!', color: '#96bc4b' },
  good: { label: 'Bon coup', sym: '✓', color: '#7d8f69' },
  inaccuracy: { label: 'Imprécision', sym: '?!', color: '#e6b422' },
  mistake: { label: 'Erreur', sym: '?', color: '#e58f2a' },
  blunder: { label: 'Gaffe', sym: '??', color: '#ca3431' },
};

// Probabilité de gain (0-100) du point de vue des Blancs, à partir des centipions.
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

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

const toMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });

export function sanOf(fen, uci) {
  try {
    return new Chess(fen).move(toMove(uci)).san;
  } catch {
    return uci;
  }
}

// Matériel perdu par le joueur si on suit les 2 premiers coups de la meilleure suite après son coup.
function lostMaterial(move, pvAfter) {
  const base = material(new Chess(move.before), move.color);
  const c = new Chess(move.after);
  for (const u of pvAfter.slice(0, 2)) {
    try {
      c.move(toMove(u));
    } catch {
      break;
    }
  }
  return base - material(c, move.color);
}

// move : coup chess.js (verbose), e0 : eval avant le coup, e1 : eval après le coup.
export function classifyMove(move, e0, e1) {
  const w0 = winPct(e0.cp);
  const w1 = winPct(e1.cp);
  const mb = move.color === 'w' ? w0 : 100 - w0;
  const ma = move.color === 'w' ? w1 : 100 - w1;
  const played = move.from + move.to + (move.promotion || '');
  const isBest = move.san.endsWith('#') || played === e0.best;
  const loss = isBest ? 0 : Math.max(0, mb - ma);

  let cls;
  if (isBest) cls = 'best';
  else if (loss <= 2) cls = 'excellent';
  else if (loss <= 5) cls = 'good';
  else if (loss <= 10) cls = 'inaccuracy';
  else if (loss <= 20) cls = 'mistake';
  else cls = 'blunder';

  // Brillant (heuristique) : excellent coup qui sacrifie au moins une pièce mineure
  // sans dégrader la position.
  if ((cls === 'best' || cls === 'excellent') && ma >= 45 && e1.pv && e1.pv.length) {
    if (lostMaterial(move, e1.pv) >= 3) cls = 'brilliant';
  }

  const accuracy = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
  return {
    cls,
    loss,
    mb,
    ma,
    accuracy,
    bestUci: e0.best,
    bestSan: e0.best ? sanOf(move.before, e0.best) : null,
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
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  return {
    w: { accuracy: mean(out.w.acc), counts: out.w.counts },
    b: { accuracy: mean(out.b.acc), counts: out.b.counts },
  };
}
