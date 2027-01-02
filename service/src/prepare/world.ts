/** The world in which maps are prepared, while a command has its Foundry run. Checked against Foundry 13.351. */
import { MODULE_ID } from '@dungeon/shared';
import type { Browser, Page } from 'playwright';
import { type Folders, startServer } from '../review/foundry';
import { launch, shutWorld, usersOf, visit } from '../review/session';
import type { MadeFrom } from './from-foundry';
import { type SceneAt, addButton, addScene, buttonData, flagsOfScenes, removeFirstUser, sceneAt, sceneData, setUpUsers } from './in-page';
import type { SignIn } from './sign-in';
import { PREPARE_WORLD } from './world-folder';

/** There is no way here to change or remove a scene. */
export interface PrepareWorld {
  /** What is written on each scene for this service and for others. */
  scenes: () => Promise<{ id: string; flags: object }[]>;
  /** Gives the user the button that shows the original, unless it is there. */
  addButton: () => Promise<void>;
  /** Makes the scene of a map, unless it has one. `original` is the picture that is laid over it, hidden. */
  add: (made: MadeFrom, original: string | undefined) => Promise<boolean>;
  /** All that one scene has, and what the journal says at its notes. */
  read: (id: string) => Promise<SceneAt | null>;
  /** Closes the world, so that all is written, and ends its Foundry. */
  close: () => Promise<void>;
}

export async function openPrepareWorld(folders: Folders, signIn: SignIn, signal?: AbortSignal): Promise<PrepareWorld> {
  let browser: Browser | undefined;
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let page: Page | undefined;
  const close = async () => {
    // Without this it is as after a crash, which its databases survive.
    if (page && server) await shutWorld(page, server.url).catch(() => false);
    await browser?.close().catch(() => {});
    await server?.kill();
  };
  // Until somebody is signed in nothing is done in the world, and what waits for a page then fails at once.
  const stop = () => void (page ? undefined : browser?.close().catch(() => {}));
  signal?.addEventListener('abort', stop);
  try {
    browser = await launch();
    server = await startServer(folders, PREPARE_WORLD, signal, { isApart: true });
    signal?.throwIfAborted();
    const { url } = server;
    const { you, service } = signIn;
    if (!signIn.ready && !(await usersOf(browser, url)).includes(service.user)) {
      const { page: first } = await visit(browser, url, 'Gamemaster', '');
      await first.evaluate(setUpUsers, { you, service });
      await first.context().close();
    }
    ({ page } = await visit(browser, url, service.user, service.password));
    if (!signIn.ready) {
      await page.evaluate(setUpUsers, { you, service });
      await page.evaluate(removeFirstUser);
      await signIn.finished();
    }
    const at = page;
    return {
      scenes: () => at.evaluate(flagsOfScenes),
      addButton: () => at.evaluate(addButton, { data: buttonData(), scope: MODULE_ID, name: you.user }),
      add: (made, original) => at.evaluate(addScene, { data: sceneData(made, original), scope: MODULE_ID, hash: made.hash }),
      read: (id) => at.evaluate(sceneAt, id),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}
