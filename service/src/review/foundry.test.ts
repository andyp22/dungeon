import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer as createWebServer } from 'node:http';
import { assertClosed, createWorld, foldersOf, isLaunched, removeWorld, serverCommand } from './foundry';

const WORLD = { id: 'made-up', title: 'Made up (disposable)' };
let root: string;
let data: string;
let worlds: string;
const json = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value));
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'review-'));
  data = join(root, 'UserData');
  worlds = join(data, 'Data', 'worlds');
  mkdirSync(join(worlds, 'mine'), { recursive: true });
  json(join(worlds, 'mine', 'world.json'), { id: 'mine', title: 'Mine' });
  mkdirSync(join(data, 'Config'));
  json(join(data, 'Config', 'options.json'), { port: 1 });
  mkdirSync(join(root, 'app', 'resources', 'app'), { recursive: true });
  json(join(root, 'app', 'resources', 'app', 'package.json'), { release: { generation: 13, build: 351 } });
  mkdirSync(join(data, 'Data', 'systems', 'dnd5e'), { recursive: true });
  json(join(data, 'Data', 'systems', 'dnd5e', 'system.json'), { version: '5.2.5' });
});
afterEach(() => rmSync(root, { recursive: true }));

describe('a disposable world', () => {
  const folders = () => ({ appPath: join(root, 'app'), dataPath: data });

  it('is made for the installed versions, in place of an earlier one, and removed, and no other is touched', () => {
    createWorld(folders(), WORLD);
    writeFileSync(join(worlds, WORLD.id, 'old.db'), 'old');
    createWorld(folders(), WORLD);
    expect(readdirSync(join(worlds, WORLD.id))).toEqual(['world.json']);
    expect(JSON.parse(readFileSync(join(worlds, WORLD.id, 'world.json'), 'utf8'))).toMatchObject({ ...WORLD, system: 'dnd5e', coreVersion: '13.351', systemVersion: '5.2.5' });
    expect(removeWorld(data, WORLD)).toBe(true);
    expect(removeWorld(data, WORLD)).toBe(false);
    expect(readdirSync(worlds)).toEqual(['mine']);
  });

  it.each([
    ['another title', { ...WORLD, title: 'My game' }],
    ['another id', { ...WORLD, id: 'mine' }],
    ['no manifest that can be read', 'broken'],
    ['nothing in its manifest', 'null'],
  ])('is neither removed nor replaced if what is there has %s', (_what, manifest) => {
    const there = join(worlds, WORLD.id);
    mkdirSync(there);
    writeFileSync(join(there, 'world.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
    expect(() => removeWorld(data, WORLD)).toThrow(/not made by this/);
    expect(() => createWorld(folders(), WORLD)).toThrow(/not made by this/);
    expect(existsSync(join(there, 'world.json'))).toBe(true);
  });

  it('is not looked for through a link', () => {
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    json(join(elsewhere, 'world.json'), WORLD);
    symlinkSync(elsewhere, join(worlds, WORLD.id), 'junction');
    expect(() => removeWorld(data, WORLD)).toThrow(/link/);
    expect(existsSync(join(elsewhere, 'world.json'))).toBe(true);
  });
});

describe('whether Foundry is closed', () => {
  it.each(['"Foundry Virtual Tabletop.exe","4242"', '/opt/foundryvtt/foundryvtt --no-sandbox', 'node resources/app/main.mjs'])('it is not while a process runs it: %s', async (processes) => {
    await expect(assertClosed(data, { processes, ports: [] })).rejects.toThrow(/Foundry is running/);
  });

  it('it is not while something listens on one of its ports, or the one that is set', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    await expect(assertClosed(data, { processes: 'node.exe', ports: [port] })).rejects.toThrow(`port ${port}`);
    json(join(data, 'Config', 'options.json'), { port });
    await expect(assertClosed(data, { processes: 'node.exe', ports: [] })).rejects.toThrow(`port ${port}`);
    await new Promise((resolve) => server.close(resolve));
    await assertClosed(data, { processes: 'node.exe', ports: [port] });
  });
});

describe('waiting for the world', () => {
  async function answering(status: object) {
    const server = createWebServer((_request, response) => response.end(JSON.stringify(status))).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
  }

  it('ends when it is there, when it is another, and when the server has ended', async () => {
    const { url, server } = await answering({ active: true, world: WORLD.id });
    expect(await isLaunched(url, WORLD, () => false)).toBe(true);
    expect(await isLaunched(url, { ...WORLD, id: 'mine' }, () => false)).toBe(false);
    expect(await isLaunched(url, WORLD, () => true)).toBe(false);
    server.close();
  });

  it('ends at once when it is stopped', async () => {
    const { url, server } = await answering({ active: false });
    const began = Date.now();
    await expect(isLaunched(url, WORLD, () => false, AbortSignal.timeout(100))).rejects.toThrow();
    expect(Date.now() - began).toBeLessThan(3_000);
    server.close();
  });
});

describe('where Foundry is', () => {
  it('names what is not set or not there', () => {
    expect(() => foldersOf({ FOUNDRY_DATA_PATH: data })).toThrow(/Set FOUNDRY_APP_PATH/);
    expect(() => foldersOf({ FOUNDRY_APP_PATH: root, FOUNDRY_DATA_PATH: join(root, 'nowhere') })).toThrow(/FOUNDRY_DATA_PATH.*does not exist/);
    expect(foldersOf({ FOUNDRY_APP_PATH: root, FOUNDRY_DATA_PATH: data })).toEqual({ appPath: root, dataPath: data });
  });

  it('is started with its own program, or with this Node where it has none', () => {
    const app = join(root, 'app');
    const main = join(app, 'resources', 'app', 'main.mjs');
    writeFileSync(main, '');
    expect(serverCommand(app)).toEqual({ program: process.execPath, main });
    writeFileSync(join(app, 'foundryvtt'), '');
    expect(serverCommand(app)).toEqual({ program: join(app, 'foundryvtt'), main });
    writeFileSync(join(app, 'Foundry Virtual Tabletop.exe'), '');
    expect(serverCommand(app)).toEqual({ program: join(app, 'Foundry Virtual Tabletop.exe'), main });
    // The version for Node servers has it at the top.
    const node = join(root, 'node');
    mkdirSync(node);
    expect(() => serverCommand(node)).toThrow(/FOUNDRY_APP_PATH/);
    writeFileSync(join(node, 'main.mjs'), '');
    expect(serverCommand(node)).toEqual({ program: process.execPath, main: join(node, 'main.mjs') });
  });
});
