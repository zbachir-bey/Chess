import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { engine } from './helpers.mjs';
import { epdKey } from '../src/book-hash.js';
import { parsePgn } from '../src/analysis.js';
import { readLine, motifsOf } from '../src/training/motifs.js';
import { gameId, scanGame } from '../src/training/scan.js';
import { addDays, buildSession, profile, schedule, targetLevel } from '../src/training/review.js';
import { advice, departures, noteExercises } from '../src/training/openings.js';
import BANK from '../src/training/bank-data.js';
import { pickBank, toExercise } from '../src/training/bank.js';
import { memoryStore, saveAnswer, saveScan } from '../src/training/store.js';

const partie = (n, white, black) =>
  readFileSync(new URL(`./parties/partie${n}.pgn`, import.meta.url), 'utf8').replace('"Blancs"', `"${white}"`).replace('"Noirs"', `"${black}"`);

/* ---------- Motifs ---------- */
test('une fourchette est reconnue quand elle gagne vraiment une pièce', () => {
  const r = readLine('6k1/pp3ppp/8/8/1n6/2N5/PP3PPP/R3K3 b - - 0 1', ['b4c2', 'e1d2', 'c2a1']);
  // La ligne s'arrête sur la prise : rien ne prouve que le cavalier n'est pas repris.
  assert.equal(r, null);
  const s = readLine('6k1/pp3ppp/8/8/1n6/2N5/PP3PPP/R3K3 b - - 0 1', ['b4c2', 'e1d2', 'c2a1', 'c3d5', 'g8f8', 'd2d3']);
  assert.equal(s.type, 'fork');
});

test('pièce sans défense : oui ; simple échange : non', () => {
  assert.equal(readLine('4k3/8/8/3n4/8/8/3R4/4K3 w - - 0 1', ['d2d5', 'e8e7']).type, 'capture');
  // Le fou prend un cavalier défendu et se fait reprendre.
  assert.equal(readLine('4k3/8/4p3/3n4/8/5B2/8/4K3 w - - 0 1', ['f3d5', 'e6d5']), null);
});

test('une reprise attendue ne compte pas comme une pièce laissée en prise', () => {
  const m = new Chess('4k3/8/4p3/3n4/8/5B2/8/4K3 w - - 0 1').move('Bxd5');
  assert.deepEqual(motifsOf(m, { cp: 0, pv: ['f3d5', 'e6d5'] }, { cp: 0, pv: ['e6d5', 'e1e2'] }), []);
});

test('mat raté et mat permis', () => {
  const m = new Chess().move('e4');
  assert.deepEqual(motifsOf(m, { cp: 9980, pv: [] }, { cp: 100, pv: [] }).map((x) => x.id), ['mate-missed']);
  assert.deepEqual(motifsOf(m, { cp: 0, pv: [] }, { cp: -9980, pv: [] }).map((x) => x.id), ['mate-allowed']);
});

/* ---------- Parties réelles ---------- */
test('partie 2, côté noir : la fourchette ratée devient un exercice', async () => {
  const r = await scanGame(partie(2, 'A', 'Moi'), 'moi', engine);
  const x = r.exercises.find((e) => e.playedSan === 'Kh8');
  assert.equal(x.type, 'find');
  assert.deepEqual(x.answers, ['e5f3']);
  assert.ok(x.motifs.some((m) => m.id === 'fork-missed'));
  for (const e of r.exercises) {
    const c = new Chess(e.fen);
    for (const u of e.answers) assert.ok(c.moves({ verbose: true }).some((m) => m.from + m.to === u.slice(0, 4)), `${u} jouable`);
    assert.ok(e.level >= 1 && e.level <= 5);
    assert.ok(!e.answers.includes(e.played) || e.type === 'punish');
  }
  assert.equal(await scanGame(partie(2, 'A', 'B'), 'moi', engine), null, 'une partie jouée par un autre est ignorée');
});

test('partie 1, 4.Nd5 : plusieurs bons coups, donc on demande de punir', async () => {
  const r = await scanGame(partie(1, 'Moi', 'B'), 'Moi', engine);
  const x = r.exercises.find((e) => e.playedSan === 'Nd5');
  assert.equal(x.type, 'punish');
  assert.equal(x.fen.split(' ')[1], 'b');
});

test('identifiant de partie : stable, et tiré du lien quand il existe', () => {
  const g = (h) => gameId(parsePgn(`${h}\n1. e4 e5 *`));
  assert.equal(g('[Site "Chess.com"]\n[Link "https://www.chess.com/game/live/189518889668"]\n'), 'chess.com:189518889668');
  assert.equal(g('[Site "https://lichess.org/AbCd1234"]\n'), 'lichess.org:AbCd1234');
  assert.equal(g('[White "A"]\n'), g('[White "A"]\n'));
  assert.notEqual(g('[White "A"]\n'), g('[White "B"]\n'));
});

/* ---------- Calendrier ---------- */
test('réussites espacées de 1, 3, 7, 21 et 60 jours ; un échec revient le lendemain', () => {
  let p;
  let day = '2026-12-30';
  const gaps = [];
  for (let i = 0; i < 5; i++) {
    p = schedule(p, true, day);
    gaps.push((Date.parse(p.due) - Date.parse(day)) / 86400000);
    day = p.due;
  }
  assert.deepEqual(gaps, [1, 3, 7, 21, 60]);
  assert.equal(schedule(p, true, day).done, true);
  const f = schedule(p, false, day);
  assert.equal(f.due, addDays(day, 1));
  assert.equal(f.step, 0);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('niveau visé : monte au-dessus de 90 % de réussite, descend sous 60 %', () => {
  const l = (ok, n) => Array.from({ length: n }, () => ({ ok, level: 3 }));
  assert.equal(targetLevel([]), 2);
  assert.equal(targetLevel(l(true, 10)), 4);
  assert.equal(targetLevel([...l(true, 8), ...l(false, 2)]), 3);
  assert.equal(targetLevel(l(false, 10)), 2);
});

const game = (n, motifs = [], extra = {}) => ({ id: `g${n}`, date: '2026-12-20', time: `10:00:${String(n).padStart(2, '0')}`, mistakes: motifs.map((m) => ({ loss: 20, motifs: [m] })), ...extra });
const ex = (n, extra = {}) => ({ id: `x${n}`, type: 'find', gameId: `g${n}`, level: 2, motifs: [], ...extra });

test('un motif est récurrent à partir de 3 fois dans 3 parties', () => {
  const p = profile([game(1, ['fork-missed', 'capture-allowed']), game(2, ['fork-missed']), game(3, ['fork-missed', 'capture-allowed', 'capture-allowed'])], '2026-12-23');
  const get = (id) => p.find((x) => x.id === id);
  assert.equal(p[0].id, 'fork-missed');
  assert.equal(get('fork-missed').recurring, true);
  assert.equal(get('capture-allowed').recurring, false, '3 fois, mais dans 2 parties');
});

test('séance : 5 exercices, retard étalé, une seule erreur par partie si possible', () => {
  const today = '2026-12-23';
  const due = Array.from({ length: 20 }, (_, i) => ex(i, { id: `d${i}`, gameId: `old${i}`, progress: { step: 1, due: '2026-12-01', done: false } }));
  const fresh = [ex(1), ex(1, { id: 'x1b' }), ex(2)];
  const s = buildSession({ exercises: [...due, ...fresh], games: [game(1), game(2)], today });
  assert.equal(s.length, 5);
  assert.ok(s.filter((x) => x.progress).length >= 2);
  assert.deepEqual(s.filter((x) => !x.progress).map((x) => x.gameId).sort(), ['g1', 'g2']);
  assert.equal(buildSession({ exercises: due, games: [], today }).length, 5);
  assert.equal(buildSession({ exercises: [ex(1, { progress: { step: 1, due: '2026-12-24' } })], games: [], today }).length, 0);
});

/* ---------- Notes d'ouverture ---------- */
function note(side, ...lines) {
  const root = { id: 'root', fen: new Chess().fen(), children: [] };
  for (const l of lines) {
    let n = root;
    const c = new Chess();
    for (const san of l.split(' ')) {
      const m = c.move(san);
      const uci = m.from + m.to;
      let k = n.children.find((x) => x.uci === uci);
      if (!k) n.children.push((k = { id: uci, uci, san: m.san, fen: c.fen(), children: [] }));
      n = k;
    }
  }
  return { id: 'n1', name: 'Italienne', side, root };
}
const played = (id, color, line, losses = []) => {
  const c = new Chess();
  return { id, color, ucis: line.split(' ').map((s) => { const m = c.move(s); return m.from + m.to; }), losses };
};

test('sortie de note : repérée, même après une transposition', () => {
  const n = [note('w', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3')];
  const [d] = departures([played('a', 'w', 'Nf3 Nc6 e4 e5 Bc4 Bc5 d3', [0, null, 0, null, 0, null, 8])], n);
  assert.equal(d.by, 'me');
  assert.equal(d.playedSan, 'd3');
  assert.deepEqual(d.moves.map((m) => m.san), ['c3']);
  assert.equal(d.loss, 8);
  const x = noteExercises(advice([d]));
  assert.equal(x.length, 1);
  assert.deepEqual(x[0].answers, ['c2c3']);
  assert.equal(epdKey(x[0].fen), d.key);
});

test('une autre ouverture que celle de la note n\'est pas une erreur', () => {
  const n = [note('w', 'e4 e5 Nf3')];
  assert.deepEqual(departures([played('a', 'w', 'd4 d5 c4')], n), []);
  assert.deepEqual(departures([played('a', 'b', 'e4 e5 d4')], n), [], 'note de l\'autre camp');
});

test('coup adverse imprévu : signalé à partir de deux fois', () => {
  const n = [note('w', 'e4 e5 Nf3')];
  const one = departures([played('a', 'w', 'e4 c5 Nf3')], n);
  assert.deepEqual(advice(one), []);
  const two = advice(departures([played('a', 'w', 'e4 c5 Nf3'), played('b', 'w', 'e4 c5 d4')], n));
  assert.equal(two[0].by, 'opponent');
  assert.equal(two[0].count, 2);
  assert.deepEqual(noteExercises(two), []);
});

/* ---------- Stockage ---------- */
test('réanalyser une partie garde la progression', async () => {
  const store = memoryStore();
  const g = game(1);
  await saveScan(store, { game: g, exercises: [ex(1)] });
  await saveAnswer(store, await store.get('exercises', 'x1'), schedule(undefined, true, '2026-12-23'), { id: 'a1', exerciseId: 'x1', ok: true });
  await saveScan(store, { game: g, exercises: [ex(1, { level: 4 })] });
  const x = await store.get('exercises', 'x1');
  assert.equal(x.progress.step, 1);
  assert.equal(x.level, 4);
  assert.ok(x.updated > 0);
  assert.equal((await store.all('games')).length, 1);
});

/* ---------- Problèmes Lichess ---------- */
test('chaque problème de la base est jouable de bout en bout', () => {
  let n = 0;
  for (const [type, levels] of Object.entries(BANK)) {
    levels.forEach((rows, i) => {
      for (const row of rows.split('\n')) {
        const x = toExercise(row, type, i + 1);
        const c = new Chess(x.fen);
        for (const u of x.line) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
        assert.equal(x.line.length % 2, 1, 'le dernier coup est celui du joueur');
        if (type === 'mate') assert.ok(c.isCheckmate());
        n++;
      }
    });
  }
  assert.equal(n, 2400);
});

test('problèmes choisis : motifs demandés, niveau visé, jamais déjà vus', () => {
  const o = { types: ['fork', 'mate', 'capture'], level: 1, n: 4 };
  const a = pickBank(BANK, { ...o, seen: new Set() });
  assert.deepEqual(a.map((x) => x.motif), ['fork', 'mate', 'fork', 'mate']);
  assert.ok(a.every((x) => x.level === 1));
  const b = pickBank(BANK, { ...o, seen: new Set(a.map((x) => x.id)) });
  assert.ok(b.every((x) => !a.some((y) => y.id === x.id)));
  assert.deepEqual(pickBank(null, { ...o, seen: new Set() }), []);
});

test('séance : 2 problèmes inconnus sur 5, davantage s\'il n\'y a plus rien d\'autre', () => {
  const pick = (n) => pickBank(BANK, { types: ['fork'], level: 2, n, seen: new Set() });
  const own = [1, 2, 3, 4, 5].map((i) => ex(i));
  const count = (exercises) => {
    const s = buildSession({ exercises, games: [], today: '2026-12-23', pick });
    assert.equal(new Set(s.map((x) => x.id)).size, 5);
    return s.filter((x) => x.type === 'bank').length;
  };
  assert.equal(count(own), 2);
  assert.equal(count(own.slice(0, 1)), 4);
  assert.equal(count([]), 5);
});
