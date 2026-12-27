import { cpSync, existsSync, lstatSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { MODULE_ID } from '../../shared/src/module-id.ts';

function isThisModule(folder: string): boolean {
  try {
    return (JSON.parse(readFileSync(join(folder, 'module.json'), 'utf8')) as { id?: unknown }).id === MODULE_ID;
  } catch {
    return false;
  }
}

/**
 * Copies the built module into Foundry's user data folder, the one that holds `Data` and `Config`.
 * Writes only `Data/modules/claude-dungeon-master` and gives its path.
 */
export function installModule(built: string, foundryData: string): string {
  if (!isThisModule(built)) throw new Error(`No built module in ${built}. Run npm run build first.`);
  const modules = join(foundryData, 'Data', 'modules');
  if (!existsSync(modules)) throw new Error(`${modules} does not exist. Give the Foundry user data folder.`);

  const target = join(modules, MODULE_ID);
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink()) throw new Error(`${target} is a link. Remove it first.`);
  if (existing && !isThisModule(target)) throw new Error(`${target} is not this module. Move it away first.`);
  rmSync(target, { recursive: true, force: true });
  cpSync(built, target, { recursive: true });
  return target;
}
