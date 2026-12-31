import { describe, expect, it } from 'vitest';
import { decode, measure } from './picture';
import { type MadeUp, NO_MARKS, testMap, testRow } from './test-map';
import { type MapRow, type Squares, type Told, isOpen, squaresOf, versionsOf } from './versions';

let count = 0;
/** As it is stored: measured by code, and with what the model said. */
async function map(made: MadeUp, said: Partial<Told> = {}): Promise<Told> {
  return testRow(String(++count), { ...measure(await decode(testMap(made))), gridDrawn: made.grid !== undefined, ...said });
}
/** Its squares, if it can be shown at all. */
const asShown = (...given: Parameters<typeof squaresOf>): Partial<Squares> => {
  const squares = squaresOf(...given);
  return typeof squares === 'string' ? {} : squares;
};
const MARKED = { ...NO_MARKS, circles: [{ x: 1, y: 1, radius: 1 }] };
const forDm = { forPlayers: false, marks: [MARKED] };
/** How many pixels a square is on a map that is known with these others. */
const across = (row: MapRow, ...others: MapRow[]) => {
  const { columns = 0 } = asShown(versionsOf([...others, row]).find((versions) => versions.includes(row)) ?? [], row);
  return row.width / columns;
};

describe('the size of the squares', () => {
  it('is taken from another version when the map has no grid, also from one for the DM or that is gone', async () => {
    const plain = await map({});
    for (const said of [{ feet: 10 }, { ...forDm, feet: 10 }, { used: false, feet: 10 }]) {
      const gridded = await map({ grid: 50, mark: 'A1' }, said);
      // Two of Foundry's for each that is drawn.
      expect(across(plain, gridded)).toBe(25);
      expect(squaresOf([gridded, plain], plain)).toMatchObject({ feet: 5, drawn: 10, use: 'play' });
    }
    for (const other of [await map({ seed: 4, grid: 50 }), await map({ grid: 50 }, { isMap: false })]) expect(across(plain, other)).toBe(Infinity);
  });

  it('is taken from a version of another size as it is there', async () => {
    const [gridded, plain] = [await map({ grid: 50, from: 20 }), await map({ width: 2_000, height: 1_600 })];
    expect(squaresOf([gridded, plain], plain)).toEqual({ columns: 19.6, rows: 15.6, feet: 5, crop: [40, 40], use: 'play' });
  });

  it('is taken from a grid that a person gave, of the map or of another version, before one that was measured', async () => {
    const given = { gridDrawn: false, gridGiven: true, grid: { size: 40, x: 0, y: 0 } };
    const [plain, own, drawn] = [await map({}), await map({}, given), await map({ grid: 50 })];
    expect(squaresOf([own], own)).toMatchObject({ columns: 25, feet: 5, use: 'play' });
    expect(squaresOf([plain, drawn, own], plain)).toMatchObject({ columns: 25, feet: 5, use: 'play' });
    // What has squares of its own keeps those.
    expect(squaresOf([plain, drawn, own], drawn)).toMatchObject({ columns: 20 });
  });

  // The model sees a smaller picture, and can miss thin lines. But what it did not see may be a floor of tiles.
  it('is not known by lines that only code found, on it or on another version, unless there is one with a grid that the model saw', async () => {
    const [plain, tiles] = [await map({}), await map({ grid: 50 }, { gridDrawn: false })];
    expect(squaresOf([plain, tiles], tiles)).toBe('unconfirmed');
    expect(squaresOf([plain, tiles], plain)).toBe('unconfirmed');
    // Its own are too small to be measured, and what was measured is something else.
    expect(squaresOf([], { ...tiles, inPdf: true })).toBe('unconfirmed');
    expect(across(await map({}, { grid: { size: 24, x: 0, y: 0 } }), await map({ grid: 50 }))).toBe(50);
  });
});

describe('the squares of a map', () => {
  it.each([1, 5, 20])('are never guessed where none are drawn, though they are said to be %d feet', async (feet) => {
    for (const inPdf of [false, true]) {
      const row = await map({}, { feet, inPdf });
      expect(squaresOf([row], row)).toBe('no squares');
    }
  });

  it.each([[10, 2], [15, 3], [20, 4]])('are 5 feet wide in Foundry where those that are drawn are %d', async (feet, times) => {
    const row = await map({ grid: 50, from: 20 }, { feet, inPdf: true });
    expect(squaresOf([row], row)).toEqual({ columns: 19.6 * times, rows: 15.6 * times, feet: 5, drawn: feet, crop: [20, 20], use: 'play' });
  });

  it.each([1, 5, 8])('stay as they are drawn when they are %d feet', async (feet) => {
    const row = await map({ grid: 50 }, { feet });
    expect(squaresOf([row], row)).toEqual({ columns: 20, rows: 16, feet, crop: [0, 0], use: 'play' });
  });

  it('begin at the first line, which one at the very edge does already', () => {
    const at = (x: number, y: number) => squaresOf([], testRow('x', { grid: { size: 50, x, y }, gridDrawn: true }));
    expect(at(20.4, 30)).toEqual({ columns: 19.6, rows: 15.4, feet: 5, crop: [20, 30], use: 'play' });
    expect(at(1, 49.5)).toMatchObject({ crop: [0, 0], columns: 20 });
  });

  it('are none when a scene cannot be that large, with those of 5 feet', () => {
    const wide = (size: number, feet: number) => squaresOf([], testRow('x', { width: 4_000, grid: { size, x: 0, y: 0 }, gridDrawn: true, feet }));
    expect(wide(12, 5)).toBe('too large');
    expect(wide(12.5, 5)).toMatchObject({ columns: 320 });
    expect(wide(25, 10)).toMatchObject({ columns: 320 });
    expect(wide(24, 10)).toBe('too large');
  });
});

describe('a map that is only to look at', () => {
  it.each<[string, MadeUp, Partial<MapRow>, object]>([
    ['has squares of more than 20 feet', { grid: 50 }, { feet: 50 }, { columns: 20, rows: 16, feet: 50 }],
    ['has such squares that cannot be measured', {}, { feet: 50, gridDrawn: true }, { feet: null, crop: [0, 0] }],
    ['has no squares and no known scale', {}, { feet: null }, { feet: null }],
    ['has lines that only code found, and squares of more than 20 feet', { grid: 50 }, { gridDrawn: false, feet: 50 }, { feet: null, columns: 1_000 / 72 }],
    ['has lines that only code found, and no known scale', { grid: 50 }, { gridDrawn: false, feet: null }, { feet: null }],
  ])('%s', async (_case, made, said, squares) => {
    const row = await map(made, said);
    expect(squaresOf([row], row)).toMatchObject({ use: 'picture', ...squares });
    expect(squaresOf([row], row)).not.toHaveProperty('drawn');
  });

  it.each<[string, MadeUp, Partial<Told>, object]>([
    ['its squares are for play', { grid: 50 }, { feet: 10 }, { columns: 20, rows: 16, feet: 10, crop: [0, 0], use: 'picture' }],
    ['it would be held back', {}, { feet: 5, gridDrawn: true }, { columns: 1_000 / 72, rows: 800 / 72, feet: null, crop: [0, 0], use: 'picture' }],
  ])('is so when a person says it, also if %s', async (_case, made, said, squares) => {
    const row = await map(made, { ...said, pictureGiven: true });
    expect(squaresOf([row], row)).toEqual(squares);
    // It holds for that picture only.
    const other = await map({ grid: 50 }, { feet: 5 });
    expect(squaresOf([row], other)).toMatchObject({ use: 'play' });
  });

  it('may have more squares than a scene can, as none are put on it', () => {
    expect(squaresOf([], testRow('x', { width: 4_000, grid: { size: 9, x: 3, y: 3 }, gridDrawn: true, feet: 100 }))).toEqual({ columns: 4_000 / 72, rows: 800 / 72, feet: null, crop: [0, 0], use: 'picture' });
  });
});

describe('a map whose scale nobody knows', () => {
  it('is one with squares that cannot be measured, or that nobody knows the feet of', async () => {
    for (const row of [await map({}, { gridDrawn: true }), await map({}, { gridDrawn: true, feet: null }), await map({ grid: 50 }, { feet: null })]) expect(squaresOf([row], row)).toBe('no scale');
  });

  it('is known by another version that can be measured', async () => {
    const [blurred, clear] = [await map({}, { gridDrawn: true }), await map({ grid: 50 })];
    expect(squaresOf([blurred, clear], blurred)).toMatchObject({ columns: 20, use: 'play' });
  });

  it('is one without squares whose other version has some that cannot be measured', async () => {
    const [plain, blurred] = [await map({}, { feet: 10 }), await map({}, { gridDrawn: true, feet: 10 })];
    expect(squaresOf([plain, blurred], plain)).toBe('no scale');
    expect(squaresOf([plain, { ...blurred, inPdf: true }], plain)).toBe('no scale');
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
