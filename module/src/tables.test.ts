import { LIMITS } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Rejection } from './rejection';
import { rollTable } from './tables';

// Everything in here is made up for the tests. No text from a book may stand in this file.

afterEach(() => vi.unstubAllGlobals());

/** What the dice give, in the order they are rolled. */
let totals: number[];
let rolled: string[];
beforeEach(() => {
  totals = [];
  rolled = [];
  vi.stubGlobal('Roll', class {
    total = 0;
    constructor(private formula: string) {}
    evaluate = () => {
      rolled.push(this.formula);
      this.total = totals.shift() ?? 1;
      return Promise.resolve(this);
    };
  });
});

const library = (source: object) => ({
  entry: vi.fn(() => Promise.resolve({ document: { name: 'Weather', toObject: () => structuredClone(source) } as unknown as FoundryDocument, entry: 'e' })),
});
const row = (from: number, to: number, description: string, more: object = {}) => ({ range: [from, to], name: '', description, ...more });
const weather = (...results: object[]) => library({ formula: '1d4', results });

describe('rolling a table', () => {
  it('rolls its formula and gives only the result it lands on', async () => {
    totals = [3];
    const tables = weather(row(1, 2, '<p>Sun</p>'), row(3, 4, '<p>Heavy <b>rain</b></p>'));
    expect(await rollTable({ entry: 'e' }, tables)).toEqual({ name: 'Weather', total: 3, text: 'Heavy rain' });
    expect(tables.entry).toHaveBeenCalledWith('e', 'RollTable');
    expect(rolled).toEqual(['1d4']);
  });

  it('rolls the dice written in the result', async () => {
    totals = [1, 3, 9];
    const { text } = await rollTable({ entry: 'e' }, weather(row(1, 4, '[[1d4]] wolves and [[/r 2d6+3]] rats')));
    expect(text).toBe('3 wolves and 9 rats');
    expect(rolled).toEqual(['1d4', '1d4', '2d6+3']);
  });

  it('leaves dice that are not plain as they are written', async () => {
    totals = [1];
    const { text } = await rollTable({ entry: 'e' }, weather(row(1, 4, '[[1d4 * @level]] and [[/attack 5]]')));
    expect(text).toBe('[[1d4 * @level]] and [[/attack 5]]');
    expect(rolled).toEqual(['1d4']);
  });

  it('rolls again when no row has the number', async () => {
    totals = [2, 4];
    expect(await rollTable({ entry: 'e' }, weather(row(3, 4, 'Rain')))).toMatchObject({ total: 4, text: 'Rain' });
  });

  it('names what a row links to, and reads a row written the old way', async () => {
    totals = [1];
    const linked = weather(row(1, 1, '', { name: 'Wolf', documentUuid: 'Actor.abc' }), { range: [1, 1], text: 'Howls' });
    expect((await rollTable({ entry: 'e' }, linked)).text).toBe('Wolf [Actor.abc]\nHowls');
  });

  it('keeps a long result within what an answer holds', async () => {
    totals = [1];
    const { text } = await rollTable({ entry: 'e' }, weather(row(1, 4, 'x'.repeat(LIMITS.pageText + 10))));
    expect(text.length).toBeLessThanOrEqual(LIMITS.pageText);
  });

  it.each([
    ['no rows', { formula: '1d4', results: [] }],
    ['no formula', { formula: '', results: [row(1, 1, 'Rain')] }],
  ])('refuses one with %s', async (_, source) => {
    await expect(rollTable({ entry: 'e' }, library(source))).rejects.toThrow(Rejection);
  });
});
