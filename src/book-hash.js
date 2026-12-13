// Clé d'une position pour la théorie d'ouverture : les 4 premiers champs du FEN (placement des
// pièces, trait, roques, prise en passant), sans les compteurs de coups, puis une empreinte 32 bits.

export const epdKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

// FNV-1a 32 bits.
export function hashKey(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
