import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import type { Database } from './client';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));

/** Applies the migrations that have not run yet. `npm run db:migrate` does this from the command line. */
export const migrateDatabase = (db: Database, folder = MIGRATIONS): Promise<void> =>
  migrate(db, { migrationsFolder: folder });
