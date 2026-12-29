import { DrizzleQueryError } from 'drizzle-orm/errors';

const UNREACHABLE = /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|CONNECT_TIMEOUT|CONNECTION_\w+)$/;

/** The database will not take these values, however often they are given: bad data, or a broken constraint. */
export function isUnstorable(error: unknown): boolean {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  return cause instanceof Error && 'code' in cause && /^2[23]/.test(String(cause.code));
}

/**
 * What went wrong, in words safe to log. Drizzle's own message for a failed query quotes the query's
 * values, which can be a private note or a secret of the DM.
 */
export function describeError(error: unknown): string {
  const cause = error instanceof DrizzleQueryError ? (error.cause ?? new Error('a query failed')) : error;
  if (!(cause instanceof Error)) return String(cause);
  const code = 'code' in cause ? String(cause.code) : '';
  if (UNREACHABLE.test(code)) return 'The database does not answer. Start it with npm run db:up, and check DATABASE_URL.';
  if (code === '28P01' || code === '28000') return 'The database refused the user or password in DATABASE_URL.';
  if (code === '3D000') return 'The database named in DATABASE_URL does not exist.';
  return cause.message;
}
