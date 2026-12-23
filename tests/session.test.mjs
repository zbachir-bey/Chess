import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { parsePgn } from '../src/analysis.js';
import { packSession, unpackVariation } from '../src/session.js';
import { isPromotion } from '../src/promotion.js';

const line = (fen, sans) => {
  const c = new Chess(fen);
  const moves = sans.map((s) => c.move(s));
  return { moves, fens: [fen, ...moves.map((m) => m.after)] };
};

test('une variante enregistrée se retrouve à l\'identique, sous-promotion comprise', () => {
  const V = { ...line('8/P6k/8/8/8/8/7K/8 w - - 0 1', ['a8=N', 'Kg6', 'Nb6']), before: { fens: [], ucis: [] }, branchPly: 4 };
  const s = JSON.parse(JSON.stringify(packSession({ pgn: 'x', depth: 14, ply: 2, variation: V, line: V })));
  assert.deepEqual(s.variation.ucis, ['a7a8n', 'h7g6', 'a8b6']);
  const back = unpackVariation(s.variation, { White: 'A' });
  assert.deepEqual(back.fens, V.fens);
  assert.equal(back.branchPly, 4);
  assert.equal(back.headers.Result, '*');
});

test('sur la partie elle-même, aucune variante n\'est enregistrée', () => {
  const game = parsePgn('1. e4 e5 *');
  assert.equal(packSession({ pgn: '1. e4 e5 *', depth: 14, ply: 1, variation: null, line: game }).variation, undefined);
});

test('une variante abîmée est ignorée', () => {
  const before = { fens: [], ucis: [] };
  assert.equal(unpackVariation({ fen: 'n\'importe quoi', ucis: [], before, branchPly: 0 }, {}), null);
  assert.equal(unpackVariation({ fen: new Chess().fen(), ucis: ['e2e5'], before, branchPly: 0 }, {}), null);
  assert.equal(unpackVariation({ fen: new Chess().fen(), ucis: ['e2e4'], branchPly: 0 }, {}), null);
});

test('seule une promotion légale demande de choisir la pièce', () => {
  const fen = '1r5k/P7/8/8/8/8/7K/R7 w - - 0 1';
  assert.equal(isPromotion(fen, 'a7', 'a8'), true);
  assert.equal(isPromotion(fen, 'a7', 'b8'), true);
  assert.equal(isPromotion(fen, 'a7', 'c8'), false);
  assert.equal(isPromotion(fen, 'a1', 'a6'), false);
});
