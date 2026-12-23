// Onglet Exercices : import des parties, séance du jour, erreurs récurrentes, ouvertures à revoir.
// Tout ce qui se calcule est ailleurs (scan, motifs, review, openings) ; ici, seulement l'écran.
import './training.css';
import { Chess } from 'chess.js';
import { attachBoardInput } from '../board-input.js';
import { Board2D } from '../boards/board2d.js';
import { fr } from '../fr.js';
import { miniBoard } from '../miniboard.js';
import { onThemeChange } from '../themes.js';
import { askPromotion, closePromotion, isPromotion } from '../promotion.js';
import { evaluateAt, parsePgn } from '../analysis.js';
import { winPct } from '../classify.js';
import { playLine, SIDE_FR, uciMove } from '../facts.js';
import { SITES } from '../import-api.js';
import { loadNotes, uid } from '../notes-store.js';
import { loadBank, pickBank } from './bank.js';
import { MOTIFS } from './motifs.js';
import { SCAN, gameId, scanGame, sideOf } from './scan.js';
import { buildSession, dayOf, daysBetween, latest, profile, schedule, targetLevel, SESSION_SIZE, WINDOW } from './review.js';
import { advice, departures, noteExercises } from './openings.js';
import { openStore, saveAnswer, saveScan, withProgress } from './store.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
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
const PLAYER = 'chess.trainingPlayer';
const MIN_PLIES = 10;
const NOTE_MAX_LOSS = 10; // un coup de note qui perd plus que cela n'est pas fait réviser
const TASK = { find: 'Trouve le meilleur coup', punish: "Punis l'erreur", note: 'Retrouve le coup de ta note', bank: 'Trouve le meilleur coup' };
const BANK_LABEL = { mate: 'Mat', fork: 'Fourchette', capture: 'Pièce en prise', tactic: 'Gain tactique' };
const frHtml = (s) => esc(fr(s)); // texte contenant des coups
const ICON = {
  quit: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};
const fold = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const moveNo = (ply) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '...' : '.'}`;
const frDate = (d) => (/^\d{4}-\d\d-\d\d$/.test(d) ? d.split('-').reverse().join('/') : '');

// onRun : prévient la page quand une séance commence ou se termine.
export function initTraining(host, { getEngine, reviewNote, onRun = () => {}, openImport, openExample }) {
  host.innerHTML = `
    <section class="tr-home"></section>
    <section class="tr-play hidden">
      <div class="tr-bar"></div>
      <div class="tr-board"><div class="tr-boardhost"></div></div>
      <div class="tr-side"></div>
    </section>`;
  const home = host.querySelector('.tr-home');
  const play = host.querySelector('.tr-play');
  const bar = host.querySelector('.tr-bar');
  const side = host.querySelector('.tr-side');
  const boardHost = host.querySelector('.tr-boardhost');

  let store = null;
  let bank = null; // problèmes Lichess, une fois chargés
  let data = null; // { games, exercises, answers, tips } du joueur suivi
  let scan = null; // { stop, text } pendant l'import
  let notice = '';
  let badNotes = []; // coups de note que Stockfish déconseille
  let board = null;
  let run = null; // séance en cours
  let editing = false; // formulaire de pseudo ouvert

  const player = () => {
    const [site, ...name] = (pref.get(PLAYER) || '').split(':');
    return SITES[site] && name.length ? { site, name: name.join(':'), key: `${site}:${name.join(':')}` } : null;
  };

  /* ---------- Données ---------- */
  async function load() {
    if (!store) store = await openStore();
    bank = await loadBank();
    const p = player();
    const [allGames, stored, answers] = await Promise.all([store.all('games'), store.all('exercises'), store.all('answers')]);
    const games = allGames.filter((g) => p && g.player === p.key);
    const mine = new Set(games.map((g) => g.id));
    let notes = [];
    try {
      notes = loadNotes(localStorage);
    } catch {}
    // Les exercices de note suivent la note telle qu'elle est aujourd'hui.
    const deps = departures(games, notes);
    const fromNotes = await withProgress(store, noteExercises(advice(deps)));
    const exercises = [...stored.filter((x) => x.type === 'bank' || (x.type !== 'note' && mine.has(x.gameId))), ...fromNotes];
    const ids = new Set(exercises.map((x) => x.id));
    const recent = new Set(latest(games).map((g) => g.id));
    data = {
      games,
      exercises,
      answers: answers.filter((a) => ids.has(a.exerciseId)).sort((a, b) => a.at - b.at),
      tips: advice(deps.filter((d) => recent.has(d.gameId))),
    };
  }

  /* ---------- Accueil ---------- */
  function importForm(label, primary) {
    const p = player();
    const site = (p && p.site) || pref.get('chess.apiSite') || 'chesscom';
    const off = scan ? ' disabled' : '';
    return `<form class="tr-form">
      <div class="seg" role="radiogroup" aria-label="Site de jeu">${Object.entries(SITES).map(([k, s]) => `<label><input type="radio" name="site" value="${k}"${k === site ? ' checked' : ''}${off} /><span>${esc(s.label)}</span></label>`).join('')}</div>
      <label class="field">Ton pseudo<input name="user" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc((p && p.name) || pref.get('chess.apiUser') || '')}"${off} /></label>
      ${scan ? '<button type="button" data-act="stop">Arrêter</button>' : `<button class="${primary ? 'primary big' : ''}">${label}</button>`}
    </form>`;
  }
  const status = () => `<p class="tr-status" role="status">${esc(scan ? scan.text : notice)}</p>`;
  const storageNote = () =>
    store.persistent ? '' : '<p class="muted small">Ce navigateur ne permet pas de garder tes données (navigation privée ?) : tout sera perdu en fermant la page.</p>';

  // Première visite : dire à quoi sert le site, et ne demander qu'un pseudo.
  function welcome() {
    return `<div class="tr-welcome"><h1>Rejoue tes erreurs, jusqu'à ne plus les faire</h1>
      <p class="intro">Donne ton pseudo. Le site analyse tes ${WINDOW} dernières parties et prépare ${SESSION_SIZE} exercices par jour à partir de tes positions.</p>
      ${importForm('Analyser mes parties', true)}${status()}
      <div class="links"><button class="link" data-act="paste">Coller une partie (PGN)</button><button class="link" data-act="example">Voir un exemple d'analyse</button></div>
      <p class="muted small">Sans compte : tout reste dans ce navigateur, sur cet appareil.</p>${storageNote()}</div>`;
  }

  function renderHome() {
    if (!data.games.length) {
      home.innerHTML = welcome();
      return;
    }
    const today = dayOf();
    const done = data.answers.filter((a) => a.day === today).length;
    const next = session();
    const prof = profile(data.games, today).slice(0, 6);
    const n = Math.min(data.games.length, WINDOW);
    const p = player();

    let h = '<section class="card tr-today">';
    if (next.length) h += miniBoard(next[0].fen, next[0].fen.split(' ')[1] === 'b');
    h += '<div class="tr-today-text">';
    if (next.length && done >= SESSION_SIZE) h += `<h1>Séance du jour faite</h1><p>${fold(done, 'exercice travaillé', 'exercices travaillés')} aujourd'hui. Tu peux continuer, ou revenir demain.</p>`;
    else if (next.length) h += `<h1>Séance du jour</h1><p>${fold(next.length, 'position', 'positions')} à résoudre${done ? `, ${done} déjà ${done > 1 ? 'faites' : 'faite'}` : ''}.</p>`;
    else h += `<h1>Rien à travailler pour l'instant</h1><p>${data.exercises.length ? 'Tes exercices reviendront dans les prochains jours.' : 'Aucune erreur exploitable dans ces parties.'} Joue de nouvelles parties, puis relance la recherche.</p>`;
    if (next.length) h += `<button class="big ${done >= SESSION_SIZE ? '' : 'primary'}" data-act="start">${done >= SESSION_SIZE ? 'Continuer' : done ? 'Reprendre' : 'Commencer'}</button>`;
    h += '</div></section><div class="tr-lists">';

    h += '<section class="card"><h2>Tes erreurs qui reviennent</h2>';
    h += prof.length
      ? '<ul class="tr-list">' +
        prof.map((m) => `<li><div><b>${esc(m.count > 1 ? MOTIFS[m.id].plural : MOTIFS[m.id].label)}</b><span class="muted">${m.count} fois, dans ${fold(m.games, 'partie', 'parties')}</span></div><span class="tr-tag${m.recurring ? ' hot' : ''}">${m.recurring ? 'Récurrente' : 'À surveiller'}</span></li>`).join('') +
        '</ul>'
      : '<p class="muted">Aucun motif reconnu pour l\'instant.</p>';
    h += '</section>';

    if (data.tips.length || badNotes.length) {
      h += '<section class="card"><h2>Ouvertures à revoir</h2><ul class="tr-list">';
      data.tips.slice(0, 5).forEach((t, i) => {
        const expected = t.moves.map((m) => m.san).join(' ou ');
        const text =
          t.by === 'me'
            ? `Tu joues ${moveNo(t.ply)}${t.playedSan} au lieu de ${expected}${t.count > 1 ? `, ${t.count} fois` : ''}.`
            : `Ton adversaire joue ${moveNo(t.ply)}${t.playedSan}, ${t.count} fois : ce coup n'est pas dans ta note.`;
        h += `<li><div><b>${esc(t.name)}</b><span class="muted">${frHtml(text)}</span></div><button data-tip="${i}">${t.by === 'me' ? 'Réviser' : 'Ouvrir la note'}</button></li>`;
      });
      for (const b of badNotes) h += `<li><div><b>${esc(b.name)}</b><span class="muted">${frHtml(`Vérifie ${b.san} : Stockfish lui préfère ${b.best}. Je ne le fais pas réviser.`)}</span></div></li>`;
      h += '</ul></section>';
    }
    h += '</div>';

    // Pied : parties suivies, et recherche des nouvelles.
    h += '<div class="tr-foot">';
    if (editing || (scan && !p)) h += importForm('Analyser mes parties', false);
    else {
      h += `<p class="muted">${n > 1 ? `${n} parties analysées` : '1 partie analysée'}, ${esc(SITES[p.site].label)}, « ${esc(p.name)} ».</p>`;
      h += scan ? '<button data-act="stop">Arrêter</button>' : '<button data-act="refresh">Chercher mes nouvelles parties</button><button data-act="edit">Changer de pseudo</button>';
    }
    h += `${status()}<p class="muted small">Tout est gardé dans ce navigateur, sur cet appareil. Effacer ses données supprime tes exercices.</p>${storageNote()}</div>`;
    home.innerHTML = h;
  }

  function session() {
    const today = dayOf();
    const done = data.answers.filter((a) => a.day === today).length;
    const bad = new Set(badNotes.map((b) => b.id));
    // Classements différents : la réussite aux problèmes Lichess se mesure à part.
    const own = data.answers.filter((a) => a.type !== 'bank');
    const elo = (latest(data.games)[0] || {}).elo || 1000;
    const pick = (n) =>
      pickBank(bank, {
        types: profile(data.games, today).map((m) => m.id.split('-')[0]),
        level: targetLevel(data.answers.filter((a) => a.type === 'bank'), elo < 800 ? 1 : elo < 1300 ? 2 : 3),
        n,
        seen: new Set(data.exercises.map((x) => x.id)),
      });
    return buildSession({
      exercises: data.exercises.filter((x) => !bad.has(x.id)),
      games: data.games,
      today,
      level: targetLevel(own),
      size: done < SESSION_SIZE ? SESSION_SIZE - done : SESSION_SIZE,
      pick,
    });
  }

  function showHome() {
    closePromotion();
    run = null;
    play.classList.add('hidden');
    home.classList.remove('hidden');
    renderHome();
    onRun();
  }

  home.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    importGames(f.get('site'), String(f.get('user')).trim());
  });
  home.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act === 'stop' && scan) scan.stop();
    else if (b.dataset.act === 'start') start();
    else if (b.dataset.act === 'paste') openImport();
    else if (b.dataset.act === 'example') openExample();
    else if (b.dataset.act === 'refresh') importGames(player().site, player().name);
    else if (b.dataset.act === 'edit') {
      editing = true;
      renderHome();
      home.querySelector('[name="user"]').focus();
    }
    else if (b.dataset.tip) {
      const t = data.tips[Number(b.dataset.tip)];
      reviewNote(t.noteId, t.key);
    }
  });

  /* ---------- Import et analyse ---------- */
  async function importGames(site, name) {
    if (scan) return;
    if (!name) {
      notice = 'Entre ton pseudo.';
      return renderHome();
    }
    editing = false;
    const ctl = new AbortController();
    const me = (scan = { text: 'Recherche des parties...', stop: () => ctl.abort() });
    const key = `${site}:${name.toLowerCase()}`;
    const say = (text) => {
      me.text = text;
      const el = home.querySelector('.tr-status');
      if (el) el.textContent = text;
    };
    renderHome();
    let added = 0;
    let found = 0;
    let unreadable = 0;
    try {
      const pgns = await SITES[site].fetch(name, { max: WINDOW, signal: ctl.signal });
      pref.set(PLAYER, key);
      badNotes = [];
      const known = new Map((await store.all('games')).map((g) => [g.id, g.scan]));
      const todo = [];
      for (const pgn of pgns) {
        try {
          const g = parsePgn(pgn);
          const color = sideOf(g.headers, name);
          if (!color || g.headers.FEN || g.moves.length < MIN_PLIES) continue;
          if (known.get(`${gameId(g)}:${color}`) !== SCAN.version) todo.push(pgn);
        } catch {
          unreadable++;
        }
      }
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      await load();
      if (!run) renderHome();
      if (todo.length) {
        say('Démarrage de Stockfish...');
        const engine = await getEngine();
        for (const [i, pgn] of todo.entries()) {
          if (ctl.signal.aborted) break;
          say(`Analyse de la partie ${i + 1} sur ${todo.length}. Tu peux déjà commencer dès qu'un exercice est prêt.`);
          const r = await scanGame(pgn, name, engine, { stopped: () => ctl.signal.aborted });
          if (!r) continue;
          await saveScan(store, { ...r, game: { ...r.game, player: key } });
          added++;
          found += r.exercises.length;
          if (!run) {
            await load();
            if (!run) renderHome();
          }
        }
      }
      if (ctl.signal.aborted) notice = `Arrêté : ${fold(added, 'partie analysée', 'parties analysées')}. Relance quand tu veux, elles sont gardées.`;
      else if (!pgns.length) notice = 'Aucune partie trouvée pour ce pseudo.';
      else if (!todo.length) notice = 'Aucune nouvelle partie à analyser.';
      else notice = `${fold(added, 'partie analysée', 'parties analysées')}, ${fold(found, 'nouvel exercice', 'nouveaux exercices')}.`;
      if (unreadable) notice += ` ${fold(unreadable, 'partie illisible ignorée', 'parties illisibles ignorées')}.`;
    } catch (e) {
      if (ctl.signal.aborted) notice = 'Arrêté.';
      else if (e instanceof TypeError) notice = 'Impossible de joindre le site (connexion coupée ou accès bloqué par le navigateur).';
      else if (e && e.name === 'QuotaExceededError') notice = 'Le stockage du navigateur est plein : les dernières parties ne sont pas gardées.';
      else notice = (e && e.message) || String(e);
    }
    scan = null;
    if (!run) {
      await load();
      if (!run) renderHome();
    }
  }

  /* ---------- Évaluation à la volée ---------- */
  const eloFor = (x) => (data.games.find((g) => g.id === x.gameId) || {}).elo || undefined;
  // Points de chances de gain perdus par un coup, et meilleur coup de la position.
  async function costOf(x, uci) {
    const engine = await getEngine();
    const c = new Chess(x.fen);
    const white = c.turn() === 'w';
    const at = (fen) => evaluateAt(engine, { fens: [fen], moves: [], headers: {} }, 0, { depth: 14, priority: -100000 });
    c.move(uciMove(uci));
    const [e0, e1] = await Promise.all([at(x.fen), at(c.fen())]);
    const win = (cp) => (white ? winPct(cp, eloFor(x)) : 100 - winPct(cp, eloFor(x)));
    return { loss: e0.best === uci ? 0 : Math.max(0, win(e0.cp) - win(e1.cp)), best: e0.best };
  }

  /* ---------- Séance ---------- */
  async function start() {
    let list = session();
    // Un coup de note mauvais selon Stockfish est signalé au lieu d'être fait réviser.
    for (const x of list.filter((y) => y.type === 'note')) {
      try {
        const c = await costOf(x, x.answers[0]);
        if (c.loss > NOTE_MAX_LOSS) badNotes.push({ id: x.id, name: x.noteName, san: playLine(x.fen, [x.answers[0]]).text, best: playLine(x.fen, [c.best]).sans[0] });
      } catch {} // moteur indisponible : on fait confiance à la note
    }
    list = session();
    if (!list.length) return renderHome();
    begin({ list });
  }

  function begin(opts) {
    run = { i: 0, ok: 0, answered: 0, log: [], ...opts };
    home.classList.add('hidden');
    play.classList.remove('hidden');
    if (!board) {
      board = new Board2D(boardHost);
      attachBoardInput(board, boardHost, {
        canDrag: isMovable,
        onDragStart: select,
        onDrop: (from, to) => (run.sel && run.sel.sq === from && run.sel.targets.some((t) => t.sq === to) ? tryMove(from, to) : undefined),
        onClick: onSquare,
      });
    }
    open();
    onRun();
  }

  function open() {
    closePromotion();
    const x = run.list[run.i];
    play.classList.remove('summary');
    // state : 'ask' (à toi), 'busy' (vérification), 'done' (réponse donnée)
    // fen, answers et step avancent quand un problème demande plusieurs coups.
    Object.assign(run, { x, fen: x.fen, answers: x.answers, step: 0, state: 'ask', failed: false, sel: null, msg: '', tone: '' });
    const g = data.games.find((y) => y.id === x.gameId);
    const last = x.last || (x.type === 'punish' ? x.played : g && g.ucis[x.ply - 1]);
    board.setFlipped(x.fen.split(' ')[1] === 'b');
    board.setPosition(x.fen, null, false);
    board.setArrows([], []);
    board.setHints(null, []);
    board.setHighlight(last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : null);
    renderSide();
    scrollTo(0, 0);
  }

  function isMovable(sq) {
    if (!run || run.state !== 'ask') return false;
    const c = new Chess(run.fen);
    const p = c.get(sq);
    return !!p && p.color === c.turn();
  }

  function select(sq) {
    const targets = sq ? new Chess(run.fen).moves({ square: sq, verbose: true }).map((m) => ({ sq: m.to, capture: !!m.captured })) : [];
    run.sel = sq ? { sq, targets } : null;
    board.setHints(sq, targets);
  }

  function onSquare(sq) {
    if (!run || run.state !== 'ask') return;
    if (run.sel && run.sel.targets.some((t) => t.sq === sq)) return tryMove(run.sel.sq, sq);
    select(isMovable(sq) && !(run.sel && run.sel.sq === sq) ? sq : null);
  }

  // La promesse se termine quand le coup est posé sur l'échiquier, pas quand il est jugé.
  async function tryMove(from, to) {
    const { x, fen } = run;
    const me = run;
    select(null);
    let promotion;
    if (isPromotion(fen, from, to)) {
      promotion = await askPromotion(board, boardHost, to, fen.split(' ')[1]);
      if (!promotion || run !== me || run.x !== x || run.state !== 'ask') return;
    }
    answer(new Chess(fen).move({ from, to, promotion }));
  }

  async function answer(m) {
    const { x } = run;
    const me = run;
    const uci = m.from + m.to + (m.promotion || '');
    run.state = 'busy';
    board.setPosition(m.after, { from: m.from, to: m.to }, true);
    board.setHighlight({ from: m.from, to: m.to });
    let good = run.answers.includes(uci) || m.san.endsWith('#');
    let loss = null;
    // Coup imprévu : Stockfish tranche. Une note et un problème Lichess n'ont qu'une solution.
    if (!good && x.type !== 'note' && x.type !== 'bank' && uci !== x.played) {
      say('Vérification du coup...', '');
      try {
        loss = (await costOf(x, uci)).loss;
        good = loss <= SCAN.tolerance;
      } catch {} // moteur indisponible : les réponses calculées à l'import font foi
      if (run !== me || run.x !== x) return; // séance quittée entre-temps
    }
    if (good && x.line && x.line.length > run.step + 2 && !m.san.endsWith('#')) return follow(m);
    if (good) {
      await record(!run.failed);
      return finish(m, true);
    }
    if (loss != null && loss <= SCAN.confirmed) {
      say(`${m.san} est jouable, mais il y a mieux. Cherche encore.`, '');
    } else {
      await record(false);
      const why =
        x.type === 'note' ? `${m.san} n'est pas dans ta note.`
        : x.type === 'find' && uci === x.played ? `${m.san} est le coup joué dans la partie : il perd ${x.loss} points de chances de gain.`
        : `${m.san} ne va pas${loss != null ? ` : ${Math.round(loss)} points de chances de gain perdus` : ''}.`;
      say(`${why} Réessaie, ou regarde la solution.`, 'bad');
    }
    setTimeout(() => {
      if (run !== me || run.x !== x) return;
      board.setPosition(run.fen, { from: m.to, to: m.from }, true);
      board.setHighlight(null);
      run.state = 'ask';
    }, 700);
  }

  // Problème en plusieurs coups : l'adversaire répond, puis c'est de nouveau à toi.
  function follow(m) {
    const me = run;
    const { x } = run;
    say(`${m.san}, oui. La suite ?`, 'good');
    setTimeout(() => {
      if (run !== me || run.x !== x) return;
      const r = new Chess(m.after).move(uciMove(x.line[run.step + 1]));
      run.step += 2;
      Object.assign(run, { fen: r.after, answers: [x.line[run.step]], state: 'ask' });
      board.setPosition(r.after, { from: r.from, to: r.to }, true);
      board.setHighlight({ from: r.from, to: r.to });
    }, 700);
  }

  // Une seule réponse compte par exercice : la première.
  async function record(ok) {
    if (run.failed || run.recorded === run.x) return;
    const { x } = run;
    run.recorded = x;
    run.failed = !ok;
    run.answered++;
    if (ok) run.ok++;
    if (run.adhoc) return; // exercice lancé depuis l'analyse : hors calendrier
    const day = dayOf();
    const progress = schedule(x.progress, ok, day);
    const entry = { id: uid(), exerciseId: x.id, day, at: Date.now(), ok, level: x.level, type: x.type };
    try {
      await saveAnswer(store, x, progress, entry);
    } catch {
      run.unsaved = true;
    }
    run.log.push({ x, ok, progress });
    data.answers.push(entry);
    data.exercises = [...data.exercises.filter((y) => y.id !== x.id), { ...x, progress }];
  }

  function finish(m, solved) {
    const { x } = run;
    run.state = 'done';
    run.msg = solved ? (run.failed ? `Oui, ${m.san}` : `Juste, ${m.san}`) : `Il fallait jouer ${m.san}`;
    run.tone = solved && !run.failed ? 'good' : 'bad';
    renderSide();
    const next = side.querySelector('[data-act="next"]');
    if (next) next.focus({ preventScroll: true });
  }

  async function solution() {
    if (run.state !== 'ask') return;
    closePromotion();
    run.state = 'busy';
    const me = run;
    await record(false);
    if (run !== me) return;
    const m = new Chess(run.fen).move(uciMove(run.answers[0]));
    select(null);
    board.setPosition(m.after, { from: m.from, to: m.to }, true);
    board.setHighlight({ from: m.from, to: m.to });
    finish(m, false);
  }

  function say(msg, tone) {
    run.msg = msg;
    run.tone = tone;
    renderSide();
  }

  const labelOf = (x) => {
    if (x.type === 'note') return x.noteName;
    const id = x.type === 'bank' ? x.motif : ((x.motifs.find((m) => MOTIFS[m.id]) || {}).id || '').split('-')[0];
    return BANK_LABEL[id] || 'Coup à trouver';
  };

  function renderBar() {
    const n = run.list.length;
    const cls = (i) => {
      const e = run.log.find((l) => l.x.id === run.list[i].id);
      return e ? (e.ok ? 'ok' : 'ko') : i === run.i && run.state !== 'summary' ? 'now' : '';
    };
    bar.innerHTML = `<button class="icon-btn" data-act="quit" aria-label="Quitter">${ICON.quit}</button>${
      run.adhoc
        ? '<b>Exercice tiré de ta partie</b>'
        : `<span class="tr-steps" aria-hidden="true">${run.list.map((_, i) => `<i class="${cls(i)}"></i>`).join('')}</span><b>${run.state === 'summary' ? 'Bilan' : `${run.i + 1} sur ${n}`}</b>`
    }`;
  }

  function renderSide() {
    const { x } = run;
    const g = data.games.find((y) => y.id === x.gameId);
    const turn = SIDE_FR[x.fen.split(' ')[1]];
    const done = run.state === 'done';
    renderBar();
    side.className = `tr-side ${done ? `done ${run.tone}` : ''}`;
    let h = '';
    if (!done) {
      const hint =
        x.type === 'punish' ? `Dans ta partie, tu as joué ${frHtml(moveNo(x.ply) + x.playedSan)}. Prends la place de ton adversaire. `
        : x.type === 'note' ? `Note « ${esc(x.noteName)} ». `
        : x.type === 'bank' ? 'Position inconnue, choisie pour toi. ' : '';
      h += `<h1>${TASK[x.type]}</h1><p class="tr-hint">${hint}Les ${turn} jouent.</p>`;
      h += `<p class="tr-msg ${run.tone}" role="status">${frHtml(run.msg)}</p>`;
    } else {
      // Le motif et la suite donneraient la réponse : jamais avant la fin.
      const motifs = x.motifs.filter((m) => MOTIFS[m.id]);
      const shown = motifs.filter((m) => m.id.endsWith(x.type === 'punish' ? '-allowed' : '-missed'));
      const pick = (shown.length ? shown : motifs)[0];
      const played = `${moveNo(x.ply)}${x.playedSan}`;
      h += `<div class="tr-result"><h1 role="status">${frHtml(run.msg)}</h1>${x.type === 'bank' ? `<b>${BANK_LABEL[x.motif]}</b>` : pick ? `<b>${esc(MOTIFS[pick.id].label)}</b>` : ''}</div>`;
      if (x.type === 'bank') h += `<p>Problème <a href="https://lichess.org/training/${esc(x.id.slice(8))}" target="_blank" rel="noopener">${esc(x.id.slice(8))}</a> de Lichess, classé ${Number(x.rating)}.</p>`;
      else if (pick) h += `<p>${shown.length || x.type === 'punish' || pick.id === 'mate-allowed' ? '' : `Après ${frHtml(played)} : `}${frHtml(pick.text)}</p>`;
      else if (x.type !== 'note') h += `<p>${frHtml(played)} fait perdre ${x.loss} points de chances de gain.</p>`;
      if (x.pv.length > 1) h += `<p>La suite : ${frHtml(playLine(x.fen, x.pv, 6).text)}</p>`;
      if (x.type !== 'punish' && x.type !== 'bank') h += `<p>Dans ta partie, tu avais joué ${frHtml(played)}${g ? `, contre ${esc(g.color === 'w' ? g.black : g.white)}${frDate(g.date) ? ` le ${frDate(g.date)}` : ''}` : ''}.</p>`;
      if (run.failed && !run.adhoc) h += '<p>Cet exercice reviendra demain.</p>';
    }
    if (run.unsaved) h += '<p class="tr-msg bad">Le navigateur refuse d\'enregistrer ta progression.</p>';
    const last = run.i + 1 >= run.list.length;
    h += '<div class="actions">';
    if (done) h += run.adhoc ? '<button class="primary" data-act="quit">Revenir à l\'analyse</button>' : `<button class="primary" data-act="next">${last ? 'Voir le bilan' : 'Suivant'}</button>`;
    else h += `<button data-act="solution">Voir la solution</button>${run.adhoc ? '' : '<button data-act="skip">Passer</button>'}`;
    side.innerHTML = h + '</div>';
  }

  function summary() {
    board.setArrows([], []);
    run.state = 'summary';
    renderBar();
    side.className = 'tr-side';
    const when = (p) => {
      if (!p.due) return 'Acquis';
      const d = daysBetween(dayOf(), p.due);
      return d <= 1 ? 'Demain' : `Dans ${d} jours`;
    };
    side.innerHTML =
      `<h1>${run.answered ? `${fold(run.ok, 'réussi', 'réussis')} sur ${run.answered}` : 'Séance terminée'}</h1>` +
      (run.log.length
        ? `<p class="tr-hint">Chaque exercice revient au moment indiqué.</p><ul class="tr-list">${run.log.map((l) => `<li><div><b>${esc(labelOf(l.x))}</b><span class="muted">${l.ok ? 'Réussi' : 'Raté'}</span></div><span class="tr-tag${l.ok ? '' : ' hot'}">${when(l.progress)}</span></li>`).join('')}</ul>`
        : '<p class="tr-hint">Tu as passé tous les exercices : ils te seront proposés de nouveau.</p>') +
      '<div class="actions"><button class="primary" data-act="quit">Terminer</button></div>';
    play.classList.add('summary');
  }

  play.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || !run) return;
    if (b.dataset.act === 'solution') solution();
    else if (b.dataset.act === 'next' || (b.dataset.act === 'skip' && run.state === 'ask')) {
      closePromotion();
      if (++run.i < run.list.length) open();
      else summary();
    } else if (b.dataset.act === 'quit') {
      const { back } = run;
      await load();
      showHome();
      if (back) back();
    }
  });

  onThemeChange(() => {
    if (data && !run) renderHome();
  });

  return {
    running: () => !!run,
    async games() {
      if (!data) await load();
      return latest(data.games);
    },
    // Un seul exercice, lancé depuis l'analyse ; `back` ramène à la partie.
    async trainOn(x, back) {
      if (!data) await load();
      closePromotion();
      begin({ list: [x], adhoc: true, back });
    },
    async show() {
      if (run) return;
      await load();
      if (!run) showHome();
    },
  };
}
