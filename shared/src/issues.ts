import type { z } from 'zod';

/** Lists the bad fields. Values are left out: a hello holds the bridge token. */
export const describeIssues = (error: z.ZodError) =>
  error.issues.map((issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`).join('; ');
