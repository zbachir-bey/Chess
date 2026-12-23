// Ouvertures. Deux sources :
// - la base embarquée (coups de théorie et leur nom), sans compte ni réseau ;
// - l'Opening Explorer de Lichess (statistiques). Sa documentation demande une connexion pour tout ;
//   constaté le 2026-12-23 : les parties de maîtres répondent sans, les parties Lichess répondent 401.
// La connexion suit OAuth 2 avec PKCE : aucun secret dans le site, aucun droit demandé sur le compte
// (scope vide), et le jeton de chaque visiteur reste dans son propre navigateur.
// Documentation : https://lichess.org/api (OAuth, Opening Explorer).
import { Chess } from 'chess.js';
import { bookLookup } from './book.js';

const LICHESS = 'https://lichess.org';
const EXPLORER = 'https://explorer.lichess.org';
const TOKEN_KEY = 'chess.lichessToken';
const FLOW_KEY = 'chess.lichessFlow';

/* ---------- Théorie embarquée ---------- */
const bookCache = new Map();

// Coups légaux qui restent dans la théorie, les plus riches en suites connues d'abord.
export function bookMoves(fen) {
  if (bookCache.has(fen)) return bookCache.get(fen);
  const known = (f) =>
    new Chess(f)
      .moves({ verbose: true })
      .map((m) => ({ m, hit: bookLookup(m.after) }))
      .filter((x) => x.hit);
  const out = known(fen)
    .map(({ m, hit }) => ({ san: m.san, from: m.from, to: m.to, eco: hit.eco, name: hit.name, next: known(m.after).length }))
    .sort((a, b) => b.next - a.next);
  if (bookCache.size > 300) bookCache.clear();
  bookCache.set(fen, out);
  return out;
}

// Dernière ouverture nommée parmi les positions déjà jouées.
export function openingName(fens) {
  for (let i = fens.length - 1; i >= 0; i--) {
    const hit = bookLookup(fens[i]);
    if (hit && hit.name) return hit;
  }
  return null;
}

/* ---------- Connexion à Lichess ---------- */
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

export async function challengeOf(verifier) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

const read = (store, k) => {
  try {
    return JSON.parse(store.getItem(k));
  } catch {
    return null;
  }
};

export function getToken(now = Date.now()) {
  const t = read(localStorage, TOKEN_KEY);
  return t && typeof t.token === 'string' && t.expires > now ? t.token : null;
}
const forget = () => localStorage.removeItem(TOKEN_KEY);

// Le fichier unique ouvert par double-clic n'a pas d'adresse où Lichess puisse revenir.
export const canLogin = () => /^https?:$/.test(location.protocol) && !!(globalThis.crypto && crypto.subtle);

const redirectUri = () => location.origin + location.pathname;

// Adresse de connexion. La partie ouverte est retrouvée au retour par src/session.js.
export async function loginUrl() {
  const flow = { verifier: random(), state: random() };
  sessionStorage.setItem(FLOW_KEY, JSON.stringify(flow));
  return `${LICHESS}/oauth?${new URLSearchParams({
    response_type: 'code',
    client_id: location.host,
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: await challengeOf(flow.verifier),
    state: flow.state,
  })}`;
}

// Au retour de Lichess : échange le code contre un jeton. null si la page n'est pas un retour de
// connexion ; sinon { error }.
export async function finishLogin(fetchFn = fetch) {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return null;
  const flow = read(sessionStorage, FLOW_KEY);
  sessionStorage.removeItem(FLOW_KEY);
  history.replaceState(null, '', location.pathname + location.hash);
  if (!flow || flow.state !== q.get('state')) return { error: 'Connexion Lichess non reconnue. Recommence depuis la carte Ouvertures.' };
  if (!q.has('code')) return { error: q.get('error') === 'access_denied' ? null : 'Lichess a refusé la connexion.' };
  try {
    const r = await fetchFn(`${LICHESS}/api/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: q.get('code'),
        code_verifier: flow.verifier,
        redirect_uri: redirectUri(),
        client_id: location.host,
      }),
    });
    if (!r.ok) throw new Error();
    const t = await r.json();
    if (!t.access_token) throw new Error();
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: t.access_token, expires: Date.now() + (t.expires_in || 3600) * 1000 }));
    return { error: null };
  } catch {
    return { error: "La connexion à Lichess n'a pas abouti. Réessaie dans un moment." };
  }
}

// Oublie le jeton ici, et demande à Lichess de le révoquer.
export function logout(fetchFn = fetch) {
  const token = getToken();
  forget();
  if (token) fetchFn(`${LICHESS}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}

/* ---------- Statistiques ---------- */
const lichess = (label, ratings) => ({ label, path: 'lichess', params: { variant: 'standard', speeds: 'blitz,rapid,classical', recentGames: '0', ...(ratings && { ratings }) } });
export const SOURCES = {
  masters: { label: 'Maîtres', path: 'masters', params: {} },
  all: lichess('Lichess, tous niveaux'),
  low: lichess('Lichess, moins de 1400', '0,1000,1200'),
  mid: lichess('Lichess, 1400 à 1800', '1400,1600'),
  high: lichess('Lichess, 1800 et plus', '1800,2000,2200,2500'),
};

const statCache = new Map();
let mastersClosed = false; // Lichess a refusé une demande sans connexion
export const needsLogin = (source) => !getToken() && (source !== 'masters' || mastersClosed);

let pausedUntil = 0;
const fail = (message, code) => Object.assign(new Error(message), { code });

export const cachedStats = (fen, source) => statCache.get(source + '|' + fen) || null;

export async function fetchStats(fen, source, { signal, fetchFn = fetch, now = Date.now } = {}) {
  const key = source + '|' + fen;
  if (statCache.has(key)) return statCache.get(key);
  const token = getToken();
  if (needsLogin(source)) throw fail('Connecte-toi à Lichess pour voir les statistiques.', 'auth');
  if (now() < pausedUntil) throw fail('Lichess demande de patienter une minute.', 'wait');
  const s = SOURCES[source];
  let r;
  try {
    r = await fetchFn(`${EXPLORER}/${s.path}?${new URLSearchParams({ ...s.params, fen, moves: '8', topGames: '0' })}`, { signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw fail("Impossible de joindre l'explorateur de Lichess.", 'network');
  }
  if (r.status === 401) {
    if (!token) {
      mastersClosed = true;
      throw fail('Connecte-toi à Lichess pour voir les statistiques.', 'login');
    }
    forget();
    throw fail('Ta connexion Lichess a expiré : reconnecte-toi.', 'auth');
  }
  if (r.status === 429) {
    pausedUntil = now() + 60000;
    throw fail('Lichess demande de patienter une minute.', 'wait');
  }
  if (!r.ok) throw fail(`Lichess a répondu avec l'erreur ${r.status}.`, 'http');
  const d = await r.json();
  const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const out = {
    total: num(d.white) + num(d.draws) + num(d.black),
    moves: (Array.isArray(d.moves) ? d.moves : []).map((m) => {
      const [w, x, b] = [num(m.white), num(m.draws), num(m.black)];
      return { san: String(m.san), white: w, draws: x, black: b, total: w + x + b };
    }),
  };
  if (statCache.size > 500) statCache.clear();
  statCache.set(key, out);
  return out;
}
