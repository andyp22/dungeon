import type { PlayerAction, RollData } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { type AskedRoll, describeRoll, judgeSheetRoll, whyNotAnswer } from './rolls';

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

describe('a roll made on the sheet', () => {
  const [item, activity] = ['item000000000001', 'activity00000001'];
  type Sheet = Extract<PlayerAction, { kind: 'roll' }>['sheet'];
  const made = (kind: string, sheet: Sheet = {}, rolls = [roll('1d20 + 3', 10, die(20, 7))]) => ({ kind: 'roll' as const, roll: kind, item: null, rolls, targets: [], sheet, cards: [] });
  const judge = (asked: AskedRoll['roll'], action: ReturnType<typeof made>, how: Partial<AskedRoll> = {}, by: object = {}) =>
    judgeSheetRoll(open({ roll: asked, advantage: 'normal', ...how }), { ...answer(), rolls: undefined, ...by } as never, action);
  const [prc, dex] = [{ kind: 'skill', skill: 'prc' } as const, { kind: 'save', ability: 'dex' } as const];
  const attack = { kind: 'attack', item, activity } as const;
  const damage = { kind: 'damage', item, activity, critical: false } as const;
  const hurt = (sheet: Sheet = {}) => made('damage', { itemId: item, activityId: activity, critical: false, ...sheet }, [roll('1d8 + 3', 8, die(8, 5)), roll('1d6[fire]', 2, die(6, 2))]);

  it.each([
    ['a skill', prc, made('skill', { skill: 'prc', ability: 'wis' })],
    ['a skill with the ability it has on the sheet', { ...prc, ability: 'wis' }, made('skill', { skill: 'prc', ability: 'wis' })],
    ['a check', { kind: 'check', ability: 'str' }, made('ability', { ability: 'str' })],
    ['a save', dex, made('save', { ability: 'dex' })],
    ['a tool', { kind: 'tool', tool: 'thief', ability: 'dex' }, made('tool', { tool: 'thief', ability: 'dex' })],
    ['a death save', { kind: 'death' }, made('death')],
    ['an attack', attack, made('attack', { itemId: item, activityId: activity, mode: 'oneHanded' })],
    ['damage', damage, hurt()],
    ['critical damage', { ...damage, critical: true }, hurt({ critical: true })],
    ['damage done as the attack before it was', { ...damage, mode: 'twoHanded' }, hurt({ mode: 'twoHanded', twoHanded: true })],
    ['damage with the dice for both hands', { ...damage, mode: 'twoHanded' }, hurt({ twoHanded: true })],
    ['damage of a thrown versatile weapon', { ...damage, mode: 'thrown' }, hurt({ twoHanded: false })],
    // The message does not say how. The dice of such a weapon are the same in every way.
    ['damage that tells nothing of how it was done', { ...damage, mode: 'thrown' }, hurt()],
  ] as [string, AskedRoll['roll'], ReturnType<typeof made>][])('answers the card that asks for it: %s', (_case, asked, action) => {
    expect(judge(asked, action)).toEqual({ verdict: 'accepted' });
  });

  it.each([
    ['another skill', prc, made('skill', { skill: 'ste', ability: 'dex' })],
    ['another ability', dex, made('save', { ability: 'con' })],
    ['a check instead of a save', dex, made('ability', { ability: 'dex' })],
    ['another tool', { kind: 'tool', tool: 'thief', ability: 'dex' }, made('tool', { tool: 'lute', ability: 'cha' })],
    ['another weapon', attack, made('attack', { itemId: 'item000000000002', activityId: activity })],
    ['another use of the weapon', attack, made('attack', { itemId: item, activityId: 'activity00000002' })],
    ['the damage of another weapon', attack, made('damage', { itemId: 'item000000000002', activityId: activity })],
    ['an attack instead of the damage', damage, made('attack', { itemId: item, activityId: activity })],
    ['a skill for plain dice', { kind: 'dice', formula: '1d20 + 3' }, made('skill', { skill: 'prc' })],
    ['initiative', { kind: 'initiative' }, made('ability', { ability: 'dex' })],
    ['one that does not say what it was', prc, { ...made('skill'), sheet: undefined }],
  ] as [string, AskedRoll['roll'], ReturnType<typeof made>][])('has nothing to do with a card for something else: %s', (_case, asked, action) => {
    expect(judge(asked, action)).toEqual({ verdict: 'other' });
  });

  it.each([
    ['another player', { author: { userId: 'player0000000002', name: 'Bob', isGm: false } }],
    ['another character', { actor: { id: 'actor00000000002', ownedByAuthor: true } }],
    ['a character that is not theirs', { actor: { id: ACTOR, ownedByAuthor: false } }],
  ])('does not count of %s', (_case, by) => {
    expect(judge(prc, made('skill', { skill: 'prc' }), {}, by)).toMatchObject({ verdict: 'refused' });
  });

  it('does not take damage while the attack it follows is not settled', () => {
    expect(judge(attack, hurt())).toEqual({ verdict: 'refused', why: expect.stringMatching(/attack/) as string });
  });

  const skilled = (...rolls: RollData[]) => made('skill', { skill: 'prc', ability: 'wis' }, rolls);
  const [plain, high, low] = [roll('1d20 + 3', 10, die(20, 7)), roll('2d20kh + 3', 18, die(20, 15, [7])), roll('2d20r1=1kl + 3', 10, die(20, 7, [15]))];

  it.each([
    ['dice that do not add up', skilled(roll('1d20 + 3', 25, die(20, 7)))],
    ['a bonus no sheet has', skilled(roll('1d20 + 900', 907, die(20, 7)))],
    ['two rolls at once', skilled(plain, plain)],
  ])('is checked as one on a card is: %s', (_case, action) => {
    const verdict = judge(prc, action);
    expect(verdict).toMatchObject({ verdict: 'refused', why: expect.any(String) });
    expect(verdict).not.toHaveProperty('because');
  });

  it.each([
    ['advantage', { advantage: 'advantage' }, plain, 'advantage'],
    ['advantage', { advantage: 'advantage' }, low, 'advantage'],
    ['advantage', { advantage: 'advantage' }, high, null],
    ['disadvantage', { advantage: 'disadvantage' }, plain, 'disadvantage'],
    ['disadvantage', { advantage: 'disadvantage' }, high, 'disadvantage'],
    ['disadvantage', { advantage: 'disadvantage' }, low, null],
    ['advantage with an elven eye', { advantage: 'advantage' }, roll('3d20kh + 3', 18, die(20, 15, [7], [2])), null],
    ['bonus dice', { bonus: '1d4' }, plain, 'bonus'],
    ['bonus dice', { bonus: '1d4' }, roll('1d20 + 3 + 1d4', 12, die(20, 7), die(4, 2)), null],
    // Nobody can tell it from the numbers of the sheet.
    ['a fixed bonus', { bonus: '2' }, roll('1d20 + 3 + 2', 12, die(20, 7)), 'bonus'],
    // The sheet gives it, or the player has chosen it. On a card it counts too.
    ['nothing of the kind', {}, high, null],
  ] as [string, Partial<AskedRoll>, RollData, string | null][])('is no answer without the %s that the card asks for: %o', (_what, how, result, because) => {
    const verdict = judge(prc, skilled(result), how);
    if (because) expect(verdict).toMatchObject({ verdict: 'refused', because });
    else expect(verdict).toEqual({ verdict: 'accepted' });
  });

  it.each([
    ['the usual ability', { ...prc, ability: 'str' }, skilled(plain), 'ability'],
    ['the usual ability of a tool', { kind: 'tool', tool: 'thief', ability: 'int' }, made('tool', { tool: 'thief', ability: 'dex' }), 'ability'],
    ['one hand', { ...attack, mode: 'twoHanded' }, made('attack', { itemId: item, activityId: activity, mode: 'oneHanded' }), 'mode'],
    ['damage of another way to attack', { ...damage, mode: 'offhand' }, hurt({ mode: 'oneHanded' }), 'mode'],
    ['the dice for one hand', { ...damage, mode: 'twoHanded' }, hurt({ twoHanded: false }), 'mode'],
    ['the dice for both hands', { ...damage, mode: 'oneHanded' }, hurt({ twoHanded: true }), 'mode'],
    ['ordinary damage', { ...damage, critical: true }, hurt(), 'critical'],
    ['critical damage', damage, hurt({ critical: true }), 'not-critical'],
    ['the lowest slot', { ...damage, scaling: 1 }, hurt(), 'slot'],
  ] as [string, AskedRoll['roll'], ReturnType<typeof made>, string][])('is no answer with %s when the card asks for something else', (_what, asked, action, because) => {
    expect(judge(asked, action)).toMatchObject({ verdict: 'refused', because });
  });
});
