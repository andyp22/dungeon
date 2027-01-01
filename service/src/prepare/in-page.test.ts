import { MODULE_ID } from '@dungeon/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MadeFrom } from './from-foundry';
import { addButton, addScene, buttonData, flagsOfScenes, removeFirstUser, sceneAt, sceneData, setUpUsers } from './in-page';

const MADE: MadeFrom = { map: 12, hash: 'a'.repeat(64), also: [], file: `${'b'.repeat(64)}.png`, picture: 'worlds/maps-prepare/maps/x.webp', width: 1_000, height: 800, gridSize: 100, crop: [0, 0] };

/** The page of a Foundry with these scenes and users. */
function page({ scenes = [], users = [{ name: 'Gamemaster' }], me = 'Gamemaster' }: { scenes?: object[]; users?: { name: string }[]; me?: string } = {}) {
  const all = scenes.map((data) => ({ id: (data as { _id: string })._id, flags: (data as { flags?: object }).flags ?? {}, toObject: () => data }));
  const people = users.map((user) => ({ ...user, deleted: false, delete() { this.deleted = true; return Promise.resolve(); } }));
  const created: { data: Record<string, unknown>; options: unknown }[] = [];
  const Scene = { implementation: { create: (data: Record<string, unknown>) => {
    created.push({ data, options: undefined });
    all.push({ id: `new${all.length}`, flags: data.flags as object, toObject: () => data });
    return Promise.resolve({ id: `new${all.length}` });
  } } };
  const User = { create: (data: Record<string, unknown>, options?: unknown) => {
    created.push({ data, options });
    return Promise.resolve({});
  } };
  vi.stubGlobal('game', { scenes: { [Symbol.iterator]: () => all[Symbol.iterator](), get: (id: string) => all.find((scene) => scene.id === id) }, users: people, user: people.find(({ name }) => name === me) });
  vi.stubGlobal('Scene', Scene);
  vi.stubGlobal('User', User);
  return { created, people };
}
afterEach(() => vi.unstubAllGlobals());

describe('the data of a scene', () => {
  it('has the picture and the squares of the map, no margin, no walls, and the light of day', () => {
    const data = sceneData(MADE, undefined);
    expect(data).toMatchObject({
      name: 'Map 12', active: false, navigation: false, sort: 1_200, width: 1_000, height: 800, padding: 0, background: { src: MADE.picture },
      grid: { type: 1, size: 100, distance: 5, units: 'ft' }, tokenVision: true, environment: { globalLight: { enabled: true } }, tiles: [], flags: { [MODULE_ID]: { prepare: MADE } },
    });
    expect(data).not.toHaveProperty('walls');
  });

  it('has the original over all of it, hidden, locked, and not to be seen by a Game Master either', () => {
    expect(sceneData(MADE, 'worlds/maps-prepare/maps/y.webp').tiles).toEqual([
      { texture: { src: 'worlds/maps-prepare/maps/y.webp' }, x: 0, y: 0, width: 1_000, height: 800, elevation: 0, sort: 0, alpha: 0, hidden: true, locked: true, flags: { [MODULE_ID]: { original: true } } },
    ]);
  });
});

describe('what is done in the page', () => {
  it('needs nothing from outside of itself, as it is sent there as text', () => {
    // What is imported, or stands beside it in the file, is not there.
    for (const run of [flagsOfScenes, sceneAt, addScene, addButton, setUpUsers, removeFirstUser]) expect(run.toString()).not.toMatch(/__vi|import_|MODULE_ID|madeFrom/);
  });

  it('gives the flags of each scene, and one scene with all that it has', () => {
    page({ scenes: [{ _id: 's1', name: 'a', flags: { x: 1 }, walls: [1] }, { _id: 's2', name: 'b' }] });
    expect(flagsOfScenes()).toEqual([{ id: 's1', flags: { x: 1 } }, { id: 's2', flags: {} }]);
    expect(sceneAt('s1')).toEqual({ scene: { _id: 's1', name: 'a', flags: { x: 1 }, walls: [1] }, notes: {} });
    expect(sceneAt('s9')).toBeNull();
  });

  it('gives what the journal has for the notes of a scene, beside the scene and not in it', () => {
    const notes = [{ _id: 'n1', entryId: 'e1', pageId: 'p2' }, { _id: 'n2', entryId: 'e1', pageId: null }, { _id: 'n3', entryId: 'gone', pageId: null }, { _id: 'n4', entryId: null }, { _id: 'n5', entryId: 'e2', pageId: null }];
    page({ scenes: [{ _id: 's1', notes }] });
    const text = (name: string, sort: number, content: string | null) => ({ name, sort, type: 'text', text: { content } });
    const pages = { p3: { name: 'Map', sort: 0, type: 'image', text: { content: '' } }, p2: text('Loft', 2, '<p>High.</p>'), p1: text('Mill', 1, 'x'.repeat(30_000)) };
    const entry = (name: string, all: Record<string, object>) => ({ name, pages: { [Symbol.iterator]: () => Object.values(all)[Symbol.iterator](), get: (id: string) => all[id] } });
    const journal: Record<string, object> = { e1: entry('The mill', pages), e2: entry('Empty', {}) };
    vi.stubGlobal('game', { ...(globalThis as unknown as { game: object }).game, journal: { get: (id: string) => journal[id] } });
    const before = JSON.stringify(notes);
    expect(sceneAt('s1')).toEqual({ scene: { _id: 's1', notes }, notes: { n1: { name: 'Loft', text: '<p>High.</p>' }, n2: { name: 'The mill', text: 'x'.repeat(20_000) }, n5: { name: 'Empty' } } });
    expect(JSON.stringify(notes)).toBe(before);
  });

  it('makes a scene, but none of a map that has one', async () => {
    const { created } = page();
    const given = { data: sceneData(MADE, undefined), scope: MODULE_ID, hash: MADE.hash };
    expect(await addScene(given)).toBe(true);
    expect(await addScene(given)).toBe(false);
    expect(created).toHaveLength(1);
  });

  describe('the button that shows the original', () => {
    /** A Foundry with these macros and with this in the hotbar of the user. */
    function withMacros(macros: object[] = [], hotbar: Record<string, string> = {}) {
      const user = { name: 'Mapmaker', hotbar, assignHotbarMacro: vi.fn(() => Promise.resolve()) };
      const create = vi.fn((data: object) => Promise.resolve({ id: 'made', ...data }));
      vi.stubGlobal('game', { macros, users: [{ name: 'Map Service', hotbar: {} }, user] });
      vi.stubGlobal('Macro', { implementation: { create } });
      return { create, user, run: () => addButton({ data: buttonData(), scope: MODULE_ID, name: 'Mapmaker' }) };
    }

    it('is a script on key 1 of the user', async () => {
      const { create, user, run } = withMacros();
      await run();
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Show or hide the original', type: 'script', flags: { [MODULE_ID]: { original: true } } }));
      expect(user.assignHotbarMacro).toHaveBeenCalledWith(expect.objectContaining({ id: 'made' }), 1);
    });

    it('is not made again, and takes no place that the user gave to something else', async () => {
      const there = withMacros([{ flags: { [MODULE_ID]: { original: true } } }]);
      await there.run();
      expect([there.create.mock.calls, there.user.assignHotbarMacro.mock.calls]).toEqual([[], []]);
      const own = withMacros([{ flags: {} }], { 1: 'mine', 2: 'mine too' });
      await own.run();
      expect(own.user.assignHotbarMacro).toHaveBeenCalledWith(expect.anything(), 3);
    });

    /** What Foundry does with a script (`Macro##executeScript`). */
    // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call -- it is the script that is to be tested
    const press = () => new Function(`return (async () => {${buttonData().command}\n})()`)() as Promise<void>;
    const tile = (original: boolean, more: object = {}) => ({ document: { alpha: 0, hidden: true, locked: true, flags: original ? { [MODULE_ID]: { original: true } } : {} }, mesh: { unoccludedAlpha: original ? 0 : 0.7 }, ...more });
    function viewing(tiles: object[], ready = true) {
      const info = vi.fn();
      vi.stubGlobal('ui', { notifications: { info } });
      vi.stubGlobal('canvas', { ready, tiles: { placeables: tiles } });
      return info;
    }

    it('shows the original of the scene that is open and hides it again, and changes nothing that is kept', async () => {
      const [other, original] = [tile(false), tile(true)];
      const before = JSON.stringify([other, original.document]);
      const info = viewing([other, original]);
      await press();
      expect(original.mesh.unoccludedAlpha).toBe(1);
      expect(JSON.stringify([other, original.document])).toBe(before);
      await press();
      expect(original.mesh.unoccludedAlpha).toBe(0);
      expect(info).not.toHaveBeenCalled();
    });

    it('says so if there is none, or if it cannot be shown', async () => {
      const none = viewing([tile(false)]);
      await press();
      expect(none).toHaveBeenCalledWith(expect.stringMatching('no original'));
      const closed = viewing([], false);
      await press();
      expect(closed).toHaveBeenCalledWith(expect.stringMatching('Open a scene'));
      const broken = viewing([tile(true, { mesh: null })]);
      await press();
      expect(broken).toHaveBeenCalledWith(expect.stringMatching('could not be loaded'));
    });
  });

  const people = { you: { user: 'Mapmaker', password: 'p1' }, service: { user: 'Map Service', password: 'p2' } };
  it('makes both users, and only those that are missing', async () => {
    const { created } = page();
    await setUpUsers(people);
    expect(created.map(({ data }) => data)).toEqual([{ name: 'Mapmaker', password: 'p1', role: 4 }, { name: 'Map Service', password: 'p2', role: 4 }]);
    const again = page({ users: [{ name: 'Gamemaster' }, { name: 'Mapmaker' }] });
    await setUpUsers(people);
    expect(again.created.map(({ data }) => data.name)).toEqual(['Map Service']);
  });

  it('takes away the user without a password that a new world has, and never the one who does it', async () => {
    const { people: users } = page({ users: [{ name: 'Gamemaster' }, { name: 'Mapmaker' }, { name: 'Map Service' }], me: 'Map Service' });
    await removeFirstUser();
    expect(users.map(({ deleted }) => deleted)).toEqual([true, false, false]);
    const { people: alone } = page();
    await removeFirstUser();
    expect(alone[0]?.deleted).toBe(false);
  });
});
