import { ABILITIES, COINS, SKILLS, type ActionEvent, type Character, type ChatEvent, type Command, type CommandResult, type Creature, type Fight, type MapScene, LIMITS, type RollResultEvent } from '@dungeon/shared';
import { sql } from 'drizzle-orm';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModuleClient } from '../src/bridge/server';
import { adventureStore } from '../src/db/adventures';
import { migrateDatabase } from '../src/db/migrate';
import { campaigns } from '../src/db/schema';
import { type GameStore, gameStore } from '../src/db/store';
import { ENDED_UNTOLD, GAVE_UP, LOST, MAPS_WANTED, NEXT_PLANNED, NEXT_PLANNING, NEXT_PLAN_FAILED, NOTHING_YET, PLANNED, PLANNING as NOTICE, PLAN_FAILED, createDungeonMaster } from '../src/dm/dungeon-master';
import { type FakeStep, createFakeProvider } from '../src/dm/providers/fake';
import type { MemoryLimits } from '../src/dm/memory';
import { ADVENTURE_GOAL, ADVENTURE_PLAN, BOOK_PLAN, BOOK_PLAN_TOOLS, NEXT_PLAN_PROMPT, NEXT_PLAN_TOOLS, PLAN_PROMPT, PLAN_TOOLS } from '../src/dm/planner';
import type { Prepared } from '../src/prepare/prepared';
import { FROM_ADVENTURE, FROM_BOOK, FROM_PLAN, NO_PLAN, SESSION_ZERO, SYSTEM_PROMPT } from '../src/dm/prompt';
import type { DmProvider } from '../src/dm/providers/types';
import { openEmptyTestDatabase } from './database';
import { mapLibrary } from '../src/dm/fakes';
import { testRow } from '../src/adventure/test-map';
import { folder, png } from '../src/maps/fixtures';
import { createMaps } from '../src/maps/library';

const DM = 'dmUser0000000001';
const GAME = { worldId: 'my-world', userId: DM };
const ANN = 'player0000000001';
const BOB = 'player0000000002';
const TIMING = { turnMs: 5_000, retryMs: 5, maxRetryMs: 20, graceMs: 50, pollMs: 10, rollMs: 60_000, remindMs: 60_000, resendMs: 0, settleMs: 0, planMs: 5_000 };
const ACTOR = 'actor00000000001';

/** For what happens at once, unless the computer is busy. */
const WAIT = { timeout: 5_000 };

let count = 0;
const chat = (content: string, changes: Partial<ChatEvent> = {}): ChatEvent => ({
  type: 'chat',
  messageId: `m${String(++count).padStart(15, '0')}`,
  author: { userId: ANN, name: 'Ann', isGm: false },
  speaker: { alias: 'Tordek', actor: { id: 'actor00000000001', ownedByAuthor: true } },
  content,
  whisperTo: [],
  ...changes,
});
const whisper = (content: string, changes: Partial<ChatEvent> = {}) => chat(content, { whisperTo: [DM], ...changes });
const bob = { author: { userId: BOB, name: 'Bob', isGm: false } };

const D20 = (result: number) => ({ formula: '1d20 + 3', total: result + 3, dice: [{ faces: 20, results: [{ result, active: true }] }] });
const creature = (id: string, name: string, kind: Creature['kind']): Creature => ({
  id, name, kind, hp: { value: 12, max: 12, temp: 0 }, ac: 16, speed: 30, conditions: [], canAct: true, at: null, size: 1, disposition: 'friendly', hidden: false,
});
const CREATURES = [creature(ACTOR, 'Tordek', 'player'), creature('actor00000000002', 'Mira', 'companion'), creature('actor00000000003', 'Goblin', 'other')];
const USED = {
  name: 'Mira', item: { id: 'item000000000001', name: 'Bow' }, activity: { id: 'activity00000001', name: 'x', type: 'utility' }, others: [], scaling: 0, magical: false, healing: false,
  criticalAt: null, save: null, targets: [], damage: null, hasDamage: false,
};
/** Tordek, Mira and the goblin take turns. */
const fightAt = (index: number, round = 1): Fight => {
  const order = CREATURES.map(({ id, name, kind }, i) => ({ combatant: `combatant000000${i}`, creature: id, name, kind, initiative: 20 - i, canAct: true, defeated: false }));
  return { id: 'fight00000000001', round, turn: order[index]?.combatant ?? null, order };
};

const each = <Value>(keys: readonly string[], value: Value) => Object.fromEntries(keys.map((key) => [key, value]));
const sheet = (id: string, name: string, companion: boolean) => ({
  id, name, companion, players: [], race: null, classes: [], level: 3, xp: null, hp: { value: 20, max: 20, temp: 0 }, ac: 15,
  abilities: each(ABILITIES, { score: 10, modifier: 0, save: 0 }), skills: each(SKILLS, 0), passivePerception: 10, inspiration: false,
  conditions: [], exhaustion: 0, deathSaves: { success: 0, failure: 0 }, spellSlots: [], spells: [], items: [], leftOut: 0, currency: each(COINS, 0),
}) as unknown as Character;

/** Stands in for the bridge and the module, which applies an id once and answers a repeat with the first result. */
function fakeTable() {
  const posts: { game: ModuleClient; id: string; text: string; to: string[] | undefined }[] = [];
  /** What was applied, reading aside. */
  const applied: Command[] = [];
  const results = new Map<string, unknown>();
  let hp = 12;
  let fight: Fight | null = null;
  let map: MapScene | null = null;
  const apply = (command: Command, game: ModuleClient): unknown => {
    switch (command.name) {
      case 'post_chat':
        posts.push({ game, id: command.id, text: command.args.text, to: command.args.to });
        return { messageId: 'posted0000000001' };
      case 'activate_scene':
        if ('map' in command.args) map = command.args.map;
        return { id: 'scene00000000001', name: 'Map 000000' };
      case 'reveal_door': {
        const { args } = command;
        if (!('door' in args) || !map) throw new Error('no such door');
        map.walls.push({ c: args.door, kind: 'door' });
        return { at: { col: 1, row: 1 }, locked: false };
      }
      case 'read_scene':
        return { scene: map && { id: 'scene00000000001', name: 'Map 000000', columns: 20, rows: 10, perSquare: 5, units: 'ft', map: map.file, secretDoors: [], lockedDoors: [], doors: map.walls.filter((wall) => 'kind' in wall && wall.kind === 'door').map(({ c }) => c) }, scenes: [], creatures: CREATURES, leftOut: 0, fight };
      case 'use_item':
        return USED;
      case 'next_turn': {
        const index = fight?.order.findIndex(({ combatant }) => combatant === fight?.turn) ?? -1;
        fight = index === 2 ? fightAt(0, (fight?.round ?? 0) + 1) : fightAt(index + 1, fight?.round);
        return { moved: true, fight };
      }
      case 'read_characters':
        return { characters: [sheet(ACTOR, 'Tordek', false), sheet('actor00000000002', 'Mira', true)], leftOut: 0 };
      case 'read_compendium':
        return { entry: command.args.entry, name: 'Rat', type: command.args.entry.includes('.Adventure.') ? 'Adventure' : 'npc', compendium: 'x.monsters', rules: '2014', text: 'Text', page: 1, pages: 1, cr: 0, xp: 10 };
      case 'post_roll_request':
        return { name: 'Tordek', asked: [ANN] };
      case 'remind_roll':
        return { posted: true };
      case 'close_roll_request':
        return { found: true };
      case 'roll_dice':
        return { roll: D20(10 + applied.length) };
      case 'apply_damage': {
        const before = { value: hp, temp: 0 };
        hp -= command.args.parts[0]?.amount ?? 0;
        return { name: 'Tordek', kind: 'player', amount: before.value - hp, before, after: { value: hp, temp: 0 }, max: 12 };
      }
      default:
        throw new Error(`not faked: ${command.name}`);
    }
  };
  const execute = vi.fn((command: Command, game: ModuleClient): Promise<CommandResult> => {
    const { id, name } = command;
    if (!results.has(id)) {
      results.set(id, apply(command, game));
      if (name !== 'read_scene' && name !== 'read_characters' && name !== 'read_compendium') applied.push(command);
    }
    return Promise.resolve({ type: 'command-result', id, ok: true, data: results.get(id) });
  });
  const refuse = (code: 'unavailable' | 'rejected' | 'failed') => (command: Command) =>
    Promise.resolve({ type: 'command-result' as const, id: command.id, ok: false as const, error: { code, message: 'no' } });
  return { setFight: (now: Fight | null) => (fight = now), posts, applied, execute, refuse, hp: () => hp, names: () => applied.map(({ name }) => name), said: () => posts.map(({ text, to }) => (to ? [text, to] : [text])) };
}

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let table: ReturnType<typeof fakeTable>;
const log = vi.fn<(line: string) => void>();
let running: ReturnType<typeof createDungeonMaster>[] = [];

beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());
beforeEach(async () => {
  await connection.db.execute(sql`truncate turns, player_messages, tool_calls, gm_notes, token_usage, roll_requests, player_actions, events, npcs, summaries, campaigns, chapters, encounters, clues, map_files, map_wishes, drawn_maps, adventures cascade`);
  table = fakeTable();
  log.mockClear();
});
afterEach(async () => {
  await Promise.all(running.map((dm) => dm.stop()));
  running = [];
});

/** Starts the service's DM, as after a restart when one ran before. */
function start(
  script: FakeStep[][] | DmProvider = [],
  { storeFor = (game: ModuleClient) => gameStore(connection.db, game), timing = {}, memory, maps }: { storeFor?: (game: ModuleClient) => GameStore; timing?: Partial<typeof TIMING>; memory?: MemoryLimits; maps?: Parameters<typeof createDungeonMaster>[0]['maps'] } = {},
) {
  const provider = Array.isArray(script) ? createFakeProvider(script) : script;
  const dm = createDungeonMaster({ storeFor, provider, model: 'some-model', planModel: 'plan-model', execute: table.execute, log, timing: { ...TIMING, ...timing }, memory, maps });
  running.push(dm);
  return { dm, requests: 'requests' in provider ? (provider as ReturnType<typeof createFakeProvider>).requests : [] };
}
const posted = (n: number) => vi.waitFor(() => expect(table.posts).toHaveLength(n), WAIT);
const quiet = () => new Promise((resolve) => setTimeout(resolve, 150));
const finished = async () =>
  Number((await connection.db.execute(sql`select count(*) as n from turns where finished_at is not null`))[0]?.n);

describe('chat', () => {
  it('is answered in public, once', async () => {
    const { dm, requests } = start([[{ text: 'The door creaks.' }]]);
    const event = chat('<p>I open the <b>door</b></p>');
    await dm.receive(event, GAME);
    await posted(1);
    await dm.receive(event, GAME);
    await quiet();
    expect(table.said()).toEqual([['The door creaks.']]);
    expect(table.posts[0]?.game).toEqual(GAME);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.context).toContain('{"from":"Ann","character":"Tordek","said":"I open the door"}');
    expect(requests[0]?.model).toBe('some-model');
  });

  it('is stored before it is confirmed, and answered after that', async () => {
    const { dm } = start([[{ stall: true }]]);
    await dm.receive(chat('Hello'), GAME);
    expect((await connection.db.execute(sql`select text from player_messages`))[0]).toEqual({ text: 'Hello' });
  });

  it('that cannot be stored is not confirmed, and the error quotes nothing of it', async () => {
    const { dm } = start();
    await connection.db.execute(sql`alter table player_messages rename to gone`);
    const failure = await dm.receive(whisper('my secret'), GAME).then(() => null, (error: unknown) => error);
    await connection.db.execute(sql`alter table gone rename to player_messages`);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain('my secret');
  });

  it('without any text is let go', async () => {
    const { dm, requests } = start();
    await dm.receive(chat('<img src="x">'), GAME);
    await quiet();
    expect(requests).toEqual([]);
  });

  it('of a Game Master other than the DM is answered too, and marked as such', async () => {
    const { dm, requests } = start();
    await dm.receive(chat('Skip the inn', { author: { userId: BOB, name: 'Sam', isGm: true } }), GAME);
    await posted(1);
    expect(requests[0]?.context).toContain('"gameMaster":true');
  });

  it('does not take the name of an actor the author does not own', async () => {
    const { dm, requests } = start();
    await dm.receive(chat('Kneel', { speaker: { alias: 'The King', actor: { id: 'actor00000000001', ownedByAuthor: false } } }), GAME);
    await posted(1);
    expect(requests[0]?.context).not.toContain('The King');
  });

  it('that comes during a turn waits, and the next turn answers all of it', async () => {
    let finish = () => {};
    const contexts: string[] = [];
    const { dm } = start({
      name: 'fake',
      run: async ({ context }) => {
        contexts.push(context);
        if (contexts.length === 1) await new Promise<void>((resolve) => (finish = resolve));
        return `reply ${contexts.length}`;
      },
    });
    await dm.receive(chat('one'), GAME);
    await vi.waitFor(() => expect(contexts).toHaveLength(1), WAIT);
    await dm.receive(chat('two'), GAME);
    await dm.receive(chat('three', bob), GAME);
    await quiet();
    expect(contexts).toHaveLength(1);
    finish();
    await posted(2);
    await quiet();
    expect(contexts).toHaveLength(2);
    expect(contexts[1]?.split('## To answer now')[1]).toMatch(/two.*\n.*three/);
    expect(contexts[1]).toContain('{"dm":"reply 1"}');
  });

  it('keeps its order when it comes all at once', async () => {
    const { dm } = start([[{ stall: true }]]);
    await Promise.all(Array.from({ length: 15 }, (_, i) => dm.receive(chat(`${i}`), GAME)));
    const rows = await connection.db.execute(sql`select text from player_messages order by seq`);
    expect(rows.map(({ text }) => text)).toEqual(Array.from({ length: 15 }, (_, i) => `${i}`));
  });
});

describe('a private note', () => {
  it('is answered by a whisper to its author only', async () => {
    const { dm, requests } = start([[{ text: 'It is cursed.' }]]);
    await dm.receive(whisper('I pocket the ring', { whisperTo: [DM, BOB] }), GAME);
    await posted(1);
    expect(table.said()).toEqual([['It is cursed.', [ANN]]]);
    expect(requests[0]?.context).toMatch(/Only "Ann" reads your reply/);
  });

  it('is never answered together with public chat or with the note of another', async () => {
    const { dm, requests } = start([[{ text: 'first' }]]);
    await dm.receive(chat('hello'), GAME);
    await Promise.all([dm.receive(whisper('ann secret'), GAME), dm.receive(whisper('bob secret', bob), GAME), dm.receive(chat('bye'), GAME)]);
    await vi.waitFor(async () => expect(await finished()).toBeGreaterThanOrEqual(3), WAIT);
    await quiet();
    for (const { context } of requests) {
      const now = context.split('## To answer now')[1] ?? '';
      const kinds = [/hello|bye/, /ann secret/, /bob secret/].filter((kind) => kind.test(now));
      expect(kinds).toHaveLength(1);
    }
    expect(table.posts.filter(({ to }) => to?.join() === ANN)).toHaveLength(1);
    expect(table.posts.filter(({ to }) => to?.join() === BOB)).toHaveLength(1);
  });

  it('has the tokens of each reply counted in the log', async () => {
    const { dm, requests } = start([[{ tool: 'add_gm_note', input: { text: 'x' } }, { text: 'One.' }], [{ text: 'Two.' }]]);
    await dm.receive(chat('door one'), GAME);
    await posted(1);
    await dm.receive(chat('door two'), GAME);
    await posted(2);
    const lines = log.mock.calls.flat().filter((line) => line.startsWith('Tokens'));
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^Tokens for play \(some-model, 1 tool calls\): [\d,]+ input/);
    expect(lines[3]).toMatch(/^Tokens since the start: /);
    // The first turn is by then part of what the cache can keep.
    expect(requests[1]?.context.slice(0, requests[1].breaks?.at(-1))).toMatch(/door one[\s\S]*One\."}\n{"yourNote":"x"}$/);
  });

  it('is not written to the log', async () => {
    const { dm } = start([[{ fail: 'overloaded' }], [{ text: 'my answer' }]]);
    await dm.receive(whisper('my secret'), GAME);
    await posted(1);
    expect(log.mock.calls.join()).toContain('overloaded');
    expect(log.mock.calls.join()).not.toMatch(/my secret|my answer/);
  });

  it('that gets no answer is told so in private', async () => {
    const { dm } = start([[{ fail: 'x' }], [{ fail: 'x' }], [{ fail: 'x' }]]);
    await dm.receive(whisper('psst'), GAME);
    await posted(1);
    expect(table.said()).toEqual([[GAVE_UP, [ANN]]]);
  });
});

describe('a world with no campaign', () => {
  const agreement = { setting: 'Marsh, grim', play: 'Puzzles', leaveOut: 'Spiders', length: 'Short', character: 'Tordek, a dwarf', companions: 'One' };
  const startIt = { tool: 'start_campaign', input: agreement };
  const offered = ({ tools }: { tools: readonly { name: string }[] }, name = 'start_campaign') => tools.some((tool) => tool.name === name);
  const store = () => gameStore(connection.db, GAME);
  const campaign = () => store().campaign();

  // A made-up plan. SECRET marks what only the planner wrote.
  const GOAL = { aim: 'SECRET aim', win: 'SECRET win', lose: 'SECRET lose', told: false, howToWorkItOut: 'SECRET way' };
  const OUTLINE = { truth: 'SECRET truth', opponent: 'SECRET opponent', opponentAim: 'SECRET aim', chapters: [{ title: 'SECRET title', purpose: 'SECRET p', place: 'SECRET place', leadsToGoal: 'SECRET l' }] };
  const CHAPTER = { places: [{ name: 'SECRET mill', description: 'SECRET old' }], ifNothing: 'SECRET rain', onward: 'SECRET north', rewards: 'SECRET bread' };
  const CLUES = { clues: ['Boot', 'Hat', 'Coat'].map((name) => ({ name: `SECRET ${name}`, chapter: 1, toGoal: true, conclusion: 'SECRET c', place: 'SECRET at', clue: 'SECRET found' })) };
  const PERSON = { name: 'SECRET Meg', notes: 'SECRET miller', agenda: 'SECRET flour' };
  const ENCOUNTER = { name: 'SECRET cellar', monsters: [{ entry: 'Compendium.x.monsters.Actor.rat', count: 3 }], ground: 'SECRET wet', want: 'SECRET grain', giveUp: 'SECRET half', map: 'SECRET map' };
  const saveStart = [{ tool: 'save_goal', input: GOAL }, { tool: 'save_outline', input: OUTLINE }, { tool: 'save_person', input: PERSON }];
  const saveRest = [{ tool: 'save_chapter', input: CHAPTER }, { tool: 'save_clues', input: CLUES }, { tool: 'save_encounter', input: ENCOUNTER }, { tool: 'finish_plan', input: {} }];
  const WHOLE = [...saveStart, ...saveRest, { text: 'SECRET done' }];
  const OPENING = [{ text: 'The marsh stinks.' }];
  const PLANNED_SYSTEM = `${SYSTEM_PROMPT}\n\n${FROM_PLAN}`;
  const PLAY_FROM_PLAN = ['read_encounter', 'find_clue', 'complete_chapter'];
  const agreed = [startIt, { text: 'Agreed.' }];
  const logged = () => log.mock.calls.flat().join('\n');

  async function begin(script: FakeStep[][], options: Parameters<typeof start>[1] = {}) {
    const started = start([agreed, ...script], options);
    await started.dm.receive(chat('Yes, that is it'), GAME);
    return started;
  }

  it('has session zero, also when it was played in, until a campaign is started', async () => {
    const { dm, requests } = start([[{ text: 'The door creaks.' }], agreed, WHOLE, OPENING, [{ text: 'On we go.' }]]);
    await dm.receive(chat('I open the door'), GAME);
    await posted(1);
    expect(await campaign()).toBeNull();
    await dm.receive(chat('Yes, that is it'), GAME);
    await posted(5);
    await dm.receive(chat('Onwards'), GAME);
    await posted(6);
    for (const request of requests.slice(0, 2)) {
      expect(request.system).toContain(SESSION_ZERO);
      expect(offered(request)).toBe(true);
      for (const name of ['plan_campaign', 'search_adventure', 'read_adventure', ...PLAY_FROM_PLAN]) expect(offered(request, name)).toBe(false);
    }
    expect(requests[4]?.system).toBe(PLANNED_SYSTEM);
    expect(requests[4] && offered(requests[4])).toBe(false);
    expect(requests[4] && offered(requests[4], 'plan_campaign')).toBe(false);
    for (const name of PLAY_FROM_PLAN) expect(requests[4] && offered(requests[4], name)).toBe(true);
    expect(requests[4]?.context).toContain('"leaveOut":"Spiders"');
  });

  it('keeps one campaign when the turn that starts it is tried again', async () => {
    // The second attempt is not offered start_campaign any more, so it only answers.
    const { dm, requests } = start([[startIt, { fail: 'overloaded' }], [{ text: 'Agreed.' }], WHOLE, OPENING]);
    await dm.receive(chat('Yes'), GAME);
    await posted(4);
    expect(table.said()).toEqual([['Agreed.'], [NOTICE], [PLANNED], ['The marsh stinks.']]);
    expect(requests[1]?.context).toMatch(/Already done in this turn[\s\S]*start_campaign/);
    expect(requests[1] && offered(requests[1])).toBe(false);
    expect(await campaign()).toEqual({ agreement, planRequested: false, planned: true, book: false });
  });

  it('chooses a map of the library while it plans, and puts it on the table in play', async () => {
    const maps = mapLibrary();
    const planning = [...saveStart, ...saveRest.slice(0, 2), { tool: 'search_maps', input: { query: 'cellar' } }, { tool: 'save_encounter', input: { ...ENCOUNTER, mapId: 'cellar.dd2vtt' } }, { tool: 'finish_plan', input: {} }];
    await begin([planning, [{ tool: 'activate_scene', input: { map: 'cellar.dd2vtt' } }, { text: 'Down you go.' }]], { maps });
    await posted(4);
    expect(maps.search).toHaveBeenCalledWith('cellar', 1);
    expect(await store().plan()).toMatchObject({ encounters: [{ mapId: 'cellar.dd2vtt' }] });
    expect(table.applied.find(({ name }) => name === 'activate_scene')?.args).toMatchObject({ map: { file: expect.stringMatching(/^[a-f0-9]{32}\.png$/) as string } });
  });

  it('draws a dungeon in play and puts it on the table, from the maps the game keeps', async () => {
    const dungeon = { rooms: [{ key: 'cellar', size: 'medium' }], links: [], entrance: 'cellar' };
    const show = { tool: 'activate_scene', input: { map: 'not drawn yet' } };
    const maps = createMaps({ folder: folder(), foundryData: folder({ 'Data/keep': '' }) });
    const { dm } = start([[{ tool: 'create_map', input: dungeon }, { text: 'Stairs lead down.' }], [show, { text: 'You go down.' }]], { maps });
    await dm.receive(chat('I look for a way down'), GAME);
    await posted(1);
    const [drawn] = await store().drawnMaps();
    if (!drawn) throw new Error('no map was drawn');
    show.input.map = `drawn:${drawn.name}`;
    await dm.receive(chat('Down we go'), GAME);
    await posted(2);
    expect(table.applied.find(({ name }) => name === 'activate_scene')?.args).toMatchObject({ map: { file: `${drawn.name}.webp`, start: drawn.layout.start } });
  });

  const PAINT = { picture: 'SECRET ford at dusk', shape: 'wide' };
  const WISHING = [...saveStart, ...saveRest.slice(0, 2), { tool: 'save_encounter', input: { ...ENCOUNTER, paint: PAINT } }, { tool: 'finish_plan', input: {} }];

  it('says that maps can be painted when the plan wishes for one, and nothing of it', async () => {
    await begin([WISHING, OPENING]);
    await posted(4);
    expect(table.said()[2]).toEqual([`${PLANNED}\n\n${MAPS_WANTED}`]);
    expect(MAPS_WANTED).toMatch(/\/prepare-session/);
    expect(await store().wishedMaps()).toBe(1);
    expect(JSON.stringify(table.execute.mock.calls)).not.toContain('SECRET');
    expect(logged()).not.toContain('SECRET');
  });

  it('puts a map on the table once it has been painted', async () => {
    const show = { tool: 'activate_scene', input: { map: 'not painted yet' } };
    const search = { tool: 'search_maps', input: { query: 'dusk' } };
    const painted = folder();
    const maps = createMaps({ folder: folder(), paintedFolder: painted, foundryData: folder({ 'Data/keep': '' }) });
    const { dm, requests } = await begin([WISHING, OPENING, [search, show, { text: 'The ford.' }]], { maps });
    await posted(4);
    const [wish] = await store().mapWishes();
    if (!wish) throw new Error('no wish');
    writeFileSync(join(painted, `${wish.name}.png`), png(1_536, 1_024));
    await store().finishPainting(wish.name, { file: `${wish.name}.png`, columns: 30, rows: 20 });
    show.input.map = `painted:${wish.name}`;
    await dm.receive(chat('On to the ford'), GAME);
    await posted(5);
    expect(table.applied.find(({ name }) => name === 'activate_scene')?.args).toMatchObject({ map: { width: 1_530, height: 1_020, walls: [] } });
    expect(requests.at(-1)?.context).toBeDefined();
    expect((await store().plan())?.encounters[0]?.mapId).toBe(`painted:${wish.name}`);
  });

  it('plans it right after the reply, with the planning model and tools of its own', async () => {
    const { requests } = await begin([WHOLE, OPENING]);
    await posted(4);
    expect(table.said()).toEqual([['Agreed.'], [NOTICE], [PLANNED], ['The marsh stinks.']]);
    expect(requests[1]).toMatchObject({ model: 'plan-model', system: PLAN_PROMPT, planning: true });
    expect(requests[1]?.tools.map(({ name }) => name)).toEqual(PLAN_TOOLS.map(({ name }) => name));
    expect(requests[1]?.context).toContain('"leaveOut":"Spiders"');
    expect(requests[1]?.context).toContain('"name":"Mira"');
    expect(await store().plan()).toMatchObject({ goal: GOAL, encounters: [{ rating: 'trivial', monsters: [{ name: 'Rat', xp: 10 }] }] });
    await quiet();
    expect(requests).toHaveLength(3);
  });

  it('plans and plays an installed adventure by instructions of its own', async () => {
    const adventure = 'Compendium.x.adventures.Adventure.a';
    const { dm, requests } = start([[{ tool: 'start_campaign', input: { ...agreement, adventure } }, { text: 'Agreed.' }], WHOLE, OPENING]);
    await dm.receive(chat('Yes, that one'), GAME);
    await posted(4);
    expect(requests[1]?.system).toBe(`${PLAN_PROMPT}\n\n${ADVENTURE_PLAN}\n${ADVENTURE_GOAL}`);
    expect(requests[1]?.context).toContain(adventure);
    expect(requests[2]?.system).toBe(`${PLANNED_SYSTEM}\n\n${FROM_ADVENTURE}`);
  });

  it('offers the imported adventures by name, and plans and plays the one chosen by instructions of its own', async () => {
    await adventureStore(connection.db).replace('Made Up', [{ path: 'book.pdf', hash: 'cd'.repeat(32), role: 'book', pages: 1, sections: [{ title: 'SECRET gate', above: [], also: [], page: 1, lastPage: 1, text: 'SECRET words' }] }]);
    const { dm, requests } = start([[{ tool: 'start_campaign', input: { ...agreement, book: 'Made Up' } }, { text: 'Agreed.' }], WHOLE, OPENING]);
    await dm.receive(chat('Yes, that one'), GAME);
    await posted(4);
    expect(requests[0]?.context).toContain('## Adventures imported from books, by name\n["Made Up"]');
    expect(requests[0]?.context).not.toContain('SECRET');
    expect(requests[1]?.system).toBe(`${PLAN_PROMPT}\n\n${BOOK_PLAN}\n${ADVENTURE_GOAL}`);
    expect(requests[1]?.tools.map(({ name }) => name)).toEqual([...PLAN_TOOLS, ...BOOK_PLAN_TOOLS].map(({ name }) => name));
    expect(requests[2]?.system).toBe(`${PLANNED_SYSTEM}\n\n${FROM_BOOK}`);
    for (const name of ['search_adventure', 'read_adventure']) expect(requests[2] && offered(requests[2], name)).toBe(true);
    expect(requests[2]?.context).not.toContain('## Adventures imported');
    expect(await campaign()).toMatchObject({ book: true, planned: true });
  });

  /** A fake model that keeps what its tools answered, with the name of each. */
  function listening(script: FakeStep[][]) {
    const fake = createFakeProvider(script);
    const answers: { name: string; isError: boolean; content: unknown }[] = [];
    const provider: DmProvider = {
      name: fake.name,
      run: (request) => fake.run({
        ...request,
        callTool: async (name, input) => {
          const answer = await request.callTool(name, input);
          answers.push({ name, isError: answer.isError, content: JSON.parse(answer.content) as unknown });
          return answer;
        },
      }),
    };
    return { fake, provider, answers };
  }

  describe('an imported adventure', () => {
    const file = 'ab'.repeat(32);
    const section = { title: 'SECRET gate', above: [], also: [], page: 1, lastPage: 1, text: 'SECRET words' };
    const BOOK_TOOLS = ['search_adventure', 'read_adventure'];
    const read = [{ tool: 'search_adventure', input: { query: 'gate' } }, { tool: 'read_adventure', input: { section: `${file.slice(0, 12)}:1` } }, { text: 'A gate stands there.' }];

    async function underWay(book: boolean) {
      await adventureStore(connection.db).replace('Tale', [{ path: 'book.pdf', hash: file, role: 'book', pages: 1, sections: [section] }]);
      await connection.db.insert(campaigns).values({ ...GAME, agreement, ...(book && { book: 'tale' }) });
      const { fake, provider, answers } = listening([read]);
      const { dm } = start(provider);
      await dm.receive(chat('What is ahead?'), GAME);
      await posted(1);
      return { request: fake.requests[0]!, answers: answers.map(({ isError, content }) => ({ isError, content })) };
    }

    it('is read in play by a campaign that runs it, with nothing of it in the chat or the log', async () => {
      const { request, answers } = await underWay(true);
      for (const name of BOOK_TOOLS) expect(offered(request, name)).toBe(true);
      expect(answers).toMatchObject([
        { isError: false, content: { total: 1, hits: [{ section: `${file.slice(0, 12)}:1`, title: 'SECRET gate' }] } },
        { isError: false, content: { title: 'SECRET gate', text: 'SECRET words' } },
      ]);
      expect(table.said()).toEqual([['A gate stands there.']]);
      expect(JSON.stringify(table.execute.mock.calls)).not.toContain('SECRET');
      expect(logged()).not.toContain('SECRET');
    });

    it('has the maps that players may see put on the table, and no other, by the campaign that runs it', async () => {
      const [open, secret] = ['1'.repeat(64), '2'.repeat(64)];
      const adventures = adventureStore(connection.db);
      await adventures.replace('Tale', [{ path: 'book.pdf', hash: file, role: 'book', pages: 1, sections: [section] }]);
      const picture = (hash: string, clean: boolean) => testRow(hash, { clean, place: 'SECRET mill', description: 'SECRET river', shown: { file: `${hash}.png`, columns: 20, rows: 10, feet: 10, crop: [0, 0], use: 'play' } });
      const adventure = (await adventures.find('Tale')) ?? 0;
      await adventures.saveMap(adventure, picture(open, true));
      await adventures.saveMap(adventure, picture(secret, false));
      await connection.db.insert(campaigns).values({ ...GAME, agreement, book: 'tale' });
      const maps = createMaps({
        folder: folder(),
        bookFolder: folder({ [`${open}.png`]: png(1_440, 720), [`${secret}.png`]: png(1_440, 720) }),
        foundryData: folder({ 'Data/keep': '' }),
      });
      const show = (hash: string) => ({ tool: 'activate_scene', input: { map: `book:${hash.slice(0, 16)}` } });
      const { provider, answers } = listening([[{ tool: 'search_maps', input: { query: 'mill' } }, show(secret), show(open), { text: 'The mill.' }]]);
      const { dm } = start(provider, { maps });
      await dm.receive(chat('On to the mill'), GAME);
      await posted(1);
      expect(answers).toMatchObject([
        { isError: false, content: { total: 1, maps: [{ map: `book:${'1'.repeat(16)}`, tags: ['book'], walls: false, lookOnly: expect.any(String) as string }] } },
        { isError: true },
        { isError: false, content: { map: `book:${'1'.repeat(16)}`, lookOnly: expect.any(String) as string } },
      ]);
      expect(table.applied.filter(({ name }) => name === 'activate_scene').map(({ args }) => args)).toMatchObject([{ map: { width: 1_440, height: 720, picture: true } }]);
      expect(JSON.stringify(table.execute.mock.calls)).not.toMatch(/SECRET|1{16}/);
      expect(logged()).not.toContain('SECRET');
    });

    it('has the rooms, pages and secret doors of a map that the user prepared kept from Foundry, until a door is found', async () => {
      const hash = '1'.repeat(64);
      const adventures = adventureStore(connection.db);
      await adventures.replace('Tale', [{ path: 'book.pdf', hash: file, role: 'book', pages: 1, sections: [{ ...section, text: '7. SECRET Hall\nBare.' }] }]);
      const adventure = (await adventures.find('Tale')) ?? 0;
      await adventures.saveMap(adventure, testRow(hash, { clean: true, shown: { file: `${hash}.png`, columns: 20, rows: 10, feet: 5, crop: [0, 0], use: 'play' } }));
      const [door, normal]: [[number, number, number, number], object] = [[684, 72, 684, 144], { move: 20, sight: 20, light: 20, sound: 20 }];
      await adventures.savePrepared(adventure, hash, {
        file: `${hash}.png`, also: [],
        scene: { width: 1_440, height: 720, gridSize: 72, feet: 5, walls: [{ c: [684, 0, 684, 720], ...normal }] as Prepared['scene']['walls'], lights: [], lit: true },
        known: {
          secretDoors: [{ open: [door], add: [], door, at: { col: 9, row: 1 }, locked: true }],
          map: { columns: 20, rows: 10, start: { col: 2, row: 2 }, rooms: [{ label: '7', middle: { col: 3, row: 2 }, squares: [0, 9, 20, 9] }, { label: 'SECRET den', middle: { col: 12, row: 2 }, squares: [10, 10, 30, 10] }], ways: [{ between: ['7', 'SECRET den'], by: 'secret', at: { col: 8, row: 1 } }] },
          book: { file, from: section.page, to: section.lastPage },
        },
      });
      await connection.db.insert(campaigns).values({ ...GAME, agreement, book: 'tale' });
      const maps = createMaps({ folder: folder(), bookFolder: folder({ [`${hash}.png`]: png(1_440, 720) }), foundryData: folder({ 'Data/keep': '' }) });
      const find = { tool: 'reveal_secret_door', input: { door: '' } };
      const read = { tool: 'read_scene', input: {} };
      const { provider, answers } = listening([[{ tool: 'activate_scene', input: { map: `book:${'1'.repeat(16)}` } }, read, { text: 'A hall.' }], [find, read, { text: 'A door!' }]]);
      const { dm } = start(provider, { maps });
      await dm.receive(chat('In we go'), GAME);
      await posted(1);
      type Seen = { content: { scene: { secretDoors: { id: string; at: object }[] } } };
      const [shown, seen] = answers as unknown as [Seen, Seen];
      const rooms = (by: string) => [{ label: '7', middle: { col: 3, row: 2 }, read: { section: `${file.slice(0, 12)}:1` }, leadsTo: [{ room: 'SECRET den', by }] }, { label: 'SECRET den' }];
      expect(shown.content).toMatchObject({ rooms: rooms('secret') });
      expect(seen.content.scene).toMatchObject({ secretDoors: [{ at: { col: 9, row: 1 } }], rooms: rooms('secret') });
      expect(table.applied.find(({ name }) => name === 'activate_scene')?.args).toMatchObject({ map: { start: { col: 2, row: 2 }, walls: [{ c: [684, 0, 684, 720] }] } });
      expect(JSON.stringify(table.execute.mock.calls)).not.toMatch(new RegExp(`secret|"7"|684,144|${file.slice(0, 12)}|book`, 'i'));

      find.input.door = seen.content.scene.secretDoors[0]?.id ?? '';
      await dm.receive(chat('I search the wall'), GAME);
      await posted(2);
      expect(answers.slice(2)).toMatchObject([{ isError: false }, { isError: false, content: { scene: { secretDoors: [], rooms: rooms('door') } } }]);
      expect(table.applied.filter(({ name }) => name === 'reveal_door').map(({ args }) => args)).toEqual([{ sceneId: 'scene00000000001', open: [door], add: [], door, locked: true }]);
      expect(logged()).not.toMatch(/secret/i);
    });

    it('is not offered to a campaign that runs none', async () => {
      const { request, answers } = await underWay(false);
      for (const name of BOOK_TOOLS) expect(offered(request, name)).toBe(false);
      // Called all the same, they give nothing of it.
      expect(answers.map(({ isError }) => isError)).toEqual([true, true]);
      expect(JSON.stringify(answers)).not.toContain('SECRET');
    });
  });

  it('then opens the first scene from the plan, without being asked', async () => {
    const { requests } = await begin([WHOLE, OPENING]);
    await posted(4);
    expect(requests[2]).toMatchObject({ model: 'some-model', system: PLANNED_SYSTEM });
    expect(requests[2]?.context).toMatch(/SECRET truth[\s\S]*open the first scene/i);
    for (const name of PLAY_FROM_PLAN) expect(requests[2] && offered(requests[2], name)).toBe(true);
  });

  it('asks for the first scene again, with the next message, when the turn that opens it gives up', async () => {
    const fail = [{ fail: 'x' }];
    const { dm, requests } = await begin([WHOLE, fail, fail, fail, OPENING, [{ text: 'On.' }]]);
    await posted(4);
    expect(table.said()[3]).toEqual([GAVE_UP]);
    await quiet();
    expect(requests).toHaveLength(5);
    await dm.receive(chat('Hello?'), GAME);
    await posted(5);
    expect(requests[5]?.context).toMatch(/open the first scene/i);
    await dm.receive(chat('I look around'), GAME);
    await posted(6);
    expect(requests[6]?.context).not.toMatch(/open the first scene/i);
  });

  it('opens the first scene after a restart in the middle of it', async () => {
    const first = await begin([WHOLE, [{ stall: true }]]);
    await vi.waitFor(() => expect(first.requests).toHaveLength(3), WAIT);
    await first.dm.stop();
    const { dm, requests } = start([OPENING]);
    dm.wake(GAME);
    await posted(4);
    expect(table.said()[3]).toEqual(['The marsh stinks.']);
    expect(requests[0]?.context).toMatch(/open the first scene/i);
  });

  it('posts, logs and sends to Foundry nothing of what the planner writes', async () => {
    await begin([[{ text: 'SECRET thoughts' }, ...WHOLE]]);
    await posted(4);
    await quiet();
    expect(JSON.stringify(table.posts)).not.toContain('SECRET');
    expect(logged()).not.toContain('SECRET');
    expect(JSON.stringify(table.execute.mock.calls)).not.toContain('SECRET');
    expect(logged()).toMatch(/planning the campaign/i);
  });

  it('records and shows the tokens it takes', async () => {
    await begin([WHOLE]);
    await posted(4);
    await vi.waitFor(() => expect(logged()).toMatch(/Tokens for plan \(plan-model, 7 tool calls\)/), WAIT);
    await vi.waitFor(async () => expect([...(await connection.db.execute(sql`select purpose from token_usage order by seq`))].map(({ purpose }) => purpose)).toEqual(['play', 'plan', 'play']), WAIT);
  });

  it('answers what was written meanwhile afterwards', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fake = createFakeProvider([agreed, WHOLE, [{ text: 'Now.' }]]);
    const { dm } = start({ name: 'fake', run: async (request) => (request.planning && (await gate), fake.run(request)) });
    await dm.receive(chat('Yes'), GAME);
    await posted(2);
    await dm.receive(chat('Are you there?'), GAME);
    await quiet();
    expect(table.posts).toHaveLength(2);
    release();
    await posted(4);
    await quiet();
    // The turn that answers it is the one that opens the campaign.
    expect(table.said().slice(2)).toEqual([[PLANNED], ['Now.']]);
    expect(fake.requests[2]?.context).toMatch(/Are you there\?[\s\S]*open the first scene/i);
  });

  it('starts an interrupted planning again, which finds what it had saved', async () => {
    const { requests } = await begin([[...saveStart, { fail: 'SECRET overloaded' }], [...saveStart, ...saveRest]]);
    await posted(4);
    expect(table.said().slice(0, 3)).toEqual([['Agreed.'], [NOTICE], [PLANNED]]);
    expect(requests[2]?.context).toMatch(/Already saved[\s\S]*SECRET truth/);
    expect(await store().npcs(10)).toHaveLength(1);
    expect(logged()).toMatch(/attempt 1 of 3/);
    expect(logged()).not.toContain('SECRET');
  });

  it('goes on with the planning after a restart, without saying again that it is planning', async () => {
    const first = await begin([[...saveStart, { stall: true }]]);
    await vi.waitFor(async () => expect((await store().planDraft()).people).toHaveLength(1), WAIT);
    await first.dm.stop();
    const { dm, requests } = start([[...saveRest]]);
    dm.wake(GAME);
    await posted(4);
    expect(table.said().slice(0, 3)).toEqual([['Agreed.'], [NOTICE], [PLANNED]]);
    expect(requests[0]?.context).toMatch(/Already saved[\s\S]*SECRET truth/);
    expect(await store().plan()).toMatchObject({ goal: GOAL });
  });

  it('does not plan again what was finished just before the model failed', async () => {
    const { requests } = await begin([[...saveStart, ...saveRest, { fail: 'overloaded' }]]);
    await posted(4);
    expect(table.said()[2]).toEqual([PLANNED]);
    await quiet();
    expect(requests).toHaveLength(3);
  });

  it('gives a failing planning up after three attempts, and goes on playing', async () => {
    const unfinished = [...saveStart, { text: 'SECRET I am done' }];
    const { dm, requests } = await begin([unfinished, [{ fail: 'SECRET x' }], unfinished, [{ text: 'We play.' }]]);
    await posted(3);
    expect(table.said()).toEqual([['Agreed.'], [NOTICE], [PLAN_FAILED]]);
    expect(await campaign()).toMatchObject({ planRequested: false, planned: false });
    dm.wake(GAME);
    await quiet();
    expect(requests).toHaveLength(4);
    await dm.receive(chat('Let us play'), GAME);
    await posted(4);
    expect(requests[4]?.system).toBe(`${SYSTEM_PROMPT}\n\n${NO_PLAN}`);
    expect(requests[4] && offered(requests[4], 'plan_campaign')).toBe(true);
    expect(requests[4]?.context).not.toContain('SECRET truth');
    expect(logged()).not.toContain('SECRET');
  });

  it('plans again when a player asks after it was given up, with what was saved', async () => {
    const { dm, requests } = await begin([[...saveStart, { fail: 'x' }], [{ fail: 'x' }], [{ fail: 'x' }], [{ tool: 'plan_campaign', input: {} }, { text: 'Trying.' }], saveRest]);
    await posted(3);
    await dm.receive(chat('Try planning again'), GAME);
    await posted(7);
    expect(table.said().slice(3, 6)).toEqual([['Trying.'], [NOTICE], [PLANNED]]);
    expect(requests[5]?.context).toMatch(/Already saved[\s\S]*SECRET truth/);
    expect(await campaign()).toMatchObject({ planned: true });
  });

  it('gives the planner longer than a turn of play', async () => {
    const fake = createFakeProvider([agreed, WHOLE]);
    const slow: DmProvider = { name: 'fake', run: async (request) => (request.planning && (await new Promise((resolve) => setTimeout(resolve, 600))), fake.run(request)) };
    const { dm } = start(slow, { timing: { turnMs: 300 } });
    await dm.receive(chat('Yes'), GAME);
    await posted(3);
    expect(table.said()[2]).toEqual([PLANNED]);
  });

  it('plans a campaign that was started before planning existed, on the story so far', async () => {
    // As the service before planning left it: the story told, and the plan still asked for.
    const before = store();
    await before.addMessage({ messageId: 'old0000000000001', authorId: ANN, authorName: 'Ann', character: 'Tordek', fromGm: false, private: false, recap: false, text: 'Yes' });
    const turn = await before.openTurn();
    const id = turn?.id ?? '';
    await before.runStep(id, { key: 'a', name: 'start_campaign', input: agreement }, ({ startCampaign }) => startCampaign(agreement));
    await before.saveNarration(id, 'The marsh awaits.');
    await before.finishTurn(id);
    const { dm, requests } = start([WHOLE, OPENING]);
    dm.wake(GAME);
    await posted(3);
    expect(table.said()).toEqual([[NOTICE], [PLANNED], ['The marsh stinks.']]);
    expect(requests[0]?.context).toContain('The marsh awaits.');
  });

  describe('once it is being played', () => {
    const chapter = (n: number) => ({ title: `SECRET title ${n}`, purpose: 'SECRET p', place: `SECRET place ${n}`, leadsToGoal: 'SECRET l' });
    const TWO = [...saveStart, { tool: 'save_outline', input: { ...OUTLINE, chapters: [chapter(1), chapter(2)] } }, ...saveRest];
    const complete = (number: number, happened = 'SECRET they left') => ({ tool: 'complete_chapter', input: { chapter: number, happened } });
    const ENDS = [complete(1), { text: 'The mill is behind you.' }];
    // The clues of the first chapter were all missed, so new ones must lead to the goal.
    const MOVED = { tool: 'save_clues', input: { clues: CLUES.clues.map((clue) => ({ ...clue, chapter: 2 })) } };
    const NEXT = [MOVED, { tool: 'save_chapter', input: { ...CHAPTER, places: [{ name: 'SECRET weir', description: 'SECRET loud' }] } }, { tool: 'finish_plan', input: {} }, { text: 'SECRET done' }];
    const chapters = async () => (await store().plan())?.chapters.map(({ ending, detail }) => [ending !== null, detail !== null]);

    async function opened(script: FakeStep[][], plan: FakeStep[] = TWO) {
      const started = await begin([plan, OPENING, ...script]);
      await posted(4);
      await started.dm.receive(chat('We go north'), GAME);
      return started;
    }

    it('says that maps can be painted when the next chapter wishes for one', async () => {
      const wishing = [MOVED, ...NEXT.slice(1, 2), { tool: 'save_encounter', input: { ...ENCOUNTER, paint: { picture: 'SECRET weir', shape: 'tall' } } }, ...NEXT.slice(2)];
      await opened([ENDS, wishing]);
      await posted(7);
      expect(table.said()[6]).toEqual([`${NEXT_PLANNED}\n\n${MAPS_WANTED}`]);
    });

    it('has its book read by the planner, for the first chapter and for a later one', async () => {
      const file = 'ef'.repeat(32);
      const section = { title: 'Made-up gate', above: [], also: [], page: 1, lastPage: 1, text: 'Made-up words' };
      await adventureStore(connection.db).replace('Made Up', [{ path: 'book.pdf', hash: file, role: 'book', pages: 1, sections: [section] }]);
      const reading = [{ tool: 'search_adventure', input: { query: 'gate' } }, { tool: 'read_adventure', input: { section: `${file.slice(0, 12)}:1` } }];
      const { provider, answers } = listening([
        [{ tool: 'start_campaign', input: { ...agreement, book: 'Made Up' } }, { text: 'Agreed.' }], [...reading, ...TWO], OPENING, ENDS, [...reading, ...NEXT],
      ]);
      const { dm } = start(provider);
      await dm.receive(chat('Yes, that one'), GAME);
      await posted(4);
      await dm.receive(chat('We go north'), GAME);
      await posted(7);
      const found = [
        { name: 'search_adventure', isError: false, content: { total: 1, hits: [{ title: 'Made-up gate' }] } },
        { name: 'read_adventure', isError: false, content: { text: 'Made-up words' } },
      ];
      expect(answers.filter(({ name }) => name.endsWith('_adventure'))).toMatchObject([...found, ...found]);
      expect(await chapters()).toEqual([[true, true], [false, true]]);
    });

    it('plans the next chapter when one ends, saying nothing of it', async () => {
      const { requests } = await opened([ENDS, NEXT]);
      await posted(7);
      expect(table.said().slice(4)).toEqual([['The mill is behind you.'], [NEXT_PLANNING], [NEXT_PLANNED]]);
      expect(requests[4]).toMatchObject({ model: 'plan-model', system: NEXT_PLAN_PROMPT, planning: true });
      expect(requests[4]?.tools.map(({ name }) => name)).toEqual(NEXT_PLAN_TOOLS.map(({ name }) => name));
      expect(requests[4]?.context).toMatch(/SECRET they left[\s\S]*Plan chapter 2/);
      expect(await chapters()).toEqual([[true, true], [false, true]]);
      expect(await store().plan()).toMatchObject({ goal: GOAL });
      await quiet();
      expect(requests).toHaveLength(5);
      expect(JSON.stringify(table.execute.mock.calls)).not.toContain('SECRET');
      expect(logged()).not.toContain('SECRET');
    });

    it('does not skip a chapter when the turn that ends one is tried again', async () => {
      const { requests } = await opened([[complete(1), { fail: 'overloaded' }], [complete(1, 'SECRET gone'), complete(2), { text: 'Onwards.' }], NEXT]);
      await posted(7);
      expect(requests[4]?.context).toMatch(/being planned[\s\S]*Already done in this turn/);
      expect(await chapters()).toEqual([[true, true], [false, true]]);
      expect((await store().plan())?.chapters[0]?.ending).toBe('SECRET they left');
    });

    it('goes on from the outline when the next chapter cannot be planned, and plans it when asked', async () => {
      const fail = [{ fail: 'SECRET x' }];
      const { dm, requests } = await opened([ENDS, fail, fail, fail, [{ text: 'We play.' }], [{ tool: 'plan_campaign', input: {} }, { text: 'Trying.' }], NEXT]);
      await posted(7);
      expect(table.said().slice(4)).toEqual([['The mill is behind you.'], [NEXT_PLANNING], [NEXT_PLAN_FAILED]]);
      await dm.receive(chat('Onwards'), GAME);
      await posted(8);
      const play = requests[7];
      expect(play?.system).toBe(PLANNED_SYSTEM);
      expect(play?.context).toMatch(/planning it failed[\s\S]*/);
      expect(play?.context).toContain('SECRET place 2');
      for (const name of ['plan_campaign', ...PLAY_FROM_PLAN]) expect(play && offered(play, name)).toBe(true);
      await dm.receive(chat('Try planning again'), GAME);
      await posted(11);
      expect(table.said().slice(8)).toEqual([['Trying.'], [NEXT_PLANNING], [NEXT_PLANNED]]);
      expect(await chapters()).toEqual([[true, true], [false, true]]);
      expect(logged()).not.toContain('SECRET');
    });

    it('plans the next chapter after a restart in the middle of it', async () => {
      const first = await opened([ENDS, [...NEXT.slice(0, 2), { stall: true }]]);
      await vi.waitFor(async () => expect((await store().planDraft()).chapter).toBeDefined(), WAIT);
      await first.dm.stop();
      const { dm, requests } = start([NEXT]);
      dm.wake(GAME);
      await posted(7);
      expect(table.said().slice(4)).toEqual([['The mill is behind you.'], [NEXT_PLANNING], [NEXT_PLANNED]]);
      expect(requests[0]?.system).toBe(NEXT_PLAN_PROMPT);
      expect(requests[0]?.context).toMatch(/Already saved[\s\S]*SECRET weir/);
      expect(await chapters()).toEqual([[true, true], [false, true]]);
    });

    it('says that a part of the story has ended when the turn that ended it gives up', async () => {
      const fail = [{ fail: 'x' }];
      await opened([[complete(1), { fail: 'x' }], fail, fail, NEXT]);
      await posted(7);
      expect(table.said().slice(4)).toEqual([[ENDED_UNTOLD], [NEXT_PLANNING], [NEXT_PLANNED]]);
    });

    it('gives up in the usual words when the chapter had ended before that turn', async () => {
      const again = [complete(1), { fail: 'x' }];
      const { dm } = await opened([ENDS, NEXT, again, [{ fail: 'x' }], [{ fail: 'x' }]]);
      await posted(7);
      await dm.receive(chat('Well?'), GAME);
      await posted(8);
      expect(table.said()[7]).toEqual([GAVE_UP]);
    });

    it('is over after the last chapter, with nothing more to plan', async () => {
      const { dm, requests } = await opened([ENDS, [{ text: 'Farewell.' }]], WHOLE);
      await posted(5);
      await quiet();
      expect(requests).toHaveLength(4);
      await dm.receive(chat('And then?'), GAME);
      await posted(6);
      expect(requests[4]?.context).toMatch(/campaign is over/i);
      expect(requests[4] && offered(requests[4], 'plan_campaign')).toBe(false);
    });

    it('tells a recap nothing of the plan', async () => {
      const { dm, requests } = await opened([ENDS, NEXT, [{ text: 'So far.' }]]);
      await posted(7);
      await dm.receive(chat('recap'), GAME);
      await posted(8);
      expect(requests[5]?.context).toMatch(/marsh stinks[\s\S]*mill is behind/);
      expect(`${requests[5]?.system}${requests[5]?.context}`).not.toContain('SECRET');
    });
  });
});

describe('a turn that fails', () => {
  it('is tried again, and what it had done is not done twice', async () => {
    const note = { tool: 'add_gm_note', input: { text: 'The butler did it' } };
    const { dm, requests } = start([[note, { fail: 'overloaded' }], [note, { text: 'A scream.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['A scream.']]);
    expect(await gameStore(connection.db, GAME).notes(10)).toMatchObject([{ text: 'The butler did it' }]);
    expect(requests[1]?.context).toMatch(/Already done in this turn/);
  });

  it('three times is given up with a short message, and the next one is answered', async () => {
    const { dm, requests } = start([[{ fail: 'x' }], [{ fail: 'x' }], [{ fail: 'x' }], [{ text: 'Here.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([[GAVE_UP]]);
    expect(requests).toHaveLength(3);
    await dm.receive(chat('Hello?'), GAME);
    await posted(2);
    expect(table.posts[1]?.text).toBe('Here.');
    expect(requests[3]?.context).toContain('{"dm":null}');
    expect(requests[3]?.context).not.toContain(GAVE_UP);
  });

  it('includes one that says nothing', async () => {
    const { dm } = start([[{ text: '  ' }], [{ text: 'Yes.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
  });

  it('includes one that takes too long, even when the model does not listen', async () => {
    let runs = 0;
    const deaf: DmProvider = { name: 'fake', run: () => (++runs === 1 ? new Promise(() => {}) : Promise.resolve('Yes.')) };
    const { dm } = start(deaf, { timing: { turnMs: 50 } });
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
    expect(log.mock.calls.join()).toMatch(/took longer/);
  });

  it('has its tokens counted too', async () => {
    const { dm } = start([[{ fail: 'x' }], [{ stall: true }], [{ text: 'Yes.' }]], { timing: { turnMs: 200 } });
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    const rows = await connection.db.execute(sql`select provider, model from token_usage`);
    expect([...rows]).toEqual(Array(3).fill({ provider: 'fake', model: 'some-model' }));
  });
});

describe('posting', () => {
  it('cuts a reply to what a command may hold, and stores the same', async () => {
    const { dm } = start([[{ text: '🐉'.repeat(LIMITS.content) }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    const text = table.posts[0]?.text ?? '';
    expect(text.length).toBeLessThanOrEqual(LIMITS.content);
    expect(text.isWellFormed()).toBe(true);
  });

  it('is tried again with the same id and text until Foundry answers, without asking the model again', async () => {
    table.execute.mockRejectedValueOnce(new Error('No answer in time')).mockImplementationOnce(table.refuse('unavailable'));
    const { dm, requests } = start([[{ text: 'Once.' }], [{ text: 'Twice.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['Once.']]);
    expect(new Set(table.execute.mock.calls.map(([{ id }]) => id)).size).toBe(1);
    expect(table.execute).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(1);
  });

  it('that broke half way is not repeated, but the player is told', async () => {
    table.execute.mockImplementationOnce(table.refuse('failed'));
    const { dm } = start([[{ text: 'Perhaps.' }]]);
    await dm.receive(whisper('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([[LOST, [ANN]]]);
    await vi.waitFor(async () => expect(await finished()).toBe(1), WAIT);
  });

  it('that Foundry refuses for good does not hold up the game', async () => {
    table.execute.mockImplementationOnce(table.refuse('rejected'));
    const { dm } = start([[{ text: 'Lost.' }], [{ text: 'Here.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await vi.waitFor(async () => expect(await finished()).toBe(1), WAIT);
    await dm.receive(chat('Hello?'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['Here.']]);
    expect(log.mock.calls.join()).toMatch(/refuse/);
  });
});

const HIT: FakeStep = { tool: 'apply_damage', input: { character: 'Tordek', damage: [{ amount: 5, type: 'fire' }] } };
const ASK: FakeStep = { tool: 'request_roll', input: { character: 'Tordek', roll: { kind: 'skill', skill: 'prc' }, dc: 15 } };

describe('what a turn does in Foundry', () => {
  it('is done once when the turn is tried again, and the model is told', async () => {
    const { dm, requests } = start([[HIT, { fail: 'overloaded' }], [HIT, { text: 'It burns.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.hp()).toBe(7);
    expect(requests[1]?.context).toMatch(/Already done in this turn[\s\S]*apply_damage/);
  });

  it('is done once when the service stops before it hears of it, and is settled before the next try', async () => {
    const usual = table.execute.getMockImplementation();
    table.execute.mockImplementation(async (command, game) => {
      const answer = await usual?.(command, game);
      return command.name === 'apply_damage' ? new Promise(() => {}) : (answer as CommandResult);
    });
    const first = start([[HIT, { text: 'never' }]]);
    await first.dm.receive(chat('Hello'), GAME);
    await vi.waitFor(() => expect(table.hp()).toBe(7), WAIT);
    await first.dm.stop();
    if (usual) table.execute.mockImplementation(usual);

    const second = start([[HIT, { text: 'It burns.' }]]);
    second.dm.wake(GAME);
    await posted(1);
    expect(table.hp()).toBe(7);
    expect(table.names()).toEqual(['apply_damage', 'post_chat']);
    expect(second.requests[0]?.context).toMatch(/Already done in this turn[\s\S]*"value":7/);
  });

  it('is done once when the database fails between the change and its record', async () => {
    let failures = 1;
    const storeFor = (game: ModuleClient) => {
      const store = gameStore(connection.db, game);
      return { ...store, closeStep: (...args: Parameters<typeof store.closeStep>) => (failures-- > 0 ? Promise.reject(new Error('database down')) : store.closeStep(...args)) };
    };
    const { dm } = start([[HIT, { text: 'x' }], [{ text: 'It burns.' }]], { storeFor });
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.hp()).toBe(7);
    // The reply is posted before the turn is recorded as finished, and only then is it history.
    await vi.waitFor(async () => expect((await gameStore(connection.db, GAME).history(5))[0]?.events).toHaveLength(1), WAIT);
  });

  it('is in the record even if the turn is given up', async () => {
    const { dm, requests } = start([[HIT, { fail: 'x' }], [{ fail: 'x' }], [{ fail: 'x' }], [{ text: 'Here.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    await dm.receive(chat('Hello?'), GAME);
    await posted(2);
    expect(requests[3]?.context).toMatch(/{"event":"damage",.*"who":"Tordek","amount":5}/);
  });
});

const hitFor = (amount: number, type = 'fire', more: object = {}): FakeStep => ({
  tool: 'apply_damage', input: { character: 'Tordek', damage: [{ amount, type }], ...more },
});

it('hits once when the turn is tried again with other or split damage, and says so to the model', async () => {
  const { dm, requests } = start([
    [{ tool: 'apply_damage', input: { character: 'Tordek', damage: [{ amount: 3, type: 'slashing' }, { amount: 2, type: 'fire' }] } }, { fail: 'x' }],
    [hitFor(3, 'slashing'), hitFor(2), hitFor(1, 'cold', { further_to: 1 }), { fail: 'x' }],
    [hitFor(3, 'slashing'), hitFor(1, 'cold', { further_to: 1 }), { text: 'It burns.' }],
  ]);
  await dm.receive(chat('Hello'), GAME);
  await posted(1);
  // The fake takes the first part of a hit off. The cold comes on top, once.
  expect(table.hp()).toBe(12 - 3 - 1);
  expect(requests[1]?.context).toMatch(/Already done in this turn[^\n]*further_to/);
});

describe('a roll that a player is asked for', () => {
  const rolled = (result: number, changes: Partial<RollResultEvent> = {}): RollResultEvent => {
    const card = table.applied.findLast((command) => command.name === 'post_roll_request');
    return {
      type: 'roll-result', messageId: `r${String(++count).padStart(15, '0')}`, requestId: card?.args.requestId ?? 'none',
      author: { userId: ANN, name: 'Ann', isGm: false }, actor: { id: ACTOR, ownedByAuthor: true }, rolls: [D20(result)], ...changes,
    };
  };
  const cards = () => table.names().filter((name) => name === 'post_roll_request').length;
  const carded = () => vi.waitFor(() => expect(cards()).toBe(1), WAIT);

  it('is waited for longer than the model may take, and comes back to the turn', async () => {
    const { dm, requests } = start([[ASK, { text: 'You hear steps.' }]], { timing: { turnMs: 300 } });
    await dm.receive(chat('I listen'), GAME);
    await carded();
    await new Promise((resolve) => setTimeout(resolve, 500));
    await dm.receiveRoll(rolled(12), GAME);
    await posted(1);
    expect(requests).toHaveLength(1);
    expect((await gameStore(connection.db, GAME).history(5))[0]?.events).toMatchObject([{ kind: 'roll', data: { total: 15, natural: 12 }, secret: { dc: 15, success: true } }]);
    expect(JSON.stringify(table.execute.mock.calls)).not.toMatch(/"dc"|success/);
  });

  it('is not taken from a forger, and only once from the player', async () => {
    const { dm } = start([[ASK, { text: 'You hear steps.' }]]);
    await dm.receive(chat('I listen'), GAME);
    await carded();
    await dm.receiveRoll(rolled(20, { author: { userId: BOB, name: 'Bob', isGm: false } }), GAME);
    await dm.receiveRoll(rolled(20, { requestId: 'made-up' }), GAME);
    await quiet();
    expect(table.posts).toEqual([]);
    await vi.waitFor(() => dm.receiveRoll(rolled(3), GAME), WAIT);
    await dm.receiveRoll(rolled(20), GAME);
    await posted(1);
    expect((await gameStore(connection.db, GAME).history(5))[0]?.events).toMatchObject([{ data: { total: 6 } }]);
    expect(log.mock.calls.join()).toMatch(/Ignored a roll/);
  });

  it('survives a restart: the same card, and a roll made meanwhile', async () => {
    const first = start([[ASK, { text: 'never' }]]);
    await first.dm.receive(chat('I listen'), GAME);
    await carded();
    await quiet();
    await first.dm.stop();

    const second = start([[ASK, { text: 'You hear steps.' }]]);
    second.dm.wake(GAME);
    await second.dm.receiveRoll(rolled(12), GAME);
    await posted(1);
    expect(cards()).toBe(1);
    expect(second.requests).toHaveLength(1);
    expect(second.requests[0]?.context).toMatch(/Already done in this turn[\s\S]*"total":15/);
  });

  it('stays open when the player writes instead: they are reminded once, and answered in the next turn', async () => {
    const reminders = () => table.names().filter((name) => name === 'remind_roll').length;
    const first = start([[ASK, { text: 'never' }]], { timing: { remindMs: 100 } });
    await first.dm.receive(chat('I listen'), GAME);
    await carded();
    await quiet();
    expect(reminders()).toBe(0);
    await first.dm.receive(chat('Which button?'), GAME);
    await vi.waitFor(() => expect(reminders()).toBe(1), WAIT);
    await first.dm.receive(chat('Hello?'), GAME);
    await quiet();
    await first.dm.stop();

    const second = start([[{ text: 'You hear steps.' }], [{ text: 'The round one.' }]], { timing: { remindMs: 100 } });
    second.dm.wake(GAME);
    await quiet();
    expect(reminders()).toBe(1);
    expect(table.posts).toEqual([]);
    await second.dm.receiveRoll(rolled(12), GAME);
    await posted(2);
    expect(table.said()).toEqual([['You hear steps.'], ['The round one.']]);
    expect(second.requests[1]?.context.split('## To answer now')[1]).toMatch(/Which button\?[\s\S]*Hello\?/);
  });

  describe('and rolls with the sheet instead', () => {
    const PERCEPTION = { skill: 'prc', ability: 'wis' };
    const onSheet = (changes: Partial<Extract<ActionEvent['action'], { kind: 'roll' }>> = {}): ActionEvent => ({
      type: 'action', messageId: `s${String(++count).padStart(15, '0')}`, author: { userId: ANN, name: 'Ann', isGm: false }, creature: { id: ACTOR, name: 'Tordek' }, private: false,
      action: { kind: 'roll', roll: 'skill', item: null, rolls: [D20(12)], targets: [], sheet: PERCEPTION, cards: [table.applied.findLast((command) => command.name === 'post_roll_request')?.args.requestId ?? 'none'], ...changes },
    });
    const actions = () => connection.db.execute(sql`select action from player_actions`);

    it('is answered by it, once, and the card is closed', async () => {
      const { dm, requests } = start([[ASK, { text: 'You hear steps.' }]], { timing: { settleMs: 50 } });
      await dm.receive(chat('I listen'), GAME);
      await carded();
      const event = onSheet();
      await vi.waitFor(() => dm.receiveAction(event, GAME), WAIT);
      await posted(1);
      // Its receipt was lost, and the card is closed by now.
      await dm.receiveAction({ ...event, action: { ...event.action, cards: [] } as ActionEvent['action'] }, GAME);
      await quiet();
      expect(requests).toHaveLength(1);
      expect(await actions()).toHaveLength(0);
      expect((await gameStore(connection.db, GAME).history(5))[0]?.events).toMatchObject([{ kind: 'roll', data: { total: 15, natural: 12 }, secret: { dc: 15, success: true } }]);
      expect(table.applied.find((command) => command.name === 'close_roll_request')?.args).toMatchObject({ outcome: 'rolled' });
    });

    it('is not answered without the advantage it asks for, and the player is told why', async () => {
      const { dm } = start([[{ ...ASK, input: { ...ASK.input as object, advantage: 'advantage' } }, { text: 'You hear steps.' }]], { timing: { remindMs: 100 } });
      await dm.receive(chat('I listen'), GAME);
      await carded();
      await vi.waitFor(() => dm.receiveAction(onSheet(), GAME), WAIT);
      await vi.waitFor(() => expect(table.applied.filter((command) => command.name === 'remind_roll').map(({ args }) => args)).toEqual([expect.objectContaining({ because: 'advantage' })]), WAIT);
      expect(table.posts).toEqual([]);
      expect(Object.keys((await actions())[0]?.action as object).sort()).toEqual(['cards', 'item', 'kind', 'roll', 'rolls', 'targets']);
      await dm.receiveRoll(rolled(12), GAME);
      await posted(1);
    });

    it.each([
      ['a forged one', { rolls: [{ ...D20(12), total: 40 }] }],
      ['another skill', { sheet: { skill: 'ste', ability: 'dex' } }],
      ['one that names no card', { cards: [] }],
    ])('is not answered by %s', async (_case, changes) => {
      const { dm } = start([[ASK, { text: 'You hear steps.' }]]);
      await dm.receive(chat('I listen'), GAME);
      await carded();
      await vi.waitFor(() => dm.receiveAction(onSheet(changes), GAME), WAIT);
      await quiet();
      expect(table.posts).toEqual([]);
      expect(await actions()).toHaveLength(1);
      await dm.receiveRoll(rolled(12), GAME);
      await posted(1);
    });
  });

  it('is taken in the order it came in, after what was told before it', async () => {
    const order: string[] = [];
    const storeFor = (game: ModuleClient) => {
      const store = gameStore(connection.db, game);
      return {
        ...store,
        addAction: async (...args: Parameters<GameStore['addAction']>) => {
          await new Promise((resolve) => setTimeout(resolve, 100));
          await store.addAction(...args);
          order.push('action');
        },
        answerRoll: async (...args: Parameters<GameStore['answerRoll']>) => {
          order.push('roll');
          return store.answerRoll(...args);
        },
      };
    };
    const { dm } = start([], { storeFor });
    const by = { author: { userId: ANN, name: 'Ann', isGm: false } };
    await Promise.all([
      dm.receiveAction({ type: 'action', messageId: 'o000000000000001', ...by, creature: { id: ACTOR, name: 'Tordek' }, private: false, action: { kind: 'use', item: 'Bow', activity: null, spellLevel: null, targets: [] } }, GAME),
      dm.receiveRoll({ type: 'roll-result', messageId: 'o000000000000002', requestId: 'none', ...by, actor: { id: ACTOR, ownedByAuthor: true }, rolls: [D20(3)] }, GAME),
    ]);
    expect(order).toEqual(['action', 'roll']);
  });

  it('is given up in the end', async () => {
    const { dm } = start([[ASK, { text: 'Silence.' }]], { timing: { rollMs: 50 } });
    await dm.receive(chat('I listen'), GAME);
    await posted(1);
    expect(table.applied.find((command) => command.name === 'close_roll_request')?.args).toMatchObject({ outcome: 'withdrawn' });
  });

  it('in a private turn is asked in private', async () => {
    const { dm } = start([[ASK, { text: 'Steps.' }]], { timing: { rollMs: 50 } });
    await dm.receive(whisper('I listen'), GAME);
    await posted(1);
    expect(table.applied.find((command) => command.name === 'post_roll_request')?.args).toMatchObject({ to: ANN });
  });
});

describe('a recap', () => {
  const SECRETS = /ring|cursed|Bob|"dc"|butler|Meg/;
  const play = async () => {
    const script: FakeStep[][] = [
      [{ tool: 'add_gm_note', input: { text: 'The butler did it' } }, { tool: 'update_npc', input: { name: 'Meg', notes: 'x' } }, { tool: 'roll_npc', input: { formula: '1d20 + 3', label: 'Bob is seen', dc: 12 } }, { text: 'The door creaks.' }],
      [{ text: 'It is cursed.' }],
      [{ text: 'Once upon a time.' }],
    ];
    const { dm, requests } = start(script);
    await dm.receive(chat('I open the door'), GAME);
    await posted(1);
    await dm.receive(whisper('I pocket the ring'), GAME);
    await posted(2);
    return { dm, requests };
  };

  it.each(['recap', '!recap', 'Recap?'])('is given to everyone who asks with %s, without what only some know', async (asking) => {
    const { dm, requests } = await play();
    await dm.receive(chat(asking), GAME);
    await posted(3);
    expect(table.said()[2]).toEqual(['Once upon a time.']);
    expect(requests[2]?.tools).toEqual([]);
    expect(requests[2]?.context).toContain('The door creaks.');
    expect(`${requests[2]?.system}${requests[2]?.context}`).not.toMatch(SECRETS);
    expect([...(await connection.db.execute(sql`select purpose from token_usage order by seq`))].map(({ purpose }) => purpose)).toEqual(['play', 'play', 'recap']);
  });

  it('in private tells that player what they know themselves', async () => {
    const { dm, requests } = await play();
    await dm.receive(whisper('recap'), GAME);
    await posted(3);
    expect(table.said()[2]).toEqual(['Once upon a time.', [ANN]]);
    expect(requests[2]?.context).toMatch(/creaks[\s\S]*cursed/);
    await dm.receive(whisper('recap', bob), GAME);
    await posted(4);
    expect(requests[3]?.context).not.toMatch(/cursed|ring/);
  });

  it('of nothing needs no model', async () => {
    const { dm, requests } = start();
    await dm.receive(chat('!recap'), GAME);
    await posted(1);
    expect(table.said()).toEqual([[NOTHING_YET]]);
    expect(requests).toEqual([]);
  });

  it('is no part of the story that later turns are given', async () => {
    const { dm, requests } = await play();
    await dm.receive(chat('recap'), GAME);
    await posted(3);
    await dm.receive(chat('On we go'), GAME);
    await posted(4);
    expect(requests[3]?.context).not.toContain('Once upon a time');
  });
});

describe('a long story', () => {
  const memory = { turns: 3, characters: 100_000, keepTurns: 1, keepCharacters: 50_000 };
  const model = (fail = false) => {
    const requests: { system: string; context: string }[] = [];
    const provider: DmProvider = {
      name: 'fake',
      run: ({ system, context, recordUsage }) => {
        requests.push({ system, context });
        recordUsage({ model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 });
        if (!system.startsWith('You keep the record')) return Promise.resolve(`reply ${requests.length}`);
        if (fail) return Promise.reject(new Error('overloaded'));
        return Promise.resolve(context.includes('ring') ? 'Ann has a ring.' : 'They opened doors.');
      },
    };
    return { provider, summaries: () => requests.filter(({ system }) => system.startsWith('You keep the record')), requests };
  };
  const play = async ({ provider }: ReturnType<typeof model>) => {
    const { dm } = start(provider, { memory });
    for (const event of [chat('door one'), whisper('the ring'), chat('door two'), chat('door three')]) {
      await dm.receive(event, GAME);
      await vi.waitFor(async () => expect(await waiting()).toBe(0), WAIT);
    }
    await quiet();
    return dm;
  };
  const waiting = async () => Number((await connection.db.execute(sql`select count(*) as n from player_messages m left join turns t on t.id = m.turn_id where t.finished_at is null`))[0]?.n);

  it('is summed up apart for everyone and for each player, and the summary replaces the old turns', async () => {
    const played = model();
    const dm = await play(played);
    const asked = played.summaries();
    expect(asked).toHaveLength(2);
    expect(asked[0]?.context).toMatch(/door one[\s\S]*door two/);
    expect(asked[0]?.context).not.toMatch(/ring|door three/);
    expect(asked[1]?.context).toMatch(/ring/);
    await dm.receive(chat('door four'), GAME);
    await vi.waitFor(() => expect(played.requests.at(-1)?.context).toContain('door four'), WAIT);
    const last = played.requests.at(-1)?.context ?? '';
    expect(last).toContain('{"story":"They opened doors."}');
    expect(last).toContain('{"privateTo":"Ann","story":"Ann has a ring."}');
    expect(last).not.toContain('door one');
    expect(last).toContain('door three');
    expect(await connection.db.execute(sql`select 1 from token_usage where purpose = 'summary'`)).toHaveLength(2);
  });

  it('that cannot be summed up stays as it is, and the game goes on', async () => {
    const played = model(true);
    const dm = await play(played);
    await dm.receive(chat('door four'), GAME);
    await vi.waitFor(() => expect(played.requests.some(({ context, system }) => !system.startsWith('You keep') && context.includes('door four') && context.includes('door one'))).toBe(true), WAIT);
    expect(log.mock.calls.join()).toContain('Could not sum up');
  });
});

describe('a fight', () => {
  const next = (ends: string, round = 1): FakeStep => ({ tool: 'next_turn', input: { ends, round } });
  const turns = () => table.names().filter((name) => name === 'next_turn').length;
  const action = (done: ActionEvent['action'], changes: Partial<ActionEvent> = {}): ActionEvent => ({
    type: 'action', messageId: `a${String(++count).padStart(15, '0')}`, author: { userId: ANN, name: 'Ann', isGm: false }, creature: { id: ACTOR, name: 'Tordek' }, private: false, action: done, ...changes,
  });
  const attack = (result = 15) => action({ kind: 'roll', roll: 'attack', item: 'Longsword', rolls: [D20(result)], targets: [{ id: 'actor00000000003', name: 'Goblin', ac: 13 }] });
  const begin = (dm: ReturnType<typeof createDungeonMaster>, fight: Fight | null) => {
    table.setFight(fight);
    dm.receiveFight(fight, GAME);
  };

  it('goes on by itself through the turns of companions and monsters, and stops at that of a player', async () => {
    const { dm, requests } = start([[next('Mira'), { text: 'Mira shoots.' }], [next('Goblin'), { text: 'The goblin bites. Your turn.' }]]);
    begin(dm, fightAt(1));
    await posted(2);
    await quiet();
    expect(table.said()).toEqual([['Mira shoots.'], ['The goblin bites. Your turn.']]);
    expect(requests).toHaveLength(2);
    expect(requests[0]?.context).toMatch(/The fight now[\s\S]*Mira/);
    expect(turns()).toBe(2);
  });

  it('waits on the turn of a player, and when there is none', async () => {
    const { dm, requests } = start();
    begin(dm, fightAt(0));
    begin(dm, null);
    await quiet();
    expect(requests).toEqual([]);
  });

  it('goes on when the player has ended their turn in Foundry, and hears what they did there', async () => {
    const { dm, requests } = start([[next('Mira'), next('Goblin'), { text: 'Clang.' }]], { timing: { settleMs: 60_000 } });
    begin(dm, fightAt(0));
    await dm.receiveAction(attack(), GAME);
    await quiet();
    expect(requests).toEqual([]);
    begin(dm, fightAt(1));
    await posted(1);
    expect(requests[0]?.context.split('## To answer now')[1]).toMatch(/"Longsword"[\s\S]*"total":18/);
  });

  it('answers what the player did in Foundry once they are done with it', async () => {
    const { dm, requests } = start([[{ text: 'You hit.' }]], { timing: { settleMs: 300 } });
    begin(dm, fightAt(0));
    const event = attack();
    await dm.receiveAction(event, GAME);
    await dm.receiveAction(event, GAME);
    expect(requests).toEqual([]);
    await posted(1);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.context.match(/Longsword/g)).toHaveLength(1);
  });

  it('is told who its companions are as they stand now', async () => {
    const { dm, requests } = start([[{ text: 'Yes.' }]]);
    dm.receiveSettings({ quietSeconds: 8, companions: ['Mira'] }, GAME);
    await dm.receive(chat('Who is with me?'), GAME);
    await posted(1);
    expect(requests[0]?.context).toMatch(/## Your companions now\n\["Mira"\]/);
  });

  it('writes quotation marks without the backslashes that the model copies from its data', async () => {
    const { dm } = start([[{ text: '\\"Wizard!\\" it squeals. It\\\'s gone.' }]]);
    await dm.receive(chat('Boo'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['"Wizard!" it squeals. It\'s gone.']]);
  });

  it('waits as long as the world has it, and goes by a new time at once', async () => {
    const { dm, requests } = start([[{ text: 'You hit.' }], [{ text: 'You miss.' }]], { timing: { settleMs: 0 } });
    dm.receiveSettings({ quietSeconds: 300 }, { ...GAME, worldId: 'other-world' });
    dm.receiveSettings({ quietSeconds: 200 }, GAME);
    begin(dm, fightAt(0));
    await dm.receiveAction(attack(), GAME);
    await quiet();
    expect(requests).toEqual([]);
    dm.receiveSettings({ quietSeconds: 1 }, GAME);
    await posted(1);
    dm.receiveSettings({ quietSeconds: 200 }, GAME);
    await dm.receiveAction(attack(), GAME);
    await quiet();
    expect(requests).toHaveLength(1);
  });

  it('makes a second attack, though the first card was answered from the sheet, and hears no more of a sheet roll that did not count', async () => {
    const answers: string[] = [];
    const weapon = { id: 'item000000000001', name: 'Longsword' };
    const activity = { id: 'activity00000001', name: 'Attack', type: 'attack' };
    const usual = table.execute.getMockImplementation();
    table.execute.mockImplementation((command, game) => command.name === 'use_item'
      ? Promise.resolve({ type: 'command-result', id: command.id, ok: true, data: {
          name: 'Tordek', item: weapon, activity, others: [], scaling: 0, magical: false, healing: false, criticalAt: 20, save: null, damage: null, hasDamage: false,
          targets: [{ id: 'actor00000000003', name: 'Goblin', kind: 'other', ac: 13, feet: 5, advantage: command.args.advantage, hitIsCritical: false, helpless: false, attack: null, damage: null }],
        } } as CommandResult)
      : usual?.(command, game) as Promise<CommandResult>);
    const contexts: string[] = [];
    const provider: DmProvider = { name: 'fake', run: async ({ callTool, context }) => {
      contexts.push(context);
      if (contexts.length === 1) for (const advantage of ['normal', 'advantage']) answers.push((await callTool('use_item', { character: 'Tordek', item: 'Longsword', targets: ['Goblin'], advantage })).content);
      return 'Clang.';
    } };
    const { dm } = start(provider, { timing: { settleMs: 50 } });
    begin(dm, fightAt(0));
    const cards = () => table.applied.flatMap((command) => (command.name === 'post_roll_request' ? [command.args.requestId] : []));
    const swing = async () => {
      const card = cards().at(-1) ?? '';
      await dm.receiveAction(action({ kind: 'use', item: 'Longsword', activity: 'attack', spellLevel: null, targets: [], cards: [card] }), GAME);
      const roll = (action({ kind: 'roll', roll: 'attack', item: 'Longsword', rolls: [D20(12)], targets: [], sheet: { itemId: weapon.id, activityId: activity.id }, cards: [card] }));
      // Sent again until the card is confirmed.
      await vi.waitFor(() => dm.receiveAction(roll, GAME), WAIT);
    };
    await dm.receive(chat('I attack twice'), GAME);
    await vi.waitFor(() => expect(cards()).toHaveLength(1), WAIT);
    await swing();
    await vi.waitFor(() => expect(cards()).toHaveLength(2), WAIT);
    // This card gives advantage, which the sheet roll lacks. The player then uses the card.
    await swing();
    await dm.receiveRoll({ type: 'roll-result', messageId: 'r000000000000009', requestId: cards()[1] ?? '', author: { userId: ANN, name: 'Ann', isGm: false }, actor: { id: ACTOR, ownedByAuthor: true }, rolls: [D20(14)] }, GAME);
    await posted(1);
    expect(answers.map((answer) => JSON.parse(answer) as object)).toMatchObject([{ targets: [{ hit: true, total: 15 }] }, { targets: [{ hit: true, total: 17 }] }]);
    expect(answers.join()).not.toContain('alreadyDone');
    await quiet();
    expect(contexts).toHaveLength(1);
  });

  it('hears in the next turn of an attack that was made while it answered', async () => {
    const { dm, requests } = start([[{ tool: 'use_item', input: { character: 'Mira', item: 'Bow', targets: ['Goblin'] } }, ASK, { text: 'You hit.' }], [{ text: 'And again.' }]], { timing: { settleMs: 50 } });
    begin(dm, fightAt(0));
    await dm.receiveAction(attack(), GAME);
    await vi.waitFor(() => expect(table.names()).toContain('post_roll_request'), WAIT);
    await dm.receiveAction(attack(7), GAME);
    const card = table.applied.findLast((command) => command.name === 'post_roll_request');
    await dm.receiveRoll({ type: 'roll-result', messageId: 'r000000000000001', requestId: card?.args.requestId ?? '', author: { userId: ANN, name: 'Ann', isGm: false }, actor: { id: ACTOR, ownedByAuthor: true }, rolls: [D20(12)] }, GAME);
    await posted(2);
    expect(requests[1]?.context.split('## To answer now')[1]).toContain('"total":10');
  });

  it('applies one hit once whose damage is rolled with the card and on the sheet', async () => {
    const take = { tool: 'apply_damage', input: { character: 'Goblin', damage: [{ amount: 3, type: 'slashing' }] } };
    const { dm, requests } = start([[{ tool: 'request_roll', input: { character: 'Tordek', roll: { kind: 'dice', formula: '1d8 + 3' } } }, take, { text: 'You hit.' }], [take, { text: 'It bleeds.' }]], { timing: { settleMs: 50 } });
    begin(dm, fightAt(0));
    await dm.receiveAction(attack(), GAME);
    await vi.waitFor(() => expect(table.names()).toContain('post_roll_request'), WAIT);
    await dm.receiveAction(action({ kind: 'roll', roll: 'damage', item: 'Longsword', rolls: [{ formula: '1d8 + 3', total: 3, dice: [], type: 'slashing' }], targets: [{ id: 'actor00000000003', name: 'Goblin', ac: 13 }] }), GAME);
    const card = table.applied.findLast((command) => command.name === 'post_roll_request');
    await dm.receiveRoll({ type: 'roll-result', messageId: 'r000000000000002', requestId: card?.args.requestId ?? '', author: { userId: ANN, name: 'Ann', isGm: false }, actor: { id: ACTOR, ownedByAuthor: true }, rolls: [{ formula: '1d8 + 3', total: 6, dice: [{ faces: 8, results: [{ result: 3, active: true }] }] }] }, GAME);
    await posted(2);
    expect(table.names().filter((name) => name === 'apply_damage')).toHaveLength(1);
    expect(requests[1]?.context).toMatch(/with a card[\s\S]*apply_damage \{/);
  });

  it('lets a private turn know of an attack in the open, which a public turn then settles', async () => {
    const { dm, requests } = start([[HIT, { text: 'Noted.' }], [{ text: 'You hit.' }]], { timing: { settleMs: 300 } });
    begin(dm, fightAt(0));
    const swing = attack();
    await dm.receiveAction({ ...swing, action: { ...swing.action, targets: [] } as ActionEvent['action'] }, GAME);
    await dm.receive(whisper('I attack the goblin'), GAME);
    await posted(2);
    expect(table.said()).toEqual([['Noted.', [ANN]], ['You hit.']]);
    expect(table.hp()).toBe(12);
    expect(requests[0]?.context).toMatch(/Done in the open[\s\S]*Longsword/);
    expect(requests[1]?.context.split('## To answer now')[1]).toContain('Longsword');
  });

  it('goes by where the fight really is, not by the last it was told', async () => {
    const { dm, requests } = start();
    table.setFight(fightAt(0));
    dm.receiveFight(fightAt(1), GAME);
    await quiet();
    expect(requests).toEqual([]);
  });

  it('waits when the DM asks it to, until a player answers', async () => {
    const { dm, requests } = start([[{ tool: 'pause_fight', input: { reason: 'Shield?' } }, { text: 'Do you react?' }], [next('Goblin'), { text: 'It misses.' }]]);
    begin(dm, fightAt(2));
    await posted(1);
    dm.wake(GAME);
    await quiet();
    expect(requests).toHaveLength(1);
    await dm.receive(chat('I cast Shield'), GAME);
    await posted(2);
    expect(table.said()[1]).toEqual(['It misses.']);
  });

  it('does not repeat a turn that was ended before the service stopped', async () => {
    const first = start([[next('Mira'), { stall: true }]]);
    begin(first.dm, fightAt(1));
    await vi.waitFor(() => expect(turns()).toBe(1), WAIT);
    await quiet();
    await first.dm.stop();
    const second = start([[next('Mira'), next('Goblin'), { text: 'Your turn.' }]]);
    second.dm.receiveFight(fightAt(2), GAME);
    await posted(1);
    expect(turns()).toBe(2);
  });

  it('takes what cannot be stored out of an action, and never fails on one', async () => {
    const { dm } = start([[{ text: 'Yes.' }]]);
    begin(dm, fightAt(0));
    await dm.receiveAction(action({ kind: 'use', item: 'A\0B\ud800', activity: null, spellLevel: null, targets: [] }), GAME);
    await posted(1);
  });
});

describe('after a restart', () => {
  it('a message that was only stored is answered once the module connects', async () => {
    await gameStore(connection.db, GAME).addMessage({
      messageId: 'm', authorId: ANN, authorName: 'Ann', character: null, fromGm: false, private: false, recap: false, text: 'Anyone?',
    });
    const { dm } = start([[{ text: 'Yes.' }]]);
    await quiet();
    expect(table.posts).toEqual([]);
    dm.wake(GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
  });

  it('a turn cut off by the stop is played again, and the stop does not count as a failure', async () => {
    for (let i = 0; i < 4; i++) {
      const { dm, requests } = start([[{ stall: true }]]);
      if (i === 0) await dm.receive(chat('Hello'), GAME);
      dm.wake(GAME);
      await vi.waitFor(() => expect(requests).toHaveLength(1), WAIT);
      await dm.stop();
    }
    start([[{ text: 'Yes.' }]]).dm.wake(GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
  });

  it('a stored reply is posted under the same id, and never written again', async () => {
    // The first service posts, but never hears so.
    table.execute.mockImplementationOnce(async (command, game) => {
      await table.execute(command, game);
      return new Promise(() => {});
    });
    const first = start([[{ text: 'Once.' }]]);
    await first.dm.receive(chat('Hello'), GAME);
    await posted(1);
    await first.dm.stop();
    expect(await finished()).toBe(0);

    const second = start([[{ text: 'Twice.' }]]);
    second.dm.wake(GAME);
    await vi.waitFor(async () => expect(await finished()).toBe(1), WAIT);
    expect(second.requests).toEqual([]);
    expect(table.said()).toEqual([['Once.']]);
  });

  it('that a crash cut off three times is given up', async () => {
    const store = gameStore(connection.db, GAME);
    await store.addMessage({ messageId: 'm', authorId: ANN, authorName: 'Ann', character: null, fromGm: false, private: false, recap: false, text: 'x' });
    const turn = await store.openTurn();
    for (let i = 0; i < 3; i++) await store.startAttempt(turn?.id ?? '');
    const { dm, requests } = start();
    dm.wake(GAME);
    await posted(1);
    expect(table.said()).toEqual([[GAVE_UP]]);
    expect(requests).toEqual([]);
  });
});

it('keeps games apart, and one does not hold up another', async () => {
  const other = { ...GAME, worldId: 'other-world' };
  const contexts: string[] = [];
  const { dm } = start({
    name: 'fake',
    run: ({ context, signal }) => {
      contexts.push(context);
      return context.includes('mine') ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('off')))) : Promise.resolve('Yes.');
    },
  });
  await dm.receive(chat('mine'), GAME);
  await dm.receive(chat('theirs'), other);
  await posted(1);
  expect(table.posts[0]?.game).toEqual(other);
  expect(contexts.find((context) => context.includes('theirs'))).not.toContain('mine');
});

it('goes on when the database was away, without playing the turn again', async () => {
  const storeFor = (game: ModuleClient) => {
    const store = gameStore(connection.db, game);
    const flaky = <Args extends unknown[], Result>(work: (...args: Args) => Promise<Result>) => {
      let failures = 2;
      return (...args: Args) => (failures-- > 0 ? Promise.reject(new Error('database down')) : work(...args));
    };
    return { ...store, openTurn: flaky(store.openTurn), saveNarration: flaky(store.saveNarration), finishTurn: flaky(store.finishTurn) };
  };
  const { dm, requests } = start([[{ text: 'Yes.' }]], { storeFor });
  await dm.receive(chat('Hello'), GAME);
  await posted(1);
  await vi.waitFor(async () => expect(await finished()).toBe(1), WAIT);
  expect(requests).toHaveLength(1);
  expect(log.mock.calls.join()).toContain('database down');
});

it('stops at once, even while it waits for Foundry', async () => {
  table.execute.mockReturnValue(new Promise(() => {}));
  const { dm } = start([[{ text: 'Yes.' }]]);
  await dm.receive(chat('Hello'), GAME);
  await vi.waitFor(() => expect(table.execute).toHaveBeenCalled(), WAIT);
  const started = Date.now();
  await dm.stop();
  expect(Date.now() - started).toBeLessThan(500);
});
