import type { Canvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { whiten } from './black';
import { decode } from './picture';
import { type MadeUp, testMap, testScan } from './test-map';

type Box = [number, number, number, number];
const inside = (x: number, y: number, boxes: readonly Box[]) => boxes.some(([left, top, width, height]) => x >= left && y >= top && x < left + width && y < top + height);
const pixels = (canvas: Canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;

/** As dark as this is still seen as a rim. What a JPEG mixed with the map beside it is not. */
const DARK = 40;

/** How many pixels in the boxes are still dark, and how many outside are not as they were. */
function wrong(before: Uint8ClampedArray, canvas: Canvas, boxes: readonly Box[]) {
  const after = pixels(canvas);
  let [left, eaten] = [0, 0];
  for (let y = 0, at = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++, at += 4) {
      if (inside(x, y, boxes)) left += Number([0, 1, 2].every((c) => after[at + c]! <= DARK));
      else eaten += Number([0, 1, 2].some((c) => after[at + c] !== before[at + c]));
    }
  }
  return { left, eaten };
}

describe('a black part at the edge of a picture', () => {
  it.each<[string, Box[], Omit<MadeUp, 'black'>]>([
    ['in a corner', [[0, 0, 203, 405]], {}],
    ['along a side that is no whole number of tiles', [[0, 667, 1_003, 140]], { width: 1_003, height: 807 }],
    ['at the far corner', [[790, 611, 213, 196]], { width: 1_003, height: 807 }],
    ['of the shape of an L', [[0, 0, 211, 800], [0, 589, 700, 211]], {}],
    ['of which there are several', [[0, 0, 203, 405], [701, 0, 299, 150]], {}],
  ])('is made white to its border, %s', async (_case, black, more) => {
    for (const [jpeg, painted] of [[40, true], [60, true], [85, true], [40, false], [75, false]] as const) {
      const canvas = await testScan({ painted, ...more, black, jpeg });
      const before = pixels(canvas);
      whiten(canvas);
      const { left, eaten } = wrong(before, canvas, black);
      expect(left).toBe(0);
      // A dark grain right at the border cannot be told from it.
      expect(eaten).toBeLessThan(4);
      expect([canvas.width, canvas.height]).toEqual([more.width ?? 1_000, more.height ?? 800]);
    }
  }, 30_000);

  it('leaves the black lines of the map that lead to it', async () => {
    const box: Box = [0, 0, 208, 800];
    const wall: Box = [208, 300, 300, 10];
    const canvas = await decode(testMap({ painted: true, black: [box, wall] }));
    const before = pixels(canvas);
    whiten(canvas);
    expect(wrong(before, canvas, [box])).toEqual({ left: 0, eaten: 0 });
  });

  it('leaves dark ground beside it', async () => {
    const canvas = await decode(testMap({ painted: true, black: [[0, 0, 208, 800]] }));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgb(26, 24, 22)';
    ctx.fillRect(208, 0, 300, 800);
    const before = pixels(canvas);
    whiten(canvas);
    expect(wrong(before, canvas, [[0, 0, 208, 800]])).toEqual({ left: 0, eaten: 0 });
  });

  it.each<[string, Box[]]>([
    ['is not at the edge', [[100, 100, 400, 400]]],
    ['is small', [[0, 0, 110, 110]]],
    ['is only a thick line', [[0, 0, 1_000, 14], [0, 0, 14, 800]]],
  ])('is left as it is when it %s', async (_case, black) => {
    const canvas = await decode(testMap({ painted: true, black }));
    const before = pixels(canvas);
    whiten(canvas);
    expect(wrong(before, canvas, [])).toEqual({ left: 0, eaten: 0 });
  });
});
