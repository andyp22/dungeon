// Usage: npm run maps:check
// The user is also the player, so only counts, file names and what is wrong are printed.
import { fileURLToPath } from 'node:url';
import { createMaps, describeCheck } from './library';

const folder = fileURLToPath(new URL('../../../data/maps', import.meta.url));
try {
  const result = await createMaps({ folder }).check();
  console.log(describeCheck(result));
  if (!result.usable && !result.problems.length) console.log(`Put maps in ${folder}.`);
} catch (error) {
  console.error(`The maps folder could not be read (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`);
  process.exitCode = 1;
}
