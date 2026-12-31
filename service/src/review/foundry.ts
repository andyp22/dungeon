// A world in the installed Foundry, and that Foundry as a plain server on it. For the end-to-end tests, for the
// world in which maps are checked, and for the one in which they are prepared. Of the worlds it writes only the one it is given.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { MODULE_ID } from '@dungeon/shared';

/** Known by both: a world that has the one without the other is somebody else's. */
export interface World {
  id: string;
  title: string;
  /** What is in its manifest under the name of the module, by which it is known even with another title. */
  mark?: string;
}
/** One that is made anew and removed without asking. */
export type DisposableWorld = Omit<World, 'mark'>;

/** The one world that holds the user's own work. Nothing here removes it or makes another in its place. */
export const LASTING_WORLD = 'maps-prepare';

export interface Folders {
  /** Where Foundry is installed. */
  appPath: string;
  /** Its user data folder, which holds `Data` and `Config`. */
  dataPath: string;
}

/** Foundry's own, and that of the servers started here. */
export const SERVER_PORT = 30014;
const PORTS = [30000, SERVER_PORT];
/** Foundry takes the lock on its data folder for stale after so long, if it was ended abruptly. */
const LOCK_MS = 12_000;

const readJson = <Read>(path: string): Read => JSON.parse(readFileSync(path, 'utf8')) as Read;

type Env = Record<string, string | undefined>;

export function folderOf(env: Env, variable: 'FOUNDRY_APP_PATH' | 'FOUNDRY_DATA_PATH'): string {
  const path = env[variable];
  if (!path) throw new Error(`Set ${variable} in .env; see .env.example.`);
  if (!existsSync(path)) throw new Error(`${variable}: ${path} does not exist.`);
  return path;
}

export const foldersOf = (env: Env): Folders => ({ appPath: folderOf(env, 'FOUNDRY_APP_PATH'), dataPath: folderOf(env, 'FOUNDRY_DATA_PATH') });

const runningProcesses = () =>
  process.platform === 'win32'
    ? execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    : execFileSync('ps', ['-A', '-o', 'args'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });

/** Two servers on one data folder can damage every world in it. */
export function assertNoProcess(processes = runningProcesses()) {
  if (/Foundry Virtual Tabletop|foundryvtt|resources\/app\/main/i.test(processes)) throw new Error('Foundry is running. Close it first.');
}

const answers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    const done = (isThere: boolean) => {
      socket.destroy();
      resolve(isThere);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(2_000, () => done(false));
  });

/** By its processes and by its ports, as a Foundry that Node runs has no process of its own name. */
export async function assertClosed(dataPath: string, { processes, ports = PORTS }: { processes?: string; ports?: number[] } = {}) {
  assertNoProcess(processes);
  const options = join(dataPath, 'Config', 'options.json');
  const { port: own } = existsSync(options) ? readJson<{ port?: number }>(options) : {};
  for (const port of new Set([...ports, ...(own ? [own] : [])])) {
    if (await answers(port)) throw new Error(`Something listens on port ${port}, which is Foundry's. Close Foundry first.`);
  }
}

export const worldPath = (dataPath: string, { id }: World) => join(dataPath, 'Data', 'worlds', id);

/** By where it leads and not by how it is written, as Windows takes both cases for one. */
function assertDisposable(dataPath: string, world: World) {
  if (resolve(worldPath(dataPath, world)).toLowerCase() === resolve(worldPath(dataPath, { id: LASTING_WORLD, title: '' })).toLowerCase()) throw new Error('The world with the prepared maps is never removed or replaced.');
}

/** Whether it is there. Throws if what is there is not that world. */
export function isWorldThere(dataPath: string, world: World): boolean {
  const path = worldPath(dataPath, world);
  const there = lstatSync(path, { throwIfNoEntry: false });
  if (!there) return false;
  if (there.isSymbolicLink()) throw new Error(`${path} is a link. Remove it first.`);
  let found: Partial<World> & { flags?: Record<string, { mark?: string } | undefined> } = {};
  try {
    found = readJson<typeof found | null>(join(path, 'world.json')) ?? {};
  } catch {
    // Not known to be ours, then.
  }
  const isMarked = world.mark !== undefined && found.flags?.[MODULE_ID]?.mark === world.mark;
  if (found.id !== world.id || (found.title !== world.title && !isMarked)) throw new Error(`${path} was not made by this command, so it is left as it is.`);
  return true;
}

/** Whether it was there. Throws, and changes nothing, if what is there is not that world. */
export function removeWorld(dataPath: string, world: DisposableWorld): boolean {
  assertDisposable(dataPath, world);
  if (!isWorldThere(dataPath, world)) return false;
  rmSync(worldPath(dataPath, world), { recursive: true, maxRetries: 10, retryDelay: 500 });
  return true;
}

/** Of a world for the installed versions, so that Foundry does not ask to migrate it. */
export function manifestOf({ appPath, dataPath }: Folders, { mark, ...world }: World) {
  const desktop = join(appPath, 'resources', 'app', 'package.json');
  const { release } = readJson<{ release: { generation: number; build: number } }>(existsSync(desktop) ? desktop : join(appPath, 'package.json'));
  const system = readJson<{ version: string }>(join(dataPath, 'Data', 'systems', 'dnd5e', 'system.json'));
  const generation = String(release.generation);
  return {
    ...world,
    system: 'dnd5e',
    version: '1.0.0',
    coreVersion: `${generation}.${release.build}`,
    systemVersion: system.version,
    compatibility: { minimum: generation, verified: generation },
    ...(mark && { flags: { [MODULE_ID]: { mark } } }),
  };
}

/** In place of an earlier one. */
export function createWorld(folders: Folders, world: DisposableWorld) {
  assertDisposable(folders.dataPath, world);
  const manifest = manifestOf(folders, world);
  removeWorld(folders.dataPath, world);
  const path = worldPath(folders.dataPath, world);
  mkdirSync(path);
  writeFileSync(join(path, 'world.json'), JSON.stringify(manifest, null, 2));
}

/** Its own program runs it as Node does. Without one, as in the version for Node servers, this Node does. */
export function serverCommand(appPath: string): { program: string; main: string } {
  const first = (names: string[]) => names.map((name) => join(appPath, name)).find((path) => existsSync(path));
  const main = first([join('resources', 'app', 'main.mjs'), 'main.mjs']);
  if (!main) throw new Error(`FOUNDRY_APP_PATH: ${appPath} is not the folder that Foundry is installed in.`);
  return { program: first(['Foundry Virtual Tabletop.exe', 'foundryvtt']) ?? process.execPath, main };
}

/** Waits until the server has launched that world. False if it ended, launched another or takes too long. */
export async function isLaunched(url: string, { id }: World, hasEnded: () => boolean, signal?: AbortSignal): Promise<boolean> {
  for (let i = 0; i < 180 && !hasEnded(); i++) {
    const status = await fetch(`${url}/api/status`, { signal: signal ?? null }).then((response) => response.json() as Promise<{ active: boolean; world?: string }>, () => null);
    signal?.throwIfAborted();
    if (status?.active) return status.world === id;
    await setTimeout(1_000, undefined, { signal });
  }
  return false;
}

/** Starts it on that world, for this machine only. `kill` ends it abruptly, like a crash, and waits until its lock on the data folder is stale. */
export async function startServer({ appPath, dataPath }: Folders, world: World, signal?: AbortSignal, { isApart = false }: { /** Ctrl+C in the terminal does not reach it, so that its world can still be closed. */ isApart?: boolean } = {}): Promise<{ url: string; kill: () => Promise<void> }> {
  await assertClosed(dataPath);
  const { program, main } = serverCommand(appPath);
  const server: ChildProcess = spawn(
    program,
    [
      '--require', fileURLToPath(new URL('../../../e2e/foundry-server.cjs', import.meta.url)), main,
      `--dataPath=${dataPath}`, `--world=${world.id}`, `--port=${SERVER_PORT}`, '--noupnp', '--noupdate', '--noipdiscovery',
    ],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore', ...(isApart && { detached: true, windowsHide: true }) },
  );
  let failed: Error | undefined;
  server.once('error', (error) => (failed = error));
  const hasEnded = () => failed !== undefined || server.exitCode !== null || server.signalCode !== null;
  const kill = async () => {
    if (hasEnded()) return;
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await exited;
    await setTimeout(LOCK_MS);
  };
  const url = `http://127.0.0.1:${SERVER_PORT}`;
  try {
    if (!(await isLaunched(url, world, hasEnded, signal))) throw new Error('Foundry did not start');
    return { url, kill };
  } catch (error) {
    await kill();
    throw error;
  }
}
