import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import packageJson from '../package.json' with { type: 'json' };
import { MODULE_ID } from '../../shared/src/module-id.ts';
import { manifest } from './manifest.ts';

const SCRIPT = 'index.js';

// Builds an installable folder: dist/claude-dungeon-master.
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  build: {
    outDir: `dist/${MODULE_ID}`,
    target: 'es2023',
    sourcemap: true,
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: () => SCRIPT },
  },
  plugins: [
    {
      name: 'foundry-manifest',
      generateBundle() {
        const source = `${JSON.stringify(manifest(packageJson.version, SCRIPT), null, 2)}\n`;
        this.emitFile({ type: 'asset', fileName: 'module.json', source });
      },
    },
  ],
});
