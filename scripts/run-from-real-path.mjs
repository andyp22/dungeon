// Usage: node scripts/run-from-real-path.mjs <js entry point> [args...]
//
// Windows may start a shell in "e:\..." instead of "E:\...". Node then treats the two spellings as
// different modules, so Vitest loads twice and every test file fails. Running the tool with the
// directory spelled as the file system spells it avoids that. On other systems this changes nothing.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const [entry, ...args] = process.argv.slice(2);
const cwd = realpathSync.native(process.cwd());
const result = spawnSync(process.execPath, [resolve(cwd, entry), ...args], { cwd, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
