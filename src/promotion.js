// Choix de la pièce quand un pion arrive au bout.
import { Chess } from 'chess.js';
import { pieceUrl } from './themes.js';

const CHOICES = [
  ['q', 'Dame'],
  ['n', 'Cavalier'],
  ['r', 'Tour'],
  ['b', 'Fou'],
];

// Le coup est-il une promotion légale ?
export function isPromotion(fen, from, to) {
  const c = new Chess(fen);
  const p = c.get(from);
  if (!p || p.type !== 'p' || !/[18]$/.test(to)) return false;
  return c.moves({ square: from, verbose: true }).some((m) => m.to === to);
}

let current = null;
export function closePromotion() {
  if (current) current(null);
}

// Affiche les quatre pièces sur l'échiquier. Promesse : 'q', 'n', 'r', 'b', ou null si on annule.
export function askPromotion(board, host, to, color) {
  closePromotion();
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'promo';
    el.innerHTML =
      '<div class="promo-list" role="group" aria-label="Choisir la pièce de promotion">' +
      CHOICES.map(([t, name]) => `<button data-p="${t}" title="${name}" aria-label="${name}" style="background-image:url(${pieceUrl(color + t)})"></button>`).join('') +
      '</div>';
    const list = el.firstChild;
    if (board.pos) {
      // 2D : colonne posée sur la case d'arrivée, la dame en premier.
      const { x, y } = board.pos(to);
      list.classList.add('col');
      list.style.left = x * 12.5 + '%';
      list.style[y < 4 ? 'top' : 'bottom'] = '0';
      if (y >= 4) list.style.flexDirection = 'column-reverse';
    }
    const done = (v) => {
      if (current !== done) return;
      current = null;
      el.remove();
      resolve(v);
    };
    current = done;
    el.onclick = (e) => {
      const b = e.target.closest('button');
      done(b ? b.dataset.p : null);
    };
    host.append(el);
    list.querySelector('button').focus({ preventScroll: true });
  });
}
