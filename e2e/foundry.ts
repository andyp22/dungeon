// Runs the installed Foundry as a plain server on a disposable world. Writes only
// Data/worlds/dungeon-test and Data/modules/claude-dungeon-master.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORLD = 'dungeon-test';
const TITLE = 'Dungeon Test (disposable)';
const PORT = 30014;
export const FOUNDRY_URL = `http://127.0.0.1:${PORT}`;

function folder(variable: string): string {
  const path = process.env[variable];
  if (!path) throw new Error(`Set ${variable} in .env; see .env.example.`);
  if (!existsSync(path)) throw new Error(`${variable}: ${path} does not exist.`);
  return path;
}
const appPath = folder('FOUNDRY_APP_PATH');
export const dataPath = folder('FOUNDRY_DATA_PATH');
const worldPath = join(dataPath, 'Data', 'worlds', WORLD);

/** Two servers on one data folder can damage every world in it. */
export function assertFoundryClosed() {
  const running =
    process.platform === 'win32'
      ? execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' })
      : execFileSync('ps', ['-A', '-o', 'args'], { encoding: 'utf8' });
  if (/Foundry Virtual Tabletop|foundryvtt|resources\/app\/main/i.test(running)) {
    throw new Error('Foundry is running. Close it before the end-to-end tests.');
  }
}

export function removeWorld() {
  if (!existsSync(worldPath)) return;
  const { title } = JSON.parse(readFileSync(join(worldPath, 'world.json'), 'utf8')) as { title: string };
  if (title !== TITLE) throw new Error(`${worldPath} was not made by these tests.`);
  rmSync(worldPath, { recursive: true, maxRetries: 10, retryDelay: 500 });
}

export function createWorld() {
  removeWorld();
  mkdirSync(worldPath);
  const manifest = {
    id: WORLD,
    title: TITLE,
    system: 'dnd5e',
    version: '1.0.0',
    coreVersion: '13.351',
    systemVersion: '5.2.5',
    compatibility: { minimum: '13', verified: '13' },
  };
  writeFileSync(join(worldPath, 'world.json'), JSON.stringify(manifest, null, 2));
}

let server: ChildProcess | null = null;

export async function startFoundry() {
  assertFoundryClosed();
  server = spawn(
    join(appPath, 'Foundry Virtual Tabletop.exe'),
    [
      '--require',
      fileURLToPath(new URL('foundry-server.cjs', import.meta.url)),
      join(appPath, 'resources', 'app', 'main.mjs'),
      `--dataPath=${dataPath}`,
      `--world=${WORLD}`,
      `--port=${PORT}`,
      '--noupnp',
      '--noupdate',
      '--noipdiscovery',
    ],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' },
  );
  for (let i = 0; i < 90; i++) {
    const status = await fetch(`${FOUNDRY_URL}/api/status`).then(
      (response) => response.json() as Promise<{ active: boolean; world?: string }>,
      () => null,
    );
    if (status?.active) {
      if (status.world !== WORLD) throw new Error(`Expected ${WORLD}, found ${status.world}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  await killFoundry();
  throw new Error('Foundry did not start');
}

/** Ends this server abruptly, like a crash, and waits until its lock on the data folder is stale. */
export async function killFoundry() {
  const running = server;
  server = null;
  if (!running || running.exitCode !== null || running.signalCode !== null) return;
  const exited = new Promise((resolve) => running.once('exit', resolve));
  running.kill();
  await exited;
  await new Promise((resolve) => setTimeout(resolve, 12_000));
}
