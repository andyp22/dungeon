// Runs the installed Foundry as a plain server on a disposable world. Writes only
// Data/worlds/dungeon-test and Data/modules/claude-dungeon-master.
import { SERVER_PORT, assertNoProcess, createWorld as create, foldersOf, removeWorld as remove, startServer } from '../service/src/review/foundry';

export const WORLD = 'dungeon-test';
const world = { id: WORLD, title: 'Dungeon Test (disposable)' };
export const FOUNDRY_URL = `http://127.0.0.1:${SERVER_PORT}`;

const folders = foldersOf(process.env);
export const dataPath = folders.dataPath;

/** Two servers on one data folder can damage every world in it. */
export const assertFoundryClosed = () => assertNoProcess();
export const removeWorld = () => remove(dataPath, world);
export const createWorld = () => create(folders, world);

let server: Awaited<ReturnType<typeof startServer>> | null = null;

export async function startFoundry() {
  server = await startServer(folders, world);
}

/** Ends this server abruptly, like a crash, and waits until its lock on the data folder is stale. */
export async function killFoundry() {
  const running = server;
  server = null;
  await running?.kill();
}
