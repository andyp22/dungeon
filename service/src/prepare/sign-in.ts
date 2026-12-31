// What is kept beside the world in which maps are prepared: who signs in to it, and which maps got a scene.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { easyPassword } from '../review/review';
import { readKept, writeWhole } from './kept';

const user = z.object({ user: z.string(), password: z.string() });
const signInSchema = z.object({
  world: z.string(),
  /** The user, who may have changed the password in Foundry since. */
  you: user,
  /** Whom the commands sign in as. */
  service: user,
  /** What the names of the pictures are made with: the same for the same picture, and telling nothing. */
  names: z.string().regex(/^[a-f0-9]{64}$/),
  /** Both users are in the world, and the one without a password is gone. */
  ready: z.boolean(),
});
export type SignIn = z.infer<typeof signInSchema> & { finished: () => Promise<void> };

export const signInFile = (folder: string) => join(folder, 'sign-in.json');

/** That of the world, made and kept before the world is, so that it can never be there without. */
export async function signInFor(folder: string, isWorldThere: boolean): Promise<SignIn> {
  const path = signInFile(folder);
  const kept = await readKept(path).catch(() => null);
  let signIn = signInSchema.safeParse(kept).data;
  if (!signIn && kept !== undefined) throw new Error('data/prepared-maps/sign-in.json cannot be read. Put back a copy of it: without it the world with the prepared maps cannot be opened by a command.');
  if (!signIn && isWorldThere) throw new Error('data/prepared-maps/sign-in.json is missing, but the world with the prepared maps is there. Put back a copy of the file, or see the README under "If the passwords are lost".');
  signIn ??= {
    world: 'Book maps to prepare',
    you: { user: 'Mapmaker', password: easyPassword() },
    service: { user: 'Map Service', password: randomBytes(24).toString('hex') },
    names: randomBytes(32).toString('hex'),
    ready: false,
  };
  const save = (content: z.infer<typeof signInSchema>) => writeWhole(path, `${JSON.stringify(content, null, 2)}\n`);
  if (kept === undefined || (signIn.ready && !isWorldThere)) {
    signIn = { ...signIn, ready: false };
    await save(signIn);
  }
  const content = signIn;
  return { ...content, finished: () => save({ ...content, ready: true }) };
}

/** By their hashes. In a world that was made anew none has. */
export async function madeBefore(folder: string, isWorldThere: boolean) {
  const path = join(folder, 'made.json');
  const hashes = new Set(isWorldThere ? z.array(z.string()).safeParse(await readKept(path).catch(() => undefined)).data : []);
  return {
    has: (hash: string) => hashes.has(hash),
    async add(more: readonly string[]) {
      for (const hash of more) hashes.add(hash);
      await writeWhole(path, JSON.stringify([...hashes]));
    },
  };
}
