import { defineConfig } from 'drizzle-kit';

// Only generates migrations; the service applies them itself. Paths are from the repository root.
export default defineConfig({
  dialect: 'postgresql',
  schema: './service/src/db/schema.ts',
  out: './service/migrations',
});
