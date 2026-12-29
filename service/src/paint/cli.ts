// Usage: npm run maps:paint -- <command>, which /prepare-session runs.
import { fileURLToPath } from 'node:url';
import { runPaint } from './run';

const at = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

process.exitCode = await runPaint({
  argv: process.argv.slice(2),
  env: process.env,
  artDir: at('art'),
  listDir: at('data/paint'),
  log: (line) => console.log(line),
  fail: (line) => console.error(line),
});
