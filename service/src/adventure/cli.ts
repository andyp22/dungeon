// Usage: npm run adventure:import -- <folder> [name]
import { runImport } from './run';

process.exitCode = await runImport({
  argv: process.argv.slice(2),
  env: process.env,
  cwd: process.cwd(),
  log: (line) => console.log(line),
  fail: (line) => console.error(line),
});
