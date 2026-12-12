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
// Courbe un peu plus plate que celle de Lichess (0.00368) : plus proche des notes de Chess.com,
// où un avantage de +2.5 ne vaut pas encore une partie gagnée.
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.003 * cp)) - 1);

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
