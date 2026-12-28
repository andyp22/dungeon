import { afterEach, describe, expect, it, vi } from 'vitest';
import { findCreature } from './creatures';
import { addToken, compendiumDocument, companionFlags, makeActor, makeScene, stubWorld } from './fake-world';
import { Rejection } from './rejection';
import { activateScene, createCompanion, moveToken, revealDoor, spawn } from './scenes';

afterEach(() => vi.unstubAllGlobals());

const as = (scene: ReturnType<typeof makeScene>) => scene as unknown as FoundryScene;
const from = (document: FoundryDocument) => ({ entry: vi.fn(() => Promise.resolve({ document, entry: (document as { uuid?: string }).uuid ?? '' })) });
const GOBLIN = compendiumDocument('Goblin', { type: 'npc', hp: 7 });
const goblins = { entry: GOBLIN.uuid, count: 3, disposition: 'hostile' as const, onMap: true };

describe('bringing in creatures', () => {
  it('puts numbered tokens in the open on free squares', async () => {
    const cave = makeScene();
    const { create } = stubWorld({ scenes: [cave] });
    const { creatures } = await spawn('c1', { ...goblins, at: { col: 0, row: 0 } }, from(GOBLIN));
    expect(creatures.map(({ name }) => name)).toEqual(['Goblin 1', 'Goblin 2', 'Goblin 3']);
    expect(new Set(creatures.map(({ at }) => JSON.stringify(at))).size).toBe(3);
    expect(creatures[0]?.at).toEqual({ col: 0, row: 0 });
    for (const token of as(cave).tokens) expect(token).toMatchObject({ hidden: false, disposition: -1, actorLink: false });
    // Nobody may open its sheet.
    expect(create.actors.mock.calls[0]?.[0]).toMatchObject([{ ownership: { default: 0 } }]);
    for (const { id } of creatures) expect(findCreature(id).actor.system.attributes.hp.value).toBe(7);
  });

  it('does it once, though the record of it was lost, and makes the kind of monster once', async () => {
    const cave = makeScene();
    const { create } = stubWorld({ scenes: [cave] });
    const first = await spawn('c1', goblins, from(GOBLIN));
    expect(await spawn('c1', goblins, from(GOBLIN))).toEqual(first);
    expect([...as(cave).tokens]).toHaveLength(3);
    const more = await spawn('c2', { ...goblins, count: 1 }, from(GOBLIN));
    expect(more.creatures.map(({ name }) => name)).toEqual(['Goblin 4']);
    expect(create.actors).toHaveBeenCalledOnce();
  });

  it('gives a single one its own name', async () => {
    stubWorld({ scenes: [makeScene()] });
    const { creatures } = await spawn('c1', { ...goblins, count: 1, name: 'Snarl' }, from(GOBLIN));
    expect(creatures).toMatchObject([{ name: 'Snarl' }]);
  });

  it('puts one of the party on the map, once', async () => {
    const hero = makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true });
    const cave = makeScene();
    stubWorld({ actors: [hero], scenes: [cave] });
    const args = { creatureId: hero.id, count: 1, disposition: 'friendly' as const, onMap: true };
    expect(await spawn('c1', args, from(GOBLIN))).toMatchObject({ creatures: [{ id: hero.id, name: 'Tordek' }] });
    expect([...as(cave).tokens]).toMatchObject([{ actorLink: true, actorId: hero.id }]);
    await expect(spawn('c2', args, from(GOBLIN))).rejects.toThrow(/on the map/);
  });

  it('makes one creature for each without a map', async () => {
    stubWorld();
    await expect(spawn('c1', goblins, from(GOBLIN))).rejects.toThrow(/no scene/i);
    const made = await spawn('c2', { ...goblins, count: 2, onMap: false }, from(GOBLIN));
    expect(made.creatures).toMatchObject([{ name: 'Goblin 1', at: null }, { name: 'Goblin 2', at: null }]);
    expect(await spawn('c2', { ...goblins, count: 2, onMap: false }, from(GOBLIN))).toEqual(made);
    for (const { id } of made.creatures) expect(findCreature(id).kind).toBe('other');
  });
});

describe('a companion', () => {
  it('is made once, for everyone to see and nobody else to play', async () => {
    const { create } = stubWorld();
    const mira = compendiumDocument('Priest', { type: 'npc', flags: { x: 'TRAITOR' }, prototypeToken: { flags: { x: 'TRAITOR' } }, system: { details: { biography: { value: 'TRAITOR' } } } });
    const made = await createCompanion('c1', { entry: 'e', name: 'Mira' }, from(mira));
    expect(await createCompanion('c1', { entry: 'e', name: 'Mira' }, from(mira))).toEqual(made);
    expect(create.actors).toHaveBeenCalledOnce();
    expect(create.actors.mock.calls[0]?.[0]).toMatchObject([
      { name: 'Mira', flags: companionFlags, ownership: { default: 2 }, prototypeToken: { name: 'Mira', actorLink: true, disposition: 1 } },
    ]);
    expect(findCreature(made.id).kind).toBe('companion');
    // Everyone can open the sheet.
    expect(JSON.stringify(create.actors.mock.calls)).not.toContain('TRAITOR');
  });
});

it.each([true, false])('monsters bring no writing for the Game Master with them, as players are sent it (on the map: %s)', async (onMap) => {
  const { create } = stubWorld({ scenes: [makeScene()] });
  await spawn('c1', { ...goblins, onMap }, from(compendiumDocument('Goblin', { type: 'npc', system: { details: { biography: { value: 'TRAITOR' } } } })));
  expect(create.actors).toHaveBeenCalledOnce();
  expect(JSON.stringify(create.actors.mock.calls)).not.toContain('TRAITOR');
});

describe('moving', () => {
  function onMap(options?: Parameters<typeof makeScene>[0]) {
    const goblin = makeActor();
    const cave = makeScene(options);
    stubWorld({ actors: [goblin], scenes: [cave] });
    const token = addToken(as(cave), { actorId: goblin.id, x: 500, y: 400 });
    return { cave, goblin, token, id: `${cave.id}.${token.id}` };
  }

  it('walks from square to square and says how far that is', async () => {
    const { id, token } = onMap();
    expect(await moveToken({ creatureId: id, path: [{ col: 2, row: 0 }, { col: 4, row: 3 }] })).toEqual({
      // Two straight, then three of which two are diagonal.
      name: 'Goblin', from: { col: 0, row: 0 }, to: { col: 4, row: 3 }, feet: 25, speed: 30,
    });
    expect(token._source).toEqual({ x: 900, y: 700 });
    // The same again, after a crash, goes nowhere.
    expect(await moveToken({ creatureId: id, path: [{ col: 4, row: 3 }] })).toMatchObject({ feet: 0 });
    expect(token.move).toHaveBeenCalledOnce();
  });

  it.each([
    ['off the map', {}, { col: 20, row: 0 }, /map/],
    ['through a wall', { blocks: () => true }, { col: 2, row: 0 }, /wall/],
  ])('does not go %s', async (_case, options, to, why) => {
    const { id, token } = onMap(options);
    await expect(moveToken({ creatureId: id, path: [to] })).rejects.toThrow(why);
    expect(token.move).not.toHaveBeenCalled();
  });

  it('does not end where somebody stands, unless they are dead', async () => {
    const { id, cave, goblin } = onMap();
    const other = addToken(as(cave), { actorId: goblin.id, name: 'Goblin 2', x: 600, y: 400 });
    await expect(moveToken({ creatureId: id, path: [{ col: 1, row: 0 }] })).rejects.toThrow(/Goblin 2/);
    other.actor?.statuses.add('dead');
    await moveToken({ creatureId: id, path: [{ col: 1, row: 0 }] });
  });

  it('needs a token on the map', async () => {
    const hero = makeActor({ type: 'character', hasPlayerOwner: true });
    stubWorld({ actors: [hero] });
    await expect(moveToken({ creatureId: hero.id, path: [{ col: 1, row: 0 }] })).rejects.toThrow(Rejection);
  });
});

describe('showing a scene', () => {
  it('waits until it is drawn', async () => {
    const [cave, inn] = [makeScene(), makeScene({ name: 'Inn', active: false })];
    stubWorld({ scenes: [cave, inn] });
    expect(await activateScene({ sceneId: inn.id }, from(GOBLIN))).toEqual({ id: inn.id, name: 'Inn' });
    expect(canvas.scene?.id).toBe(inn.id);
    await expect(activateScene({ sceneId: 'scene99999999999' }, from(GOBLIN))).rejects.toThrow(Rejection);
  });

  it('copies one from a compendium once, without what would give it away', async () => {
    const { create } = stubWorld();
    const map = compendiumDocument('Crypt', {
      name: 'Crypt of the traitor', active: true, tokens: [{ name: 'Traitor' }], notes: [{ text: 'secret' }], regions: [{}], walls: [{ c: [1] }, { c: [2], door: 1, ds: 2 }, { c: [3], door: 2, ds: 2, doorSound: 'stone', flags: { x: 'TRAITOR' } }],
      tiles: [{ hidden: true }, { hidden: false, flags: { x: 'TRAITOR' } }], drawings: [{ hidden: true }, { text: 'Trap' }], sounds: [{ hidden: true }], lights: [{ hidden: true }, { x: 1, flags: { x: 'TRAITOR' } }],
    });
    const { id } = await activateScene({ entry: 'e' }, from(map));
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({
      tokens: [], notes: [], regions: [], drawings: [], tiles: [{ hidden: false }], sounds: [], lights: [{ x: 1 }], active: false,
      walls: [{ c: [1] }, { c: [2], door: 1, ds: 2 }, { c: [3], door: 2, ds: 2, doorSound: 'stone', flags: {} }],
    });
    expect(JSON.stringify(create.scene.mock.calls)).not.toContain('TRAITOR');
    expect((await activateScene({ entry: 'e' }, from(map))).id).toBe(id);
    expect(create.scene).toHaveBeenCalledOnce();
  });
});

describe('a secret door that is found', () => {
  const door = (changes: object = {}) => ({ c: [900, 400, 900, 500], door: 2, ds: 0, ...changes });
  function cave(changes: object = {}) {
    const scene = makeScene({ walls: [{ c: [500, 400, 600, 400] }, door(changes)] });
    stubWorld({ scenes: [scene] });
    const [wall, found] = [...as(scene).walls];
    if (!wall || !found) throw new Error('no walls');
    // eslint-disable-next-line @typescript-eslint/unbound-method -- mocks
    return { wall, found, updates: [wall.update, found.update] as const, args: { sceneId: scene.id, doorId: found.id } };
  }

  it('becomes a door like any other, as shut as it was', async () => {
    const { found, updates, args } = cave();
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 0 }, locked: false });
    expect(updates[1]).toHaveBeenCalledExactlyOnceWith({ door: 1 });
    expect(found.ds).toBe(0);
    expect(updates[0]).not.toHaveBeenCalled();
  });

  it('is changed once, though the record of it was lost', async () => {
    const { updates, args } = cave({ ds: 2 });
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 0 }, locked: true });
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 0 }, locked: true });
    expect(updates[1]).toHaveBeenCalledOnce();
  });

  it('is not made of a wall, nor where there is none', async () => {
    const { wall, updates, args } = cave();
    await expect(revealDoor({ ...args, doorId: wall.id })).rejects.toThrow(Rejection);
    await expect(revealDoor({ ...args, doorId: 'wall999999999999' })).rejects.toThrow(Rejection);
    await expect(revealDoor({ ...args, sceneId: 'scene99999999999' })).rejects.toThrow(Rejection);
    expect(updates[0]).not.toHaveBeenCalled();
  });
});
