import { defineConfig } from 'vitest/config';

// Unit tests. Nothing here may need a database, a browser, Foundry or a network beyond loopback.
export default defineConfig({
  test: {
    name: 'unit',
    environment: 'node',
    include: ['{shared,mapgen,service,module}/{src,build}/**/*.test.ts'],
    // Some work on large pictures, and take long when all files run side by side on a busy machine.
    testTimeout: 20_000,
  },
});
