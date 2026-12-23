// PGN annoté, dans les deux sens : variantes, commentaires, annotations, flèches (%cal) et cercles (%csl).
import { Chess } from 'chess.js';
import { newRoot, uid } from './notes-store.js';
import { cleanMarks, pgnMarks } from './marks.js';

const NAG = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };
const NAG_OF = Object.fromEntries(Object.entries(NAG).map(([k, v]) => [v, k]));

/* ---------- Export ---------- */
function comment(n) {
  const parts = [pgnMarks(n), (n.comment || '').trim().replace(/[{}]/g, '').replace(/\s+/g, ' ')].filter(Boolean);
  return parts.length ? `{${parts.join(' ')}}` : '';
}
function sequence(parent, ply, forceNum) {
  if (!parent.children.length) return '';
  const [main, ...alts] = parent.children;
  const one = (n, force) => {
    const num = ply % 2 === 0 ? `${ply / 2 + 1}. ` : force ? `${(ply - 1) / 2 + 1}... ` : '';
    const cm = comment(n);
    return `${num}${n.san}${n.nag ? ' $' + NAG[n.nag] : ''}${cm ? ' ' + cm : ''} `;
  };
  let s = one(main, forceNum);
  for (const a of alts) s += `(${one(a, true)}${sequence(a, ply + 1, false)}) `;
  return s + sequence(main, ply + 1, alts.length > 0);
}
export function toPgn(note) {
  const cm = comment(note.root);
  return `[Event "${note.name.replace(/["\\]/g, "'")}"]\n[Result "*"]\n\n${cm ? cm + ' ' : ''}${sequence(note.root, 0, false)}*\n`;
}

/* ---------- Import ---------- */
const TOKEN = /\{([^}]*)\}|;([^\n]*)|\[(\w+)\s+"((?:\\.|[^"\\])*)"\s*\]|([()])|\$(\d+)|(1-0|0-1|1\/2-1\/2|\*)(?=\s|\)|$)|([^\s(){};$[\]]+)/g;

function addComment(node, raw) {
  const arrows = [...(node.arrows || [])];
  const circles = [...(node.circles || [])];
  const text = raw
    .replace(/\[%(\w+)\s*([^\]]*)\]/g, (_, cmd, arg) => {
      for (const x of arg.split(',').map((s) => s.trim())) {
        if (cmd === 'cal') arrows.push({ c: x[0], from: x.slice(1, 3), to: x.slice(3, 5) });
        if (cmd === 'csl') circles.push({ c: x[0], sq: x.slice(1, 3) });
      }
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  Object.assign(node, cleanMarks({ arrows, circles }));
  if (text) node.comment = node.comment ? `${node.comment}\n${text}` : text;
}

// Lit toutes les parties d'un PGN : [{ headers, root }]. Une partie qui ne commence pas à la position
// initiale est rendue avec root: null. Lève une erreur, qui nomme le coup, si un coup est illégal.
export function parsePgn(text) {
  const games = [];
  let g = null;
  const start = () => {
    const root = newRoot();
    g = { headers: {}, root, moved: false, node: root, parent: null, pending: '', dead: false, stack: [] };
    games.push(g);
  };
  const frame = () => ({ node: g.node, parent: g.parent, pending: g.pending, dead: g.dead });
  for (const [, brace, semi, tag, value, paren, nag, result, word] of text.replace(/^\uFEFF/, '').replace(/^%.*$/gm, '').matchAll(TOKEN)) {
    if (tag) {
      if (!g || g.moved || g.over) start();
      g.headers[tag] = value.replace(/\\(.)/g, '$1');
      continue;
    }
    if (!g || g.over) start();
    if (g.headers.FEN) {
      g.moved = true;
      continue;
    }
    const said = brace ?? semi;
    if (said !== undefined) {
      if (g.dead) continue;
      // Juste après une parenthèse, le commentaire concerne le coup qui suit.
      if (g.fresh) g.pending += (g.pending ? ' ' : '') + said;
      else addComment(g.node, said);
    } else if (paren === '(') {
      g.stack.push(frame());
      if (!g.parent) g.dead = true;
      else g.node = g.parent;
      g.fresh = true;
      g.pending = '';
    } else if (paren === ')') {
      if (g.stack.length) Object.assign(g, g.stack.pop());
      g.fresh = false;
    } else if (nag) {
      if (!g.dead && g.node !== g.root && NAG_OF[nag]) g.node.nag = NAG_OF[nag];
    } else if (result) {
      if (!g.stack.length) g.over = true;
    } else {
      const s = word.replace(/^\d+\.*/, (m) => (/^0-0/.test(word) ? m : '')).replace(/^\.+/, '');
      if (!s || g.dead || /^e\.?p\.?$/i.test(s) || /^[!?=+\-/]+$/.test(s) && s !== '--') {
        if (/^(!!|\?\?|!\?|\?!|!|\?)$/.test(s) && !g.dead && g.node !== g.root) g.node.nag = s;
        continue;
      }
      g.moved = true;
      // Coup nul (« on passe ») : il n'existe pas aux échecs, on ignore la fin de cette variante.
      if (s === '--' || s === 'Z0') {
        g.dead = true;
        continue;
      }
      const [, san, mark] = s.match(/^(.*?)([!?]{0,2})$/);
      let m;
      try {
        m = new Chess(g.node.fen).move(san.replace(/0/g, 'O'));
      } catch {
        const n = g.node.fen.split(' ');
        throw new Error(`coup illisible : ${n[5]}${n[1] === 'w' ? '.' : '...'} ${s.slice(0, 12)}`);
      }
      const uci = m.from + m.to + (m.promotion || '');
      let child = g.node.children.find((c) => c.uci === uci);
      if (!child) {
        child = { id: uid(), san: m.san, uci, fen: m.after, comment: '', nag: '', children: [] };
        g.node.children.push(child);
      }
      if (NAG[mark]) child.nag = mark;
      g.parent = g.node;
      g.node = child;
      if (g.pending) addComment(child, g.pending);
      g.pending = '';
      g.fresh = false;
    }
  }
  return games.map((x) => ({ headers: x.headers, root: x.headers.FEN ? null : x.root }));
}

// Notes prêtes à enregistrer : une par partie (un chapitre d'étude Lichess est une partie).
// Rend { notes, skipped } ; skipped : parties vides ou qui partent d'une autre position.
export function notesFromPgn(text, { name = '', side = 'w' } = {}) {
  const all = parsePgn(text);
  const good = all.filter((g) => g.root && (g.root.children.length || g.root.comment));
  const now = Date.now();
  const notes = good.map(({ headers: h, root }, i) => {
    const known = (s) => (s && s !== '?' ? s : '');
    const players = known(h.White) && known(h.Black) ? `${h.White} - ${h.Black}` : '';
    const own = known(h.ChapterName) || known(h.Event) || players;
    const title = good.length === 1 ? name || own : [name, own || `partie ${i + 1}`].filter(Boolean).join(' : ');
    return { id: uid(), name: (title || 'Note importée').slice(0, 80), side, created: now, updated: now, root };
  });
  return { notes, skipped: all.length - good.length };
}
