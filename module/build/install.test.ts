import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installModule } from './install.ts';

const ID = 'claude-dungeon-master';
let root: string;
let built: string;
let foundry: string;
let modules: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'install-'));
  built = join(root, 'built');
  foundry = join(root, 'UserData');
  modules = join(foundry, 'Data', 'modules');
  mkdirSync(built);
  mkdirSync(join(modules, 'other'), { recursive: true });
  writeFileSync(join(modules, 'other', 'module.json'), '{"id":"other"}');
  writeFileSync(join(built, 'module.json'), JSON.stringify({ id: ID }));
  writeFileSync(join(built, 'index.js'), 'new');
});
afterEach(() => rmSync(root, { recursive: true }));

describe('installModule', () => {
  it('copies the built module and touches nothing else', () => {
    expect(installModule(built, foundry)).toBe(join(modules, ID));
    expect(readdirSync(join(modules, ID)).sort()).toEqual(['index.js', 'module.json']);
    expect(readdirSync(modules).sort()).toEqual([ID, 'other']);
    expect(readdirSync(join(foundry, 'Data'))).toEqual(['modules']);
    expect(readdirSync(join(modules, 'other'))).toEqual(['module.json']);
  });

  it('replaces an older version, without its left-over files', () => {
    installModule(built, foundry);
    writeFileSync(join(modules, ID, 'old.js'), 'old');
    writeFileSync(join(built, 'index.js'), 'newer');
    installModule(built, foundry);
    expect(readdirSync(join(modules, ID)).sort()).toEqual(['index.js', 'module.json']);
    expect(readFileSync(join(modules, ID, 'index.js'), 'utf8')).toBe('newer');
  });

  it('refuses a folder that is not Foundry data, and creates nothing in it', () => {
    const wrong = join(root, 'wrong');
    mkdirSync(wrong);
    expect(() => installModule(built, wrong)).toThrow(/Data.modules/);
    expect(readdirSync(wrong)).toEqual([]);
  });

  it('refuses when the module is not built', () => {
    rmSync(join(built, 'module.json'));
    expect(() => installModule(built, foundry)).toThrow(/npm run build/);
    expect(existsSync(join(modules, ID))).toBe(false);
  });

  it('refuses to replace a folder that is not this module', () => {
    mkdirSync(join(modules, ID));
    writeFileSync(join(modules, ID, 'mine.txt'), 'keep');
    expect(() => installModule(built, foundry)).toThrow(/not this module/);
    expect(readdirSync(join(modules, ID))).toEqual(['mine.txt']);
  });

  it('refuses to follow a link out of the modules folder', () => {
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, 'module.json'), JSON.stringify({ id: ID }));
    symlinkSync(elsewhere, join(modules, ID), 'junction');
    expect(() => installModule(built, foundry)).toThrow(/link/);
    expect(readdirSync(elsewhere)).toEqual(['module.json']);
  });
});
