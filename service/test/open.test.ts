import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { loadTestDatabaseUrl } from '../src/config';
import { openDatabase } from '../src/db/open';
import { openEmptyTestDatabase } from './database';

const altered = (change: (url: URL) => void) => {
  const url = new URL(loadTestDatabaseUrl(process.env));
  change(url);
  return url.href;
};

it('brings an empty database up to date', async () => {
  await (await openEmptyTestDatabase()).close();
  const { db, close } = await openDatabase(altered(() => {}));
  expect([...(await db.execute(sql`select count(*)::int as n from turns`))]).toEqual([{ n: 0 }]);
  await close();
});

it.each([
  ['nothing listens', (url: URL) => (url.port = '1'), /does not answer.*npm run db:up/],
  ['the password is wrong', (url: URL) => (url.password = 'hunter2'), /refused the user or password/],
  ['the database does not exist', (url: URL) => (url.pathname = '/nowhere_test'), /does not exist/],
])('says what to do when %s, without the password', async (_case, change, expected) => {
  const failure = await openDatabase(altered(change)).then(() => null, (error: unknown) => String(error));
  expect(failure).toMatch(expected);
  expect(failure).not.toMatch(/hunter2|dungeon:/);
});
