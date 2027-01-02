import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, removeWorld } from '../review/foundry';
import { PREPARE_WORLD, isPrepareWorldThere, makePrepareWorld } from './world-folder';

let root: string;
let data: string;
let world: string;
const folders = () => ({ appPath: join(root, 'app'), dataPath: data });
const json = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value));
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'prepare-'));
  data = join(root, 'UserData');
  world = join(data, 'Data', 'worlds', PREPARE_WORLD.id);
  mkdirSync(join(data, 'Data', 'worlds', 'mine'), { recursive: true });
  mkdirSync(join(data, 'Data', 'systems', 'dnd5e'), { recursive: true });
  json(join(data, 'Data', 'systems', 'dnd5e', 'system.json'), { version: '5.2.5' });
  mkdirSync(join(root, 'app'));
  json(join(root, 'app', 'package.json'), { release: { generation: 13, build: 351 } });
});
afterEach(() => rmSync(root, { recursive: true }));
const worlds = () => readdirSync(join(data, 'Data', 'worlds')).sort();

describe('the world in which maps are prepared', () => {
  it('is made once, for the installed versions', () => {
    expect(isPrepareWorldThere(folders())).toBe(false);
    makePrepareWorld(folders());
    expect(JSON.parse(readFileSync(join(world, 'world.json'), 'utf8'))).toMatchObject({ id: 'maps-prepare', title: 'Book maps to prepare', system: 'dnd5e', coreVersion: '13.351', systemVersion: '5.2.5' });
    expect(isPrepareWorldThere(folders())).toBe(true);
    expect(worlds()).toEqual(['maps-prepare', 'mine']);
  });

  it('is never made in place of one that is there', () => {
    makePrepareWorld(folders());
    writeFileSync(join(world, 'work.db'), 'work');
    expect(() => makePrepareWorld(folders())).toThrow();
    expect(readFileSync(join(world, 'work.db'), 'utf8')).toBe('work');
    expect(worlds()).toEqual(['maps-prepare', 'mine']);
  });

  it('cannot be removed or replaced by the code for disposable worlds, however its id is written', () => {
    makePrepareWorld(folders());
    writeFileSync(join(world, 'work.db'), 'work');
    for (const id of ['maps-prepare', 'Maps-Prepare', './maps-prepare', 'maps-prepare/', 'mine/../maps-prepare']) {
      expect(() => removeWorld(data, { ...PREPARE_WORLD, id })).toThrow(/never removed/);
      expect(() => createWorld(folders(), { ...PREPARE_WORLD, id })).toThrow(/never removed/);
    }
    expect(existsSync(join(world, 'work.db'))).toBe(true);
  });

  it('is still known when the user gave it another title', () => {
    makePrepareWorld(folders());
    json(join(world, 'world.json'), { ...JSON.parse(readFileSync(join(world, 'world.json'), 'utf8')) as object, title: 'My maps' });
    expect(isPrepareWorldThere(folders())).toBe(true);
  });

  it.each([['of somebody else', { id: 'maps-prepare', title: 'My game', coreVersion: '13.351', systemVersion: '5.2.5' }], ['without a manifest', undefined]])('is refused if there is one %s', (_what, manifest) => {
    mkdirSync(world);
    if (manifest) json(join(world, 'world.json'), manifest);
    expect(() => isPrepareWorldThere(folders())).toThrow(/not made by this/);
    expect(existsSync(world)).toBe(true);
  });

  it('is refused if it is a link', () => {
    mkdirSync(join(root, 'elsewhere'));
    symlinkSync(join(root, 'elsewhere'), world, 'junction');
    expect(() => isPrepareWorldThere(folders())).toThrow(/link/);
  });

  it.each([{ coreVersion: '13.347' }, { systemVersion: '5.1.10' }])('is not opened by a command after an update, as that would change it: %j', (older) => {
    makePrepareWorld(folders());
    json(join(world, 'world.json'), { ...JSON.parse(readFileSync(join(world, 'world.json'), 'utf8')) as object, ...older });
    expect(() => isPrepareWorldThere(folders())).toThrow(/another version.*Start Foundry and open it once/);
  });
});
