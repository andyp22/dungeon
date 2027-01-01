// Usage: npm run adventure:maps -- <folder> [name] [--count] [--images-only] [--at-most=<n>] [--page=<n>] [--walls]
import { fileURLToPath } from 'node:url';
import { runMaps } from './maps';

const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());

process.exitCode = await runMaps({
  argv: process.argv.slice(2),
  env: process.env,
  cwd: process.cwd(),
  pictures: fileURLToPath(new URL('../../../data/adventures', import.meta.url)),
  corrections: fileURLToPath(new URL('../../../data/adventure-corrections.json', import.meta.url)),
  signal: stop.signal,
  log: (line) => console.log(line),
  fail: (line) => console.error(line),
});
