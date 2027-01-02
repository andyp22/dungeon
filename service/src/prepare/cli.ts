// Usage: npm run maps:prepare -- "<adventure name>" [--maps=12,22] [folder of the adventure], or npm run maps:collect -- "<adventure name>" [--maps=12,22]
import { fileURLToPath } from 'node:url';
import { runCollect } from './collect';
import { runPrepare } from './run';
import { openPrepareWorld } from './world';

const pathOf = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const [command, ...argv] = process.argv.slice(2);
const run = { prepare: runPrepare, collect: runCollect }[command ?? ''];
if (!run) throw new Error('The first argument is prepare or collect.');

const stop = new AbortController();
// For as long as it runs: a second Ctrl+C must not end it before Foundry has written all.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (!stop.signal.aborted) console.error('Stopping. If Foundry is open it is closed first, so that all is saved. Please wait.');
    stop.abort();
  });
}

process.exitCode = await run({
  argv,
  env: process.env,
  cwd: process.env.INIT_CWD ?? process.cwd(),
  repository: pathOf(''),
  pictures: pathOf('data/adventures'),
  kept: pathOf('data/prepared-maps'),
  open: openPrepareWorld,
  signal: stop.signal,
  log: (line) => console.log(line),
  fail: (line) => console.error(line),
});
