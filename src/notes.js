import { Chess } from 'chess.js';
import { Board2D } from './boards/board2d.js';
import { parseFen } from './boards/reconcile.js';
import { loadBook } from './book.js';
import { bookMoves, openingName } from './explorer.js';
import { fr } from './fr.js';
import { pieceUrl, onThemeChange } from './themes.js';
import { attachBoardInput } from './board-input.js';
import { askPromotion, closePromotion, isPromotion } from './promotion.js';
import { ANNOTS, KEY, REVIEW_KEY, addNotes, deleteNote, loadNotes, loadReview, newRoot, restoreNotes, saveNote, saveProgress, uid } from './notes-store.js';
import { notesFromPgn, toPgn } from './notes-pgn.js';
import { SESSION_MAX, answers, classify, countLines, countMoves, dueKeys, keyOf, lineText, moveNumber, nextTrail, positions, trunk } from './repertoire.js';
import { dayOf, schedule } from './training/review.js';
import { MARK_COLORS, MARK_NAMES, boardMarks, clearMarks, hasMarks, letterOf, toggleMark } from './marks.js';
import './notes.css';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Un coup ou une ligne de coups, prêt pour la page. Les données restent en notation anglaise.
const san = (s) => esc(fr(s));
const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
const excerpt = (s, max) => {
  const t = (s || '').trim().replace(/\s+/g, ' ');
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
};
const BRANCH_COLOR = '#8a8f98'; // flèches grises des suites, distinctes des flèches dessinées
const BRANCH_KEY = 'chess-notes-suites';

function miniBoard(fen, flipped) {
  const pieces = parseFen(fen);
  let h = '<div class="mini">';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const file = flipped ? 7 - c : c;
      const rank = flipped ? r : 7 - r;
      const code = pieces.get('abcdefgh'[file] + (rank + 1));
      h += `<i class="${(file + rank) % 2 === 0 ? 'd' : 'l'}"${code ? ` style="background-image:url(${pieceUrl(code)})"` : ''}></i>`;
    }
  }
  return h + '</div>';
}

// Dernière position de la ligne principale d'une note (sert d'aperçu).
function previewFen(note) {
  let n = note.root;
  while (n.children.length) n = n.children[0];
  return n.fen;
}

export function initNotes() {
  const storage = {
    getItem: (k) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    setItem: (k, v) => localStorage.setItem(k, v),
  };
  let notes = loadNotes(storage);
  let note = null; // note ouverte
  let path = []; // [root, ..., courant]
  let sel = null;
  let board = null;
  let train = null; // séance de révision en cours, voir trainStart
  let review = loadReview(storage);
  let showBranches = storage.getItem(BRANCH_KEY) !== '0';
  let bookReady = false;
  let pen = null; // couleur du crayon (R, B, Y, G) en mode dessin, sinon null
  const cur = () => path[path.length - 1];
  const attempt = (fn) => {
    try {
      return fn();
    } catch {
      alert("Impossible d'enregistrer : le stockage du navigateur est plein ou bloqué.");
      return null;
    }
  };
  const save = () => {
    const r = attempt(() => saveNote(storage, note));
    if (!r) return;
    notes = r.notes;
    if (r.conflict) {
      $('#neTitle').textContent = note.name;
      alert(`Cette note a aussi été modifiée dans un autre onglet. Ta version est gardée à part : « ${note.name} ».`);
    }
  };

  // Un autre onglet a enregistré : on reprend sa version, en restant si possible sur le même coup.
  function syncFromStorage() {
    notes = loadNotes(storage);
    if (!note) {
      if (!$('#notesHome').classList.contains('hidden')) renderHome();
      return;
    }
    const fresh = notes.find((n) => n.id === note.id);
    if (!fresh || fresh.updated === note.updated) return;
    const trail = [fresh.root];
    for (const step of path.slice(1)) {
      const next = trail[trail.length - 1].children.find((k) => k.uci === step.uci);
      if (!next) break;
      trail.push(next);
    }
    note = fresh;
    path = trail;
    sel = null;
    $('#neTitle').textContent = note.name;
    refresh(false);
  }
  window.addEventListener('storage', (e) => {
    if (e.key === REVIEW_KEY || e.key === null) review = loadReview(storage);
    if (e.key === KEY || e.key === null) syncFromStorage();
  });
  // Un onglet mis en veille (téléphone) peut manquer l'événement ci-dessus.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncFromStorage();
  });

  /* ---------- Liste des notes ---------- */
  const todoOf = (n) => dueKeys(n, review[n.id] || {}, dayOf());
  const todoCount = (n) => {
    const t = todoOf(n);
    return t.due.length + t.fresh.length;
  };
  const nextNote = (except) => notes.filter((n) => n.id !== except && todoCount(n)).sort((a, b) => todoOf(b).due.length - todoOf(a).due.length)[0];

  function noteCard(n) {
    const line = trunk(n.root);
    const opening = bookReady ? openingName(line.map((x) => x.fen)) : null;
    const { due, fresh } = todoOf(n);
    const status = due.length ? `${due.length} à revoir` : fresh.length ? `${fresh.length} à apprendre` : countMoves(n.root) ? 'À jour' : 'Vide';
    return `<button class="note-card" data-id="${esc(n.id)}">${miniBoard(previewFen(n), n.side === 'b')}<b>${esc(n.name)}</b>
      ${line.length > 1 ? `<span class="nc-line">${san(excerpt(lineText(line), 60))}</span>` : ''}
      ${opening ? `<span>${esc(opening.name)}</span>` : ''}
      <span>${plural(countMoves(n.root), 'coup')}, ${plural(n.root.children.length ? countLines(n.root) : 0, 'variante')}</span>
      <span class="nc-due${due.length || fresh.length ? ' todo' : ''}">${status}</span></button>`;
  }

  function renderHome() {
    const g = $('#notesGrid');
    const total = notes.reduce((s, n) => s + todoCount(n), 0);
    $('#notesReview').classList.toggle('hidden', !total);
    $('#notesReview').textContent = `Réviser (${total})`;
    if (!notes.length) {
      g.innerHTML = '<div class="notes-empty">Aucune note pour l\'instant.<br>Crée ta première note, par exemple « Ouverture française », ou importe un PGN annoté.</div>';
      return;
    }
    const title = (side, first) => {
      if (first === null) return 'Plusieurs premiers coups, ou note vide';
      return side === 'b' ? `Contre 1. ${san(first)}` : `Je commence par 1. ${san(first)}`;
    };
    g.innerHTML = classify(notes.slice().sort((a, b) => b.updated - a.updated))
      .map(
        (s) => `<section class="rep-side"><h2>${s.side === 'w' ? 'Avec les Blancs' : 'Avec les Noirs'}</h2>
        ${s.groups.map((x) => `<h3>${title(s.side, x.san)}</h3><div class="notes-grid">${x.notes.map(noteCard).join('')}</div>`).join('')}
        ${s.missing.length ? `<p class="muted small">Pas encore de réponse notée contre ${s.missing.map((m) => `1. ${san(m)}`).join(', ')}.</p>` : ''}</section>`,
      )
      .join('');
  }
  $('#notesReview').onclick = () => {
    const n = nextNote();
    if (!n) return;
    openNote(n.id);
    trainStart();
  };

  function showHome() {
    note = null;
    train = null;
    $('#notesHome').classList.remove('hidden');
    $('#notesEditor').classList.add('hidden');
    renderHome();
  }

  $('#notesGrid').onclick = (e) => {
    const c = e.target.closest('.note-card');
    if (c) openNote(c.dataset.id);
  };

  $('#notesNew').onclick = () => {
    $('#noteName').value = '';
    $('#notePgn').value = '';
    $('#noteError').textContent = '';
    $('#noteDialog').showModal();
    $('#noteName').focus();
  };
  $('#noteCancel').onclick = () => $('#noteDialog').close();
  $('#notePgnFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) $('#notePgn').value = await f.text();
  };
  const create = () => {
    const name = $('#noteName').value.trim();
    const pgn = $('#notePgn').value.trim();
    const side = $('#noteSide').value;
    if (!name && !pgn) {
      $('#noteName').focus();
      return;
    }
    let made = { notes: [{ id: uid(), name, side, created: Date.now(), updated: Date.now(), root: newRoot() }], skipped: 0 };
    if (pgn) {
      try {
        made = notesFromPgn(pgn, { name, side });
      } catch (e) {
        $('#noteError').textContent = `PGN non importé, ${e.message}. Rien n'a été enregistré.`;
        return;
      }
      if (!made.notes.length) {
        $('#noteError').textContent = made.skipped ? 'Ce PGN est vide ou part d\'une autre position que le début de partie : je ne sais pas encore l\'importer.' : 'Aucun coup trouvé dans ce texte.';
        return;
      }
    }
    const saved = attempt(() => addNotes(storage, made.notes));
    if (!saved) return;
    notes = saved;
    $('#noteDialog').close();
    if (made.notes.length === 1) openNote(made.notes[0].id);
    else renderHome();
    if (made.skipped) alert(`${plural(made.notes.length, 'note importée', 'notes importées')}. ${plural(made.skipped, 'partie ignorée', 'parties ignorées')} (vide ou position de départ différente).`);
  };
  $('#noteCreate').onclick = create;
  $('#noteName').onkeydown = (e) => {
    if (e.key === 'Enter') create();
  };

  /* ---------- Éditeur ---------- */
  function openNote(id) {
    note = notes.find((n) => n.id === id);
    if (!note) return showHome();
    path = [note.root];
    sel = null;
    train = null;
    pen = null;
    $('#notesHome').classList.add('hidden');
    $('#notesEditor').classList.remove('hidden');
    $('#neTitle').textContent = note.name;
    if (!board) {
      board = new Board2D($('#noteBoard'));
      attach();
    }
    board.setFlipped(note.side === 'b');
    refresh(false);
  }

  function refresh(animate = true, move = null) {
    const c = cur();
    closePromotion();
    board.setPosition(c.fen, move, animate);
    board.setHighlight(path.length > 1 ? { from: c.uci.slice(0, 2), to: c.uci.slice(2, 4) } : null);
    board.setHints(sel ? sel.sq : null, sel ? sel.targets : []);
    // Pendant la révision, les flèches donneraient la réponse.
    board.setArrows(...(train ? [trainArrows(), []] : marksAt(c)));
    $('#neNav').classList.toggle('hidden', !!train);
    renderPen();
    renderComment();
    renderSuites();
    renderMoves();
    renderTrain();
  }

  // Flèches dessinées, plus une flèche grise par suite quand il y en a plusieurs.
  function marksAt(c) {
    const [arrows, circles] = boardMarks(c);
    if (!showBranches || c.children.length < 2) return [arrows, circles];
    const branches = c.children
      .map((k) => ({ from: k.uci.slice(0, 2), to: k.uci.slice(2, 4), color: BRANCH_COLOR }))
      .filter((b) => !arrows.some((a) => a.from === b.from && a.to === b.to));
    return [[...branches, ...arrows], circles];
  }

  function attach() {
    attachBoardInput(board, $('#noteBoard'), {
      canDrag: isMovable,
      onDragStart: select,
      onDrop: (from, to) => {
        if (sel && sel.sq === from && sel.targets.some((t) => t.sq === to)) return play(from, to);
      },
      onClick: onSquare,
      onMark: (from, to, color) => {
        if (train) return;
        toggleMark(cur(), from, to, letterOf(color));
        save();
        refresh(false);
      },
      onMarkPreview: (mark) => {
        if (train) return;
        const [arrows, circles] = marksAt(cur());
        board.setArrows(mark ? [...arrows, mark] : arrows, circles);
      },
      drawColor: () => (pen && !train ? MARK_COLORS[pen] : null),
    });
  }

  function isMovable(sq) {
    const chess = new Chess(cur().fen);
    const p = chess.get(sq);
    return !!p && p.color === chess.turn();
  }

  function select(sq) {
    const moves = new Chess(cur().fen).moves({ square: sq, verbose: true });
    sel = { sq, targets: moves.map((m) => ({ sq: m.to, capture: !!m.captured })) };
    board.setHints(sel.sq, sel.targets);
  }

  function renderPen() {
    const el = $('#nePen');
    el.classList.toggle('hidden', !!train);
    $('#noteBoard').parentElement.classList.toggle('drawing', !!pen && !train);
    el.innerHTML =
      `<button data-pen="toggle" class="${pen ? 'on' : ''}" aria-pressed="${!!pen}" title="Glisser d'une case à l'autre : flèche. Toucher une case : cercle.">Dessiner</button>` +
      (pen
        ? `<span class="draw-tools">${['Y', 'R', 'B'].map((c) => `<button data-pen="${c}" data-color="${c}" style="--c:${MARK_COLORS[c]}" aria-pressed="${pen === c}" aria-label="${MARK_NAMES[c]}"></button>`).join('')}</span>`
        : '') +
      (hasMarks(cur()) ? '<button data-pen="clear">Effacer les flèches</button>' : '') +
      `<button data-pen="branches" class="${showBranches ? 'on' : ''}" aria-pressed="${showBranches}" title="Une flèche grise par suite, quand il y en a plusieurs">Flèches des suites</button>`;
  }
  $('#nePen').onclick = (e) => {
    const b = e.target.closest('button[data-pen]');
    if (!b || !note || train) return;
    const k = b.dataset.pen;
    if (k === 'clear') {
      clearMarks(cur());
      save();
    } else if (k === 'branches') {
      showBranches = !showBranches;
      try {
        storage.setItem(BRANCH_KEY, showBranches ? '1' : '0');
      } catch {} // simple préférence d'affichage
    } else if (k === 'toggle') pen = pen ? null : 'Y';
    else pen = k;
    sel = null;
    refresh(false);
  };

  function onSquare(sq) {
    if (sel && sel.targets.some((t) => t.sq === sq)) {
      const from = sel.sq;
      sel = null;
      play(from, sq);
    } else if (isMovable(sq)) select(sq);
    else {
      sel = null;
      board.setHints(null, []);
    }
  }

  async function play(from, to) {
    const c = cur();
    const chess = new Chess(c.fen);
    let promotion;
    if (isPromotion(c.fen, from, to)) {
      sel = null;
      board.setHints(null, []);
      promotion = await askPromotion(board, $('#noteBoard'), to, chess.turn());
      if (!promotion || !note || cur() !== c) return;
    }
    sel = null;
    let m;
    try {
      m = chess.move({ from, to, promotion });
    } catch {
      return;
    }
    const uci = m.from + m.to + (m.promotion || '');
    if (train) return trainMove(c, m, uci);
    let child = c.children.find((x) => x.uci === uci);
    if (!child) {
      child = { id: uid(), san: m.san, uci, fen: chess.fen(), comment: '', nag: '', children: [] };
      c.children.push(child);
      save();
    }
    path.push(child);
    refresh(true, { from: m.from, to: m.to });
  }

  function go(newPath, animateMove) {
    const before = cur();
    path = newPath;
    sel = null;
    let move = null;
    const now = cur();
    if (animateMove === 'fwd' && now.uci) move = { from: now.uci.slice(0, 2), to: now.uci.slice(2, 4) };
    if (animateMove === 'back' && before.uci) move = { from: before.uci.slice(2, 4), to: before.uci.slice(0, 2) };
    refresh(!!move, move);
  }

  function nav(kind) {
    if (train) return;
    const c = cur();
    if (kind === 'prev' && path.length > 1) go(path.slice(0, -1), 'back');
    else if (kind === 'next' && c.children.length) go([...path, c.children[0]], 'fwd');
    else if (kind === 'start') go([note.root]);
    else if (kind === 'end') {
      const p = [...path];
      while (p[p.length - 1].children.length) p.push(p[p.length - 1].children[0]);
      go(p);
    }
  }
  $('#neNav').onclick = (e) => {
    const b = e.target.closest('button[data-nn]');
    if (b && note) nav(b.dataset.nn);
  };
  document.addEventListener('keydown', (e) => {
    if (!note || $('#tab-notes').classList.contains('hidden') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') nav('next');
    else if (e.key === 'ArrowLeft') nav('prev');
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !train && path.length > 1) {
      // Haut et bas : passer d'une variante à l'autre au même endroit.
      const list = path[path.length - 2].children;
      if (list.length < 2) return;
      e.preventDefault();
      const i = list.indexOf(cur()) + (e.key === 'ArrowDown' ? 1 : -1);
      go([...path.slice(0, -1), list[(i + list.length) % list.length]]);
    }
  });

  /* ---------- Commentaire du coup courant ---------- */
  function renderComment() {
    const c = cur();
    const idx = path.length - 1;
    const el = $('#neComment');
    if (train) {
      const said = train.said.filter((n) => (n.comment || '').trim());
      el.innerHTML =
        '<h3>Tes notes</h3>' +
        (said.length
          ? said.map((n) => `<p class="tr-said"><b>${san(n.san)}${esc(n.nag || '')}</b> ${esc(n.comment.trim())}</p>`).join('')
          : `<p class="muted">${train.said.length ? 'Pas de commentaire sur ce coup.' : 'Le commentaire d\'un coup s\'affiche après ta réponse.'}</p>`);
      return;
    }
    const title = idx === 0 ? 'Position de départ' : `${moveNumber(idx - 1)} ${san(c.san)}${esc(c.nag || '')}`;
    let h = `<div class="ne-head"><b>${title}</b></div>`;
    h += `<textarea id="neText" placeholder="${idx === 0 ? 'Idée générale de cette note : plan, pièges, pourquoi cette ouverture...' : 'Écris ici pourquoi ce coup, l\'idée, le piège, le plan suivant...'}">${esc(c.comment)}</textarea>`;
    if (idx > 0) {
      h += '<div class="annots">' + ANNOTS.map((a) => `<button data-nag="${a}" class="${c.nag === a ? 'on' : ''}" title="Annotation">${a}</button>`).join('') + '</div>';
    }
    if (idx > 0) {
      h += '<div class="actions">';
      const parent = path[idx - 1];
      if (parent.children[0] !== c) h += '<button data-act="promote">Mettre en ligne principale</button>';
      h += '<button data-act="del" class="danger">Supprimer ce coup et sa suite</button></div>';
    }
    el.innerHTML = h;
  }

  $('#neComment').addEventListener('input', (e) => {
    if (e.target.id !== 'neText') return;
    cur().comment = e.target.value;
    save();
    renderMoves();
  });
  $('#neComment').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || train) return;
    const c = cur();
    if (b.dataset.nag) {
      c.nag = c.nag === b.dataset.nag ? '' : b.dataset.nag;
      save();
      refresh(false);
    } else if (b.dataset.act === 'promote') {
      const parent = path[path.length - 2];
      parent.children = [c, ...parent.children.filter((k) => k !== c)];
      save();
      refresh(false);
    } else if (b.dataset.act === 'del') {
      if (!confirm('Supprimer ce coup et toute sa suite ?')) return;
      const parent = path[path.length - 2];
      parent.children = parent.children.filter((k) => k !== c);
      save();
      go(path.slice(0, -1), 'back');
    }
  });

  /* ---------- Suites possibles à cette position ---------- */
  function renderSuites() {
    const el = $('#neSuites');
    el.classList.toggle('hidden', !!train);
    if (train) return;
    const c = cur();
    const mine = turnOf(c) === note.side;
    const num = moveNumber(path.length - 1);
    let h = `<h3>${mine ? 'Je joue' : "Si l'adversaire joue"}</h3>`;
    h += c.children
      .map((k) => {
        const reply = !mine && k.children.length ? `je réponds ${k.children.map((r) => san(r.san)).join(' ou ')}` : !mine ? 'pas encore de réponse' : '';
        const name = bookReady ? openingName([k.fen]) : null;
        const text = excerpt(k.comment, 110);
        const lines = countLines(k);
        return `<button class="suite" data-child="${esc(k.id)}"><b>${num} ${san(k.san)}${esc(k.nag || '')}</b><span class="su-reply">${reply}</span>${name ? `<span class="su-name">${esc(name.name)}</span>` : ''}${text ? `<span class="su-text">${esc(text)}</span>` : ''}${lines > 1 ? `<span class="su-name">${lines} variantes</span>` : ''}</button>`;
      })
      .join('');
    if (!c.children.length) h += '<p class="muted small">Aucune suite notée : joue un coup sur l\'échiquier pour en ajouter une.</p>';
    // Théorie absente de la note : surtout utile pour les coups adverses non prévus.
    const known = bookReady && (!mine || !c.children.length) ? bookMoves(c.fen).filter((m) => !c.children.some((k) => k.san === m.san)).slice(0, 5) : [];
    if (known.length) {
      h += `<p class="muted small">${mine ? 'Coups de théorie, à toucher pour ajouter' : 'Coups adverses connus, pas encore dans ta note'}</p><div class="annots">${known.map((m) => `<button data-add="${m.from}${m.to}" title="${esc(m.name || '')}">+ ${san(m.san)}</button>`).join('')}</div>`;
    }
    el.innerHTML = h;
  }
  $('#neSuites').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || train) return;
    if (b.dataset.child) go([...path, cur().children.find((k) => k.id === b.dataset.child)], 'fwd');
    else if (b.dataset.add) play(b.dataset.add.slice(0, 2), b.dataset.add.slice(2, 4));
  };
  loadBook().then((ok) => {
    bookReady = !!ok;
    if (!ok || $('#tab-notes').classList.contains('hidden')) return;
    if (note) renderSuites();
    else renderHome();
  });

  /* ---------- Arbre des coups ---------- */
  function mv(node, ply, forceNum) {
    const num = ply % 2 === 0 ? `<span class="nnum">${ply / 2 + 1}.</span>` : forceNum ? `<span class="nnum">${(ply - 1) / 2 + 1}...</span>` : '';
    return `${num}<button class="nm${node === cur() ? ' on' : ''}" data-id="${esc(node.id)}">${san(node.san)}${esc(node.nag || '')}</button> ${node.comment && node.comment.trim() ? `<span class="ncm">${esc(excerpt(node.comment, 90))}</span> ` : ''}`;
  }
  function seq(parent, ply, forceNum) {
    if (!parent.children.length) return '';
    const [main, ...alts] = parent.children;
    let h = mv(main, ply, forceNum);
    for (const a of alts) h += `<div class="vgroup">${mv(a, ply, true)}${seq(a, ply + 1, false)}</div>`;
    return h + seq(main, ply + 1, alts.length > 0);
  }
  function renderMoves() {
    const el = $('#neMoves');
    if (train) {
      el.innerHTML = '<span class="muted">Les coups sont cachés pendant la révision.</span>';
      return;
    }
    const root = note.root;
    el.innerHTML =
      `<button class="nm${cur() === root ? ' on' : ''}" data-id="root">Départ</button> ` +
      (seq(root, 0, false) || '<span class="muted">Joue ton premier coup sur l\'échiquier.</span>');
    const on = el.querySelector('.nm.on');
    if (on) {
      const top = on.offsetTop - el.offsetTop;
      if (top < el.scrollTop + 8 || top + on.offsetHeight > el.scrollTop + el.clientHeight - 8) el.scrollTop = Math.max(0, top - el.clientHeight / 2);
    }
  }
  $('#neMoves').onclick = (e) => {
    const b = e.target.closest('.nm');
    if (!b || train) return;
    const find = (n, trail) => {
      const t = [...trail, n];
      if (n.id === b.dataset.id) return t;
      for (const k of n.children) {
        const r = find(k, t);
        if (r) return r;
      }
      return null;
    };
    const p = find(note.root, []);
    if (p) go(p);
  };

  /* ---------- Révision ---------- */
  // Chaque position où c'est à moi de jouer est une carte. La séance passe par toutes les variantes de
  // l'adversaire, sans hasard, et chaque carte revient après 1, 3, 7, 21 puis 60 jours (training/review.js).
  const turnOf = (n) => n.fen.split(' ')[1];
  const trainButton = (act, label, cls = '') => `<button data-tr="${act}"${cls ? ` class="${cls}"` : ''}>${label}</button>`;

  // keys : positions à demander ; par défaut celles à revoir puis les nouvelles, ou toutes si la note est à jour.
  function trainStart(keys = null) {
    const all = [...positions(note.root, note.side).keys()];
    if (!all.length) return alert(`Ajoute d'abord quelques coups à cette note, dont un coup des ${note.side === 'w' ? 'Blancs' : 'Noirs'}.`);
    if (!keys) {
      const { due, fresh } = todoOf(note);
      keys = due.length + fresh.length ? [...due, ...fresh] : all;
    }
    const todo = keys.slice(0, SESSION_MAX);
    train = { todo: new Set(todo), total: todo.length, retry: new Set(), graded: new Set(), failed: 0, said: [], state: '', msg: '', wait: true, reveal: false, done: false };
    sel = null;
    trainNext(null);
    $('#noteBoard').scrollIntoView({ block: 'nearest' });
  }

  // Amène la prochaine position à l'écran. from : trajet que l'on vient de jouer, pour rester dans la ligne.
  function trainNext(from) {
    const t = train;
    if (!t.todo.size && t.retry.size) {
      t.todo = t.retry;
      t.retry = new Set();
      from = null;
    }
    const trail = nextTrail(note.root, note.side, t.todo, from);
    if (!trail) {
      t.done = true;
      t.state = 'good';
      const good = t.total - t.failed;
      t.msg = `<b>Séance terminée : ${good} sur ${t.total} du premier coup.</b>${t.failed ? ` ${t.failed > 1 ? 'Les positions ratées reviennent' : 'La position ratée revient'} demain.` : ''}`;
      return refresh(false);
    }
    const jump = !from || trail.length !== from.length + 1;
    path = trail;
    t.wait = false;
    t.reveal = false;
    t.state = '';
    const last = cur();
    t.msg = trail.length === 1 ? 'À toi de jouer le premier coup.' : `${jump ? 'Position' : "L'adversaire a joué"} : <b>${san(lineText(trail))}</b>. À toi.`;
    refresh(!!last.uci, last.uci ? { from: last.uci.slice(0, 2), to: last.uci.slice(2, 4) } : null);
  }

  function grade(ok) {
    const key = keyOf(cur());
    const t = train;
    if (!ok) t.retry.add(key);
    if (t.graded.has(key)) return;
    t.graded.add(key);
    if (!ok) t.failed++;
    const before = (review[note.id] || {})[key];
    // Revoir une position en avance ne repousse pas son échéance ; la rater la ramène à demain.
    if (ok && before && (before.done || before.due > dayOf())) return;
    review = attempt(() => saveProgress(storage, note.id, key, schedule(before, ok, dayOf()))) || review;
  }

  function trainArrows() {
    if (!train.reveal || train.done) return [];
    return answers(note.root, path).map(({ child }) => ({ from: child.uci.slice(0, 2), to: child.uci.slice(2, 4), color: MARK_COLORS.G }));
  }

  function showAnswer(intro) {
    grade(false);
    train.reveal = true;
    train.state = 'bad';
    train.msg = `${intro}Ta note dit <b>${answers(note.root, path).map((x) => san(x.child.san)).join(' ou ')}</b>. Joue-le pour continuer.`;
    refresh(false);
  }

  function trainMove(c, m, uci) {
    const t = train;
    if (t.done || t.wait) return;
    const hit = answers(note.root, path).find((x) => x.child.uci === uci);
    if (!hit) return showAnswer(`${san(m.san)} n'est pas dans ta note. `);
    if (!t.reveal) grade(true);
    t.todo.delete(keyOf(c));
    // Le coup adverse peut annoncer la réponse dans son commentaire : on ne le montre que maintenant.
    t.said = [...(c.uci ? [c] : []), hit.child];
    t.wait = true;
    t.reveal = false;
    t.state = 'good';
    t.msg = 'Correct !';
    path = [...hit.trail, hit.child];
    refresh(true, { from: m.from, to: m.to });
    setTimeout(() => train === t && trainNext(path), 800);
  }

  function renderTrain() {
    const el = $('#neTrainBar');
    el.classList.toggle('hidden', !train);
    $('#neTrain').textContent = train ? 'Arrêter la révision' : 'Réviser cette note';
    const below = !train && path.length > 1 ? positions(note.root, note.side, path).size : 0;
    $('#neTrainHere').classList.toggle('hidden', !below);
    if (!train) return;
    const t = train;
    el.className = 'train' + (t.state ? ' ' + t.state : '');
    let tools = '';
    if (t.done) {
      const left = todoCount(note);
      const other = nextNote(note.id);
      if (left) tools += trainButton('more', `Continuer cette note (${left})`, 'primary');
      if (other) tools += trainButton('next', `Continuer avec « ${esc(other.name)} »`, left ? '' : 'primary');
      if (!left) tools += trainButton('again', 'Tout revoir');
    } else if (!t.wait && !t.reveal) tools = trainButton('hint', 'Indice') + trainButton('answer', 'Voir la réponse');
    el.innerHTML = `<div class="tr-row"><span>${t.msg}</span>${t.done ? '' : `<span class="muted small">${t.graded.size} / ${t.total}</span>`}</div>${tools ? `<div class="annots">${tools}</div>` : ''}`;
  }
  $('#neTrainBar').onclick = (e) => {
    const b = e.target.closest('button[data-tr]');
    if (!b || !train) return;
    const act = b.dataset.tr;
    if (act === 'hint') board.setHints(answers(note.root, path)[0].child.uci.slice(0, 2), []);
    else if (act === 'answer') showAnswer('');
    else if (act === 'more' || act === 'again') trainStart();
    else if (act === 'next') {
      const n = nextNote(note.id);
      if (!n) return;
      openNote(n.id);
      trainStart();
    }
  };
  $('#neTrain').onclick = () => {
    if (train) {
      train = null;
      refresh(false);
    } else trainStart();
  };
  $('#neTrainHere').onclick = () => trainStart([...positions(note.root, note.side, path).keys()]);

  /* ---------- Actions sur la note ---------- */
  $('#neBack').onclick = showHome;
  $('#neFlip').onclick = () => {
    closePromotion();
    board.setFlipped(!board.flipped);
  };
  $('#neRename').onclick = () => {
    const n = prompt('Nouveau nom :', note.name);
    if (n && n.trim()) {
      note.name = n.trim();
      $('#neTitle').textContent = note.name;
      save();
    }
  };
  $('#neDelete').onclick = () => {
    if (confirm(`Supprimer la note « ${note.name} » ? Cette action est définitive.`)) {
      const left = attempt(() => deleteNote(storage, note.id));
      if (!left) return;
      notes = left;
      showHome();
    }
  };

  const download = (name, text, type) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const fileName = (s) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'note';

  $('#neExport').onclick = () => download(fileName(note.name) + '.pgn', toPgn(note), 'application/x-chess-pgn');

  $('#notesBackup').onclick = () => {
    if (!notes.length) return alert('Aucune note à sauvegarder.');
    download('mes-notes-echecs.json', JSON.stringify({ version: 1, notes, review }, null, 1), 'application/json');
  };
  $('#notesRestore').onclick = () => $('#notesFile').click();
  $('#notesFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    let r;
    try {
      r = restoreNotes(storage, JSON.parse(await f.text()));
    } catch (err) {
      return alert(
        err && err.name === 'QuotaExceededError'
          ? "Impossible d'enregistrer : le stockage du navigateur est plein."
          : "Ce fichier n'est pas une sauvegarde de notes valide. Rien n'a été modifié.",
      );
    }
    notes = r.notes;
    review = loadReview(storage);
    renderHome();
    alert(`${r.count} note(s) restaurée(s).`);
  };

  onThemeChange(() => {
    if (!$('#notesHome').classList.contains('hidden')) renderHome();
  });

  return {
    show() {
      if (note) refresh(false);
      else showHome();
    },
    // Ouvre une note et lance la révision à la position donnée (clé epdKey), ou de toute la note si elle n'y est plus.
    reviewAt(id, key) {
      notes = loadNotes(storage);
      openNote(id);
      if (!note) return;
      const at = positions(note.root, note.side).get(key);
      trainStart(at ? [...positions(note.root, note.side, at).keys()] : null);
    },
  };
}
