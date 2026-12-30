import { describe, expect, it } from 'vitest';
import { type WallPlace, withoutGaps } from './index';

const WALL: WallPlace = [100, 100, 100, 600];

describe('a wall with gaps cut out of it', () => {
  it.each<[string, WallPlace, WallPlace[], WallPlace[]]>([
    ['in its middle', WALL, [[100, 200, 100, 300]], [[100, 100, 100, 200], [100, 300, 100, 600]]],
    ['written the other way round', WALL, [[100, 300, 100, 200]], [[100, 100, 100, 200], [100, 300, 100, 600]]],
    ['at its end', WALL, [[100, 500, 100, 600]], [[100, 100, 100, 500]]],
    ['over all of it', WALL, [[100, 50, 100, 700]], []],
    ['that is off by what rounding does', WALL, [[101, 200, 99, 300]], [[100, 100, 101, 200], [99, 300, 100, 600]]],
    ['more than one', WALL, [[100, 500, 100, 550], [100, 200, 100, 300]], [[100, 100, 100, 200], [100, 300, 100, 500], [100, 550, 100, 600]]],
    ['in a slanted one', [0, 0, 400, 200], [[100, 50, 200, 100]], [[0, 0, 100, 50], [200, 100, 400, 200]]],
  ])('keeps the rest: %s', (_case, wall, gaps, rest) => {
    expect(withoutGaps(wall, gaps, 2)).toEqual(rest);
  });

  it.each<[string, WallPlace]>([
    ['beside it', [104, 200, 104, 300]],
    ['across it', [50, 200, 150, 200]],
    ['that only begins where it ends', [100, 600, 100, 700]],
    ['of no length', [100, 200, 100, 200]],
  ])('is left alone by a gap %s', (_case, gap) => {
    expect(withoutGaps(WALL, [gap], 2)).toBeNull();
  });

  it('is not cut a second time', () => {
    const rest = withoutGaps([0, 0, 400, 201], [[100, 50, 200, 101]], 2)!;
    expect(rest.map((wall) => withoutGaps(wall, [[100, 50, 200, 101]], 2))).toEqual([null, null]);
  });

  it('leaves a short wall that stands at the end of the gap', () => {
    expect(withoutGaps([100, 200, 102, 200], [[100, 200, 100, 300]], 2)).toBeNull();
  });
});
