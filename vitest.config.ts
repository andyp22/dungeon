import { defineConfig } from 'vitest/config';

// Unit tests. Nothing here may need a database, a browser, Foundry or a network beyond loopback.
export default defineConfig({
  test: {
    name: 'unit',
    environment: 'node',
    include: ['{shared,mapgen,service,module}/{src,build}/**/*.test.ts'],
  },
});
