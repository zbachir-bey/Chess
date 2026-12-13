// Récupération des dernières parties d'un joueur via les API publiques de Chess.com et de Lichess
// (sans compte ni clé : les deux acceptent les requêtes depuis le navigateur).
import { splitPgn } from './analysis.js';

// Garde seulement les parties d'échecs standard (pas de variantes ni de Chess960).
const isStandard = (pgn) => {
  const v = (pgn.match(/\[Variant "([^"]*)"\]/) || [])[1];
  return !v || v === 'Standard' || v === 'From Position';
};

async function getJson(url, signal) {
  const r = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  return r;
}

export async function fetchChessCom(username, { max = 30, signal } = {}) {
  const user = encodeURIComponent(username.trim().toLowerCase());
  const r = await getJson(`https://api.chess.com/pub/player/${user}/games/archives`, signal);
  if (r.status === 404 || r.status === 410) throw new Error(`Joueur « ${username.trim()} » introuvable sur Chess.com.`);
  if (!r.ok) throw new Error(`Chess.com a répondu avec l'erreur ${r.status}. Réessaie dans un moment.`);
  const archives = ((await r.json()).archives || []).slice().reverse(); // du mois le plus récent au plus ancien
  const pgns = [];
  for (const url of archives) {
    const rr = await getJson(url, signal);
    if (!rr.ok) continue;
    const games = ((await rr.json()).games || []).slice().reverse(); // les plus récentes d'abord
    for (const g of games) {
      if (g.pgn && (!g.rules || g.rules === 'chess')) pgns.push(g.pgn);
      if (pgns.length >= max) return pgns;
    }
  }
  return pgns;
}

export async function fetchLichess(username, { max = 30, signal } = {}) {
  const user = encodeURIComponent(username.trim());
  const url = `https://lichess.org/api/games/user/${user}?max=${max}&clocks=false&evals=false&opening=false`;
  const r = await fetch(url, { signal, headers: { Accept: 'application/x-chess-pgn' } });
  if (r.status === 404) throw new Error(`Joueur « ${username.trim()} » introuvable sur Lichess.`);
  if (r.status === 429) throw new Error('Lichess demande de patienter une minute avant de réessayer.');
  if (!r.ok) throw new Error(`Lichess a répondu avec l'erreur ${r.status}. Réessaie dans un moment.`);
  return splitPgn(await r.text()).filter(isStandard);
}

export const SITES = {
  chesscom: { label: 'Chess.com', fetch: fetchChessCom },
  lichess: { label: 'Lichess', fetch: fetchLichess },
};
