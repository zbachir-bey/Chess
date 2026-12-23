import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadBook } from '../src/book.js';
import { bookMoves, challengeOf, fetchStats, finishLogin, getToken, loginUrl, logout, needsLogin, openingName } from '../src/explorer.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), dump: () => [...m.values()].join('\n') };
};
const reply = (status, body = {}) => async () => ({ ok: status < 300, status, json: async () => body });

beforeEach(() => {
  globalThis.localStorage = memory();
  globalThis.sessionStorage = memory();
  globalThis.location = { protocol: 'https:', origin: 'https://site.test', host: 'site.test', pathname: '/Chess/', search: '', hash: '' };
  globalThis.history = { replaceState: (a, b, url) => Object.assign(globalThis.location, { search: '', url }) };
});
const connect = () => localStorage.setItem('chess.lichessToken', JSON.stringify({ token: 'jeton', expires: Date.now() + 1e6 }));

test('théorie embarquée : suites connues et nom de la dernière ouverture nommée', async () => {
  await loadBook();
  const first = bookMoves(START);
  assert.ok(first.some((m) => m.san === 'e4') && first.some((m) => m.san === 'd4'));
  assert.ok(first[0].next >= first.at(-1).next);
  const french = 'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  assert.match(openingName([START, french, '8/8/8/8/8/8/8/K1k5 w - - 0 1']).name, /French/);
  assert.deepEqual(bookMoves('8/8/8/4k3/8/4K3/4P3/8 w - - 0 1'), []);
});

test('PKCE : exemple de la RFC 7636', async () => {
  assert.equal(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('connexion : aucun droit demandé, vérifieur gardé hors de l\'adresse', async () => {
  const url = new URL(await loginUrl());
  assert.equal(url.origin + url.pathname, 'https://lichess.org/oauth');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://site.test/Chess/');
  assert.ok(!url.searchParams.has('scope'));
  const { verifier } = JSON.parse(sessionStorage.getItem('chess.lichessFlow'));
  assert.ok(!url.href.includes(verifier));
  location.search = `?code=abc&state=${url.searchParams.get('state')}`;
  let sent;
  const back = await finishLogin(async (u, o) => {
    sent = o.body;
    return reply(200, { access_token: 'jeton', expires_in: 100 })();
  });
  assert.deepEqual(back, { error: null });
  assert.equal(sent.get('code_verifier'), verifier);
  assert.equal(getToken(), 'jeton');
  assert.equal(getToken(Date.now() + 200000), null, 'jeton expiré');
  assert.equal(location.search, '');
});

test('connexion : un état qui ne correspond pas est refusé sans rien échanger', async () => {
  await loginUrl();
  location.search = '?code=abc&state=autre';
  const back = await finishLogin(() => assert.fail('aucune requête attendue'));
  assert.ok(back.error);
  assert.equal(getToken(), null);
});

test('une adresse ordinaire n\'est pas un retour de connexion', async () => {
  assert.equal(await finishLogin(), null);
});

test('statistiques : jeton dans l\'en-tête, jamais dans l\'adresse, puis mise en cache', async () => {
  connect();
  let calls = 0;
  const fetchFn = async (u, o) => {
    calls++;
    assert.ok(!u.includes('jeton'));
    assert.equal(o.headers.Authorization, 'Bearer jeton');
    return reply(200, { white: 5, draws: 3, black: 2, moves: [{ san: 'e4', white: 5, draws: 3, black: 2 }] })();
  };
  const s = await fetchStats(START, 'masters', { fetchFn });
  assert.equal(s.moves[0].total, 10);
  await fetchStats(START, 'masters', { fetchFn });
  assert.equal(calls, 1);
});

test('401 : le jeton refusé est oublié ; déconnexion : il est révoqué', async () => {
  connect();
  await assert.rejects(fetchStats(START, 'low', { fetchFn: reply(401) }), { code: 'auth' });
  assert.equal(getToken(), null);
  connect();
  let method;
  logout(async (u, o) => void (method = o.method));
  assert.equal(method, 'DELETE');
  assert.equal(localStorage.dump(), '');
});

test('sans connexion : maîtres ouverts, niveaux fermés, et repli si Lichess ferme aussi les maîtres', async () => {
  const other = START.replace(' w ', ' b ');
  const s = await fetchStats(other, 'masters', { fetchFn: async (u, o) => (assert.deepEqual(o.headers, {}), reply(200, { white: 1 })()) });
  assert.equal(s.total, 1);
  assert.equal(needsLogin('low'), true);
  await assert.rejects(fetchStats(other, 'low', { fetchFn: () => assert.fail('requête inutile') }), { code: 'auth' });
  await assert.rejects(fetchStats('8/8/8/8/8/8/8/K1k5 w - - 0 1', 'masters', { fetchFn: reply(401) }), { code: 'login' });
  assert.equal(needsLogin('masters'), true);
});

test('429 : plus aucune requête pendant une minute', async () => {
  connect();
  let t = 1000;
  const now = () => t;
  await assert.rejects(fetchStats(START, 'mid', { fetchFn: reply(429), now }), { code: 'wait' });
  await assert.rejects(fetchStats(START, 'mid', { fetchFn: () => assert.fail('requête interdite'), now }), { code: 'wait' });
  t += 61000;
  await fetchStats(START, 'mid', { fetchFn: reply(200), now });
});
