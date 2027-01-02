/**
 * The folder of the world in which the user prepares maps. It holds the user's work, so nothing here, and nothing that
 * a command does, takes it away or puts another in its place: one that was left half made is finished by the next run.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Folders, LASTING_WORLD, type World, isWorldThere, manifestOf, worldPath } from '../review/foundry';

export const PREPARE_WORLD: World = { id: LASTING_WORLD, title: 'Book maps to prepare', mark: 'prepare' };

/** In the folder of the world, as Foundry is told of it. */
export const PICTURES = `worlds/${PREPARE_WORLD.id}/maps`;

/** Whether it is there. Throws if what is there is not that world, or if Foundry would change it by opening it. */
export function isPrepareWorldThere(folders: Folders): boolean {
  if (!isWorldThere(folders.dataPath, PREPARE_WORLD)) return false;
  type Versions = { coreVersion?: string; systemVersion?: string };
  const found = JSON.parse(readFileSync(join(worldPath(folders.dataPath, PREPARE_WORLD), 'world.json'), 'utf8')) as Versions;
  const installed = manifestOf(folders, PREPARE_WORLD);
  if (found.coreVersion !== installed.coreVersion || found.systemVersion !== installed.systemVersion) {
    throw new Error(`The world "${PREPARE_WORLD.title}" was last open in another version of Foundry or dnd5e. Start Foundry and open it once yourself, so that you can keep a copy of it first. Then close Foundry and run this again.`);
  }
  return true;
}

/** Throws if anything of that name is there. */
export function makePrepareWorld(folders: Folders): void {
  const path = worldPath(folders.dataPath, PREPARE_WORLD);
  // Whole or not at all. Only this folder, which nobody else knows of, is ever taken away.
  const partial = `${path}.${randomUUID()}.tmp`;
  mkdirSync(partial);
  try {
    writeFileSync(join(partial, 'world.json'), JSON.stringify(manifestOf(folders, PREPARE_WORLD), null, 2));
    if (isWorldThere(folders.dataPath, PREPARE_WORLD)) throw new Error('The world is there already.');
    renameSync(partial, path);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
}
