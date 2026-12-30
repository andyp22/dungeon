// Whether two pictures are surely the same map, one of them perhaps with marks. What is taken for the same is not looked at.
import type { Canvas } from '@napi-rs/canvas';
import { resized } from './picture';

/** Both are compared at the size of the smaller, but no larger than the one, and not at all under the other. */
const SIDE = { most: 2_000, least: 1_500 };
/** How far the shapes may differ. */
const SAME_SHAPE = 0.01;
/** What is no further apart than this, of 255, is the same: brightness, and then two shades of colour, of which a file saved with losses keeps less. */
const SAME = [12, 40, 40] as const;
/** Spots that are at most this many pixels apart are one: a wall can be broken by what lies on it. */
const APART = 3;
/** A letter or a number is no longer than this share of the width. What is longer may be a wall. */
const SPOT = 0.04;
/** From this share on, one that is more than so many times as long as it is wide is a wall too. */
const BAR = { long: 0.015, times: 5 };
/** How much of the picture may differ in all. */
const SHARE = 0.02;

/** Brightness, how blue and how red, a byte a pixel each. */
function channels(canvas: Canvas): Uint8ClampedArray[] {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const [light, blue, red] = [0, 1, 2].map(() => new Uint8ClampedArray(width * height)) as [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray];
  for (let at = 0; at < light.length; at++) {
    const [r, g, b] = [data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!];
    const y = 0.3 * r + 0.6 * g + 0.1 * b;
    light[at] = y;
    blue[at] = 128 + (b - y) / 2;
    red[at] = 128 + (r - y) / 2;
  }
  return [light, blue, red];
}

/** The least and the most of each pixel and those beside it: two copies can be a pixel off. */
function around(data: Uint8ClampedArray, width: number, height: number): [least: Uint8Array, most: Uint8Array] {
  const [least, most, low, high] = [0, 1, 2, 3].map(() => new Uint8Array(width * height)) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at++) {
      const here = data[at]!;
      const [before, after] = [x ? data[at - 1]! : here, x < width - 1 ? data[at + 1]! : here];
      low[at] = Math.min(before, here, after);
      high[at] = Math.max(before, here, after);
    }
  }
  for (let at = 0; at < least.length; at++) {
    const [above, below] = [at >= width ? at - width : at, at + width < least.length ? at + width : at];
    least[at] = Math.min(low[above]!, low[at]!, low[below]!);
    most[at] = Math.max(high[above]!, high[at]!, high[below]!);
  }
  return [least, most];
}

/** Marks the pixels of one that are as nothing that the other has there. */
function mark(different: Uint8Array, one: Uint8ClampedArray[], other: Uint8ClampedArray[], width: number, height: number): void {
  SAME.forEach((same, k) => {
    const [least, most] = around(other[k]!, width, height);
    const here = one[k]!;
    for (let at = 0; at < different.length; at++) if (here[at]! > most[at]! + same || here[at]! < least[at]! - same) different[at] = 1;
  });
}

/** Whether anything that differs reaches further than a letter does, or is as thin and straight as a wall. */
function hasLong(different: Uint8Array, width: number, height: number): boolean {
  const left = different.slice();
  const open: number[] = [];
  for (let start = 0; start < left.length; start++) {
    if (!left[start]) continue;
    left[start] = 0;
    open.push(start);
    let [x0, y0, x1, y1] = [width, height, 0, 0];
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      const [x, y] = [at % width, Math.floor(at / width)];
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      if (Math.hypot(x1 - x0, y1 - y0) > SPOT * width) return true;
      for (let j = Math.max(0, y - APART); j <= Math.min(height - 1, y + APART); j++) {
        for (let i = Math.max(0, x - APART); i <= Math.min(width - 1, x + APART); i++) {
          const next = j * width + i;
          if (!left[next]) continue;
          left[next] = 0;
          open.push(next);
        }
      }
    }
    const [longer, shorter] = [Math.max(x1 - x0, y1 - y0) + 1, Math.min(x1 - x0, y1 - y0) + 1];
    if (longer > BAR.long * width && longer > BAR.times * shorter) return true;
  }
  return false;
}

/** If in doubt no: that only costs a look more, and a map that is taken for another is lost. */
export function sameMap(a: Canvas, b: Canvas): boolean {
  if (Math.abs((a.width * b.height) / a.height / b.width - 1) > SAME_SHAPE) return false;
  const smaller = a.width <= b.width ? a : b;
  const scale = Math.min(1, SIDE.most / Math.max(smaller.width, smaller.height));
  const [width, height] = [Math.round(smaller.width * scale), Math.round(smaller.height * scale)];
  if (Math.max(width, height) < SIDE.least) return false;
  const [one, other] = [a, b].map((canvas) => channels(resized(canvas, width, height))) as [Uint8ClampedArray[], Uint8ClampedArray[]];
  // Nothing can be told by pictures that show nothing.
  if (one.every((channel) => channel.every((value) => value === channel[0]))) return false;
  const different = new Uint8Array(width * height);
  mark(different, one, other, width, height);
  mark(different, other, one, width, height);
  return different.reduce((sum, value) => sum + value, 0) <= SHARE * different.length && !hasLong(different, width, height);
}
