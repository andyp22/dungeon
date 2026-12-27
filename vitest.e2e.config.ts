import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// The licensed Foundry on this machine, with a disposable world. Local only. Foundry must be closed.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    name: 'e2e',
    environment: 'node',
    include: ['e2e/**/*.test.ts'],
    fileParallelism: false,
    // The tests share one world, and later ones build on earlier ones.
    bail: 1,
    testTimeout: 240_000,
    hookTimeout: 240_000,
  },
});
