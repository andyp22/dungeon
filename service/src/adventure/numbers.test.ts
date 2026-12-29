import { describe, expect, it } from 'vitest';
import { repairNumbers } from './numbers';

describe('putting right the numbers a scan misread', () => {
  it.each([
    ['ld8 + 2', '1d8 + 2'],
    ['2d4 and ldlO', '2d4 and 1d10'],
    ['l d3 wolves', '1d3 wolves'],
    ['roll a dlOO', 'roll a d100'],
    ['a modifier of +O or -l', 'a modifier of +0 or -1'],
    ['Armor Class l 5 (hide)', 'Armor Class 15 (hide)'],
    ['a DC lO check', 'a DC 10 check'],
    ['lO feet away', '10 feet away'],
    ['1O gp and l5 sp', '10 gp and 15 sp'],
  ])('%s', (read, right) => {
    expect(repairNumbers(read)).toBe(right);
  });

  it.each(['I open the old door.', 'All of it, Olaf.', 'Id rather not.', 'area I1 and area G2', 'a well-lit hall', 'Look in the lOft.'])('leaves "%s"', (text) => {
    expect(repairNumbers(text)).toBe(text);
  });
});
