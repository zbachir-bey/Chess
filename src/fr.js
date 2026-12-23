// Notation française, pour l'affichage seulement : les données, les PGN et Stockfish restent en anglais.
const PIECES = { K: 'R', Q: 'D', R: 'T', B: 'F', N: 'C' };
const PIECE_MOVE = /(?<![A-Za-zÀ-ÿ])([KQRBN])(?=[a-h]?[1-8]?x?[a-h][1-8](?![0-9A-Za-z]))/g;

// Traduit tous les coups d'un texte (« 4.Nxd5 Qh4+ » devient « 4.Cxd5 Dh4+ »).
// À appeler une seule fois : « Rd1 » est une tour en anglais, mais un roi en français.
export function fr(text) {
  return String(text)
    .replace(PIECE_MOVE, (_, p) => PIECES[p])
    .replace(/(?<=[a-h][18]=)[QRBN]/g, (p) => PIECES[p]);
}
