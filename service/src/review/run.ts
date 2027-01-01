// Makes a disposable world in which the maps of a book are checked by hand, and removes it. It prints numbers and nothing of what is on a map.
import { MAPS_FOLDER, type Command, type CommandResult } from '@dungeon/shared';
import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { join } from 'node:path';
import { loadDatabaseUrl } from '../config';
import { describeError } from '../db/errors';
import { holdAlone } from '../db/lock';
import { openDatabase } from '../db/open';
import { gameStore } from '../db/store';
import { createMaps } from '../maps/library';
import { type DisposableWorld, type Folders, assertClosed as assertFoundryClosed, folderOf, foldersOf, isWorldThere, removeWorld } from './foundry';
import { type Made, type Seen, asksOf, easyPassword, isCopy, makeScenes, shotsFolder } from './review';
import { reviewStore } from './store';

export const REVIEW_WORLD: DisposableWorld = { id: 'maps-review', title: 'Maps to check (disposable)' };
/** The id of its Game Master is given to Foundry, so that the rows can be found when the world is gone. */
export const REVIEW_GAME = { worldId: REVIEW_WORLD.id, userId: 'mapsReviewCheck0' };

/** Nobody else makes or removes the world meanwhile. */
export const REVIEW_LOCK = 0x72657677;

/** The world while its Foundry runs. */
export interface ReviewWorld {
  /** The id of the test character. */
  tester: string;
  /** Has the module run a command, as in play. */
  execute: (command: Command) => Promise<CommandResult>;
  /** Names the scenes by their numbers and leaves the world as the user is to open it, without the service and with this password for both users. */
  finish: (made: Made[], password: string) => Promise<void>;
  /** Looks at each scene as the player and as the Game Master, and gives a picture of both to be saved. */
  look: (made: Made[], save: (name: string, picture: Buffer) => Promise<void>) => Promise<Seen[]>;
  /** Closes the world and ends its Foundry. */
  close: () => Promise<void>;
}

export async function runReview({ argv, env, repository, pictures, kept, build, install, open, assertClosed = assertFoundryClosed, log, fail, signal }: {
  argv: string[];
  env: Record<string, string | undefined>;
  repository: string;
  /** Where the copies of the maps of adventures are. */
  pictures: string;
  /** Where `maps:collect` keeps the files of their tiles and sounds. */
  kept?: string | undefined;
  /** Builds the module, and puts it into Foundry's data folder. An older one with the same protocol could make other scenes than this version does. */
  build: () => void;
  install: (dataPath: string) => void;
  open: (folders: Folders, signal?: AbortSignal) => Promise<ReviewWorld>;
  assertClosed?: (dataPath: string) => Promise<void>;
  log: (line: string) => void;
  fail: (line: string) => void;
  signal?: AbortSignal | undefined;
}): Promise<number> {
  let connection: Awaited<ReturnType<typeof openDatabase>> | undefined;
  let letGo: Awaited<ReturnType<typeof holdAlone>>;
  try {
    const asked = asksOf(argv);
    const dataPath = folderOf(env, 'FOUNDRY_DATA_PATH');
    const shots = asked.remove || !asked.shots ? undefined : shotsFolder(asked.shots, repository);
    const databaseUrl = loadDatabaseUrl(env);
    connection = await openDatabase(databaseUrl);
    if (!(letGo = await holdAlone(databaseUrl, REVIEW_LOCK))) throw new Error('Another npm run maps:review is running. Wait until it has ended.');
    await assertClosed(dataPath);
    const { db } = connection;
    const store = reviewStore(db, REVIEW_GAME);

    /** The world goes first: if that is somebody else's, nothing is changed. A name stays known until its copy is gone. */
    const clear = async () => {
      const wasThere = removeWorld(dataPath, REVIEW_WORLD);
      const files = (await store.files()).filter(isCopy);
      for (const file of files) await rm(join(dataPath, 'Data', ...MAPS_FOLDER.split('/'), file), { force: true });
      await store.forget();
      return { wasThere, files: files.length };
    };

    if (asked.remove) {
      const { wasThere, files } = await clear();
      log(`${wasThere ? `The world "${REVIEW_WORLD.title}" was removed` : 'There was no such world'}, and ${files} of its pictures.`);
      return 0;
    }

    const folders = foldersOf(env);
    const rows = await store.mapsOf(asked.adventure);
    if (!rows) throw new Error('No adventure of that name was imported.');
    isWorldThere(dataPath, REVIEW_WORLD);
    build();
    // Building takes a while, in which Foundry can have been opened.
    await assertClosed(dataPath);
    // Only now can it have been heard that the run is to stop: the build keeps everything waiting.
    await setImmediate();
    signal?.throwIfAborted();
    install(dataPath);
    await clear();
    const password = easyPassword();
    let made: Made[];
    let seen: Seen[] = [];
    /** What this run wrote for `--shots`, and the folder if it made that. */
    const written: string[] = [];
    let madeFolder: string | undefined;
    const save = async (name: string, content: Buffer | string) => {
      const path = join(shots!, name);
      written.push(path);
      await writeFile(path, content);
    };
    try {
      await store.begin(asked.adventure);
      const game = gameStore(db, REVIEW_GAME);
      const maps = createMaps({ folder: join(pictures, 'none'), bookFolder: pictures, keptFolder: kept, foundryData: dataPath, log }).forGame({ book: () => game.bookMaps() });
      log('Starting Foundry on a world of its own. This takes a minute or two.');
      const world = await open(folders, signal);
      try {
        made = await makeScenes({ numbers: asked.numbers, rows, maps, nameFor: (hash, kind, book) => game.mapFile(hash, kind, book), tester: world.tester, execute: world.execute, log, signal });
        const scenes = made.filter(({ sceneId }) => sceneId);
        if (!scenes.length) throw new Error('None of these maps can be checked, so no world was made.');
        await world.finish(scenes, password);
        if (shots) {
          madeFolder = await mkdir(shots, { recursive: true });
          seen = await world.look(scenes, save);
        }
      } finally {
        await world.close();
      }
      if (shots) {
        const results = made.map(({ number, reason }) => seen.find((each) => each.number === number) ?? { number, reason });
        await save('results.json', `${JSON.stringify(results, null, 2)}\n`);
      }
    } catch (error) {
      for (const path of written) await rm(path, { force: true }).catch(() => log('A picture of this run could not be removed from the folder you gave.'));
      if (madeFolder && shots) await rmdir(shots).catch(() => {});
      // Half a world is of no use, and its Game Master may still have a password that nobody knows.
      await clear();
      throw error;
    }
    log(`Done. Start Foundry and open the world "${REVIEW_WORLD.title}" as Checker or Player. The service is not needed.`);
    log(`The password of both is ${password} and is said only here. The world is only for a network that you trust.`);
    if (shots) log('The pictures and results.json are in the folder you gave.');
    log('To remove it again, close Foundry and run: npm run maps:review -- --remove');
    return 0;
  } catch (error) {
    fail(signal?.aborted ? 'Stopped. Nothing of it was kept.' : describeError(error));
    return 1;
  } finally {
    await letGo?.().catch(() => {});
    await connection?.close();
  }
}
