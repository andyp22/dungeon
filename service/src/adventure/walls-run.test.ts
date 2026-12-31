import { type Canvas, createCanvas } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import type { DmProvider } from '../dm/providers/types';
import { createFakeProvider } from '../dm/providers/fake';
import type { FloorPlan } from './floor-plan';
import { NO_MARKS, ROOM_MAP, testFloorPlan, testRooms, testRow } from './test-map';
import type { MapRow, Squares } from './versions';
import { createWalls, whyNotFrom } from './walls-run';

const PLAN: FloorPlan = { inside: false, rooms: [], doors: [] };
const SHOWN = { file: 'x', columns: 14, rows: 11, feet: 5, crop: [0, 0] as [number, number], use: 'play' as const };
/** Of the picture that `testRooms` makes. */
const DRAWN = { columns: ROOM_MAP.columns, rows: ROOM_MAP.rows, crop: [0, 0] as [number, number] };
/** A map that players may see, with rooms on it. */
const map = (hash: string, more: Partial<MapRow> = {}) => testRow(hash, { description: 'Rooms', print: 'ADJkljJk', clean: true, shown: SHOWN, ...more });
const MARKED: Partial<MapRow> = { clean: false, shown: null, marks: [{ ...NO_MARKS, circles: [{ x: 1, y: 1, radius: 1 }] }] };

/** Pictures whose names begin with the same letter are the same map. `broken` cannot be compared with any other. */
function setUp(maps: MapRow[], { there = maps.map(({ hash }) => hash), pdf = [], broken = [], same = (a, b) => a[0] === b[0], stop = new AbortController(), refused = new Set(), solid = new Set(), given = new Map(), squares = () => SHOWN, plain = () => createCanvas(100, 80), numbers = new Map() }: { stop?: AbortController; refused?: Set<string>; solid?: Set<string>; given?: Map<string, string>; squares?: (row: MapRow) => Squares | undefined; plain?: () => Canvas; numbers?: Map<string, number>; there?: string[]; pdf?: string[]; broken?: string[]; same?: (a: string, b: string, isBesideGrid?: boolean) => boolean } = {}) {
  const rows = new Map(maps.map((row) => [row.hash, row]));
  const found = new Map([...there.map((hash) => ({ hash })), ...pdf.map((hash) => ({ hash, at: {} }))].map((picture, i) => [picture.hash, { ...picture, number: i + 1, path: 'x' }]));
  const provider: DmProvider = createFakeProvider(Array.from({ length: 9 }, () => [{ tool: 'record_plan', input: PLAN }]));
  const failed = vi.fn();
  const keep = (row: MapRow) => {
    rows.set(row.hash, row);
    return Promise.resolve();
  };
  const log = vi.fn();
  const walls = createWalls({
    rows, found, failed, log, save: keep, link: keep,
    keepWalls: (row, made) => {
      const shown = { ...row.shown! };
      if (made) shown.walls = made;
      else delete shown.walls;
      return keep({ ...row, shown });
    },
    plain: () => Promise.resolve(plain()),
    comparer: (picture) => (broken.includes(picture.hash) ? Promise.reject(new Error('x')) : Promise.resolve((other, isBesideGrid) => (broken.includes(other.hash) ? Promise.reject(new Error('x')) : Promise.resolve(same(picture.hash, other.hash, isBesideGrid))))),
    isShown: (row) => row.used && row.isMap && row.clean && row.shown !== null,
    squares,
    drawn: () => DRAWN,
    numberOf: (hash) => numbers.get(hash),
    versions: (row) => [row],
    isRefused: (hash) => refused.has(hash),
    isSolid: (hash) => solid.has(hash),
    givenBy: (hash) => given.get(hash),
    pixels: (row) => row.hash,
    asking: () => ({ provider, model: 'm', signal: new AbortController().signal, recordUsage: () => {} }),
    signal: stop.signal,
  });
  const open = async () => (await walls.places(true)).map(({ picture, shown }) => [picture.hash, ...shown]);
  return { walls, rows, failed, log, open, planOf: (hash: string) => rows.get(hash)?.planOf };
}

describe('which maps are asked about', () => {
  it('are those that nothing is known of, each once, with all of its versions', async () => {
    const { open } = setUp([map('a1'), map('a2'), map('a3', MARKED), map('b1'), map('b2')], { pdf: ['b0'] });
    // First what has marks, then a picture in a PDF that nobody looked at.
    expect(await open()).toEqual([['a3', 'a1', 'a2'], ['b0', 'b1', 'b2']]);
  });

  it('are not those that an answer serves, which is known from then on', async () => {
    const { open, planOf } = setUp([map('a1'), map('a2', { floorPlan: PLAN }), map('b1')]);
    expect(await open()).toEqual([['b1', 'b1']]);
    expect(planOf('a1')).toBe('a2');
  });

  it('are not versions of an answer whose picture is not there now', async () => {
    const { open } = setUp([map('a1', { planOf: 'a2' }), map('a2', { floorPlan: PLAN, used: false })], { there: ['a1'] });
    expect(await open()).toEqual([]);
  });

  it('are none that may be a version of one that is not there, unless another version tells', async () => {
    const absent = map('a2', { floorPlan: PLAN, used: false });
    const { open, planOf, log } = setUp([map('a1'), absent, map('b1', { width: 500 })], { there: ['a1', 'b1'] });
    expect(await open()).toEqual([['b1', 'b1']]);
    expect(planOf('a1')).toBeNull();
    expect(log.mock.calls.join()).toMatch(/1 map was left out/);
    const other = setUp([map('a1'), absent, map('a3', { planOf: 'a2' })], { there: ['a1', 'a3'] });
    expect(await other.open()).toEqual([]);
    expect(other.planOf('a1')).toBe('a2');
  });

  it('are none that could not be compared with an answer, but all others', async () => {
    const answered = map('a2', { floorPlan: PLAN });
    // The answer cannot be read, or the version.
    for (const broken of ['a2', 'a1']) {
      const { open, failed, planOf } = setUp([map('a1'), answered, map('b1', { width: 500 }), map('a3', { planOf: 'a2' }), map('c1', { floorPlan: PLAN, width: 500 })], { broken: [broken] });
      expect(await open()).toEqual([['b1', 'b1']]);
      expect(planOf('a1')).toBe(broken === 'a2' ? 'a2' : null);
      expect(failed).toHaveBeenCalledOnce();
    }
  });

  it('are left out alone if one cannot be compared with the others that are asked about', async () => {
    const { open } = setUp([map('a1', MARKED), map('a2'), map('a3'), map('a4')], { broken: ['a3'] });
    expect(await open()).toEqual([['a1', 'a2', 'a4']]);
  });

  it('are one also if two of them only match by a third', async () => {
    const pairs = ['a1a2', 'a2a3'];
    const same = (a: string, b: string) => pairs.includes(a + b) || pairs.includes(b + a);
    expect(await setUp([map('a1', { width: 1_001 }), map('a2'), map('a3')], { same }).open()).toEqual([['a1', 'a1', 'a2', 'a3']]);
  });

  it('keep each answer with a version of their own', async () => {
    // The picture in the PDF is only like the first, and the second is like that alone.
    const same = (a: string, b: string) => [a, b].sort().join('') === 'a1p0';
    const { walls, rows, planOf } = setUp([map('a1'), map('b1')], { pdf: ['p0', 'q0'], same });
    const places = await walls.places(true);
    expect(places.map(({ kept }) => kept)).toEqual(['a1', 'b1']);
    expect(await walls.ask(places)).toBeUndefined();
    expect([...rows.values()].map(({ floorPlan }) => floorPlan)).toEqual([PLAN, PLAN]);
    expect([planOf('a1'), planOf('b1')]).toEqual([null, null]);
  });
});

describe('a map that a person wants without walls', () => {
  it('is never asked about, nor is a version of it, under any picture', async () => {
    const pictures = { pdf: ['a0', 'c0'] };
    const maps = () => [map('a1'), map('a2', MARKED), map('b1'), map('c1')];
    expect(await setUp(maps(), { ...pictures, refused: new Set(['a1']) }).open()).toEqual([['c0', 'c1'], ['b1', 'b1']]);
    // Also if it is one that is not shown, or that nobody looked at.
    expect(await setUp(maps(), { ...pictures, refused: new Set(['a2', 'c0']) }).open()).toEqual([['b1', 'b1']]);
  });

  it('has none, with all versions that share its answer, until it is wanted again', async () => {
    const refused = new Set(['a2']);
    const run = setUp([map('a1', { floorPlan: PLAN }), map('a2'), map('a3'), map('b1', { floorPlan: PLAN })], { refused });
    const make = async () => {
      await run.walls.places(false);
      await run.walls.make();
      return [...run.rows.values()].filter(({ shown }) => shown?.walls).map(({ hash }) => hash);
    };
    expect(await make()).toEqual(['b1']);
    run.walls.report();
    expect(run.log.mock.calls.at(-1)?.[0]).toMatch(/3 are shown without by hand\./);
    refused.clear();
    expect(await make()).toEqual(['a1', 'a2', 'a3', 'b1']);
    refused.add('a1');
    expect(await make()).toEqual(['b1']);
    expect(run.rows.get('a1')?.floorPlan).toEqual(PLAN);
  });
});

describe('a map that a person wants without walls, by a version that is not shown now', () => {
  const walls = { of: 'a1', from: 'x', problem: 'leaks' as const };
  const answered = () => map('a1', { floorPlan: PLAN, shown: { ...SHOWN, walls } });
  const wallsAfter = async (run: ReturnType<typeof setUp>) => {
    await run.walls.places(false);
    await run.walls.make();
    return run.rows.get('a1')?.shown?.walls;
  };

  it('has none though the answer is kept with the version that is shown', async () => {
    const run = setUp([answered(), map('a2', MARKED)], { refused: new Set(['a2']) });
    expect(await wallsAfter(run)).toBeUndefined();
    expect(run.planOf('a2')).toBe('a1');
    // Also if it is a picture in a PDF that nobody looked at.
    expect(await wallsAfter(setUp([answered()], { pdf: ['a0'], refused: new Set(['a0']) }))).toBeUndefined();
    expect(await wallsAfter(setUp([answered()], { pdf: ['b0'], refused: new Set(['b0']) }))).toBeDefined();
  });

  it.each<[string, object]>([['is not in this run', { there: ['a1', 'b1'] }], ['cannot be read', { broken: ['a2'] }]])('is not asked about when that %s, and is counted', async (_case, how) => {
    const { open, log } = setUp([map('a1'), map('a2', MARKED), map('b1', { width: 500 })], { ...how, refused: new Set(['a2']) });
    expect(await open()).toEqual([['b1', 'b1']]);
    expect(log.mock.calls.join()).toMatch(/1 map was left out/);
  });

  it('keeps the walls it has when that cannot be told', async () => {
    for (const how of [{ there: ['a1'] }, { broken: ['a2'] }]) expect(await wallsAfter(setUp([answered(), map('a2', MARKED)], { ...how, refused: new Set(['a2']) }))).toBeDefined();
  });
});

describe('the walls that are there', () => {
  const walls = { of: 'a2', from: 'x', problem: 'leaks' as const };
  const shown = { ...SHOWN, walls };

  it('stay when nothing can be told of them now', async () => {
    const maps = [map('a1', { planOf: 'a2', shown }), map('a2', { floorPlan: PLAN, used: false }), map('b1', { shown: { ...SHOWN, walls: { ...walls, of: 'b2' } } }), map('b2', { floorPlan: PLAN })];
    const run = setUp(maps, { there: ['a1', 'b1', 'b2'], broken: ['b2'] });
    await run.walls.places(false);
    await run.walls.make();
    expect(run.rows.get('a1')?.shown?.walls).toEqual(walls);
    expect(run.rows.get('b1')?.shown?.walls).toMatchObject({ from: 'x' });
  });

  it('stay when the run is stopped while maps are compared', async () => {
    const stop = new AbortController();
    const same = (a: string, b: string) => {
      stop.abort();
      return a[0] === b[0];
    };
    // Nothing is known of the second yet, and its answer is still to be found.
    const run = setUp([map('a1', { floorPlan: PLAN }), map('b1', { shown: { ...SHOWN, walls: { ...walls, of: 'b2' } } }), map('c1', { shown }), map('b2', { floorPlan: PLAN })], { stop, same });
    await run.walls.places(false);
    await run.walls.make();
    expect(run.rows.get('b1')?.shown?.walls).toBeDefined();
    expect(run.rows.get('c1')?.shown?.walls).toEqual(walls);
  });

  it('go when their answer is gone, and are made anew when it is another', async () => {
    const run = setUp([map('a1', { planOf: 'a2', shown }), map('a2'), map('b1', { planOf: 'b2', shown }), map('b2', { floorPlan: PLAN })]);
    await run.walls.places(false);
    await run.walls.make();
    expect(run.rows.get('a1')?.shown).toEqual(SHOWN);
    expect(run.rows.get('b1')?.shown?.walls).toMatchObject({ of: 'b2', problem: 'no inside' });
  });
});

describe('the walls of a map', () => {
  const size = { width: ROOM_MAP.columns * ROOM_MAP.size, height: ROOM_MAP.rows * ROOM_MAP.size };
  const shown = { ...SHOWN, columns: ROOM_MAP.columns, rows: ROOM_MAP.rows };
  const room: [number, number, number, number] = [4, 4, 12, 9];
  const drawing = () => testRooms({ rooms: [room], rock: '#7a8a5a', ground: '#4a2a1a' });
  const rooms = testFloorPlan([{ box: room }]);
  const made = async (run: ReturnType<typeof setUp>) => {
    await run.walls.places(false);
    await run.walls.make();
    return (hash: string) => run.rows.get(hash)?.shown?.walls;
  };
  /** The furthest to the right that a wall goes. */
  const right = (walls: ReturnType<Awaited<ReturnType<typeof made>>>) => Math.max(...(walls && 'lines' in walls ? walls.lines.flatMap(([a, , c]) => [a, c]) : []));

  it('are in the squares it has in Foundry, though they are made in those that are drawn', async () => {
    const maps = [map('a1', { ...size, floorPlan: rooms, shown }), map('a2', { ...size, shown: { ...shown, columns: 48, rows: 30 } })];
    const of = await made(setUp(maps, { plain: drawing, squares: (row) => ({ ...row.shown!, use: 'play' }) }));
    expect(right(of('a1'))).toBeCloseTo(12, 0);
    expect(right(of('a2'))).toBeCloseTo(24, 0);
  });

  it('are not made of one that is only to look at, and go when it becomes that', async () => {
    const walls = { of: 'a1', from: 'x', problem: 'leaks' as const };
    const run = setUp([map('a1', { ...size, floorPlan: rooms, shown: { ...shown, walls } })], { plain: drawing, squares: () => ({ ...shown, use: 'picture' }) });
    expect((await made(run))('a1')).toBeUndefined();
    expect(await setUp([map('a1')], { squares: () => ({ ...SHOWN, use: 'picture' }) }).open()).toEqual([]);
  });

  it('are solid blocks where a person says so of any version, and are made again when that changes', async () => {
    const solid = new Set<string>();
    const run = setUp([map('a1', { ...size, floorPlan: rooms, shown }), map('a2', { ...size, ...MARKED })], { plain: drawing, solid });
    expect((await made(run))('a1')).not.toHaveProperty('solid');
    solid.add('a2');
    expect((await made(run))('a1')).toMatchObject({ solid: true });
    run.walls.report();
    expect(run.log.mock.calls.at(-1)?.[0]).toMatch(/1 of them has buildings that are solid\./);
    solid.clear();
    expect((await made(run))('a1')).not.toHaveProperty('solid');
  });

  it('are those of an answer with rooms, when the one it has says that there are none and the maps differ by a grid only', async () => {
    const same = (a: string, b: string, isBesideGrid?: boolean) => a === b || (isBesideGrid === true && a[0] === b[0]);
    const maps = [map('a1', { ...size, floorPlan: PLAN, shown }), map('a2', { ...size, floorPlan: rooms, shown }), map('a3', { ...size, planOf: 'a1', shown }), map('b1', { ...size, floorPlan: PLAN, shown }), map('b2', { ...size, floorPlan: PLAN, shown })];
    const run = setUp(maps, { plain: drawing, same });
    const of = await made(run);
    for (const hash of ['a1', 'a2', 'a3']) expect(of(hash)).toMatchObject({ of: 'a2', lines: expect.any(Array) as unknown });
    for (const hash of ['b1', 'b2']) expect(of(hash)).toMatchObject({ problem: 'no inside' });
    // The answer that was paid for is kept.
    expect(run.rows.get('a1')).toMatchObject({ floorPlan: PLAN, planOf: 'a2' });
  });

  describe('that a person gives those of another picture', () => {
    const other = testFloorPlan([{ box: [4, 4, 8, 9] }]);
    const maps = () => [map('a1', { ...size, floorPlan: other, shown }), map('a2', { ...size, planOf: 'a1', shown }), map('b1', { ...size, floorPlan: rooms, shown }), map('b2', { ...size, shown })];

    it('are made of that answer, in its own squares, and are its own again without the entry', async () => {
      const given = new Map([['a1', 'b1']]);
      const [first, ...rest] = maps();
      const run = setUp([{ ...first!, shown: { ...shown, columns: 48, rows: 30 } }, ...rest], { plain: drawing, given });
      const of = await made(run);
      expect(of('a1')).toMatchObject({ of: 'b1' });
      expect(right(of('a1'))).toBeCloseTo(24, 0);
      // Its own answer stays, and still serves its other versions.
      expect(of('a2')).toMatchObject({ of: 'a1' });
      expect(run.rows.get('a1')).toMatchObject({ floorPlan: other, planOf: null });
      given.clear();
      await made(run);
      expect(of('a1')).toMatchObject({ of: 'a1' });
    });

    it('do not make a map that is the same as this one take that answer for good', async () => {
      const run = setUp([map('b1', { ...size, floorPlan: rooms, shown }), ...maps().slice(0, 1), map('a3', { ...size, shown })], { plain: drawing, given: new Map([['a1', 'b1']]) });
      await made(run);
      expect(run.planOf('a3')).toBe('a1');
    });

    it('are not asked about', async () => {
      const run = setUp([map('a1'), map('b1', { floorPlan: rooms })], { given: new Map([['a1', 'b1']]) });
      expect(await run.open()).toEqual([]);
      expect(run.planOf('a1')).toBeNull();
    });

    it('are none where a person wants none on any version', async () => {
      for (const refused of ['a2', 'b2']) expect((await made(setUp(maps(), { plain: drawing, given: new Map([['a1', 'b1']]), refused: new Set([refused]) })))('a1')).toBeUndefined();
    });

    it('stay what they are while that picture is not in the run, which is said by number', async () => {
      const walls = { of: 'a1', from: 'x', problem: 'leaks' as const };
      const run = setUp([map('a1', { ...size, floorPlan: other, shown: { ...shown, walls } }), map('b1', { ...size, floorPlan: rooms })], { there: ['a1'], plain: drawing, given: new Map([['a1', 'b1']]), numbers: new Map([['a1', 7], ['b1', 12]]) });
      expect((await made(run))('a1')).toEqual(walls);
      expect(run.log.mock.calls.flat().join()).toMatch(/number 7 .*number 12, .*not in this run/);
    });

    it('are refused where they cannot be right', () => {
      const [one, answered] = [map('a1', { width: 1_000, height: 800 }), map('b1', { width: 505, height: 400, floorPlan: rooms })];
      expect(whyNotFrom(one, answered)).toBeUndefined();
      expect(whyNotFrom(one, { ...answered, width: 506 })).toMatch(/shape/);
      expect(whyNotFrom(one, { ...answered, floorPlan: null })).toMatch(/no answer/);
      expect(whyNotFrom(one, undefined)).toMatch(/no answer/);
      expect(whyNotFrom({ ...one, floorPlan: rooms }, { ...one, floorPlan: rooms })).toMatch(/itself/);
    });
  });

  it('are said by number where most rooms are closed off, as a person may see that those are roofs', () => {
    const walls = { of: 'a1', from: 'x', problem: 'cut off' as const };
    const run = setUp([map('a1', { floorPlan: rooms, shown: { ...shown, walls } }), map('b1', { floorPlan: rooms, shown: { ...shown, walls } })], { numbers: new Map([['a1', 7], ['b1', 12]]) });
    run.walls.report();
    expect(run.log.mock.calls.flat().join('\n')).toMatch(/2 with most rooms closed off[^]*numbers 7, 12/);
  });
});
