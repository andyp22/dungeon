import { describe, expect, it } from 'vitest';
import { type Layout, LayoutProblem, type Segment, layOut } from './layout';
import { type Dungeon, dungeonSchema } from './spec';

type Given = Parameters<typeof dungeonSchema.parse>[0];
const parse = (given: Given) => dungeonSchema.parse(given);

const CRYPT = parse({
  rooms: [
    { key: 'hall', size: 'large', contents: ['pillars', 'stairs'], light: 'torches' },
    { key: 'guard', size: 'small', contents: ['table', 'crates'], light: 'dark' },
    { key: 'pool', size: 'large', shape: 'round', contents: ['water', 'rubble'], light: 'dark' },
    { key: 'shrine', size: 'medium', contents: ['altar'], light: 'torches' },
    { key: 'vault', size: 'small', contents: ['chest'], light: 'dark' },
  ],
  links: [
    { from: 'hall', to: 'guard' },
    { from: 'hall', to: 'pool', kind: 'open' },
    { from: 'pool', to: 'shrine' },
    { from: 'shrine', to: 'vault', kind: 'secret' },
    { from: 'guard', to: 'shrine', kind: 'locked' },
  ],
  entrance: 'hall',
});

const chain = (count: number, size: string) =>
  parse({
    rooms: Array.from({ length: count }, (_, i) => ({ key: `r${i}`, size })),
    links: Array.from({ length: count - 1 }, (_, i) => ({ from: `r${i}`, to: `r${i + 1}` })),
    entrance: 'r0',
  });

const STAR = parse({
  rooms: [{ key: 'hub', size: 'huge', shape: 'round' }, ...['n', 'e', 's', 'w'].map((key) => ({ key, size: 'medium', shape: 'round', contents: ['pillars'] }))],
  links: ['n', 'e', 's', 'w'].map((to) => ({ from: 'hub', to, kind: 'secret' })),
  entrance: 'hub',
});

const SPECS: [string, Dungeon][] = [['a crypt', CRYPT], ['a chain', chain(8, 'medium')], ['a star', STAR], ['one room', chain(1, 'small')]];
const SEEDS = Array.from({ length: 40 }, (_, i) => `seed-${i}`);

const key = (col: number, row: number) => `${col},${row}`;

/** The unit edges of walls and doors, as the two squares they are between. */
function blocked(segments: readonly Segment[]): Map<string, Segment['kind']> {
  const edges = new Map<string, Segment['kind']>();
  for (const { c: [x1, y1, x2, y2], kind } of segments) {
    expect([x1, y1, x2, y2].every(Number.isInteger)).toBe(true);
    expect(x1 === x2 || y1 === y2).toBe(true);
    for (let x = x1; x < x2; x++) edges.set(`${key(x, y1 - 1)}|${key(x, y1)}`, kind);
    for (let y = y1; y < y2; y++) edges.set(`${key(x1 - 1, y)}|${key(x1, y)}`, kind);
  }
  return edges;
}

/** Where one gets from a square, through everything but what `stops`. */
function walk(layout: Layout, from: { col: number; row: number }, stops: (kind: Segment['kind']) => boolean): Set<string> {
  const edges = blocked(layout.walls);
  const seen = new Set([key(from.col, from.row)]);
  const queue = [from];
  for (let square; (square = queue.pop());) {
    const { col, row } = square;
    for (const [c, r] of [[col + 1, row], [col - 1, row], [col, row + 1], [col, row - 1]] as const) {
      const edge = c < col || r < row ? `${key(c, r)}|${key(col, row)}` : `${key(col, row)}|${key(c, r)}`;
      const kind = edges.get(edge);
      if ((kind && stops(kind)) || seen.has(key(c, r))) continue;
      expect(c >= 0 && r >= 0 && c < layout.columns && r < layout.rows, 'the floor is closed in').toBe(true);
      seen.add(key(c, r));
      queue.push({ col: c, row: r });
    }
  }
  return seen;
}

const floorOf = (layout: Layout) => new Set([...layout.rooms, ...layout.corridors].flatMap(({ squares }) => squares.map(({ col, row }) => key(col, row))));

/** Which rooms are joined, told from the walls alone: by the passages that lead out of each. */
function joined(layout: Layout): string[] {
  const roomAt = new Map(layout.rooms.flatMap(({ key: room, squares }) => squares.map(({ col, row }) => [key(col, row), room] as const)));
  const passageAt = new Map(layout.corridors.flatMap(({ squares }, i) => squares.map(({ col, row }) => [key(col, row), i] as const)));
  const pairs = new Set<string>();
  const byPassage = new Map<number, Set<string>>();
  const edges = blocked(layout.walls);
  for (const [at, room] of roomAt) {
    const [col = 0, row = 0] = at.split(',').map(Number);
    for (const [c, r] of [[col + 1, row], [col - 1, row], [col, row + 1], [col, row - 1]] as const) {
      const edge = c < col || r < row ? `${key(c, r)}|${at}` : `${at}|${key(c, r)}`;
      if (edges.get(edge) === 'wall') continue;
      const other = roomAt.get(key(c, r));
      if (other && other !== room) pairs.add([room, other].sort().join('-'));
      const passage = passageAt.get(key(c, r));
      if (passage !== undefined) byPassage.set(passage, (byPassage.get(passage) ?? new Set()).add(room));
    }
  }
  for (const rooms of byPassage.values()) pairs.add([...rooms].sort().join('-'));
  return [...pairs].sort();
}

describe.each(SPECS)('the layout of %s', (_, spec) => {
  const layouts = SEEDS.map((seed) => layOut(spec, seed));

  it('fits in 40 by 40 squares', () => {
    for (const { columns, rows } of layouts) expect(Math.max(columns, rows)).toBeLessThanOrEqual(40);
  });

  it('has every room, none on another and none on a passage', () => {
    for (const layout of layouts) {
      expect(layout.rooms.map((room) => room.key)).toEqual(spec.rooms.map((room) => room.key));
      const squares = [...layout.rooms, ...layout.corridors].flatMap((part) => part.squares);
      expect(floorOf(layout).size).toBe(squares.length);
    }
  });

  it('has walls that close in all floor, with every room reached from the start', () => {
    for (const layout of layouts) {
      const reached = walk(layout, layout.start, (kind) => kind === 'wall');
      expect([...reached].sort()).toEqual([...floorOf(layout)].sort());
    }
  });

  it('joins the rooms that were linked, and no others', () => {
    const links = spec.links.map(({ from, to }) => [from, to].sort().join('-')).sort();
    for (const layout of layouts) expect(joined(layout)).toEqual(links);
  });

  it('puts things on floor, one to a square, and none where one goes through', () => {
    for (const layout of layouts) {
      const edges = blocked(layout.walls);
      const openings = new Set<string>();
      // The squares on both sides of where a passage opens into a room.
      for (const { squares } of layout.corridors) {
        for (const { col, row } of squares) {
          for (const [c, r] of [[col + 1, row], [col - 1, row], [col, row + 1], [col, row - 1]] as const) {
            const edge = c < col || r < row ? `${key(c, r)}|${key(col, row)}` : `${key(col, row)}|${key(c, r)}`;
            if (edges.get(edge) !== 'wall') openings.add(key(c, r));
          }
        }
      }
      for (const edge of [...edges].filter(([, kind]) => kind !== 'wall')) for (const square of edge[0].split('|')) openings.add(square);
      const taken = layout.props.flatMap(({ col, row, width, height }) =>
        Array.from({ length: width * height }, (_, i) => key(col + (i % width), row + Math.floor(i / width))));
      expect(new Set(taken).size).toBe(taken.length);
      for (const square of taken) {
        expect(floorOf(layout).has(square)).toBe(true);
        expect(openings.has(square)).toBe(false);
      }
      expect(taken).not.toContain(key(layout.start.col, layout.start.row));
    }
  });

  it('is the same for the same seed', () => {
    expect(layOut(spec, 'again')).toEqual(layOut(spec, 'again'));
  });
});

describe('a layout', () => {
  it('differs with the seed', () => {
    expect(layOut(CRYPT, 'one')).not.toEqual(layOut(CRYPT, 'two'));
  });

  it('has the doors that were asked for, on the side of the room the link is from', () => {
    for (const seed of SEEDS) {
      const layout = layOut(CRYPT, seed);
      const kinds = layout.doors.map(({ link, kind }) => `${link}:${kind}`);
      expect(kinds).toContain('0:door');
      expect(kinds).toContain('4:locked');
      expect(kinds).toContain('3:secret');
      expect(kinds.filter((kind) => kind.startsWith('1:'))).toEqual([]);
      // Every way to the vault is secret.
      const vault = layout.rooms.find((room) => room.key === 'vault')?.squares ?? [];
      const found = walk(layout, layout.start, (kind) => kind === 'wall' || kind === 'secret');
      expect(vault.some(({ col, row }) => found.has(key(col, row)))).toBe(false);
    }
  });

  it('has pillars, water and torches where they were asked for', () => {
    const layout = layOut(CRYPT, 'seed');
    const kinds = (room: string) => new Set(layout.props.filter((prop) => prop.room === room).map((prop) => prop.kind));
    expect(kinds('hall')).toEqual(new Set(['pillar', 'stairs']));
    expect(kinds('pool')).toEqual(new Set(['water', 'rubble']));
    expect(kinds('vault')).toEqual(new Set(['chest']));
    expect(new Set(layout.torches.map((torch) => torch.room))).toEqual(new Set(['hall', 'shrine']));
  });

  it('has no torch over a thing, and no pillars side by side', () => {
    for (const seed of SEEDS) {
      const layout = layOut(CRYPT, seed);
      const taken = new Set(layout.props.flatMap(({ col, row, width, height }) =>
        Array.from({ length: width * height }, (_, i) => key(col + (i % width), row + Math.floor(i / width)))));
      for (const { col, row } of layout.torches) expect(taken.has(key(col, row))).toBe(false);
      const pillars = layout.props.filter(({ kind }) => kind === 'pillar');
      for (const a of pillars) {
        expect(pillars.filter((b) => Math.abs(a.col - b.col) + Math.abs(a.row - b.row) === 1)).toEqual([]);
      }
    }
  });

  it('has water in a pool without thin arms', () => {
    for (const seed of SEEDS) {
      const water = layOut(CRYPT, seed).props.filter(({ kind }) => kind === 'water');
      const beside = water.map((a) => water.filter((b) => Math.abs(a.col - b.col) + Math.abs(a.row - b.row) === 1).length);
      // At most the last square to join hangs on by one side.
      expect(beside.filter((count) => count < 2).length).toBeLessThanOrEqual(1);
    }
  });

  it('keeps to its size limit, however far round a passage has to go', () => {
    const rooms = Array.from({ length: 7 }, (_, i) => ({ key: `r${i}`, size: 'small' }));
    const links = [[0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [4, 6], [5, 6], [3, 4], [1, 6]].map(([a, b]) => ({ from: `r${a}`, to: `r${b}` }));
    const loops = parse({ rooms, links, entrance: 'r0' });
    let made = 0;
    for (const limit of [18, 20, 22, 24, 26]) {
      for (let i = 0; i < 60; i++) {
        let layout: Layout;
        try {
          layout = layOut(loops, `limit-${i}`, limit);
        } catch (error) {
          expect(error).toBeInstanceOf(LayoutProblem);
          continue;
        }
        made++;
        expect(Math.max(layout.columns, layout.rows)).toBeLessThanOrEqual(limit);
      }
    }
    expect(made).toBeGreaterThan(50);
  });

  const PACKED = parse({
    rooms: [{ key: 'a', size: 'small', contents: ['chest', 'crates', 'rubble', 'water', 'table', 'altar'] }],
    links: [],
    entrance: 'a',
  });

  it('has a torch in every room that is to have them, however full, and a square to stand on', () => {
    for (let i = 0; i < 300; i++) {
      const layout = layOut(PACKED, `packed-${i}`);
      expect(layout.torches.length).toBeGreaterThan(0);
      const covered = layout.props.reduce((sum, { width, height }) => sum + width * height, 0);
      expect(covered).toBeLessThan(layout.rooms[0]?.squares.length ?? 0);
    }
  });

  it.each(['rectangle', 'round'])('has pillars in every large %s room that asked for them', (shape) => {
    for (const size of ['large', 'huge']) {
      const hall = parse({ rooms: [{ key: 'a', size, shape, contents: ['pillars'] }], links: [], entrance: 'a' });
      for (const seed of SEEDS) expect(layOut(hall, seed).props.length).toBeGreaterThan(0);
    }
  });

  it('that cannot be made says so', () => {
    expect(() => layOut(chain(20, 'huge'), 'seed')).toThrow(LayoutProblem);
    expect(() => layOut(chain(20, 'huge'), 'seed')).toThrow(/smaller|fewer/);
  });
});
