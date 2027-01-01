import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MapScene } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MapRow } from '../adventure/versions';
import { createMaps } from '../maps/library';
import type { Prepared } from '../prepare/prepared';
import { type NumberedMap, asksOf, easyPassword, isCopy, lookAtAll, makeScenes, placeFor, roomAround, shotsFolder } from './review';

describe('what is asked for', () => {
  it('is an adventure and the numbers of its maps, each once', () => {
    expect(asksOf(['Some Tale', '--maps=34,7,34, 9'])).toEqual({ adventure: 'Some Tale', numbers: [34, 7, 9] });
    expect(asksOf(['Some Tale', '--maps=1', '--shots=C:/x y'])).toEqual({ adventure: 'Some Tale', numbers: [1], shots: 'C:/x y' });
    expect(asksOf(['--remove'])).toEqual({ remove: true });
  });

  it.each([
    [[]], [['Some Tale']], [['--maps=1']], [['Some Tale', '--maps=']], [['Some Tale', '--maps=1,x']], [['Some Tale', '--maps=0']], [['Some Tale', '--maps=1', '--shots=']],
    [['Some', 'Tale', '--maps=1']], [['Some Tale', '--maps=1', '--other']], [['Some Tale', '--maps=1', '--remove']],
  ])('is refused with how to use it: %j', (argv) => {
    expect(() => asksOf(argv)).toThrow(/npm run maps:review/);
  });

  it('does not take a folder for the pictures that could be committed', () => {
    const repo = join(tmpdir(), 'repo');
    expect(() => shotsFolder(join(repo, 'docs'), repo)).toThrow(/committed/);
    expect(() => shotsFolder(repo, repo)).toThrow(/committed/);
    expect(shotsFolder(join(repo, 'data', 'shots'), repo)).toBe(join(repo, 'data', 'shots'));
    expect(shotsFolder(join(tmpdir(), 'repo-shots'), repo)).toBe(join(tmpdir(), 'repo-shots'));
  });
});

it.each([
  ['png', true], ['svg', true], ['webm', true], ['opus', true], ['html', false],
])('whether a copy that is called .%s in the database is one that may be removed: %s', (kind, is) => {
  expect(isCopy(`${'a'.repeat(32)}.${kind}`)).toBe(is);
  expect(isCopy(`../${'a'.repeat(32)}.${kind}`)).toBe(false);
});

type Walls = MapScene['walls'];
const wall = (...squares: [number, number, number, number]): Walls[number] => ({ c: squares.map((value) => value * 50) as Walls[number]['c'], kind: 'wall' });
const box = (x: number, y: number, a: number, b: number) => [wall(x, y, a, y), wall(a, y, a, b), wall(x, b, a, b), wall(x, y, x, b)];
const scene = (walls: Walls, more: Partial<MapScene> = {}): MapScene => ({ file: `${'a'.repeat(32)}.png`, width: 500, height: 500, gridSize: 50, walls, lights: [], lit: true, ...more });

describe('how much room there is around a square', () => {
  it('is all that can be walked to, through doors as well, and says whether that is at the edge', () => {
    expect(roomAround(scene([]), { col: 5, row: 5 })).toEqual({ squares: 100, atEdge: true });
    expect(roomAround(scene(box(4, 4, 7, 6)), { col: 5, row: 5 })).toEqual({ squares: 6, atEdge: false });
    expect(roomAround(scene(box(4, 4, 7, 6)), { col: 0, row: 0 })).toEqual({ squares: 94, atEdge: true });
    const [top, ...rest] = box(4, 4, 7, 6);
    const doored = [wall(4, 4, 5, 4), wall(6, 4, 7, 4), { c: [250, 200, 300, 200], kind: 'door' } as Walls[number], ...rest];
    expect(top).toBeDefined();
    expect(roomAround(scene(doored), { col: 5, row: 5 })).toEqual({ squares: 100, atEdge: true });
  });

  it('goes through the doors of walls that a person drew, and past what stops nobody', () => {
    const drawn = (more: { door?: 'closed' | 'locked'; move?: 0 }): Walls => box(4, 4, 7, 6).map(({ c }) => ({ c, move: 20, sight: 20, light: 20, sound: 20, ...more }));
    expect(roomAround(scene(drawn({})), { col: 5, row: 5 }).squares).toBe(6);
    for (const more of [{ door: 'closed' }, { door: 'locked' }, { move: 0 }] as const) expect(roomAround(scene(drawn(more)), { col: 5, row: 5 }).squares).toBe(100);
  });

  it('counts slanted walls, and not what can be walked past', () => {
    expect(roomAround(scene([wall(0, 10, 10, 0)]), { col: 0, row: 0 }).squares).toBeLessThan(60);
    expect(roomAround(scene(box(4, 4, 7, 6).map((each) => ({ ...each, kind: 'object' }))), { col: 5, row: 5 }).squares).toBe(100);
  });
});

describe('where the test character stands', () => {
  const known = (...middles: [number, number][]) => ({ secretDoors: [], rooms: middles.map(([col, row], i) => ({ label: String(i), middle: { col, row } })) });

  it('is left to the module where the map says it, or nothing else is known', () => {
    expect(placeFor(scene(box(1, 1, 9, 9), { start: { col: 2, row: 2 } }), known([8, 8]), false)).toBeUndefined();
    expect(placeFor(scene([]), undefined, false)).toBeUndefined();
    expect(placeFor(scene(box(1, 1, 9, 9)), known(), false)).toBeUndefined();
  });

  it('is in the room nearest to the middle', () => {
    expect(placeFor(scene(box(1, 1, 9, 9)), known([1, 1], [7, 6], [9, 9]), false)).toEqual({ col: 7, row: 6 });
  });

  it('is outside of solid buildings', () => {
    const at = placeFor(scene(box(3, 3, 8, 7)), known(), true)!;
    expect(at).toEqual({ col: 5, row: 7 });
  });
});

describe('the password of the world', () => {
  it('is another each time, and easy to type', () => {
    const made = Array.from({ length: 50 }, easyPassword);
    expect(new Set(made).size).toBe(50);
    // None that is easily taken for another.
    for (const one of made) expect(one).toMatch(/^[a-hjkmnp-z2-9]{12}$/);
  });
});

describe('looking at the maps', () => {
  const maps = [{ number: 1 }, { number: 2 }, { number: 3 }];

  it('goes on after one that fails, with what was seen of it', async () => {
    const seen = await lookAtAll(maps, ({ number }, result) => {
      result.walls = number;
      return number === 2 ? Promise.reject(new Error('Timeout 10000ms exceeded.\nCall log: more')) : Promise.resolve();
    });
    expect(seen).toEqual([{ number: 1, walls: 1 }, { number: 2, walls: 2, problem: 'It could not be looked at to the end: Timeout 10000ms exceeded.' }, { number: 3, walls: 3 }]);
  });

  it('ends when it is stopped', async () => {
    const stop = new AbortController();
    const looked: number[] = [];
    const look = ({ number }: { number: number }): Promise<void> => {
      looked.push(number);
      stop.abort();
      return Promise.reject(new Error('closed'));
    };
    await expect(lookAtAll(maps, look, stop.signal)).rejects.toThrow();
    expect(looked).toEqual([1]);
  });
});

describe('making the scenes', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'review-'));
    mkdirSync(join(root, 'foundry', 'Data'), { recursive: true });
    mkdirSync(join(root, 'book'));
  });
  afterEach(() => rmSync(root, { recursive: true }));

  const TESTER = 'testertestertest';
  const hashOf = (number: number) => String(number).padEnd(64, '0');
  type Row = NumberedMap & { prepared: Prepared | null };
  /** One that the user prepared, unless it is said otherwise. */
  function row(number: number, more: Partial<Row> = {}, walls: MapScene['walls'] = [], known: Partial<Prepared['known']> = {}): Row {
    const canvas = createCanvas(500, 500);
    canvas.getContext('2d').fillRect(0, 0, number, 9);
    writeFileSync(join(root, 'book', `${hashOf(number)}.png`), canvas.toBuffer('image/png'));
    return {
      hash: hashOf(number), used: true, isMap: true, clean: true, gridDrawn: false, place: 'SECRET place', description: 'SECRET words',
      shown: { file: `${hashOf(number)}.png`, columns: 10, rows: 10, feet: 5, use: 'play', crop: [0, 0] },
      prepared: {
        file: `${hashOf(number)}.png`, also: [], scene: { width: 500, height: 500, gridSize: 50, feet: 5, walls, lights: [], lit: true },
        known: { secretDoors: [], map: { columns: 10, rows: 10, rooms: [], ways: [] }, ...known },
      },
      ...more,
    } as Row;
  }

  async function run(numbers: number[], rows: Map<number, Row>, refuse?: (name: string, args: Record<string, unknown>) => string | undefined) {
    const sent: { name: string; args: Record<string, unknown> }[] = [];
    const lines: string[] = [];
    const files = new Map<string, string>();
    const book = () => Promise.resolve([...rows.values()].filter(({ used, isMap, clean, shown }) => used && isMap && clean && shown));
    const made = await makeScenes({
      numbers,
      rows,
      maps: createMaps({ folder: join(root, 'none'), bookFolder: join(root, 'book'), keptFolder: join(root, 'kept'), foundryData: join(root, 'foundry') }).forGame({ book }),
      nameFor: (hash, kind) => {
        if (!files.has(hash)) files.set(hash, `${String(files.size + 1).padStart(32, '0')}.${kind}`);
        return Promise.resolve(files.get(hash)!);
      },
      tester: TESTER,
      execute: ({ name, args }) => {
        const given = args as Record<string, unknown>;
        sent.push({ name, args: given });
        const message = refuse?.(name, given);
        if (message) return Promise.resolve({ type: 'command-result', id: 'x', ok: false, error: { code: 'rejected', message } });
        const data = name === 'activate_scene' ? { id: `scene-${(given.map as MapScene).file}`, name: 'Map' } : { creatures: [{ id: TESTER, name: 'Tester', at: { col: 1, row: 1 } }] };
        return Promise.resolve({ type: 'command-result', id: 'x', ok: true, data });
      },
      log: (line) => lines.push(line),
    });
    expect(JSON.stringify([sent, lines, made])).not.toMatch(/SECRET|secret|0{40}/i);
    return { sent, lines, made };
  }

  it('goes through the library and the bridge, with a character on maps for play only', async () => {
    const normal = { move: 20, sight: 20, light: 20, sound: 20 } as const;
    const known: Partial<Prepared['known']> = {
      secretDoors: [{ open: [[50, 250, 100, 250]], add: [], door: [50, 250, 100, 250], at: { col: 1, row: 5 } }],
      map: { columns: 10, rows: 10, rooms: [{ label: 'SECRET', middle: { col: 6, row: 7 }, squares: [50, 50] }], ways: [] },
    };
    const rows = new Map([
      [34, row(34, {}, [{ c: [0, 250, 500, 250], ...normal }, { c: [200, 250, 250, 250], ...normal, door: 'closed' }], known)],
      [7, row(7, { prepared: null })],
    ]);
    const { sent, lines, made } = await run([34, 7], rows);
    expect(sent.map(({ name }) => name)).toEqual(['activate_scene', 'spawn', 'activate_scene']);
    expect(sent[0]?.args.map).toMatchObject({ feet: 5, gridSize: 50, walls: [{ c: [0, 250, 500, 250] }, { c: [200, 250, 250, 250], door: 'closed' }] });
    expect(sent[1]?.args).toEqual({ creatureId: TESTER, count: 1, at: { col: 6, row: 7 }, disposition: 'friendly', onMap: true });
    expect(sent[2]?.args.map).toMatchObject({ picture: true });
    expect(lines).toEqual(['Map 34: made', 'Map 7: made, only to look at']);
    expect(made.map(({ number, sceneId }) => [number, sceneId])).toEqual([[34, expect.stringMatching(/^scene-/)], [7, expect.stringMatching(/^scene-/)]]);
    expect(made[0]).toMatchObject({ isFree: true });
    expect(made[1]?.isFree).toBeUndefined();
  });

  it('shows the tiles and sounds of a prepared map, and still knows where its rooms are', async () => {
    const file = `${'4'.repeat(64)}.svg`;
    mkdirSync(join(root, 'kept'));
    writeFileSync(join(root, 'kept', file), 'roof');
    const at = { col: 6, row: 7 };
    const map = row(34, {}, [{ c: [0, 250, 500, 250], kind: 'wall' }], { map: { columns: 10, rows: 10, rooms: [{ label: 'SECRET', middle: at, squares: [50, 50] }], ways: [] } });
    map.prepared!.scene.tiles = [{ file, x: 0, y: 0, width: 100, height: 100 }];
    const { sent } = await run([34], new Map([[34, map]]));
    expect(sent[0]?.args.map).toMatchObject({ tiles: [{ file: `${'2'.padStart(32, '0')}.svg`, width: 100 }] });
    expect(sent[1]?.args).toMatchObject({ at });
  });

  it('says by number why a map is not there, and goes on', async () => {
    const rows = new Map([
      [1, row(1, { isMap: false })], [2, row(2, { clean: false })], [3, row(3, { shown: null, prepared: null })], [4, row(4, { used: false })],
      [5, row(5, { prepared: null, shown: { ...row(5).shown!, use: undefined } as unknown as MapRow['shown'] })], [6, row(6)], [8, row(8)],
    ]);
    rmSync(join(root, 'book', `${hashOf(6)}.png`));
    const { lines, made } = await run([1, 2, 3, 4, 5, 6, 99, 8], rows);
    expect(lines).toEqual([
      expect.stringMatching(/^Map 1: left out.*not a map/), expect.stringMatching(/^Map 2: left out.*check/), expect.stringMatching(/^Map 3: left out.*held back/),
      expect.stringMatching(/^Map 4: left out.*folder/), expect.stringMatching(/^Map 5: left out.*earlier version/), expect.stringMatching(/^Map 6: left out.*picture/),
      expect.stringMatching(/^Map 99: left out.*no such number/), 'Map 8: made',
    ]);
    expect(made).toMatchObject([{ number: 1, reason: expect.stringMatching(/not a map/) }, {}, {}, {}, {}, {}, {}, { number: 8, isFree: true }]);
  });

  it('says of which prepared map one is another version', async () => {
    const prepared = row(2);
    const version: Row = { ...row(3, { prepared: null }), sameAs: 2 };
    const { lines } = await run([3, 2], new Map([[2, { ...prepared, prepared: { ...prepared.prepared!, also: [version.hash] } }], [3, version]]));
    expect(lines).toEqual(['Map 3: left out: it is the same as map 2, which is prepared', 'Map 2: made']);
  });

  it('keeps the scene when nobody can be put on it, and leaves one out that Foundry refuses', async () => {
    const rows = new Map([[1, row(1)], [2, row(2)]]);
    const { lines, made } = await run([1, 2], rows, (name, args) => (name === 'spawn' ? 'no room' : (args.map as MapScene).file.startsWith('0'.repeat(31) + '2') ? 'not today' : undefined));
    expect(lines).toEqual(['Map 1: made, but the test character could not be put on it: no room', 'Map 2: left out: not today']);
    expect(made).toMatchObject([{ number: 1, sceneId: expect.any(String), isFree: false }, { number: 2, reason: 'not today' }]);
  });
});
