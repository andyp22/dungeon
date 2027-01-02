import postgres from 'postgres';

/** Of `npm run adventure:maps`. Any number will do that no other lock of this database has. */
const MAPS = 0x6d617073;

/**
 * Has this process be the only one that does something, by default making maps, until it calls what this gives, or ends: Postgres lets go of the
 * lock with the connection that holds it. Undefined if another has it.
 */
export async function holdAlone(url: string, key = MAPS): Promise<(() => Promise<void>) | undefined> {
  // One of its own, which is not closed for being old, as those of a pool are.
  const client = postgres(url, { max: 1, max_lifetime: null, idle_timeout: 0, onnotice: () => {} });
  try {
    const [row] = await client<{ got: boolean }[]>`select pg_try_advisory_lock(${key}) as got`;
    if (row?.got) return () => client.end();
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
  await client.end();
  return undefined;
}
