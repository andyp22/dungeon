// What a person puts right of the maps of an adventure, in a file. The marks are stored with the map as well, so that they stay in force without it; the rest is only there.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { kindOf, nothing } from './failure';
import { marksSchema } from './look';
import type { Marks } from './paint-out';
import type { Grid } from './picture';

/** All of it in thousandths of the part of the picture that is the map. */
export interface Correction {
  /** What is painted over before the marks that the model finds. Without any, what was given before is taken away. Not there: that stays. */
  marks?: Marks | undefined;
  /** In place of the measured one. All three of the width, so that it does not depend on how large the picture is. */
  grid?: Grid | undefined;
  /** The map is shown without walls, whatever a model said of it. So are its other versions. */
  walls?: false | undefined;
}

/** Smaller ones make more squares than a scene may have, and would take very long to paint by. */
const LEAST_SQUARE = 4;

const correctionSchema = z.strictObject({
  marks: marksSchema.partial().transform(({ circles = [], rects = [], lines = [] }) => ({ circles, rects, lines })).optional(),
  grid: z.strictObject({ size: z.number().min(LEAST_SQUARE), x: z.number().min(0), y: z.number().min(0) }).refine(({ size, x, y }) => x < size && y < size).optional(),
  walls: z.literal(false).optional(),
}).refine(({ marks, grid, walls }) => marks ?? grid ?? walls === false);
/** By the hash of the picture, as `MapRow` has it. */
const fileSchema = z.record(z.string().regex(/^[a-f0-9]{64}$/), correctionSchema);

/** None if there is no such file. One that is wrong is refused, in words that quote nothing of it. */
export async function readCorrections(path: string): Promise<ReadonlyMap<string, Correction>> {
  const refused = (why: string) => nothing(`The file with corrections of maps ${why}.`);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw refused(`could not be read (${kindOf(error)})`);
  }
  let content: unknown;
  try {
    // Windows can put a mark of its own before the text.
    content = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw refused('is not JSON');
  }
  const read = fileSchema.safeParse(content);
  if (!read.success) throw refused('does not have the right form');
  return new Map(Object.entries(read.data).map(([hash, { marks, grid, walls }]) => [hash, { ...(marks && { marks }), ...(grid && { grid }), ...(walls === false && { walls }) }]));
}
