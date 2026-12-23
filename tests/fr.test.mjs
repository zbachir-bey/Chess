import test from 'node:test';
import assert from 'node:assert/strict';
import { fr } from '../src/fr.js';

test('notation française : lignes entières, prises, échecs, promotions', () => {
  assert.equal(fr('1. e4 c5 2. Nf3 Nc6'), '1. e4 c5 2. Cf3 Cc6');
  assert.equal(fr('17...Nf3+ 18.Kf2 Rxe4 19.Qd3 Bf5'), '17...Cf3+ 18.Rf2 Txe4 19.Dd3 Ff5');
  assert.equal(fr('Nbd7, R1e2, Qh4xe1#, Rexd5'), 'Cbd7, T1e2, Dh4xe1#, Texd5');
  assert.equal(fr('e8=Q+ puis bxa1=N'), 'e8=D+ puis bxa1=C');
});

test('notation française : le reste du texte ne change pas', () => {
  for (const s of ['O-O-O', 'exd5', 'Blancs et Noirs', 'Réti, B12, C20', 'Queen\'s Gambit', 'Note « Najdorf »']) assert.equal(fr(s), s);
});
