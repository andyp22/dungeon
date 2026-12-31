import { describe, expect, it } from 'vitest';
import { walkable } from './walkable';

const size = { width: 1_000, height: 1_000, gridSize: 100 };

describe('what can be walked to', () => {
  it('ends at a line, and goes past the end of one', () => {
    expect(walkable({ ...size, lines: [[300, 0, 300, 1_000]] }).from([0]).size).toBe(30);
    expect(walkable({ ...size, lines: [[300, 0, 300, 900]] }).from([0]).size).toBe(100);
    expect(walkable({ ...size, lines: [[1_000, 0, 0, 1_000]] }).from([0]).size).toBeLessThan(60);
  });

  it('gives a line of squares to one side, where a line runs through the middle of them and that is asked for', () => {
    const lines = [[0, 450, 1_000, 450]];
    expect(walkable({ ...size, lines }).from([0]).size).toBe(40);
    expect(walkable({ ...size, lines }).from([90]).size).toBe(50);
    expect(walkable({ ...size, lines, aside: true }).from([0]).size + walkable({ ...size, lines, aside: true }).from([90]).size).toBe(100);
  });

  it('is quick on the largest map with long slanted lines', () => {
    const lines = Array.from({ length: 5_000 }, (_, i) => [0, i * 3, 32_000, 32_000 - i * 3]);
    const start = performance.now();
    walkable({ width: 32_000, height: 32_000, gridSize: 100, lines });
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
