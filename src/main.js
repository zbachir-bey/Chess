import './style.css';
import { Chess } from 'chess.js';
import { startEngine } from './engine.js';
import { parsePgn, runAnalysis, splitPgn, pgnMeta } from './analysis.js';
import { CLASSES, CLASS_ORDER, summarize, fmtEval, winPct, uciOf } from './classify.js';
import { Board2D } from './boards/board2d.js';
import { applyTheme, getThemeId, THEMES } from './themes.js';
import { initNotes } from './notes.js';
import { moveFacts, autoComment, playLine, numberedSan } from './facts.js';
import { SITES } from './import-api.js';
import { attachBoardInput, MARK_COLORS } from './board-input.js';
import { askPromotion, closePromotion, isPromotion } from './promotion.js';
import { loadSession, packSession, saveSession, unpackVariation } from './session.js';
import { loadBook } from './book.js';
import { SOURCES, bookMoves, cachedStats, canLogin, fetchStats, finishLogin, getToken, loginUrl, logout, needsLogin, openingName } from './explorer.js';
import { initTraining } from './training/ui.js';

const EXAMPLE = `[Event "Opéra de Paris"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duc de Brunswick et comte Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const state = {
  main: null, // partie importée
  line: null, // ligne affichée : la partie ou une variante
  variation: null,
  ply: 0,
  view: '2d',
  flipped: false,
  showBest: true,
  showCallout: true,
  tab: 'analyse',
  depth: 14,
  runId: 0,
  sel: null, // { sq, targets } : pièce sélectionnée
  userArrows: [],
  userCircles: [],
  preview: null, // flèche en cours de tracé
  drawing: false, // mode dessin (indispensable au doigt)
  drawColor: MARK_COLORS.orange,
  pgn: null, // texte de la partie affichée, pour la retrouver au rechargement
  playEngine: false,
  autoTimer: null,
};
const boards = { '2d': new Board2D($('#board2d')) };
let engine = null;
let enginePromise = null;

const ico = (cls) => `<span class="ico" style="background:${CLASSES[cls].color}">${CLASSES[cls].sym}</span>`;
const allBoards = () => Object.values(boards);

/* ---------- Plateaux ---------- */
async function ensure3d() {
  if (boards['3d']) return;
  const { Board3D } = await import('./boards/board3d.js');
  boards['3d'] = new Board3D($('#board3d'));
  boards['3d'].setFlipped(state.flipped);
  attachInput(boards['3d'], $('#board3d'));
  syncBoard(boards['3d'], false, null);
}

function syncBoard(b, animate, move) {
  b.setPosition(state.line ? state.line.fens[state.ply] : START, move, animate);
  decorate(b);
}

function syncAll(animate, move) {
  for (const [k, b] of Object.entries(boards)) syncBoard(b, animate && k === state.view, move);
}

function decorate(b) {
  const L = state.line;
  const ply = state.ply;
  const last = L && ply > 0 ? L.moves[ply - 1] : null;
  const res = L && ply > 0 ? L.results[ply - 1] : null;
  b.setHighlight(last ? { from: last.from, to: last.to } : null);
  b.setBadge(res ? { square: last.to, sym: CLASSES[res.cls].sym, color: CLASSES[res.cls].color } : null);
  const ev = L && L.evals[ply];
  const arrows = [];
  if (state.showBest && ev && ev.best) arrows.push({ from: ev.best.slice(0, 2), to: ev.best.slice(2, 4), color: '#7fb069' });
  arrows.push(...state.userArrows);
  if (state.preview) arrows.push(state.preview);
  b.setArrows(arrows, state.userCircles);
  b.setHints(state.sel ? state.sel.sq : null, state.sel ? state.sel.targets : []);
  if (b.setCallout) b.setCallout(state.showCallout ? calloutFor(L, ply) : null);
}

const decorateAll = () => allBoards().forEach(decorate);

// Légende courte reliée à la case d'arrivée, pour les coups qui méritent d'être soulignés.
function calloutFor(L, ply) {
  if (!L || ply < 1) return null;
  const r = L.results[ply - 1];
  if (!r || !['brilliant', 'great', 'excellent', 'mistake', 'miss', 'blunder'].includes(r.cls)) return null;
  const m = L.moves[ply - 1];
  const f = moveFacts(L, ply);
  let text;
  if (r.cls === 'brilliant') text = 'Un sacrifice juste : la position reste excellente.';
  else if (r.cls === 'great') text = 'Le seul bon coup de la position.';
  else if (r.cls === 'excellent') text = `Presque le meilleur coup (${esc(r.bestSan || '')}).`;
  else {
    const parts = [];
    if (f && f.mateAllowed != null) parts.push(`Permet un mat en ${f.mateAllowed}.`);
    else if (f && f.mateMissed != null) parts.push(`Laisse passer un mat en ${f.mateMissed}.`);
    else if (f && f.hang) parts.push(`${esc(f.hang.piece)} en prise${f.hang.undefended ? ', non protégé' : ''}.`);
    else if (f && f.swing <= -2) parts.push(`Perd environ ${-f.swing} points de matériel.`);
    else parts.push(`Perd ${r.loss.toFixed(0)} % de chances de gain.`);
    if (r.bestSan) parts.push(`Mieux : ${esc(r.bestSan)}.`);
    text = parts.join(' ');
  }
  return { sq: m.to, title: CLASSES[r.cls].label, text, color: CLASSES[r.cls].color };
}

async function setView(view) {
  if (view === '3d') await ensure3d();
  closePromotion();
  state.view = view;
  document.querySelectorAll('#viewSwitch button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  $('#board2d').classList.toggle('hidden', view !== '2d');
  $('#board3d').classList.toggle('hidden', view !== '3d');
  for (const [k, b] of Object.entries(boards)) b.setActive(k === view);
  syncBoard(boards[view], false, null);
}

/* ---------- Saisie sur l'échiquier : coups, flèches, cercles ---------- */
function clearTransient() {
  closePromotion();
  state.sel = null;
  state.userArrows = [];
  state.userCircles = [];
}

function attachInput(b, host) {
  attachBoardInput(b, host, {
    canDrag: isMovable,
    onDragStart: (sq) => {
      stopAuto();
      state.userArrows = [];
      state.userCircles = [];
      select(sq);
    },
    onDrop: (from, to) => {
      if (state.sel && state.sel.sq === from && state.sel.targets.some((t) => t.sq === to)) return userMove(from, to);
    },
    onClick: onSquareClick,
    onMark: toggleMark,
    onMarkPreview: (m) => {
      state.preview = m;
      decorateAll();
    },
    drawColor: () => (state.drawing ? state.drawColor : null),
  });
}

function isMovable(sq) {
  const L = state.line;
  if (!L) return false;
  const c = new Chess(L.fens[state.ply]);
  const p = c.get(sq);
  return !!p && p.color === c.turn();
}

function select(sq) {
  const c = new Chess(state.line.fens[state.ply]);
  state.sel = {
    sq,
    targets: c.moves({ square: sq, verbose: true }).map((m) => ({ sq: m.to, capture: !!m.captured || m.flags.includes('e') })),
  };
  decorateAll();
}

// Coup joué à la main : à la promotion, on demande d'abord la pièce.
async function userMove(from, to) {
  const L = state.line;
  const ply = state.ply;
  const fen = L.fens[ply];
  let promotion;
  if (isPromotion(fen, from, to)) {
    state.sel = null;
    decorateAll();
    promotion = await askPromotion(boards[state.view], $('#board' + state.view), to, fen.split(' ')[1]);
    if (!promotion || state.line !== L || state.ply !== ply) return;
  }
  tryMove(from, to, false, promotion);
}

function toggleMark(from, to, color) {
  if (from === to) {
    const i = state.userCircles.findIndex((c) => c.sq === from && c.color === color);
    if (i >= 0) state.userCircles.splice(i, 1);
    else state.userCircles.push({ sq: from, color });
  } else {
    const i = state.userArrows.findIndex((a) => a.from === from && a.to === to && a.color === color);
    if (i >= 0) state.userArrows.splice(i, 1);
    else state.userArrows.push({ from, to, color });
  }
  decorateAll();
}

function onSquareClick(sq) {
  const L = state.line;
  if (!L) return;
  stopAuto();
  state.userArrows = [];
  state.userCircles = [];
  if (state.sel && state.sel.targets.some((t) => t.sq === sq)) {
    const from = state.sel.sq;
    state.sel = null;
    userMove(from, sq);
    return;
  }
  if (isMovable(sq) && !(state.sel && state.sel.sq === sq)) select(sq);
  else {
    state.sel = null;
    decorateAll();
  }
}

/* ---------- Variantes : continuer la partie depuis n'importe quelle position ---------- */
// Coups joués avant une variante : l'analyse s'en sert pour reconnaître les répétitions.
function lineBefore(L, ply) {
  const b = L.before || { fens: [], ucis: [] };
  return { fens: [...b.fens, ...L.fens.slice(0, ply)], ucis: [...b.ucis, ...L.moves.slice(0, ply).map(uciOf)] };
}

function newVariation(fen, branchPly) {
  const L = state.line;
  const V = { isVariation: true, headers: { ...state.main.headers, Result: '*' }, moves: [], fens: [fen], evals: [], results: [], before: lineBefore(L, state.ply), branchPly, run: 0, lastBy: 'user' };
  if (L && L.fens[state.ply] === fen && L.evals[state.ply]) V.evals[0] = L.evals[state.ply];
  return V;
}

function tryMove(from, to, byEngine, promotion) {
  const L = state.line;
  const fen = L.fens[state.ply];
  let mv;
  try {
    mv = new Chess(fen).move({ from, to, promotion });
  } catch {
    return false;
  }
  // Même coup que la suite de la ligne affichée : on avance simplement.
  const next = L.moves[state.ply];
  if (next && next.from === mv.from && next.to === mv.to && (next.promotion || '') === (mv.promotion || '')) {
    goTo(state.ply + 1);
    return true;
  }
  let V = L;
  if (L.isVariation) {
    V.moves.length = state.ply;
    V.fens.length = state.ply + 1;
    V.evals.length = state.ply + 1;
    V.results.length = state.ply;
  } else {
    V = newVariation(fen, state.ply);
    state.variation = V;
    state.line = V;
  }
  V.moves.push(mv);
  V.fens.push(mv.after);
  V.lastBy = byEngine ? 'engine' : 'user';
  state.ply = V.moves.length;
  clearTransient();
  syncAll(true, { from: mv.from, to: mv.to });
  renderVarBar();
  updateUI();
  analyzeVariation(V);
  return true;
}

function analyzeVariation(V) {
  const id = ++V.run;
  getEngine()
    .then((eng) =>
      runAnalysis(V, eng, Math.min(state.depth, 16), {
        urgent: true,
        shouldStop: () => V.run !== id || state.variation !== V,
        onStep: () => {
          if (V.run !== id) return;
          renderVarBar();
          if (state.line === V) {
            updateUI();
            decorateAll();
          }
        },
      }),
    )
    .then((ok) => {
      if (!ok || V.run !== id || state.line !== V) return;
      // "Stockfish répond" : après ton coup, le moteur joue sa meilleure réponse.
      const ev = V.evals[V.moves.length];
      if (state.playEngine && V.lastBy === 'user' && state.ply === V.moves.length && ev && ev.best) {
        tryMove(ev.best.slice(0, 2), ev.best.slice(2, 4), true, ev.best[4]);
      }
    })
    .catch((e) => {
      if (V.run === id) showError('Erreur du moteur : ' + (e.message || e));
    });
}

// Ouvre une ligne du moteur (suite forcée, meilleure ligne...) et la rejoue pas à pas.
// `at` : nombre de coups de la ligne à afficher tout de suite, sans défilement automatique.
function openLine(startFen, ucis, branchPly, at = null) {
  const pl = playLine(startFen, ucis, 10);
  if (!pl.moves.length) return;
  const L = state.line;
  const V = {
    isVariation: true,
    headers: { ...state.main.headers, Result: '*' },
    moves: pl.moves,
    fens: [startFen, ...pl.moves.map((m) => m.after)],
    evals: [],
    results: [],
    before: lineBefore(L, branchPly),
    branchPly: L.isVariation ? L.branchPly : branchPly,
    run: 0,
    lastBy: 'script',
  };
  stopAuto();
  state.variation = V;
  state.line = V;
  state.ply = at == null ? 0 : Math.min(at, V.moves.length);
  clearTransient();
  syncAll(false);
  renderVarBar();
  updateUI();
  analyzeVariation(V);
  if (at != null) return;
  state.autoTimer = setInterval(() => {
    if (state.line !== V || state.ply >= V.moves.length) return stopAuto();
    goTo(state.ply + 1, { auto: true });
  }, 900);
}

function stopAuto() {
  if (state.autoTimer) clearInterval(state.autoTimer);
  state.autoTimer = null;
}

function exitVariation() {
  const V = state.line;
  if (!V || !V.isVariation) return;
  stopAuto();
  V.run++;
  state.variation = null;
  state.line = state.main;
  state.ply = V.branchPly;
  clearTransient();
  syncAll(false);
  renderVarBar();
  updateUI();
}

function renderVarBar() {
  const V = state.variation;
  const el = $('#varBar');
  el.classList.toggle('hidden', !V);
  if (!V) {
    el.innerHTML = '';
    return;
  }
  const chips = V.moves
    .map((m, i) => {
      const r = V.results[i];
      const fen = V.fens[i];
      const prefix = m.color === 'w' ? `${numberedSan(fen, m).split(m.san)[0]}` : i === 0 ? `${numberedSan(fen, m).split(m.san)[0]}` : '';
      return `<button class="vchip${state.line === V && state.ply === i + 1 ? ' on' : ''}" data-vply="${i + 1}">${prefix ? `<span class="mnum">${esc(prefix)}</span>` : ''}${r ? ico(r.cls) : ''}<span>${esc(m.san)}</span></button>`;
    })
    .join('');
  el.innerHTML = `<span class="vlabel">Variante</span><div class="vchips">${chips || '<span class="muted">Joue un coup sur l\'échiquier</span>'}</div><button id="exitVar" class="primary">Retour à la partie</button>`;
}

/* ---------- Navigation ---------- */
function goTo(ply, opts = {}) {
  const L = state.line;
  if (!L) return;
  if (!opts.auto) stopAuto();
  if (L.isVariation && ply < 0) return exitVariation();
  ply = Math.max(0, Math.min(L.moves.length, ply));
  const prev = state.ply;
  if (ply === prev) return;
  state.ply = ply;
  clearTransient();
  let move = null;
  let animate = true;
  if (ply === prev + 1) move = { from: L.moves[prev].from, to: L.moves[prev].to };
  else if (ply === prev - 1) move = { from: L.moves[ply].to, to: L.moves[ply].from };
  else animate = false;
  syncAll(animate, move);
  renderVarBar();
  updateUI();
}

// Navigation dans la partie principale (quitte la variante au passage).
function gotoMain(ply) {
  if (state.line && state.line.isVariation) {
    stopAuto();
    state.variation = null;
    state.line.run++;
    state.line = state.main;
    state.ply = -1;
    renderVarBar();
  }
  goTo(ply);
}

/* ---------- Interface ---------- */
function updateUI() {
  keepSession();
  const L = state.line;
  const ply = state.ply;
  const ev = L && L.evals[ply];

  // Barre d'évaluation
  const w = ev ? winPct(ev.cp) : 50;
  $('#evalFill').style.height = w + '%';
  $('#evalbar').classList.toggle('flip', state.flipped);
  const t = $('#evalText');
  t.textContent = ev ? fmtEval(ev.cp) : '0.0';
  const atBottom = (!ev || ev.cp >= 0) === !state.flipped;
  t.style.top = atBottom ? 'auto' : '3px';
  t.style.bottom = atBottom ? '3px' : 'auto';
  t.style.color = !ev || ev.cp >= 0 ? '#222' : '#eee';

  renderMoveInfo();
  renderOpenings();

  // Liste des coups de la partie
  document.querySelectorAll('.mv.on, .mv.branch').forEach((e) => e.classList.remove('on', 'branch'));
  const mp = L && L.isVariation ? L.branchPly : ply;
  const cur = document.querySelector(`.mv[data-ply="${mp}"]`);
  if (cur) {
    cur.classList.add(L && L.isVariation ? 'branch' : 'on');
    // On fait défiler seulement la liste (jamais la page), pour que l'écran ne bouge pas.
    const box = $('#moves');
    const top = cur.offsetTop - box.offsetTop;
    if (top < box.scrollTop + 8) box.scrollTop = top - 8;
    else if (top + cur.offsetHeight > box.scrollTop + box.clientHeight - 8) box.scrollTop = top + cur.offsetHeight - box.clientHeight + 8;
  }

  renderPlayers();
  renderGraph();
}

// Pendant l'analyse, l'interface est redessinée plusieurs fois par seconde : sans changement, on
// garde les boutons en place, sinon un clic commencé juste avant serait perdu.
const lastHtml = new WeakMap();
function setHtml(el, html) {
  if (lastHtml.get(el) === html) return;
  lastHtml.set(el, html);
  el.innerHTML = html;
}

// Ligne du moteur dont chaque coup est cliquable. `kind` dit de quelle position elle part (voir LINES).
function lineHtml(kind, pl) {
  return pl.moves
    .map((m, i) => {
      const num = m.color === 'w' || i === 0 ? `<span class="mnum">${esc(numberedSan(m.before, m).slice(0, -m.san.length))}</span>` : '';
      return `<button class="lmv" data-line="${kind}" data-i="${i + 1}" title="Voir cette position">${num}${esc(m.san)}</button>`;
    })
    .join(' ');
}

const pvOf = (ev) => (ev.pv && ev.pv.length ? ev.pv : [ev.best]);
const LINES = {
  fix: (L, ply) => ply > 0 && L.evals[ply - 1] && { fen: L.fens[ply - 1], ucis: pvOf(L.evals[ply - 1]), branch: ply - 1 },
  refut: (L, ply) => L.evals[ply] && { fen: L.fens[ply], ucis: pvOf(L.evals[ply]), branch: ply },
  here: (L, ply) => L.evals[ply] && { fen: L.fens[ply], ucis: pvOf(L.evals[ply]), branch: ply },
};

function renderMoveInfo() {
  const L = state.line;
  const ply = state.ply;
  const el = $('#moveInfo');
  if (!L) {
    setHtml(el, '<div class="muted">Importe une partie PGN pour commencer.</div>');
    return;
  }
  let html = '';
  let showBestFix = false;
  let shownRefut = false;
  if (ply === 0) {
    html += `<div class="info-head"><b>${L.isVariation ? 'Début de la variante' : 'Position de départ'}</b></div>`;
  } else {
    const m = L.moves[ply - 1];
    const r = L.results[ply - 1];
    html += `<div class="info-head">${r ? ico(r.cls) : ''}<b>${esc(numberedSan(L.fens[ply - 1], m))}</b>${r ? `<span>${CLASSES[r.cls].label}</span>` : '<span class="muted">analyse en cours...</span>'}</div>`;
    const c = r ? autoComment(L, ply) : null;
    if (c) {
      html += c.paragraphs.map((p) => `<p class="cmt">${esc(p)}</p>`).join('');
      if (r.deepDepth) html += `<p class="muted small">Confirmé par une analyse plus profonde (profondeur ${r.deepDepth}).</p>`;
      if (c.why && c.why.length) html += `<div class="why"><b>Pourquoi ?</b>${c.why.map((p) => `<p>${esc(p)}</p>`).join('')}</div>`;
      if (c.showBest) {
        showBestFix = true;
        html += `<p class="cmt"><b>À la place :</b> ${lineHtml('fix', c.bestLine)}</p>`;
      }
      if (c.refut && c.refut.moves.length && (r.cls === 'inaccuracy' || r.cls === 'mistake' || r.cls === 'miss' || r.cls === 'blunder')) {
        shownRefut = true;
        html += `<p class="cmt"><b>Suite probable après le coup joué :</b> ${lineHtml('refut', c.refut)}</p>`;
      }
    }
  }
  const ev = L.evals[ply];
  let canContinue = false;
  if (ev && ev.best) {
    const bl = playLine(L.fens[ply], ev.pv && ev.pv.length ? ev.pv : [ev.best], 6);
    if (bl.moves.length) {
      canContinue = true;
      // La suite probable est déjà cette même ligne : on ne l'affiche pas deux fois.
      if (!shownRefut) html += `<p class="cmt"><b>Meilleure suite pour les ${L.fens[ply].split(' ')[1] === 'w' ? 'Blancs' : 'Noirs'} :</b> ${lineHtml('here', bl)}</p>`;
    }
  }
  html += '<div class="actions">';
  if (showBestFix) html += '<button data-act="fix">Voir ce qu\'il fallait jouer</button>';
  if (canContinue) html += '<button data-act="here">Jouer la meilleure suite</button>';
  html += '</div>';
  setHtml(el, html);
}

$('#moveInfo').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act], button[data-line]');
  const L = state.line;
  if (!b || !L) return;
  const line = LINES[b.dataset.act || b.dataset.line](L, state.ply);
  if (line) openLine(line.fen, line.ucis, line.branch, b.dataset.i ? Number(b.dataset.i) : null);
});

/* ---------- Ouvertures : théorie embarquée, et statistiques Lichess si le visiteur se connecte ---------- */
const OPENING_PLIES = 40; // au-delà, plus aucune position n'est partagée par assez de parties
let bookReady = false;
let statsTimer = null;
let statsCtl = null;
let statsKey = null; // demande en attente ou en cours
let statsError = null; // { key, message }
loadBook().then((ok) => {
  bookReady = ok;
  renderOpenings();
});
const statSource = () => (SOURCES[pref.get('chess.openingSource')] ? pref.get('chess.openingSource') : 'masters');
const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });

function cancelStats() {
  clearTimeout(statsTimer);
  if (statsCtl) statsCtl.abort();
  statsCtl = null;
  statsKey = null;
}

function renderOpenings() {
  const L = state.line;
  const el = $('#openings');
  el.classList.toggle('hidden', !L || !bookReady);
  if (!L || !bookReady) return cancelStats();
  const fen = L.fens[state.ply];
  const f = fen.split(' ');
  const plies = 2 * (Number(f[5]) - 1) + (f[1] === 'b' ? 1 : 0);
  const early = plies <= OPENING_PLIES;
  const name = openingName([...((L.before && L.before.fens) || []), ...L.fens.slice(0, state.ply + 1)]);
  const book = early ? bookMoves(fen) : [];
  const source = statSource();
  const key = source + '|' + fen;
  // L'analyse redessine la carte à chaque coup : la demande en cours continue si la position n'a pas changé.
  if (statsKey !== key) cancelStats();
  const locked = needsLogin(source);
  const stats = locked ? null : cachedStats(fen, source);
  const played = !L.isVariation && L.moves[state.ply] ? L.moves[state.ply].san : null;

  let html = `<h3>Ouverture</h3><p class="op-name">${name ? `<b>${esc(name.name)}</b> <span class="muted">${esc(name.eco)}</span>` : '<span class="muted">Aucune ouverture nommée pour le moment.</span>'}</p>`;
  const row = (m, cells) => `<button class="op-row${m.san === played ? ' on' : ''}" data-san="${esc(m.san)}" title="Jouer ${esc(m.san)}"><b>${esc(m.san)}</b>${cells}</button>`;
  if (stats && stats.moves.length) {
    const pct = (n, t) => (t ? (n / t) * 100 : 0);
    const bar = (m) =>
      `<span class="op-bar" role="img" aria-label="Blancs ${pct(m.white, m.total).toFixed(0)} %, nulles ${pct(m.draws, m.total).toFixed(0)} %, Noirs ${pct(m.black, m.total).toFixed(0)} %">` +
      ['white', 'draws', 'black'].map((k) => `<i class="${k}" style="width:${pct(m[k], m.total).toFixed(1)}%">${pct(m[k], m.total) >= 18 ? pct(m[k], m.total).toFixed(0) + ' %' : ''}</i>`).join('') +
      '</span>';
    html += `<div class="op-list">${stats.moves.map((m) => row(m, `<span class="muted">${compact.format(m.total)}</span>${bar(m)}`)).join('')}</div><p class="muted small">Nombre de parties, puis victoires des Blancs, nulles, victoires des Noirs.</p>`;
  } else {
    if (stats) html += '<p class="muted small">Aucune partie Lichess dans cette position.</p>';
    if (book.length) {
      html += `<div class="op-list">${book.slice(0, 8).map((m) => row(m, `<span class="op-label">${m.name ? esc(m.name) : ''}</span>`)).join('')}</div><p class="muted small">Suites connues de la théorie.</p>`;
    } else html += '<p class="muted small">Cette position est sortie de la théorie.</p>';
  }
  const sourceSelect = `<select id="opSource" aria-label="Parties prises en compte">${Object.entries(SOURCES).map(([k, x]) => `<option value="${k}"${k === source ? ' selected' : ''}>${x.label}</option>`).join('')}</select>`;
  if (!locked) {
    const err = statsError && statsError.key === key ? statsError.message : null;
    if (err) html += `<p class="muted small">${esc(err)}</p>`;
    else if (!stats && early) html += '<p class="muted small">Statistiques Lichess : chargement...</p>';
    html += `<div class="op-foot">${sourceSelect}${getToken() ? '<button data-op="logout">Déconnecter Lichess</button>' : '<span class="muted small">Source : Lichess</span>'}</div>`;
    if (!stats && !err && early && !statsKey) {
      statsKey = key;
      statsTimer = setTimeout(() => loadStats(fen, source, key), 350);
    }
  } else {
    html += `<div class="op-foot">${sourceSelect}${canLogin() ? '<button data-op="login">Se connecter à Lichess</button><span class="muted small">Lichess demande un compte gratuit pour ces statistiques. Le site n\'obtient aucun droit dessus.</span>' : '<span class="muted small">Statistiques disponibles sur le site en ligne, avec un compte Lichess gratuit.</span>'}</div>`;
  }
  setHtml(el, html);
}

async function loadStats(fen, source, key) {
  const ctl = (statsCtl = new AbortController());
  try {
    await fetchStats(fen, source, { signal: ctl.signal });
    statsError = null;
  } catch (e) {
    if (e.name === 'AbortError') return;
    statsError = { key, message: e.message };
    if (e.code === 'auth') showError(e.message);
  }
  if (statsCtl !== ctl) return;
  statsCtl = null;
  statsKey = null;
  renderOpenings();
}

$('#openings').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || !state.line) return;
  if (b.dataset.san) {
    stopAuto();
    let m;
    try {
      m = new Chess(state.line.fens[state.ply]).move(b.dataset.san);
    } catch {
      return;
    }
    tryMove(m.from, m.to, false);
  } else if (b.dataset.op === 'login') {
    b.disabled = true;
    location.assign(await loginUrl());
  } else if (b.dataset.op === 'logout') {
    logout();
    renderOpenings();
  }
});
$('#openings').addEventListener('change', (e) => {
  if (e.target.id !== 'opSource') return;
  pref.set('chess.openingSource', e.target.value);
  renderOpenings();
});

function renderPlayers() {
  const g = state.main;
  const h = (g && g.headers) || {};
  const s = g ? summarize(g) : null;
  const row = (color) => {
    const name = color === 'w' ? h.White || 'Blancs' : h.Black || 'Noirs';
    const elo = color === 'w' ? h.WhiteElo : h.BlackElo;
    const acc = s && s[color].accuracy != null ? `Précision ${s[color].accuracy.toFixed(1)} %` : '';
    return `<span><span class="pname">${esc(name)}</span>${elo && elo !== '?' ? `<span class="pelo">${esc(elo)}</span>` : ''}</span><span class="pacc">${acc}</span>`;
  };
  $('#playerTop').innerHTML = row(state.flipped ? 'w' : 'b');
  $('#playerBottom').innerHTML = row(state.flipped ? 'b' : 'w');
}

function renderSummary() {
  const g = state.main;
  const el = $('#summary');
  if (!g) {
    el.innerHTML = '';
    return;
  }
  const h = g.headers || {};
  const s = summarize(g);
  const done = g.results.filter(Boolean).length;
  const meta = [h.Event, h.Date && h.Date !== '????.??.??' ? h.Date : null, h.Result].filter((x) => x && x !== '?').map(esc).join(' · ');
  let html = `<h3>${esc(h.White || 'Blancs')} - ${esc(h.Black || 'Noirs')}</h3>`;
  if (meta) html += `<div class="muted" style="margin:-4px 0 8px">${meta}</div>`;
  if (done < g.moves.length) html += `<div class="muted" style="margin-bottom:8px">Analyse ${done}/${g.moves.length} coups (profondeur ${state.depth})</div>`;
  html += '<div class="sumtable"><span></span><span class="h">Blancs</span><span class="h">Noirs</span>';
  const f = (v) => (v == null ? '-' : v.toFixed(1));
  html += `<span class="l">Précision</span><span class="n acc">${f(s.w.accuracy)}</span><span class="n acc">${f(s.b.accuracy)}</span>`;
  for (const c of CLASS_ORDER) {
    html += `<span class="l">${ico(c)} ${CLASSES[c].label}</span><span class="n">${s.w.counts[c] || 0}</span><span class="n">${s.b.counts[c] || 0}</span>`;
  }
  html += '</div>';
  el.innerHTML = html;
}

function buildMoves() {
  const g = state.main;
  if (!g) {
    $('#moves').innerHTML = '';
    return;
  }
  const cell = (i) => {
    const m = g.moves[i];
    if (!m) return '<span></span>';
    return `<button class="mv" data-ply="${i + 1}"><span class="ico ph"></span><span>${esc(m.san)}</span></button>`;
  };
  let html = '';
  for (let i = 0; i < g.moves.length; i += 2) html += `<div class="mrow"><span class="mnum">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</div>`;
  $('#moves').innerHTML = html;
}

function updateMoveIcon(i) {
  const r = state.main.results[i];
  const el = document.querySelector(`.mv[data-ply="${i + 1}"] .ico`);
  if (r && el) el.outerHTML = ico(r.cls);
}

function renderGraph() {
  const g = state.main;
  const host = $('#graph');
  if (!g) {
    host.innerHTML = '';
    return;
  }
  const N = Math.max(1, g.moves.length);
  const pts = [];
  g.evals.forEach((e, i) => e && pts.push([i, 100 - winPct(e.cp)]));
  const mp = state.line && state.line.isVariation ? state.line.branchPly : state.ply;
  let svg = `<svg viewBox="0 0 ${N} 100" preserveAspectRatio="none"><rect width="${N}" height="100" fill="#2a2d35"/>`;
  if (pts.length) {
    const d = `M${pts[0][0]},100 ` + pts.map((p) => `L${p[0]},${p[1].toFixed(1)}`).join(' ') + ` L${pts[pts.length - 1][0]},100 Z`;
    svg += `<path d="${d}" fill="#e6e6e6"/>`;
  }
  svg += `<line x1="0" y1="50" x2="${N}" y2="50" stroke="#777" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="3 3"/>`;
  svg += `<line x1="${mp}" y1="0" x2="${mp}" y2="100" stroke="#7fb069" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
  host.innerHTML = svg;
}

function setProgress(done, total) {
  $('#progressFill').style.width = total ? (done / total) * 100 + '%' : '0';
}

/* ---------- Analyse de la partie ---------- */
function beginGame(pgn, depth) {
  let game;
  try {
    game = parsePgn(pgn);
  } catch (e) {
    return String(e.message || e);
  }
  const id = ++state.runId;
  stopAuto();
  if (state.variation) state.variation.run++;
  if (engine) engine.cancel(); // la recherche en cours (parfois longue) n'a plus d'intérêt
  state.main = game;
  state.pgn = pgn;
  state.line = game;
  state.variation = null;
  state.ply = 0;
  state.depth = depth;
  clearTransient();
  buildMoves();
  syncAll(false);
  renderVarBar();
  renderSummary();
  updateUI();
  setProgress(0, 1);

  getEngine()
    .then((eng) => {
      if (id !== state.runId) return null;
      return runAnalysis(game, eng, depth, {
        shouldStop: () => id !== state.runId,
        onStep: (i) => {
          if (id !== state.runId) return;
          setProgress(i + 1, game.fens.length);
          if (i > 0) updateMoveIcon(i - 1);
          renderSummary();
          if (state.line === game) {
            updateUI();
            if (state.ply === i || state.ply === i - 1) decorateAll();
          }
        },
      });
    })
    .then((ok) => {
      if (ok && id === state.runId) setTimeout(() => setProgress(0, 1), 600);
    })
    .catch((e) => {
      if (id !== state.runId) return;
      showError('Erreur du moteur : ' + (e.message || e));
      engine = null;
      enginePromise = null;
    });
  return null;
}

/* ---------- Partie retrouvée au rechargement ---------- */
let sessionTimer = null;
function flushSession() {
  clearTimeout(sessionTimer);
  sessionTimer = null;
  if (state.pgn) saveSession(packSession(state));
}
function keepSession() {
  if (state.pgn && !sessionTimer) sessionTimer = setTimeout(flushSession, 300);
}
window.addEventListener('pagehide', flushSession);

// Les évaluations sont déjà en cache (evalcache.js) : l'analyse se réaffiche presque tout de suite.
function restoreSession() {
  const s = loadSession();
  if (!s) return false;
  const depthSel = $('#depthSelect');
  if ([...depthSel.options].some((o) => o.value === String(s.depth))) depthSel.value = String(s.depth);
  if (s.flipped) flip();
  if (beginGame(s.pgn, Number(depthSel.value))) return false;
  $('#pgnText').value = s.pgn;
  const V = s.variation && unpackVariation(s.variation, state.main.headers);
  if (V) {
    state.variation = V;
    state.line = V;
    analyzeVariation(V);
  }
  const ply = V || !s.variation ? s.ply : s.variation.branchPly;
  state.ply = Math.max(0, Math.min(state.line.moves.length, Number(ply) || 0));
  syncAll(false);
  renderVarBar();
  updateUI();
  return true;
}

/* ---------- Moteur : démarrage, état, erreurs ---------- */
function setEngineStatus(kind, detail) {
  const el = $('#engineStatus');
  el.textContent = { loading: 'Moteur : chargement...', ready: 'Moteur : prêt', error: 'Moteur : erreur' }[kind];
  el.className = 'engine-status ' + kind;
  el.title = detail ? String(detail) : '';
}

function getEngine() {
  if (engine) return Promise.resolve(engine);
  if (!enginePromise) {
    enginePromise = startEngine(setEngineStatus).then(
      (e) => (engine = e),
      (err) => {
        enginePromise = null;
        throw err;
      },
    );
  }
  return enginePromise;
}

function showError(msg) {
  const box = $('#errorBanner');
  box.textContent = msg;
  box.hidden = false;
}
window.addEventListener('error', (e) => showError('Erreur : ' + (e.message || e)));
window.addEventListener('unhandledrejection', (e) => showError('Erreur : ' + ((e.reason && e.reason.message) || e.reason)));

/* ---------- Boîtes de dialogue ---------- */
function openDlg(d) {
  try {
    if (typeof d.showModal === 'function') {
      if (!d.open) d.showModal();
    } else d.setAttribute('open', '');
  } catch (e) {
    d.setAttribute('open', '');
  }
}
function closeDlg(d) {
  try {
    if (typeof d.close === 'function') d.close();
    else d.removeAttribute('open');
  } catch (e) {
    d.removeAttribute('open');
  }
}
const anyDialogOpen = () => !!document.querySelector('dialog[open]');

/* ---------- Import ---------- */
const dlg = $('#importDialog');
let games = [];

function refreshGameList() {
  games = splitPgn($('#pgnText').value);
  const sel = $('#gameSelect');
  sel.innerHTML = games.map((g, i) => `<option value="${i}">${i + 1}. ${esc(pgnMeta(g))}</option>`).join('');
  $('#gameSelectRow').classList.toggle('hidden', games.length < 2);
}

$('#importBtn').onclick = () => {
  $('#importError').textContent = '';
  openDlg(dlg);
};
$('#cancelBtn').onclick = () => {
  if (apiCtl) apiCtl.abort();
  $('#apiFetch').disabled = false;
  closeDlg(dlg);
};
$('#exampleBtn').onclick = () => {
  $('#pgnText').value = EXAMPLE;
  refreshGameList();
};
$('#pgnText').oninput = refreshGameList;
$('#pgnFile').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $('#pgnText').value = await f.text();
  refreshGameList();
};

// Parties d'un joueur via l'API de Chess.com ou de Lichess.
const pref = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};
$('#apiSite').innerHTML = Object.entries(SITES).map(([k, s]) => `<option value="${k}">${esc(s.label)}</option>`).join('');
$('#apiSite').value = pref.get('chess.apiSite') && SITES[pref.get('chess.apiSite')] ? pref.get('chess.apiSite') : 'chesscom';
$('#apiUser').value = pref.get('chess.apiUser') || '';
let apiCtl = null;
async function fetchMyGames() {
  const user = $('#apiUser').value.trim();
  const site = $('#apiSite').value;
  $('#importError').textContent = '';
  if (!user) {
    $('#importError').textContent = 'Entre ton pseudo.';
    return;
  }
  if (apiCtl) apiCtl.abort();
  const ctl = (apiCtl = new AbortController());
  $('#apiFetch').disabled = true;
  $('#apiStatus').textContent = 'Recherche des parties...';
  try {
    const pgns = await SITES[site].fetch(user, { signal: ctl.signal });
    if (ctl.signal.aborted) return;
    if (!pgns.length) throw new Error('Aucune partie trouvée pour ce pseudo.');
    pref.set('chess.apiSite', site);
    pref.set('chess.apiUser', user);
    $('#pgnText').value = pgns.join('\n\n');
    refreshGameList();
    $('#apiStatus').textContent = `${pgns.length} parties récupérées, les plus récentes d'abord. Choisis celle à analyser.`;
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    $('#apiStatus').textContent = '';
    $('#importError').textContent = e instanceof TypeError ? 'Impossible de joindre le site (connexion coupée ou accès bloqué par le navigateur).' : e.message || String(e);
  } finally {
    if (apiCtl === ctl) $('#apiFetch').disabled = false;
  }
}
$('#apiFetch').onclick = fetchMyGames;
$('#apiUser').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    fetchMyGames();
  }
};

$('#analyzeBtn').onclick = () => {
  refreshGameList();
  if (!games.length) {
    $('#importError').textContent = 'Colle un PGN ou charge un fichier.';
    return;
  }
  const err = beginGame(games[Number($('#gameSelect').value) || 0], Number($('#depthSelect').value));
  if (err) {
    $('#importError').textContent = err;
    return;
  }
  closeDlg(dlg);
};

/* ---------- Événements ---------- */
$('#viewSwitch').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) setView(b.dataset.view);
};
$('#flipBtn').onclick = flip;
function flip() {
  closePromotion();
  state.flipped = !state.flipped;
  for (const b of allBoards()) b.setFlipped(state.flipped);
  updateUI();
}
$('#showBest').onchange = (e) => {
  state.showBest = e.target.checked;
  decorateAll();
};
$('#showCallout').onchange = (e) => {
  state.showCallout = e.target.checked;
  decorateAll();
};
$('#playEngine').onchange = (e) => {
  state.playEngine = e.target.checked;
};
function setDrawing(on) {
  state.drawing = on;
  $('#drawBtn').classList.toggle('on', on);
  $('#drawBtn').setAttribute('aria-pressed', String(on));
  $('#drawTools').classList.toggle('hidden', !on);
  document.querySelectorAll('#drawTools [data-color]').forEach((b) => b.setAttribute('aria-pressed', String(MARK_COLORS[b.dataset.color] === state.drawColor)));
  $('.board-stack').classList.toggle('drawing', on);
}
$('#drawBtn').onclick = () => {
  setDrawing(!state.drawing);
  closePromotion();
  state.sel = null;
  decorateAll();
};
$('#drawTools').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.color) {
    state.drawColor = MARK_COLORS[b.dataset.color];
    setDrawing(true);
  } else {
    clearTransient();
    decorateAll();
  }
};
document.querySelector('.navbar').onclick = (e) => {
  const b = e.target.closest('button[data-nav]');
  if (!b || !state.line) return;
  const n = state.line.moves.length;
  goTo({ start: 0, prev: state.ply - 1, next: state.ply + 1, end: n }[b.dataset.nav]);
};
$('#moves').onclick = (e) => {
  const b = e.target.closest('.mv');
  if (b) gotoMain(Number(b.dataset.ply));
};
$('#varBar').onclick = (e) => {
  if (e.target.closest('#exitVar')) return exitVariation();
  const c = e.target.closest('.vchip');
  if (c) goTo(Number(c.dataset.vply));
};
$('#graph').onclick = (e) => {
  const g = state.main;
  if (!g) return;
  const r = $('#graph').getBoundingClientRect();
  gotoMain(Math.round(((e.clientX - r.left) / r.width) * g.moves.length));
};
document.addEventListener('keydown', (e) => {
  if (state.tab !== 'analyse') return;
  const t = e.target;
  const typing = /^(TEXTAREA|SELECT|INPUT)$/.test(t.tagName) && t.type !== 'checkbox';
  // Ctrl+F, Alt+← etc. restent des raccourcis du navigateur.
  if (anyDialogOpen() || typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'ArrowRight') goTo(state.ply + 1);
  else if (e.key === 'ArrowLeft') goTo(state.ply - 1);
  else if (e.key === 'Home') goTo(0);
  else if (e.key === 'End' && state.line) goTo(state.line.moves.length);
  else if (e.key === 'Escape') {
    allBoards().forEach((b) => b.dragEnd());
    clearTransient();
    decorateAll();
  } else if (e.key.toLowerCase() === 'f') flip();
});

/* ---------- Thème, onglets ---------- */
const themeSel = $('#themeSelect');
themeSel.innerHTML = Object.entries(THEMES).map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('');
themeSel.value = getThemeId();
themeSel.onchange = () => applyTheme(themeSel.value);
applyTheme(getThemeId());

const notesApi = initNotes();
const trainingApi = initTraining($('#tab-exercices'), {
  getEngine,
  reviewNote: (id, key) => {
    showTab('notes');
    notesApi.reviewAt(id, key);
  },
});
function showTab(tab) {
  state.tab = tab;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === tab));
  for (const t of ['analyse', 'notes', 'exercices']) $(`#tab-${t}`).classList.toggle('hidden', t !== tab);
  document.querySelectorAll('#viewSwitch, #flipBtn, #importBtn, #engineStatus').forEach((x) => x.classList.toggle('hidden', tab !== 'analyse'));
}
$('#tabs').onclick = (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  showTab(b.dataset.tab);
  if (state.tab === 'notes') notesApi.show();
  if (state.tab === 'exercices') trainingApi.show();
};

/* ---------- Démarrage ---------- */
attachInput(boards['2d'], $('#board2d'));
syncBoard(boards['2d'], false, null);
updateUI();
renderSummary();
$('#pgnText').value = EXAMPLE;
const restored = restoreSession();
refreshGameList();
if (!restored) openDlg(dlg);
finishLogin().then((back) => {
  if (back && back.error) showError(back.error);
  if (back) renderOpenings();
});
// Préchauffe le moteur pendant que tu choisis ta partie.
getEngine().catch((e) => showError('Stockfish ne démarre pas : ' + (e.message || e)));
$('#bootwarn').remove();
