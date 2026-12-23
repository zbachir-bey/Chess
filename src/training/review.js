// Calendrier de révision, choix de la séance et profil d'erreurs. Fonctions pures : ni écran, ni stockage.
import { MOTIFS } from './motifs.js';

export const SESSION_SIZE = 5;
export const INTERVALS = [1, 3, 7, 21, 60]; // jours avant de revoir un exercice réussi
const MAX_REVIEWS = 2; // révisions par séance tant qu'il reste du nouveau
export const BANK_SLOTS = 2; // problèmes inconnus par séance
export const WINDOW = 30; // parties prises en compte dans le profil
const RECURRING = 3;

// Jour local (AAAA-MM-JJ) : la séance change à minuit chez l'utilisateur, pas à minuit UTC.
export function dayOf(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return dayOf(new Date(y, m - 1, d + n));
}
export function daysBetween(a, b) {
  const t = (s) => Date.UTC(...s.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0)));
  return Math.round((t(b) - t(a)) / 86400000);
}

// Progression d'un exercice après une réponse. progress : { step, due, seen, failed, done } ou undefined.
export function schedule(progress, ok, today) {
  const p = progress || { step: 0, seen: 0, failed: 0 };
  const seen = p.seen + 1;
  if (!ok) return { step: 0, due: addDays(today, 1), seen, failed: p.failed + 1, done: false };
  if (p.step >= INTERVALS.length) return { step: p.step, due: null, seen, failed: p.failed, done: true };
  return { step: p.step + 1, due: addDays(today, INTERVALS[p.step]), seen, failed: p.failed, done: false };
}

// Niveau visé (1 à 5), d'après les 20 dernières réponses : on vise 75 à 80 % de réussite.
// answers : [{ ok, level }], de la plus ancienne à la plus récente.
export function targetLevel(answers, start = 2) {
  const last = answers.slice(-20);
  if (last.length < 5) return start;
  const mean = last.reduce((s, a) => s + (a.level || 2), 0) / last.length;
  const rate = last.filter((a) => a.ok).length / last.length;
  const step = rate > 0.9 ? 1 : rate < 0.6 ? -1 : 0;
  return Math.max(1, Math.min(5, Math.round(mean) + step));
}

// Motifs d'erreur des dernières parties, du plus important au moins important.
export function profile(games, today) {
  const recent = latest(games);
  const by = new Map();
  for (const g of recent) {
    const old = /^\d{4}-\d\d-\d\d$/.test(g.date) && daysBetween(g.date, today) > 30;
    for (const m of g.mistakes) {
      for (const id of m.motifs) {
        if (!MOTIFS[id]) continue;
        const e = by.get(id) || { id, count: 0, games: new Set(), weight: 0 };
        e.count++;
        e.games.add(g.id);
        e.weight += m.loss * (old ? 0.5 : 1);
        by.set(id, e);
      }
    }
  }
  return [...by.values()]
    .map((e) => ({ id: e.id, count: e.count, games: e.games.size, weight: e.weight, recurring: e.count >= RECURRING && e.games.size >= RECURRING }))
    .sort((a, b) => b.recurring - a.recurring || b.weight - a.weight);
}

export const latest = (games) =>
  games.slice().sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, WINDOW);

// Compose une séance : d'abord les révisions arrivées à échéance, puis du nouveau, en commençant par
// les ouvertures à revoir et les motifs qui coûtent le plus. Un retard de révisions est étalé : la séance
// ne grossit jamais. exercises : exercices enregistrés, avec leur `progress`.
// pick(n) : fournit n problèmes inconnus de la base Lichess (moins, ou aucun, si elle n'est pas chargée).
export function buildSession({ exercises, games, today, level = 2, size = SESSION_SIZE, pick = () => [] }) {
  const due = exercises
    .filter((x) => x.progress && !x.progress.done && x.progress.due <= today)
    .sort((a, b) => a.progress.step - b.progress.step || a.progress.due.localeCompare(b.progress.due) || a.id.localeCompare(b.id));
  const weight = new Map(profile(games, today).map((p) => [p.id, p.weight]));
  const when = new Map(games.map((g) => [g.id, `${g.date} ${g.time}`]));
  const score = (x) => Math.max(0, ...(x.motifs || []).map((m) => weight.get(m.id) || 0));
  const fresh = exercises
    .filter((x) => !x.progress)
    .sort(
      (a, b) =>
        (b.type === 'note') - (a.type === 'note') ||
        Math.abs(a.level - level) - Math.abs(b.level - level) ||
        score(b) - score(a) ||
        (when.get(b.gameId) || '').localeCompare(when.get(a.gameId) || '') ||
        a.id.localeCompare(b.id),
    );

  const unknown = pick(size);
  const out = due.slice(0, fresh.length || unknown.length ? MAX_REVIEWS : size);
  const own = size - Math.min(BANK_SLOTS, unknown.length); // places pour ses propres parties
  // Deux erreurs d'une même partie dans la même séance se donnent souvent la réponse : on les sépare.
  const used = new Set(out.map((x) => x.gameId).filter(Boolean));
  const later = [];
  for (const x of fresh) {
    if (out.length >= own) break;
    if (used.has(x.gameId)) {
      later.push(x);
      continue;
    }
    used.add(x.gameId);
    out.push(x);
  }
  for (const x of unknown.slice(0, BANK_SLOTS)) if (out.length < size) out.push(x);
  for (const x of [...due, ...later, ...unknown, ...fresh]) if (out.length < size && !out.includes(x)) out.push(x);
  return out;
}
