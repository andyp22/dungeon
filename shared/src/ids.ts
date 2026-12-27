import { z } from 'zod';

/** A Foundry document id, as Foundry's own `isValidId` checks it (13.351). */
export const foundryIdSchema = z.string().regex(/^[a-zA-Z0-9]{16}$/, 'must be a Foundry document id');

/** An id the service chooses for a command or a roll request. The module records it, so it is bounded. */
export const requestIdSchema = z.string().min(1).max(128);
