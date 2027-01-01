import { ABILITIES, COINS, SKILLS } from '@dungeon/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MapProblem } from '../maps/library';
import { type Prepared, knownOf, sceneOf } from '../prepare/prepared';
import { ANN, D20, GOBLINS, ROOMS, MAP_SCENE, MIALEE, MIRA, SCENE, TORDEK, mapLibrary, memory, module } from './fakes';
import { createCommander } from './foundry';
import type { SavedPlan } from '../db/store';
import { MAX_CALLS, createToolExecutor, settleSteps } from './executor';
import { TOOLS } from './tools';

let store: ReturnType<typeof memory>;
let foundry: ReturnType<typeof module>;
let stop: AbortController;
let privateTo: string | null;
let maps: ReturnType<typeof mapLibrary>;
const onFatal = vi.fn();
const table = () => ({
  turn: { id: 't', privateTo, fight: null },
  store,
  maps,
  command: createCommander({ execute: foundry.execute, game: { worldId: 'w', userId: 'u' }, signal: stop.signal, timing: { retryMs: 1, maxRetryMs: 1 }, log: () => {} }),
  signal: stop.signal,
  timing: { pollMs: 1, rollMs: 600_000, remindMs: 60_000, resendMs: 0 },
});
/** A new attempt at the turn: it knows what the ones before it did. */
const executor = () => createToolExecutor({ ...table(), earlier: store.steps(), hold: (work) => work(), onFatal });
beforeEach(() => {
  store = memory();
  foundry = module();
  stop = new AbortController();
  privateTo = null;
  maps = mapLibrary();
  onFatal.mockClear();
});
const note = (text: unknown) => ['add_gm_note', { text }] as const;
const HIT = ['apply_damage', { character: 'tordek', damage: [{ amount: 5, type: 'fire' }], reason: 'The torch' }] as const;
const json = ({ content }: { content: string }) => JSON.parse(content) as Record<string, unknown>;

it('offers the tools of this phase', () => {
  expect(TOOLS.map(({ name }) => name).sort()).toEqual([
    'activate_scene', 'add_gm_note', 'apply_damage', 'complete_chapter', 'create_companion', 'create_map', 'end_combat', 'find_clue', 'grant_reward', 'heal', 'list_compendiums', 'move_token', 'next_turn',
    'pause_fight', 'plan_campaign', 'rate_encounter', 'read_adventure', 'read_characters', 'read_compendium', 'read_creature', 'read_encounter', 'read_place', 'read_scene', 'remove_monsters', 'request_roll', 'rest_companion', 'reveal_label', 'reveal_secret_door', 'roll_npc', 'roll_table', 'save_place', 'search_adventure', 'search_compendium', 'search_maps', 'set_condition',
    'spawn_tokens', 'start_campaign', 'start_combat', 'unlock_door', 'update_npc', 'use_item',
  ]);
});

describe('the imported adventure', () => {
  const file = 'ab'.repeat(32);
  const section = { file, role: 'book' as const, number: 4, title: 'The Gate', above: [], also: [], page: 2, lastPage: 2, text: 'A made-up gate.' };
  const ref = `${file.slice(0, 12)}:4`;

  it('is searched and read from the records, with nothing sent to Foundry and nothing kept', async () => {
    store.book = [section];
    const { call } = executor();
    expect(json(await call('search_adventure', { query: 'gate' }))).toMatchObject({ hits: [{ section: ref, title: 'The Gate' }], total: 1 });
    expect(json(await call('read_adventure', { section: ref }))).toMatchObject({ text: 'A made-up gate.', page: 1, pages: 1 });
    expect(foundry.execute).not.toHaveBeenCalled();
    expect(store.rows).toEqual([]);
    expect(store.events).toEqual([]);
  });

  it('is none when the campaign runs none', async () => {
    const answer = await executor().call('search_adventure', { query: 'gate' });
    expect(answer.isError).toBe(true);
    expect(answer.content).toMatch(/no imported adventure/);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it.each(['search_adventure', 'read_adventure'])('cannot be named by the model with %s', async (name) => {
    store.book = [section];
    const answer = await executor().call(name, { query: 'gate', section: ref, adventure: 'Another' });
    expect(answer.isError).toBe(true);
    expect(answer.content).toMatch(/Unrecognized key[^\n]*adventure/);
  });
});

describe('a tool call', () => {
  it('saves a note', async () => {
    expect(await executor().call(...note('The butler did it'))).toEqual({ content: '"saved; now write your reply in full"', isError: false });
    expect(store.notes).toEqual(['The butler did it']);
  });

  it('does the same thing once when the turn is tried again', async () => {
    const first = executor();
    await first.call(...note('a'));
    await first.call(...note('b'));
    const retry = executor();
    await retry.call(...note('b'));
    expect((await retry.call(...note('a'))).isError).toBe(false);
    expect(store.notes).toEqual(['a', 'b']);
    await retry.call(...note('c'));
    expect(store.notes).toEqual(['a', 'b', 'c']);
  });

  it('asked for twice in one attempt is done twice', async () => {
    const { call } = executor();
    await Promise.all([call(...note('a')), call(...note('a'))]);
    expect(store.notes).toEqual(['a', 'a']);
  });

  it.each([
    ['a missing argument', 'add_gm_note', {}, /text/],
    ['an unknown argument', 'add_gm_note', { text: 'a', visible: true }, /visible/],
    ['a wrong type', 'add_gm_note', { text: 1 }, /text/],
    ['no input', 'add_gm_note', undefined, /object/],
    ['too long a text', 'add_gm_note', { text: 'x'.repeat(10_000) }, /text/],
    ['nothing to keep of a person', 'update_npc', { name: 'Meg' }, /notes|agenda/],
    ['an empty reward', 'grant_reward', { character: 'Tordek' }, /nothing/],
    ['a formula that is not dice', 'roll_npc', { formula: '@abilities.str.mod', label: 'x' }, /formula/],
    ['no difficulty', 'request_roll', { character: 'Tordek', roll: { kind: 'check', ability: 'str' } }, /dc/],
    ['exhaustion without a level', 'set_condition', { character: 'Tordek', condition: 'exhaustion' }, /level/],
    ['an unknown tool', 'run_script', {}, /run_script/],
    ['a name every object has', 'constructor', {}, /constructor/],
  ])('with %s is refused and explained to the model', async (_case, name, input, expected) => {
    const { content, isError } = await executor().call(name, input);
    expect(isError).toBe(true);
    expect(content).toMatch(expected);
    expect(store.rows).toEqual([]);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('is stored without what Postgres refuses', async () => {
    await executor().call(...note('a\0b\ud800'));
    expect(store.notes).toEqual(['ab\ufffd']);
    expect(store.rows[0]?.input).toEqual({ text: 'ab\ufffd' });
  });

  it('that cannot be stored ends the turn, and says nothing of why to the model', async () => {
    const error = new Error('db down');
    store.runStep.mockRejectedValueOnce(error);
    const { content, isError } = await executor().call(...note('a'));
    expect(isError).toBe(true);
    expect(content).not.toContain('db down');
    expect(onFatal).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('changes nothing once the turn is called off', async () => {
    stop.abort();
    expect((await executor().call(...note('a'))).isError).toBe(true);
    expect((await executor().call(...HIT)).isError).toBe(true);
    expect(store.notes).toEqual([]);
    expect(foundry.execute).not.toHaveBeenCalled();
  });

  it('beyond any honest number ends the turn', async () => {
    const { call } = executor();
    for (let i = 0; i < MAX_CALLS; i++) await call(...note(`${i}`));
    expect(onFatal).not.toHaveBeenCalled();
    expect((await call(...note('more'))).isError).toBe(true);
    expect(onFatal).toHaveBeenCalledOnce();
    expect(store.notes).toHaveLength(MAX_CALLS);
  });

  it('can be waited for', async () => {
    const running = executor();
    void running.call(...note('a'));
    await running.idle();
    expect(store.notes).toEqual(['a']);
  });

  it('keeps a person in the records only', async () => {
    await executor().call('update_npc', { name: 'Meg', agenda: 'Sell the ring' });
    expect(store.people).toEqual([{ name: 'Meg', agenda: 'Sell the ring' }]);
    expect(foundry.execute).not.toHaveBeenCalled();
  });
});

describe('starting a campaign', () => {
  const agreement = { setting: 'Marsh, grim', play: 'Puzzles', leaveOut: 'nothing', length: 'Short', character: 'Tordek, a dwarf', companions: 'One' };

  it('keeps what was agreed, and says that planning comes after the reply', async () => {
    const { content, isError } = await executor().call('start_campaign', agreement);
    expect(isError).toBe(false);
    expect(store.agreed).toEqual(agreement);
    expect(content).toMatch(/stored/i);
    expect(content).toMatch(/planned (right )?after your reply/i);
    expect(content).toMatch(/do not begin the story/i);
    expect(foundry.execute).not.toHaveBeenCalled();
  });

  it('is done once when the turn is tried again, and says the same', async () => {
    const first = await executor().call('start_campaign', agreement);
    expect(await executor().call('start_campaign', agreement)).toEqual(first);
    expect(store.runStep).toHaveBeenCalledTimes(2);
    expect(store.rows).toHaveLength(1);
  });

  it('leaves the one there is, when asked again in other words', async () => {
    await executor().call('start_campaign', agreement);
    const { content, isError } = await executor().call('start_campaign', { ...agreement, setting: 'Desert' });
    expect(isError).toBe(false);
    expect(content).toMatch(/already has a campaign/i);
    expect(store.agreed).toEqual(agreement);
  });

  it('can have its plan asked for again, when there is a campaign', async () => {
    const { call } = executor();
    expect((await call('plan_campaign', {})).content).toMatch(/nothing to plan/i);
    await call('start_campaign', agreement);
    expect((await call('plan_campaign', {})).content).toMatch(/planned (right )?after your reply/i);
  });

  const ADVENTURE = 'Compendium.x.adventures.Adventure.a';
  const entry = (type: string) => () => ({ entry: ADVENTURE, name: 'Made up', type, compendium: 'x.adventures', rules: null, text: 'Text', page: 1, pages: 1 });

  it('keeps the installed adventure that was chosen', async () => {
    foundry.answers.read_compendium = entry('Adventure');
    expect((await executor().call('start_campaign', { ...agreement, adventure: ADVENTURE })).isError).toBe(false);
    expect(store.agreed).toEqual({ ...agreement, adventure: ADVENTURE });
    expect(foundry.sent('read_compendium')).toMatchObject([{ args: { entry: ADVENTURE, page: 1 } }]);
  });

  it.each([
    ['is no adventure', () => void (foundry.answers.read_compendium = entry('JournalEntry'))],
    ['does not exist', () => foundry.refuseNext('read_compendium', 'rejected')],
  ])('does not start with an adventure that %s, as it could never be planned', async (_, arrange) => {
    arrange();
    const { isError } = await executor().call('start_campaign', { ...agreement, adventure: ADVENTURE });
    expect(isError).toBe(true);
    expect(store.agreed).toBeNull();
  });

  it('keeps the imported adventure that was chosen, by its name', async () => {
    store.imported = ['Made Up'];
    expect((await executor().call('start_campaign', { ...agreement, book: 'Made Up' })).isError).toBe(false);
    expect(store.agreed).toEqual({ ...agreement, book: 'Made Up' });
    expect(foundry.execute).not.toHaveBeenCalled();
  });

  it('does not start with a book that was not imported', async () => {
    store.imported = ['Made Up'];
    const { content, isError } = await executor().call('start_campaign', { ...agreement, book: 'Another' });
    expect(isError).toBe(true);
    expect(content).toMatch(/not started[^\n]*imported/i);
    expect(store.agreed).toBeNull();
    expect(store.rows).toEqual([]);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('does not start with both a book and an installed adventure', async () => {
    store.imported = ['Made Up'];
    foundry.answers.read_compendium = entry('Adventure');
    const { content, isError } = await executor().call('start_campaign', { ...agreement, book: 'Made Up', adventure: ADVENTURE });
    expect(isError).toBe(true);
    expect(content).toMatch(/adventure or book, not both/);
    expect(store.agreed).toBeNull();
  });

  it('needs all of the agreement', async () => {
    const { content, isError } = await executor().call('start_campaign', { ...agreement, leaveOut: undefined });
    expect(isError).toBe(true);
    expect(content).toMatch(/leaveOut/);
    expect(store.agreed).toBeNull();
  });
});

const DUNGEON = { rooms: [{ key: 'hall', size: 'medium' }, { key: 'vault', size: 'small' }], links: [{ from: 'hall', to: 'vault', kind: 'locked' }], entrance: 'hall' };

describe('a drawn map', () => {
  it('is made by create_map, which tells where its rooms are, and nothing of it goes to Foundry', async () => {
    const result = json(await executor().call('create_map', DUNGEON));
    expect(result).toMatchObject({ map: `drawn:${'0'.repeat(31)}1`, rooms: [{ key: 'hall' }, { key: 'vault' }], doors: [{ between: ['hall', 'vault'], kind: 'locked' }] });
    expect(store.drawn).toHaveLength(1);
    expect(store.drawn[0]?.layout.rooms.map(({ key }) => key)).toEqual(['hall', 'vault']);
    expect(foundry.execute).not.toHaveBeenCalled();
  });

  it('is made once when the turn is tried again', async () => {
    const first = await executor().call('create_map', DUNGEON);
    expect(await executor().call('create_map', DUNGEON)).toEqual(first);
    expect(store.drawn).toHaveLength(1);
  });

  it('that cannot be laid out is refused with why, and nothing is kept', async () => {
    const rooms = Array.from({ length: 20 }, (_, i) => ({ key: `r${i}`, size: 'huge' }));
    const links = rooms.slice(1).map(({ key }, i) => ({ from: `r${i}`, to: key }));
    const { content, isError } = await executor().call('create_map', { rooms, links, entrance: 'r0' });
    expect(isError).toBe(true);
    expect(content).toMatch(/smaller|fewer/);
    expect(store.drawn).toEqual([]);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('tells of its rooms when it is put on the table', async () => {
    foundry.answers.activate_scene = () => ({ id: SCENE, name: 'Map 000000' });
    maps.rooms.mockResolvedValue(ROOMS);
    expect(json(await executor().call('activate_scene', { map: 'cellar.dd2vtt' }))).toMatchObject({ shown: 'Map 000000', ...ROOMS });
  });

  describe('of a book with secret doors that Foundry knows nothing of', () => {
    const FILE_OF_BOOK = `${'e'.repeat(32)}.webp`;
    type C = [number, number, number, number];
    const way = (x: number) => ({ open: [[x, 0, x, 50], [x + 10, 0, x + 10, 50]] as C[], add: [[x, 0, x + 10, 0]] as C[], door: [x + 5, 0, x + 5, 50] as C });
    const [one, two] = [way(100), way(200)];
    const scene = (more: object = {}) => ({ ...foundry.state.scene, map: FILE_OF_BOOK, doors: [], ...more });
    type Read = { scene: { secretDoors: { id: string; at: object }[]; rooms: object[] } };
    const secrets = async () => (json(await executor().call('read_scene', {})) as Read).scene.secretDoors;
    beforeEach(() => {
      foundry.state.scene = scene();
      foundry.answers.reveal_door = () => ({ at: { col: 2, row: 0 }, locked: false });
      maps.known.mockImplementation((file) => Promise.resolve(file !== FILE_OF_BOOK ? undefined : {
        secretDoors: [{ ...one, at: { col: 2, row: 0 } }, { ...two, at: { col: 4, row: 0 } }], rooms: [{ label: '12', middle: { col: 1, row: 1 } }],
      }));
    });

    it('has the DM told of them with the scene, and of the numbered rooms', async () => {
      const read = json(await executor().call('read_scene', {})) as Read;
      expect(read.scene).toMatchObject({ secretDoors: [{ at: { col: 2, row: 0 } }, { at: { col: 4, row: 0 } }], rooms: [{ label: '12', middle: { col: 1, row: 1 } }] });
      expect(new Set(read.scene.secretDoors.map(({ id }) => id)).size).toBe(2);
      // Neither the file nor pixels say anything to the model.
      expect(JSON.stringify(read)).not.toMatch(/eeee|"open"|"door"|\[\[/);
      foundry.state.scene = scene({ map: `${'f'.repeat(32)}.webp` });
      expect(await secrets()).toEqual([]);
    });

    it('has the DM told of the ways that the map does not show apart from them, and one opened like them', async () => {
      const gate = way(300);
      maps.known.mockResolvedValue({ secretDoors: [{ ...one, at: { col: 2, row: 0 } }], unmarkedWays: [{ ...gate, at: { col: 6, row: 0 }, between: ['12', '13'] }], rooms: [] });
      type Ways = { scene: { secretDoors: object[]; unmarkedWays?: { id: string }[] } };
      const read = async () => (json(await executor().call('read_scene', {})) as Ways).scene;
      const { secretDoors, unmarkedWays } = await read();
      expect(secretDoors).toHaveLength(1);
      expect(unmarkedWays).toEqual([{ id: expect.any(String) as string, at: { col: 6, row: 0 }, between: ['12', '13'] }]);
      expect(json(await executor().call('reveal_secret_door', { door: unmarkedWays?.[0]?.id }))).toMatchObject({ locked: false });
      expect(foundry.sent('reveal_door')).toMatchObject([{ args: { sceneId: SCENE, ...gate } }]);
      foundry.state.scene = scene({ doors: [gate.door] });
      expect(await read()).not.toHaveProperty('unmarkedWays');
    });

    it('has one that is found given its way through the walls, once, and no longer lists it', async () => {
      const [, door] = await secrets();
      const find = ['reveal_secret_door', { door: door?.id }] as const;
      expect(json(await executor().call(...find))).toMatchObject({ at: { col: 2, row: 0 }, locked: false });
      expect(foundry.sent('reveal_door')).toEqual([{ id: 'turn-t-1', name: 'reveal_door', args: { sceneId: SCENE, ...two } }]);
      // What a recap tells the players.
      expect(store.events).toEqual([{ kind: 'door_found', data: {}, hidden: false }]);
      foundry.state.scene = scene({ doors: [two.door] });
      expect(await secrets()).toMatchObject([{ at: { col: 2, row: 0 } }]);
      expect(json(await executor().call(...find))).toMatchObject({ alreadyDone: true });
      store.rows.length = 0;
      expect((await executor().call(...find)).content).toMatch(/no secret door/i);
      expect(foundry.sent('reveal_door')).toHaveLength(1);
    });

    it('has the DM told where the id is that opens one that is locked, as the one it gave is of no door', async () => {
      foundry.answers.reveal_door = () => ({ at: { col: 2, row: 0 }, locked: true });
      const [door] = await secrets();
      const found = json(await executor().call('reveal_secret_door', { door: door?.id }));
      expect(found).toMatchObject({ locked: true, note: expect.stringMatching(/locked.*unlock_door with the id that read_scene now gives/) as string });
    });

    it('has the DM told of its rooms when it is put on the table, and not of the doors', async () => {
      foundry.answers.activate_scene = () => ({ id: SCENE, name: 'Map 000000' });
      maps.scene.mockImplementation(() => Promise.resolve({ file: FILE_OF_BOOK, ...MAP_SCENE }));
      expect(json(await executor().call('activate_scene', { map: 'book:1' }))).toEqual({ shown: 'Map 000000', map: 'book:1', rooms: [{ label: '12', middle: { col: 1, row: 1 } }], note: expect.stringMatching(/say where/) as string });
      expect(JSON.stringify(foundry.execute.mock.calls)).not.toMatch(/"12"|secret/);
    });
  });

  describe('that the user prepared', () => {
    const FILE_OF_BOOK = `${'e'.repeat(32)}.webp`;
    type C = [number, number, number, number];
    const BOOK = 'ab'.repeat(32);
    const [HIDDEN, LOCKED]: [C, C] = [[200, 50, 200, 100], [400, 50, 400, 100]];
    /** Three rooms in a row: a locked secret door, and then a locked one. */
    const squares = (from: number) => [from, 4, from + 12, 4, from + 24, 4];
    const PREPARED: Prepared = {
      file: `${'f'.repeat(64)}.webp`, also: [], scene: { width: 600, height: 150, gridSize: 50, walls: [], lights: [], lit: true },
      known: {
        secretDoors: [{ open: [HIDDEN], add: [], door: HIDDEN, at: { col: 4, row: 1 }, locked: true }],
        map: {
          columns: 12, rows: 3, start: { col: 1, row: 1 },
          rooms: [{ label: 'R12', middle: { col: 1, row: 1 }, squares: squares(0) }, { label: 'R13', middle: { col: 5, row: 1 }, squares: squares(4) }, { label: 'R14', middle: { col: 9, row: 1 }, squares: squares(8) }],
          ways: [{ between: ['R12', 'R13'], by: 'secret', at: { col: 3, row: 1 } }, { between: ['R13', 'R14'], by: 'locked', at: { col: 7, row: 1 } }],
        },
        book: { file: BOOK, from: 2, to: 2 },
      },
    };
    const lock = { id: 'wall000000000001', at: { col: 8, row: 1 } };
    type Room = { label: string; read?: object; leadsTo: { room: string; by: string }[] };
    type Read = { scene: { rooms: Room[]; secretDoors: { id: string; at: object }[] }; creatures: { name: string; room?: string }[] };
    const read = async () => json(await executor().call('read_scene', {})) as unknown as Read;
    const ways = (rooms: Room[]) => rooms.map(({ label, leadsTo }) => [label, ...leadsTo.map(({ room, by }) => `${by} ${room}`)]);
    const onTable = (more: object = {}) => ({ ...foundry.state.scene, map: FILE_OF_BOOK, doors: [LOCKED], lockedDoors: [lock], ...more });
    beforeEach(() => {
      foundry.state.scene = onTable();
      foundry.answers.activate_scene = () => ({ id: SCENE, name: 'Map 000000' });
      foundry.answers.reveal_door = () => ({ at: { col: 4, row: 1 }, locked: true });
      store.book = [{ file: BOOK, role: 'book', number: 4, title: 'R13. The Vault', above: [], also: [], page: 2, lastPage: 2, text: 'R13. The Vault\nTRAITOR gold.\nR12. The Hall\nBare.' }];
      maps.known.mockImplementation((file) => Promise.resolve(file === FILE_OF_BOOK ? knownOf(PREPARED) : undefined));
      maps.scene.mockImplementation(() => Promise.resolve({ file: FILE_OF_BOOK, ...sceneOf(PREPARED) }));
    });

    it('has the DM told in which room everyone is, where the book tells of it and what is next door', async () => {
      foundry.creatures.splice(0, 9, { ...TORDEK, at: { col: 5, row: 2 } }, { ...MIRA, at: null }, { ...GOBLINS[0], at: { col: 19, row: 9 } });
      const { scene, creatures } = await read();
      expect(creatures.map(({ name, room }) => [name, room])).toEqual([['Tordek', 'R13'], ['Mira', undefined], ['Goblin 1', undefined]]);
      expect(scene.rooms[1]).toEqual({
        label: 'R13', middle: { col: 5, row: 1 }, read: { section: `${BOOK.slice(0, 12)}:4` },
        leadsTo: [{ room: 'R12', by: 'secret', at: { col: 3, row: 1 } }, { room: 'R14', by: 'locked', at: { col: 7, row: 1 } }],
      });
      expect(scene.rooms[2]?.read).toMatchObject({ exact: false });
      // The squares of the rooms and all else of the service stay in it.
      expect(JSON.stringify(scene)).not.toMatch(/squares|prepared|gridSize|between|TRAITOR|eeee/);
    });

    it('has a secret door found with its lock, and the rooms then lead on as the doors are now', async () => {
      const [door] = (await read()).scene.secretDoors;
      expect(json(await executor().call('reveal_secret_door', { door: door?.id }))).toMatchObject({ locked: true });
      expect(foundry.sent('reveal_door')).toMatchObject([{ args: { sceneId: SCENE, open: [HIDDEN], add: [], door: HIDDEN, locked: true } }]);
      foundry.state.scene = onTable({ doors: [LOCKED, HIDDEN], lockedDoors: [{ id: 'wall000000000002', at: { col: 4, row: 1 } }] });
      const { scene } = await read();
      expect(scene.secretDoors).toEqual([]);
      expect(ways(scene.rooms)).toEqual([['R12', 'locked R13'], ['R13', 'locked R12', 'door R14'], ['R14', 'door R13']]);
    });

    it('has its rooms told when it is put on the table, by the doors as they are there, and Foundry nothing of all that', async () => {
      const show = async () => json(await executor().call('activate_scene', { map: 'book:1' })) as unknown as { rooms: Room[]; note?: string };
      const first = await show();
      expect(first).toMatchObject({ map: 'book:1', rooms: [{ label: 'R12', read: { section: `${BOOK.slice(0, 12)}:4` } }, {}, {}] });
      expect(first).not.toHaveProperty('note');
      expect(ways(first.rooms)[1]).toEqual(['R13', 'secret R12', 'locked R14']);
      expect(foundry.sent('activate_scene')[0]?.args).toEqual({ map: { file: FILE_OF_BOOK, ...PREPARED.scene, start: { col: 1, row: 1 } } });
      expect(JSON.stringify(foundry.execute.mock.calls)).not.toMatch(/R1[234]|secret|TRAITOR|abab|200,50/i);
      // It is shown again after a door was found.
      store.rows.length = 0;
      foundry.state.scene = onTable({ doors: [LOCKED, HIDDEN], lockedDoors: [lock] });
      expect(ways((await show()).rooms)[1]).toEqual(['R13', 'door R12', 'locked R14']);
    });

    it('has its rooms told as they were drawn when the scene cannot be read just then', async () => {
      foundry.refuseNext('read_scene', 'failed');
      const shown = json(await executor().call('activate_scene', { map: 'book:1' })) as unknown as { rooms: Room[] };
      expect(ways(shown.rooms)[1]).toEqual(['R13', 'secret R12', 'locked R14']);
    });

    describe('with places that are marked on it', () => {
      const PLACES = [{ name: 'R12 SECRET stairs to R40', squares: [0, 2, 12, 2] }, { name: 'SECRET altar', squares: [17, 1], text: 'SECRET words.' }, { name: 'SECRET glow', squares: [16, 3] }];
      const marked = (places = PLACES): Prepared => ({ ...PREPARED, known: { ...PREPARED.known, places } });
      const told = [
        { name: 'R12 SECRET stairs to R40', room: 'R12', at: { col: 0, row: 0 }, size: '2 x 2', leadsTo: { room: 'R40', map: `book:${'c'.repeat(16)}`, at: { col: 2, row: 0 } } },
        { name: 'SECRET altar', room: 'R13', at: { col: 5, row: 1 }, text: 'SECRET words.' },
        { name: 'SECRET glow', room: 'R13', at: { col: 5, row: 1 }, size: '3 x 1' },
      ];
      beforeEach(() => {
        maps.known.mockImplementation((file) => Promise.resolve(file === FILE_OF_BOOK ? knownOf(marked()) : undefined));
        maps.scene.mockImplementation(() => Promise.resolve({ file: FILE_OF_BOOK, ...sceneOf(marked()) }));
        store.prepared = [{ hash: 'c'.repeat(64), also: [], known: { secretDoors: [], places: [{ name: 'R40 stairs to R12', squares: [2, 1] }], map: { columns: 4, rows: 1, ways: [], rooms: [{ label: 'R40', middle: { col: 0, row: 0 }, squares: [0, 4] }] } } }];
      });

      it('has the DM told of them, where they lead, and who stands in which', async () => {
        foundry.creatures.splice(0, 9, { ...TORDEK, at: { col: 5, row: 1 } }, { ...MIRA, at: null }, { ...GOBLINS[0], at: { col: 1, row: 1 } }, { ...GOBLINS[0], name: 'Goblin 2', at: { col: 9, row: 2 } });
        const { scene, creatures } = (await read()) as unknown as { scene: { places: object[] }; creatures: { places?: string[] }[] };
        expect(scene.places).toEqual(told);
        expect(creatures.map((creature) => creature.places)).toEqual([['SECRET altar', 'SECRET glow'], undefined, ['R12 SECRET stairs to R40'], undefined]);
        expect(JSON.stringify(scene)).not.toMatch(/squares/);
      });

      it('has them told when it is put on the table, and neither the players nor Foundry', async () => {
        expect(json(await executor().call('activate_scene', { map: 'book:1' }))).toMatchObject({ shown: 'Map 000000', places: told });
        await read();
        expect(JSON.stringify(foundry.execute.mock.calls)).not.toMatch(/SECRET|R12|R40/);
        expect(JSON.stringify(store.events)).not.toMatch(/SECRET|R12|R40/);
      });

      it('asks for the other maps only if a place may lead to one, and says nothing where there are none', async () => {
        store.preparedMaps.mockClear();
        maps.known.mockResolvedValue(knownOf(marked([PLACES[1]!])));
        expect((await read()).scene).toMatchObject({ places: [told[1]] });
        maps.known.mockResolvedValue(knownOf(PREPARED));
        expect((await read()).scene).not.toHaveProperty('places');
        expect(store.preparedMaps).not.toHaveBeenCalled();
      });

      it('is told plainly what they are', () => {
        const about = (name: string) => TOOLS.find((tool) => tool.name === name)?.description;
        expect(about('read_scene')).toMatch(/places[^.]*marked/);
        expect(about('read_scene')).toMatch(/leadsTo of a place[^.]*activate_scene/);
        expect(about('read_scene')).toMatch(/For you alone:[^.]*places/);
        expect(about('activate_scene')).toMatch(/rooms and places/);
      });
    });

    it('is told plainly how to use that', () => {
      const about = (name: string) => TOOLS.find((tool) => tool.name === name)?.description;
      expect(about('read_scene')).toMatch(/leadsTo[^.]*next/);
      expect(about('read_scene')).toMatch(/read[^.]*read_adventure/);
      expect(about('search_maps')).toMatch(/without lookOnly are for play[^:]*fight/);
    });
  });

  it('of a book is said to have no place to begin only if it has none', async () => {
    foundry.answers.activate_scene = () => ({ id: SCENE, name: 'Map 000000' });
    maps.known.mockImplementation(() => Promise.resolve({ secretDoors: [], rooms: [] }));
    maps.scene.mockImplementation(() => Promise.resolve({ file: `${'e'.repeat(32)}.webp`, ...MAP_SCENE, start: { col: 1, row: 1 } }));
    expect(json(await executor().call('activate_scene', { map: 'book:1' }))).not.toHaveProperty('note');
  });

  it('tells which of its doors are still locked or secret when the scene is read', async () => {
    const door = (kind: 'locked' | 'secret', row: number) => ({ between: ['a', 'b'] as [string, string], kind, at: [{ col: 3, row }, { col: 4, row }] as [{ col: number; row: number }, { col: number; row: number }] });
    foundry.state.scene = { ...foundry.state.scene, map: `${'e'.repeat(32)}.webp`, lockedDoors: [{ id: 'wall000000000001', at: { col: 4, row: 1 } }], secretDoors: [{ id: 'wall000000000002', at: { col: 4, row: 2 } }] };
    maps.rooms.mockResolvedValue({ ...ROOMS, doors: [door('locked', 1), door('secret', 2), door('locked', 3), door('secret', 4)] });
    const { scene } = json(await executor().call('read_scene', {})) as { scene: { doors: { kind: string }[] } };
    expect(scene.doors.map(({ kind }) => kind)).toEqual(['locked', 'secret', 'door', 'door']);
  });

  it.each(['read_scene', 'create_map'])('has %s say that the rooms are not for the players', (name) => {
    expect(TOOLS.find((tool) => tool.name === name)?.description).toMatch(/rooms[^.]*(you alone|not for the players)|(you alone|players)[^.]*rooms/i);
  });

  it('tells of its rooms whenever the scene is read, and not of its file', async () => {
    const file = `${'e'.repeat(32)}.webp`;
    foundry.state.scene = { ...foundry.state.scene, map: file };
    maps.rooms.mockResolvedValue(ROOMS);
    const { scene } = json(await executor().call('read_scene', {})) as { scene: Record<string, unknown> };
    expect(scene).toMatchObject(ROOMS);
    expect(scene).not.toHaveProperty('map');
    expect(maps.rooms).toHaveBeenCalledWith(file);
  });
});

describe('looking something up', () => {
  it.each([
    ['read_characters', {}, {}],
    ['list_compendiums', {}, { page: 1 }],
    ['search_compendium', { query: 'rope', type: 'Item' }, { query: 'rope', type: 'Item', page: 1 }],
    ['read_compendium', { entry: 'Compendium.a.b.Item.c', page: 2 }, { entry: 'Compendium.a.b.Item.c', page: 2 }],
  ])('with %s is asked of Foundry each time, and leaves no record', async (name, input, args) => {
    const { call } = executor();
    expect((await call(name, input)).isError).toBe(false);
    await call(name, input);
    const sent = foundry.sent(name);
    expect(sent.map((command) => command.args)).toEqual([args, args]);
    expect(sent[0]?.id).not.toBe(sent[1]?.id);
    expect(store.rows).toEqual([]);
  });

  it('that is refused is told to the model', async () => {
    foundry.refuseNext('read_compendium', 'rejected');
    expect(await executor().call('read_compendium', { entry: 'x' })).toEqual({ content: '{"error":"because"}', isError: true });
    expect(onFatal).not.toHaveBeenCalled();
  });
});

describe('a change in Foundry', () => {
  it('goes to the character meant, and is recorded with what everyone may know of it', async () => {
    const outcome = await executor().call(...HIT);
    expect(outcome.isError).toBe(false);
    expect(json(outcome)).toMatchObject({ name: 'Tordek', after: { value: 7 } });
    expect(foundry.sent('apply_damage')).toEqual([
      { id: 'turn-t-1', name: 'apply_damage', args: { actorId: TORDEK.id, parts: [{ amount: 5, type: 'fire' }], magical: false } },
    ]);
    expect(store.events).toEqual([{ kind: 'damage', data: { who: 'Tordek', amount: 5, hp: 7, max: 12 }, secret: { reason: 'The torch' }, hidden: false }]);
  });

  it.each([
    ['heal', { amount: 5 }, 'heal', { amount: 5, temporary: false }, 'healing'],
    ['set_condition', { condition: 'prone' }, 'set_condition', { condition: 'prone', active: true }, 'condition'],
    ['set_condition', { condition: 'exhaustion', level: 2 }, 'set_exhaustion', { level: 2 }, 'condition'],
    ['grant_reward', { xp: 50, currency: { gp: 5 }, items: [{ entry: 'e' }] }, 'give_reward', { xp: 50, currency: { gp: 5 }, items: [{ entry: 'e', quantity: 1 }] }, 'reward'],
  ])('%s %o', async (tool, input, command, args, kind) => {
    expect((await executor().call(tool, { character: MIALEE.id, ...input, reason: 'Poison in the ale' })).isError).toBe(false);
    expect(foundry.sent(command).map((sent) => sent.args)).toEqual([{ actorId: MIALEE.id, ...args }]);
    expect(store.events).toMatchObject([{ kind, hidden: false, secret: { reason: 'Poison in the ale' } }]);
    // Recaps and summaries are made from this.
    expect(JSON.stringify(store.events[0]?.data)).not.toContain('Poison');
  });

  it('to someone who is not there is refused with the names that are', async () => {
    const { content, isError } = await executor().call('heal', { character: 'Regdar', amount: 1 });
    expect(isError).toBe(true);
    expect(content).toMatch(/Tordek.*Mialee/);
    expect(store.rows).toEqual([]);
  });

  it('to a name that two have needs the id', async () => {
    foundry.creatures.splice(1, 1, { ...MIALEE, name: 'TORDEK' });
    expect((await executor().call(...HIT)).content).toMatch(/actor00000000001.*actor00000000002/);
  });

  it('is done once however often the turn is tried, even if the reason is put differently', async () => {
    await executor().call(...HIT);
    const again = json(await executor().call('apply_damage', { ...HIT[1], character: TORDEK.id, reason: 'Burned' }));
    expect(again).toMatchObject({ alreadyDone: true, earlier: [{ result: { after: { value: 7 } } }] });
    expect(foundry.sent('apply_damage')).toHaveLength(1);
    expect(store.events).toHaveLength(1);
  });

  it.each([
    ['apply_damage', { damage: [{ amount: 5, type: 'fire' }], magical: true }, { damage: [{ amount: 5, type: 'fire' }] }],
    ['apply_damage', { damage: [{ amount: 2, type: 'fire' }, { amount: 5, type: 'cold' }, { amount: 1, type: 'fire' }] }, { damage: [{ amount: 5, type: 'cold' }, { amount: 3, type: 'fire' }, { amount: 0, type: 'acid' }] }],
    ['grant_reward', { currency: { gp: 5, sp: 0 }, items: [{ entry: 'a' }, { entry: 'b' }] }, { currency: { gp: 5 }, items: [{ entry: 'b', quantity: 1 }, { entry: 'a' }] }],
    ['set_condition', { condition: 'exhaustion', level: 2, active: false }, { condition: 'exhaustion', level: 2 }],
  ])('%s is done once when a later attempt puts it another way', async (tool, first, second) => {
    await executor().call(tool, { character: 'Tordek', ...first });
    expect(json(await executor().call(tool, { character: 'Tordek', ...second }))).toMatchObject({ alreadyDone: true });
    expect(store.rows).toHaveLength(1);
  });

  describe('that a later attempt wants differently', () => {
    const hit = (amount: number, type = 'fire', who = 'Tordek') => ['apply_damage', { character: who, damage: [{ amount, type }] }] as const;
    const amounts = () => foundry.sent('apply_damage').map(({ args }) => (args as { parts: { amount: number }[] }).parts[0]?.amount);

    it.each([
      ['apply_damage', { damage: [{ amount: 5, type: 'fire' }] }, { damage: [{ amount: 9, type: 'cold' }] }],
      ['heal', { amount: 5 }, { amount: 8, temporary: true }],
      ['grant_reward', { xp: 50 }, { xp: 75, currency: { gp: 1 } }],
    ])('is not done again: %s', async (tool, first, second) => {
      const applied = json(await executor().call(tool, { character: 'Tordek', ...first }));
      const again = await executor().call(tool, { character: 'Tordek', ...second });
      expect(json(again)).toMatchObject({ alreadyDone: true, earlier: [{ call: first, result: applied }] });
      expect(again.content).toMatch(/not applied/i);
      expect(again.content).toMatch(/further_to 1/);
      expect(store.rows).toHaveLength(1);
      expect(store.events).toHaveLength(1);
    });

    it.each([
      ['apply_damage', { damage: [{ amount: 5, type: 'slashing' }, { amount: 3, type: 'fire' }] }, [{ damage: [{ amount: 5, type: 'slashing' }] }, { damage: [{ amount: 3, type: 'fire' }] }]],
      ['heal', { amount: 8 }, [{ amount: 5 }, { amount: 3 }]],
      ['grant_reward', { xp: 50, currency: { gp: 10 } }, [{ xp: 50 }, { currency: { gp: 10 } }]],
    ])('is not done again in parts, however many calls come at once: %s', async (tool, whole, parts) => {
      await executor().call(tool, { character: 'Tordek', ...whole });
      const second = executor();
      const answers = await Promise.all(parts.map((part) => second.call(tool, { character: 'Tordek', ...part })));
      expect(answers.map((answer) => json(answer).alreadyDone)).toEqual([true, true]);
      expect(store.rows).toHaveLength(1);

      // The same for a further change, once a third attempt splits that.
      await second.call(tool, { character: 'Tordek', ...whole, further_to: 1 });
      expect(store.rows).toHaveLength(2);
      const third = executor();
      for (const flag of [{}, { further_to: 1 }]) {
        const again = await Promise.all(parts.map((part) => third.call(tool, { character: 'Tordek', ...part, ...flag })));
        expect(again.map((answer) => json(answer).alreadyDone)).toEqual([true, true]);
        expect(again[0]?.content).toMatch(/further_to 2/);
      }
      expect(store.rows).toHaveLength(2);
    });

    it('is done if it is said to come on top of all that was done, once or more', async () => {
      const first = executor();
      await first.call(...hit(5));
      await first.call(...hit(5));
      const second = executor();
      const further = (amount: number, further_to: number) => [hit(amount)[0], { ...hit(amount)[1], further_to }] as const;
      await Promise.all([second.call(...further(1, 2)), second.call(...further(2, 2))]);
      expect(amounts()).toEqual([5, 5, 1, 2]);
      // The next attempt has to count those too.
      const third = executor();
      for (const wrong of [1, 2, 3, 5]) expect(json(await third.call(...further(9, wrong)))).toMatchObject({ alreadyDone: true });
      expect(json(await third.call(...further(3, 4)))).not.toHaveProperty('alreadyDone');
      expect(amounts()).toEqual([5, 5, 1, 2, 3]);
      // What the model says of earlier changes is no business of Foundry's.
      expect(JSON.stringify(foundry.execute.mock.calls)).not.toContain('further_to');
    });

    it('takes no notice of the number while nothing was done before', async () => {
      const first = executor();
      await first.call('grant_reward', { character: 'Tordek', xp: 5, further_to: 1 });
      await first.call('grant_reward', { character: 'Tordek', xp: 5 });
      expect(foundry.sent('give_reward').map(({ args }) => args)).toEqual(Array(2).fill({ actorId: TORDEK.id, xp: 5 }));
    });

    it('that Foundry refuses as a further one can be tried again', async () => {
      await executor().call(...hit(5));
      const second = executor();
      foundry.refuseNext('apply_damage', 'rejected');
      const further = ['apply_damage', { ...hit(2)[1], further_to: 1 }] as const;
      expect((await second.call(...further)).isError).toBe(true);
      expect(json(await second.call(...further))).not.toHaveProperty('alreadyDone');
      expect(store.rows).toHaveLength(2);
    });

    it('is counted for each character and each tool apart', async () => {
      await executor().call(...hit(5));
      const retry = executor();
      await retry.call(...hit(5, 'fire', 'Mialee'));
      await retry.call('heal', { character: 'Tordek', amount: 2 });
      expect(store.rows).toHaveLength(3);
    });

    it('is not done again if it was cut off, or may have been applied', async () => {
      store.openStep.mockImplementationOnce((_turn, step) => {
        store.rows.push({ ...step, seq: 100 });
        return Promise.reject(new Error('crash'));
      });
      await executor().call(...hit(5));
      await settleSteps(table());
      expect(json(await executor().call(...hit(9)))).toMatchObject({ alreadyDone: true, earlier: [{ result: { amount: 5 } }] });
      expect(amounts()).toEqual([5]);

      foundry.refuseNext('heal', 'failed');
      await executor().call('heal', { character: 'Tordek', amount: 4 });
      expect(json(await executor().call('heal', { character: 'Tordek', amount: 6 }))).toMatchObject({ alreadyDone: true, earlier: [{ result: { uncertain: true } }] });
      expect(foundry.sent('heal')).toHaveLength(1);
    });
  });

  it('that Foundry refuses changed nothing, leaves no record, and can be tried another way', async () => {
    foundry.refuseNext('apply_damage', 'rejected');
    const attempt = executor();
    expect(await attempt.call(...HIT)).toEqual({ content: '{"error":"because"}', isError: true });
    expect(store.rows).toEqual([]);
    await attempt.call(...HIT);
    // The next attempt must find the one that worked.
    expect(json(await executor().call(...HIT))).toMatchObject({ alreadyDone: true });
    expect(foundry.applied.size).toBe(1 + 3);
  });

  it('that broke half way is told as such, and not repeated by a later attempt', async () => {
    foundry.refuseNext('apply_damage', 'failed');
    const first = await executor().call(...HIT);
    expect(json(first)).toMatchObject({ uncertain: true });
    expect(first.content).toMatch(/may or may not/);
    expect(store.events).toMatchObject([{ kind: 'uncertain', hidden: true }]);
    expect(json(await executor().call(...HIT))).toMatchObject({ alreadyDone: true, earlier: [{ result: { uncertain: true } }] });
    expect(foundry.sent('apply_damage')).toHaveLength(1);
  });

  it('says when a blow kills outright', async () => {
    foundry.answers.apply_damage = () => ({ name: 'Tordek', kind: 'player', amount: 24, before: { value: 12, temp: 0 }, after: { value: 0, temp: 0 }, max: 12 });
    expect(json(await executor().call(...HIT))).toMatchObject({ killedOutright: true });
    foundry.answers.apply_damage = () => ({ name: 'Tordek', kind: 'player', amount: 23, before: { value: 12, temp: 0 }, after: { value: 0, temp: 0 }, max: 12 });
    expect(json(await executor().call(...HIT))).not.toHaveProperty('killedOutright');
  });
});

describe('a step that was cut off', () => {
  it.each(['before', 'after'])('%s Foundry applied it is finished under the same id, once', async (when) => {
    store.openStep.mockImplementationOnce((_turn, step) => {
      store.rows.push({ ...step, seq: 1 });
      return Promise.reject(new Error('crash'));
    });
    await executor().call(...HIT);
    if (when === 'after') await foundry.execute({ id: 'turn-t-1', name: 'apply_damage', args: { actorId: TORDEK.id, parts: [], magical: false } });
    await settleSteps(table());
    expect(foundry.applied.size).toBe(1 + 1);
    expect(store.done()).toHaveLength(1);
    expect(store.events).toHaveLength(1);
    expect(json(await executor().call(...HIT))).toMatchObject({ alreadyDone: true });
  });

  it('is dropped if Foundry now refuses it', async () => {
    store.rows.push({ key: 'k', name: 'heal', input: { character: TORDEK, amount: 1, temporary: false }, seq: 1 });
    foundry.refuseNext('heal', 'rejected');
    await settleSteps(table());
    expect(store.rows).toEqual([]);
  });

  it.each([
    ['that lacks what the tool needs', { character: TORDEK }],
    ['of another shape', { character: 'Tordek', amount: 1, temporary: false }],
    ['that is nothing', null],
  ])('with an input %s counts as uncertain, and does not hold up the turn', async (_case, input) => {
    store.rows.push({ key: 'k', name: 'heal', input, seq: 1 }, { key: 'l', name: 'heal', input: { character: TORDEK, amount: 1, temporary: false }, seq: 2 });
    await settleSteps(table());
    expect(store.done()[0]?.done?.value).toMatchObject({ uncertain: true });
    expect(store.done()[1]?.done?.value).toMatchObject({ name: 'Tordek' });
    expect(foundry.sent('heal')).toHaveLength(1);
  });

  it('of a tool there is no more counts as uncertain', async () => {
    store.rows.push({ key: 'k', name: 'gone', input: {}, seq: 1 });
    await settleSteps(table());
    expect(store.done()[0]?.done?.value).toMatchObject({ uncertain: true });
  });
});

describe('a place', () => {
  it('is kept by its hex or its name', async () => {
    const { call } = executor();
    foundry.state.scene = { ...foundry.state.scene, hexes: 'in columns' };
    expect((await call('save_place', { hex: { col: 3, row: 4 }, holds: 'A ruined tower' })).isError).toBe(false);
    await call('save_place', { name: 'The Old Mill', holds: 'Empty' });
    // The hex is one of the map that is shown.
    expect(store.keptPlaces).toEqual([{ hex: { col: 3, row: 4 }, map: { id: SCENE, name: 'Cave' }, holds: 'A ruined tower' }, { name: 'The Old Mill', holds: 'Empty' }]);
  });

  it('by its hex needs a hex map on the table', async () => {
    const outcome = await executor().call('save_place', { hex: { col: 3, row: 4 }, holds: 'A ruined tower' });
    expect(outcome).toMatchObject({ isError: true, content: expect.stringMatching(/name/) });
    expect(store.keptPlaces).toEqual([]);
  });

  it('is read again by the hex of the map shown, or by its name', async () => {
    foundry.state.scene = { ...foundry.state.scene, hexes: 'in columns' };
    store.keptPlaces.push(
      { map: { id: 'scene00000000009', name: 'Fen' }, hex: { col: 3, row: 4 }, holds: 'Reeds' },
      { map: { id: SCENE, name: 'Cave' }, hex: { col: 3, row: 4 }, holds: 'Ruins' },
      { name: 'The Old Mill', holds: 'Empty' },
    );
    const { call } = executor();
    expect(json(await call('read_place', { hex: { col: 3, row: 4 } }))).toEqual({ places: [{ hex: { col: 3, row: 4 }, map: 'Cave', holds: 'Ruins' }] });
    expect(json(await call('read_place', { name: 'the old mill' }))).toEqual({ places: [{ name: 'The Old Mill', holds: 'Empty' }] });
    expect(json(await call('read_place', { hex: { col: 0, row: 0 } }))).toEqual({ places: [] });
  });

  it.each([
    ['neither hex nor name', { holds: 'Something' }],
    ['nothing in it', { name: 'Mill' }],
  ])('with %s is not kept', async (_, input) => {
    expect((await executor().call('save_place', input)).isError).toBe(true);
    expect(store.keptPlaces).toEqual([]);
  });
});

describe('rating a fight before it starts', () => {
  const each = <Value>(keys: readonly string[], value: Value) => Object.fromEntries(keys.map((key) => [key, value]));
  const hero = (name: string, level: number, companion = false) => ({
    id: `actor${name.padStart(11, '0')}`, name, companion, players: [], race: 'Dwarf', classes: [], level, xp: null, hp: { value: 20, max: 20, temp: 0 }, ac: 15,
    abilities: each(ABILITIES, { score: 10, modifier: 0, save: 0 }), skills: each(SKILLS, 0), passivePerception: 10, inspiration: false,
    conditions: [], exhaustion: 0, deathSaves: { success: 0, failure: 0 }, spellSlots: [], spells: [], items: [], leftOut: 0, currency: each(COINS, 0),
  });
  const entries: Record<string, object> = {
    ogre: { entry: 'ogre', name: 'Ogre', type: 'npc', cr: 2, xp: 450 },
    rat: { entry: 'rat', name: 'Rat', type: 'npc', cr: 0, xp: 10 },
    bandit: { entry: 'bandit', name: 'Bandit', type: 'character' },
    rope: { entry: 'rope', name: 'Rope', type: 'loot' },
  };
  const rate = (...monsters: [string, number][]) => {
    foundry.answers.read_characters = () => ({ characters: [hero('Tordek', 3), hero('Mira', 3, true), hero('Bren', 3, true)], leftOut: 0 });
    foundry.answers.read_compendium = ({ entry }: { entry: string }) => ({ compendium: 'x.monsters', rules: '2014', text: 'Text', page: 1, pages: 1, ...entries[entry] });
    return executor().call('rate_encounter', { monsters: monsters.map(([entry, count]) => ({ entry, count })) });
  };

  it('weighs the monsters against the party, and says when it is too much', async () => {
    // Three of level 3: deadly is 1200. One ogre is 450.
    expect(json(await rate(['ogre', 1]))).toMatchObject({ rating: 'medium', adjustedXp: 450, party: { deadly: 1200 } });
    // Two ogres and four rats: 940, doubled. In play it is rated, not refused.
    expect(json(await rate(['ogre', 2], ['rat', 4]))).toMatchObject({ rating: 'deadly', adjustedXp: 1880 });
    expect(store.rows).toEqual([]);
  });

  it('leaves an enemy built as a character for the DM to judge', async () => {
    expect(json(await rate(['ogre', 1], ['bandit', 2]))).toMatchObject({ rating: 'unrated', adjustedXp: 450, unrated: ['Bandit'] });
  });

  it('refuses what cannot fight', async () => {
    const { content, isError } = await rate(['rope', 1]);
    expect(isError).toBe(true);
    expect(content).toMatch(/not a monster/);
  });
});

describe('a roll on a table', () => {
  const roll = ['roll_table', { entry: 'Compendium.a.b.Adventure.c.RollTable.d' }] as const;

  it('gives the result to the DM and keeps it from the players', async () => {
    expect(json(await executor().call(...roll))).toEqual({ table: 'Weather', total: 3, result: 'Rain' });
    expect(foundry.sent('roll_table')).toEqual([{ id: 'turn-t-1', name: 'roll_table', args: { entry: roll[1].entry } }]);
    expect(store.events).toMatchObject([{ kind: 'table_roll', data: { table: 'Weather', result: 'Rain' }, hidden: true }]);
  });

  it('is not rolled anew when the turn is tried again, but twice in one attempt is twice', async () => {
    const first = executor();
    await first.call(...roll);
    await first.call(...roll);
    expect(json(await executor().call(...roll))).toMatchObject({ alreadyDone: true });
    expect(foundry.sent('roll_table')).toHaveLength(2);
  });
});

describe('a roll for the world', () => {
  it('is hidden: nothing of it is shown, and only the DM knows of it', async () => {
    const outcome = json(await executor().call('roll_npc', { formula: '1d20 + 3', label: 'Goblin sneaks', dc: 15 }));
    expect(outcome).toMatchObject({ total: 15, success: true, shown: false });
    expect(foundry.sent('roll_dice')).toEqual([{ id: 'turn-t-1', name: 'roll_dice', args: { formula: '1d20 + 3' } }]);
    expect(store.events).toMatchObject([{ kind: 'npc_roll', hidden: true, secret: { dc: 15, success: true } }]);
  });

  it('can be shown, without its difficulty', async () => {
    await executor().call('roll_npc', { formula: '1d20 + 3', label: 'Goblin sneaks', dc: 15, show: true });
    expect(foundry.sent('roll_dice')[0]?.args).toEqual({ formula: '1d20 + 3', show: { label: 'Goblin sneaks' } });
    expect(store.events[0]).toMatchObject({ hidden: false });
    expect(JSON.stringify(store.events[0]?.data)).not.toMatch(/dc|success/);
  });

  it('shown in a private turn is a whisper', async () => {
    privateTo = ANN;
    await executor().call('roll_npc', { formula: '1d20', label: 'x', show: true });
    expect(foundry.sent('roll_dice')[0]?.args).toMatchObject({ show: { to: ANN } });
  });

  it.each(['1d20+3', 'd20 + 3', ' 3 + 1D20'])('knows the same dice when they are written %s', async (formula) => {
    await executor().call('roll_npc', { formula: '1d20 + 3', label: 'a' });
    expect(json(await executor().call('roll_npc', { formula, label: 'a' }))).toMatchObject({ alreadyDone: true });
    expect(json(await executor().call('roll_npc', { formula: '1d20 + 4', label: 'a' }))).not.toHaveProperty('alreadyDone');
  });

  it('gives the first result again, whatever the difficulty is now', async () => {
    const first = json(await executor().call('roll_npc', { formula: '1d20 + 3', label: 'a', dc: 16 }));
    const again = json(await executor().call('roll_npc', { formula: '1d20 + 3', label: 'b', dc: 5 }));
    expect(again).toMatchObject({ alreadyDone: true, result: first });
    expect(foundry.sent('roll_dice')).toHaveLength(1);
  });
});

describe('asking a player to roll', () => {
  const ASK = ['request_roll', { character: 'Tordek', roll: { kind: 'skill', skill: 'prc' }, dc: 15, reason: 'A noise' }] as const;

  it('gives the roll and how it went, and sends the difficulty nowhere', async () => {
    store.status.result = [D20];
    const outcome = json(await executor().call(...ASK));
    expect(outcome).toMatchObject({ who: 'Tordek', roll: 'Perception check', rolled: true, total: 15, natural: 12, dc: 15, success: true });
    expect(foundry.sent('post_roll_request')).toEqual([
      { id: 'turn-t-1-card', name: 'post_roll_request', args: { requestId: 'turn-t-1', actorId: TORDEK.id, roll: { kind: 'skill', skill: 'prc' }, advantage: 'normal', reason: 'A noise' } },
    ]);
    expect(foundry.sent('close_roll_request')[0]).toMatchObject({ id: 'turn-t-1-close', args: { requestId: 'turn-t-1', outcome: 'rolled' } });
    expect(JSON.stringify(foundry.execute.mock.calls)).not.toMatch(/"dc"/);
    expect(store.rollPosted).toHaveBeenCalledWith('turn-t-1', [ANN]);
    expect(store.events).toMatchObject([{ kind: 'roll', hidden: false, data: { who: 'Tordek', total: 15 }, secret: { dc: 15, success: true } }]);
    expect(JSON.stringify(store.events[0]?.data)).not.toMatch(/dc|success/);
  });

  it.each([
    [{ advantage: 'advantage' }],
    [{ bonus: '1d4' }],
    [{ roll: { kind: 'skill', skill: 'prc', ability: 'wis' } }],
  ])('is not asked again by a later attempt that adds %o', async (change) => {
    store.status.result = [D20];
    await executor().call(...ASK);
    expect(json(await executor().call(ASK[0], { ...ASK[1], ...change }))).toMatchObject({ alreadyDone: true });
    expect(foundry.sent('post_roll_request')).toHaveLength(1);
  });

  it('misses by one', async () => {
    store.status.result = [{ ...D20, total: 14 }];
    expect(json(await executor().call(...ASK))).toMatchObject({ success: false });
  });

  it('needs no difficulty for a death save, which is always against 10', async () => {
    store.status.result = [{ ...D20, total: 10 }];
    const outcome = await executor().call('request_roll', { character: 'Tordek', roll: { kind: 'death' } });
    expect(json(outcome)).toMatchObject({ dc: 10, success: true });
  });

  it('is a whisper in a private turn', async () => {
    privateTo = ANN;
    store.status.result = [D20];
    await executor().call(...ASK);
    expect(foundry.sent('post_roll_request')[0]?.args).toMatchObject({ to: ANN });
  });

  it.each([
    ['nobody rolls', { waitedMs: 600_001 }, /nobody rolled/i],
    ['the player only writes', { waitedMs: 600_001, typedMs: 500_000 }, /wrote.*did not roll/],
  ])('is given up when %s', async (_case, status, expected) => {
    Object.assign(store.status, status);
    const outcome = await executor().call(...ASK);
    expect(outcome.isError).toBe(false);
    expect(json(outcome)).toMatchObject({ rolled: false });
    expect(outcome.content).toMatch(expected);
    expect(foundry.sent('close_roll_request')[0]?.args).toMatchObject({ outcome: 'withdrawn' });
  });

  it('goes on waiting after the player wrote, and reminds them once a minute has passed', async () => {
    Object.assign(store.status, { waitedMs: 70_000, typedMs: 59_000 });
    const asking = executor().call(...ASK);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
    await wait();
    expect(foundry.sent('remind_roll')).toEqual([]);
    store.status.typedMs = 60_001;
    await wait();
    expect(foundry.sent('remind_roll')).toEqual([{ id: 'turn-t-1-reminder', name: 'remind_roll', args: { requestId: 'turn-t-1' } }]);
    expect(store.closeRoll).not.toHaveBeenCalled();
    store.status.result = [D20];
    expect(json(await asking)).toMatchObject({ rolled: true });
  });

  it('says why a roll on the sheet did not count, even if they were reminded before', async () => {
    Object.assign(store.status, { waitedMs: 70_000, typedMs: 61_000 });
    const asking = executor().call(...ASK);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
    await wait();
    Object.assign(store.status, { because: 'advantage', misses: 1 });
    await wait();
    expect(foundry.sent('remind_roll')).toEqual([
      { id: 'turn-t-1-reminder', name: 'remind_roll', args: { requestId: 'turn-t-1' } },
      { id: 'turn-t-1-reminder-advantage-1', name: 'remind_roll', args: { requestId: 'turn-t-1', because: 'advantage', miss: 1 } },
    ]);
    store.status.result = [D20];
    await asking;
  });

  it('says at once, and each time, that a roll on the sheet did not count', async () => {
    Object.assign(store.status, { waitedMs: 1_000, typedMs: 0, because: 'mode', misses: 1 });
    const asking = executor().call(...ASK);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
    await wait();
    store.status.misses = 2;
    await wait();
    expect(foundry.sent('remind_roll').map(({ args }) => args)).toEqual([1, 2].map((miss) => ({ requestId: 'turn-t-1', because: 'mode', miss })));
    store.status.result = [D20];
    await asking;
  });

  it('says in the end why a roll on the sheet did not count', async () => {
    Object.assign(store.status, { waitedMs: 700_000, typedMs: 1, because: 'advantage' });
    const outcome = json(await executor().call(...ASK));
    expect(outcome).toMatchObject({ rolled: false, why: expect.stringMatching(/sheet.*did not count.*advantage/) as string });
  });

  it('reminds nobody who has rolled, or who has not written anything', async () => {
    Object.assign(store.status, { result: [D20], typedMs: 90_000 });
    await executor().call(...ASK);
    Object.assign(store.status, { result: null, closed: false, typedMs: null, waitedMs: 600_001 });
    await executor().call(...ASK);
    expect(foundry.sent('remind_roll')).toEqual([]);
  });

  it('does not mind a reminder that cannot be posted', async () => {
    Object.assign(store.status, { waitedMs: 70_000, typedMs: 61_000 });
    foundry.refuseNext('remind_roll', 'failed');
    const asking = executor().call(...ASK);
    await new Promise((resolve) => setTimeout(resolve, 30));
    store.status.result = [D20];
    expect(json(await asking)).toMatchObject({ rolled: true });
    expect(foundry.sent('remind_roll')).toHaveLength(1);
  });

  it('gives a roll that was away a moment to come in after a restart', async () => {
    store.rows.push({ key: 'k', name: 'request_roll', input: { ...ASK[1], character: TORDEK, advantage: 'normal' }, seq: 1 });
    Object.assign(store.status, { waitedMs: 3_600_000, typedMs: 3_000_000 });
    const settling = settleSteps({ ...table(), timing: { ...table().timing, resendMs: 5_000 } });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(foundry.sent('remind_roll')).toEqual([]);
    store.status.result = [D20];
    await settling;
    expect(store.done()[0]?.done?.value).toMatchObject({ rolled: true });
  });

  it('whose card may not be there is given up', async () => {
    foundry.refuseNext('post_roll_request', 'failed');
    expect(json(await executor().call(...ASK))).toMatchObject({ rolled: false });
    expect(store.closeRoll).toHaveBeenCalled();
  });

  it('who cannot be asked is refused', async () => {
    foundry.refuseNext('post_roll_request', 'rejected');
    expect((await executor().call(...ASK)).isError).toBe(true);
    expect(store.closeRoll).toHaveBeenCalled();
    expect(store.rows).toEqual([]);
  });
});

it('stops the clock while Foundry or a player is waited for, not for a note', async () => {
  const hold = vi.fn();
  const { call } = createToolExecutor({ ...table(), earlier: [], hold: (work) => (hold(), work()), onFatal });
  await call(...note('a'));
  expect(hold).not.toHaveBeenCalled();
  await call('read_characters', {});
  await call(...HIT);
  expect(hold).toHaveBeenCalledTimes(2);
});

describe('a rest of a companion', () => {
  it('is taken in Foundry and remembered', async () => {
    const outcome = await executor().call('rest_companion', { character: 'Mira', length: 'long' });
    expect(outcome.isError).toBe(false);
    expect(foundry.sent('rest')[0]?.args).toEqual({ actorId: MIRA.id, length: 'long' });
  });
});

describe('the tools of a planned campaign', () => {
  const encounter = (chapter: number, name: string) => ({
    chapter, name, monsters: [{ entry: 'Compendium.x.y.Actor.rat', name: 'Rat', count: 3, cr: 0, xp: 10 }], ground: 'Wet', want: 'Grain', giveUp: 'At half', map: 'A cellar', mapId: 'cellar.dd2vtt', rating: 'easy', adjustedXp: 60,
  });
  const chapter = (number: number, ending: string | null) => ({ number, title: 't', purpose: 'p', place: 'p', leadsToGoal: 'l', detail: null, ending });
  const plan = (): SavedPlan => ({
    goal: { aim: 'a', win: 'w', lose: 'l', told: true }, outline: { truth: 't', opponent: 'o', opponentAim: 'a' },
    chapters: [chapter(1, 'done'), chapter(2, null)], clues: [], encounters: [encounter(1, 'Gate'), encounter(2, 'Cellar')],
  });

  it('read an encounter of the chapter now, with the entries to bring its monsters in by', async () => {
    store.saved = plan();
    const read = await executor().call('read_encounter', { name: ' cellar ' });
    expect(json(read)).toEqual({
      name: 'Cellar', monsters: [{ entry: 'Compendium.x.y.Actor.rat', name: 'Rat', count: 3, cr: 0 }], ground: 'Wet', want: 'Grain', giveUp: 'At half', map: 'A cellar', mapId: 'cellar.dd2vtt', rating: 'easy',
    });
    expect(store.rows).toEqual([]);
  });

  it('give no id of a map that cannot be put on the table', async () => {
    store.saved = plan();
    maps.has.mockResolvedValue(false);
    const read = json(await executor().call('read_encounter', { name: 'Cellar' }));
    expect(read).toMatchObject({ name: 'Cellar', map: 'A cellar' });
    expect(read).not.toHaveProperty('mapId');
    expect(maps.has).toHaveBeenCalledWith('cellar.dd2vtt');
  });

  it('give no id of a map that is only to look at, though it was chosen before that was known', async () => {
    store.saved = plan();
    maps.about.mockResolvedValue({ lookOnly: 'only to look at' });
    expect(json(await executor().call('read_encounter', { name: 'Cellar' }))).not.toHaveProperty('mapId');
  });

  it.each(['Gate', 'Bridge'])('refuse %s, which is not an encounter of this chapter, and name those that are', async (name) => {
    store.saved = plan();
    const { content, isError } = await executor().call('read_encounter', { name });
    expect(isError).toBe(true);
    expect(content).toContain('Cellar');
    expect(content).not.toContain('Grain');
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('mark a clue as found', async () => {
    expect((await executor().call('find_clue', { name: 'Boot' })).isError).toBe(false);
    expect(store.found).toEqual(['Boot']);
    expect((await executor().call('find_clue', { name: 'Hat' })).content).toContain('Boot');
  });

  it('end a chapter once, also when the turn is tried again in other words', async () => {
    const first = json(await executor().call('complete_chapter', { chapter: 1, happened: 'They left.' }));
    expect(first).toMatch(/planned right after your reply/);
    expect(JSON.stringify(await executor().call('complete_chapter', { chapter: 1, happened: 'They went.' }))).toMatch(/already/i);
    expect(store.ended).toEqual([[1, 'They left.']]);
  });

  it('say when the campaign is over, and why a chapter cannot be ended', async () => {
    expect(json(await executor().call('complete_chapter', { chapter: 2, happened: 'x' }))).toMatch(/campaign is over/i);
    expect((await executor().call('complete_chapter', { chapter: 3, happened: 'x' })).content).toMatch(/chapter now is 1/);
  });
});

describe('a map from the library', () => {
  const FILE = `${'0'.repeat(32)}.png`;
  const show = ['activate_scene', { map: 'cellar.dd2vtt' }] as const;
  beforeEach(() => {
    foundry.answers.activate_scene = () => ({ id: SCENE, name: 'Map 000000' });
  });

  it('is found with search_maps', async () => {
    expect(json(await executor().call('search_maps', { query: 'cellar' }))).toEqual({ maps: [{ map: 'cellar.dd2vtt', squares: '4 x 2', walls: true }], total: 1, pages: 1 });
    expect(maps.search).toHaveBeenCalledWith('cellar', 1);
    expect(foundry.execute).not.toHaveBeenCalled();
  });

  it("is searched without taking from the model's time, as the files are large", async () => {
    let held = 0;
    const counting = createToolExecutor({ ...table(), earlier: [], hold: (work) => (held++, work()), onFatal });
    await counting.call('search_maps', {});
    expect(held).toBe(1);
  });

  it('is put on the table with activate_scene, and which it was is kept from the players', async () => {
    expect(json(await executor().call(...show))).toEqual({ shown: 'Map 000000', map: 'cellar.dd2vtt' });
    expect(foundry.sent('activate_scene')).toEqual([{ id: 'turn-t-1', name: 'activate_scene', args: { map: { file: FILE, ...MAP_SCENE } } }]);
    expect(store.events).toEqual([{ kind: 'scene', data: { scene: 'Map 000000' }, secret: { map: 'cellar.dd2vtt' }, hidden: false }]);
    // What the model is told of a step again holds no walls.
    expect(JSON.stringify(store.rows.map(({ input }) => input))).not.toContain('walls');
  });

  it('says what the DM has to know to use it', async () => {
    const about = { scale: '5 feet a square', lookOnly: 'only to look at', buildings: 'solid blocks' };
    maps.about.mockResolvedValueOnce(about);
    expect(json(await executor().call(...show))).toEqual({ shown: 'Map 000000', map: 'cellar.dd2vtt', ...about });
  });

  it('is shown once when the turn is tried again', async () => {
    await executor().call(...show);
    await executor().call(...show);
    expect(foundry.sent('activate_scene')).toHaveLength(1);
  });

  it('is put on the table after all when the step was cut off', async () => {
    store.rows.push({ key: 'k', name: 'activate_scene', input: { map: 'cellar.dd2vtt', prepared: { map: 'cellar.dd2vtt' } }, seq: 1 });
    await settleSteps(table());
    expect(foundry.sent('activate_scene')).toMatchObject([{ args: { map: { file: FILE } } }]);
    expect(store.done()).toHaveLength(1);
  });

  it('that cannot be shown is refused with why, and nothing is changed', async () => {
    maps.scene.mockRejectedValueOnce(new MapProblem('FOUNDRY_DATA_PATH is not set in .env, so no map can be shown'));
    const { content, isError } = await executor().call(...show);
    expect(isError).toBe(true);
    expect(content).toMatch(/FOUNDRY_DATA_PATH/);
    expect(store.rows).toEqual([]);
    expect(foundry.execute).not.toHaveBeenCalled();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('is refused when there is no library', async () => {
    const without = createToolExecutor({ ...table(), maps: undefined, earlier: [], hold: (work) => work(), onFatal });
    expect((await without.call(...show)).isError).toBe(true);
    expect(json(await without.call('search_maps', {}))).toMatchObject({ total: 0 });
    expect(onFatal).not.toHaveBeenCalled();
  });

  it.each([{}, { map: 'cellar.dd2vtt', scene: 'Cave' }])('is one way of saying which scene, and not two: %o', async (input) => {
    expect((await executor().call('activate_scene', input)).content).toMatch(/either/);
  });
});
