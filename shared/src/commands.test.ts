import { describe, expect, it } from 'vitest';
import { LIMITS, parseCommand, parseCommandData, parseModuleMessage } from './index';

const envelope = (name: string, args: unknown) => ({ type: 'command' as const, id: 'c1', name, args });

describe('parseCommand', () => {
  it('returns the typed command', () => {
    expect(parseCommand(envelope('post_chat', { text: 'Hello' }))).toEqual({
      ok: true,
      command: { id: 'c1', name: 'post_chat', args: { text: 'Hello' } },
    });
  });

  it('takes the recipients of a whisper', () => {
    const args = { text: 'Psst', to: ['player0000000001'] };
    expect(parseCommand(envelope('post_chat', args))).toMatchObject({ ok: true, command: { args } });
  });

  it.each([
    // Foundry shows a message without recipients to everyone.
    ['an empty list of recipients', 'post_chat', { text: 'Psst', to: [] }, 'to'],
    ['a recipient that is not a user id', 'post_chat', { text: 'Psst', to: ['Ann'] }, 'to'],
    ['bad arguments', 'post_chat', { text: '' }, 'text'],
    ['missing arguments', 'post_chat', undefined, 'post_chat'],
    ['an unknown argument', 'post_chat', { text: 'Hello', whisper: true }, 'whisper'],
    ['an unknown command', 'run_script', {}, 'run_script'],
    ['a name inherited from Object', 'toString', {}, 'toString'],
    ['the name __proto__', '__proto__', {}, '__proto__'],
    ['text that is too long', 'post_chat', { text: 'x'.repeat(LIMITS.content + 1) }, 'text'],
  ])('answers %s with a result that says nothing changed', (_case, name, args, mentioned) => {
    expect(parseCommand(envelope(name, args))).toEqual({
      ok: false,
      result: {
        type: 'command-result',
        id: 'c1',
        ok: false,
        error: { code: 'rejected', message: expect.stringContaining(mentioned) },
      },
    });
  });
});

describe('a refused command', () => {
  it('echoes only the start of a long name', () => {
    const answer = JSON.stringify(parseCommand(envelope('x'.repeat(LIMITS.name), {})));
    expect(answer).toContain('x'.repeat(64));
    expect(answer).not.toContain('x'.repeat(65));
  });

  it('gives an answer the service accepts, however bad the arguments are', () => {
    const parsed = parseCommand(envelope('post_chat', { ['k'.repeat(LIMITS.error * 2)]: 1 }));
    if (parsed.ok) throw new Error('expected a refusal');
    expect(parseModuleMessage(JSON.stringify(parsed.result))).toEqual({ ok: true, message: parsed.result });
  });
});

describe('parseCommandData', () => {
  it('returns the data the command promises', () => {
    expect(parseCommandData('post_chat', { messageId: 'message000000001' })).toEqual({ messageId: 'message000000001' });
  });

  it('throws on anything else', () => {
    expect(() => parseCommandData('post_chat', { messageId: 'short' })).toThrow(/messageId/);
  });

  it('throws on data nobody promised', () => {
    expect(() => parseCommandData('post_chat', { messageId: 'message000000001', extra: 1 })).toThrow(/extra/);
  });
});

const ACTOR = 'actor00000000001';
const accepts = (name: string, args: unknown) => parseCommand(envelope(name, args)).ok;

describe('a roll request', () => {
  const request = { requestId: 'turn-1', actorId: ACTOR, roll: { kind: 'skill', skill: 'prc' }, advantage: 'normal' };

  it.each([
    [{ kind: 'check', ability: 'str' }],
    [{ kind: 'save', ability: 'dex' }],
    [{ kind: 'skill', skill: 'prc', ability: 'int' }],
    [{ kind: 'tool', tool: 'thief', ability: 'dex' }],
    [{ kind: 'death' }],
    [{ kind: 'dice', formula: '2d6+3' }],
  ])('can be for %o', (roll) => {
    expect(accepts('post_roll_request', { ...request, roll, bonus: '1d4', reason: 'Listen at the door', to: ACTOR })).toBe(true);
  });

  it.each([
    ['a difficulty', { dc: 15 }],
    ['an unknown skill', { roll: { kind: 'skill', skill: 'juggling' } }],
    ['a formula that is more than dice', { roll: { kind: 'dice', formula: '@abilities.str.mod' } }],
    ['a bonus that is more than dice', { bonus: 'floor(2)' }],
  ])('cannot hold %s', (_case, change) => {
    expect(accepts('post_roll_request', { ...request, ...change })).toBe(false);
  });
});

it.each([
  ['damage of no known type', 'apply_damage', { actorId: ACTOR, parts: [{ amount: 3, type: 'rust' }], magical: false }],
  ['damage below zero', 'apply_damage', { actorId: ACTOR, parts: [{ amount: -3, type: 'fire' }], magical: false }],
  ['no damage at all', 'apply_damage', { actorId: ACTOR, parts: [], magical: false }],
  ['healing below zero', 'heal', { actorId: ACTOR, amount: -3, temporary: false }],
  ['a condition dnd5e does not have', 'set_condition', { actorId: ACTOR, condition: 'bored', active: true }],
  ['a seventh level of exhaustion', 'set_exhaustion', { actorId: ACTOR, level: 7 }],
  ['a reward of nothing', 'give_reward', { actorId: ACTOR }],
  ['taking coins as a reward', 'give_reward', { actorId: ACTOR, currency: { gp: -5 } }],
  ['a page before the first', 'list_compendiums', { page: 0 }],
])('%s is refused', (_case, name, args) => {
  expect(accepts(name, args)).toBe(false);
});

it.each([
  ['apply_damage', { actorId: ACTOR, parts: [{ amount: 3, type: 'fire' }, { amount: 2, type: 'slashing' }], magical: true }],
  ['heal', { actorId: ACTOR, amount: 5, temporary: true }],
  ['set_condition', { actorId: ACTOR, condition: 'prone', active: false }],
  ['set_exhaustion', { actorId: ACTOR, level: 0 }],
  ['give_reward', { actorId: ACTOR, xp: 50, currency: { gp: 5 }, items: [{ entry: 'Compendium.a.b.Item.abcdefghij123456', quantity: 2 }] }],
  ['roll_dice', { formula: '1d20+4', show: { label: 'Goblin attack' } }],
  ['remind_roll', { requestId: 'turn-1' }],
  ['close_roll_request', { requestId: 'turn-1', outcome: 'withdrawn' }],
  ['read_characters', {}],
  ['list_compendiums', { page: 1 }],
  ['search_compendium', { query: 'goblin', type: 'Actor', compendium: 'dnd5e.monsters', page: 1 }],
  ['read_compendium', { entry: 'Compendium.dnd5e.monsters.Actor.abcdefghij123456', page: 2 }],
])('%s takes %o', (name, args) => {
  expect(accepts(name, args)).toBe(true);
});
