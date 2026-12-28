import { ABILITIES, CHARACTER_LIMITS, SKILLS, characterSchema } from '@dungeon/shared';
import { describe, expect, it, vi } from 'vitest';
import { applyDamage, giveReward, heal, playerCharacter, readCharacters, rest, setCondition, setExhaustion } from './actors';
import { companionFlags, makeActor } from './fake-world';
import { Rejection } from './rejection';

const ID = 'actor00000000001';
const USERS = [
  { id: 'dmUser0000000001', name: 'DM', isGM: true },
  { id: 'player0000000001', name: 'Ann', isGM: false },
  { id: 'player0000000002', name: 'Bob', isGM: false },
];

/** A character with the shape of dnd5e 5.2.5, as far as it is used. */
function hero(changes: Record<string, unknown> = {}) {
  const actor = {
    id: ID,
    name: 'Tordek',
    type: 'character',
    hasPlayerOwner: true,
    statuses: new Set(['prone']),
    items: [
      { id: 'i1', name: 'Fighter', type: 'class', system: { levels: 3, identifier: 'fighter' } },
      { id: 'i2', name: 'Champion', type: 'subclass', system: { classIdentifier: 'fighter' } },
      { id: 'i3', name: 'Rope', type: 'loot', system: { quantity: 1 } },
      { id: 'i4', name: 'Longsword', type: 'weapon', system: { quantity: 1, equipped: true, attuned: false } },
      { id: 'i5', name: 'Shield', type: 'spell', system: {} },
      { id: 'i6', name: 'Second Wind', type: 'feat', system: {} },
    ],
    system: {
      abilities: Object.fromEntries(ABILITIES.map((key) => [key, { value: 14, mod: 2, save: { value: 4 } }])),
      skills: Object.fromEntries(SKILLS.map((key) => [key, { total: 3, passive: 13 }])),
      attributes: {
        hp: { value: 20, max: 28, temp: null as number | null, effectiveMax: 28 }, ac: { value: 16 }, exhaustion: 0, inspiration: false, death: { success: 0, failure: 0 },
      },
      details: { level: 3, xp: { value: 900 }, race: { name: 'Dwarf' } },
      traits: { ci: { value: new Set(['poisoned']) } },
      spells: { spell1: { value: 1, max: 2, level: 1 }, spell2: { value: 0, max: 0, level: 2 }, pact: { value: 1, max: 1, level: 1 } },
      currency: { pp: 0, gp: 10, ep: 0, sp: 0, cp: 3 },
    },
    testUserPermission: (user: { isGM: boolean; name: string }) => user.isGM || user.name === 'Ann',
    update: vi.fn((data: Record<string, unknown>) => {
      if ('system.attributes.hp.value' in data) actor.system.attributes.hp.value = data['system.attributes.hp.value'] as number;
      // dnd5e reads the level from an effect that it changes on its own once the update is done.
      if ('system.attributes.exhaustion' in data) setTimeout(() => (actor.system.attributes.exhaustion = data['system.attributes.exhaustion'] as number), 30);
      return Promise.resolve();
    }),
    calculateDamage: vi.fn((parts: { value: number }[]) => ({ amount: parts.reduce((sum, { value }) => sum + value, 0), temp: 0 })),
    applyDamage: vi.fn((parts: { value: number }[]) => actor.update({ 'system.attributes.hp.value': 20 - parts.reduce((sum, { value }) => sum + value, 0) })),
    toggleStatusEffect: vi.fn((status: string, { active }: { active: boolean }) => {
      if (active) actor.statuses.add(status);
      else actor.statuses.delete(status);
      return Promise.resolve();
    }),
    createEmbeddedDocuments: vi.fn(() => Promise.resolve([])),
    ...changes,
  };
  return actor;
}
const as = (actor: unknown) => actor as FoundryActor;
const found = (actor: unknown, kind: 'player' | 'companion' | 'other' = 'player') => ({ id: ID, name: 'Tordek', actor: as(actor), token: null, kind });

describe('reading', () => {
  it('gives the characters players own, as the protocol wants them', () => {
    const { characters, leftOut } = readCharacters([as(hero()), as(hero({ hasPlayerOwner: false })), as(hero({ type: 'npc' }))], USERS);
    expect(leftOut).toBe(0);
    expect(characters).toHaveLength(1);
    expect(characterSchema.parse(characters[0])).toMatchObject({
      name: 'Tordek', players: ['Ann'], race: 'Dwarf', classes: [{ name: 'Fighter', subclass: 'Champion', level: 3 }],
      hp: { value: 20, max: 28, temp: 0 }, ac: 16, passivePerception: 13, conditions: ['prone'], xp: 900,
      spellSlots: [{ level: 1, left: 1, max: 2, pact: false }, { level: 1, left: 1, max: 1, pact: true }],
      spells: ['Shield'],
      // What is worn or wielded comes first, in case the list is cut.
      items: [{ name: 'Longsword', equipped: true }, { name: 'Rope' }],
      currency: { gp: 10, cp: 3 }, abilities: { str: { score: 14, modifier: 2, save: 4 } }, skills: { prc: 3 },
    });
  });

  // A player can write anything into the sheet they own.
  it.each([
    ['that breaks when it is read', { system: {} }],
    ['the protocol would refuse', { system: { ...hero().system, details: { level: 'x', xp: { value: 1 }, race: null } } }],
    ['with a number that is none', { system: { ...hero().system, currency: { gp: NaN } } }],
  ])('leaves out a character %s, and keeps the others', (_case, changes) => {
    const { characters, leftOut } = readCharacters([as(hero(changes)), as(hero({ name: 'Mialee' }))], USERS);
    expect(characters.map(({ name }) => name)).toEqual(['Mialee']);
    expect(leftOut).toBe(1);
  });

  it('stays within the protocol, however much a character carries', () => {
    const items = Array.from({ length: 500 }, (_, i) => ({ id: `${i}`, name: 'x'.repeat(5_000), type: i % 2 ? 'loot' : 'spell', system: i % 2 ? { quantity: 1 } : {} }));
    const many = Array.from({ length: 20 }, () => as(hero({ items, name: 'y'.repeat(5_000) })));
    const { characters, leftOut } = readCharacters(many, USERS);
    expect(leftOut).toBe(20 - CHARACTER_LIMITS.characters);
    for (const character of characters) characterSchema.parse(character);
    expect(characters[0]?.leftOut).toBe(250 - CHARACTER_LIMITS.items + 250 - CHARACTER_LIMITS.spells);
  });

  it.each([
    ['nobody', undefined],
    ['a monster', hero({ type: 'npc' })],
    ["a character no player owns", hero({ hasPlayerOwner: false })],
  ])('refuses %s as a character to act on', (_case, actor) => {
    expect(() => playerCharacter({ get: () => actor && as(actor) }, ID)).toThrow(Rejection);
  });
});

describe('hit points', () => {
  it('are lost through dnd5e, by type', async () => {
    const actor = hero();
    actor.calculateDamage.mockReturnValue({ amount: 5, temp: 0 });
    const change = await applyDamage(found(actor), [{ amount: 10, type: 'slashing' }], true);
    expect(actor.applyDamage).toHaveBeenCalledExactlyOnceWith([{ value: 10, type: 'slashing', properties: new Set(['mgc']) }]);
    expect(change).toEqual({ name: 'Tordek', kind: 'player', amount: 5, before: { value: 20, temp: 0 }, after: { value: 10, temp: 0 }, max: 28 });
  });

  it.each([
    [false, 'healing'],
    [true, 'temphp'],
  ])('come back through dnd5e, temporary: %s', async (temporary, type) => {
    const actor = hero();
    await heal(found(actor), 5, temporary);
    expect(actor.applyDamage).toHaveBeenCalledExactlyOnceWith([{ value: 5, type }]);
  });
});

describe('at 0 hit points', () => {
  it('a monster is dead until it is healed, and a hero is not', async () => {
    const goblin = makeActor({ hp: 7 });
    await applyDamage(found(goblin, 'other'), [{ amount: 9, type: 'fire' }], false);
    expect([...goblin.statuses]).toEqual(['dead']);
    await heal(found(goblin, 'other'), 3, false);
    expect([...goblin.statuses]).toEqual([]);
    const mira = makeActor({ hp: 7 });
    await applyDamage(found(mira, 'companion'), [{ amount: 9, type: 'fire' }], false);
    expect([...mira.statuses]).toEqual([]);
  });

  it('more damage fails death saving throws, two for a critical hit', async () => {
    const mira = makeActor({ hp: 7 });
    const hit = (critical?: boolean) => applyDamage(found(mira, 'companion'), [{ amount: 9, type: 'fire' }], false, critical);
    expect(await hit()).not.toHaveProperty('failures');
    expect(await hit()).toMatchObject({ failures: 1 });
    expect(await hit(true)).toMatchObject({ failures: 3 });
    expect(mira.system.attributes.death.failure).toBe(3);
  });
});

it('reads a companion that is one of the people of a rulebook', () => {
  const mira = makeActor({ name: 'Mira', flags: companionFlags });
  Object.assign(mira.system.details, { level: undefined });
  const { characters } = readCharacters([as(mira), as(hero())], USERS);
  expect(characters).toMatchObject([{ name: 'Mira', companion: true, level: 0, xp: null }, { name: 'Tordek', companion: false }]);
});

it('ends the spell that is held, and starts none', async () => {
  const mira = makeActor();
  mira.statuses.add('concentrating');
  expect(await setCondition(as(mira), 'concentrating', false)).toMatchObject({ active: false });
  expect(mira.endConcentration).toHaveBeenCalledOnce();
  await expect(setCondition(as(mira), 'concentrating', true)).rejects.toThrow(Rejection);
});

describe('conditions', () => {
  it('are set and lifted', async () => {
    const actor = hero();
    expect(await setCondition(as(actor), 'stunned', true)).toEqual({ name: 'Tordek', active: true });
    expect(await setCondition(as(actor), 'prone', false)).toEqual({ name: 'Tordek', active: false });
  });

  it('are refused to one who is immune', async () => {
    const actor = hero();
    await expect(setCondition(as(actor), 'poisoned', true)).rejects.toThrow(Rejection);
    expect(actor.toggleStatusEffect).not.toHaveBeenCalled();
    await setCondition(as(actor), 'poisoned', false);
  });

  it('have levels of exhaustion', async () => {
    const actor = hero();
    expect(await setExhaustion(as(actor), 2)).toEqual({ name: 'Tordek', level: 2 });
    expect(actor.update).toHaveBeenCalledExactlyOnceWith({ 'system.attributes.exhaustion': 2 });
    expect(actor.system.attributes.exhaustion).toBe(2);
    expect(await setExhaustion(as(actor), 0)).toEqual({ name: 'Tordek', level: 0 });
  });

  it('do not claim a level that never shows on the sheet', async () => {
    vi.useFakeTimers();
    const setting = setExhaustion(as(hero({ update: vi.fn(() => Promise.resolve()) })), 2).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    const failure = await setting;
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(Rejection);
  });
});

describe('a reward', () => {
  const sword = { name: 'Sword' };
  const items = (found = true) => ({ xpInUse: true, itemData: vi.fn(() => (found ? Promise.resolve({ name: 'Sword', data: [sword] }) : Promise.reject(new Rejection('none')))) });

  it('is added to what the character has, in one change', async () => {
    const actor = hero();
    const result = await giveReward(as(actor), { xp: 100, currency: { gp: 5, cp: 0 }, items: [{ entry: 'e', quantity: 2 }] }, items());
    expect(result).toEqual({ name: 'Tordek', xp: 1000, items: ['Sword'] });
    expect(actor.update).toHaveBeenCalledExactlyOnceWith({ 'system.details.xp.value': 1000, 'system.currency.gp': 15 });
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledExactlyOnceWith('Item', [sword], { keepId: true });
  });

  it('changes nothing when an item cannot be found, or the world has no experience points', async () => {
    const actor = hero();
    await expect(giveReward(as(actor), { xp: 100, items: [{ entry: 'e', quantity: 1 }] }, items(false))).rejects.toThrow(Rejection);
    await expect(giveReward(as(actor), { xp: 100 }, { ...items(), xpInUse: false })).rejects.toThrow(Rejection);
    expect(actor.update).not.toHaveBeenCalled();
  });

  it('that breaks half way says what was given', async () => {
    const actor = hero({ createEmbeddedDocuments: vi.fn(() => Promise.reject(new Error('disk full'))) });
    const failure = await giveReward(as(actor), { xp: 1, items: [{ entry: 'e', quantity: 1 }] }, items()).catch((error: unknown) => error);
    expect(failure).not.toBeInstanceOf(Rejection);
    expect(String(failure)).toMatch(/experience and coins were given.*items may be missing/i);
  });
});

describe('a rest', () => {
  const companion = (hp: number) => {
    const actor = makeActor({ name: 'Mira', flags: companionFlags });
    actor.system.attributes.hp.value = hp;
    const rested = () => Promise.resolve(void (actor.system.attributes.hp.value = actor.system.attributes.hp.max));
    return Object.assign(actor, { longRest: vi.fn(rested), shortRest: vi.fn(rested) });
  };
  const found = (actor: ReturnType<typeof companion>, kind: 'companion' | 'player' = 'companion') => ({ id: actor.id, name: actor.name, kind, token: null, actor: actor as unknown as FoundryActor });

  it('of a companion is taken as dnd5e takes it, without asking anything', async () => {
    const mira = companion(2);
    expect(await rest(found(mira), 'long')).toEqual({ name: 'Mira', before: 2, after: 7, max: 7 });
    expect(mira.longRest).toHaveBeenCalledExactlyOnceWith({ dialog: false, chat: false, newDay: true });
    await rest(found(mira), 'short');
    expect(mira.shortRest).toHaveBeenCalledExactlyOnceWith({ dialog: false, chat: false, autoHD: true });
  });

  it('is left to the player for their own character', async () => {
    const mira = companion(2);
    await expect(rest(found(mira, 'player'), 'long')).rejects.toThrow(/player/);
    expect(mira.longRest).not.toHaveBeenCalled();
  });
});
