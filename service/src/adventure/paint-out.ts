/**
 * Paints marks out of a map. Each is filled with the patch near it whose surroundings are most like its
 * own, and the difference at its edge is spread over the patch, so that no seam shows.
 */
import type { Canvas } from '@napi-rs/canvas';

/** All in thousandths: what goes across of the width of the picture, what goes down of its height, a radius and a thickness of the width. */
export interface Marks {
  circles: { x: number; y: number; radius: number }[];
  rects: { x: number; y: number; width: number; height: number }[];
  lines: { points: { x: number; y: number }[]; thickness: number }[];
}
export interface Part {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a person gives. */
export interface HandMarks extends Marks {
  /** Parts that are covered with another part of the map, after all else is painted out: in this order, each from the map as it is by then. */
  copies?: (Part & { from: { x: number; y: number } })[] | undefined;
  /** They take the place of all that the model found, and the map is checked anew. */
  instead?: true | undefined;
}

export function copyParts(canvas: Canvas, copies: NonNullable<HandMarks['copies']>): void {
  const ctx = canvas.getContext('2d');
  const [across, down] = [(n: number) => Math.round((n * canvas.width) / 1_000), (n: number) => Math.round((n * canvas.height) / 1_000)];
  for (const { x, y, width, height, from } of copies) {
    const [left, top] = [across(from.x), down(from.y)];
    const part = ctx.getImageData(left, top, Math.max(1, across(x + width) - across(x)), Math.max(1, down(y + height) - down(y)));
    ctx.putImageData(part, across(x), down(y));
  }
}

export const isEmpty = ({ circles, rects, lines }: Marks) => circles.length + rects.length + lines.length === 0;

/** Marks that were given of parts of a picture, as marks of all of it. */
export function joined(given: readonly { part: Part; marks: Marks }[]): Marks {
  const all: Marks = { circles: [], rects: [], lines: [] };
  for (const { part, marks } of given) {
    // Rounded, so that what is stored stays short.
    const tidy = (n: number) => Math.round(n * 100) / 100;
    const [across, down] = [(n: number) => tidy((n * part.width) / 1_000), (n: number) => tidy((n * part.height) / 1_000)];
    const at = <P extends { x: number; y: number }>(point: P) => ({ x: tidy(part.x + across(point.x)), y: tidy(part.y + down(point.y)) });
    for (const circle of marks.circles) all.circles.push({ ...at(circle), radius: across(circle.radius) });
    for (const rect of marks.rects) all.rects.push({ ...at(rect), width: across(rect.width), height: down(rect.height) });
    for (const { points, thickness } of marks.lines) all.lines.push({ points: points.map(at), thickness: across(thickness) });
  }
  return all;
}

/** A mark is given no larger than it looks, and its outline would then be taken for its surroundings. */
const LARGER = 1.2;
/** And at least this many pixels on every side. */
const MARGIN = 3;
/** A large rectangle is filled in pieces of about this size. */
const TILE = 90;
/** How far around a piece its surroundings are compared, and how far away a patch may be. */
const RING = 22;
const REACH = 420;
/** The search goes in steps of this many pixels first. If nothing fits within reach, all of the picture is searched in larger ones. */
const STEP = 4;
const FAR_STEP = 8;
/** What still finds nothing is halved, down to this many pixels. */
const SMALLEST = 8;
/**
 * A line is filled in pieces of about this length. A shorter one shows too little of the ground around it to
 * be filled from where the grid lies as it does here, and what is left is a trail of small ticks.
 */
const RUN = 130;
/** Points of the edge that the difference is taken at. */
const EDGE = 80;
/** After this long, whatever else waits has its turn, such as a Ctrl+C. */
const BREATHE_MS = 100;

interface Piece {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  has: (x: number, y: number) => boolean;
  /** The surroundings that count, if not all of the rectangle around it. */
  isNear?: (x: number, y: number) => boolean;
  /** What to fill in its place if there is nothing as large to fill it with. */
  halves?: () => Piece[];
}

const disc = (x: number, y: number, r: number): Piece => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r, has: (i, j) => (i - x) ** 2 + (j - y) ** 2 <= r * r });

/** A piece of a line, by points on it that are close to each other. */
function run(points: readonly (readonly [number, number])[], r: number): Piece {
  const [across, down] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const within = (far: number) => (i: number, j: number) => points.some(([x, y]) => (i - x) ** 2 + (j - y) ** 2 <= far * far);
  const middle = Math.ceil(points.length / 2);
  return {
    x0: Math.min(...across) - r, y0: Math.min(...down) - r, x1: Math.max(...across) + r, y1: Math.max(...down) + r,
    has: within(r), isNear: within(r + RING),
    ...(points.length > 1 && { halves: () => [run(points.slice(0, middle), r), run(points.slice(middle), r)] }),
  };
}

/** The two halves of any piece, across its longer side. Nothing if it is too small for that. */
function halvesOf(piece: Piece, width: number, height: number): Piece[] {
  const [x0, y0, x1, y1] = [Math.max(0, Math.floor(piece.x0)), Math.max(0, Math.floor(piece.y0)), Math.min(width - 1, piece.x1), Math.min(height - 1, piece.y1)];
  if (Math.max(x1 - x0, y1 - y0) <= SMALLEST) return [];
  const { has, isNear } = piece;
  const half = { x0, y0, x1, y1, has, ...(isNear && { isNear }) };
  const [x, y] = [Math.floor((x0 + x1) / 2), Math.floor((y0 + y1) / 2)];
  return x1 - x0 >= y1 - y0 ? [{ ...half, x1: x }, { ...half, x0: x + 1 }] : [{ ...half, y1: y }, { ...half, y0: y + 1 }];
}

function piecesOf({ circles, rects, lines }: Marks, width: number, height: number): Piece[] {
  const [across, down] = [(n: number) => (n * width) / 1_000, (n: number) => (n * height) / 1_000];
  const wider = (half: number) => Math.max(half * LARGER, half + MARGIN);
  const pieces = circles.map(({ x, y, radius }) => disc(across(x), down(y), wider(across(radius))));
  for (const rect of rects) {
    const [halfX, halfY] = [across(rect.width) / 2, down(rect.height) / 2];
    const [x, y] = [across(rect.x) + halfX, down(rect.y) + halfY];
    // A long word is not to grow much longer.
    const [w, h] = [Math.min(wider(halfX), halfX + 20), Math.min(wider(halfY), halfY + 20)];
    const [left, top, right, bottom] = [Math.max(0, x - w), Math.max(0, y - h), Math.min(width, x + w), Math.min(height, y + h)];
    const [columns, rows] = [Math.ceil((right - left) / TILE), Math.ceil((bottom - top) / TILE)];
    for (let b = 0; b < rows; b++) {
      for (let a = 0; a < columns; a++) {
        pieces.push({
          x0: left + (a * (right - left)) / columns, x1: left + ((a + 1) * (right - left)) / columns,
          y0: top + (b * (bottom - top)) / rows, y1: top + ((b + 1) * (bottom - top)) / rows,
          has: () => true,
        });
      }
    }
  }
  for (const { points, thickness } of lines) {
    const r = wider(across(thickness) / 2) + 2;
    const dense: [number, number][] = [];
    points.forEach((point, k) => {
      const [bx, by] = [across(point.x), down(point.y)];
      const before = points[k - 1];
      const [ax, ay] = before ? [across(before.x), down(before.y)] : [bx, by];
      const steps = Math.max(1, Math.ceil((2 * Math.hypot(bx - ax, by - ay)) / r));
      for (let i = before ? 1 : steps; i <= steps; i++) dense.push([ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps]);
    });
    let [from, length] = [0, 0];
    dense.forEach(([x, y], k) => {
      const next = dense[k + 1];
      if (next) length += Math.hypot(next[0] - x, next[1] - y);
      if (next && length < RUN) return;
      pieces.push(run(dense.slice(from, k + 1), r));
      [from, length] = [k + 1, 0];
    });
  }
  return pieces;
}

/**
 * Changes the picture in place, and gives the number of pieces of marks that no patch in all of it fits: they
 * stay as they are, so a picture with any is not for players. Where a grid of
 * squares of that many pixels is drawn, it is filled from whole squares away, so that the lines go on.
 */
export async function paintOut(canvas: Canvas, marks: Marks, signal: AbortSignal, square?: number): Promise<number> {
  const { width: W, height: H } = canvas;
  const ctx = canvas.getContext('2d');
  const image = ctx.getImageData(0, 0, W, H);
  const px = image.data;
  const placed = (piece: Piece) => {
    const inside: number[] = [];
    for (let j = Math.max(0, Math.floor(piece.y0)); j <= Math.min(H - 1, piece.y1); j++) {
      for (let i = Math.max(0, Math.floor(piece.x0)); i <= Math.min(W - 1, piece.x1); i++) if (piece.has(i, j)) inside.push(j * W + i);
    }
    return { ...piece, inside };
  };
  const pieces = piecesOf(marks, W, H).map(placed);
  const masked = new Uint8Array(W * H);
  for (const { inside } of pieces) for (const at of inside) masked[at] = 1;
  // How many pixels of marks lie in a rectangle. Taken once: a place that was filled is no source either.
  const sums = new Int32Array((W + 1) * (H + 1));
  for (let j = 0; j < H; j++) {
    for (let i = 0, row = 0; i < W; i++) sums[(j + 1) * (W + 1) + i + 1] = sums[j * (W + 1) + i + 1]! + (row += masked[j * W + i]!);
  }
  const marksIn = (x0: number, y0: number, x1: number, y1: number) => sums[y1 * (W + 1) + x1]! - sums[y0 * (W + 1) + x1]! - sums[y1 * (W + 1) + x0]! + sums[y0 * (W + 1) + x0]!;
  /** Which piece a pixel was last found to be of, counted from 1. */
  const owner = new Int32Array(W * H);

  let since = Date.now();
  /** From where the last pieces were filled. */
  const recent: [number, number][] = [];
  /** The sizes, with their surroundings, that nowhere in the picture is free of marks. What is as large need not be tried. */
  const nowhere: [number, number][] = [];
  let left = 0;
  const waiting = pieces.reverse();
  let index = -1;
  for (let piece = waiting.pop(); piece; piece = waiting.pop()) {
    index++;
    if (Date.now() - since > BREATHE_MS) {
      await new Promise((resolve) => setImmediate(resolve));
      since = Date.now();
    }
    signal.throwIfAborted();
    const { inside } = piece;
    if (!inside.length) continue;
    for (const at of inside) owner[at] = index + 1;
    const mine = (i: number, j: number) => i >= 0 && j >= 0 && i < W && j < H && owner[j * W + i] === index + 1;
    const [x0, y0, x1, y1] = [Math.max(0, Math.floor(piece.x0) - RING), Math.max(0, Math.floor(piece.y0) - RING), Math.min(W, Math.ceil(piece.x1) + RING), Math.min(H, Math.ceil(piece.y1) + RING)];
    const around: number[] = [];
    const edge: number[] = [];
    for (let j = y0; j < y1; j++) {
      for (let i = x0; i < x1; i++) {
        const at = j * W + i;
        if (masked[at] || owner[at] === index + 1) continue;
        if ([-3, 0, 3].some((a) => [-3, 0, 3].some((b) => mine(i + a, j + b)))) edge.push(at);
        if ((i + j * 3) % 7 === 0 && (piece.isNear?.(i, j) ?? true)) around.push(at * 4);
      }
    }
    // Mixed, always in the same way, so that a patch that is not alike shows it after a few points.
    const ring = Int32Array.from(around);
    for (let k = ring.length - 1, state = 1; k > 0; k--) {
      state = (state * 48_271) % 2_147_483_647;
      const other = state % (k + 1);
      [ring[k], ring[other]] = [ring[other]!, ring[k]!];
    }

    const isHopeless = nowhere.some(([w, h]) => x1 - x0 >= w && y1 - y0 >= h);
    let best = Infinity;
    let [bestX, bestY] = [0, 0];
    const look = (dx: number, dy: number) => {
      if (x0 + dx < 0 || y0 + dy < 0 || x1 + dx > W || y1 + dy > H || marksIn(x0 + dx, y0 + dy, x1 + dx, y1 + dy)) return;
      const by = (dy * W + dx) * 4;
      let sum = 0;
      for (let k = 0; k < ring.length && sum < best; k++) {
        const at = ring[k]!;
        sum += (px[at]! - px[at + by]!) ** 2 + (px[at + 1]! - px[at + by + 1]!) ** 2 + (px[at + 2]! - px[at + by + 2]!) ** 2;
      }
      if (sum < best) [best, bestX, bestY] = [sum, dx, dy];
    };
    /** Every pixel about the best place that was found. */
    const closer = (step: number) => {
      const [nearX, nearY] = [bestX, bestY];
      if (best < Infinity) for (let dy = nearY - step + 1; dy < nearY + step; dy++) for (let dx = nearX - step + 1; dx < nearX + step; dx++) look(dx, dy);
    };
    if (square && !isHopeless) {
      const most = Math.floor(REACH / square);
      for (let down = -most; down <= most; down++) {
        for (let across = -most; across <= most; across++) {
          // A line of the grid is drawn on whole pixels, and so may be one off.
          if (across || down) for (const a of [0, -1, 1]) for (const b of [0, -1, 1]) look(Math.round(across * square) + a, Math.round(down * square) + b);
        }
      }
    }
    // Smaller pieces keep the grid better than large ones from anywhere.
    if (best === Infinity && !isHopeless && !(square && piece.halves)) {
      // The next piece of a line often fits from the same side. A good patch found early ends the look at a bad one sooner.
      for (const [dx, dy] of recent) look(dx, dy);
      for (let dy = -REACH; dy <= REACH; dy += STEP) for (let dx = -REACH; dx <= REACH; dx += STEP) look(dx, dy);
      closer(STEP);
    }
    // A line that is halved finds something near more often.
    if (best === Infinity && !isHopeless && !piece.halves) {
      if (square) {
        for (let down = Math.ceil(-y0 / square); y1 + down * square <= H; down++) for (let across = Math.ceil(-x0 / square); x1 + across * square <= W; across++) look(Math.round(across * square), Math.round(down * square));
        closer(2);
      }
      if (best === Infinity) {
        for (let dy = -y0; dy <= H - y1; dy += FAR_STEP) for (let dx = -x0; dx <= W - x1; dx += FAR_STEP) look(dx, dy);
        closer(FAR_STEP);
      }
      if (best === Infinity) nowhere.push([x1 - x0, y1 - y0]);
    }
    if (best === Infinity) {
      const halves = piece.halves?.() ?? halvesOf(piece, W, H);
      if (halves.length) waiting.push(...halves.map(placed).reverse());
      else left++;
      continue;
    }

    recent.unshift([bestX, bestY]);
    recent.length = Math.min(recent.length, 8);
    const by = (bestY * W + bestX) * 4;
    const some = edge.filter((_, k) => k % Math.max(1, Math.floor(edge.length / EDGE)) === 0);
    const off = some.map((at) => [0, 1, 2].map((c) => px[at * 4 + c]! - px[at * 4 + by + c]!) as [number, number, number]);
    const filled = new Uint8ClampedArray(inside.length * 3);
    inside.forEach((at, k) => {
      const [i, j] = [at % W, Math.floor(at / W)];
      let [weight, r, g, b] = [0, 0, 0, 0];
      for (let e = 0; e < some.length; e++) {
        const from = some[e]!;
        const away = (i - (from % W)) ** 2 + (j - Math.floor(from / W)) ** 2;
        const share = 1 / (away * Math.sqrt(away));
        weight += share;
        r += share * off[e]![0];
        g += share * off[e]![1];
        b += share * off[e]![2];
      }
      const source = at * 4 + by;
      filled[k * 3] = px[source]! + (weight && r / weight);
      filled[k * 3 + 1] = px[source + 1]! + (weight && g / weight);
      filled[k * 3 + 2] = px[source + 2]! + (weight && b / weight);
    });
    inside.forEach((at, k) => {
      for (let c = 0; c < 3; c++) px[at * 4 + c] = filled[k * 3 + c]!;
      masked[at] = 0;
    });
  }
  ctx.putImageData(image, 0, 0);
  return left;
}
