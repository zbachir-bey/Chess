// Petit échiquier fixe, pour les aperçus.
import { parseFen } from './boards/reconcile.js';
import { pieceUrl } from './themes.js';

export function miniBoard(fen, flipped) {
  const pieces = parseFen(fen);
  let h = '<div class="mini" aria-hidden="true">';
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
