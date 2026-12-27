import { z } from 'zod';

/** A Foundry document id, as Foundry's own `isValidId` checks it (13.351). */
export const foundryIdSchema = z.string().regex(/^[a-zA-Z0-9]{16}$/, 'must be a Foundry document id');

/**
 * An id the service chooses for a command or a roll request. The module keeps results by id, so
 * names every object already has, such as `__proto__`, are refused.
 */
export const requestIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,128}$/, 'must be 1 to 128 letters, digits, _ or -')
  .refine((id) => !(id in Object.prototype), 'must not be the name of an object member');
