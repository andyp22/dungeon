// Made-up maps for tests: blotches of colour that a seed settles, with a grid if one is asked for.
import { type Canvas, createCanvas, loadImage } from '@napi-rs/canvas';
import type { FloorPlan } from './floor-plan';
import type { Marks } from './paint-out';
import type { MapRow } from './versions';

export interface MadeUp {
  width?: number;
  height?: number;
  seed?: number;
  /** Pixels a square, in both directions or in each. */
  grid?: number | [number, number];
  /** Where the first line is. */
  from?: number;
  /** How thick its lines are, in pixels, and their colour. */
  thick?: number;
  line?: string;
  /** Soft shades with a grain in place of the blotches, as a scan of a painting has. */
  painted?: boolean;
  /** Parts that are black, in pixels: left, top, width and height. */
  black?: [number, number, number, number][];
  /** Saved as a JPEG of this quality before, as what is in a PDF often was. */
  jpeg?: number;
  /** A word written on it. */
  mark?: string;
  /** Tiles of a floor in one part of it, which are no grid. */
  tiles?: number;
}

/** The same numbers every time. */
function random(seed: number) {
  let state = seed;
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
}

/** Such a map before it is saved, which takes longer than all the rest. */
export function testDrawing({ width = 1_000, height = 800, seed = 1, grid, from = 0, thick = 1, line = 'rgba(0, 0, 0, 0.45)', painted, black = [], mark, tiles }: Omit<MadeUp, 'jpeg'> = {}): Canvas {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  // Drawn as large as the picture, so that one of another size shows the same.
  ctx.scale(width / 1_000, height / 800);
  const next = random(seed);
  ctx.fillStyle = '#7a8a5a';
  ctx.fillRect(0, 0, 1_000, 800);
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = `rgb(${Array.from({ length: 3 }, () => Math.floor(40 + next() * 180)).join(',')})`;
    const size = 5 + next() * (i < 40 ? 250 : 40);
    ctx.fillRect(next() * 1_000 - 20, next() * 800 - 20, size, size * (0.3 + next()));
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (painted) {
    const image = ctx.createImageData(width, height);
    const { data } = image;
    // Worked out once each, as there are millions of pixels.
    const [across, along] = [Array.from({ length: width }, (_, x) => Math.sin(x / 90 + seed)), Array.from({ length: width + 2 * height }, (_, n) => 25 * Math.sin(n / 31))];
    for (let y = 0, at = 0; y < height; y++) {
      const down = Math.cos(y / 70);
      for (let x = 0; x < width; x++, at += 4) {
        const shade = 130 + 45 * across[x]! * down + along[x + 2 * y]! + 50 * (next() - 0.5);
        data[at] = shade + 15;
        data[at + 1] = shade;
        data[at + 2] = shade - 25;
        data[at + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  }
  if (tiles) {
    ctx.strokeStyle = '#222';
    for (let at = 0; at <= width / 6; at += tiles) ctx.strokeRect(at, 0, tiles, height / 6);
  }
  if (grid) {
    const [across, down] = typeof grid === 'number' ? [grid, grid] : grid;
    ctx.fillStyle = line;
    for (let x = from; x < width; x += across) ctx.fillRect(Math.round(x), 0, thick, height);
    for (let y = from; y < height; y += down) ctx.fillRect(0, Math.round(y), width, thick);
  }
  ctx.fillStyle = '#000';
  for (const part of black) ctx.fillRect(...part);
  if (mark) {
    ctx.fillStyle = '#c00';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText(mark, width / 2, height / 2);
  }
  return canvas;
}

export function testMap(made: Omit<MadeUp, 'jpeg'> = {}, kind: 'png' | 'jpg' | 'webp' = 'png'): Buffer {
  const canvas = testDrawing(made);
  return kind === 'png' ? canvas.toBuffer('image/png') : kind === 'jpg' ? canvas.toBuffer('image/jpeg', 85) : canvas.toBuffer('image/webp', 85);
}

/** The same, saved as a JPEG in between, so that it has the blocks of one. */
export async function testScan({ jpeg = 60, ...made }: MadeUp): Promise<Canvas> {
  const canvas = testDrawing(made);
  canvas.getContext('2d').drawImage(await loadImage(canvas.toBuffer('image/jpeg', jpeg)), 0, 0);
  return canvas;
}

/** One floor of a building that has several: the ground and the walls around it are the same on each, what is inside is not. */
export function testFloor(outline: 'house' | 'tower', floor: number, { width = 1_000, height = 1_000 } = {}): Buffer {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.scale(width / 1_000, height / 1_000);
  const garden = random(99);
  ctx.fillStyle = '#6d8f4e';
  ctx.fillRect(0, 0, 1_000, 1_000);
  for (let i = 0; i < 80; i++) {
    ctx.fillStyle = '#4c6b35';
    ctx.fillRect(garden() * 1_000, garden() * 1_000, 20, 20);
  }
  ctx.fillStyle = '#b08d5b';
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 16;
  ctx.beginPath();
  if (outline === 'house') ctx.rect(200, 250, 600, 500);
  else ctx.arc(500, 500, 280, 0, 7);
  ctx.fill();
  ctx.stroke();
  const next = random(floor * 1_000 + 7);
  ctx.lineWidth = 12;
  // A wall across, and some furniture.
  const at = 380 + next() * 240;
  ctx.beginPath();
  if (floor % 2) ctx.rect(at, 300, 0.1, 400);
  else ctx.rect(300, at, 400, 0.1);
  ctx.stroke();
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = ['#5a3d22', '#8c2f2f', '#d9cfa5'][i % 3]!;
    ctx.fillRect(330 + next() * 300, 320 + next() * 300, 30 + next() * 40, 30 + next() * 40);
  }
  return canvas.toBuffer('image/png');
}

/** One floor of a house that is the same but for its thin inner walls, which are a share of the width thick. */
export function testPlan(floor: number, { side = 2_000, wall = 0.004, grid, mark }: { side?: number; wall?: number; grid?: number; mark?: string } = {}, kind: 'png' | 'jpg' = 'png'): Buffer {
  const canvas = createCanvas(side, side);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#6d8f4e';
  ctx.fillRect(0, 0, side, side);
  ctx.fillStyle = '#b08d5b';
  ctx.strokeStyle = '#3a2a1a';
  ctx.lineWidth = side * 0.012;
  ctx.fillRect(side * 0.15, side * 0.2, side * 0.7, side * 0.6);
  ctx.strokeRect(side * 0.15, side * 0.2, side * 0.7, side * 0.6);
  ctx.fillStyle = '#3a2a1a';
  // Two rooms side by side on every floor, but not of the same size.
  const at = [0.35, 0.5, 0.62][(floor - 1) % 3]!;
  ctx.fillRect(side * at, side * 0.2, side * wall, side * 0.6);
  ctx.fillRect(side * at, side * (0.38 + 0.08 * (floor % 3)), side * (0.85 - at), side * wall);
  if (grid) for (let line = 0; line < side; line += grid) for (const [x, y, w, h] of [[line, 0, 1, side], [0, line, side, 1]] as const) ctx.fillRect(x, y, w, h);
  if (mark) {
    ctx.fillStyle = '#f00';
    ctx.font = `bold ${side * 0.018}px sans-serif`;
    ctx.fillText(mark, side * 0.25, side * 0.3);
  }
  return kind === 'png' ? canvas.toBuffer('image/png') : canvas.toBuffer('image/jpeg', 85);
}

type Wall = [x1: number, y1: number, x2: number, y2: number];
/** The four walls of a room, in squares. */
export const testRoom = (x1: number, y1: number, x2: number, y2: number): Wall[] => [[x1, y1, x2, y1], [x1, y2, x2, y2], [x1, y1, x1, y2], [x2, y1, x2, y2]];

/** Thin walls on paper, given in squares and as many pixels `thick`, and with `lines` those of a grid of squares of that size. */
export function testWalls(square: number, walls: Wall[], { width, height, thick, frame, lines, line = '#222', of = 1, floor }: { width: number; height: number; thick: number; frame?: boolean; lines?: number; line?: string; of?: number; floor?: string }): Canvas {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e8e0cc';
  ctx.fillRect(0, 0, width, height);
  if (floor) {
    ctx.fillStyle = floor;
    for (let n = 0; n < walls.length; n += 4) ctx.fillRect(walls[n]![0] * square, walls[n]![1] * square, (walls[n]![2] - walls[n]![0]) * square, (walls[n + 1]![3] - walls[n]![1]) * square);
  }
  ctx.fillStyle = line;
  for (let at = 0; lines && at < width; at += lines) for (const [x, y, w, h] of [[at, 0, of, height], [0, at, width, of]] as const) ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#222';
  for (const [x1, y1, x2, y2] of walls) ctx.fillRect(x1 * square, y1 * square, (x2 - x1) * square + thick, (y2 - y1) * square + thick);
  if (frame) for (const [x, y, w, h] of [[10, 10, width - 20, 6], [10, height - 16, width - 20, 6], [10, 10, 6, height - 20], [width - 16, 10, 6, height - 20]] as const) ctx.fillRect(x, y, w, h);
  return canvas;
}

/** A picture that was looked at, and that players may see. */
export const testRow = (hash: string, more: Partial<MapRow> = {}): MapRow => ({
  hash, inPdf: false, used: true, width: 1_000, height: 800, grid: { size: 72, x: 0, y: 0 }, print: 'AAAA', isMap: true, forPlayers: true, gridDrawn: true, feet: 5,
  place: 'A mill', description: 'By a river', area: null, marks: [NO_MARKS], byHand: null, clean: false, shown: null, floorPlan: null, planOf: null, ...more,
});
export const NO_MARKS: Marks = { circles: [], rects: [], lines: [] };

/** The squares of `testRooms`, in pixels, and its size in them. */
export const ROOM_MAP = { size: 40, columns: 24, rows: 15 };
type Box = [left: number, top: number, right: number, bottom: number];

/** Light rooms in dark rock, given in squares, with doors drawn as brown lines, and with `lines` the squares. All may be larger, with the same on it. */
export function testRooms({ rooms = [], doors = [], scale = 1, rock = '#2a2622', ground = '#d8ceb4', letter, lines }: { rooms?: Box[]; doors?: Box[]; scale?: number; lines?: boolean; rock?: string; ground?: string; letter?: [string, number, number] }) {
  const { size, columns, rows } = ROOM_MAP;
  const canvas = createCanvas(columns * size * scale, rows * size * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(size * scale, size * scale);
  ctx.fillStyle = rock;
  ctx.fillRect(0, 0, columns, rows);
  ctx.fillStyle = ground;
  for (const [left, top, right, bottom] of rooms) ctx.fillRect(left, top, right - left, bottom - top);
  ctx.strokeStyle = '#6b3e14';
  ctx.lineWidth = 0.15;
  for (const [x1, y1, x2, y2] of doors) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  if (lines) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    for (let x = 0; x < columns; x++) ctx.fillRect(x, 0, 2 / size / scale, rows);
    for (let y = 0; y < rows; y++) ctx.fillRect(0, y, columns, 2 / size / scale);
  }
  if (letter) {
    ctx.fillStyle = '#a00';
    ctx.font = 'bold 0.5px sans-serif';
    ctx.fillText(...letter);
  }
  return canvas;
}

/** What a model says of such a map: rooms by their corners or their box, and doors, all given in squares. */
export function testFloorPlan(rooms: { box?: Box; corners?: [number, number][]; label?: string; plan?: number; outdoors?: boolean }[], doors: { c: Box; kind?: 'door' | 'locked' | 'secret' }[] = []): FloorPlan {
  const place = (x: number, y: number) => ({ x: (1_000 * x) / ROOM_MAP.columns, y: (1_000 * y) / ROOM_MAP.rows });
  return {
    inside: true,
    rooms: rooms.map(({ box: [left, top, right, bottom] = [0, 0, 0, 0], corners = [[left, top], [right, top], [right, bottom], [left, bottom]], label = null, plan = 1, outdoors = false }) => ({
      outline: corners.map(([x, y]) => place(x, y)), outdoors, label, plan,
    })),
    doors: doors.map(({ c: [x1, y1, x2, y2], kind = 'door' }) => ({ from: place(x1, y1), to: place(x2, y2), kind })),
  };
}
