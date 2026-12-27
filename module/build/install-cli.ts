// Usage: npm run module:install [-- <Foundry user data folder>]
import { fileURLToPath } from 'node:url';
import { MODULE_ID } from '../../shared/src/module-id.ts';
import { installModule } from './install.ts';

const foundryData = process.argv[2] ?? process.env.FOUNDRY_DATA_PATH;
if (!foundryData) {
  console.error('Set FOUNDRY_DATA_PATH in .env to the Foundry user data folder, or give the folder as an argument.');
  process.exit(1);
}
try {
  const target = installModule(fileURLToPath(new URL(`../dist/${MODULE_ID}`, import.meta.url)), foundryData);
  console.log(`Installed in ${target}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
