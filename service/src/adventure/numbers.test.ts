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
    ['Hit Points l 35', 'Hit Points 135'],
    ['a DC l O check', 'a DC 10 check'],
  ])('%s', (read, right) => {
    expect(repairNumbers(read)).toBe(right);
  });

  it.each(['I open the old door.', 'All of it, Once.', 'Id rather not.', 'area I1 and area G2', 'a well-lit hall', 'Look in the lOft.',
    'a DC 15 l hour later',
    'a DC 12 1-minute rest',
    'DC 10 15 20',
    'Armor Class 15 1 extra',
    'wait -I mean it',
    'areas I1-I3',
    'room O2',
  ])('leaves "%s"', (text) => {
    expect(repairNumbers(text)).toBe(text);
  });
});
