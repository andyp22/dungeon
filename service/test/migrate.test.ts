import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

it('keeps the rolls that were stored before damage could be several', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dungeon-migrations-'));
  const from = fileURLToPath(new URL('../migrations', import.meta.url));
  await cp(from, dir, { recursive: true });
  const journal = join(dir, 'meta', '_journal.json');
  const { entries, ...rest } = JSON.parse(await readFile(journal, 'utf8')) as { entries: object[] };
  await writeFile(journal, JSON.stringify({ ...rest, entries: entries.slice(0, 2) }));
  try {
    const { db } = connection;
    await migrateDatabase(db, dir);
    const [turn] = await db.execute(sql`insert into turns (world_id, user_id) values ('w', 'u') returning id`);
    await db.execute(sql`insert into roll_requests (world_id, user_id, turn_id, request_id, actor_id, request, result) values ('w', 'u', ${turn?.id as string}, 'r', 'a', '{}', '{"total": 7}'), ('w', 'u', ${turn?.id as string}, 's', 'a', '{}', null)`);
    await migrateDatabase(db);
    expect([...(await db.execute(sql`select result from roll_requests order by request_id`))]).toEqual([{ result: [{ total: 7 }] }, { result: null }]);
  } finally {
    await rm(dir, { recursive: true });
  }
});
