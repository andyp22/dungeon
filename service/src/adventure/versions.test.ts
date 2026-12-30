import { describe, expect, it } from 'vitest';
import { decode, measure } from './picture';
import { type MadeUp, NO_MARKS, testMap, testRow } from './test-map';
import { type MapRow, isOpen, squaresOf, versionsOf } from './versions';

let count = 0;
/** As it is stored: measured by code, and with what the model said. */
async function map(made: MadeUp, said: Partial<MapRow> = {}): Promise<MapRow> {
  return testRow(String(++count), { ...measure(await decode(testMap(made))), gridDrawn: made.grid !== undefined, ...said });
}
const MARKED = { ...NO_MARKS, circles: [{ x: 1, y: 1, radius: 1 }] };
const forDm = { forPlayers: false, marks: [MARKED] };
/** How many pixels a square is on a map that is known with these others. */
const across = (row: MapRow, ...others: MapRow[]) => {
  const squares = squaresOf(versionsOf([...others, row]).find((versions) => versions.includes(row)) ?? [], row);
  return squares && row.width / squares.columns;
};

describe('the size of the squares', () => {
  it('is taken from another version when the map has no grid, also from one for the DM or that is gone', async () => {
    const plain = await map({});
    for (const said of [{ feet: 10 }, { ...forDm, feet: 10 }, { used: false, feet: 10 }]) {
      const gridded = await map({ grid: 50, mark: 'A1' }, said);
      expect(across(plain, gridded)).toBe(50);
      expect(squaresOf([gridded, plain], plain)).toMatchObject({ feet: 10 });
    }
    expect(across(plain, await map({ seed: 4, grid: 50 }))).toBe(72);
    expect(across(plain, await map({ grid: 50 }, { isMap: false }))).toBe(72);
  });

  it('is taken from a version of another size as it is there', async () => {
    const [gridded, plain] = [await map({ grid: 50, from: 20 }), await map({ width: 2_000, height: 1_600 })];
    expect(squaresOf([gridded, plain], plain)).toEqual({ columns: 19.6, rows: 15.6, feet: 5, crop: [40, 40] });
  });

  // The model sees a smaller picture, and can miss thin lines. But what it did not see may be a floor of tiles.
  it('goes by lines that only code found, if there is no version with a grid that the model saw', async () => {
    expect(across(await map({ grid: 50 }, { gridDrawn: false }))).toBe(50);
    expect(across(await map({}, { grid: { size: 24, x: 0, y: 0 } }), await map({ grid: 50 }))).toBe(50);
  });
});

describe('the squares of a map', () => {
  it.each([
    ['are of 5 feet on a map for fights that came as a file', {}, 5],
    ['are a guess when a grid is drawn that cannot be measured', { gridDrawn: true }, null],
    ['are a guess on a map of a region', { feet: null }, null],
    ['are a guess on a map in a PDF without lines', { inPdf: true }, null],
  ])('%s', async (_case, said, feet) => {
    const row = await map({}, said);
    expect(squaresOf([row], row)).toEqual({ columns: 1_000 / 72, rows: 800 / 72, feet, crop: [0, 0] });
  });

  it('are as many feet as was read, also when that was not to be told', async () => {
    const row = await map({ grid: 50 }, { feet: 20, inPdf: true });
    expect(squaresOf([row], row)).toMatchObject({ feet: 20 });
    expect(squaresOf([row], { ...row, feet: null })).toMatchObject({ feet: null });
  });

  it('begin at the first line, which one at the very edge does already', () => {
    const at = (x: number, y: number) => squaresOf([], testRow('x', { grid: { size: 50, x, y } }));
    expect(at(20.4, 30)).toEqual({ columns: 19.6, rows: 15.4, feet: 5, crop: [20, 30] });
    expect(at(1, 49.5)).toMatchObject({ crop: [0, 0], columns: 20 });
  });

  it('are none when a scene cannot be that large', () => {
    expect(squaresOf([], testRow('x', { width: 4_000, grid: { size: 19, x: 0, y: 0 } }))).toBeUndefined();
  });
});

describe('a map that waits for a check', () => {
  const row = (marks: MapRow['marks'], more: Partial<MapRow> = {}) => testRow('x', { marks, ...more });

  it('is any, also one that the first look passed, until nothing is found or it was checked three times', () => {
    for (const forPlayers of [true, false]) {
      expect(isOpen(row([MARKED], { forPlayers }))).toBe(true);
      expect(isOpen(row([NO_MARKS], { forPlayers }))).toBe(true);
      expect(isOpen(row([MARKED, MARKED, MARKED], { forPlayers }))).toBe(true);
      expect(isOpen(row([MARKED, MARKED, MARKED, MARKED], { forPlayers }))).toBe(false);
      expect(isOpen(row([MARKED, NO_MARKS], { forPlayers }))).toBe(false);
    }
    for (const more of [{ clean: true }, { isMap: false }, { used: false }]) expect(isOpen(row([MARKED], more))).toBe(false);
  });
});
