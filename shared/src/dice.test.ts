import { describe, expect, it } from 'vitest';
import { diceFormulaSchema, diceTerms } from './dice';

describe('a dice formula', () => {
  it.each([
    ['1d20+5', [{ sign: 1, count: 1, faces: 20 }, { sign: 1, value: 5 }]],
    [' 2D6 - 1 ', [{ sign: 1, count: 2, faces: 6 }, { sign: -1, value: 1 }]],
    ['d8', [{ sign: 1, count: 1, faces: 8 }]],
    ['2d20kh1 + 1d4', [{ sign: 1, count: 2, faces: 20, keep: 'kh1' }, { sign: 1, count: 1, faces: 4 }]],
    ['-1', [{ sign: -1, value: 1 }]],
  ])('%s is read', (formula, terms) => {
    expect(diceTerms(formula)).toEqual(terms);
    expect(diceFormulaSchema.safeParse(formula).success).toBe(true);
  });

  it.each([
    '', '+', '1d20++5', '1d0', '0d6', '1d20x', '(1d6)', '@abilities.str.mod', '1d6[fire]', '1d6*2', 'floor(2)', '[[1d20]]',
    '101d6', '60d6+60d6', '1d1001', Array(21).fill('1').join('+'), '1d20; game.users', '1 d 20 5',
  ])('%s is refused', (formula) => {
    expect(diceTerms(formula)).toBeNull();
    expect(diceFormulaSchema.safeParse(formula).success).toBe(false);
  });
});
