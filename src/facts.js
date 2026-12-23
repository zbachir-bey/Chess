// Faits calculés à partir des données Stockfish : lignes en notation, raisons d'une erreur,
// commentaire automatique sans IA.
// Rien ici n'invente quoi que ce soit : tout vient du moteur ou des règles du jeu (chess.js).
import { Chess } from 'chess.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_FR = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };
export const SIDE_FR = { w: 'Blancs', b: 'Noirs' };

export const uciMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });
export const moveUci = (m) => m.from + m.to + (m.promotion || '');

export function fenInfo(fen) {
  const f = fen.split(' ');
  return { turn: f[1] || 'w', full: Number(f[5]) || 1 };
}

// Joue une ligne UCI depuis une position. Renvoie le texte ("16.Qb8+ Nxb8 17.Rd8#"), les coups
// (objets chess.js) et la position finale. S'arrête au premier coup illégal.
export function playLine(fen, ucis, maxPlies = 8) {
  const c = new Chess(fen);
  let { full } = fenInfo(fen);
  const parts = [];
  const moves = [];
  for (const u of (ucis || []).slice(0, maxPlies)) {
    let m;
    try {
      m = c.move(uciMove(u));
    } catch {
      break;
    }
    if (m.color === 'w') parts.push(`${full}.${m.san}`);
    else {
      parts.push(moves.length === 0 ? `${full}...${m.san}` : m.san);
      full++;
    }
    moves.push(m);
  }
  return { text: parts.join(' '), sans: moves.map((m) => m.san), moves, fen: c.fen() };
}

export function numberedSan(fen, move) {
  const { full } = fenInfo(fen);
  return `${full}${move.color === 'w' ? '.' : '...'}${move.san}`;
}

function balance(fen, color) {
  let s = 0;
  for (const row of new Chess(fen).board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}

// Variation de matériel (du point de vue de `color`) entre la position de départ et la fin de la ligne.
function materialSwing(fenBefore, ucis, plies, color) {
  const end = playLine(fenBefore, ucis, plies).fen;
  return balance(end, color) - balance(fenBefore, color);
}

export const mateIn = (cp) => Math.max(0, Math.round((10000 - Math.abs(cp)) / 10));

export function evalWords(cp) {
  const a = Math.abs(cp);
  if (a >= 9000) {
    const n = mateIn(cp);
    return n === 0 ? 'mat' : `mat en ${n} pour les ${cp > 0 ? 'Blancs' : 'Noirs'}`;
  }
  if (a < 20) return 'égalité (0.0)';
  return `avantage ${cp > 0 ? 'Blancs' : 'Noirs'} de ${(a / 100).toFixed(1)}`;
}

// Pièce jouée qui se retrouve attaquée sans protection, ou par une pièce de moindre valeur.
function hangingPiece(m) {
  if (m.piece === 'k') return null;
  const opp = m.color === 'w' ? 'b' : 'w';
  const c = new Chess(m.after);
  const attackers = c.attackers(m.to, opp);
  if (!attackers.length) return null;
  const value = VAL[m.promotion || m.piece];
  const lowest = Math.min(...attackers.map((sq) => VAL[c.get(sq).type] || 99));
  const defended = c.attackers(m.to, m.color).length > 0;
  if (!defended) return { piece: PIECE_FR[m.promotion || m.piece], square: m.to, undefended: true };
  if (lowest < value) return { piece: PIECE_FR[m.promotion || m.piece], square: m.to, undefended: false };
  return null;
}

const ART = { p: 'un pion', n: 'un cavalier', b: 'un fou', r: 'une tour', q: 'la dame', k: 'le roi' };
const CENTER = new Set(['d4', 'e4', 'd5', 'e5']);

// Ce que fait un coup, en une courte phrase vérifiable (règles du jeu uniquement) ; null si rien de net.
export function describeMove(m) {
  const opp = m.color === 'w' ? 'b' : 'w';
  const c = new Chess(m.after);
  const out = [];
  if (m.san.endsWith('#')) return 'met échec et mat';
  if (m.san.startsWith('O-O')) out.push('met le roi à l\'abri (roque)');
  if (m.captured) {
    const defended = c.attackers(m.to, opp).length > 0;
    out.push(`prend ${ART[m.captured]}${defended ? '' : ' sans pouvoir être repris'}`);
  }
  if (m.san.includes('+')) out.push('donne échec');
  // Pièces adverses menacées par la pièce qui vient de jouer.
  const threatened = [];
  for (const row of c.board())
    for (const p of row) {
      if (!p || p.color !== opp || p.type === 'k') continue;
      if (!c.attackers(p.square, m.color).includes(m.to)) continue;
      const lowestDef = Math.min(99, ...c.attackers(p.square, opp).map((s) => VAL[c.get(s).type] || 99));
      if (VAL[p.type] > VAL[m.piece] || lowestDef === 99) threatened.push(`${ART[p.type]} en ${p.square}`);
    }
  if (threatened.length >= 2) out.push(`attaque deux pièces à la fois (${threatened.slice(0, 2).join(' et ')})`);
  else if (threatened.length === 1 && !m.captured) out.push(`menace ${threatened[0]}`);
  if (!out.length) {
    if (CENTER.has(m.to) && (m.piece === 'p' || m.piece === 'n')) out.push('occupe le centre');
    else if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === (m.color === 'w' ? '1' : '8')) out.push('développe une pièce');
  }
  return out.length ? out.join(' et ') : null;
}

// Explication gratuite, sans IA : ce que fait le coup, ce que l'adversaire peut répondre, ce que
// fait le meilleur coup, et le matériel en jeu. Uniquement des constats calculés.
function whyParagraphs(f, line, ply) {
  const { m, r } = f;
  const out = [];
  const mine = describeMove(m);
  if (['best', 'brilliant', 'great', 'book', 'excellent', 'good'].includes(r.cls)) {
    if (mine) out.push(`Ce coup ${mine}.`);
    else out.push("Pas de gain de matériel immédiat : Stockfish l'apprécie pour la position qu'il donne (placement des pièces, sécurité du roi).");
    return out;
  }
  const e1 = line.evals[ply];
  if (f.refut && f.refut.moves.length) {
    const rm = f.refut.moves[0];
    const d = describeMove(rm);
    out.push(`Après ${m.san}, ${SIDE_FR[rm.color]} peuvent jouer ${rm.san}${d ? ` : ce coup ${d}` : ''}.`);
  } else if (e1 && f.mateAllowed != null) out.push(`Après ${m.san}, l'adversaire a un mat forcé en ${f.mateAllowed}.`);
  if (f.bestLine && f.bestLine.moves.length) {
    const bm = f.bestLine.moves[0];
    const d = describeMove(bm);
    out.push(`Le meilleur coup était ${bm.san}${d ? ` : il ${d}` : ''}.`);
  }
  if (f.swing <= -1) out.push(`Résultat : ${f.moverName} perdent environ ${-f.swing} point${f.swing <= -2 ? 's' : ''} de matériel dans la suite principale.`);
  else if (f.mateMissed != null) out.push('Un mat rapide était disponible.');
  else if (out.length) out.push("Pas de perte de matériel nette : l'erreur est surtout positionnelle (l'adversaire prend l'initiative ou une meilleure position).");
  return out;
}

// Tout ce qu'on sait d'un coup d'une ligne (partie ou variante) : null si l'analyse n'est pas finie.
export function moveFacts(line, ply) {
  const m = line.moves[ply - 1];
  const r = line.results[ply - 1];
  const e0 = line.evals[ply - 1];
  const e1 = line.evals[ply];
  if (!m || !r || !e0 || !e1) return null;
  const fenBefore = line.fens[ply - 1];
  const bestLine = e0.best ? playLine(fenBefore, e0.pv && e0.pv.length ? e0.pv : [e0.best], 8) : null;
  const refut = e1.pv && e1.pv.length ? playLine(m.after, e1.pv, 8) : null;
  const evalBefore = e0.cp;
  const evalAfter = e1.rawCp != null ? e1.rawCp : e1.cp;
  const swing = materialSwing(fenBefore, [moveUci(m), ...(e1.pv || [])], 4, m.color);
  const hang = r.loss >= 10 ? hangingPiece(m) : null;
  const mover = m.color;
  const sign = mover === 'w' ? 1 : -1;
  return {
    m,
    r,
    mover,
    moverName: SIDE_FR[mover],
    numbered: numberedSan(fenBefore, m),
    evalBefore,
    evalAfter,
    bestLine,
    refut,
    swing,
    hang,
    // evalBefore se lit après le meilleur coup, d'où le + 1.
    mateMissed: sign * evalBefore >= 9000 && (sign * evalAfter < 9000 || r.cls === 'miss') ? mateIn(evalBefore) + 1 : null,
    mateAllowed: sign * evalAfter <= -9000 ? mateIn(evalAfter) : null,
  };
}

// Commentaire automatique, sans IA : uniquement des constats vérifiables.
export function autoComment(line, ply) {
  const f = moveFacts(line, ply);
  if (!f) return null;
  const { r, m, mover } = f;
  const out = [];
  const pct = r.loss.toFixed(1).replace('.', ',');
  if (r.cls === 'book') {
    const o = r.opening;
    out.push(o && o.name ? `Coup de théorie : ${o.name}${o.eco ? ` (${o.eco})` : ''}.` : "Coup de théorie : cette position est connue de la théorie d'ouverture.");
  } else if (r.cls === 'best') {
    out.push("C'est le coup préféré de Stockfish.");
  } else if (r.cls === 'great') {
    out.push(`Le seul bon coup : le deuxième meilleur choix perdrait environ ${Math.round(r.gap)} % de chances de gain.`);
  } else if (r.cls === 'excellent' || r.cls === 'good') {
    out.push(`Presque aussi bon que le meilleur coup (${r.bestSan}) : perte de ${pct} % de chances de gain seulement.`);
  } else if (r.cls === 'brilliant') {
    const lost = Math.round(-r.sacrifice);
    out.push(`Ce coup offre environ ${lost} points de matériel, mais Stockfish confirme que la position reste excellente.`);
  } else {
    if (r.cls === 'miss') out.push(`Occasion manquée : une meilleure suite existait (${r.bestSan}).`);
    const stillMating = r.cls === 'miss' && (mover === 'w' ? 1 : -1) * f.evalAfter >= 9000;
    if (!stillMating) {
      out.push(
        `Ce coup fait passer l'évaluation de « ${evalWords(f.evalBefore)} » à « ${evalWords(f.evalAfter)} » : ${f.moverName} perdent ${pct} % de chances de gain.`,
      );
    }
    if (f.mateAllowed != null) out.push(`Il permet à l'adversaire de forcer un mat en ${f.mateAllowed}.`);
    else if (f.mateMissed != null) out.push(`Il laisse passer un mat en ${f.mateMissed} pour les ${f.moverName}.`);
    if (f.hang) {
      out.push(
        `La pièce jouée (${f.hang.piece} en ${f.hang.square}) est attaquée ${f.hang.undefended ? 'et non protégée' : 'par une pièce de moindre valeur'}.`,
      );
    }
    if (f.swing <= -2 && f.mateAllowed == null) {
      out.push(`Dans la suite principale, ${f.moverName} perdent environ ${-f.swing} points de matériel (pion = 1).`);
    }
  }
  return {
    paragraphs: out,
    bestSan: r.bestSan,
    bestLine: f.bestLine,
    refut: f.refut,
    showBest: !['best', 'brilliant', 'great', 'book'].includes(r.cls) && !!f.bestLine,
    why: whyParagraphs(f, line, ply),
  };
}
