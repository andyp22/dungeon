/**
 * What the commands do in the page of the world in which maps are prepared. The functions are sent there as text, so
 * they use nothing of this file. Nothing here changes or removes a scene. Checked against Foundry 13.351
 * (`common/documents/{scene,tile,user,macro}.mjs`, `client/documents/{scene,user,macro}.mjs`, `client/canvas/placeables/tile.mjs`).
 */
import { MODULE_ID } from '@dungeon/shared';
import type { MadeFrom, NoteTexts } from './from-foundry';

interface JournalPage {
  name: string;
  sort: number;
  type: string;
  text?: { content?: string | null };
}

interface InPage {
  game: {
    scenes: Iterable<{ id: string; flags: Record<string, { prepare?: { hash?: string } } | undefined>; toObject: () => object }> & { get: (id: string) => { toObject: () => object } | undefined };
    users: Iterable<{ name: string; hotbar: Record<string, string>; delete: () => Promise<unknown>; assignHotbarMacro: (macro: unknown, slot: number) => Promise<unknown> }>;
    macros: Iterable<{ flags: Record<string, { original?: boolean } | undefined> }>;
    user: unknown;
    journal: { get: (id: string) => { name: string; pages: Iterable<JournalPage> & { get: (id: string) => JournalPage | undefined } } | undefined };
  };
  Scene: { implementation: { create: (data: object) => Promise<unknown> } };
  Macro: { implementation: { create: (data: object) => Promise<unknown> } };
  User: { create: (data: object) => Promise<unknown> };
}

/** The scene of a map, on which nothing is drawn yet. `original` is the picture with the marks for the DM, if there is one. */
export const sceneData = (made: MadeFrom, original: string | undefined) => ({
  name: `Map ${made.map}`,
  // Foundry makes the first scene the active one if this is not said.
  active: false,
  // Some sixty would fill the screen. They are in the list of scenes, in the order of their numbers.
  navigation: false,
  sort: made.map * 100,
  width: made.width,
  height: made.height,
  padding: 0,
  background: { src: made.picture },
  grid: { type: 1, size: made.gridSize, distance: 5, units: 'ft' },
  tokenVision: true,
  environment: { globalLight: { enabled: true } },
  // A Game Master sees a hidden tile at half its opacity, and so nothing of this one. No thumbnail has hidden tiles.
  tiles: original === undefined ? [] : [{ texture: { src: original }, x: 0, y: 0, width: made.width, height: made.height, elevation: 0, sort: 0, alpha: 0, hidden: true, locked: true, flags: { [MODULE_ID]: { original: true } } }],
  flags: { [MODULE_ID]: { prepare: made } },
});

/**
 * Only what is on the screen is changed and nothing that is kept, so that each scene opens without its original and no
 * lock is in the way. A hidden tile is drawn at half of this, which leaves the clean picture to be seen through it.
 */
const SHOW_OR_HIDE = `
const originals = canvas.ready ? canvas.tiles.placeables.filter((tile) => tile.document.flags[${JSON.stringify(MODULE_ID)}]?.original) : [];
if (!canvas.ready) ui.notifications.info('Open a scene first.');
else if (!originals.length) ui.notifications.info('This map has no original.');
else if (!originals.some((tile) => tile.mesh)) ui.notifications.info('The original of this map could not be loaded.');
for (const { mesh } of originals) if (mesh) mesh.unoccludedAlpha = mesh.unoccludedAlpha > 0 ? 0 : 1;
`;

/** The macro with which the user shows the original. */
export const buttonData = () => ({ name: 'Show or hide the original', type: 'script', img: 'icons/svg/eye.svg', command: SHOW_OR_HIDE, flags: { [MODULE_ID]: { original: true } } });

/** Makes that macro if it is not there, and gives it to the user of that name on key 1, or on the first that is free. */
export async function addButton({ data, scope, name }: { data: object; scope: string; name: string }): Promise<void> {
  const { game, Macro } = globalThis as unknown as InPage;
  if ([...game.macros].some(({ flags }) => flags[scope]?.original)) return;
  const macro = await Macro.implementation.create(data);
  if (!macro) throw new Error('Foundry did not make the macro');
  const user = [...game.users].find((each) => each.name === name);
  if (!user) return;
  let slot = 1;
  while (user.hotbar[slot]) slot++;
  if (slot <= 10) await user.assignHotbarMacro(macro, slot);
}

export function flagsOfScenes(): { id: string; flags: object }[] {
  return [...(globalThis as unknown as InPage).game.scenes].map(({ id, flags }) => ({ id, flags }));
}

/** A scene as Foundry exports it, and beside it what its notes lead to, which is no part of it. */
export interface SceneAt {
  scene: object;
  notes: NoteTexts;
}

/** A note is called as Foundry calls it: by its page, or by its journal entry if it is of no page. The text is that of this page or of the first. */
export function sceneAt(id: string): SceneAt | null {
  const { game } = globalThis as unknown as InPage;
  const scene = game.scenes.get(id)?.toObject();
  if (!scene) return null;
  const notes: NoteTexts = {};
  for (const { _id, entryId, pageId } of (scene as { notes?: { _id: string; entryId?: string | null; pageId?: string | null }[] }).notes ?? []) {
    const entry = entryId ? game.journal.get(entryId) : undefined;
    if (!entry) continue;
    const page = pageId ? entry.pages.get(pageId) : undefined;
    const told = page ?? [...entry.pages].filter(({ type }) => type === 'text').sort((a, b) => a.sort - b.sort)[0];
    // Far more than is taken of it once it is plain text.
    const text = told?.text?.content?.slice(0, 20_000);
    notes[_id] = { name: page?.name ?? entry.name, ...(text && { text }) };
  }
  return { scene, notes };
}

/** False if a scene of that map is there, which is left as it is. */
export async function addScene({ data, scope, hash }: { data: object; scope: string; hash: string }): Promise<boolean> {
  const { game, Scene } = globalThis as unknown as InPage;
  if ([...game.scenes].some(({ flags }) => flags[scope]?.prepare?.hash === hash)) return false;
  if (!(await Scene.implementation.create(data))) throw new Error('Foundry did not make the scene');
  return true;
}

interface Person {
  user: string;
  password: string;
}
export async function setUpUsers({ you, service }: { you: Person; service: Person }): Promise<void> {
  const { game, User } = globalThis as unknown as InPage;
  const there = new Set([...game.users].map(({ name }) => name));
  for (const { user, password } of [you, service]) if (!there.has(user)) await User.create({ name: user, password, role: 4 });
}

/** Everybody could sign in as that one. */
export async function removeFirstUser(): Promise<void> {
  const { game } = globalThis as unknown as InPage;
  for (const user of [...game.users]) if (user.name === 'Gamemaster' && user !== game.user) await user.delete();
}
