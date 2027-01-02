// Whether two pictures are surely the same map, one of them perhaps with marks. What is taken for the same is not looked at.
import type { Canvas } from '@napi-rs/canvas';
import { type Grid, cut, resized } from './picture';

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

/** Whether anything that differs reaches further than a letter does, or is as thin and straight as a wall. What is so far `apart` is one. */
function hasLong(different: Uint8Array, width: number, height: number, apart = APART): boolean {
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
      for (let j = Math.max(0, y - apart); j <= Math.min(height - 1, y + apart); j++) {
        for (let i = Math.max(0, x - apart); i <= Math.min(width - 1, x + apart); i++) {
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

/** A grid as it was measured on a picture that is so many pixels wide. */
export interface OnWidth {
  grid: Grid;
  width: number;
}
/** How far from the middle of a line of a grid it is still drawn. */
const LINE = 2.5;
/** Of smaller squares the lines take more than a quarter of the picture, too much to tell floors apart by the rest. */
const LEAST_SQUARE = 36;

/** What is drawn on a line is looked for this far from its middle, and what is beside it so far from there. */
const ON = 4;
const BESIDE = [5, 6, 7] as const;
/** How many pixels in a row are taken together, before and after each. */
const ALONG = 4;
/** What is as much as so many pixels across that differ is more than the grid. */
const DRAWN = 4;
/** And as much as this share of the line itself, which is not as strong everywhere. */
const UNEVEN = 0.3;
/** Of what one has there, the other has this share at least. A line of the grid can hide a part of a thin wall. */
const SHARED = 0.3;
/** Less than half of the lines of a grid may have nothing on them, as a grid of squares twice as large has. */
const USUAL = 0.4;
/** A shade that lies beside less of the lines than this can be there only beside walls. A grid draws at most so many times as much on it as on the others. */
const COMMON = { share: 0.05, times: 1.5 };

/** The middle one of three. Where a wall ends in between, their mean would be a shade that is nowhere. */
const between = (a: number, b: number, c: number): number => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));

/** What of one channel is drawn along a line and is not to either side of it, and what is beside it. */
interface Drawn {
  ink: Float32Array;
  beside: Uint8Array;
}
/** Of the darker or the lighter (`sign`) that is drawn. `across` and `along` are how far it is to the next pixel. */
function drawnOn(data: Uint8ClampedArray, start: number, across: number, along: number, length: number, sign: 1 | -1): Drawn {
  const [ink, beside] = [new Float32Array(length), new Uint8Array(length)];
  const [near, mid, far] = BESIDE;
  for (let n = 0, at = start; n < length; n++, at += along) {
    const [before, after] = [between(data[at - near * across]!, data[at - mid * across]!, data[at - far * across]!), between(data[at + near * across]!, data[at + mid * across]!, data[at + far * across]!)];
    // Of an edge between two shades neither is drawn.
    const by = sign > 0 ? Math.min(before, after) : Math.max(before, after);
    beside[n] = by;
    for (let off = -ON; off <= ON; off++) ink[n]! += Math.max(0, sign * (by - data[at + off * across]!));
  }
  return { ink, beside };
}

/** How much a grid itself draws on each shade, by what is on most of its lines there. On a rare shade it is not much more than on the common ones. */
function usual(lines: readonly Drawn[], isCrossing: readonly boolean[]): (beside: number) => number {
  const each = Array.from({ length: 32 }, (): number[] => []);
  for (const { ink, beside } of lines) for (let n = 0; n < ink.length; n++) if (!isCrossing[n]) each[beside[n]! >> 3]!.push(ink[n]!);
  const all = each.reduce((sum, inks) => sum + inks.length, 0);
  // With those next to it: losses make a shade a little darker or lighter beside a wall.
  const byShade = each.map((_, shade) => each.slice(Math.max(0, shade - 1), shade + 2).flat());
  const found = byShade.map((inks) => (inks.length ? Float32Array.from(inks).sort()[Math.floor(USUAL * (inks.length - 1))]! : 0));
  const most = Math.max(...found.filter((_, shade) => byShade[shade]!.length >= COMMON.share * all));
  return (beside) => Math.min(COMMON.times * most, found[beside >> 3]!);
}

/** The mean of each and those before and after it, without the crossings. */
function smoothed(values: Float32Array, isCrossing: readonly boolean[]): Float32Array {
  return values.map((_, n) => {
    let [sum, count] = [0, 0];
    for (let i = Math.max(0, n - ALONG); i <= Math.min(values.length - 1, n + ALONG); i++) {
      if (isCrossing[i]) continue;
      sum += values[i]!;
      count++;
    }
    return count ? sum / count : 0;
  });
}

/** What is drawn along a line `more` than the grid, and the `least` of it that counts. */
interface Beyond {
  more: Float32Array;
  least: Float32Array;
}
const isAlone = (one: Beyond, other: Beyond, n: number): boolean => one.more[n]! > one.least[n]! && other.more[n]! < SHARED * one.more[n]!;

/** Whether each column, or row, is on a line of the grid, and the middles of those lines. */
function linesOf(size: number, first: number, length: number): { isOn: boolean[]; middles: number[] } {
  const isOn = Array.from({ length }, (_, at) => {
    const past = (((at + 0.5 - first) % size) + size) % size;
    return Math.min(past, size - past) <= LINE;
  });
  const middles: number[] = [];
  for (let at = ((first % size) + size) % size; at < length; at += size) middles.push(Math.floor(at));
  return { isOn, middles };
}

/**
 * Takes the lines of a grid out of what differs. Gives the places on them where only one picture has more than the
 * grid, such as a thin wall: these differ all the same.
 */
function forgive(different: Uint8Array, one: Uint8ClampedArray[], other: Uint8ClampedArray[], { grid: { size, x, y }, width: measured }: OnWidth, width: number, height: number): number[] {
  const scale = width / measured;
  const [columns, rows] = [linesOf(size * scale, (x + 0.5) * scale, width), linesOf(size * scale, (y + 0.5) * scale, height)];
  for (let at = 0; at < different.length; at++) if (columns.isOn[at % width] || rows.isOn[Math.floor(at / width)]) different[at] = 0;

  const more: number[] = [];
  const far = Math.max(ON, ...BESIDE);
  for (const { middles, crossed, breadth, length, across, along } of [
    { middles: columns.middles, crossed: rows.isOn, breadth: width, length: height, across: 1, along: width },
    { middles: rows.middles, crossed: columns.isOn, breadth: height, length: width, across: width, along: 1 },
  ]) {
    const inside = middles.filter((middle) => middle >= far && middle < breadth - far);
    SAME.forEach((same, k) => {
      for (const sign of [1, -1] as const) {
        const [ofOne, ofOther] = [one, other].map((picture) => {
          const lines = inside.map((middle) => drawnOn(picture[k]!, middle * across, across, along, length, sign));
          const grid = usual(lines, crossed);
          return lines.map(({ ink, beside }) => ({ more: smoothed(ink.map((value, n) => value - grid(beside[n]!)), crossed), least: ink.map((_, n) => Math.max(DRAWN * same, UNEVEN * grid(beside[n]!))) }));
        }) as [Beyond[], Beyond[]];
        inside.forEach((middle, line) => {
          for (let n = 0; n < length; n++) {
            if (!crossed[n] && (isAlone(ofOne[line]!, ofOther[line]!, n) || isAlone(ofOther[line]!, ofOne[line]!, n))) more.push(middle * across + n * along);
          }
        });
      }
    });
  }
  return more;
}

/**
 * If in doubt no: that only costs a look more, and a map that is taken for another is lost. With `grids` their lines
 * may differ as well, if the squares are not too small, but not a wall that lies on such a line.
 */
export function sameMap(a: Canvas, b: Canvas, grids: readonly OnWidth[] = []): boolean {
  if (Math.abs((a.width * b.height) / a.height / b.width - 1) > SAME_SHAPE) return false;
  const smaller = a.width <= b.width ? a : b;
  const scale = Math.min(1, SIDE.most / Math.max(smaller.width, smaller.height));
  const [width, height] = [Math.round(smaller.width * scale), Math.round(smaller.height * scale)];
  if (Math.max(width, height) < SIDE.least) return false;
  const [one, other] = [a, b].map((canvas) => channels(resized(canvas, width, height))) as [Uint8ClampedArray[], Uint8ClampedArray[]];
  if (grids.some(({ grid, width: measured }) => (grid.size * width) / measured < LEAST_SQUARE)) return false;
  // Nothing can be told by pictures that show nothing.
  if (one.every((channel) => channel.every((value) => value === channel[0]))) return false;
  const different = new Uint8Array(width * height);
  mark(different, one, other, width, height);
  mark(different, other, one, width, height);
  // Only then, as a line of one grid may lie on one of another.
  for (const at of grids.flatMap((grid) => forgive(different, one, other, grid, width, height))) different[at] = 1;
  // What such a line cuts is still one.
  return different.reduce((sum, value) => sum + value, 0) <= SHARE * different.length && !hasLong(different, width, height, grids.length ? APART + 2 * LINE + 1 : APART);
}

/** How far a square may lie from where it is drawn, in squares. */
const OFF = 0.1;

/**
 * Whether the squares of the other picture are surely those of the map: both are the same but for their lines, and
 * enough is drawn on the map, in enough places, that it would be seen if either had been cropped by more than `OFF`.
 * If they are as large to the pixel, at most each lost another edge.
 */
export function sameSquares(map: Canvas, other: Canvas, squares: OnWidth): boolean {
  if (!sameMap(map, other, [squares])) return false;
  const { width, height } = map;
  const off = Math.ceil((OFF * squares.grid.size * width) / squares.width);
  const without = (left: number, top: number, right: number, bottom: number) => cut(map, { x: left, y: top, width: width - left - right, height: height - top - bottom });
  const isSeen = (one: Canvas, another: Canvas) => !sameMap(one, another, [squares]);
  if (width === other.width && height === other.height) return isSeen(without(off, 0, 0, 0), without(0, 0, off, 0)) && isSeen(without(0, off, 0, 0), without(0, 0, 0, off));
  // As large as before, as another shape would be seen by that alone.
  const isCropSeen = (...sides: Parameters<typeof without>) => isSeen(resized(without(...sides), width, height), map);
  return [[1, 0], [0, 1], [1, 1]].every(([a, b]) => isCropSeen(a! * off, 0, b! * off, 0) && isCropSeen(0, a! * off, 0, b! * off));
}
