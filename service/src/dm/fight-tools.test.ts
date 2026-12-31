import type { CommandData, Fight, RollData } from '@dungeon/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DoneAction, Exchange, Step } from '../db/store';
import { createToolExecutor, settleSteps } from './executor';
import { ANN, D20, GOBLINS, MIRA, SCENE, TORDEK, memory, module } from './fakes';
import { fightKey } from './fight';
import { createCommander } from './foundry';

const [GOBLIN, OTHER] = GOBLINS;
let store: ReturnType<typeof memory>;
let foundry: ReturnType<typeof module>;
let began: string | null;
const onFatal = vi.fn();
const table = () => ({
  turn: { id: 't', privateTo: null, fight: began },
  store,
  command: createCommander({ execute: foundry.execute, game: { worldId: 'w', userId: 'u' }, signal: new AbortController().signal, timing: { retryMs: 1, maxRetryMs: 1 }, log: () => {} }),
  signal: new AbortController().signal,
  timing: { pollMs: 1, rollMs: 600_000, remindMs: 60_000, resendMs: 0 },
});
/** A new attempt at the turn. */
const executor = () => createToolExecutor({ ...table(), earlier: store.steps(), hold: (work) => work(), onFatal });
const json = ({ content }: { content: string }) => JSON.parse(content) as Record<string, unknown>;
const args = (name: string) => foundry.sent(name).map((command) => command.args as Record<string, unknown>);
const roll = (total: number, type = 'slashing'): RollData => ({ formula: `${total}`, total, dice: [], type });

const fight = (whose: { id: string }, round = 1): Fight => {
  const order = [TORDEK, GOBLIN, MIRA].map(({ id, name, kind }, i) => ({
    combatant: `combatant000000${i}`.padEnd(16, '0'), creature: id, name, kind, initiative: 20 - i, canAct: true, defeated: false,
  }));
  return { id: 'fight00000000001', round, turn: order.find(({ creature }) => creature === whose.id)?.combatant ?? null, order };
};

type Used = CommandData<'use_item'>;
const target = (who: { id: string; name: string; kind: Used['targets'][number]['kind'] }, changes: Partial<Used['targets'][number]> = {}): Used['targets'][number] => ({
  id: who.id, name: who.name, kind: who.kind, ac: 15, feet: 5, advantage: 'normal', hitIsCritical: false, helpless: false, attack: null, damage: null, ...changes,
});
const used = (changes: Partial<Used> = {}): Used => ({
  name: 'Goblin 1', item: { id: 'item000000000001', name: 'Scimitar' }, activity: { id: 'activity00000001', name: 'Attack', type: 'attack' }, others: [], scaling: 0, magical: false,
  healing: false, criticalAt: 20, save: null, targets: [], damage: null, hasDamage: true, ...changes,
});
const hit = (who: { id: string }, amount: number, after: number) => ({ name: who === TORDEK ? 'Tordek' : 'Goblin 1', kind: who === TORDEK ? 'player' as const : 'other' as const, amount, before: { value: 12, temp: 0 }, after: { value: after, temp: 0 }, max: 12 });

beforeEach(() => {
  store = memory();
  foundry = module();
  began = null;
  onFatal.mockClear();
  foundry.answers.apply_damage = ({ actorId }: { actorId: string }) => hit(actorId === TORDEK.id ? TORDEK : GOBLIN, 5, 7);
});

describe('changing a monster', () => {
  it('goes to its own token, and keeps its hit points from the players', async () => {
    await executor().call('apply_damage', { character: 'goblin 1', damage: [{ amount: 5, type: 'fire' }] });
    expect(args('apply_damage')).toMatchObject([{ actorId: GOBLIN.id }]);
    expect(store.events).toEqual([{ kind: 'damage', data: { who: 'Goblin 1', amount: 5 }, secret: { hp: 7, max: 12 }, hidden: false }]);
  });

  it('is not asked of a player: only players roll for themselves, and only the party is rewarded', async () => {
    const { call } = executor();
    expect((await call('request_roll', { character: 'Mira', roll: { kind: 'check', ability: 'str' }, dc: 10 })).content).toMatch(/roll_npc/);
    expect((await call('grant_reward', { character: 'Goblin 1', xp: 5 })).isError).toBe(true);
    foundry.answers.roll_for = () => ({ name: 'Mira', roll: D20 });
    expect(json(await call('roll_npc', { character: 'Mira', roll: { kind: 'save', ability: 'dex' }, label: 'Falling stones', dc: 12 }))).toMatchObject({ total: 15, success: true });
    expect(args('roll_for')).toEqual([{ creatureId: MIRA.id, roll: { kind: 'save', ability: 'dex' }, advantage: 'normal' }]);
    expect((await call('roll_npc', { label: 'x' })).isError).toBe(true);
  });
});

describe('using an item', () => {
  const USE = ['use_item', { character: 'Goblin 1', item: 'Scimitar', targets: ['Tordek'] }] as const;
  const strikes = (...targets: Used['targets']) => (foundry.answers.use_item = () => used({ targets }));

  it('of a monster attacks and does its damage in one go, and shows no number of it', async () => {
    strikes(target(TORDEK, { attack: { roll: { ...D20, total: 18 }, hit: true, critical: false }, damage: [roll(5), roll(2, 'fire')] }), target(TORDEK, { attack: { roll: D20, hit: false, critical: false } }));
    const outcome = json(await executor().call(...USE));
    expect(args('use_item')).toEqual([{ creatureId: GOBLIN.id, item: 'Scimitar', targets: [TORDEK.id], advantage: 'normal', roll: true }]);
    expect(foundry.sent('apply_damage')).toEqual([
      { id: 'turn-t-1-hit-0', name: 'apply_damage', args: { actorId: TORDEK.id, parts: [{ amount: 5, type: 'slashing' }, { amount: 2, type: 'fire' }], magical: false, critical: false } },
    ]);
    expect(outcome).toMatchObject({ who: 'Goblin 1', item: 'Scimitar', targets: [{ name: 'Tordek', hit: true, total: 18, ac: 15, took: 5, hp: 7 }, { hit: false }] });
    expect(store.events).toMatchObject([{ kind: 'use', hidden: false, data: { who: 'Goblin 1', item: 'Scimitar', targets: [{ name: 'Tordek', hit: true, took: 5 }, { hit: false }] } }]);
    expect(JSON.stringify(store.events[0]?.data)).not.toMatch(/18|"ac"|total/);
  });

  it('that asks for a save rolls it for each, asks the player for theirs, and halves the damage', async () => {
    foundry.answers.use_item = () => used({ activity: { id: 'activity00000001', name: 'Burn', type: 'save' }, criticalAt: null, save: { abilities: ['dex'], dc: 14, onSave: 'half' }, damage: [roll(9, 'fire')], targets: [target(TORDEK), target(OTHER), target(MIRA, { helpless: true })] });
    foundry.answers.roll_for = () => ({ name: 'Goblin 2', roll: { ...D20, total: 5 } });
    store.status.result = [{ ...D20, total: 14 }];
    const outcome = json(await executor().call('use_item', { character: MIRA.id, item: 'Burning Hands', targets: ['Tordek', 'Goblin 2', 'Mira'] }));
    expect(outcome).toMatchObject({ targets: [{ saved: true }, { saved: false }, { saved: false }] });
    expect(foundry.sent('post_roll_request')[0]).toMatchObject({ id: 'turn-t-1-save-0-card', args: { requestId: 'turn-t-1-save-0', roll: { kind: 'save', ability: 'dex' } } });
    // One who is helpless fails without a roll.
    expect(foundry.sent('roll_for')).toHaveLength(1);
    expect(args('apply_damage').map(({ parts }) => parts)).toEqual([[{ amount: 4, type: 'fire' }], [{ amount: 9, type: 'fire' }], [{ amount: 9, type: 'fire' }]]);
    // The card says to roll, and not against what.
    expect(JSON.stringify(foundry.sent('post_roll_request'))).not.toContain('14');
  });

  it('of a player is paid for, and the player rolls to hit and for damage', async () => {
    foundry.answers.use_item = () => used({ name: 'Tordek', item: { id: 'item000000000002', name: 'Longsword' }, scaling: 1, targets: [target(GOBLIN)] });
    store.rolls.set('turn-t-1-attack-0', [{ ...D20, total: 23, dice: [{ faces: 20, results: [{ result: 20, active: true }] }] }]);
    store.rolls.set('turn-t-1-damage-0', [roll(11)]);
    const outcome = json(await executor().call('use_item', { character: 'Tordek', item: 'Longsword', targets: ['Goblin 1'], bonus: '1d4' }));
    expect(args('use_item')).toMatchObject([{ creatureId: TORDEK.id, roll: false }]);
    expect(args('post_roll_request').map((request) => request.roll)).toEqual([
      { kind: 'attack', item: 'item000000000002', activity: 'activity00000001' },
      { kind: 'damage', item: 'item000000000002', activity: 'activity00000001', critical: true, scaling: 1 },
    ]);
    expect(args('post_roll_request')[0]).toMatchObject({ bonus: '1d4' });
    expect(args('apply_damage')).toMatchObject([{ actorId: GOBLIN.id, parts: [{ amount: 11, type: 'slashing' }] }]);
    expect(outcome).toMatchObject({ targets: [{ name: 'Goblin 1', hit: true, critical: true, took: 5 }] });
  });

  it('of a player who does not roll goes no further', async () => {
    foundry.answers.use_item = () => used({ name: 'Tordek', targets: [target(GOBLIN), target(OTHER)] });
    Object.assign(store.status, { waitedMs: 600_001 });
    const outcome = json(await executor().call('use_item', { character: 'Tordek', item: 'Longsword', targets: ['Goblin 1', 'Goblin 2'] }));
    expect(outcome).toMatchObject({ targets: [{ rolled: false }] });
    expect(foundry.sent('post_roll_request')).toHaveLength(1);
    expect(foundry.sent('apply_damage')).toEqual([]);
  });

  it('heals', async () => {
    foundry.answers.use_item = () => used({ healing: true, criticalAt: null, activity: { id: 'activity00000001', name: 'Heal', type: 'heal' }, damage: [roll(6, 'healing')], targets: [target(TORDEK)] });
    foundry.answers.heal = () => hit(TORDEK, -5, 12);
    expect(json(await executor().call('use_item', { character: 'Mira', item: 'Cure Wounds', targets: ['Tordek'] }))).toMatchObject({ targets: [{ healed: 5, hp: 12 }] });
    expect(foundry.sent('heal')).toEqual([{ id: 'turn-t-1-hit-0', name: 'heal', args: { actorId: TORDEK.id, amount: 6, temporary: false } }]);
  });

  it('only rolls, if it is told to', async () => {
    strikes(target(TORDEK, { attack: { roll: D20, hit: true, critical: false }, damage: [roll(5)] }));
    expect(json(await executor().call(USE[0], { ...USE[1], apply: false }))).toMatchObject({ targets: [{ hit: true, damage: [{ amount: 5, type: 'slashing' }] }] });
    expect(foundry.sent('apply_damage')).toEqual([]);
  });

  it('keeps what was used up when a target is gone by then', async () => {
    strikes(target(TORDEK, { attack: { roll: D20, hit: true, critical: false }, damage: [roll(5)] }));
    foundry.refuseNext('apply_damage', 'rejected');
    const outcome = await executor().call(...USE);
    expect(json(outcome)).toMatchObject({ targets: [{ hit: true, notApplied: 'because' }] });
    expect(store.done()).toHaveLength(1);
  });

  it('is done once, whatever a later attempt calls it, in one tool or in another', async () => {
    strikes(target(TORDEK, { attack: { roll: D20, hit: true, critical: false }, damage: [roll(5)] }));
    await executor().call(...USE);
    const again = executor();
    for (const [name, input] of [
      USE,
      ['use_item', { ...USE[1], item: 'Shortbow' }],
      ['apply_damage', { character: 'Tordek', damage: [{ amount: 5, type: 'slashing' }] }],
    ] as const) expect(json(await again.call(name, input))).toMatchObject({ alreadyDone: true, earlier: [{}] });
    expect(foundry.sent('use_item')).toHaveLength(1);
    expect(foundry.sent('apply_damage')).toHaveLength(1);
    // Another goblin has not done anything yet.
    expect(json(await again.call('use_item', { ...USE[1], character: 'Goblin 2' }))).not.toHaveProperty('alreadyDone');
    expect(json(await again.call('use_item', { ...USE[1], further_to: 1 }))).not.toHaveProperty('alreadyDone');
  });

  it('counts damage that an earlier attempt did by hand', async () => {
    await executor().call('apply_damage', { character: 'Tordek', damage: [{ amount: 5, type: 'slashing' }] });
    expect(json(await executor().call(...USE))).toMatchObject({ alreadyDone: true });
  });

  it('that was cut off after the first hit goes on under the same ids', async () => {
    strikes(target(TORDEK, { attack: { roll: D20, hit: true, critical: false }, damage: [roll(5)] }), target(TORDEK, { attack: { roll: D20, hit: true, critical: false }, damage: [roll(4)] }));
    store.rows.push({ key: 'k', name: 'use_item', input: { character: { id: GOBLIN.id, name: GOBLIN.name, kind: 'other' }, item: 'Scimitar', targets: [{ id: TORDEK.id, name: 'Tordek', kind: 'player' }] }, seq: 1 });
    await foundry.execute({ id: 'turn-t-1-hit-0', name: 'apply_damage', args: { actorId: TORDEK.id, parts: [], magical: false } });
    await settleSteps(table());
    expect([...foundry.applied.keys()]).toEqual(['turn-t-1-hit-0', 'turn-t-1', 'turn-t-1-hit-1']);
    expect(store.done()).toHaveLength(1);
  });
});

describe('what the player did in Foundry already', () => {
  const action = (creatureId: string, done: DoneAction['action']): DoneAction => ({
    actionId: `a${Math.random()}`, authorId: ANN, authorName: 'Ann', fromGm: false, creatureId, creatureName: 'Tordek', private: false, fight: null, action: done,
  });

  it.each([
    ['an attack', { kind: 'roll', roll: 'attack', item: 'Longsword', rolls: [D20], targets: [] }, 'use_item', { character: 'Tordek', item: 'Longsword', targets: ['Goblin 1'] }],
    ['a move', { kind: 'move', from: { col: 0, row: 0 }, to: { col: 2, row: 0 }, feet: 10 }, 'move_token', { character: 'Tordek', path: [{ col: 2, row: 0 }] }],
    ['lost hit points', { kind: 'hp', before: { value: 12, temp: 0 }, after: { value: 4, temp: 0 } }, 'apply_damage', { character: 'Tordek', damage: [{ amount: 8, type: 'fire' }] }],
    ['healing', { kind: 'hp', before: { value: 4, temp: 0 }, after: { value: 9, temp: 0 } }, 'heal', { character: 'Tordek', amount: 5 }],
  ] as const)('is not done again: %s', async (_case, done, tool, input) => {
    foundry.answers.use_item = () => used();
    foundry.answers.move_token = () => ({ name: 'Tordek', from: { col: 0, row: 0 }, to: { col: 2, row: 0 }, distance: 10, units: 'ft', speed: 30 });
    store.did(action(TORDEK.id, done as DoneAction['action']));
    const { call } = executor();
    const refused = await call(tool, input);
    expect(json(refused)).toMatchObject({ alreadyDone: true, inFoundry: [{}] });
    expect(foundry.applied.size).toBe(1);
    // Unless it is said to come on top.
    expect(json(await call(tool, { ...input, further_to: 1 }))).not.toHaveProperty('alreadyDone');
  });

  const SWING = { kind: 'roll', roll: 'attack', item: 'Longsword', rolls: [D20], targets: [] } as const;
  const HIT = ['apply_damage', { character: 'Goblin 1', damage: [{ amount: 8, type: 'slashing' }] }] as const;
  const USE = ['use_item', { character: 'Tordek', item: 'Longsword', targets: ['Goblin 1'] }] as const;
  const usedBefore = { key: 'k', name: 'use_item', private: false, input: { character: { id: TORDEK.id, name: 'Tordek', kind: 'player' }, item: 'Longsword', targets: [{ id: GOBLIN.id, name: 'Goblin 1', kind: 'other' }] }, result: { targets: [{ took: 8 }] } };

  it('is only taken up if the model hears of it, and otherwise waits for the next turn', async () => {
    const swing = action(TORDEK.id, SWING as unknown as DoneAction['action']);
    const lost = action(TORDEK.id, { kind: 'hp', before: { value: 12, temp: 0 }, after: { value: 4, temp: 0 } });
    store.did(swing, lost);
    const { call } = executor();
    await call(...HIT);
    expect(store.claimed.size).toBe(0);
    await call('apply_damage', { character: 'Tordek', damage: [{ amount: 8, type: 'fire' }] });
    expect([...store.claimed]).toEqual([lost.actionId]);
  });

  it('after the DM had done it with cards is not applied again, unless it comes on top', async () => {
    store.did(action(TORDEK.id, SWING as unknown as DoneAction['action']));
    store.round.steps = [usedBefore];
    const { call } = executor();
    expect(json(await call(...HIT))).toMatchObject({ alreadyDone: true, earlier: [{ result: { targets: [{ took: 8 }] } }] });
    expect(foundry.sent('apply_damage')).toEqual([]);
    // Another target, or damage that no player has to do with.
    expect(json(await call('apply_damage', { ...HIT[1], character: 'Goblin 2' }))).not.toHaveProperty('alreadyDone');
    expect(json(await call(HIT[0], { ...HIT[1], further_to: 1 }))).not.toHaveProperty('alreadyDone');
  });

  it('does not stop damage in a turn without anything done in Foundry', async () => {
    store.round.steps = [usedBefore];
    expect(json(await executor().call(...HIT))).not.toHaveProperty('alreadyDone');
  });

  it('and was settled in an earlier turn of the round is not done again with cards', async () => {
    foundry.answers.use_item = () => used();
    store.round.actions = [action(TORDEK.id, SWING as unknown as DoneAction['action'])];
    const { call } = executor();
    expect(json(await call(...USE))).toMatchObject({ alreadyDone: true, inFoundry: [{ who: 'Tordek' }] });
    expect(json(await call(USE[0], { ...USE[1], further_to: 1 }))).not.toHaveProperty('alreadyDone');
  });

  it('in the open stops a private turn from doing it, and is left for a public one to settle', async () => {
    foundry.answers.use_item = () => used();
    store.elsewhere = [action(TORDEK.id, SWING as unknown as DoneAction['action'])];
    const { call } = executor();
    for (const [tool, input] of [USE, HIT]) {
      const answer = await call(tool, input);
      expect(json(answer)).toMatchObject({ alreadyDone: true, inFoundry: [{ who: 'Tordek' }] });
      expect(answer.content).toMatch(/public/);
    }
    expect(store.claimed.size).toBe(0);
    expect(foundry.applied.size).toBe(2);
  });

  it('is no reason to leave out what others do, or what follows from it', async () => {
    store.did(action(TORDEK.id, { kind: 'roll', roll: 'attack', item: 'Longsword', rolls: [D20], targets: [] }));
    expect(json(await executor().call('apply_damage', { character: 'Goblin 1', damage: [{ amount: 8, type: 'slashing' }] }))).toMatchObject({ after: { value: 7 } });
  });
});

describe('one hit, with a damage card and with the damage of the sheet', () => {
  const GOB = { id: GOBLIN.id, name: 'Goblin 1', ac: 15 };
  let n = 0;
  const rolled = (kind: string, total: number, changes: object = {}): DoneAction => ({
    actionId: `a${++n}`, authorId: ANN, authorName: 'Ann', fromGm: false, creatureId: TORDEK.id, creatureName: 'Tordek', private: false, fight: null,
    action: { kind: 'roll', roll: kind, item: 'Longsword', rolls: [{ formula: 'x', total, dice: kind === 'attack' ? [{ faces: 20, results: [{ result: 10, active: true }] }] : [] }], targets: [GOB], ...changes } as unknown as DoneAction['action'],
  });
  const attack = (changes: object = {}) => rolled('attack', 18, changes);
  const damage = (changes: object = {}) => rolled('damage', 8, changes);
  const step = (name: string, input: object, result: object = {}): Step => ({ key: `${name}#${++n}`, name, input, result });
  const TORDEK_REF = { id: TORDEK.id, name: 'Tordek', kind: 'player' };
  const card = (answered = true) => step('request_roll', { character: TORDEK_REF, roll: { kind: 'dice', formula: '1d8 + 3' } }, { rolled: answered });
  const applied = (who: { id: string } = GOBLIN) => step('apply_damage', { character: { id: who.id, name: 'x', kind: 'other' }, damage: [] }, { amount: 7 });
  const HIT = { character: 'Goblin 1', damage: [{ amount: 8, type: 'slashing' }] };
  /** What comes of damage to the goblin in the turn that is told of these. */
  const settle = async (before: Exchange[], ...now: DoneAction[]) => {
    store.before = before;
    store.did(...now);
    return json(await executor().call('apply_damage', HIT));
  };
  const byCard = () => ({ actions: [attack()], steps: [card(), applied()] });

  it('is applied once if the card came first', async () => {
    const answer = await settle([byCard()], damage());
    expect(answer).toMatchObject({ alreadyDone: true, earlier: [{}, { result: { amount: 7 } }], inFoundry: [{ who: 'Tordek' }] });
    expect(foundry.sent('apply_damage')).toEqual([]);
    const further = Number(/further_to (\d+)/.exec(String(answer.note))?.[1]);
    expect(json(await executor().call('apply_damage', { ...HIT, further_to: further }))).not.toHaveProperty('alreadyDone');
  });

  it('is applied once if the sheet came first', async () => {
    store.before = [{ actions: [attack(), damage()], steps: [applied()] }];
    store.status.result = [roll(6)];
    const { call } = executor();
    await call('request_roll', { character: 'Tordek', roll: { kind: 'dice', formula: '1d8 + 3' } });
    expect(json(await call('apply_damage', HIT))).toMatchObject({ alreadyDone: true, earlier: [{ result: { amount: 7 } }] });
    // Something else that the dice were for.
    expect(json(await call('apply_damage', { ...HIT, character: 'Tordek' }))).not.toHaveProperty('alreadyDone');
  });

  it('is applied once if both came in the same turn', async () => {
    store.did(attack(), damage());
    store.status.result = [roll(6)];
    const { call } = executor();
    await call('request_roll', { character: 'Tordek', roll: { kind: 'dice', formula: '1d8 + 3' } });
    expect(json(await call('apply_damage', HIT))).not.toHaveProperty('alreadyDone');
    expect(json(await call('apply_damage', HIT))).toMatchObject({ alreadyDone: true });
    expect(foundry.sent('apply_damage')).toHaveLength(1);
  });

  it.each([
    ['after a second attack that missed', () => [rolled('attack', 9), damage()]],
    ['before a second attack with its own damage', () => [damage(), attack(), damage()]],
    ['beside an attack with something else', () => [attack({ item: 'Dagger' }), damage()]],
    ['without a target', () => [damage({ targets: [] })]],
  ])('is still seen as the same %s', async (_case, now) => {
    expect(await settle([byCard()], ...now())).toMatchObject({ alreadyDone: true });
  });

  it('is still seen as the same some turns later', async () => {
    expect(await settle([byCard(), { actions: [], steps: [] }, { actions: [attack(), damage()], steps: [applied()] }], damage())).toMatchObject({ alreadyDone: true });
  });

  it.each([
    ['with its damage', [byCard], () => [attack(), damage()]],
    ['told of before its damage', [byCard, () => ({ actions: [attack()], steps: [] })], () => [damage()]],
    ['that both came from the sheet', [() => ({ actions: [attack(), damage()], steps: [applied()] })], () => [attack(), damage()]],
    ['of an item that needs no attack', [byCard], () => [{ ...damage(), action: { kind: 'use', item: 'Burning Hands', activity: null, spellLevel: 1, targets: [] } }, damage({ item: 'Burning Hands' })]],
    ['after a card that nobody rolled', [() => ({ actions: [attack()], steps: [card(false), applied(TORDEK)] })], () => [damage()]],
    ['after a card that led to no damage', [() => ({ actions: [attack()], steps: [card()] })], () => [damage()]],
  ] as [string, (() => Exchange)[], () => DoneAction[]][])('does not stop a second hit %s', async (_case, before, now) => {
    expect(await settle(before.map((make) => make()), ...now())).not.toHaveProperty('alreadyDone');
  });

  it('does not stop a second hit with a card after a first one from the sheet, nor two with cards', async () => {
    store.before = [{ actions: [attack(), damage()], steps: [applied()] }];
    store.did(attack(), attack());
    store.status.result = [roll(6)];
    const { call } = executor();
    for (const formula of ['1d8 + 3', '1d8 + 4']) {
      await call('request_roll', { character: 'Tordek', roll: { kind: 'dice', formula } });
      expect(json(await call('apply_damage', HIT))).not.toHaveProperty('alreadyDone');
    }
  });
});

describe('the fight', () => {
  const order = fight(TORDEK).order;

  it('starts with the initiative the players roll, and without a second one', async () => {
    store.status.result = [{ ...D20, total: 17 }];
    foundry.answers.start_combat = () => ({ fight: fight(GOBLIN) });
    const start = ['start_combat', { fighters: ['Tordek', 'Goblin 1', 'Mira'], surprised: ['Goblin 1'] }] as const;
    const outcome = json(await executor().call(...start));
    expect(foundry.sent('post_roll_request')[0]).toMatchObject({ args: { requestId: 'turn-t-1-initiative-0', roll: { kind: 'initiative' } } });
    expect(foundry.sent('start_combat')).toEqual([
      { id: 'turn-t-1', name: 'start_combat', args: { fighters: [{ creatureId: TORDEK.id, initiative: 17 }, { creatureId: GOBLIN.id }, { creatureId: MIRA.id }], surprised: [GOBLIN.id] } },
    ]);
    expect(outcome).toMatchObject({ round: 1, turn: 'Goblin 1' });
    expect(json(await executor().call(start[0], { fighters: ['Goblin 1', 'Tordek'] }))).toMatchObject({ alreadyDone: true });
    foundry.state.fight = fight(GOBLIN);
    const cards = foundry.sent('post_roll_request').length;
    store.rows.length = 0;
    expect((await executor().call(...start)).isError).toBe(true);
    expect(foundry.sent('post_roll_request')).toHaveLength(cards);
  });

  it('goes on to the next one', async () => {
    foundry.state.fight = fight(GOBLIN);
    foundry.answers.next_turn = () => ({ moved: true, fight: fight(MIRA) });
    const next = ['next_turn', { ends: 'Goblin 1', round: 1 }] as const;
    expect(json(await executor().call(...next))).toMatchObject({ round: 1, turn: 'Mira', playedBy: 'you' });
    expect(args('next_turn')).toEqual([{ fightId: 'fight00000000001', round: 1, combatant: order[1]?.combatant }]);
    foundry.state.fight = fight(MIRA);
    // Another attempt is told so, though it is somebody else's turn by now.
    expect(json(await executor().call(...next))).toMatchObject({ alreadyDone: true });
    // The same words twice in one attempt mean a mistake.
    const { call } = executor();
    await call(...next);
    expect((await call(...next)).content).toMatch(/Mira.*round 1/);
    expect(foundry.sent('next_turn')).toHaveLength(1);
  });

  it('does not pass over a player whose turn has only just come', async () => {
    foundry.state.fight = fight(TORDEK);
    foundry.answers.next_turn = () => ({ moved: true, fight: fight(GOBLIN) });
    const skip = ['next_turn', { ends: 'Tordek', round: 1 }] as const;
    began = fightKey(fight(MIRA));
    expect((await executor().call(...skip)).content).toMatch(/player/);
    expect(foundry.sent('next_turn')).toEqual([]);
    // The player had it when the message came.
    began = fightKey(fight(TORDEK));
    expect((await executor().call(...skip)).isError).toBe(false);
  });

  it('passes over a player who can do nothing', async () => {
    began = null;
    foundry.state.fight = { ...fight(TORDEK), order: order.map((fighter) => ({ ...fighter, canAct: false })) };
    foundry.answers.next_turn = () => ({ moved: true, fight: fight(GOBLIN) });
    expect((await executor().call('next_turn', { ends: 'Tordek', round: 1 })).isError).toBe(false);
  });

  it('ends once, and needs to be there', async () => {
    expect((await executor().call('end_combat', { outcome: 'The goblins fled' })).isError).toBe(true);
    foundry.state.fight = fight(GOBLIN);
    foundry.answers.end_combat = () => ({ found: true });
    await executor().call('end_combat', { outcome: 'The goblins fled' });
    foundry.state.fight = null;
    expect(json(await executor().call('end_combat', { outcome: 'Over' }))).toMatchObject({ alreadyDone: true });
    expect(args('end_combat')).toEqual([{ fightId: 'fight00000000001' }]);
  });

  it('is cleared up once, after the loot was given and with those who matter left', async () => {
    foundry.state.fight = fight(GOBLIN);
    const clear = ['remove_monsters', { keep: ['Goblin 2'] }] as const;
    expect((await executor().call(...clear)).content).toMatch(/end_combat/);
    foundry.answers.end_combat = () => ({ found: true });
    const ended = json(await executor().call('end_combat', { outcome: 'The goblins gave up' }));
    // The sheets with the loot are gone after it.
    expect(ended.note).toMatch(/grant_reward[\s\S]*remove_monsters/);
    foundry.state.fight = null;
    foundry.answers.remove_monsters = () => ({ removed: ['Goblin 1'], kept: ['Goblin 2'] });
    expect(json(await executor().call(...clear))).toEqual({ removed: ['Goblin 1'], kept: ['Goblin 2'] });
    expect(args('remove_monsters')).toEqual([{ keep: ['Goblin 2'] }]);
    expect(json(await executor().call('remove_monsters', {}))).toMatchObject({ alreadyDone: true });
    expect(foundry.sent('remove_monsters')).toHaveLength(1);
    expect(store.events.at(-1)).toEqual({ kind: 'removed', data: { who: ['Goblin 1'] }, hidden: true });
  });

  it('can take away one that was kept before, by name', async () => {
    foundry.answers.remove_monsters = () => ({ removed: ['Goblin 2'], kept: [] });
    expect(json(await executor().call('remove_monsters', { remove: ['Goblin 2'] }))).toEqual({ removed: ['Goblin 2'], kept: [] });
    expect(args('remove_monsters')).toEqual([{ keep: [], remove: ['Goblin 2'] }]);
  });

  it('can wait for a player', async () => {
    await executor().call('pause_fight', { reason: 'Does Tordek react?' });
    expect(store.paused).toBe(true);
  });
});

describe('the scene', () => {
  it('is shown by name', async () => {
    foundry.answers.activate_scene = () => ({ id: SCENE, name: 'Cave' });
    await executor().call('activate_scene', { scene: 'cave' });
    expect(args('activate_scene')).toEqual([{ sceneId: SCENE }]);
    expect((await executor().call('activate_scene', { scene: 'Attic' })).content).toMatch(/Cave/);
  });

  it('has a secret door that is found opened to the players, once, and only there', async () => {
    const [door, other] = [{ id: 'wall000000000001', at: { col: 4, row: 0 } }, { id: 'wall000000000002', at: { col: 7, row: 5 } }];
    foundry.state.scene = { ...foundry.state.scene, secretDoors: [door, other] };
    foundry.answers.reveal_door = () => ({ at: door.at, locked: true });
    const find = ['reveal_secret_door', { door: door.id }] as const;
    const outcome = await executor().call(...find);
    expect(foundry.sent('reveal_door')).toEqual([{ id: 'turn-t-1', name: 'reveal_door', args: { sceneId: SCENE, doorId: door.id } }]);
    expect(json(outcome)).toMatchObject({ at: door.at, locked: true, note: expect.stringMatching(/locked/i) });
    // Players are told of the events in a recap: nothing of the other door.
    expect(store.events).toEqual([{ kind: 'door_found', data: {}, hidden: false }]);
    foundry.state.scene = { ...foundry.state.scene, secretDoors: [other] };
    expect(json(await executor().call(...find))).toMatchObject({ alreadyDone: true });
    store.rows.length = 0;
    expect((await executor().call(...find)).content).toMatch(/no secret door/i);
    expect(foundry.sent('reveal_door')).toHaveLength(1);
  });

  it('has a label of the map drawn for everyone, once, and only then tells the players of it', async () => {
    const [mill, ford] = [{ id: 'label00000000001', text: 'Old Mill', at: { col: 4, row: 0 }, shown: false }, { id: 'label00000000002', text: 'Ford', at: { col: 7, row: 5 }, shown: false }];
    foundry.state.scene = { ...foundry.state.scene, labels: [mill, ford] };
    foundry.answers.reveal_label = () => ({ text: mill.text, at: mill.at });
    const reveal = ['reveal_label', { label: mill.id }] as const;
    expect(json(await executor().call(...reveal))).toMatchObject({ text: 'Old Mill', at: mill.at, note: expect.stringMatching(/everyone/i) });
    expect(foundry.sent('reveal_label')).toEqual([{ id: 'turn-t-1', name: 'reveal_label', args: { sceneId: SCENE, labelId: mill.id } }]);
    // Nothing of the other one reaches a recap.
    expect(store.events).toEqual([{ kind: 'label_shown', data: { label: 'Old Mill' }, hidden: false }]);
    expect(json(await executor().call(...reveal))).toMatchObject({ alreadyDone: true });
    expect(foundry.sent('reveal_label')).toHaveLength(1);
  });

  it.each([['a label that is not on this map', [{ id: 'label00000000001', text: 'Old Mill', at: { col: 4, row: 0 }, shown: false }]], ['a label on a map without any', undefined]])(
    'does not show %s', async (_case, labels) => {
      foundry.state.scene = { ...foundry.state.scene, labels };
      expect((await executor().call('reveal_label', { label: 'label00000000009' })).content).toMatch(/no label/i);
      expect(foundry.sent('reveal_label')).toEqual([]);
    });

  it('has a locked door opened that was picked or whose key was used, once', async () => {
    const door = { id: 'wall000000000001', at: { col: 4, row: 0 } };
    foundry.state.scene = { ...foundry.state.scene, lockedDoors: [door] };
    foundry.answers.unlock_door = () => ({ at: door.at });
    const unlock = ['unlock_door', { door: door.id }] as const;
    expect(json(await executor().call(...unlock))).toMatchObject({ at: door.at });
    expect(foundry.sent('unlock_door')).toEqual([{ id: 'turn-t-1', name: 'unlock_door', args: { sceneId: SCENE, doorId: door.id } }]);
    expect(store.events).toEqual([{ kind: 'door_unlocked', data: {}, hidden: false }]);
    foundry.state.scene = { ...foundry.state.scene, lockedDoors: [] };
    expect(json(await executor().call(...unlock))).toMatchObject({ alreadyDone: true });
    store.rows.length = 0;
    expect((await executor().call(...unlock)).content).toMatch(/no locked door/i);
    expect(foundry.sent('unlock_door')).toHaveLength(1);
  });

  describe('that is only to look at', () => {
    beforeEach(() => Object.assign(foundry.state.scene, { picture: true }));

    it.each<[string, string, object]>([
      ['creatures', 'spawn_tokens', { entry: 'Compendium.a.b.Actor.c' }],
      ['one of the party', 'spawn_tokens', { character: 'Mira' }],
      ['moves', 'move_token', { character: 'Goblin 1', path: [{ col: 4, row: 0 }] }],
      ['a fight with anyone who stands on it', 'start_combat', { fighters: ['Tordek', 'Goblin 1'] }],
    ])('takes no %s, and nothing is asked of Foundry or the players', async (_case, name, input) => {
      const { content, isError } = await executor().call(name, input);
      expect(isError).toBe(true);
      expect(content).toMatch(/only to look at.*another map/);
      expect(foundry.sent('spawn').length + foundry.sent('move_token').length + foundry.sent('start_combat').length + foundry.sent('post_roll_request').length).toBe(0);
      expect(store.rows).toEqual([]);
    });

    it('takes creatures that are not on the map', async () => {
      foundry.answers.spawn = () => ({ creatures: [{ id: GOBLIN.id, name: 'Goblin 1', at: null }] });
      expect((await executor().call('spawn_tokens', { entry: 'Compendium.a.b.Actor.c', on_map: false })).isError).toBe(false);
    });

    it('does not keep those from a fight who are not on it', async () => {
      foundry.answers.read_scene = () => ({ scene: foundry.state.scene, scenes: [], creatures: [{ ...TORDEK, at: null }, { ...MIRA, at: null }, GOBLIN], leftOut: 0, fight: null });
      foundry.answers.start_combat = () => ({ fight: fight(MIRA) });
      store.status.result = [{ ...D20, total: 17 }];
      expect((await executor().call('start_combat', { fighters: ['Tordek', 'Mira'] })).isError).toBe(false);
      expect(foundry.sent('start_combat')).toHaveLength(1);
    });

    it('is said when it is shown again by its name', async () => {
      foundry.answers.activate_scene = () => ({ id: SCENE, name: 'Cave', picture: true });
      expect(json(await executor().call('activate_scene', { scene: 'Cave' }))).toEqual({ shown: 'Cave', lookOnly: expect.stringMatching(/only to look at/) as string });
    });

    it('is read as that, without squares', async () => {
      const { scene } = json(await executor().call('read_scene', {})) as { scene: object };
      expect(scene).toMatchObject({ name: 'Cave', lookOnly: expect.stringMatching(/only to look at/) as string });
      for (const field of ['columns', 'rows', 'perSquare', 'units', 'picture']) expect(scene).not.toHaveProperty(field);
    });
  });

  it('gets creatures once, however a later attempt splits them', async () => {
    foundry.answers.spawn = () => ({ creatures: [{ id: GOBLIN.id, name: 'Goblin 1', at: { col: 3, row: 3 } }] });
    const spawn = (changes: object = {}) => ['spawn_tokens', { entry: 'Compendium.a.b.Actor.c', count: 2, at: { col: 3, row: 3 }, ...changes }] as const;
    await executor().call(...spawn());
    expect(foundry.sent('spawn')).toEqual([{ id: 'turn-t-1', name: 'spawn', args: { entry: 'Compendium.a.b.Actor.c', count: 2, at: { col: 3, row: 3 }, disposition: 'hostile', onMap: true } }]);
    const again = executor();
    expect(json(await again.call(...spawn({ count: 1 })))).toMatchObject({ alreadyDone: true });
    expect(json(await again.call(...spawn({ count: 1, entry: 'Compendium.a.b.Actor.d' })))).toMatchObject({ alreadyDone: true });
    await again.call(...spawn({ count: 1, further_to: 1 }));
    expect(foundry.sent('spawn')).toHaveLength(2);
  });

  it('moves a token, once', async () => {
    foundry.answers.move_token = () => ({ name: 'Goblin 1', from: { col: 0, row: 0 }, to: { col: 8, row: 0 }, distance: 40, units: 'ft', speed: 30 });
    const move = ['move_token', { character: 'Goblin 1', path: [{ col: 8, row: 0 }] }] as const;
    const outcome = await executor().call(...move);
    expect(json(outcome)).toMatchObject({ distance: 40, units: 'ft', speed: 30 });
    expect(outcome.content).toMatch(/Dash/);
    expect(json(await executor().call('move_token', { character: 'Goblin 1', path: [{ col: 4, row: 0 }] }))).toMatchObject({ alreadyDone: true });
  });

  it.each([['m', 12, true], ['meters', 9, false]])('compares %s with a walking speed in feet: %s', async (units, distance, far) => {
    foundry.answers.move_token = () => ({ name: 'Goblin 1', from: { col: 0, row: 0 }, to: { col: 8, row: 0 }, distance, units, speed: 30 });
    const outcome = json(await executor().call('move_token', { character: 'Goblin 1', path: [{ col: 8, row: 0 }] }));
    expect(outcome.note !== undefined).toBe(far);
  });

  it('does not compare miles with a walking speed', async () => {
    foundry.answers.move_token = () => ({ name: 'Goblin 1', from: { col: 0, row: 0 }, to: { col: 30, row: 0 }, distance: 90, units: 'miles', speed: 30 });
    const outcome = await executor().call('move_token', { character: 'Goblin 1', path: [{ col: 30, row: 0 }] });
    expect(outcome.content).not.toMatch(/Dash/);
  });

  it('is read afresh, and so is a sheet', async () => {
    const { call } = executor();
    expect(json(await call('read_scene', {}))).toMatchObject({ scene: { name: 'Cave' } });
    await call('read_creature', { character: 'Goblin 1' });
    expect(args('read_creature')).toEqual([{ creatureId: GOBLIN.id, page: 1 }]);
    expect(store.rows).toEqual([]);
  });

  it('gets a companion once', async () => {
    foundry.answers.create_companion = () => ({ id: MIRA.id, name: 'Mira' });
    await executor().call('create_companion', { entry: 'Compendium.a.b.Actor.c', name: 'Mira' });
    expect(json(await executor().call('create_companion', { entry: 'Compendium.a.b.Actor.d', name: 'Myra' }))).toMatchObject({ alreadyDone: true });
    expect(foundry.sent('create_companion')).toHaveLength(1);
  });
});

it('tells the DM what a player used up on the sheet as well, to roll for a card', async () => {
  const fire = { roll: { formula: '1d20 + 5', total: 17, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] } };
  store.rolls.set('turn-t-1-attack-0', [fire.roll]).set('turn-t-1-damage-0', [roll(5, 'fire')]);
  store.spent.set('turn-t-1-attack-0', [{ item: 'Chromatic Orb', spellLevel: 1 }]);
  foundry.answers.use_item = () => used({ name: 'Tordek', item: { id: 'item000000000002', name: 'Chromatic Orb' }, targets: [target(GOBLIN)] });
  const outcome = json(await executor().call('use_item', { character: 'Tordek', item: 'Chromatic Orb', targets: ['Goblin 1'] }));
  expect(outcome).toMatchObject({ targets: [{ hit: true }], alsoSpentOnSheet: { what: [{ item: 'Chromatic Orb', spellLevel: 1 }], note: expect.stringMatching(/twice/) as string } });
  expect(store.events.find(({ kind }) => kind === 'use')?.secret).toMatchObject({ alsoSpentOnSheet: [{ item: 'Chromatic Orb', spellLevel: 1 }] });

  store.spent.clear();
  expect(json(await executor().call('use_item', { character: 'Tordek', item: 'Chromatic Orb', targets: ['Goblin 1'], further_to: 1 }))).not.toHaveProperty('alsoSpentOnSheet');
});
