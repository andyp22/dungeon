/** What `maps:prepare` and `maps:collect` have in common. The user is also the player: both speak of maps by their number only. */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { asc, eq, isNotNull, sql } from 'drizzle-orm';
import type { BookSection } from '../adventure/reading';
import type { MapRow } from '../adventure/versions';
import { loadDatabaseUrl } from '../config';
import { adventureStore } from '../db/adventures';
import type { Database } from '../db/client';
import { describeError } from '../db/errors';
import { holdAlone } from '../db/lock';
import { openDatabase } from '../db/open';
import { adventureFiles, adventureMaps, adventureSections } from '../db/schema';
import { type Folders, assertClosed as assertFoundryClosed, foldersOf } from '../review/foundry';
import { type Asked, asksOf } from './asks';
import { filesOf } from './book-link';
import type { SignIn } from './sign-in';
import type { PrepareWorld } from './world';

/** Neither runs while the other does. */
export const PREPARE_LOCK = 0x70726570;

export interface PrepareRun {
  argv: string[];
  env: Record<string, string | undefined>;
  /** Where a folder is counted from that is given without one before it. */
  cwd: string;
  repository: string;
  /** Where the copies of the maps of adventures are. */
  pictures: string;
  /** Where the passwords, the backups and what was found out are kept. */
  kept: string;
  open: (folders: Folders, signIn: SignIn, signal?: AbortSignal) => Promise<PrepareWorld>;
  assertClosed?: (dataPath: string) => Promise<void>;
  signal?: AbortSignal | undefined;
  log: (line: string) => void;
  fail: (line: string) => void;
}

export interface BookFile {
  path: string;
  hash: string;
  pages: number;
}

export interface Work extends PrepareRun {
  asked: Asked;
  folders: Folders;
  adventure: number;
  store: ReturnType<typeof adventureStore>;
  /** All pictures of the adventure that a model has looked at, in the order of their numbers. */
  rows: MapRow[];
  /** By the hash. */
  numbers: ReadonlyMap<string, number>;
  files: BookFile[];
  sections: () => Promise<BookSection[]>;
  /** The files of tiles and sounds that any prepared map has, of this adventure or another. */
  filesInUse: () => Promise<Set<string>>;
}

/** An adventure belongs to no game, so these name it. */
const textOf = (db: Database, adventure: number) => ({
  files: () => db.select({ path: adventureFiles.path, hash: adventureFiles.hash, pages: adventureFiles.pages }).from(adventureFiles).where(eq(adventureFiles.adventure, adventure)).orderBy(asc(adventureFiles.path)),
  /** In the order in which the files have their numbers. */
  sections: (): Promise<BookSection[]> =>
    db
      .select({
        file: adventureFiles.hash, role: adventureFiles.role, number: adventureSections.number, title: adventureSections.title, above: adventureSections.above,
        also: adventureSections.also, page: adventureSections.page, lastPage: adventureSections.lastPage, text: adventureSections.text,
      })
      .from(adventureFiles)
      .innerJoin(adventureSections, eq(adventureSections.file, adventureFiles.seq))
      .where(eq(adventureFiles.adventure, adventure))
      .orderBy(sql`${adventureFiles.role} <> 'book'`, asc(adventureFiles.path), asc(adventureSections.number)),
});

async function filesInUse(db: Database): Promise<Set<string>> {
  const { prepared } = adventureMaps;
  const rows = await db.select({ names: sql<string>`concat(${prepared}->'scene'->>'tiles', ${prepared}->'scene'->>'sounds')` }).from(adventureMaps).where(isNotNull(prepared));
  return new Set(rows.flatMap(({ names }) => names.match(/[a-f0-9]{64}\.[a-z0-9]+/g) ?? []));
}

/** Of the copies for players only a name that the maps command gave is made into a path. */
export async function copyOf(pictures: string, file: string | undefined): Promise<string | undefined> {
  if (!file || !/^[a-f0-9]{64}\.(png|jpg|webp)$/.test(file)) return undefined;
  const path = join(pictures, file);
  return (await stat(path).catch(() => null))?.isFile() ? path : undefined;
}

// eslint-disable-next-line no-control-regex -- a file name is printed to a terminal
const printed = (name: string) => name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
/** By which number a file is named in the name of a scene. */
export function filesSaid(sections: readonly BookSection[], files: readonly BookFile[]): string[] {
  return filesOf(sections).map(({ number, file, role }) => `  ${role === 'book' ? `the book, no number needed` : `f${number}`}: ${printed(files.find(({ hash }) => hash === file)?.path ?? '?')}`);
}

/** Runs one of them, with all that it needs, and gives the exit code. */
export async function withWork(command: 'maps:prepare' | 'maps:collect', given: PrepareRun, run: (work: Work) => Promise<number>): Promise<number> {
  let connection: Awaited<ReturnType<typeof openDatabase>> | undefined;
  const held: (() => Promise<void>)[] = [];
  try {
    const asked = asksOf(given.argv, command);
    const folders = foldersOf(given.env);
    const databaseUrl = loadDatabaseUrl(given.env);
    connection = await openDatabase(databaseUrl);
    const hold = (letGo: (() => Promise<void>) | undefined, other: string) => {
      if (!letGo) throw new Error(`${other} is running. Wait until it has ended.`);
      held.push(letGo);
    };
    hold(await holdAlone(databaseUrl, PREPARE_LOCK), 'Another npm run maps:prepare or maps:collect');
    // What is read of the maps is to stay so until this has ended.
    hold(await holdAlone(databaseUrl), 'npm run adventure:maps');
    await (given.assertClosed ?? assertFoundryClosed)(folders.dataPath);
    const { db } = connection;
    const store = adventureStore(db);
    const adventure = await store.find(asked.adventure);
    if (adventure === undefined) throw new Error('No adventure of that name was imported.');
    const text = textOf(db, adventure);
    return await run({ ...given, asked, folders, adventure, store, rows: await store.maps(adventure), numbers: await store.numbers(adventure), files: await text.files(), sections: text.sections, filesInUse: () => filesInUse(db) });
  } catch (error) {
    // Of a browser that waited in vain the first line says it.
    given.fail(given.signal?.aborted ? 'Stopped. What was done until then is kept: run the command again to go on.' : describeError(error).split('\n')[0]!);
    return 1;
  } finally {
    for (const letGo of held.reverse()) await letGo().catch(() => {});
    await connection?.close().catch(() => {});
  }
}
