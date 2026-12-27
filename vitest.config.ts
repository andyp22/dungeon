import { defineConfig } from 'vitest/config';

// Unit tests. Nothing here may need a database, a network or Foundry.
export default defineConfig({
  test: {
    name: 'unit',
    environment: 'node',
    include: ['{shared,service,module}/{src,build}/**/*.test.ts'],
  },
});
