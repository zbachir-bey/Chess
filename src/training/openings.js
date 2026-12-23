// Compare les parties aux notes d'ouverture, par position (et non par ordre des coups, pour reconnaître
// les transpositions).
import { Chess } from 'chess.js';
import { epdKey } from '../book-hash.js';
import { uciMove } from '../facts.js';

export const MIN_LOSS = 5; // points perdus en quittant sa note pour en faire un exercice
const REPEAT = 2;

// Toutes les positions des notes d'un camp : clé -> [{ noteId, name, ply, moves: [{ uci, san }] }].
function index(notes, side) {
  const map = new Map();
  for (const n of notes) {
    if (n.side !== side) continue;
    const walk = (node, ply) => {
      if (!node.children.length) return;
      const key = epdKey(node.fen);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ noteId: n.id, name: n.name, ply, moves: node.children.map((c) => ({ uci: c.uci, san: c.san })) });
      for (const c of node.children) walk(c, ply + 1);
    };
    walk(n.root, 0);
  }
  return map;
}

// Sortie de la note dans chaque partie : { by: 'me' | 'opponent', key, fen, ply, played, playedSan,
// loss, gameId, noteId, name, moves }. Une partie qui n'a suivi aucun coup du joueur n'est pas concernée.
export function departures(games, notes) {
  const maps = { w: index(notes, 'w'), b: index(notes, 'b') };
  const out = [];
  for (const g of games) {
    const map = maps[g.color];
    if (!map.size) continue;
    const c = new Chess();
    let followed = 0; // coups du joueur conformes à la note
    let left = null; // sortie de note, annulée si une transposition y ramène
    for (let i = 0; i < g.ucis.length; i++) {
      const fen = c.fen();
      const spots = map.get(epdKey(fen));
      const mine = c.turn() === g.color;
      let m;
      try {
        m = c.move(uciMove(g.ucis[i]));
      } catch {
        break;
      }
      if (!spots) continue;
      left = null;
      const moves = [...new Map(spots.flatMap((s) => s.moves).map((x) => [x.uci, x])).values()];
      if (moves.some((x) => x.uci === g.ucis[i])) {
        if (mine) followed++;
        continue;
      }
      if (followed) left = { by: mine ? 'me' : 'opponent', key: epdKey(fen), fen, ply: i, played: g.ucis[i], playedSan: m.san, loss: g.losses[i] || 0, gameId: g.id, noteId: spots[0].noteId, name: spots[0].name, moves };
    }
    if (left) out.push(left);
  }
  return out;
}

// Conseils à afficher : notes oubliées, et coups adverses que la note ne prévoit pas.
export function advice(deps) {
  const groups = new Map();
  for (const d of deps) {
    // Un oubli se compte par position ; un coup adverse imprévu, par position et par coup.
    const k = d.by === 'me' ? `me|${d.key}` : `op|${d.key}|${d.played}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  return [...groups.values()]
    .filter((l) => l.length >= REPEAT || (l[0].by === 'me' && l.some((d) => d.loss >= MIN_LOSS)))
    .map((l) => ({ ...l[0], count: l.length }))
    .sort((a, b) => b.count - a.count || b.loss - a.loss);
}

// Exercices « retrouve le coup de ta note ». L'identifiant dépend de la position : trois oublis au même
// endroit ne donnent qu'un exercice.
export function noteExercises(list) {
  return list
    .filter((d) => d.by === 'me')
    .map((d) => ({
      id: `note:${d.key.replace(/\s+/g, '_')}`,
      type: 'note', gameId: d.gameId, ply: d.ply, fen: d.fen, answers: d.moves.map((m) => m.uci), pv: [],
      level: 2, played: d.played, playedSan: d.playedSan, loss: d.loss, motifs: [], noteId: d.noteId, noteName: d.name,
    }));
}
