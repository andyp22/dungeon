// A copy of each scene that the user drew on, outside of Foundry, as a file that Foundry itself can import.
import { copyFile, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeWhole } from './kept';

/** How many of the ones before it are kept. */
const KEPT = 5;
/** With less than this share of what was there before, something may have gone wrong. */
const MUCH_LESS = 0.75;

type Scene = Record<string, unknown>;
const countOf = (scene: Scene | undefined) => ['walls', 'lights', 'drawings'].reduce((sum, part) => sum + (Array.isArray(scene?.[part]) ? (scene[part] as unknown[]).length : 0), 0);

/** As `ClientDocument#toCompendium` of Foundry 13.351 leaves it when a scene is exported, but for its folder. */
function exported(scene: Scene): Scene {
  const { ownership } = scene as { ownership?: { default?: unknown } };
  const rest = Object.fromEntries(Object.entries(scene).filter(([field]) => !['_id', 'sort', 'folder', 'active', 'ownership'].includes(field)));
  return { ...rest, ...(typeof ownership?.default === 'number' && { ownership: { default: ownership.default } }) };
}

/** Without what changes when nothing was drawn. */
const drawnOf = (scene: Scene) => JSON.stringify(Object.fromEntries(Object.entries(scene).filter(([field]) => field !== '_stats' && field !== 'thumb')));

const isThere = async (path: string) => (await stat(path).catch(() => null)) !== null;

/** `name` is that of the file, without its ending. */
export async function keepBackup({ folder, name, scene, now = new Date() }: { folder: string; name: string; scene: object; now?: Date }): Promise<'written' | 'same' | 'empty' | 'much less'> {
  const content = exported(scene as Scene);
  if (!['walls', 'drawings'].some((part) => Array.isArray(content[part]) && (content[part] as unknown[]).length)) return 'empty';
  const path = (ending = '') => join(folder, `${name}${ending}.json`);

  const text = await readFile(path(), 'utf8').catch(() => undefined);
  let before: Scene | undefined;
  try {
    before = text === undefined ? undefined : (JSON.parse(text) as Scene);
  } catch {
    // It is kept among those before all the same.
  }
  if (before && drawnOf(before) === drawnOf(content)) return 'same';

  const isMuchLess = countOf(content) < MUCH_LESS * countOf(before);
  if (text !== undefined) {
    if (isMuchLess) {
      const date = now.toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
      let dated = `-${date}`;
      for (let n = 2; await isThere(path(dated)); n++) dated = `-${date}-${n}`;
      await copyFile(path(), path(dated));
    }
    for (let n = KEPT - 1; n >= 1; n--) if (await isThere(path(`.${n}`))) await rename(path(`.${n}`), path(`.${n + 1}`));
    // Copied, so that there is one at every moment.
    await copyFile(path(), path('.1'));
  }
  await writeWhole(path(), `${JSON.stringify(content, null, 2)}\n`);
  return isMuchLess ? 'much less' : 'written';
}
