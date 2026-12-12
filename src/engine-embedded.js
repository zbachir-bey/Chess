import { JS, WASM } from './engine-data.js';

// Crée un Worker Stockfish à partir des données embarquées dans la page.
// Fonctionne partout, y compris quand la page est ouverte en double-clic (file://), où un Worker
// ne peut pas charger de fichier séparé ni relire une adresse blob: pour son .wasm.
//
// Le script du Worker = un court préambule qui fournit le .wasm sans accès réseau
// (fetch est intercepté pour l'adresse "embedded:wasm"), suivi du code de Stockfish.
// Stockfish lit l'adresse de son .wasm dans la partie "#" de l'adresse du Worker.
function decode(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const PRELUDE = (wasmB64) => `
const __W = '${wasmB64}';
const __fetch = self.fetch;
self.fetch = function (u) {
  if (String(u) === 'embedded:wasm') {
    const b = atob(__W);
    const a = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return Promise.resolve(new Response(a, { headers: { 'Content-Type': 'application/wasm' } }));
  }
  return __fetch.apply(this, arguments);
};
`;

export function makeEmbeddedWorker() {
  const blob = new Blob([PRELUDE(WASM), '\n', decode(JS)], { type: 'text/javascript' });
  return new Worker(URL.createObjectURL(blob) + '#' + encodeURIComponent('embedded:wasm'));
}
