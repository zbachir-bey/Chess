// Théorie d'ouverture : un coup est "Théorie" (Book) si la position obtenue est une position
// connue de la base d'ouvertures (chargée à la demande, hors du paquet principal).
import { epdKey, hashKey } from './book-hash.js';

let loading = null;
let keys = null;
let names = null;

export function loadBook() {
  if (!loading) {
    loading = import('./book-data.js')
      .then((m) => {
        const bin = typeof atob === 'function' ? atob(m.KEYS) : Buffer.from(m.KEYS, 'base64').toString('binary');
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        keys = new Set(new Uint32Array(bytes.buffer));
        names = new Map();
        for (const line of m.NAMES.split('\n')) {
          const [h, eco, ...rest] = line.split('|');
          names.set(parseInt(h, 36), { eco, name: rest.join('|') });
        }
        return true;
      })
      .catch(() => false); // sans base d'ouvertures, aucun coup n'est noté "Théorie"
  }
  return loading;
}

// Renvoie null si la position n'est pas connue ; sinon { eco, name } (name peut être null si la
// position est intermédiaire dans une ligne : l'appelant garde alors le dernier nom rencontré).
export function bookLookup(fen) {
  if (!keys) return null;
  const h = hashKey(epdKey(fen));
  if (!keys.has(h)) return null;
  return names.get(h) || { eco: null, name: null };
}
