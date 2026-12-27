import { connect } from './client';
import { describeError } from './errors';
import { migrateDatabase } from './migrate';

/** Connects and applies the migrations that have not run yet. Rejects with a message for the user. */
export async function openDatabase(url: string) {
  const connection = connect(url);
  try {
    await migrateDatabase(connection.db);
    return connection;
  } catch (error) {
    await connection.close();
    // Not given as the cause: Drizzle's error quotes the query's values.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(describeError(error));
  }
}
