import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

/** Opens a connection pool. The caller closes it. */
export function connect(url: string) {
  // Notices such as "schema already exists, skipping" are not worth logging.
  const client = postgres(url, { onnotice: () => {} });
  return { db: drizzle({ client }), close: () => client.end() };
}

export type Database = ReturnType<typeof connect>['db'];
