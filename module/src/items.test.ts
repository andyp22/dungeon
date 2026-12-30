import { type CommandArgs, commands } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeActor, addToken, fakeRoll, makeActor, makeItem, makeScene, stubWorld } from './fake-world';
import { rollForCreature, useItem } from './items';
import { Rejection } from './rejection';

const SWORD = 'item000000000001';
const HIT = 'activity00000001';
const { stubGlobal } = vi;

let d20: number;
/** Every roll that was made: its formula and options. */
let made: { formula: string; options: Record<string, unknown> }[];

/** An activity with the shape of dnd5e 5.2.5. */
function activity(changes: Record<string, unknown> = {}) {
  const usage = { scaling: 0 };
  return {
    id: HIT, name: 'Attack', type: 'attack', canUse: true, criticalThreshold: 20,
    attack: { type: { value: 'melee' } },
    range: { value: null, units: 'self' },
    use: vi.fn(() => Promise.resolve({ updates: {} })),
    _prepareUsageConfig: vi.fn(() => usage),
    _prepareUsageUpdates: vi.fn(() => Promise.resolve({})),
    getAttackData: vi.fn(() => ({ parts: ['@mod', '2'], data: { mod: 3 } })),
    getDamageConfig: vi.fn(() => ({ rolls: [{ parts: ['1d6', '@mod'], data: { mod: 3 }, options: { type: 'slashing', properties: [] } }] })),
    ...changes,
  };
}
const holding = (activities: ReturnType<typeof activity>[], changes: object = {}, system: object = {}) =>
  makeItem({ id: SWORD, name: 'Scimitar', type: 'weapon', ...changes }, {
    properties: new Set(), range: { value: null, long: null, reach: 5, units: 'ft' }, attackModes: [{ value: 'oneHanded' }], ammunitionOptions: [],
    activities: Object.assign([...activities], { get: (id: string) => activities.find((one) => one.id === id) }), ...system,
  });

/** A goblin at the corner, and a hero some squares away. */
function table(items: FoundryItem[], squaresAway = 1, blocks?: (from: FoundryPoint, to: FoundryPoint) => boolean) {
  const goblin = makeActor({ items });
  const hero = makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true, ac: 15, hp: 20 });
  const cave = makeScene(blocks ? { blocks } : {});
  stubWorld({ actors: [goblin, hero], scenes: [cave] });
  const scene = cave as unknown as FoundryScene;
  const token = addToken(scene, { actorId: goblin.id, x: 500, y: 400 });
  addToken(scene, { actorId: hero.id, actorLink: true, x: 500 + squaresAway * 100, y: 400 });
  const own = token.actor as unknown as FakeActor;
  class Rolled {
    constructor(formula: string, _data: object, options: Record<string, unknown>) {
      made.push({ formula, options });
      return formula.startsWith('1d20') ? fakeRoll('1d20 + 5', d20 + 5) : fakeRoll('1d6 + 3', 7, options.type as string);
    }
  }
  stubGlobal('CONFIG', { ...CONFIG, Dice: { D20Roll: Rolled, DamageRoll: Rolled } });
  return { goblin: own, hero, cave: scene, id: `${cave.id}.${token.id}` };
}
const use = async (creatureId: string, changes: Partial<CommandArgs<'use_item'>> = {}) => {
  const result = await useItem({ creatureId, item: 'scimitar', targets: [], advantage: 'normal', roll: true, ...changes });
  // The other side refuses anything else.
  return commands.use_item.data.parse(result);
};

beforeEach(() => {
  d20 = 10;
  made = [];
});
afterEach(() => vi.unstubAllGlobals());

describe('a wall in the way', () => {
  it('that hides the whole target stops an attack before anything is used up', async () => {
    const hit = activity();
    const { id, hero } = table([holding([hit])], 1, () => true);
    await expect(use(id, { targets: [hero.id] })).rejects.toThrow(/cannot see Tordek/);
    expect(hit.use).not.toHaveBeenCalled();
    expect(made).toEqual([]);
  });

  it('that leaves a corner of the target in sight does not', async () => {
    // The hero's square runs from 600 to 700: only its lower corners show.
    const { id, hero } = table([holding([activity()])], 1, (_from, to) => to.y <= 450);
    await expect(use(id, { targets: [hero.id] })).resolves.toMatchObject({ targets: [{ id: hero.id }] });
  });

  it('does not stop what covers an area', async () => {
    const burst = activity({ type: 'save', target: { template: { type: 'sphere' } }, save: { ability: new Set(['dex']), dc: { value: 12 } } });
    const { id, hero } = table([holding([burst])], 1, () => true);
    await expect(use(id, { targets: [hero.id] })).resolves.toMatchObject({ targets: [{ id: hero.id }] });
  });
});

describe('an attack', () => {
  it('is rolled unseen, with the numbers of the sheet, and compared with the armour', async () => {
    const hit = activity();
    const { id, hero } = table([holding([hit])]);
    const result = await use(id, { targets: [hero.id], bonus: '1d4' });
    expect(result).toMatchObject({
      name: 'Goblin', item: { id: SWORD, name: 'Scimitar' }, activity: { id: HIT, type: 'attack' }, criticalAt: 20, save: null,
      targets: [{ id: hero.id, name: 'Tordek', kind: 'player', ac: 15, feet: 5, attack: { hit: true, critical: false, roll: { total: 15 } }, damage: [{ total: 7, type: 'slashing' }] }],
    });
    expect(made.map(({ formula }) => formula)).toEqual(['1d20 + @mod + 2 + 1d4', '1d6 + @mod']);
    expect(hit.use).toHaveBeenCalledExactlyOnceWith({ create: false, subsequentActions: false }, { configure: false }, { create: false });
    // It says so and does no more: the hit points are changed by a command of their own.
    expect(hero.applyDamage).not.toHaveBeenCalled();
  });

  it.each([
    [1, 99, false, false],
    [20, -99, true, true],
  ])('a natural %i decides', async (natural, ac, hit, critical) => {
    d20 = natural;
    const { id, hero } = table([holding([activity()])]);
    hero.system.attributes.ac.value = ac === 99 ? 0 : 99;
    const [target] = (await use(id, { targets: [hero.id] })).targets;
    expect(target?.attack).toMatchObject({ hit, critical });
    expect(target?.damage === null).toBe(!hit);
    if (critical) expect(made[1]?.options).toMatchObject({ isCritical: true });
  });

  it('that hits someone helpless beside the attacker is critical', async () => {
    const { id, hero } = table([holding([activity()])]);
    hero.statuses.add('paralyzed');
    expect((await use(id, { targets: [hero.id] })).targets[0]?.attack).toMatchObject({ critical: true });
  });

  it('takes a target more than once', async () => {
    const { id, hero } = table([holding([activity()])]);
    expect((await use(id, { targets: [hero.id, hero.id] })).targets).toHaveLength(2);
  });

  it.each([
    ['no target', { targets: [] }, /target/],
    ['an item that is not there', { item: 'Halberd' }, /Scimitar/],
    ['something the item cannot do', { activity: 'heal' }, /Attack/],
  ])('is refused with %s', async (_case, changes, why) => {
    const hit = activity();
    const { id, hero } = table([holding([hit])]);
    await expect(use(id, { targets: [hero.id], ...changes })).rejects.toThrow(why);
    expect(hit.use).not.toHaveBeenCalled();
  });

  it('is refused out of reach', async () => {
    const hit = activity();
    const { id, hero } = table([holding([hit])], 3);
    await expect(use(id, { targets: [hero.id] })).rejects.toThrow(/15 feet away.*5/);
    expect(hit.use).not.toHaveBeenCalled();
  });

  // One square is one step, however large. Whoever stands in the next one can be hit.
  it.each([[1, 5], [2, 15]])('counts %i squares of 10 feet as %i', async (squares, feet) => {
    const { id, hero, cave } = table([holding([activity()], {}, { range: { value: null, long: null, reach: 20, units: 'ft' } })], squares);
    cave.grid.distance = 10;
    expect((await use(id, { targets: [hero.id] })).targets[0]).toMatchObject({ feet });
  });

  it('throws a weapon that can be thrown, at a disadvantage from far away', async () => {
    const dagger = () => holding([activity()], {}, {
      properties: new Set(['thr']), range: { value: 20, long: 60, reach: 5, units: 'ft' }, attackModes: [{ value: 'oneHanded' }, { value: 'thrown' }], quantity: 2,
    });
    const near = table([dagger()], 4);
    expect((await use(near.id, { targets: [near.hero.id] })).targets[0]).toMatchObject({ advantage: 'normal', feet: 20 });
    expect(near.goblin.items.get(SWORD)?.system.quantity).toBe(1);
    const far = table([dagger()], 8);
    expect((await use(far.id, { targets: [far.hero.id] })).targets[0]?.advantage).toBe('disadvantage');
    expect((await use(far.id, { targets: [far.hero.id], advantage: 'advantage' })).targets[0]?.advantage).toBe('normal');
  });

  it('uses up an arrow for each shot, and stops without any', async () => {
    const arrows = makeItem({ name: 'Arrows', type: 'consumable' }, { quantity: 1, properties: new Set() });
    const bow = holding([activity({ attack: { type: { value: 'ranged' } } })], {}, {
      properties: new Set(['amm']), range: { value: 80, long: 320, reach: null, units: 'ft' }, attackModes: [{ value: 'twoHanded' }], ammunitionOptions: [{ value: arrows.id, item: arrows }],
    });
    const { id, hero } = table([bow, arrows], 4);
    await use(id, { targets: [hero.id] });
    expect(arrows.system.quantity).toBe(0);
    await expect(use(id, { targets: [hero.id] })).rejects.toThrow(/ammunition/);
  });

  it('of a player is not rolled here, only paid for', async () => {
    const hit = activity();
    const { id, hero } = table([holding([hit])]);
    expect(await use(id, { targets: [hero.id], roll: false })).toMatchObject({ targets: [{ ac: 15, attack: null, damage: null }], hasDamage: true });
    expect(hit.use).toHaveBeenCalledOnce();
    expect(made).toEqual([]);
  });
});

describe('a spell', () => {
  const save = { ability: new Set(['dex']), dc: { value: 13 } };
  const fireball = (changes: object = {}) => activity({ id: 'activity00000002', name: 'Fireball', type: 'save', save, damage: { onSave: 'half', parts: [{}] }, attack: undefined, range: { value: 150, units: 'ft' }, ...changes });

  it('with a save gives its difficulty and one damage roll for all', async () => {
    const { id, hero } = table([holding([fireball()], { type: 'spell', name: 'Fireball' }, { level: 3 })], 10);
    expect(await use(id, { item: 'Fireball', targets: [hero.id] })).toMatchObject({
      save: { abilities: ['dex'], dc: 13, onSave: 'half' }, damage: [{ total: 7 }], magical: true, criticalAt: null, targets: [{ attack: null, damage: null }],
    });
  });

  it('is cast with the slot that was asked for, and grows with it', async () => {
    const cast = fireball({ _prepareUsageConfig: vi.fn(() => ({ scaling: 2 })) });
    const { id } = table([holding([cast], { type: 'spell', name: 'Fireball' }, { level: 3 })]);
    expect(await use(id, { item: 'Fireball', slotLevel: 5 })).toMatchObject({ scaling: 2 });
    expect(cast.use).toHaveBeenCalledWith(expect.objectContaining({ spell: { slot: 'spell5' } }), { configure: false }, { create: false });
    expect(cast.getDamageConfig).toHaveBeenCalledWith(expect.objectContaining({ scaling: 2 }));
    await expect(use(id, { item: 'Fireball', slotLevel: 2 })).rejects.toThrow(/level 3/);
  });

  it('is refused with the reason of dnd5e when there is no slot left', async () => {
    const cast = fireball({ _prepareUsageUpdates: vi.fn(() => Promise.resolve([new Error('No spell slots left')])) });
    const { id } = table([holding([cast], { type: 'spell', name: 'Fireball' }, { level: 3 })]);
    await expect(use(id, { item: 'Fireball' })).rejects.toThrow(/No spell slots left/);
    await expect(use(id, { item: 'Fireball' })).rejects.toThrow(Rejection);
    expect(cast.use).not.toHaveBeenCalled();
  });

  it('that needs a hand in Foundry is refused', async () => {
    const { id } = table([holding([fireball({ type: 'summon' })], { name: 'Fireball' })]);
    await expect(use(id, { item: 'Fireball' })).rejects.toThrow(/summon/);
  });

  it('chooses what the item does by name', async () => {
    const { id, hero } = table([holding([activity(), fireball()])]);
    expect(await use(id, { activity: 'fireball', targets: [hero.id] })).toMatchObject({ activity: { name: 'Fireball' }, others: ['Attack'] });
  });
});

describe('rolling for a creature', () => {
  it('uses its sheet and posts nothing', async () => {
    const { id, goblin } = table([]);
    expect(await rollForCreature({ creatureId: id, roll: { kind: 'save', ability: 'dex' }, advantage: 'advantage', bonus: '1d4' })).toMatchObject({ name: 'Goblin', roll: { total: 12 } });
    expect(goblin.rollSavingThrow).toHaveBeenCalledExactlyOnceWith({ ability: 'dex', advantage: true, rolls: [{ parts: ['1d4'] }] }, { configure: false }, { create: false });
  });

  it('is not done for a player', async () => {
    const { hero } = table([]);
    await expect(rollForCreature({ creatureId: hero.id, roll: { kind: 'save', ability: 'dex' }, advantage: 'normal' })).rejects.toThrow(Rejection);
  });

  it('makes a death saving throw only for one of the party who is down', async () => {
    const { id } = table([]);
    await expect(rollForCreature({ creatureId: id, roll: { kind: 'death' }, advantage: 'normal' })).rejects.toThrow(Rejection);
  });
});
