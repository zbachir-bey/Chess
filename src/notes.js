import { Chess } from 'chess.js';
import { Board2D } from './boards/board2d.js';
import { parseFen } from './boards/reconcile.js';
import { epdKey } from './book-hash.js';
import { pieceUrl, onThemeChange } from './themes.js';
import { attachBoardInput } from './board-input.js';
import { askPromotion, closePromotion, isPromotion } from './promotion.js';
import { ANNOTS, KEY, deleteNote, loadNotes, newRoot, restoreNotes, saveNote, uid } from './notes-store.js';
import { MARK_COLORS, MARK_NAMES, boardMarks, clearMarks, hasMarks, letterOf, pgnMarks, toggleMark } from './marks.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const NAG = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };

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
const countMoves = (n) => n.children.reduce((s, c) => s + 1 + countMoves(c), 0);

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
  let train = null; // { color } pendant la révision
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
    if (e.key === KEY || e.key === null) syncFromStorage();
  });
  // Un onglet mis en veille (téléphone) peut manquer l'événement ci-dessus.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncFromStorage();
  });

  /* ---------- Liste des notes ---------- */
  function renderHome() {
    const g = $('#notesGrid');
    if (!notes.length) {
      g.innerHTML = '<div class="notes-empty">Aucune note pour l\'instant.<br>Crée ta première note, par exemple « Ouverture française ».</div>';
      return;
    }
    g.innerHTML = notes
      .slice()
      .sort((a, b) => b.updated - a.updated)
      .map((n) => `<button class="note-card" data-id="${esc(n.id)}">${miniBoard(previewFen(n), n.side === 'b')}<b>${esc(n.name)}</b><span>${countMoves(n.root)} coups enregistrés</span></button>`)
      .join('');
  }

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
    $('#noteDialog').showModal();
    $('#noteName').focus();
  };
  $('#noteCancel').onclick = () => $('#noteDialog').close();
  const create = () => {
    const name = $('#noteName').value.trim();
    if (!name) {
      $('#noteName').focus();
      return;
    }
    const n = { id: uid(), name, side: $('#noteSide').value, created: Date.now(), updated: Date.now(), root: newRoot() };
    const r = attempt(() => saveNote(storage, n));
    if (!r) return;
    notes = r.notes;
    $('#noteDialog').close();
    openNote(n.id);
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
    board.setArrows(...(train ? [[], []] : boardMarks(c)));
    renderPen();
    renderComment();
    renderMoves();
    renderTrain();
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
        const [arrows, circles] = boardMarks(cur());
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
      (hasMarks(cur()) ? '<button data-pen="clear">Effacer les flèches</button>' : '');
  }
  $('#nePen').onclick = (e) => {
    const b = e.target.closest('button[data-pen]');
    if (!b || !note || train) return;
    const k = b.dataset.pen;
    if (k === 'clear') {
      clearMarks(cur());
      save();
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
  });

  /* ---------- Commentaire du coup courant ---------- */
  function renderComment() {
    const c = cur();
    const idx = path.length - 1;
    const el = $('#neComment');
    if (train) {
      el.innerHTML = '<h3>Révision</h3><p class="muted">Les commentaires sont masqués pendant la révision.</p>';
      return;
    }
    const title = idx === 0 ? 'Position de départ' : `${idx % 2 === 1 ? (idx + 1) / 2 + '.' : idx / 2 + '...'} ${esc(c.san)}${c.nag ? esc(c.nag) : ''}`;
    let h = `<div class="ne-head"><b>${title}</b></div>`;
    h += `<textarea id="neText" placeholder="${idx === 0 ? 'Idée générale de cette note : plan, pièges, pourquoi cette ouverture...' : 'Écris ici pourquoi ce coup, l\'idée, le piège, le plan suivant...'}">${esc(c.comment)}</textarea>`;
    if (idx > 0) {
      h += '<div class="annots">' + ANNOTS.map((a) => `<button data-nag="${a}" class="${c.nag === a ? 'on' : ''}" title="Annotation">${a}</button>`).join('') + '</div>';
    }
    if (c.children.length) {
      h += '<p class="muted small" style="margin:12px 0 4px">Suites enregistrées ici</p><div class="annots">' + c.children.map((k, i) => `<button data-child="${esc(k.id)}">${esc(k.san)}${k.nag ? esc(k.nag) : ''}${i === 0 ? '' : ' (variante)'}</button>`).join('') + '</div>';
    } else if (idx > 0) {
      h += '<p class="muted small" style="margin:12px 0 0">Aucune suite enregistrée : joue un coup sur l\'échiquier pour continuer la ligne.</p>';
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
    const b = document.querySelector(`.nm[data-id="${CSS.escape(cur().id)}"]`);
    if (b) b.classList.toggle('has', !!cur().comment.trim());
  });
  $('#neComment').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || train) return;
    const c = cur();
    if (b.dataset.nag) {
      c.nag = c.nag === b.dataset.nag ? '' : b.dataset.nag;
      save();
      refresh(false);
    } else if (b.dataset.child) {
      go([...path, c.children.find((k) => k.id === b.dataset.child)], 'fwd');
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

  /* ---------- Arbre des coups ---------- */
  function mv(node, ply, forceNum) {
    const num = ply % 2 === 0 ? `<span class="nnum">${ply / 2 + 1}.</span>` : forceNum ? `<span class="nnum">${(ply - 1) / 2 + 1}...</span>` : '';
    return `${num}<button class="nm${node === cur() ? ' on' : ''}${node.comment && node.comment.trim() ? ' has' : ''}" data-id="${esc(node.id)}">${esc(node.san)}${node.nag ? esc(node.nag) : ''}</button> `;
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
      `<button class="nm${cur() === root ? ' on' : ''}${root.comment && root.comment.trim() ? ' has' : ''}" data-id="root">Départ</button> ` +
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
  function renderTrain() {
    const el = $('#neTrainBar');
    el.classList.toggle('hidden', !train);
    $('#neTrain').textContent = train ? 'Arrêter la révision' : 'Réviser cette note';
    if (!train) return;
    el.className = 'train' + (train.state ? ' ' + train.state : '');
    el.innerHTML = train.msg;
  }
  const turnOf = (n) => n.fen.split(' ')[1];
  function trainStart(from = [note.root]) {
    if (!note.root.children.length) return alert('Ajoute d\'abord quelques coups à cette note.');
    train = { msg: '', state: '' };
    path = from;
    sel = null;
    refresh(false);
    trainAdvance();
  }
  // L'adversaire joue un coup de la note ; sinon c'est à toi.
  function trainAdvance() {
    const c = cur();
    if (!c.children.length) {
      train.msg = '<b>Ligne terminée, bravo !</b> Clique sur « Arrêter la révision » ou sur « Réviser » pour recommencer.';
      train.state = 'good';
      train.done = true;
      return refresh(false);
    }
    if (turnOf(c) === note.side) {
      train.msg = 'À toi de jouer : retrouve le coup de ta note.';
      train.state = '';
      return refresh(false);
    }
    train.msg = 'Ton adversaire joue...';
    train.state = '';
    refresh(false);
    const k = c.children[Math.floor(Math.random() * c.children.length)];
    setTimeout(() => {
      if (!train) return;
      path.push(k);
      refresh(true, { from: k.uci.slice(0, 2), to: k.uci.slice(2, 4) });
      trainAdvance();
    }, 650);
  }
  function trainMove(c, m, uci) {
    if (train.done || turnOf(c) !== note.side) return;
    const k = c.children.find((x) => x.uci === uci);
    if (k) {
      path.push(k);
      refresh(true, { from: m.from, to: m.to });
      train.msg = 'Correct !';
      train.state = 'good';
      setTimeout(() => train && trainAdvance(), 450);
    } else {
      train.msg = `Ce coup n'est pas dans ta note. Attendu : <b>${c.children.map((x) => esc(x.san)).join(' ou ')}</b>. Réessaie.`;
      train.state = 'bad';
      refresh(false);
    }
  }
  $('#neTrain').onclick = () => {
    if (train) {
      train = null;
      refresh(false);
    } else trainStart();
  };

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

  function pgnComment(n) {
    const parts = [pgnMarks(n), (n.comment || '').trim().replace(/[{}]/g, '').replace(/\s+/g, ' ')].filter(Boolean);
    return parts.length ? `{${parts.join(' ')}}` : '';
  }
  function pgnSeq(parent, ply, forceNum) {
    if (!parent.children.length) return '';
    const [main, ...alts] = parent.children;
    const one = (n, force) => {
      const num = ply % 2 === 0 ? `${ply / 2 + 1}. ` : force ? `${(ply - 1) / 2 + 1}... ` : '';
      const cm = pgnComment(n);
      return `${num}${n.san}${n.nag ? ' $' + NAG[n.nag] : ''}${cm ? ' ' + cm : ''} `;
    };
    let s = one(main, forceNum);
    for (const a of alts) s += `(${one(a, true)}${pgnSeq(a, ply + 1, false)}) `;
    return s + pgnSeq(main, ply + 1, alts.length > 0);
  }
  $('#neExport').onclick = () => {
    const r = note.root;
    const cm = pgnComment(r) ? pgnComment(r) + ' ' : '';
    const pgn = `[Event "${note.name.replace(/"/g, "'")}"]\n[Result "*"]\n\n${cm}${pgnSeq(r, 0, false)}*\n`;
    download(fileName(note.name) + '.pgn', pgn, 'application/x-chess-pgn');
  };

  $('#notesBackup').onclick = () => {
    if (!notes.length) return alert('Aucune note à sauvegarder.');
    download('mes-notes-echecs.json', JSON.stringify({ version: 1, notes }, null, 1), 'application/json');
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
    // Ouvre une note et lance la révision à la position donnée (clé epdKey), ou au début si elle n'y est plus.
    reviewAt(id, key) {
      notes = loadNotes(storage);
      openNote(id);
      if (!note) return;
      const find = (trail) => {
        const n = trail[trail.length - 1];
        if (n.children.length && epdKey(n.fen) === key) return trail;
        for (const k of n.children) {
          const r = find([...trail, k]);
          if (r) return r;
        }
        return null;
      };
      trainStart(find([note.root]) || [note.root]);
    },
  };
}
