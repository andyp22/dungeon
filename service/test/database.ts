import { sql } from 'drizzle-orm';
import { loadTestDatabaseUrl } from '../src/config';
import { connect } from '../src/db/client';

/** Connects to the test database and empties it. */
export async function openEmptyTestDatabase() {
  const connection = connect(loadTestDatabaseUrl(process.env));
  await connection.db.execute(sql`drop schema if exists drizzle cascade`);
  await connection.db.execute(sql`drop schema if exists public cascade`);
  await connection.db.execute(sql`create schema public`);
  return connection;
}
