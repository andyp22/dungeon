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
      action: { kind: 'use', item: 'Longsword', activity: 'attack', spellLevel: 2, targets: [{ id: `${cave.id}.${goblin.id}`, name: 'Goblin', ac: 15 }] },
    });
  });

  it('tells of its rolls, with the kind of damage', () => {
    const rolls = [fakeRoll('1d8 + 3', 8, 'slashing'), fakeRoll('1d6', 2, 'fire')];
    expect(claimedAction(message({ ...parts(), messageType: 'roll', roll: { type: 'damage' } }, { rolls, whisper: [DM] }), DM)).toMatchObject({
      private: true, action: { kind: 'roll', roll: 'damage', item: 'Longsword', rolls: [{ total: 8, type: 'slashing' }, { total: 2, type: 'fire' }] },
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
