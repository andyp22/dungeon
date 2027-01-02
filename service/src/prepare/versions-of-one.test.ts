import { describe, expect, it } from 'vitest';
import type { MapRow } from '../adventure/versions';
import { clearestOf, familyOf } from './versions-of-one';

const row = (hash: string, more: Partial<MapRow> = {}) => ({ hash, planOf: null, gridDrawn: false, grid: null, ...more }) as MapRow;

describe('versions that are surely one map', () => {
  const rows = [row('a'), row('b'), row('c'), row('d'), row('e', { planOf: 'x' }), row('f', { planOf: 'x' }), row('g', { planOf: 'a' })];
  const pairs = new Set(['a b', 'b c']);
  const isSame = (asked: string[]) => (one: MapRow, other: MapRow) => {
    const pair = [one.hash, other.hash].sort().join(' ');
    asked.push(pair);
    return Promise.resolve(pairs.has(pair));
  };

  it('are found by way of one another, by their picture and by what was found out before', async () => {
    const asked: string[] = [];
    expect((await familyOf(rows[0]!, rows, isSame(asked))).map(({ hash }) => hash).sort()).toEqual(['a', 'b', 'c', 'g']);
    // Nothing is compared twice, nor what is known.
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked).not.toContain('a g');
    expect((await familyOf(rows[4]!, rows, isSame([]))).map(({ hash }) => hash)).toEqual(['e', 'f']);
    expect((await familyOf(rows[3]!, rows, isSame([]))).map(({ hash }) => hash)).toEqual(['d']);
  });

  it('end when two serve each other', async () => {
    const both = [row('a', { planOf: 'b' }), row('b', { planOf: 'a' })];
    expect(await familyOf(both[0]!, both, () => Promise.resolve(false))).toHaveLength(2);
  });
});

describe('the clearest of them', () => {
  const clearest = (rows: MapRow[], fine: Record<string, number>) => clearestOf(rows, ({ hash }) => fine[hash]!).hash;
  it('has the most pixels a square, and with hardly fewer the one without a grid of its own', () => {
    expect(clearest([row('a'), row('b', { gridDrawn: true })], { a: 50, b: 100 })).toBe('b');
    expect(clearest([row('a', { gridDrawn: true }), row('b')], { a: 100, b: 95 })).toBe('b');
    expect(clearest([row('a', { grid: { size: 9, x: 0, y: 0 } }), row('b')], { a: 100, b: 100 })).toBe('b');
    expect(clearest([row('a'), row('b')], { a: 95, b: 100 })).toBe('b');
    expect(clearest([row('a'), row('b')], { a: 100, b: 100 })).toBe('a');
  });
});
