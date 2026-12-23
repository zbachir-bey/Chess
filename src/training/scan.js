// Transforme une partie en exercices : tri rapide de tous les coups du joueur, puis vérification plus
// profonde des seuls coups suspects.
import { Chess } from 'chess.js';
import { parsePgn, evaluateAt, eloOf } from '../analysis.js';
import { winPct, uciOf } from '../classify.js';
import { loadBook, bookLookup } from '../book.js';
import { motifsOf } from './motifs.js';

export const SCAN = {
  version: 1, // à augmenter si les règles changent : les parties seront réanalysées
  depth: 12, // tri de toute la partie
  suspect: 7, // points de chances de gain perdus au tri
  checkDepth: 16, // vérification
  checkNodes: 1000000,
  confirmed: 10, // perte confirmée pour parler d'erreur
  clearLoss: 15, // sans motif reconnu, perte à partir de laquelle la punition vaut un exercice
  tolerance: 5, // un coup à moins de 5 points du meilleur est une bonne réponse
  maxAnswers: 2, // au-delà, la consigne est ambiguë
  minBest: 25, // position déjà perdue : rien à trouver
  maxAfter: 85, // position encore gagnée après l'erreur : sans intérêt
};
const LINES = 5;
// Après l'analyse affichée à l'écran, qui passe toujours devant.
const BACKGROUND = 1000000;

const terminal = (fen) => new Chess(fen).isGameOver();

// Chances de gain (0-100) du camp `color`.
const chances = (cp, color, elo) => (color === 'w' ? winPct(cp, elo) : 100 - winPct(cp, elo));

// Identifiant stable d'une partie : la réimporter ne crée pas de doublon, sur cet appareil ou un autre.
export function gameId(game) {
  const h = game.headers || {};
  const url = [h.Link, h.Site].find((x) => /^https:\/\/(www\.)?(chess\.com|lichess\.org)\/.*\w{6,}/.test(x || ''));
  const site = url && url.match(/(chess\.com|lichess\.org)/)[1];
  const code = url && (site === 'lichess.org' ? url.match(/lichess\.org\/(\w{8})/) : url.match(/(\d{6,})/));
  if (code) return `${site}:${code[1]}`;
  const text = [h.White, h.Black, h.UTCDate || h.Date, h.UTCTime, ...game.moves.map(uciOf)].join(' ');
  let a = 5381;
  let b = 52711;
  for (let i = 0; i < text.length; i++) {
    a = (Math.imul(a, 33) ^ text.charCodeAt(i)) >>> 0;
    b = (Math.imul(b, 31) + text.charCodeAt(i)) >>> 0;
  }
  return `pgn:${a.toString(36)}${b.toString(36)}`;
}

// Camp du joueur suivi, ou null s'il n'a pas joué cette partie.
export function sideOf(headers, user) {
  const u = String(user).trim().toLowerCase();
  if (String(headers.White || '').toLowerCase() === u) return 'w';
  if (String(headers.Black || '').toLowerCase() === u) return 'b';
  return null;
}

// Texte PGN d'une partie enregistrée, pour la rouvrir dans l'analyse.
export function gamePgn(g) {
  const c = new Chess();
  for (const u of g.ucis) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  const h = { White: g.white, Black: g.black, Result: g.result, Date: (g.date || '').replace(/-/g, '.') };
  if (g.elo) h[g.color === 'w' ? 'WhiteElo' : 'BlackElo'] = String(g.elo);
  for (const [k, v] of Object.entries(h)) if (v) c.setHeader(k, v);
  return c.pgn();
}

// Difficulté de départ, de 1 à 5, à partir de la réponse attendue. Un exercice tiré d'une partie n'est
// joué que par son auteur : impossible de le classer d'après les réussites des autres.
export function levelOf(fen, answers, pv) {
  const c = new Chess(fen);
  const m = c.move({ from: answers[0].slice(0, 2), to: answers[0].slice(2, 4), promotion: answers[0][4] });
  let level = 1;
  if (!m.captured && !m.san.includes('+') && !m.san.includes('#')) level += 1.5; // coup calme
  if (answers.length === 1) level += 0.5;
  // Longueur : nombre de coups avant la première prise ou le mat.
  let wait = 0;
  let k = 0;
  const line = new Chess(fen);
  for (const u of (pv || []).slice(0, 7)) {
    let x;
    try {
      x = line.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    } catch {
      break;
    }
    if (k % 2 === 0) {
      if (x.captured || x.san.includes('#')) break;
      wait++;
    }
    k++;
  }
  level += Math.min(1.5, wait * 0.5);
  // Piège : une autre prise saute aux yeux.
  if (!m.captured && new Chess(fen).moves({ verbose: true }).some((x) => x.captured && x.captured !== 'p')) level += 0.5;
  return Math.max(1, Math.min(5, Math.round(level)));
}

// Bonnes réponses d'une position analysée avec plusieurs lignes, ou null si la consigne serait ambiguë.
function answersOf(rec, color, elo) {
  if (!rec.lines || !rec.lines.length) return null;
  const scored = rec.lines.map((l) => ({ uci: l.best, win: chances(l.cp, color, elo) }));
  const good = scored.filter((l) => scored[0].win - l.win <= SCAN.tolerance);
  if (good.length > SCAN.maxAnswers) return null;
  return good.map((l) => l.uci);
}

// Analyse une partie du joueur. Renvoie { game, exercises }, prêts à enregistrer, ou null si on s'est arrêté.
export async function scanGame(pgn, user, engine, { stopped = () => false } = {}) {
  await loadBook();
  const g = parsePgn(pgn);
  const color = sideOf(g.headers, user);
  if (!color) return null;
  const elo = eloOf(g, color);
  const id = `${gameId(g)}:${color}`; // les deux joueurs d'une partie ont chacun leurs erreurs
  const at = (i, o) => evaluateAt(engine, g, i, { priority: BACKGROUND + i, stopped, ...o });

  const evals = await Promise.all(g.fens.map((_, i) => at(i, { depth: SCAN.depth })));
  if (stopped() || evals.some((e) => !e)) return null;

  let opening = null;
  const losses = []; // perte de chaque coup du joueur (null pour l'adversaire)
  const suspects = [];
  g.moves.forEach((m, i) => {
    const book = bookLookup(g.fens[i + 1]);
    if (book && book.name) opening = { eco: book.eco, name: book.name };
    if (m.color !== color) return losses.push(null);
    const same = uciOf(m) === evals[i].best;
    const loss = same ? 0 : Math.max(0, chances(evals[i].cp, color, elo) - chances(evals[i + 1].cp, color, elo));
    losses.push(Math.round(loss));
    if (loss >= SCAN.suspect && !book) suspects.push(i);
  });

  const mistakes = [];
  const exercises = [];
  await Promise.all(
    suspects.map(async (i) => {
      const deep = { depth: SCAN.checkDepth, nodes: SCAN.checkNodes };
      const [e0, e1] = await Promise.all([at(i, { ...deep, multipv: LINES }), at(i + 1, deep)]);
      if (!e0 || !e1) return;
      const m = g.moves[i];
      const before = chances(e0.cp, color, elo);
      const after = chances(e1.cp, color, elo);
      const loss = before - after;
      if (loss < SCAN.confirmed) return;
      const motifs = motifsOf(m, e0, e1);
      const mistake = { ply: i, loss: Math.round(loss), motifs: motifs.map((x) => x.id) };
      mistakes.push(mistake);
      if (before < SCAN.minBest || after > SCAN.maxAfter) return;

      const make = (type, fen, answers, pv) => ({
        id: `${id}:${i}:${type}`, type, gameId: id, ply: i, fen, answers, pv: (pv || []).slice(0, 8),
        level: levelOf(fen, answers, pv), played: uciOf(m), playedSan: m.san, loss: mistake.loss, motifs,
      });
      const find = answersOf(e0, color, elo);
      if (find) return exercises.push(make('find', m.before, find, e0.pv));
      // Plusieurs bons coups : on demande plutôt de punir l'erreur, si la punition est nette.
      if (terminal(m.after) || (loss < SCAN.clearLoss && !motifs.some((x) => x.id.endsWith('-allowed')))) return;
      const reply = await at(i + 1, { ...deep, multipv: LINES });
      const punish = reply && answersOf(reply, color === 'w' ? 'b' : 'w', elo);
      if (punish) exercises.push(make('punish', m.after, punish, reply.pv));
    }),
  );
  if (stopped()) return null;
  const h = g.headers;
  return {
    game: {
      id, scan: SCAN.version, color, elo: elo || null,
      white: h.White || '?', black: h.Black || '?', result: h.Result || '*',
      date: (h.UTCDate || h.Date || '').replace(/\./g, '-'), time: h.UTCTime || '',
      ucis: g.moves.map(uciOf), losses, opening,
      mistakes: mistakes.sort((a, b) => a.ply - b.ply),
    },
    exercises: exercises.sort((a, b) => a.ply - b.ply),
  };
}
