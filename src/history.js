// Répétitions : une position seule (FEN) ne dit pas combien de fois elle est déjà apparue.
import { epdKey } from './book-hash.js';

// fens : positions de la ligne ; ucis : coups qui les relient (ucis[k] mène de fens[k] à fens[k + 1]).
// Renvoie, pour la position i :
//   count   : nombre d'apparitions de cette position, celle-ci comprise
//   replay  : { start, moves } à transmettre au moteur, ou null si l'historique ne change rien. Il
//             ne compte que si une position est déjà apparue deux fois : y revenir ferait nulle.
export function historyAt(fens, ucis, i) {
  // Un coup de pion ou une prise (compteur remis à zéro) rend les positions précédentes inaccessibles.
  const reversible = Number(fens[i].split(' ')[4]) || 0;
  const from = Math.max(0, i - reversible);
  const seen = new Map();
  let repeated = false;
  for (let k = from; k <= i; k++) {
    const key = epdKey(fens[k]);
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    if (n >= 2) repeated = true;
  }
  return {
    count: seen.get(epdKey(fens[i])),
    replay: repeated ? { start: fens[from], moves: ucis.slice(from, i) } : null,
  };
}
