import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import { cut, decode } from './picture';
import { sameMap } from './same';
import { testFloor, testMap, testPlan } from './test-map';

// Smaller ones are never taken for the same. Each comparison takes about half a second, so what has grids, squares and walls on lines is in files of its own.
vi.setConfig({ testTimeout: 60_000 });

const same = async (a: Buffer, b: Buffer) => {
  return sameMap(await decode(a), await decode(b));
};

describe('two pictures are surely one map', () => {
  it.each([
    ['one has letters', testPlan(1, { mark: 'A1' })],
    ['one is larger', testPlan(1, { side: 2_600 })],
    ['one was saved with losses', testPlan(1, { mark: '7' }, 'jpg')],
  ])('when %s', async (_case, other) => {
    expect(await same(testPlan(1), other)).toBe(true);
  });

  it('when there are many colours, and one is of another size and saved with losses', async () => {
    const large = { width: 2_400, height: 1_920 };
    expect(await same(testMap(large), testMap({ width: 2_000, height: 1_600, mark: 'B' }, 'jpg'))).toBe(true);
  });
});

describe('two pictures may be two maps', () => {
  it.each([0.002, 0.004, 0.007])('when only inner walls of %d of the width differ', async (wall) => {
    const [first, second, saved] = [await decode(testPlan(1, { wall })), await decode(testPlan(2, { wall })), await decode(testPlan(3, { wall, side: 1_600, mark: 'A1' }, 'jpg'))];
    for (const [a, b] of [[first, second], [first, saved], [saved, second]] as const) expect(sameMap(a, b)).toBe(false);
  });

  it('when a wall is hardly of another colour than the floor', async () => {
    const [one, other] = [await decode(testPlan(1)), await decode(testPlan(1))];
    const ctx = other.getContext('2d');
    ctx.fillStyle = '#c09d6b';
    ctx.fillRect(1_200, 500, 8, 300);
    expect(sameMap(one, other)).toBe(false);
  });

  it('when a wall that differs is no longer than a word, but thin', async () => {
    const [one, other] = [await decode(testPlan(1)), await decode(testPlan(1))];
    other.getContext('2d').fillRect(1_200, 500, 8, 60);
    expect(sameMap(one, other)).toBe(false);
  });

  it('when much differs in small spots', async () => {
    const other = await decode(testPlan(1));
    const ctx = other.getContext('2d');
    for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) ctx.fillRect(x * 100 + 30, y * 100 + 30, 40, 40);
    expect(sameMap(await decode(testPlan(1)), other)).toBe(false);
  });

  it('when they are other floors, of another shape, too small to tell or of one colour', async () => {
    const size = { width: 2_000, height: 2_000 };
    expect(await same(testFloor('tower', 1, size), testFloor('tower', 2, size))).toBe(false);
    const plan = await decode(testPlan(1));
    expect(sameMap(plan, cut(plan, { x: 0, y: 0, width: 2_000, height: 1_900 }))).toBe(false);
    expect(await same(testPlan(1, { side: 1_200 }), testPlan(1, { side: 1_200 }))).toBe(false);
    expect(sameMap(createCanvas(2_000, 2_000), createCanvas(2_000, 2_000))).toBe(false);
  });
});
