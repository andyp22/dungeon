import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../src/db/migrate';
import { openEmptyTestDatabase } from './database';

const fixture = fileURLToPath(new URL('fixtures/migrations', import.meta.url));

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
beforeEach(async () => {
  connection = await openEmptyTestDatabase();
});
afterEach(() => connection.close());

describe('connect', () => {
  it('reaches the test database', async () => {
    const rows = await connection.db.execute(sql`select current_database() as name`);
    expect([...rows]).toEqual([{ name: 'dungeon_test' }]);
  });
});

describe('migrateDatabase', () => {
  it('applies a migration once, however often it runs', async () => {
    await migrateDatabase(connection.db, fixture);
    await migrateDatabase(connection.db, fixture);
    const rows = await connection.db.execute(sql`select id from probe`);
    expect([...rows]).toEqual([{ id: 1 }]);
  });

  it("applies the service's own migrations", async () => {
    await migrateDatabase(connection.db);
    const rows = await connection.db.execute(sql`select to_regclass('drizzle.__drizzle_migrations') is not null as ran`);
    expect([...rows]).toEqual([{ ran: true }]);
  });
});
