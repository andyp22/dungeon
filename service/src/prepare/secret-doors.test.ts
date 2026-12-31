import { type WallPlace, withoutGaps } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import type { KnownOfMap } from '../maps/book-walls';
import { type DrawnWall, hideSecretDoors } from './secret-doors';

interface Drawn extends DrawnWall {
  sound: number;
}
const NORMAL = { move: 20, sight: 20, sound: 20, dir: 0, door: 0, ds: 0 } as const;
const wall = (c: WallPlace, more: Partial<Drawn> = {}): Drawn => ({ ...NORMAL, c, ...more });
const secret = (c: WallPlace, more: Partial<Drawn> = {}) => wall(c, { door: 2, ...more });
const hide = (walls: Drawn[]) => hideSecretDoors(walls, { gridSize: 100, columns: 10, rows: 10, normal: NORMAL });
const places = (walls: readonly Drawn[]) => walls.map(({ c }) => c);

/** What the module makes of the walls when a door is found, without the door. */
const opened = (walls: readonly Drawn[], { open, add }: KnownOfMap['secretDoors'][number]) => [...walls.flatMap((each) => (each.door ? undefined : withoutGaps(each.c, open, 2)) ?? [each.c]), ...add];
const sorted = (all: readonly WallPlace[]) => [...all].sort((a, b) => a.join().localeCompare(b.join()));

describe('a secret door', () => {
  it('is joined with the wall on both sides of it, and opens to what was drawn', () => {
    const { walls, secretDoors } = hide([wall([0, 100, 300, 100]), secret([400, 100, 300, 100]), wall([400, 100, 900, 100]), wall([900, 100, 900, 500])]);
    expect(walls).toEqual([wall([0, 100, 900, 100]), wall([900, 100, 900, 500])]);
    expect(secretDoors).toEqual([{ open: [[300, 100, 400, 100]], add: [], door: [300, 100, 400, 100], at: { col: 3, row: 1 }, locked: false }]);
    expect(sorted(opened(walls, secretDoors[0]!))).toEqual(sorted([[0, 100, 300, 100], [400, 100, 900, 100], [900, 100, 900, 500]]));
  });

  it('says if it is locked, and is never sent as open', () => {
    expect(hide([secret([0, 0, 100, 0], { ds: 2 })]).secretDoors[0]!.locked).toBe(true);
    expect(hide([secret([0, 0, 100, 0], { ds: 1 })])).toMatchObject({ walls: [wall([0, 0, 100, 0])], secretDoors: [{ locked: false }] });
  });

  it('is by a square of the map, at its edge too', () => {
    expect(hide([secret([1_000, 300, 1_000, 400])]).secretDoors[0]!.at).toEqual({ col: 9, row: 3 });
    expect(hide([secret([300, 1_000, 400, 1_000])]).secretDoors[0]!.at).toEqual({ col: 3, row: 9 });
  });

  it('is a plain wall where nothing lies in line, and in the corner of a room', () => {
    const { walls } = hide([wall([300, 0, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 400, 0])]);
    expect(walls).toEqual([wall([300, 0, 300, 100]), wall([300, 100, 400, 100]), wall([400, 0, 400, 100])]);
  });

  it('leaves the joint where another wall ends at it, as that would end at the middle of a wall', () => {
    const { walls } = hide([wall([0, 100, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 900, 100]), wall([300, 100, 300, 500])]);
    expect(places(walls)).toEqual([[0, 100, 300, 100], [300, 100, 300, 500], [300, 100, 900, 100]]);
  });

  it('takes the settings of the wall that it lies in, or else those of a normal wall', () => {
    const beside = { sound: 0 };
    expect(hide([wall([0, 0, 300, 0], beside), secret([300, 0, 400, 0])]).walls).toEqual([wall([0, 0, 400, 0], beside)]);
    expect(hide([wall([300, 0, 300, 200], beside), secret([300, 0, 400, 0], { sound: 5 })]).walls).toContainEqual(wall([300, 0, 400, 0], beside));
    expect(hide([secret([300, 0, 400, 0], { sound: 5 })]).walls).toEqual([wall([300, 0, 400, 0])]);
    // A window would let the players look through.
    const window = { sight: 0 };
    expect(hide([wall([0, 0, 300, 0], window), secret([300, 0, 400, 0]), wall([400, 0, 500, 0], window)]).walls).toEqual([wall([0, 0, 300, 0], window), wall([300, 0, 400, 0]), wall([400, 0, 500, 0], window)]);
  });

  it('is not joined with a wall of other settings on its other side, nor with a door', () => {
    const { walls } = hide([wall([0, 0, 300, 0]), secret([300, 0, 400, 0]), wall([400, 0, 500, 0], { sight: 0 })]);
    expect(places(walls)).toEqual([[0, 0, 400, 0], [400, 0, 500, 0]]);
    expect(hide([wall([0, 0, 300, 0], { door: 1 }), secret([300, 0, 400, 0])]).walls).toEqual([wall([0, 0, 300, 0], { door: 1 }), wall([300, 0, 400, 0])]);
  });

  it('may lie next to another one in the same wall, and each opens by itself', () => {
    const drawn = [wall([0, 0, 300, 0]), secret([300, 0, 400, 0]), secret([400, 0, 500, 0]), wall([500, 0, 900, 0])];
    const { walls, secretDoors } = hide(drawn);
    expect(places(walls)).toEqual([[0, 0, 900, 0]]);
    expect(sorted(opened(walls, secretDoors[0]!))).toEqual(sorted([[0, 0, 300, 0], [400, 0, 900, 0]]));
    const both = opened(walls, secretDoors[0]!).flatMap((c) => withoutGaps(c, secretDoors[1]!.open, 2) ?? [c]);
    expect(sorted(both)).toEqual(sorted([[0, 0, 300, 0], [500, 0, 900, 0]]));
  });

  it('may be drawn over a wall that goes on under it, and that wall then opens', () => {
    const { walls, secretDoors } = hide([wall([0, 0, 900, 0]), secret([300, 0, 400, 0])]);
    expect(places(walls)).toEqual([[0, 0, 900, 0]]);
    expect(sorted(opened(walls, secretDoors[0]!))).toEqual(sorted([[0, 0, 300, 0], [400, 0, 900, 0]]));
  });

  it('is joined on a slanted wall, where the ends were rounded', () => {
    const { walls, secretDoors } = hide([wall([0, 0, 200, 100]), secret([200, 100, 301, 150]), wall([302, 150, 600, 300])]);
    expect(places(walls)).toEqual([[0, 0, 600, 300]]);
    expect(sorted(opened(walls, secretDoors[0]!))).toEqual(sorted([[0, 0, 200, 100], [301, 150, 600, 300]]));
  });

  it('opens to what was drawn at any slant', () => {
    for (let i = 0; i < 360; i++) {
      const point = (far: number): [number, number] => [Math.round(5_000 + far * Math.cos((i * Math.PI) / 180)), Math.round(5_000 + far * Math.sin((i * Math.PI) / 180))];
      const drawn = [wall([...point(0), ...point(270)]), secret([...point(270), ...point(340)]), wall([...point(340), ...point(1_300)])];
      const { walls, secretDoors } = hide(drawn);
      expect(walls).toHaveLength(1);
      expect(sorted(opened(walls, secretDoors[0]!))).toEqual(sorted(places(hide([drawn[0]!]).walls).concat(places(hide([drawn[2]!]).walls))));
    }
  });

  it('is joined with all of both walls where these are a pixel off upright', () => {
    const drawn = [wall([601, 350, 600, 400]), secret([600, 400, 600, 500]), wall([600, 500, 600, 800])];
    const { walls, secretDoors } = hide(drawn);
    expect(places(walls)).toEqual([[600, 800, 601, 350]]);
    expect(sorted(opened(walls, secretDoors[0]!).map(([a, b, c, d]): WallPlace => (b < d ? [a, b, c, d] : [c, d, a, b])))).toEqual(sorted([[601, 350, 600, 400], [600, 500, 600, 800]]));
  });

  it('never takes a wall away, however short the walls beside it are and wherever their ends were rounded to', () => {
    const offs = [-1, 0, 1];
    /** From the nearest place on any of the walls. */
    const farFrom = (all: readonly WallPlace[], x: number, y: number) => Math.min(...all.map(([x1, y1, x2, y2]) => {
      const [dx, dy] = [x2 - x1, y2 - y1];
      const along = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - x1 - along * dx, y - y1 - along * dy);
    }));
    let worst = 0;
    for (const [ux, uy] of [[0, 1], [1, 0], [0.6, 0.8], [0.6, -0.8], [0.02, 1], [1, -0.02]] as const) {
      for (const short of [3, 20, 50, 130]) for (const a of offs) for (const b of offs) for (const c of offs) for (const d of offs) {
        const point = (far: number, off: number) => [Math.round(400 + far * ux - off * uy), Math.round(400 + far * uy + off * ux)] as const;
        const drawn = [wall([...point(-short, a), ...point(0, b)]), secret([...point(0, 0), ...point(100, 0)]), wall([...point(100, c), ...point(100 + short, d)])];
        const { walls, secretDoors } = hide(drawn);
        const after = opened(walls, secretDoors[0]!);
        for (const { c: [x1, y1, x2, y2], door } of drawn) for (const t of [0, 0.25, 0.5, 0.75, 1]) {
          const [x, y] = [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
          worst = Math.max(worst, farFrom(places(walls), x, y), door ? 0 : farFrom(after, x, y));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(2);
  });

  it('is not joined with one that turns away', () => {
    expect(places(hide([wall([0, 0, 300, 0]), secret([300, 0, 400, 10])]).walls)).toEqual([[0, 0, 300, 0], [300, 0, 400, 10]]);
  });
});

describe('a secret door that is not drawn well', () => {
  const said = (walls: Drawn[]) => { const { loose, shut } = hide(walls); return { loose, shut }; };
  const AT = { col: 3, row: 1 };

  it.each<[string, Drawn[]]>([
    ['in its wall', [wall([0, 100, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 900, 100])]],
    ['over a wall', [wall([0, 100, 900, 100]), secret([300, 100, 400, 100])]],
    ['in the corner of a room', [wall([300, 0, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 400, 0])]],
    ['where a wall is round', [wall([240, 50, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 460, 50])]],
    ['at the middle of another wall', [wall([0, 100, 300, 100]), secret([300, 100, 400, 100]), wall([400, 0, 400, 300])]],
    ['a square from the next wall', [wall([0, 100, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 900, 100]), wall([0, 200, 900, 200])]],
  ])('is not one that is %s', (_where, walls) => {
    expect(said(walls)).toEqual({ loose: [], shut: [] });
  });

  it.each<[string, Drawn[]]>([
    ['with a small gap', [wall([0, 100, 295, 100]), secret([300, 100, 400, 100]), wall([400, 100, 900, 100])]],
    ['a little off its wall', [wall([0, 104, 300, 104]), secret([300, 100, 400, 100]), wall([400, 100, 900, 100])]],
    ['a little askew', [wall([0, 100, 300, 100]), secret([300, 100, 400, 104]), wall([400, 104, 900, 104])]],
  ])('is told by its square when it is %s', (_how, walls) => {
    expect(said(walls)).toEqual({ loose: [AT], shut: [] });
  });

  it.each([5, 10, 30])('is one that would stay shut when a wall runs on %i pixels behind it', (off) => {
    expect(said([wall([0, 100, 900, 100]), secret([300, 100 + off, 400, 100 + off])])).toEqual({ loose: [], shut: [AT] });
    expect(said([wall([0, 100, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 900, 100]), wall([0, 100 - off, 900, 100 - off])]).shut).toEqual([{ col: 3, row: 1 }]);
    // What can be walked past and seen through stops nobody.
    expect(said([wall([0, 100, 300, 100]), secret([300, 100, 400, 100]), wall([400, 100, 900, 100]), wall([0, 100 - off, 900, 100 - off], { move: 0, sight: 0 })]).shut).toEqual([]);
  });
});

describe('the walls that are sent', () => {
  it('all run the same way in one order, however they were drawn', () => {
    const drawn = [wall([900, 0, 0, 0]), wall([0, 500, 0, 0]), wall([50.4, 20, 50.4, 10]), wall([5, 5, 5.2, 5])];
    const { walls } = hide(drawn);
    expect(places(walls)).toEqual([[0, 0, 0, 500], [0, 0, 900, 0], [50, 10, 50, 20]]);
    expect(hide([...drawn].reverse()).walls).toEqual(walls);
  });

  it('keep what can be passed from one side only on that side when they are turned', () => {
    expect(hide([wall([100, 0, 0, 0], { dir: 1 }), wall([100, 50, 0, 50], { dir: 2 }), wall([0, 90, 100, 90], { dir: 1 })]).walls.map(({ dir }) => dir)).toEqual([2, 1, 1]);
  });

  it('are the same with a secret door as with a wall in its place', () => {
    const others = [wall([0, 0, 300, 0]), wall([400, 0, 400, 300])];
    expect(hide([...others, secret([300, 0, 400, 0])]).walls).toEqual(hide([wall([0, 0, 400, 0]), wall([400, 0, 400, 300])]).walls);
    const { walls } = hide([...others, secret([300, 0, 400, 0])]);
    expect(walls.every((each) => each.door === 0 && Object.keys(each).join() === Object.keys(walls[0]!).join())).toBe(true);
  });

  it('are made quickly for the largest map', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => (i % 40 === 5 ? secret : wall)([(i % 100) * 100, Math.floor(i / 100) * 100, (i % 100) * 100 + 100, Math.floor(i / 100) * 100]));
    const start = performance.now();
    const { secretDoors } = hide(many);
    expect(secretDoors).toHaveLength(500);
    expect(performance.now() - start).toBeLessThan(6_000);
  });
});
