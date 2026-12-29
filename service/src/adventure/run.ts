/**
 * The import command as `cli.ts` runs it. The user is also the player, so it prints counts and failures
 * only: never a name, title, path or text of the adventure. Of an error only the kind is said, as the
 * messages of pdfjs, Node and Postgres can quote any of them.
 */
import { basename, resolve } from 'node:path';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { loadDatabaseUrl } from '../config';
import { adventureStore } from '../db/adventures';
import type { Database } from '../db/client';
import { openDatabase } from '../db/open';
import { type Folder, readFolder } from './folder';

const USAGE = 'Usage: npm run adventure:import -- <folder> [name]';

export interface Run {
  argv: string[];
  env: Record<string, string | undefined>;
  cwd: string;
  open?: (url: string) => Promise<{ db: Database; close: () => Promise<void> }>;
  log: (line: string) => void;
  fail: (line: string) => void;
}

/** A failure said in words that are safe to print. */
class Refused extends Error {}

const kindOf = (error: unknown): string => {
  const cause = error instanceof DrizzleQueryError ? (error.cause ?? error) : error;
  if (!(cause instanceof Error)) return 'unknown error';
  const { code } = cause as { code?: unknown };
  return typeof code === 'string' ? code : cause.constructor.name;
};

const nothing = (why: string) => new Refused(`${why} Nothing was changed.`);

async function read(folder: string): Promise<Folder> {
  const found = await readFolder(folder).catch((error: unknown) => {
    throw nothing(`The folder could not be read (${kindOf(error)}).`);
  });
  if (found.found === 0) throw nothing('No PDF files in that folder.');
  if (found.failed.length > 0) {
    const lines = found.failed.map(({ number, kind }) => `File ${number} of ${found.found} could not be read (${kind}).`);
    throw new Refused([...lines, 'Nothing was changed.'].join('\n'));
  }
  if (found.files.length === 0) throw nothing('None of the PDF files has text.');
  return found;
}

/** Gives the exit code. */
export async function runImport({ argv, env, cwd, open = openDatabase, log, fail }: Run): Promise<number> {
  let connection;
  try {
    const [given, named, ...rest] = argv;
    if (!given || rest.length > 0) throw new Refused(USAGE);
    // npm runs scripts from the repository; INIT_CWD is where it was called.
    const folder = resolve(env.INIT_CWD ?? cwd, given);
    const name = named?.trim() || basename(folder);
    if (!name) throw new Refused(`Give the adventure a name. ${USAGE}`);
    // Both say what went wrong in words that quote nothing of an adventure. Opened first, to fail early.
    connection = await open(loadDatabaseUrl(env));
    const { files, found, skipped, duplicates } = await read(folder);
    const { replaced, unchanged } = await adventureStore(connection.db)
      .replace(name, files)
      .catch((error: unknown) => {
        throw nothing(`The adventure could not be stored (${kindOf(error)}).`);
      });
    const sections = files.reduce((sum, file) => sum + file.sections.length, 0);
    log(`Imported ${files.length} of ${found} PDF files (1 book, ${files.length - 1} other), ${sections} sections.`);
    log(`Skipped: ${skipped} without text, ${duplicates} that were there twice.`);
    if (replaced) log(`This replaced the earlier import. Files that had not changed: ${unchanged}.`);
    return 0;
  } catch (error) {
    fail(error instanceof Error ? error.message : 'The import failed.');
    return 1;
  } finally {
    await connection?.close().catch(() => {});
  }
}
