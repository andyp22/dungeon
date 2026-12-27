import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Integration tests need the Postgres from docker-compose.yml. Variables already set win over .env.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    name: 'integration',
    environment: 'node',
    include: ['service/test/**/*.test.ts'],
    // All files share one database.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
