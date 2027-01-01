import type { Command, CommandResult, Creature, Fight, MapScene, Place, RollData, RollLacks } from '@dungeon/shared';
import { vi } from 'vitest';
import type { BookSection } from '../adventure/reading';
import { type Maps, MapProblem, type NameFor } from '../maps/library';
import type { Agreement } from './campaign';
import type { DoneAction, DrawnMap, Exchange, GameChanges, GameEvent, Npc, KnownPlace, OpenStep, PreparedMap, SavedPlan, SettledStep, Step } from '../db/store';

export const ANN = 'player0000000001';
export const SCENE = 'scene00000000001';
const creature = (id: string, name: string, kind: Creature['kind'], changes: Partial<Creature> = {}): Creature => ({
  id, name, kind, hp: { value: 12, max: 12, temp: 0 }, ac: 15, speed: 30, conditions: [], canAct: true, at: { col: 0, row: 0 }, size: 1, disposition: 'friendly', hidden: false, ...changes,
});
export const TORDEK = creature('actor00000000001', 'Tordek', 'player');
export const MIALEE = creature('actor00000000002', 'Mialee', 'player');
export const MIRA = creature('actor00000000003', 'Mira', 'companion');
export const GOBLINS = [1, 2].map((n) => creature(`${SCENE}.token0000000000${n}`, `Goblin ${n}`, 'other', { disposition: 'hostile' })) as [Creature, Creature];
export const D20 = { formula: '1d20 + 3', total: 15, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] };

export const MAP_SCENE: Omit<MapScene, 'file'> = { width: 200, height: 100, gridSize: 50, walls: [{ c: [0, 0, 50, 0], kind: 'wall' }], lights: [], lit: true };

/** A library with one made-up map, `cellar.dd2vtt`. */
export const ROOMS = { size: '12 x 9', start: { col: 2, row: 2 }, rooms: [], doors: [], openings: [] };

export function mapLibrary() {
  return {
    search: vi.fn<Maps['search']>(() => Promise.resolve({ maps: [{ map: 'cellar.dd2vtt', squares: '4 x 2', walls: true }], total: 1, pages: 1 })),
    rooms: vi.fn<Maps['rooms']>(() => Promise.resolve(undefined)),
    known: vi.fn<Maps['known']>(() => Promise.resolve(undefined)),
    about: vi.fn<Maps['about']>(() => Promise.resolve({})),
    has: vi.fn((id: string) => Promise.resolve(id === 'cellar.dd2vtt')),
    scene: vi.fn(async (id: string, nameFor: NameFor) => {
      if (id !== 'cellar.dd2vtt') throw new MapProblem('There is no map with that id. Find one with search_maps');
      return { file: await nameFor('hash of the cellar', 'png'), ...MAP_SCENE };
    }),
  };
}

/** Keeps steps as the database does. */
export function memory() {
  const rows: (OpenStep & { done?: { value: unknown } })[] = [];
  const notes: string[] = [];
  const people: Npc[] = [];
  const places: KnownPlace[] = [];
  const events: GameEvent[] = [];
  /** What was rolled for one request, if it is not `status` that counts. */
  const rolls = new Map<string, RollData[]>();
  let actions: DoneAction[] = [];
  let seq = 0;
  const status = { result: null as RollData[] | null, closed: false, waitedMs: 0, typedMs: null as number | null, because: null as RollLacks | null, misses: 0 };
  const store = {
    rows,
    notes,
    people,
    keptPlaces: places,
    agreed: null as Agreement | null,
    events,
    status,
    rolls,
    saved: null as SavedPlan | null,
    plan: vi.fn(() => Promise.resolve(store.saved)),
    places: (limit: number) => Promise.resolve(places.slice(-limit)),
    /** Of the imported adventure that the campaign runs, if it runs one. */
    book: [] as BookSection[],
    bookSections: () => Promise.resolve(store.book),
    /** The prepared maps of that adventure. */
    prepared: [] as PreparedMap[],
    preparedMaps: vi.fn(() => Promise.resolve(store.prepared)),
    /** The names of the imported adventures. */
    imported: [] as string[],
    mapFile: vi.fn((_hash: string, kind: string) => Promise.resolve(`${'0'.repeat(32)}.${kind}`)),
    found: [] as string[],
    drawn: [] as DrawnMap[],
    drawnMaps: vi.fn(() => Promise.resolve(store.drawn)),
    ended: [] as [number, string][],
    did: (...more: DoneAction[]) => void (actions = [...actions, ...more]),
    paused: false,
    /** Ids of what the turn was told of. */
    claimed: new Set<string>(),
    /** What a private turn sees that everyone has seen. */
    elsewhere: [] as DoneAction[],
    actionsFor: vi.fn(() => Promise.resolve({ own: actions, elsewhere: store.elsewhere })),
    takeActions: vi.fn((_turnId: string, ids: string[] = actions.map(({ actionId }) => actionId)) => {
      for (const id of ids) store.claimed.add(id);
      return Promise.resolve(actions.filter(({ actionId }) => store.claimed.has(actionId)));
    }),
    round: { steps: [] as SettledStep[], actions: [] as DoneAction[] },
    settledInRound: vi.fn(() => Promise.resolve(store.round)),
    /** The turns before this one, for what was settled with a card or a sheet. */
    before: [] as Exchange[],
    exchanges: vi.fn(() => Promise.resolve([...store.before, { actions: [], steps: store.steps() }])),
    done: () => rows.filter(({ done }) => done),
    steps: (): Step[] => rows.flatMap(({ key, name, input, done }) => (done ? [{ key, name, input, result: done.value }] : [])),
    runStep: vi.fn(async (_turnId: string, step: Omit<Step, 'result'>, change: (changes: GameChanges) => Promise<unknown>) => {
      const known = rows.find(({ key }) => key === step.key);
      if (known) return known.done?.value;
      const value = await change({
        addDrawnMap: (map) => {
          const name = String(store.drawn.length + 1).padStart(32, '0');
          store.drawn.push({ name, ...map });
          return Promise.resolve(name);
        },
        startCampaign: (agreement) => {
          if (agreement.book !== undefined && !store.imported.includes(agreement.book)) return Promise.resolve('unknown book');
          const first = !store.agreed;
          store.agreed ??= agreement;
          return Promise.resolve(first);
        },
        addNote: (text) => Promise.resolve(void notes.push(text)),
        saveNpc: (npc) => Promise.resolve(void people.push(npc)),
        savePlace: (place) => Promise.resolve(void places.push(place)),
        requestPlan: () => Promise.resolve(store.agreed !== null),
        findClue: (name) => Promise.resolve(name === 'Boot' ? (store.found.push(name), { found: true }) : { found: false, clues: ['Boot'] }),
        completeChapter: (number, ending) => {
          if (store.ended.some(([ended]) => ended === number)) return Promise.resolve({ outcome: 'already' });
          if (number > 2) return Promise.resolve({ outcome: 'refused', why: 'the chapter now is 1' });
          store.ended.push([number, ending]);
          return Promise.resolve({ outcome: number === 2 ? 'over' : 'next' });
        },
        pauseFight: () => Promise.resolve(void (store.paused = true)),
      });
      rows.push({ ...step, seq: ++seq, done: { value } });
      return value;
    }),
    openStep: vi.fn((_turnId: string, step: Omit<Step, 'result'>) => {
      let row = rows.find(({ key }) => key === step.key);
      if (!row) rows.push((row = { ...step, seq: ++seq }));
      return Promise.resolve({ seq: row.seq, ...(row.done && { done: { ...row.done, input: row.input } }) });
    }),
    openSteps: vi.fn(() => Promise.resolve(rows.filter(({ done }) => !done))),
    closeStep: vi.fn((_turnId: string, step: number, value: unknown, happened: GameEvent[]) => {
      const row = rows.find((candidate) => candidate.seq === step);
      if (!row) throw new Error('no step');
      if (!row.done) events.push(...happened);
      row.done ??= { value };
      return Promise.resolve(row.done.value);
    }),
    dropStep: vi.fn((_turnId: string, step: number) => {
      rows.splice(rows.findIndex((candidate) => candidate.seq === step), 1);
      return Promise.resolve();
    }),
    addRollRequest: vi.fn(() => Promise.resolve()),
    rollPosted: vi.fn(() => Promise.resolve()),
    rollStatus: vi.fn((id: string) => Promise.resolve({ ...status, result: rolls.get(id) ?? status.result })),
    /** What players used up on the sheet for one request. */
    spent: new Map<string, { item: string; spellLevel: number | null }[]>(),
    spentFor: vi.fn((id: string) => Promise.resolve(store.spent.get(id) ?? [])),
    closeRoll: vi.fn((id: string) => {
      status.closed = true;
      return Promise.resolve(rolls.get(id) ?? status.result);
    }),
  };
  return store;
}

/** Answers as the module would, once per id. */
export function module() {
  const applied = new Map<string, unknown>();
  const creatures: Creature[] = [TORDEK, MIALEE, MIRA, ...GOBLINS];
  const state = { fight: null as Fight | null, scene: { id: SCENE, name: 'Cave', columns: 20, rows: 15, perSquare: 5, units: 'ft', map: null as string | null, picture: undefined as true | undefined, secretDoors: [] as { id: string; at: Place }[], lockedDoors: [] as { id: string; at: Place }[], doors: undefined as [number, number, number, number][] | undefined, labels: undefined as { id: string; text: string; at: Place; shown: boolean }[] | undefined, hexes: undefined as string | undefined } };
  const answers: Record<string, (args: never) => unknown> = {
    read_characters: () => ({ characters: [], leftOut: 0 }),
    read_scene: () => ({ scene: state.scene, scenes: [{ id: SCENE, name: 'Cave' }], creatures, leftOut: 0, fight: state.fight }),
    read_creature: () => ({ name: 'Goblin', kind: 'other', text: 'Scimitar', page: 1, pages: 1 }),
    apply_damage: () => ({ name: 'Tordek', kind: 'player', amount: 5, before: { value: 12, temp: 0 }, after: { value: 7, temp: 0 }, max: 12 }),
    heal: () => ({ name: 'Tordek', kind: 'player', amount: -5, before: { value: 7, temp: 0 }, after: { value: 12, temp: 0 }, max: 12 }),
    set_condition: ({ active }: { active: boolean }) => ({ name: 'Tordek', active }),
    set_exhaustion: ({ level }: { level: number }) => ({ name: 'Tordek', level }),
    give_reward: () => ({ name: 'Tordek', xp: 350, items: ['Rope'] }),
    roll_dice: () => ({ roll: D20 }),
    roll_table: () => ({ name: 'Weather', total: 3, text: 'Rain' }),
    post_roll_request: () => ({ name: 'Tordek', asked: [ANN] }),
    remind_roll: () => ({ posted: true }),
    close_roll_request: () => ({ found: true }),
    list_compendiums: () => ({ compendiums: [], pages: 1 }),
    search_compendium: () => ({ hits: [], total: 0, pages: 0 }),
    read_compendium: () => ({ entry: 'e', name: 'n', type: 't', compendium: 'c', rules: null, text: 'x', page: 1, pages: 1 }),
  };
  const execute = vi.fn((command: Command): Promise<CommandResult> => {
    const { id, name, args } = command;
    if (!applied.has(id)) applied.set(id, answers[name]?.(args as never));
    return Promise.resolve({ type: 'command-result', id, ok: true, data: applied.get(id) });
  });
  const refuseNext = (name: string, code: 'rejected' | 'failed') => {
    const usual = execute.getMockImplementation();
    execute.mockImplementation((command) => {
      if (command.name !== name) return usual?.(command) as Promise<CommandResult>;
      if (usual) execute.mockImplementation(usual);
      return Promise.resolve({ type: 'command-result', id: command.id, ok: false, error: { code, message: 'because' } });
    });
  };
  const sent = (name: string) => execute.mock.calls.map(([command]) => command).filter((command) => command.name === name);
  return { execute, refuseNext, sent, answers, applied, creatures, state };
}
