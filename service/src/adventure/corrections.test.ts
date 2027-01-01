import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCorrections } from './corrections';
import { Refused } from './failure';

let root: string;
let path: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dungeon-corrections-'));
  path = join(root, 'corrections.json');
});
afterEach(() => rmSync(root, { recursive: true }));

const HASH = 'a1'.repeat(32);
const circle = { x: 200, y: 250, radius: 15 };
const grid = { size: 36, x: 3.5, y: 0 };

describe('the corrections made by hand', () => {
  it('are none when there is no file', async () => {
    expect(await readCorrections(path)).toEqual(new Map());
  });

  it('are read by the hash of the picture, and kinds of marks that are left out are empty', async () => {
    const other = 'b2'.repeat(32);
    // Windows can put a mark of its own before the text.
    writeFileSync(path, `\uFEFF${JSON.stringify({ [HASH]: { marks: { circles: [circle] } }, [other]: { grid } })}`);
    expect(await readCorrections(path)).toEqual(new Map([[HASH, { marks: { circles: [circle], rects: [], lines: [] } }], [other, { grid }]]));
  });

  it('can copy parts of a map over others, and put these marks in place of those of the model', async () => {
    const copies = [{ x: 10, y: 20, width: 30, height: 40, from: { x: 500, y: 600 } }];
    writeFileSync(path, JSON.stringify({ [HASH]: { marks: { copies, instead: true } } }));
    expect((await readCorrections(path)).get(HASH)).toEqual({ marks: { circles: [], rects: [], lines: [], copies, instead: true } });
    writeFileSync(path, JSON.stringify({ [HASH]: { marks: { copies: [{ ...copies[0], from: { x: 980, y: 600 } }] } } }));
    await expect(readCorrections(path)).rejects.toThrow(/right form/);
  });

  it('can say no more than that a map is to have no walls', async () => {
    writeFileSync(path, JSON.stringify({ [HASH]: { walls: false } }));
    expect(await readCorrections(path)).toEqual(new Map([[HASH, { walls: false }]]));
  });

  it('can give squares as small as a scene may have them, as those that were measured are said', async () => {
    writeFileSync(path, JSON.stringify({ [HASH]: { grid: { size: 3.125, x: 0, y: 0 } } }));
    expect(await readCorrections(path)).toEqual(new Map([[HASH, { grid: { size: 3.125, x: 0, y: 0 } }]]));
  });

  it('can say how many feet a square is, or that the buildings are solid', async () => {
    const other = 'b2'.repeat(32);
    writeFileSync(path, JSON.stringify({ [HASH]: { feet: 10 }, [other]: { walls: 'solid', feet: 5_280 } }));
    expect(await readCorrections(path)).toEqual(new Map<string, object>([[HASH, { feet: 10 }], [other, { walls: 'solid', feet: 5_280 }]]));
  });

  it('can give a map the walls of another picture', async () => {
    const walls = { from: 'b2'.repeat(32) };
    writeFileSync(path, JSON.stringify({ [HASH]: { walls } }));
    expect(await readCorrections(path)).toEqual(new Map([[HASH, { walls }]]));
  });

  it('can say that a map is only to look at', async () => {
    writeFileSync(path, JSON.stringify({ [HASH]: { use: 'picture' } }));
    expect(await readCorrections(path)).toEqual(new Map([[HASH, { use: 'picture' }]]));
  });

  it('can say that nothing is to be painted over', async () => {
    writeFileSync(path, JSON.stringify({ [HASH]: { marks: {} } }));
    expect(await readCorrections(path)).toEqual(new Map([[HASH, { marks: { circles: [], rects: [], lines: [] } }]]));
  });

  it.each([
    ['is not JSON', 'SECRET'],
    ['does not have the right form', []],
    ['does not have the right form', { SECRET: { grid } }],
    ['does not have the right form', { [HASH.toUpperCase()]: { grid } }],
    ['does not have the right form', { [HASH]: {} }],
    ['does not have the right form', { [HASH]: { walls: true } }],
    ['does not have the right form', { [HASH]: { walls: 'SECRET' } }],
    ['does not have the right form', { [HASH]: { walls: { from: 'SECRET' } } }],
    ['does not have the right form', { [HASH]: { walls: { from: HASH, SECRET: 1 } } }],
    ['does not have the right form', { [HASH]: { use: 'play' } }],
    ['does not have the right form', { [HASH]: { feet: 0 } }],
    ['does not have the right form', { [HASH]: { feet: '10' } }],
    ['does not have the right form', { [HASH]: { grid, SECRET: 1 } }],
    ['does not have the right form', { [HASH]: { marks: { SECRET: [] } } }],
    ['does not have the right form', { [HASH]: { marks: { circles: [{ x: 'SECRET', y: 1, radius: 1 }] } } }],
    ['does not have the right form', { [HASH]: { grid: { size: 36, x: 0 } } }],
    ['does not have the right form', { [HASH]: { grid: { size: 0, x: 0, y: 0 } } }],
    ['does not have the right form', { [HASH]: { grid: { size: 3, x: 0, y: 0 } } }],
    ['does not have the right form', { [HASH]: { grid: { size: 36, x: 36, y: 0 } } }],
    ['does not have the right form', { [HASH]: { grid: { size: 36, x: 0, y: -1 } } }],
  ])('are refused when the file %s, without a word of it: %j', async (why, content) => {
    writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
    const error: unknown = await readCorrections(path).catch((one: unknown) => one);
    expect(error).toBeInstanceOf(Refused);
    expect((error as Error).message).toBe(`The file with corrections of maps ${why}. Nothing was changed.`);
  });

  it('are refused when the file cannot be read', async () => {
    mkdirSync(path);
    await expect(readCorrections(path)).rejects.toThrow('The file with corrections of maps could not be read (EISDIR). Nothing was changed.');
  });
});
