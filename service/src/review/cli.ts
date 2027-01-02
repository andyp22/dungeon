// Usage: npm run maps:review -- "<adventure name>" --maps=34,7,9 [--shots=<folder>], or npm run maps:review -- --remove
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MODULE_ID } from '@dungeon/shared';
import { installModule } from '../../../module/build/install.ts';
import { runReview } from './run';
import { openReviewWorld } from './world';

const pathOf = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());

process.exitCode = await runReview({
  argv: process.argv.slice(2),
  env: process.env,
  repository: pathOf(''),
  pictures: pathOf('data/adventures'),
  kept: pathOf('data/prepared-maps/files'),
  build: () => {
    // Built here and not by the npm script: one that begins with npm garbles a name with spaces on Windows.
    execFileSync(process.execPath, [pathOf('node_modules/vite/bin/vite.js'), 'build', '--config', 'build/vite.config.ts', '--logLevel', 'error'], { cwd: pathOf('module'), stdio: 'inherit' });
  },
  install: (dataPath) => void installModule(pathOf(`module/dist/${MODULE_ID}`), dataPath),
  open: openReviewWorld,
  signal: stop.signal,
  log: (line) => console.log(line),
  fail: (line) => console.error(line),
});
