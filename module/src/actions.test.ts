import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimedAction, watchActions } from './actions';
import { DM, PLAYER, addToken, fakeRoll, makeActor, makeItem, makeScene, stubWorld } from './fake-world';

const LONGSWORD = 'item000000000001';
const ANN = { id: PLAYER, name: 'Ann', isGM: false };
let hero: ReturnType<typeof makeActor>;
let cave: ReturnType<typeof makeScene>;
let world: ReturnType<typeof stubWorld>;
let goblin: FoundryToken;

beforeEach(() => {
  hero = makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true, hp: 20, items: [makeItem({ id: LONGSWORD, name: 'Longsword' })] });
  const kind = makeActor();
  cave = makeScene();
  world = stubWorld({ actors: [hero, kind], scenes: [cave] });
  goblin = addToken(cave as unknown as FoundryScene, { actorId: kind.id });
});
afterEach(() => vi.unstubAllGlobals());

/** A chat message as dnd5e 5.2.5 posts it when a player uses the sheet. */
const message = (dnd5e: unknown, changes: object = {}) => ({
  id: 'message000000001', author: ANN, alias: 'Tordek', speaker: { actor: hero.id, token: null, scene: null }, content: '', whisper: [], type: 'base', style: 0, rolls: [], sound: null,
  flags: { dnd5e }, ...changes,
}) as unknown as FoundryChatMessage;
const parts = () => ({
  activity: { type: 'attack', id: 'x', uuid: 'x' }, item: { type: 'weapon', id: LONGSWORD, uuid: 'x' },
  targets: [{ name: 'Goblin', img: 'x', uuid: `Scene.${cave.id}.Token.${goblin.id}.Actor.actor00000000009`, ac: 15 }],
});

describe('what a player did with the sheet', () => {
  it('tells of an item that was used, and on whom', () => {
    expect(claimedAction(message({ ...parts(), messageType: 'usage', use: { spellLevel: 2 } }), DM)).toEqual({
      type: 'action', messageId: 'message000000001', author: { userId: PLAYER, name: 'Ann', isGm: false }, creature: { id: hero.id, name: 'Tordek' }, private: false,
      action: { kind: 'use', item: 'Longsword', activity: 'attack', spellLevel: 2, targets: [{ id: `${cave.id}.${goblin.id}`, name: 'Goblin', ac: 15 }], cards: [] },
    });
  });

  it.each([[{ spellLevel: 1, consumed: { actor: [{ keyPath: 'system.spells.spell1.value', delta: -1 }] } }, true], [{ spellLevel: 1 }, undefined], [{ spellLevel: 0, consumed: {} }, undefined]])('tells whether using it took anything: %o', (use, spent) => {
    expect((claimedAction(message({ ...parts(), messageType: 'usage', use }), DM)?.action as { spent?: boolean }).spent).toBe(spent);
  });

  it('tells of its rolls, with the kind of damage', () => {
    const rolls = [fakeRoll('1d8 + 3', 8, 'slashing'), fakeRoll('1d6', 2, 'fire')];
    expect(claimedAction(message({ ...parts(), messageType: 'roll', roll: { type: 'damage' } }, { rolls, whisper: [DM] }), DM)).toMatchObject({
      private: true, action: { kind: 'roll', roll: 'damage', item: 'Longsword', rolls: [{ total: 8, type: 'slashing' }, { total: 2, type: 'fire' }] },
    });
  });

  describe('that a card of the DM may have asked for', () => {
    const card = (id: string, changes: object = {}, author: object = { id: DM, isGM: true }) =>
      ({ id: `card${id}`, author, flags: { 'claude-dungeon-master': { rollRequest: { id, actorId: hero.id, asked: [PLAYER], roll: { kind: 'death' }, advantage: 'normal', private: false, ...changes } } } });
    const told = (flags: object, rolls = [fakeRoll('1d20 + 3', 8)], ...log: object[]) => {
      const roll = message({ messageType: 'roll', ...flags }, { rolls });
      Object.assign(game, { messages: log.length ? log.map((entry) => entry === ROLL ? roll : entry) : [card('turn-1-1'), roll] });
      return claimedAction(roll, DM)?.action as { sheet?: object; cards?: string[] } | undefined;
    };
    const ROLL = {};
    beforeEach(() => Object.assign(hero.system, { skills: { prc: { ability: 'wis' } }, tools: { thief: { ability: 'dex' } } }));

    it.each([
      ['a skill', { roll: { type: 'skill', skillId: 'prc' } }, { skill: 'prc', ability: 'wis' }],
      ['a tool', { roll: { type: 'tool', toolId: 'thief' } }, { tool: 'thief', ability: 'dex' }],
      ['a tool that is not on the sheet', { roll: { type: 'tool', toolId: 'lute' } }, { tool: 'lute' }],
      ['a save', { roll: { type: 'save', ability: 'dex' } }, { ability: 'dex' }],
      ['a check', { roll: { type: 'ability', ability: 'str' } }, { ability: 'str' }],
      ['a death save', { roll: { type: 'death' } }, {}],
      ['an attack', { item: { id: LONGSWORD }, activity: { type: 'attack', id: 'dnd5eactivity000' }, roll: { type: 'attack', attackMode: 'twoHanded' } }, { itemId: LONGSWORD, activityId: 'dnd5eactivity000', mode: 'twoHanded' }],
    ])('says what exactly it was: %s', (_case, flags, sheet) => {
      expect(told(flags)).toMatchObject({ kind: 'roll', sheet, cards: ['turn-1-1'] });
      expect(told(flags)?.sheet).toEqual(sheet);
    });

    it('says whether damage was that of a critical hit', () => {
      const damage = (isCritical: boolean) => told({ ...parts(), activity: { type: 'attack', id: 'dnd5eactivity000' }, roll: { type: 'damage' } }, [Object.assign(fakeRoll('2d8 + 3', 8), { options: { isCritical } })]);
      expect(damage(true)?.sheet).toMatchObject({ critical: true });
      expect(damage(false)?.sheet).toMatchObject({ critical: false });
    });

    // The message of damage does not hold it. dnd5e takes it from the attack made with the same card of the item.
    it.each([
      ['the attack before it', [{ origin: 'usage00000000001', mode: 'twoHanded' }], 'twoHanded'],
      ['the last one', [{ origin: 'usage00000000001', mode: 'twoHanded' }, { origin: 'usage00000000001', mode: 'thrown' }], 'thrown'],
      ['no attack with another card', [{ origin: 'usage00000000002', mode: 'twoHanded' }], undefined],
      ['no attack of someone else', [{ origin: 'usage00000000001', mode: 'twoHanded', author: { id: 'player0000000002' } }], undefined],
      ['none', [], undefined],
    ])('takes the way damage was done from %s', (_case, attacks, mode) => {
      const log = attacks.map(({ origin, mode: attackMode, ...changes }, i) =>
        message({ item: { id: LONGSWORD }, originatingMessage: origin, roll: { type: 'attack', attackMode } }, { id: `attack000000000${i}`, ...changes }));
      const flags = { item: { id: LONGSWORD }, activity: { type: 'attack', id: 'dnd5eactivity000' }, originatingMessage: 'usage00000000001', roll: { type: 'damage' } };
      expect((told(flags, [fakeRoll('1d8 + 3', 8)], ...log, ROLL)?.sheet as { mode?: string }).mode).toBe(mode);
    });

    it.each([
      ['with both hands', '1d10 + 3', {}, true],
      ['with one', '1d8 + 3', {}, false],
      ['with other dice', '1d6 + 3', {}, undefined],
      ['with both, by a die of its own', '1d12 + 3', { versatile: { denomination: 12 } }, true],
      ['with a weapon that is not versatile', '1d8 + 3', { properties: new Set() }, undefined],
    ])('sees in the dice of a versatile weapon that it was held %s', (_case, formula, changes, twoHanded) => {
      const { versatile = {}, properties = new Set(['ver']) } = changes as { versatile?: object; properties?: Set<string> };
      const sword = hero.items.get(LONGSWORD) as unknown as { system: object };
      Object.assign(sword.system, { properties, damage: { base: { denomination: 8, steppedDenomination: () => 10 }, versatile } });
      const flags = { item: { id: LONGSWORD }, roll: { type: 'damage' } };
      expect((told(flags, [fakeRoll(formula, 5)])?.sheet as { twoHanded?: boolean }).twoHanded).toBe(twoHanded);
    });

    const death = { roll: { type: 'death' } };
    it.each([
      ['that was posted after it', () => [ROLL, card('a')]],
      ['that is closed', () => [card('a', { closed: 'rolled' }), ROLL]],
      ['for another character', () => [card('a', { actorId: 'actor99999999999' }), ROLL]],
      ['for another player', () => [card('a', { asked: ['player0000000002'] }), ROLL]],
      ['that the DM did not post', () => [card('a', {}, { id: PLAYER, isGM: false }), card('b', {}, { id: 'gm00000000000001', isGM: true }), ROLL]],
    ])('names no card %s', (_case, log) => {
      expect(told(death, undefined, ...log())).toMatchObject({ cards: [] });
    });

    it('names them for the use of an item too', () => {
      const use = message({ ...parts(), messageType: 'usage' });
      Object.assign(game, { messages: [card('a'), use, card('b')] });
      expect(claimedAction(use, DM)?.action).toMatchObject({ kind: 'use', cards: ['a'] });
    });

    it('names every other one, in order', () => {
      expect(told(death, undefined, card('a'), card('b'), ROLL)?.cards).toEqual(['a', 'b']);
    });

    // Such as the saving throw to keep a spell, which has a difficulty of its own.
    it.each([
      ['save', { type: 'save', ability: 'con' }, []],
      ['skill', { type: 'skill', skillId: 'prc' }, []],
      // An attack has the armour class of its target there, and a death save always 10.
      ['attack', { type: 'attack' }, ['turn-1-1']],
      ['death', { type: 'death' }, ['turn-1-1']],
    ])('knows a %s that was rolled against something else', (_kind, roll, cards) => {
      expect(told({ roll }, [Object.assign(fakeRoll('1d20 + 3', 8), { options: { target: 10 } })])).toMatchObject({ cards });
    });
  });

  it.each([
    ['something the DM did', {}, { author: { id: DM, name: 'DM', isGM: true } }],
    ['the answer to a roll card', {}, { flags: { dnd5e: { messageType: 'roll', roll: { type: 'attack' } }, 'claude-dungeon-master': { rollResult: 'turn-1' } } }],
    ['plain dice', {}, { flags: {}, rolls: [fakeRoll('1d20', 3)] }],
    ['a whisper to somebody else', {}, { whisper: ['player0000000002'] }],
    ['an actor its author does not own', {}, { speaker: { actor: null, scene: 'SCENE', token: 'TOKEN' } }],
    ['no list of targets', { targets: 'x' }, {}],
    ['a target that is nothing', { targets: [null] }, {}],
    ['no roll in it', { messageType: 'roll', roll: { type: 'attack' } }, {}],
    ['dice that cannot be', { messageType: 'roll', roll: { type: 'attack' } }, { rolls: [{ formula: '1d20', total: 7, dice: [{ faces: 20, results: [{ result: 70 }] }] }] }],
    ['flags that are nonsense', { item: 7, activity: null }, { flags: { dnd5e: 5 } }],
  ])('passes over %s', (_case, flags, changes) => {
    const speaker = 'speaker' in changes ? { speaker: { actor: null, scene: cave.id, token: goblin.id } } : {};
    expect(claimedAction(message({ ...parts(), messageType: 'usage', ...flags }, { ...changes, ...speaker }), DM)).toBeNull();
  });
});

describe('what a player did on the map', () => {
  const fightOn = () => {
    const combat = { id: 'combat0000000001', active: true, started: true, round: 1, turn: 0, turns: [], combatant: null };
    world.combats.push(combat as unknown as FoundryCombat);
  };
  const move = (token: FoundryToken, user: object = ANN) => world.call('moveToken', token, { origin: { x: 500, y: 400 }, destination: { x: 800, y: 500 } }, {}, user);

  it('keeps a move during a fight until it was received', () => {
    const changed = vi.fn();
    const log = watchActions(DM, changed);
    const token = addToken(cave as unknown as FoundryScene, { actorId: hero.id, actorLink: true });
    move(token);
    expect(log.waiting()).toEqual([]);
    fightOn();
    move(token);
    move(token, { id: DM, name: 'DM', isGM: true });
    expect(log.waiting()).toMatchObject([{ creature: { id: hero.id }, author: { userId: PLAYER }, action: { kind: 'move', from: { col: 0, row: 0 }, to: { col: 3, row: 1 }, feet: 15 } }]);
    expect(changed).toHaveBeenCalledOnce();
    log.received(log.waiting()[0]?.messageId ?? '');
    expect(log.waiting()).toEqual([]);
  });

  it('tells of hit points that somebody else changed', () => {
    const log = watchActions(DM, vi.fn());
    const update = (options: object, userId = PLAYER) => world.call('updateActor', hero, {}, options, userId);
    hero.system.attributes.hp.value = 12;
    update({ dnd5e: { hp: { value: 20, temp: null } } });
    update({ dnd5e: { hp: { value: 20, temp: null } } }, DM);
    update({});
    update({ dnd5e: { hp: { value: 12, temp: 0 } } });
    expect(log.waiting()).toMatchObject([{ creature: { name: 'Tordek' }, action: { kind: 'hp', before: { value: 20, temp: 0 }, after: { value: 12, temp: 0 } } }]);
  });

  it('is not held up by something that cannot be read', () => {
    const log = watchActions(DM, vi.fn());
    world.call('updateActor', { system: null }, {}, { dnd5e: { hp: { value: 'x' } } }, PLAYER);
    world.call('moveToken', null, null, {}, ANN);
    expect(log.waiting()).toEqual([]);
  });
});
