import type { RollData } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { type AskedRoll, describeRoll, whyNotAnswer } from './rolls';

const ANN = 'player0000000001';
const ACTOR = 'actor00000000001';
const die = (faces: number, ...results: (number | [number])[]) => ({
  faces, results: results.map((result) => (typeof result === 'number' ? { result, active: true } : { result: result[0], active: false })),
});
const roll = (formula: string, total: number, ...dice: RollData['dice']): RollData => ({ formula, total, dice });
const skill: AskedRoll = { roll: { kind: 'skill', skill: 'prc' }, advantage: 'normal' };
const answer = (changes: object = {}) => ({
  author: { userId: ANN, name: 'Ann', isGm: false }, actor: { id: ACTOR, ownedByAuthor: true }, rolls: [roll('1d20 + 3', 10, die(20, 7))], ...changes,
});
const open = (request: AskedRoll = skill) => ({ actorId: ACTOR, asked: [ANN], request });

it('accepts the roll that was asked for', () => {
  expect(whyNotAnswer(open(), answer())).toBeNull();
});

it.each([
  ['another player', { author: { userId: 'player0000000002', name: 'Bob', isGm: false } }],
  ['a Game Master who was not asked', { author: { userId: 'player0000000003', name: 'Sam', isGm: true } }],
  ['another actor', { actor: { id: 'actor00000000002', ownedByAuthor: true } }],
  ['an actor the author does not own', { actor: { id: ACTOR, ownedByAuthor: false } }],
])('refuses a roll of %s', (_case, changes) => {
  expect(whyNotAnswer(open(), answer(changes))).not.toBeNull();
});

describe('a d20 roll', () => {
  it.each([
    ['with advantage', roll('2d20kh + 3', 18, die(20, 15, [7]))],
    ['of a halfling', roll('1d20r1=1 + 3', 12, die(20, [1], 9))],
    ['with reliable talent', roll('1d20min10 + 7', 17, { faces: 20, results: [{ result: 3, active: true, count: 10 }] })],
    ['with a bless', roll('1d20 + 3 + 1d4[bless]', 14, die(20, 9), die(4, 2))],
    ['with a formula too odd to check', roll('1d20 + floor(7 / 2)', 10, die(20, 7))],
    ['with a penalty', roll('1d20 - 1', 6, die(20, 7))],
    ['with a bonus below zero', roll('1d20 + -1', 6, die(20, 7))],
  ])('is accepted %s', (_case, result) => {
    expect(whyNotAnswer(open(), answer({ rolls: [result] }))).toBeNull();
  });

  it.each([
    ['of other dice', roll('1d100', 90, die(100, 90))],
    ['of nothing but a number', roll('30', 30)],
    ['that keeps two dice', roll('2d20', 30, die(20, 15, 15))],
    ['whose total does not add up', roll('1d20 + 3', 25, die(20, 7))],
    ['with a bonus no sheet has', roll('1d20 + 900', 907, die(20, 7))],
  ])('is refused %s', (_case, result) => {
    expect(whyNotAnswer(open(), answer({ rolls: [result] }))).not.toBeNull();
  });

  it('is refused twice at once, or without the bonus dice that were allowed', () => {
    expect(whyNotAnswer(open(), answer({ rolls: [roll('1d20', 7, die(20, 7)), roll('1d20', 9, die(20, 9))] }))).not.toBeNull();
    const guided = open({ ...skill, bonus: '1d4' });
    expect(whyNotAnswer(guided, answer())).not.toBeNull();
    expect(whyNotAnswer(guided, answer({ rolls: [roll('1d20 + 1d4 + 3', 12, die(20, 7), die(4, 2))] }))).toBeNull();
  });
});

describe('plain dice', () => {
  const asked = open({ roll: { kind: 'dice', formula: '2d6+3' }, advantage: 'normal' });

  it('must be the dice that were asked for', () => {
    expect(whyNotAnswer(asked, answer({ rolls: [roll('2d6 + 3', 10, die(6, 3, 4))] }))).toBeNull();
    for (const wrong of [roll('2d6 + 3', 15, die(6, 3, 4)), roll('2d8 + 3', 10, die(8, 3, 4)), roll('3d6 + 3', 13, die(6, 3, 4, 3)), roll('2d6 + 9', 16, die(6, 3, 4)), roll('10', 10)]) {
      expect(whyNotAnswer(asked, answer({ rolls: [wrong] }))).not.toBeNull();
    }
  });

  it('must keep the dice they say', () => {
    const best = open({ roll: { kind: 'dice', formula: '4d6kh3' }, advantage: 'normal' });
    expect(whyNotAnswer(best, answer({ rolls: [roll('4d6kh3', 13, die(6, 6, 4, 3, [1]))] }))).toBeNull();
    expect(whyNotAnswer(best, answer({ rolls: [roll('4d6kh3', 8, die(6, [6], 4, 3, 1))] }))).not.toBeNull();
    const less = open({ roll: { kind: 'dice', formula: '2d6dl1' }, advantage: 'normal', bonus: '-1' });
    expect(whyNotAnswer(less, answer({ rolls: [roll('2d6dl1 + -1', 4, die(6, [2], 5))] }))).toBeNull();
  });
});

it('names a roll in words', () => {
  expect(describeRoll({ kind: 'skill', skill: 'prc' })).toBe('Perception check');
  expect(describeRoll({ kind: 'skill', skill: 'ath', ability: 'con' })).toBe('Athletics (Constitution) check');
  expect(describeRoll({ kind: 'save', ability: 'dex' })).toBe('Dexterity saving throw');
  expect(describeRoll({ kind: 'tool', tool: 'thief', ability: 'dex' })).toBe('thief tool (Dexterity) check');
});

describe('the rolls of a fight', () => {
  const [item, activity] = ['item000000000001', 'activity00000001'];
  const attack: AskedRoll = { roll: { kind: 'attack', item, activity }, advantage: 'normal' };
  const damage: AskedRoll = { roll: { kind: 'damage', item, activity, critical: false }, advantage: 'normal' };

  it('are one d20 for an attack, and for initiative, which can also be a fixed number', () => {
    expect(whyNotAnswer(open(attack), answer())).toBeNull();
    expect(whyNotAnswer(open(attack), answer({ rolls: [roll('15', 15)] }))).not.toBeNull();
    const initiative: AskedRoll = { roll: { kind: 'initiative' }, advantage: 'normal' };
    expect(whyNotAnswer(open(initiative), answer({ rolls: [roll('1d20 + 2 + 0.14', 9.14, die(20, 7))] }))).toBeNull();
    expect(whyNotAnswer(open(initiative), answer({ rolls: [roll('12', 12)] }))).toBeNull();
    expect(whyNotAnswer(open(initiative), answer({ rolls: [roll('99', 99)] }))).not.toBeNull();
  });

  it('can be several for damage, or none of dice', () => {
    expect(whyNotAnswer(open(damage), answer({ rolls: [roll('1d8 + 3', 8, die(8, 5)), roll('1d6[fire]', 2, die(6, 2))] }))).toBeNull();
    expect(whyNotAnswer(open(damage), answer({ rolls: [roll('1 + 3', 4)] }))).toBeNull();
  });

  it('must add up', () => {
    expect(whyNotAnswer(open(damage), answer({ rolls: [roll('1d8 + 3', 30, die(8, 5))] }))).not.toBeNull();
    expect(whyNotAnswer(open(damage), answer({ rolls: [roll('9999', 9999)] }))).not.toBeNull();
  });
});
