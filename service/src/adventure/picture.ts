// What code can tell of a picture of an adventure: its grid, and what it looks like in small. And the copies of it that are needed.
import { type Canvas, createCanvas, loadImage } from '@napi-rs/canvas';
import type { DmImage } from '../dm/providers/types';
import { pictureOf } from '../maps/picture';
import type { Part } from './paint-out';

export interface Grid {
  /** Pixels a square. */
  size: number;
  /** Where the first line is, from the left and from the top. */
  x: number;
  y: number;
}

export interface Measured {
  width: number;
  height: number;
  /** Null if no lines of a grid were found. */
  grid: Grid | null;
  /** The picture in grey, very small, by which another version of the same map is known. In base64. */
  print: string;
}

/** The long side of what the model is sent. The API would make a larger one smaller itself. */
const MODEL_SIDE = 1_568;
/** More than this would take gigabytes to draw. */
const MAX_PIXELS = 120_000_000;
/** What a scene needs: Foundry shows a square no finer than this, and nothing longer than this is worth its time. */
const SCENE_SQUARE = 72;
const SCENE_SIDE = 4_000;

/** The squares that are looked for, in pixels. */
const SQUARE = { least: 16, most: 400 };
/** A line is a pixel that differs by this much from those beside it, of 255. */
const LINE = 12;
/** How well the lines have to repeat, from 0 to 1. Of a picture without a grid they hardly do. */
const REPEATS = 0.15;
/** How far the two directions may differ. */
const SQUARENESS = 0.02;

/** Brightness, a byte a pixel. */
interface Grey {
  pixels: Uint8Array;
  width: number;
  height: number;
}

function draw(image: Parameters<ReturnType<Canvas['getContext']>['drawImage']>[0], from: Part, width: number, height: number): Canvas {
  const canvas = createCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const ctx = canvas.getContext('2d');
  // What is transparent would else be black.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, from.x, from.y, from.width, from.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The pixels of a picture file. Rejects if it is none that can be drawn. */
export async function decode(bytes: Buffer): Promise<Canvas> {
  const picture = pictureOf(bytes);
  if (!picture) throw new TypeError('not a picture');
  if (picture.width * picture.height > MAX_PIXELS) throw new RangeError('too large');
  const image = await loadImage(bytes);
  return draw(image, { x: 0, y: 0, width: image.width, height: image.height }, image.width, image.height);
}

/** A part of a picture, in pixels. */
export const cut = (canvas: Canvas, part: Part): Canvas => draw(canvas, part, part.width, part.height);

/** All of a picture in another size. */
export const resized = (canvas: Canvas, width: number, height: number): Canvas => draw(canvas, { x: 0, y: 0, width: canvas.width, height: canvas.height }, width, height);

function greyOf(canvas: Canvas): Grey {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (data[4 * i]! * 3 + data[4 * i + 1]! * 6 + data[4 * i + 2]!) / 10;
  return { pixels, width, height };
}

/** For each column, or row: how much of it is a line, less what is usual, and how strong the line is. */
function lines({ pixels, width, height }: Grey, across: boolean): { share: Float64Array; strength: Float64Array } {
  const [count, length, step, along] = across ? [width, height, 1, width] : [height, width, width, 1];
  const share = new Float64Array(count);
  const strength = new Float64Array(count);
  for (let i = 1; i < count - 1; i++) {
    let found = 0;
    let sum = 0;
    for (let j = 0, at = i * step; j < length; j++, at += along) {
      const change = Math.abs(2 * pixels[at]! - pixels[at - step]! - pixels[at + step]!);
      if (change <= LINE) continue;
      found++;
      sum += change;
    }
    share[i] = found / length;
    strength[i] = sum;
  }
  const mean = share.reduce((sum, value) => sum + value, 0) / count;
  return { share: share.map((value) => value - mean), strength };
}

/** After how many pixels the lines repeat, if they do. */
function periodOf(profile: Float64Array): number | null {
  const energy = profile.reduce((sum, value) => sum + value * value, 0);
  if (!energy) return null;
  const repeats = (lag: number) => {
    let sum = 0;
    for (let i = 0; i + lag < profile.length; i++) sum += (profile[i] ?? 0) * (profile[i + lag] ?? 0);
    return sum / energy / (1 - lag / profile.length);
  };
  const most = Math.min(SQUARE.most, Math.floor(profile.length / 3));
  const scores = new Map<number, number>();
  for (let lag = SQUARE.least - 1; lag <= most + 1; lag++) scores.set(lag, repeats(lag));
  const score = (lag: number) => scores.get(lag) ?? 0;
  const best = Math.max(...scores.values());
  if (best < REPEATS) return null;
  // A size between two pixels has its repeats spread over both.
  const near = (lag: number) => score(lag - 1) + score(lag) + score(lag + 1);
  let bestNear = 0;
  for (let lag = SQUARE.least; lag <= most; lag++) bestNear = Math.max(bestNear, near(lag));
  // The shortest that repeats nearly as well as the best: the others are its multiples.
  let first = 0;
  for (let lag = SQUARE.least; lag <= most && !first; lag++) {
    if (near(lag) > 0.6 * bestNear && score(lag) >= score(lag - 1) && score(lag) >= score(lag + 1)) first = lag;
  }
  if (!first) return null;
  // Over many squares what is lost by whole pixels in one adds up, and so gives the part of a pixel.
  let [size, squares] = [first, 1];
  for (let n = 2; n * size < profile.length * 0.6; n++) {
    const around = [-1, 0, 1].map((by) => Math.round(n * size) + by).map((lag) => ({ lag, repeats: repeats(lag) }));
    const top = around.reduce((a, b) => (b.repeats > a.repeats ? b : a));
    if (top.repeats < 0.5 * REPEATS) break;
    [size, squares] = [top.lag / n, n];
  }
  // Whole if it may be: that far off, the last repeat would still be on the same pixel.
  return Math.abs(size - Math.round(size)) * squares <= 1 ? Math.round(size) : size;
}

/** Where the first line is: with one there, the others are where the picture has its strongest. */
function firstLine(strength: Float64Array, size: number): number {
  let [best, from] = [-Infinity, 0];
  for (let start = 0; start < size; start++) {
    let sum = 0;
    let lines = 0;
    // At the edge itself no line can be told.
    for (let at = start || size; Math.round(at) < strength.length - 1; at += size, lines++) sum += strength[Math.round(at)]!;
    if (sum / lines > best) [best, from] = [sum / lines, start];
  }
  return from;
}

function gridOf(grey: Grey): Grid | null {
  const [columns, rows] = [lines(grey, true), lines(grey, false)];
  const [across, down] = [periodOf(columns.share), periodOf(rows.share)];
  if (across === null || down === null || Math.abs(across / down - 1) > SQUARENESS) return null;
  // The longer side shows more squares, and so tells it better.
  const size = grey.width >= grey.height ? across : down;
  return { size, x: firstLine(columns.strength, size), y: firstLine(rows.strength, size) };
}

/** The sides of the small grey picture. */
const PRINT_SIDE = 64;
/**
 * Of each part two shades are kept: a third of it is darker than the one, and a third lighter than the
 * other. Thin lines and small letters hardly move them, and where two colours meet they are far apart.
 */
const SHADES = [1 / 3, 2 / 3] as const;

function printOf({ pixels, width, height }: Grey): string {
  const print = Buffer.alloc(PRINT_SIDE ** 2 * SHADES.length);
  const often = new Uint32Array(256);
  for (let row = 0; row < PRINT_SIDE; row++) {
    const [top, bottom] = [Math.floor((row * height) / PRINT_SIDE), Math.max(Math.floor(((row + 1) * height) / PRINT_SIDE), Math.floor((row * height) / PRINT_SIDE) + 1)];
    for (let column = 0; column < PRINT_SIDE; column++) {
      const [left, right] = [Math.floor((column * width) / PRINT_SIDE), Math.max(Math.floor(((column + 1) * width) / PRINT_SIDE), Math.floor((column * width) / PRINT_SIDE) + 1)];
      often.fill(0);
      let all = 0;
      for (let y = top; y < Math.min(bottom, height); y++) for (let x = left; x < Math.min(right, width); x++, all++) often[pixels[y * width + x]!]!++;
      SHADES.forEach((share, k) => {
        let [shade, seen] = [0, often[0]!];
        while (shade < 255 && seen < share * all) seen += often[++shade]!;
        print[(row * PRINT_SIDE + column) * SHADES.length + k] = shade;
      });
    }
  }
  return print.toString('base64');
}

export function measure(canvas: Canvas): Measured {
  const grey = greyOf(canvas);
  return { width: canvas.width, height: canvas.height, grid: gridOf(grey), print: printOf(grey) };
}

const WHOLE: Part = { x: 0, y: 0, width: 1_000, height: 1_000 };
/** A part that is given in thousandths, in whole pixels and none of it outside the picture. */
function pixelsOf({ width, height }: Canvas, part: Part): Part {
  const [across, down] = [(n: number) => Math.round((Math.min(n, 1_000) * width) / 1_000), (n: number) => Math.round((Math.min(n, 1_000) * height) / 1_000)];
  const [x, y] = [Math.min(across(part.x), width - 1), Math.min(down(part.y), height - 1)];
  return { x, y, width: Math.max(1, across(part.x + part.width) - x), height: Math.max(1, down(part.y + part.height) - y) };
}

/** The part of a picture that is the map, which is given in thousandths. */
export const mapIn = (canvas: Canvas, area: Part | null): Canvas => (area ? cut(canvas, pixelsOf(canvas, area)) : canvas);

/** The picture as it is measured, painted and shown: cut to its map, which is given in thousandths, and no finer than a scene needs. */
export function working(canvas: Canvas, area: Part | null): { canvas: Canvas; measured: Measured } {
  const whole = mapIn(canvas, area);
  const measured = measure(whole);
  const scale = Math.min(1, SCENE_SIDE / Math.max(whole.width, whole.height), measured.grid ? SCENE_SQUARE / measured.grid.size : 1);
  if (scale === 1) return { canvas: whole, measured };
  const smaller = resized(whole, whole.width * scale, whole.height * scale);
  const { size, x, y } = measured.grid ?? { size: 0, x: 0, y: 0 };
  return {
    canvas: smaller,
    // The lines were clearer before.
    measured: { ...measured, width: smaller.width, height: smaller.height, grid: measured.grid && { size: size * scale, x: x * scale, y: y * scale } },
  };
}

/** What the model is sent of a picture, or of a part of it. */
export async function forModel(canvas: Canvas, area: Part = WHOLE): Promise<DmImage> {
  const part = pixelsOf(canvas, area);
  const scale = Math.min(1, MODEL_SIDE / Math.max(part.width, part.height));
  return { mediaType: 'image/jpeg', data: await draw(canvas, part, part.width * scale, part.height * scale).encode('jpeg', 88) };
}

/** How far the shapes of two versions of a map may differ. */
const SAME_SHAPE = 0.01;
/** Shades that are no further apart than this, of 255, are the same. */
const SAME_SHADE = 14;
/** How much of two versions may differ, as it does under letters. */
const MAY_DIFFER = 0.008;

export type Look = Pick<Measured, 'width' | 'height' | 'print'>;

/** Whether two pictures look like versions of one map, such as with and without a grid. Floors that differ in thin walls do too: `sameMap` tells. */
export function alike(a: Look, b: Look): boolean {
  if (Math.abs(((a.width / a.height) * b.height) / b.width - 1) > SAME_SHAPE) return false;
  const [one, other] = [Buffer.from(a.print, 'base64'), Buffer.from(b.print, 'base64')];
  const parts = one.length / SHADES.length;
  if (one.length !== other.length || one.every((shade) => shade === one[0])) return false;
  let different = 0;
  for (let i = 0; i < one.length; i += 2) if (one[i]! > other[i + 1]! + SAME_SHADE || other[i]! > one[i + 1]! + SAME_SHADE) different++;
  return different <= MAY_DIFFER * parts;
}
