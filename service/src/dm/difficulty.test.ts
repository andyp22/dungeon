import { describe, expect, it } from 'vitest';
import { multiplier, rate, thresholds } from './difficulty';

describe('the thresholds of a party', () => {
  it('are those of its members added up', () => {
    expect(thresholds([1])).toEqual({ easy: 25, medium: 50, hard: 75, deadly: 100 });
    expect(thresholds([3, 3, 4, 20])).toEqual({ easy: 75 + 75 + 125 + 2800, medium: 150 + 150 + 250 + 5700, hard: 225 + 225 + 375 + 8500, deadly: 400 + 400 + 500 + 12700 });
  });

  it('takes a level beyond the table as its nearest end', () => {
    expect(thresholds([0])).toEqual(thresholds([1]));
    expect(thresholds([23])).toEqual(thresholds([20]));
  });
});

describe('the adjustment for the number of monsters', () => {
  it.each([[1, 1], [2, 1.5], [3, 2], [6, 2], [7, 2.5], [10, 2.5], [11, 3], [14, 3], [15, 4], [40, 4]])('of %i is %f', (count, expected) => {
    expect(multiplier(count, 4)).toBe(expected);
  });

  it.each([[1, 1, 1.5], [2, 2, 2], [15, 2, 5], [1, 6, 0.5], [2, 6, 1], [15, 8, 3], [1, 3, 1], [1, 5, 1]])('of %i against %i characters is %f', (count, party, expected) => {
    expect(multiplier(count, party)).toBe(expected);
  });
});

describe('an encounter', () => {
  const party = [3, 3, 3];
  // 225, 450, 675 and 1200 for this party.
  const one = (xp: number) => rate([{ xp, count: 1 }], party);

  it.each([[10, 'trivial'], [224, 'trivial'], [225, 'easy'], [450, 'medium'], [675, 'hard'], [1199, 'hard'], [1200, 'deadly']])('of one monster worth %i is %s', (xp, rating) => {
    expect(one(xp)).toMatchObject({ xp, adjustedXp: xp, rating, tooHard: false });
  });

  it('may be up to a quarter above the deadly total', () => {
    for (const xp of [1201, 1500]) expect(one(xp)).toMatchObject({ rating: 'deadly', tooHard: false });
    expect(one(1501)).toMatchObject({ rating: 'deadly', tooHard: true });
  });

  it('counts all its monsters together', () => {
    // Five of them: 4 x 25 and 1 x 200, doubled.
    expect(rate([{ xp: 25, count: 4 }, { xp: 200, count: 1 }], party)).toMatchObject({ xp: 300, adjustedXp: 600, rating: 'medium' });
  });
});
