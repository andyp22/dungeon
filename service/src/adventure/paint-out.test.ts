import { type Canvas, createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { type Marks, copyParts, joined, paintOut } from './paint-out';
import { resized } from './picture';
import { testMap, testScan } from './test-map';

const NOTHING: Marks = { circles: [], rects: [], lines: [] };
const signal = new AbortController().signal;

async function canvasOf(made: Parameters<typeof testMap>[0]): Promise<Canvas> {
  const image = await loadImage(testMap(made));
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas;
}
const pixels = (canvas: Canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
/** How many pixels are of the pure red that marks are drawn in here. */
const red = (canvas: Canvas) => {
  const data = pixels(canvas);
  let found = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i]! > 230 && data[i + 1]! < 25 && data[i + 2]! < 25) found++;
  return found;
};

/** A map of flat ground with a grid, so that what should be under a mark is known. */
function plain(width = 1_200, height = 800): Canvas {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#9aa06c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#333';
  for (let x = 0; x < width; x += 60) ctx.fillRect(x, 0, 2, height);
  for (let y = 0; y < height; y += 60) ctx.fillRect(0, y, width, 2);
  return canvas;
}

describe('copying parts of a map over others', () => {
  it('goes in the order that was given, each from the picture as it is by then', () => {
    const canvas = createCanvas(100, 50);
    const ctx = canvas.getContext('2d');
    for (const [x, color] of [[0, '#f00'], [50, '#00f']] as const) {
      ctx.fillStyle = color;
      ctx.fillRect(x, 0, 50, 50);
    }
    copyParts(canvas, [
      { x: 100, y: 0, width: 100, height: 400, from: { x: 600, y: 0 } },
      { x: 300, y: 400, width: 100, height: 400, from: { x: 100, y: 0 } },
    ]);
    const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
    expect([at(10, 0), at(19, 19), at(9, 0), at(20, 0), at(10, 20), at(30, 20), at(39, 39), at(30, 19)]).toEqual([[0, 0, 255], [0, 0, 255], [255, 0, 0], [255, 0, 0], [255, 0, 0], [0, 0, 255], [0, 0, 255], [255, 0, 0]]);
  });
});

describe('painting marks out', () => {
  it('leaves nothing of numbers, a legend and a dashed line, and has the grid go on through them', async () => {
    const canvas = plain();
    const before = pixels(canvas).slice();
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = ctx.strokeStyle = '#f00';
    for (const x of [300, 330]) {
      ctx.beginPath();
      ctx.arc(x, 250, 16, 0, 7);
      ctx.fill();
    }
    ctx.fillRect(700, 500, 300, 150);
    ctx.lineWidth = 6;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.moveTo(100, 600);
    ctx.lineTo(400, 700);
    ctx.lineTo(500, 640);
    ctx.stroke();
    expect(red(canvas)).toBeGreaterThan(40_000);

    // As a model gives them: in thousandths, and no larger than they look.
    const [w, h] = [1_200, 800].map((side) => (n: number) => (n / side) * 1_000) as [(n: number) => number, (n: number) => number];
    await paintOut(canvas, {
      circles: [{ x: w(300), y: h(250), radius: w(16) }, { x: w(330), y: h(250), radius: w(16) }],
      rects: [{ x: w(700), y: h(500), width: w(300), height: h(150) }],
      lines: [{ points: [{ x: w(100), y: h(600) }, { x: w(400), y: h(700) }, { x: w(500), y: h(640) }], thickness: w(6) }],
    }, signal);
    expect(red(canvas)).toBe(0);
    const after = pixels(canvas);
    let wrong = 0;
    for (let i = 0; i < after.length; i += 4) if (Math.abs(after[i]! - before[i]!) > 30) wrong++;
    // Of some 60,000 pixels that were covered.
    expect(wrong).toBeLessThan(300);
  });

  // What is copied bit by bit from places where the grid lies otherwise leaves a row of small ticks, which shows the way as the line did.
  it.each([
    ['a slanting line', [[100, 150], [1_050, 620]]],
    ['one that is nearly level', [[80, 390], [1_100, 420]]],
    ['a winding one that is given by many points', Array.from({ length: 50 }, (_, i) => [100 + i * 20, 400 + Math.sin(i / 6) * 220])],
  ])('leaves no trail along %s on a map with a grid', async (_case, points) => {
    const [width, height] = [1_200, 800];
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    // Ground of many stones, on which the thin lines of the grid are not what stands out most.
    let state = 1;
    const next = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let i = 0; i < 9_000; i++) {
      const light = 110 + next() * 90;
      ctx.fillStyle = `rgb(${light}, ${light - 8}, ${light - 30})`;
      ctx.fillRect(next() * width - 20, next() * height - 20, 8 + next() * 40, 8 + next() * 40);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    for (let x = 0; x < width; x += 72) ctx.fillRect(x, 0, 1, height);
    for (let y = 0; y < height; y += 72) ctx.fillRect(0, y, width, 1);
    const before = pixels(canvas).slice();
    ctx.strokeStyle = '#f00';
    ctx.lineWidth = 6;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x!, y!);
    ctx.stroke();
    await paintOut(canvas, { ...NOTHING, lines: [{ points: points.map(([x, y]) => ({ x: (x! / width) * 1_000, y: (y! / height) * 1_000 })), thickness: 5 }] }, signal, 72);
    expect(red(canvas)).toBe(0);
    const after = pixels(canvas);
    /** How much darker a short stroke through this place is than what is at both sides of it. */
    const stroke = (data: Uint8ClampedArray, x: number, y: number, [across, down]: readonly [number, number]) => {
      let sum = 0;
      for (let along = -3; along <= 3; along++) {
        const at = ((y + along * across) * width + x + along * down) * 4;
        const aside = (across + down * width) * 8;
        sum += Math.min(data[at - aside]!, data[at + aside]!) - data[at]!;
      }
      return sum / 7;
    };
    let [covered, wrong] = [0, 0];
    for (let y = 4; y < height - 4; y++) {
      for (let x = 4; x < width - 4; x++) {
        if (after[(y * width + x) * 4] === before[(y * width + x) * 4]) continue;
        covered++;
        // A piece of the grid that is where none was, or none where one was.
        for (const [way, onGrid] of [[[1, 0], x % 72 === 0], [[0, 1], y % 72 === 0]] as const) if (stroke(after, x, y, way) > 22 !== onGrid) wrong++;
      }
    }
    expect(covered).toBeGreaterThan(8_000);
    expect(wrong).toBeLessThan(covered / 100);
  }, 30_000);

  it('changes nothing but the marks and a little around them', async () => {
    const canvas = await canvasOf({});
    const before = pixels(canvas).slice();
    await paintOut(canvas, { ...NOTHING, circles: [{ x: 500, y: 500, radius: 20 }] }, signal);
    const after = pixels(canvas);
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 1_000; x++) {
        const at = (y * 1_000 + x) * 4;
        if (Math.hypot(x - 500, y - 400) > 27 && after[at] !== before[at]) throw new Error(`changed at ${x},${y}`);
      }
    }
  });

  const covers = (marks: Partial<Marks>): Marks => ({ ...NOTHING, ...marks });
  it.each([
    ['a large circle on a large scan with a grid', { width: 3_000, height: 2_400, grid: 100, thick: 9, jpeg: 40 }, 72, covers({ circles: [{ x: 500, y: 500, radius: 100 }] })],
    ['a large rectangle', { width: 2_400, height: 2_000 }, undefined, covers({ rects: [{ x: 100, y: 100, width: 600, height: 700 }] })],
    ['a circle that leaves only the corners', { width: 1_000, height: 800 }, undefined, covers({ circles: [{ x: 500, y: 500, radius: 375 }] })],
    ['a thick line', { width: 1_600, height: 1_200 }, undefined, covers({ lines: [{ points: [{ x: 300, y: 300 }, { x: 700, y: 700 }], thickness: 350 }] })],
  ])('finds something for %s, however far away', async (_case, made, square, marks) => {
    const scan = await testScan({ painted: true, jpeg: 90, ...made });
    // As it is worked on: with squares of 72 pixels.
    const canvas = square ? resized(scan, 2_160, 1_728) : scan;
    const ctx = canvas.getContext('2d');
    const [w, h] = [canvas.width / 1_000, canvas.height / 1_000];
    ctx.fillStyle = ctx.strokeStyle = '#f00';
    for (const { x, y, radius } of marks.circles) {
      ctx.beginPath();
      ctx.arc(x * w, y * h, radius * w, 0, 7);
      ctx.fill();
    }
    for (const { x, y, width, height } of marks.rects) ctx.fillRect(x * w, y * h, width * w, height * h);
    for (const { points, thickness } of marks.lines) {
      ctx.lineWidth = thickness * w;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const { x, y } of points) ctx.lineTo(x * w, y * h);
      ctx.stroke();
    }
    expect(red(canvas)).toBeGreaterThan(100_000);
    expect(await paintOut(canvas, marks, signal, square)).toBe(0);
    expect(red(canvas)).toBe(0);
  }, 60_000);

  it('says how much it could not paint, as when nothing is left to fill it with', async () => {
    const canvas = plain();
    const before = pixels(canvas).slice();
    expect(await paintOut(canvas, { ...NOTHING, rects: [{ x: 0, y: 0, width: 1_000, height: 1_000 }] }, signal)).toBeGreaterThan(0);
    expect(Buffer.from(pixels(canvas)).equals(Buffer.from(before))).toBe(true);
    expect(await paintOut(canvas, NOTHING, signal)).toBe(0);
  }, 20_000);

  it('bears marks at and over the edge, and ones that cover everything', async () => {
    const canvas = await canvasOf({});
    await paintOut(canvas, { circles: [{ x: 0, y: 0, radius: 30 }, { x: 1_000, y: 1_000, radius: 5 }], rects: [{ x: 950, y: 0, width: 500, height: 60 }], lines: [{ points: [{ x: 0, y: 500 }, { x: 0, y: 500 }], thickness: 0 }] }, signal);
    await paintOut(canvas, { ...NOTHING, rects: [{ x: 0, y: 0, width: 1_000, height: 1_000 }] }, signal);
    expect(canvas).toMatchObject({ width: 1_000, height: 800 });
  });

  it('stops when it is called off', async () => {
    const stop = new AbortController();
    const canvas = plain();
    const painting = paintOut(canvas, { ...NOTHING, circles: Array.from({ length: 200 }, (_, i) => ({ x: (i % 20) * 50, y: Math.floor(i / 20) * 90, radius: 12 })) }, stop.signal);
    setImmediate(() => stop.abort(new Error('off')));
    await expect(painting).rejects.toThrow('off');
  });
});

it('puts marks of a part of a picture where they are in the whole', () => {
  const part = { x: 450, y: 0, width: 550, height: 550 };
  expect(joined([
    { part: { x: 0, y: 0, width: 1_000, height: 1_000 }, marks: { ...NOTHING, rects: [{ x: 1, y: 2, width: 3, height: 4 }] } },
    { part, marks: { circles: [{ x: 100, y: 200, radius: 10 }], rects: [{ x: 0, y: 1_000, width: 100, height: 200 }], lines: [{ points: [{ x: 1_000, y: 1_000 }], thickness: 20 }] } },
  ])).toEqual({
    circles: [{ x: 505, y: 110, radius: 5.5 }],
    rects: [{ x: 1, y: 2, width: 3, height: 4 }, { x: 450, y: 550, width: 55, height: 110 }],
    lines: [{ points: [{ x: 1_000, y: 550 }], thickness: 11 }],
  });
});
