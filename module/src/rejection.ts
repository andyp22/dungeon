/** Thrown by a command that cannot be done, before it has changed anything. */
export class Rejection extends Error {
  override name = 'Rejection';
}
