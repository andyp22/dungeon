import type { z } from 'zod';

const MAX_LENGTH = 1_000;

/** Cuts text that came from the other side before it is echoed or logged. */
export const shorten = (text: string, length: number) => (text.length > length ? `${text.slice(0, length)}...` : text);

/** Lists the bad fields. Values are left out: a hello holds the bridge token. */
export const describeIssues = (error: z.ZodError) =>
  shorten(error.issues.map((issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`).join('; '), MAX_LENGTH);
