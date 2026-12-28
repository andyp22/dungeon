/**
 * The style that painted maps share, approved by the user from a test picture. It holds no story: the
 * test shows a made-up meadow, and both files are committed.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { PaintRefused } from './download';

/** What every map is asked to be, whatever its style. */
const FRAMING = 'A battle map for a tabletop game, seen from straight above (orthographic, top-down). No grid lines, no writing, no frame, no creatures and no people.';
/** What the style is tried on. */
const TEST_SUBJECT = 'An open meadow with a dirt track, a shallow stream with a wooden footbridge, a few boulders and some trees.';

export const styleSchema = z.strictObject({
  /** The painter's id of the model. */
  model: z.string().regex(/^[\w./: -]{1,100}$/),
  words: z.string().trim().min(1).max(1_000),
  /** Settings of the model, such as its resolution. */
  settings: z.record(z.string().regex(/^\w{1,60}$/), z.string().max(200)).optional(),
  /** The painter's id of the approved test, for models that take a reference. */
  reference: z.string().regex(/^[\w.:-]{1,200}$/).optional(),
});
export type Style = z.infer<typeof styleSchema>;

export const STYLE_FILE = 'map-style.json';
export const STYLE_TEST = 'map-style-test';

export const promptFor = (picture: string, words: string) => `${picture}\n\n${FRAMING}\n\nStyle: ${words}`;
export const testPrompt = (words: string) => promptFor(TEST_SUBJECT, words);

/** The approved style, or nothing while there is none. */
export async function readStyle(artDir: string): Promise<Style | undefined> {
  let text;
  try {
    text = await readFile(join(artDir, STYLE_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return styleSchema.parse(JSON.parse(text));
  } catch {
    throw new PaintRefused(`art/${STYLE_FILE} cannot be read. Save the style again.`);
  }
}
