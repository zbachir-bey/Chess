// Faits calculés à partir des données Stockfish : lignes en notation, raisons d'une erreur,
// commentaire automatique (sans LLM) et contexte factuel envoyé au LLM.
// Rien ici n'invente quoi que ce soit : tout vient du moteur ou des règles du jeu (chess.js).
import { Chess } from 'chess.js';
import { CLASSES, summarize } from './classify.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_FR = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };
const SIDE_FR = { w: 'Blancs', b: 'Noirs' };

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
    mateMissed: sign * evalBefore >= 9000 && sign * evalAfter < 9000 ? mateIn(evalBefore) : null,
    mateAllowed: sign * evalAfter <= -9000 ? mateIn(evalAfter) : null,
  };
}

// Commentaire automatique, sans LLM : uniquement des constats vérifiables.
export function autoComment(line, ply) {
  const f = moveFacts(line, ply);
  if (!f) return null;
  const { r, m } = f;
  const out = [];
  const pct = r.loss.toFixed(1).replace('.', ',');
  if (r.cls === 'best') {
    out.push("C'est le coup préféré de Stockfish.");
  } else if (r.cls === 'excellent' || r.cls === 'good') {
    out.push(`Presque aussi bon que le meilleur coup (${r.bestSan}) : perte de ${pct} % de chances de gain seulement.`);
  } else if (r.cls === 'brilliant') {
    out.push('Ce coup cède du matériel à court terme, mais Stockfish confirme que la position reste excellente.');
  } else {
    out.push(
      `Ce coup fait passer l'évaluation de « ${evalWords(f.evalBefore)} » à « ${evalWords(f.evalAfter)} » : ${f.moverName} perdent ${pct} % de chances de gain.`,
    );
    if (f.mateAllowed != null) out.push(`Il permet à l'adversaire de forcer un mat en ${f.mateAllowed}.`);
    else if (f.mateMissed != null) out.push(`Il laisse passer un mat en ${f.mateMissed} pour ${f.moverName}.`);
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
    showBest: r.cls !== 'best' && r.cls !== 'brilliant' && !!f.bestLine,
  };
}

/* ---------- Contexte envoyé au LLM ---------- */

function movesText(line, upto, maxPlies = 24) {
  const start = Math.max(0, upto - maxPlies);
  const parts = [];
  for (let i = start; i < upto; i++) {
    const m = line.moves[i];
    const { full } = fenInfo(line.fens[i]);
    if (m.color === 'w') parts.push(`${full}.${m.san}`);
    else parts.push(i === start ? `${full}...${m.san}` : m.san);
  }
  return (start > 0 ? '... ' : '') + parts.join(' ');
}

// main : la partie importée ; line : ligne affichée (partie ou variante) ; ply : position affichée.
export function buildContext(main, line, ply) {
  const h = main.headers || {};
  const L = [];
  L.push(`PARTIE : ${h.White || 'Blancs'} (Blancs) contre ${h.Black || 'Noirs'} (Noirs)${h.Result && h.Result !== '*' ? `, résultat ${h.Result}` : ''}.`);
  const s = summarize(main);
  if (s.w.accuracy != null && s.b.accuracy != null) {
    L.push(`Précision (Stockfish) : Blancs ${s.w.accuracy.toFixed(1)} %, Noirs ${s.b.accuracy.toFixed(1)} %.`);
  }
  if (line.isVariation) {
    const startNum = numberedSan(line.fens[0], { color: fenInfo(line.fens[0]).turn, san: '' }).replace(/\s+$/, '');
    L.push(
      `L'utilisateur explore une VARIANTE (hors de la partie jouée) depuis la position ${startNum || ''}`.trim() + ` (FEN ${line.fens[0]}).`,
    );
    L.push(`Coups de la variante jusqu'ici : ${line.moves.slice(0, ply).map((m, i) => numberedSan(line.fens[i], m)).join(' ') || '(aucun)'}`);
  } else {
    L.push(`Coups de la partie jusqu'à la position affichée : ${movesText(line, ply) || '(position de départ)'}`);
  }
  const fen = line.fens[ply];
  const turn = fenInfo(fen).turn;
  L.push(`POSITION AFFICHÉE (FEN) : ${fen} — trait aux ${SIDE_FR[turn]}.`);
  const ev = line.evals[ply];
  if (ev) {
    const cp = ev.rawCp != null ? ev.rawCp : ev.cp;
    L.push(`Évaluation Stockfish de cette position : ${evalWords(cp)}.`);
    if (ev.best) {
      const bl = playLine(fen, ev.pv && ev.pv.length ? ev.pv : [ev.best], 8);
      if (bl.moves.length) L.push(`Meilleur coup ici selon Stockfish : ${bl.sans[0]}. Meilleure suite : ${bl.text}`);
    }
  } else {
    L.push("Évaluation Stockfish de cette position : pas encore disponible (analyse en cours).");
  }

  const f = ply > 0 ? moveFacts(line, ply) : null;
  if (f) {
    L.push('');
    L.push(`DERNIER COUP JOUÉ : ${f.numbered} par les ${f.moverName} — classé « ${CLASSES[f.r.cls].label} » (perte de ${f.r.loss.toFixed(1)} % de chances de gain).`);
    L.push(`Évaluation avant ce coup (meilleur jeu) : ${evalWords(f.evalBefore)}. Après ce coup : ${evalWords(f.evalAfter)}.`);
    if (f.bestLine && f.bestLine.moves.length && f.r.cls !== 'best') {
      L.push(`Le meilleur coup dans la position précédente était ${f.bestLine.sans[0]}. Suite correspondante : ${f.bestLine.text}`);
    }
    if (f.refut && f.refut.moves.length) L.push(`Suite attendue après le coup joué (Stockfish) : ${f.refut.text}`);
    const facts = [];
    if (f.mateAllowed != null) facts.push(`le coup permet à l'adversaire un mat en ${f.mateAllowed}`);
    if (f.mateMissed != null) facts.push(`le coup laisse passer un mat en ${f.mateMissed}`);
    if (f.hang) facts.push(`la pièce jouée (${f.hang.piece} en ${f.hang.square}) est attaquée ${f.hang.undefended ? 'et non protégée' : 'par une pièce de moindre valeur'}`);
    if (f.swing <= -2) facts.push(`dans la suite principale, ${f.moverName} perdent environ ${-f.swing} points de matériel`);
    if (facts.length) L.push(`Constats vérifiés : ${facts.join(' ; ')}.`);
    else if (f.r.cls === 'inaccuracy' || f.r.cls === 'mistake' || f.r.cls === 'blunder') {
      L.push("Constats vérifiés : aucune cause tactique simple détectée (pas de mat, pas de pièce en prise, pas de perte de matériel nette) : l'erreur est probablement positionnelle.");
    }
  }

  // Moments clés de la partie (utile pour un résumé).
  if (!line.isVariation) {
    const key = [];
    main.moves.forEach((m, i) => {
      const r = main.results[i];
      if (r && (r.cls === 'blunder' || r.cls === 'mistake' || r.cls === 'brilliant')) {
        key.push({ i, r, loss: r.loss });
      }
    });
    key.sort((a, b) => b.loss - a.loss);
    if (key.length) {
      L.push('');
      L.push(
        'MOMENTS CLÉS (partie entière) : ' +
          key
            .slice(0, 6)
            .sort((a, b) => a.i - b.i)
            .map((k) => `${numberedSan(main.fens[k.i], main.moves[k.i])} (${CLASSES[k.r.cls].label}, perte ${k.r.loss.toFixed(1)} %${k.r.bestSan && k.r.cls !== 'brilliant' ? `, meilleur : ${k.r.bestSan}` : ''})`)
            .join(' ; ') +
          '.',
      );
    }
  }
  return L.join('\n');
}

// Coups que le LLM a le droit de citer : lignes fournies + coups légaux des positions concernées.
export function allowedSans(main, line, ply) {
  const set = new Set();
  const add = (s) => s && set.add(s.replace(/[+#!?]/g, ''));
  const addLegal = (fen) => {
    try {
      new Chess(fen).moves().forEach(add);
    } catch {}
  };
  addLegal(line.fens[ply]);
  if (ply > 0) addLegal(line.fens[ply - 1]);
  for (let i = Math.max(0, ply - 30); i < ply; i++) add(line.moves[i].san);
  const ev = line.evals[ply];
  if (ev && ev.best) playLine(line.fens[ply], ev.pv && ev.pv.length ? ev.pv : [ev.best], 8).sans.forEach(add);
  const f = ply > 0 ? moveFacts(line, ply) : null;
  if (f) {
    if (f.bestLine) f.bestLine.sans.forEach(add);
    if (f.refut) f.refut.sans.forEach(add);
  }
  if (!line.isVariation) {
    main.results.forEach((r) => r && add(r.bestSan));
    main.moves.forEach((m) => add(m.san));
  }
  return set;
}

// Repère les coups cités par le LLM qui ne figurent dans aucune donnée fournie.
const SAN_RE = /(?<![A-Za-z0-9])(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?)[+#]?(?![A-Za-z0-9])/g;
export function findUnverifiedMoves(text, allowed) {
  const bad = new Set();
  for (const tok of text.match(SAN_RE) || []) {
    const clean = tok.replace(/[+#]/g, '');
    if (!allowed.has(clean)) bad.add(tok);
  }
  return [...bad];
}
