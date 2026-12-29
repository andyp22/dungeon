/**
 * Draws a layout as a stone dungeon, seen from straight above. It holds no words, and nothing of
 * what players must not see: a secret door is wall, and a locked door is a door.
 */
import { type SKRSContext2D, createCanvas } from '@napi-rs/canvas';
import type { Layout, Prop, Segment, Square, Torch } from './layout';
import { type Random, randomFrom } from './random';

export const PIXELS = 100;
const WALL = 24;

type Context = SKRSContext2D;

const key = (col: number, row: number) => `${col},${row}`;

/** A grey-brown of this lightness, warmer or colder by chance. */
const stone = (light: number, random: Random, spread = 6) => {
  const l = light + random.int(-spread, spread);
  return `hsl(${random.int(24, 40)}, ${random.int(6, 12)}%, ${l}%)`;
};

function box(context: Context, x: number, y: number, width: number, height: number, radius: number, fill: string, line?: string, lineWidth = 3) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fillStyle = fill;
  context.fill();
  if (line) {
    context.strokeStyle = line;
    context.lineWidth = lineWidth;
    context.stroke();
  }
}

function disc(context: Context, x: number, y: number, radius: number, fill: string) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = fill;
  context.fill();
}

/** A stone of no particular shape. */
function lump(context: Context, x: number, y: number, radius: number, fill: string, random: Random, line?: string) {
  const corners = random.int(5, 8);
  context.beginPath();
  for (let i = 0; i < corners; i++) {
    const angle = ((i + random.next() * 0.6) / corners) * Math.PI * 2;
    const reach = radius * (0.65 + random.next() * 0.35);
    context[i === 0 ? 'moveTo' : 'lineTo'](x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
  }
  context.closePath();
  context.fillStyle = fill;
  context.fill();
  if (line) {
    context.strokeStyle = line;
    context.lineWidth = 2;
    context.stroke();
  }
}

function speckle(context: Context, x: number, y: number, count: number, random: Random) {
  for (let i = 0; i < count; i++) {
    context.fillStyle = random.next() < 0.5 ? 'rgba(0,0,0,0.16)' : 'rgba(255,245,230,0.10)';
    context.fillRect(x + random.int(3, PIXELS - 6), y + random.int(3, PIXELS - 6), random.int(1, 4), random.int(1, 4));
  }
}

function rock(context: Context, { col, row }: Square, random: Random) {
  const [x, y] = [col * PIXELS, row * PIXELS];
  for (let i = 0; i < 5; i++) lump(context, x + random.int(0, PIXELS), y + random.int(0, PIXELS), random.int(12, 34), stone(11, random, 3), random, '#100e0d');
  speckle(context, x, y, 14, random);
}

/** Flagstones: one, two or four to a square, so that the grid is in the floor. */
function flagstones(context: Context, { col, row }: Square, random: Random) {
  const [x, y] = [col * PIXELS, row * PIXELS];
  context.fillStyle = '#3b352f';
  context.fillRect(x, y, PIXELS, PIXELS);
  const slab = (left: number, top: number, width: number, height: number) =>
    box(context, x + left + 2, y + top + 2, width - 4, height - 4, 6, stone(48, random, 4));
  const half = PIXELS / 2 + random.int(-8, 8);
  const cut = random.pick(['whole', 'across', 'down', 'four'] as const);
  const rest = PIXELS - half;
  /** Left, top, width and height of each slab of the square. */
  const slabs = {
    whole: [[0, 0, PIXELS, PIXELS]],
    across: [[0, 0, PIXELS, half], [0, half, PIXELS, rest]],
    down: [[0, 0, half, PIXELS], [half, 0, rest, PIXELS]],
    four: [[0, 0, half, half], [half, 0, rest, half], [0, half, half, rest], [half, half, rest, rest]],
  }[cut] as [number, number, number, number][];
  for (const each of slabs) slab(...each);
  speckle(context, x, y, 26, random);
  if (random.next() < 0.14) {
    let [at, down] = [x + random.int(15, 85), y + random.int(15, 45)];
    context.beginPath();
    context.moveTo(at, down);
    for (let i = 0; i < 4; i++) context.lineTo((at += random.int(-12, 12)), (down += random.int(4, 12)));
    context.strokeStyle = 'rgba(30,24,20,0.55)';
    context.lineWidth = 2;
    context.stroke();
  }
}

interface Edge {
  /** The corner it starts at, in squares. */
  col: number;
  row: number;
  upright: boolean;
  kind: Segment['kind'];
}

/** Every wall and door one square long, in an order that does not depend on how they were joined. */
function edgesOf({ walls }: Layout): Edge[] {
  const edges: Edge[] = [];
  for (const { c: [x1, y1, x2, y2], kind } of walls) {
    const upright = x1 === x2;
    for (let i = 0; i < (upright ? y2 - y1 : x2 - x1); i++) edges.push({ col: x1 + (upright ? 0 : i), row: y1 + (upright ? i : 0), upright, kind });
  }
  return edges.sort((a, b) => a.row - b.row || a.col - b.col || Number(a.upright) - Number(b.upright));
}

/** A rectangle along an edge: `from` and `to` along it, `across` wide. */
function along({ col, row, upright }: Edge, from: number, to: number, across: number): [number, number, number, number] {
  const [x, y] = [col * PIXELS, row * PIXELS];
  return upright ? [x - across / 2, y + from, across, to - from] : [x + from, y - across / 2, to - from, across];
}

function shadow(context: Context, { col, row, upright }: Edge, floor: ReadonlySet<string>) {
  const [x, y] = [col * PIXELS, row * PIXELS];
  const reach = 34;
  for (const side of [-1, 1] as const) {
    const square = upright ? key(side < 0 ? col - 1 : col, row) : key(col, side < 0 ? row - 1 : row);
    if (!floor.has(square)) continue;
    const gradient = upright ? context.createLinearGradient(x, y, x + side * reach, y) : context.createLinearGradient(x, y, x, y + side * reach);
    gradient.addColorStop(0, 'rgba(12,9,7,0.55)');
    gradient.addColorStop(1, 'rgba(12,9,7,0)');
    context.fillStyle = gradient;
    if (upright) context.fillRect(side < 0 ? x - reach : x, y, reach, PIXELS);
    else context.fillRect(x, side < 0 ? y - reach : y, PIXELS, reach);
  }
}

function masonry(context: Context, edge: Edge, from: number, to: number, random: Random) {
  for (let at = from; at < to;) {
    const long = Math.min(to - at, random.int(22, 40));
    const [x, y, width, height] = along(edge, at, at + long, WALL - 8);
    box(context, x + 1, y + 1, Math.max(2, width - 2), Math.max(2, height - 2), 4, stone(34, random, 5));
    at += long;
  }
}

function wall(context: Context, edge: Edge, random: Random) {
  masonry(context, edge, 0, PIXELS, random);
}

function door(context: Context, edge: Edge, random: Random) {
  const jamb = 12;
  masonry(context, edge, 0, jamb, random);
  masonry(context, edge, PIXELS - jamb, PIXELS, random);
  const [x, y, width, height] = along(edge, jamb, PIXELS - jamb, 20);
  box(context, x, y, width, height, 3, '#7a4f2a', '#24150a', 3);
  context.fillStyle = 'rgba(30,18,8,0.55)';
  for (let at = 1; at < 5; at++) {
    const offset = (at * (PIXELS - 2 * jamb)) / 5;
    if (edge.upright) context.fillRect(x + 2, y + offset, width - 4, 2);
    else context.fillRect(x + offset, y + 2, 2, height - 4);
  }
  for (const at of [jamb + 10, PIXELS - jamb - 16]) {
    const [bx, by, bw, bh] = along(edge, at, at + 6, 22);
    box(context, bx, by, bw, bh, 1, '#2c2a29');
  }
}

/** The band the stones of the walls lie in, under all of them, so that corners close. */
function mortar(context: Context, edge: Edge) {
  const [x, y, width, height] = along(edge, -WALL / 2, PIXELS + WALL / 2, WALL);
  box(context, x, y, width, height, 3, '#151210');
}

/** Water is one pool where squares of it are side by side. */
function water(context: Context, pools: readonly Prop[], random: Random) {
  const wet = new Set(pools.map(({ col, row }) => key(col, row)));
  const shape = (grow: number, fill: string) => {
    for (const { col, row } of pools) {
      const reach = (c: number, r: number) => (wet.has(key(c, r)) ? 0 : 1);
      const inset = 12 - grow;
      const [left, right, top, bottom] = [reach(col - 1, row), reach(col + 1, row), reach(col, row - 1), reach(col, row + 1)];
      const radius = (a: number, b: number) => (a && b ? 34 : 0);
      context.beginPath();
      context.roundRect(
        col * PIXELS + left * inset, row * PIXELS + top * inset,
        PIXELS - (left + right) * inset, PIXELS - (top + bottom) * inset,
        [radius(left, top), radius(right, top), radius(right, bottom), radius(left, bottom)],
      );
      context.fillStyle = fill;
      context.fill();
    }
  };
  shape(6, '#4a4239');
  shape(0, '#2f5560');
  for (const { col, row } of pools) {
    for (let i = 0; i < 2; i++) {
      context.beginPath();
      context.arc(col * PIXELS + random.int(30, 70), row * PIXELS + random.int(30, 70), random.int(8, 18), Math.PI * 0.15, Math.PI * 0.85);
      context.strokeStyle = 'rgba(190,225,230,0.35)';
      context.lineWidth = 3;
      context.stroke();
    }
  }
}

const SHADE = 'rgba(12,9,7,0.4)';

const DRAW: Record<Exclude<Prop['kind'], 'water'>, (context: Context, x: number, y: number, width: number, height: number, random: Random) => void> = {
  pillar(context, x, y, _width, _height, random) {
    const [cx, cy] = [x + 50, y + 50];
    disc(context, cx + 9, cy + 11, 34, SHADE);
    disc(context, cx, cy, 34, '#1d1916');
    disc(context, cx, cy, 30, stone(38, random, 2));
    disc(context, cx - 4, cy - 4, 21, stone(52, random, 2));
  },
  rubble(context, x, y, _width, _height, random) {
    for (let i = 0; i < 9; i++) {
      const [cx, cy, radius] = [x + random.int(20, 80), y + random.int(20, 80), random.int(6, 17)];
      disc(context, cx + 4, cy + 5, radius * 0.8, SHADE);
      lump(context, cx, cy, radius, stone(42, random, 8), random, '#1d1916');
    }
  },
  stairs(context, x, y) {
    box(context, x + 6, y + 6, 88, 88, 4, '#26211d', '#15110e', 4);
    for (let i = 0; i < 6; i++) box(context, x + 12, y + 11 + i * 13, 76, 11, 2, `hsl(32, 9%, ${56 - i * 8}%)`);
  },
  table(context, x, y, width, height, random) {
    const flat = width >= height;
    const [w, h] = [width * PIXELS, height * PIXELS];
    for (let at = 50; at < (flat ? w : h); at += 70) {
      for (const side of [16, 84]) disc(context, flat ? x + at : x + side, flat ? y + side : y + at, 11, '#4e331c');
    }
    const [left, top, wide, high] = flat ? [x + 14, y + 26, w - 28, h - 52] : [x + 26, y + 14, w - 52, h - 28];
    box(context, left + 8, top + 10, wide, high, 8, SHADE);
    box(context, left, top, wide, high, 8, '#845a31', '#2b1a0c', 4);
    context.fillStyle = 'rgba(40,24,10,0.45)';
    for (let at = 14; at < (flat ? high : wide) - 4; at += 14) {
      if (flat) context.fillRect(left + 4, top + at, wide - 8, 2);
      else context.fillRect(left + at, top + 4, 2, high - 8);
    }
    for (let i = 0; i < 3; i++) disc(context, left + random.int(14, wide - 14), top + random.int(12, high - 12), 7, '#c2b59a');
  },
  altar(context, x, y, width) {
    const w = width * PIXELS;
    box(context, x + 20, y + 28, w - 24, 60, 4, SHADE);
    box(context, x + 12, y + 20, w - 24, 60, 4, '#9b938a', '#1d1916', 4);
    box(context, x + w / 2 - 22, y + 20, 44, 60, 0, '#6e2229');
    box(context, x + w / 2 - 22, y + 24, 44, 4, 0, '#c29a45');
    box(context, x + w / 2 - 22, y + 72, 44, 4, 0, '#c29a45');
    for (const at of [26, w - 26]) {
      disc(context, x + at, y + 50, 8, '#e8ddc0');
      disc(context, x + at, y + 50, 3, '#f3a93b');
    }
  },
  chest(context, x, y) {
    box(context, x + 26, y + 36, 60, 42, 6, SHADE);
    box(context, x + 20, y + 28, 60, 42, 6, '#6d4423', '#1f1208', 4);
    for (const at of [28, 66]) box(context, x + at, y + 28, 6, 42, 0, '#3a3634');
    box(context, x + 43, y + 46, 14, 14, 3, '#c29a45', '#3f2f10', 2);
  },
  crate(context, x, y, _width, _height, random) {
    for (const [cx, cy, size] of [[36, 36, 46], [66, 66, 36]] as const) {
      context.save();
      context.translate(x + cx, y + cy);
      context.rotate((random.next() - 0.5) * 0.5);
      const half = size / 2;
      box(context, -half + 6, -half + 7, size, size, 3, SHADE);
      box(context, -half, -half, size, size, 3, '#8c6a3e', '#2b1d0c', 4);
      context.beginPath();
      context.moveTo(-half + 4, -half + 4);
      context.lineTo(half - 4, half - 4);
      context.strokeStyle = '#5a421f';
      context.lineWidth = 7;
      context.stroke();
      context.strokeRect(-half + 6, -half + 6, size - 12, size - 12);
      context.restore();
    }
  },
};

/** A torch in its bracket on a wall. Its light is Foundry's. */
function torch(context: Context, { col, row, side }: Torch, random: Random) {
  const [dx, dy] = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }[side] as [number, number];
  const [wx, wy] = [col * PIXELS + 50 + dx * 50, row * PIXELS + 50 + dy * 50];
  const [x, y] = [wx - dx * 24, wy - dy * 24];
  const glow = context.createRadialGradient(x, y, 2, x, y, 46);
  glow.addColorStop(0, 'rgba(255,176,70,0.55)');
  glow.addColorStop(1, 'rgba(255,140,40,0)');
  disc(context, x, y, 46, glow as unknown as string);
  context.beginPath();
  context.moveTo(wx - dx * 10, wy - dy * 10);
  context.lineTo(x, y);
  context.strokeStyle = '#2a1c10';
  context.lineWidth = 9;
  context.stroke();
  lump(context, x, y, 12, '#f08a24', random);
  disc(context, x, y, 5, '#ffe08a');
}

export async function draw(layout: Layout, seed: string): Promise<{ image: Buffer; width: number; height: number }> {
  const { columns, rows } = layout;
  const [width, height] = [columns * PIXELS, rows * PIXELS];
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  /** Each thing has its own chance, so that one does not change how the next is drawn. */
  const chance = (...of: (string | number)[]) => randomFrom([seed, ...of].join('/'));

  const floor = new Set([...layout.rooms, ...layout.corridors].flatMap(({ squares }) => squares.map(({ col, row }) => key(col, row))));
  context.fillStyle = '#171514';
  context.fillRect(0, 0, width, height);
  const squares = Array.from({ length: columns * rows }, (_, i) => ({ col: i % columns, row: Math.floor(i / columns) }));
  // All the rock before any floor, which its stones must not lie on.
  for (const square of squares) if (!floor.has(key(square.col, square.row))) rock(context, square, chance('rock', square.col, square.row));
  for (const square of squares) if (floor.has(key(square.col, square.row))) flagstones(context, square, chance('floor', square.col, square.row));

  water(context, layout.props.filter(({ kind }) => kind === 'water'), chance('water'));
  const edges = edgesOf(layout);
  const shut = (edge: Edge) => edge.kind === 'wall' || edge.kind === 'secret';
  for (const edge of edges) if (shut(edge)) shadow(context, edge, floor);
  for (const { kind, col, row, width: wide, height: high } of layout.props) {
    if (kind !== 'water') DRAW[kind](context, col * PIXELS, row * PIXELS, wide, high, chance('prop', col, row));
  }
  for (const edge of edges) if (shut(edge)) mortar(context, edge);
  for (const edge of edges) (shut(edge) ? wall : door)(context, edge, chance('edge', edge.col, edge.row, Number(edge.upright)));
  for (const each of layout.torches) torch(context, each, chance('torch', each.col, each.row, each.side));

  return { image: await canvas.encode('webp', 88), width, height };
}
