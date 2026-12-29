/**
 * The painting command as `cli.ts` runs it. The user is also the player: of a failure that is not one
 * of its own refusals, only the kind is said, as its message could quote what a query or a file held.
 */
import { loadPaintConfig } from '../config';
import type { Database } from '../db/client';
import { openDatabase } from '../db/open';
import { paint } from './commands';
import { PaintRefused } from './download';

interface Run {
  argv: string[];
  env: Record<string, string | undefined>;
  artDir: string;
  listDir: string;
  open?: (url: string) => Promise<{ db: Database; close: () => Promise<void> }>;
  log: (line: string) => void;
  fail: (line: string) => void;
}

function kindOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  return (error as NodeJS.ErrnoException).code ?? error.constructor.name;
}

/** Gives the exit code. */
export async function runPaint({ argv, env, artDir, listDir, open = openDatabase, log, fail }: Run): Promise<number> {
  let connection;
  try {
    // Both say what went wrong in words that quote no values.
    const { databaseUrl, hosts } = loadPaintConfig(env);
    connection = await open(databaseUrl);
    try {
      await paint({ db: connection.db, hosts, artDir, listDir, log }, argv);
    } catch (error) {
      if (error instanceof PaintRefused) throw error;
      throw new PaintRefused(`The command failed (${kindOf(error)}).`);
    }
    return 0;
  } catch (error) {
    fail(error instanceof Error ? error.message : 'The command failed.');
    return 1;
  } finally {
    await connection?.close().catch(() => {});
  }
}
