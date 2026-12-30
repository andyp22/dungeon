// How the commands for adventures fail. The user is also the player, so nothing of an adventure may be printed.
import { DrizzleQueryError } from 'drizzle-orm/errors';

/** A failure said in words that are safe to print. */
export class Refused extends Error {}

/** One that ends the run, whatever else there is to do. */
export class Stopped extends Refused {}

export const nothing = (why: string) => new Refused(`${why} Nothing was changed.`);

/** Of an error only the kind is said, as the messages of pdfjs, Node, Postgres and the model can quote an adventure. */
export const kindOf = (error: unknown): string => {
  const cause = error instanceof DrizzleQueryError ? (error.cause ?? error) : error;
  if (!(cause instanceof Error)) return 'unknown error';
  if (cause instanceof Refused) return cause.message;
  const { code } = cause as { code?: unknown };
  // The kind of a DOMException, such as a time that ran out, is its name.
  return typeof code === 'string' ? code : cause instanceof DOMException ? cause.name : cause.constructor.name;
};
