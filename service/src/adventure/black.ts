// The parts of a picture in a PDF that are black because its page shows something else there.
import type { Canvas } from '@napi-rs/canvas';

/** No channel of what is black is above this, of 255: a JPEG leaves it no cleaner. */
const BLACK = 8;
/** Such a part is found by square tiles of this many pixels that are all black, at least so many of them together. */
const TILE = 16;
const LEAST = 64;
/** Near its border a JPEG makes it lighter, up to this, and so as far as this from the tiles that are all black. */
const NEARLY = { black: 16, reach: 2 * TILE };
/** The last pixels of it can be lighter still. They are only taken if the map is lighter than that right behind them. */
const RIM = { black: 40, width: 8 };

/** The tiles of all black parts that lie at an edge and are large enough, as numbers of tiles. */
function tilesOf(light: Uint8Array, width: number, height: number): number[] {
  const [columns, rows] = [Math.floor(width / TILE), Math.floor(height / TILE)];
  const isBlack = (tile: number) => {
    const from = Math.floor(tile / columns) * TILE * width + (tile % columns) * TILE;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) if (light[from + y * width + x]! > BLACK) return false;
    return true;
  };
  const waiting = Uint8Array.from({ length: columns * rows }, (_, tile) => Number(isBlack(tile)));
  const found: number[] = [];
  for (let start = 0; start < waiting.length; start++) {
    if (!waiting[start]) continue;
    waiting[start] = 0;
    const part = [start];
    let isAtEdge = false;
    // It grows while it is gone through.
    for (const tile of part) {
      const [column, row] = [tile % columns, Math.floor(tile / columns)];
      isAtEdge ||= column === 0 || row === 0 || column === columns - 1 || row === rows - 1;
      for (const [next, isThere] of [[tile - 1, column > 0], [tile + 1, column < columns - 1], [tile - columns, row > 0], [tile + columns, row < rows - 1]] as const) {
        if (!isThere || !waiting[next]) continue;
        waiting[next] = 0;
        part.push(next);
      }
    }
    if (isAtEdge && part.length >= LEAST) for (const tile of part) found.push(tile);
  }
  return found;
}

/**
 * Makes the black parts at the edges of a picture white, to their border, and changes nothing else. Only for
 * pictures from PDFs: in a file, what is black at the edge belongs to the map. Gives the same canvas.
 */
export function whiten(canvas: Canvas): Canvas {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const image = ctx.getImageData(0, 0, width, height);
  const { data } = image;
  const light = new Uint8Array(width * height);
  for (let i = 0; i < light.length; i++) light[i] = Math.max(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
  const tiles = tilesOf(light, width, height);
  if (!tiles.length) return canvas;

  const columns = Math.floor(width / TILE);
  const NEAR = 1;
  const WIDE = 2;
  const FOUND = 3;
  const state = new Uint8Array(width * height);
  for (const tile of tiles) {
    const [left, top] = [(tile % columns) * TILE, Math.floor(tile / columns) * TILE];
    for (let y = Math.max(0, top - NEARLY.reach); y < Math.min(height, top + TILE + NEARLY.reach); y++) {
      state.fill(NEAR, y * width + Math.max(0, left - NEARLY.reach), y * width + Math.min(width, left + TILE + NEARLY.reach));
    }
  }
  // What is as wide as a tile there. A wall of the map that leads to it is thinner.
  const sides = new Uint16Array(width);
  for (let y = 0, at = 0; y < height; y++) {
    let run = 0;
    for (let x = 0; x < width; x++, at++) {
      run = state[at] && light[at]! <= NEARLY.black ? Math.min(TILE, run + 1) : 0;
      sides[x] = run === TILE ? sides[x]! + 1 : 0;
      if (sides[x]! < TILE) continue;
      // All but its last row is marked already if there was a square right above.
      for (let up = sides[x] === TILE ? TILE - 1 : 0; up >= 0; up--) state.fill(WIDE, at - up * width - TILE + 1, at - up * width + 1);
      sides[x] = TILE;
    }
  }
  const part: number[] = [];
  const take = (at: number) => {
    if (state[at] !== WIDE) return;
    state[at] = FOUND;
    part.push(at);
  };
  for (const tile of tiles) take(Math.floor(tile / columns) * TILE * width + (tile % columns) * TILE);
  for (const at of part) {
    const x = at % width;
    if (x > 0) take(at - 1);
    if (x < width - 1) take(at + 1);
    if (at >= width) take(at - width);
    if (at + width < state.length) take(at + width);
  }

  const rim = (at: number, step: number, room: number) => {
    let far = 0;
    while (far < room && far <= RIM.width && state[at + (far + 1) * step] !== FOUND && light[at + (far + 1) * step]! <= RIM.black) far++;
    if (far <= RIM.width) for (; far > 0; far--) state[at + far * step] = FOUND;
  };
  // Across first, so that the corners are reached from there.
  for (const at of part) {
    const x = at % width;
    rim(at, -1, x);
    rim(at, 1, width - 1 - x);
  }
  for (let at = 0; at < state.length; at++) {
    if (state[at] !== FOUND) continue;
    const y = Math.floor(at / width);
    rim(at, -width, y);
    rim(at, width, height - 1 - y);
  }
  for (let at = 0; at < state.length; at++) if (state[at] === FOUND) data.fill(255, at * 4, at * 4 + 4);
  ctx.putImageData(image, 0, 0);
  return canvas;
}
