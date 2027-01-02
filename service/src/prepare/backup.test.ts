import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { keepBackup } from './backup';

let folder: string;
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'backup-'))));
afterEach(() => rmSync(folder, { recursive: true }));

const scene = (walls: number, more: object = {}) => ({
  _id: 'scene1', name: 'Map 12', sort: 5, folder: 'f', active: true, ownership: { default: 0, someone: 3 }, flags: { ours: { prepare: { map: 12 } } }, _stats: { coreVersion: '13.351', modifiedTime: walls },
  walls: Array.from({ length: walls }, (_, i) => ({ c: [i, 0, i, 9] })), lights: [], drawings: [], ...more,
});
const now = new Date('2026-12-31T10:15:20Z');
const keep = (data: object, name = 'map-12') => keepBackup({ folder, name, scene: data, now });
const read = (name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as { walls: unknown[] } & Record<string, unknown>;

describe('the backup of a scene', () => {
  it('is as Foundry exports it, so that its Import Data takes it', async () => {
    expect(await keep(scene(3))).toBe('written');
    const kept = read('map-12.json');
    expect(kept).toMatchObject({ name: 'Map 12', flags: { ours: { prepare: { map: 12 } } }, ownership: { default: 0 }, _stats: { coreVersion: '13.351' } });
    for (const field of ['_id', 'sort', 'folder', 'active']) expect(kept).not.toHaveProperty(field);
    expect(kept.walls).toHaveLength(3);
    expect(kept.ownership).toEqual({ default: 0 });
  });

  it('is not written again if nothing but the time has changed', async () => {
    await keep(scene(3));
    expect(await keep(scene(3, { _stats: { coreVersion: '13.351', modifiedTime: 99 }, active: false }))).toBe('same');
    expect(readdirSync(folder)).toEqual(['map-12.json']);
  });

  it('keeps the ones before it, the latest five', async () => {
    for (let walls = 10; walls < 18; walls++) await keep(scene(walls));
    expect(readdirSync(folder).sort()).toEqual(['map-12.1.json', 'map-12.2.json', 'map-12.3.json', 'map-12.4.json', 'map-12.5.json', 'map-12.json']);
    expect(['map-12.json', 'map-12.1.json', 'map-12.5.json'].map((name) => read(name).walls.length)).toEqual([17, 16, 12]);
  });

  it('is never written for a scene without anything drawn, so that an accident takes nothing away', async () => {
    await keep(scene(3));
    expect(await keep(scene(0))).toBe('empty');
    expect(read('map-12.json').walls).toHaveLength(3);
    expect(await keep(scene(0, { drawings: [{ text: '7' }] }), 'map-13')).toBe('written');
  });

  it('stays for good under its date if much less is there than before', async () => {
    await keep(scene(40));
    expect(await keep(scene(5))).toBe('much less');
    for (let walls = 5; walls < 15; walls++) await keep(scene(walls));
    expect(read('map-12-2026-12-31-101520.json').walls).toHaveLength(40);
    await keep(scene(1));
    // The same second, and so another name.
    expect(readdirSync(folder).filter((name) => name.startsWith('map-12-2026')).sort()).toEqual(['map-12-2026-12-31-101520-2.json', 'map-12-2026-12-31-101520.json']);
  });

  it('is not fooled by a file that is broken, which is kept as well', async () => {
    writeFileSync(join(folder, 'map-12.json'), '{"walls":');
    expect(await keep(scene(3))).toBe('written');
    expect(readFileSync(join(folder, 'map-12.1.json'), 'utf8')).toBe('{"walls":');
  });
});
