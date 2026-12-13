import './style.css';
import { Chess } from 'chess.js';
import { startEngine } from './engine.js';
import { parsePgn, runAnalysis, splitPgn, pgnMeta } from './analysis.js';
import { CLASSES, CLASS_ORDER, summarize, fmtEval, winPct } from './classify.js';
import { Board2D } from './boards/board2d.js';
import { applyTheme, getThemeId, THEMES } from './themes.js';
import { initNotes } from './notes.js';
import { moveFacts, autoComment, buildContext, allowedSans, findUnverifiedMoves, playLine, numberedSan } from './facts.js';
import * as LLM from './llm.js';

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
const FLAGGED = new Set(['mistake', 'blunder', 'brilliant']);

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
  playEngine: false,
  autoTimer: null,
  chat: [], // historique envoyé au LLM : [{role, content}]
  abort: null,
  llm: LLM.loadSettings(),
  autoExplain: false,
  explained: new Set(),
  autoExplainTimer: null,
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
  b.setArrows(arrows, state.userCircles);
  b.setHints(state.sel ? state.sel.sq : null, state.sel ? state.sel.targets : []);
  if (b.setCallout) b.setCallout(state.showCallout ? calloutFor(L, ply) : null);
}

const decorateAll = () => allBoards().forEach(decorate);

// Légende courte reliée à la case d'arrivée, pour les coups qui méritent d'être soulignés.
function calloutFor(L, ply) {
  if (!L || ply < 1) return null;
  const r = L.results[ply - 1];
  if (!r || !['brilliant', 'excellent', 'mistake', 'blunder'].includes(r.cls)) return null;
  const m = L.moves[ply - 1];
  const f = moveFacts(L, ply);
  let text;
  if (r.cls === 'brilliant') text = 'Un sacrifice juste : la position reste excellente.';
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
  state.view = view;
  document.querySelectorAll('#viewSwitch button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  $('#board2d').classList.toggle('hidden', view !== '2d');
  $('#board3d').classList.toggle('hidden', view !== '3d');
  for (const [k, b] of Object.entries(boards)) b.setActive(k === view);
  syncBoard(boards[view], false, null);
}

/* ---------- Saisie sur l'échiquier : coups, flèches, cercles ---------- */
function clearTransient() {
  state.sel = null;
  state.userArrows = [];
  state.userCircles = [];
}

function attachInput(b, host) {
  let down = null;
  host.addEventListener('contextmenu', (e) => e.preventDefault());
  host.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, btn: e.button, sq: b.squareFromEvent(e), shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
  });
  host.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d) return;
    const sq = b.squareFromEvent(e);
    if (d.btn === 2) {
      if (d.sq && sq) toggleMark(d.sq, sq, d.shift ? '#d9534f' : d.ctrl ? '#4a90d9' : '#e0a030');
    } else if (d.btn === 0 && sq && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 7) {
      onSquareClick(sq);
    }
  });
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
  const c = new Chess(L.fens[state.ply]);
  if (state.sel && state.sel.targets.some((t) => t.sq === sq)) {
    const from = state.sel.sq;
    state.sel = null;
    tryMove(from, sq, false);
    return;
  }
  const piece = c.get(sq);
  if (piece && piece.color === c.turn() && !(state.sel && state.sel.sq === sq)) {
    state.sel = {
      sq,
      targets: c.moves({ square: sq, verbose: true }).map((m) => ({ sq: m.to, capture: !!m.captured || m.flags.includes('e') })),
    };
  } else state.sel = null;
  decorateAll();
}

/* ---------- Variantes : continuer la partie depuis n'importe quelle position ---------- */
function newVariation(fen, branchPly) {
  const V = { isVariation: true, headers: state.main.headers, moves: [], fens: [fen], evals: [], results: [], branchPly, run: 0, lastBy: 'user' };
  const L = state.line;
  if (L && L.fens[state.ply] === fen && L.evals[state.ply]) V.evals[0] = L.evals[state.ply];
  return V;
}

function tryMove(from, to, byEngine) {
  const L = state.line;
  const fen = L.fens[state.ply];
  let mv;
  try {
    mv = new Chess(fen).move({ from, to, promotion: 'q' });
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
        tryMove(ev.best.slice(0, 2), ev.best.slice(2, 4), true);
      }
    })
    .catch((e) => {
      if (V.run === id) showError('Erreur du moteur : ' + (e.message || e));
    });
}

// Ouvre une ligne du moteur (suite forcée, meilleure ligne...) et la rejoue pas à pas.
function openLine(startFen, ucis, branchPly) {
  const pl = playLine(startFen, ucis, 10);
  if (!pl.moves.length) return;
  const L = state.line;
  const V = {
    isVariation: true,
    headers: state.main.headers,
    moves: pl.moves,
    fens: [startFen, ...pl.moves.map((m) => m.after)],
    evals: [],
    results: [],
    branchPly: L.isVariation ? L.branchPly : branchPly,
    run: 0,
    lastBy: 'script',
  };
  stopAuto();
  state.variation = V;
  state.line = V;
  state.ply = 0;
  clearTransient();
  syncAll(false);
  renderVarBar();
  updateUI();
  analyzeVariation(V);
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
  scheduleAutoExplain();
}

function renderMoveInfo() {
  const L = state.line;
  const ply = state.ply;
  const el = $('#moveInfo');
  if (!L) {
    el.innerHTML = '<div class="muted">Importe une partie PGN pour commencer.</div>';
    return;
  }
  let html = '';
  let showBestFix = false;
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
      if (c.showBest) {
        showBestFix = true;
        html += `<p class="cmt"><b>À la place :</b> ${esc(c.bestLine.text)}</p>`;
      }
      if (c.refut && c.refut.moves.length && (r.cls === 'inaccuracy' || r.cls === 'mistake' || r.cls === 'blunder')) {
        html += `<p class="cmt muted">Suite probable après le coup joué : ${esc(c.refut.text)}</p>`;
      }
    }
  }
  const ev = L.evals[ply];
  let canContinue = false;
  if (ev && ev.best) {
    const bl = playLine(L.fens[ply], ev.pv && ev.pv.length ? ev.pv : [ev.best], 6);
    if (bl.moves.length) {
      canContinue = true;
      html += `<p class="cmt muted">Prochain coup conseillé (au ${L.fens[ply].split(' ')[1] === 'w' ? 'Blancs' : 'Noirs'}) : <b>${esc(bl.sans[0])}</b> (flèche verte).</p>`;
    }
  }
  html += '<div class="actions">';
  if (showBestFix) html += '<button data-act="fix">Voir ce qu\'il fallait jouer</button>';
  if (canContinue) html += '<button data-act="here">Jouer la meilleure suite</button>';
  if (L.moves.length) html += '<button data-act="explain" class="ai">Expliquer avec l\'IA</button>';
  html += '</div>';
  el.innerHTML = html;
}

$('#moveInfo').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  const L = state.line;
  if (!b || !L) return;
  const ply = state.ply;
  const act = b.dataset.act;
  if (act === 'fix' && L.evals[ply - 1]) {
    const e0 = L.evals[ply - 1];
    openLine(L.fens[ply - 1], e0.pv && e0.pv.length ? e0.pv : [e0.best], ply - 1);
  } else if (act === 'here' && L.evals[ply]) {
    const e1 = L.evals[ply];
    openLine(L.fens[ply], e1.pv && e1.pv.length ? e1.pv : [e1.best], ply);
  } else if (act === 'explain') {
    askExplain();
  }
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
  if (state.abort) state.abort.abort();
  if (state.variation) state.variation.run++;
  state.main = game;
  state.line = game;
  state.variation = null;
  state.ply = 0;
  state.depth = depth;
  state.explained.clear();
  state.chat = [];
  $('#chatLog').innerHTML = '';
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
$('#cancelBtn').onclick = () => closeDlg(dlg);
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

/* ---------- Chat avec l'IA (ancré sur Stockfish) ---------- */
function bubble(kind, html) {
  const log = $('#chatLog');
  const d = document.createElement('div');
  d.className = 'msg ' + kind;
  d.innerHTML = html;
  log.append(d);
  log.scrollTop = log.scrollHeight;
  return d;
}

function setBusy(b) {
  $('#chatSend').textContent = b ? 'Stop' : 'Envoyer';
  $('#chatSend').dataset.busy = b ? '1' : '';
}

async function ask(question, { auto = false, summary = false } = {}) {
  const L = state.line;
  if (!L) {
    bubble('note', 'Importe d\'abord une partie.');
    return;
  }
  if (!LLM.isConfigured(state.llm)) {
    openLlmDialog("Configure d'abord l'IA (service, adresse et modèle).");
    return;
  }
  if (!summary && state.ply > 0 && !L.results[state.ply - 1]) {
    bubble('note', "L'analyse de ce coup n'est pas terminée : attends la fin de la barre de progression, puis réessaie.");
    return;
  }
  if (state.abort) state.abort.abort();
  const ctrl = new AbortController();
  state.abort = ctrl;

  const src = summary ? state.main : L;
  const at = summary ? state.main.moves.length : state.ply;
  const ctx = buildContext(state.main, src, at);
  const allowed = allowedSans(state.main, src, at);
  const messages = [...state.chat.slice(-8), { role: 'user', content: `CONTEXTE (données Stockfish, fiables) :\n${ctx}\n\nQUESTION : ${question}` }];

  if (!auto) bubble('user', esc(question));
  const out = bubble('ai', auto ? '<span class="muted small">Commentaire automatique</span><br>...' : '<span class="muted">...</span>');
  setBusy(true);
  try {
    const full = await LLM.streamChat(state.llm, LLM.SYSTEM_PROMPT, messages, {
      signal: ctrl.signal,
      onText: (t) => {
        const { text, thinking } = LLM.stripThink(t);
        out.innerHTML = (auto ? '<span class="muted small">Commentaire automatique</span><br>' : '') + (text ? LLM.renderAnswer(text) : '') + (thinking ? '<span class="muted"> (réflexion...)</span>' : '');
        $('#chatLog').scrollTop = $('#chatLog').scrollHeight;
      },
    });
    const { text } = LLM.stripThink(full);
    if (!text.trim()) throw new Error('Le modèle a renvoyé une réponse vide.');
    const bad = findUnverifiedMoves(text, allowed);
    if (bad.length) {
      out.insertAdjacentHTML('beforeend', `<div class="warn">Attention : ${esc(bad.join(', '))} ne figure pas dans l'analyse de Stockfish. Vérifie ce coup en le jouant sur l'échiquier.</div>`);
    }
    state.chat.push({ role: 'user', content: question }, { role: 'assistant', content: text });
  } catch (e) {
    if (e && e.name === 'AbortError') out.insertAdjacentHTML('beforeend', ' <span class="muted small">(interrompu)</span>');
    else out.innerHTML = `<span class="err">${esc(e.message || e)}</span>`;
  } finally {
    if (state.abort === ctrl) {
      state.abort = null;
      setBusy(false);
    }
  }
}

function askExplain() {
  const L = state.line;
  if (!L) return;
  const r = state.ply > 0 ? L.results[state.ply - 1] : null;
  ask(
    r
      ? `Explique-moi simplement pourquoi ce coup est classé « ${CLASSES[r.cls].label} »${r.cls === 'best' || r.cls === 'brilliant' ? '' : ' et ce que j\'aurais pu jouer à la place'}.`
      : 'Que recommande Stockfish dans cette position, et pourquoi ?',
  );
}

function scheduleAutoExplain() {
  clearTimeout(state.autoExplainTimer);
  const L = state.line;
  if (!state.autoExplain || !L || state.ply === 0 || state.abort || !LLM.isConfigured(state.llm)) return;
  const r = L.results[state.ply - 1];
  if (!r || !FLAGGED.has(r.cls)) return;
  const key = L.fens[state.ply] + '|' + L.moves[state.ply - 1].san;
  if (state.explained.has(key)) return;
  state.autoExplainTimer = setTimeout(() => {
    if (state.line !== L || state.abort) return;
    state.explained.add(key);
    ask(`Explique brièvement ce coup (« ${CLASSES[r.cls].label} ») et ce qu'il fallait jouer.`, { auto: true });
  }, 1000);
}

$('#chatForm').onsubmit = (e) => {
  e.preventDefault();
  if ($('#chatSend').dataset.busy) {
    if (state.abort) state.abort.abort();
    return;
  }
  const q = $('#chatInput').value.trim();
  if (!q) return;
  $('#chatInput').value = '';
  ask(q);
};
$('#explainBtn').onclick = askExplain;
$('#summaryBtn').onclick = () => ask('Résume cette partie : déroulement, moments clés et trois conseils concrets pour progresser.', { summary: true });
$('#autoExplain').onchange = (e) => {
  state.autoExplain = e.target.checked;
  if (state.autoExplain && !LLM.isConfigured(state.llm)) openLlmDialog("Configure d'abord l'IA pour activer les commentaires automatiques.");
  scheduleAutoExplain();
};

/* ---------- Réglages de l'IA ---------- */
const llmDlg = $('#llmDialog');
const HELP = {
  ollama:
    "Installe Ollama (ollama.com), puis dans un terminal : ollama pull qwen3:8b. Gratuit et privé : rien ne quitte ton ordinateur. Si tu ouvres l'appli par double-clic sur le fichier .html, définis aussi la variable d'environnement OLLAMA_ORIGINS=* puis relance Ollama.",
  lmstudio: "Dans LM Studio, charge un modèle et active le serveur local (onglet Developer). Si tu ouvres l'appli par double-clic, active aussi l'option CORS du serveur.",
  openai: 'Indique le nom exact du modèle de ton compte. La clé est envoyée directement à OpenAI.',
  openrouter: 'Indique le nom du modèle OpenRouter (certains sont gratuits). La clé est envoyée directement à OpenRouter.',
  anthropic: 'Clé créée sur console.anthropic.com. Un petit modèle suffit pour ces commentaires. La clé est envoyée directement à Anthropic.',
  custom: "N'importe quel serveur compatible OpenAI (adresse se terminant par /v1).",
};

function fillLlmForm() {
  const s = state.llm;
  $('#llmPreset').innerHTML = Object.entries(LLM.PRESETS).map(([k, p]) => `<option value="${k}"${k === s.preset ? ' selected' : ''}>${esc(p.label)}</option>`).join('');
  $('#llmUrl').value = s.url;
  $('#llmModel').value = s.model;
  $('#llmKey').value = s.key || '';
  refreshLlmHelp();
}
function refreshLlmHelp() {
  const k = $('#llmPreset').value;
  $('#llmHelp').textContent = HELP[k] || '';
  $('#llmKeyRow').classList.toggle('hidden', k === 'ollama' || k === 'lmstudio');
}
function readLlmForm() {
  const preset = $('#llmPreset').value;
  return { preset, kind: LLM.PRESETS[preset].kind, url: $('#llmUrl').value.trim(), model: $('#llmModel').value.trim(), key: $('#llmKey').value.trim() };
}
function openLlmDialog(msg) {
  fillLlmForm();
  $('#llmResult').textContent = msg || '';
  $('#llmResult').className = 'muted';
  openDlg(llmDlg);
}
$('#llmSettingsBtn').onclick = () => openLlmDialog('');
$('#llmCancel').onclick = () => closeDlg(llmDlg);
$('#llmPreset').onchange = () => {
  const p = LLM.PRESETS[$('#llmPreset').value];
  $('#llmUrl').value = p.url;
  $('#llmModel').value = p.model;
  refreshLlmHelp();
};
$('#llmSave').onclick = () => {
  state.llm = readLlmForm();
  const ok = LLM.saveSettings(state.llm);
  if (!ok) showError("Impossible d'enregistrer les réglages dans ce navigateur (stockage bloqué). Ils sont gardés jusqu'à la fermeture de la page.");
  closeDlg(llmDlg);
};
$('#llmTest').onclick = async () => {
  const s = readLlmForm();
  const out = $('#llmResult');
  out.className = 'muted';
  out.textContent = 'Test en cours...';
  try {
    const t = await LLM.streamChat(s, 'Tu es un assistant. Réponds en un mot.', [{ role: 'user', content: 'Réponds simplement : OK' }], {});
    out.className = 'ok';
    out.textContent = 'Connexion réussie. Réponse du modèle : ' + LLM.stripThink(t).text.slice(0, 80);
  } catch (e) {
    out.className = 'err';
    out.textContent = e.message || String(e);
  }
};

/* ---------- Événements ---------- */
$('#viewSwitch').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) setView(b.dataset.view);
};
$('#flipBtn').onclick = flip;
$('#aiToggle').onclick = () => $('#chat').classList.toggle('hidden');
function flip() {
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
$('#tabs').onclick = (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  state.tab = b.dataset.tab;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  $('#tab-analyse').classList.toggle('hidden', state.tab !== 'analyse');
  $('#tab-notes').classList.toggle('hidden', state.tab !== 'notes');
  document.querySelectorAll('#viewSwitch, #flipBtn, #aiToggle, #importBtn, #engineStatus').forEach((x) => x.classList.toggle('hidden', state.tab !== 'analyse'));
  if (state.tab === 'notes') notesApi.show();
};

/* ---------- Démarrage ---------- */
attachInput(boards['2d'], $('#board2d'));
syncBoard(boards['2d'], false, null);
updateUI();
renderSummary();
$('#pgnText').value = EXAMPLE;
refreshGameList();
openDlg(dlg);
// Préchauffe le moteur pendant que tu choisis ta partie.
getEngine().catch((e) => showError('Stockfish ne démarre pas : ' + (e.message || e)));
$('#bootwarn').remove();
