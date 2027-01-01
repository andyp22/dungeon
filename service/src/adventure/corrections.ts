// What a person puts right of the maps of an adventure, in a file. The marks are stored with the map as well, so that they stay in force without it; the rest is only there.
import { readFile } from 'node:fs/promises';
import { MAP_LIMITS } from '@dungeon/shared';
import { z } from 'zod';
import { kindOf, nothing } from './failure';
import { marksSchema } from './look';
import type { HandMarks } from './paint-out';
import type { Grid } from './picture';

/** All of it in thousandths of the part of the picture that is the map. */
export interface Correction {
  /** What is painted over before the marks that the model finds. Without any, what was given before is taken away. Not there: that stays. */
  marks?: HandMarks | undefined;
  /** In place of the measured one. All three of the width, so that it does not depend on how large the picture is. */
  grid?: Grid | undefined;
  /** How many feet a square of it is, in place of what the model read. */
  feet?: number | undefined;
  /** It is only to look at, whatever its scale. That it is for play cannot be said, as that takes a scale. */
  use?: 'picture' | undefined;
  /**
   * `false`: the map is shown without walls, whatever a model said of it. `solid`: its buildings are seen from the roof, and nobody goes in. So are its other versions.
   * `from`: it has those of the answer that is stored with that picture, by its hash, as a person knows that both are the same map.
   */
  walls?: false | 'solid' | { from: string } | undefined;
}

/** Smaller ones make more squares than a scene may have. */
const LEAST_SQUARE = 1_000 / MAP_LIMITS.squares;

/** Two hundred miles. */
const MOST_FEET = 1_056_000;

const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);

const place = z.number().min(0).max(1_000);
const size = z.number().positive().max(1_000);
const copySchema = z
  .strictObject({ x: place, y: place, width: size, height: size, from: z.strictObject({ x: place, y: place }) })
  .refine(({ x, y, width, height, from }) => Math.max(x, from.x) + width <= 1_000 && Math.max(y, from.y) + height <= 1_000);

const correctionSchema = z.strictObject({
  marks: marksSchema
    .partial()
    .extend({ copies: z.array(copySchema).max(100).optional(), instead: z.literal(true).optional() })
    .transform(({ circles = [], rects = [], lines = [], copies, instead }) => ({ circles, rects, lines, ...(copies?.length && { copies }), ...(instead && { instead }) }))
    .optional(),
  grid: z.strictObject({ size: z.number().min(LEAST_SQUARE), x: z.number().min(0), y: z.number().min(0) }).refine(({ size, x, y }) => x < size && y < size).optional(),
  feet: z.number().min(1).max(MOST_FEET).optional(),
  use: z.literal('picture').optional(),
  walls: z.union([z.literal(false), z.literal('solid'), z.strictObject({ from: hashSchema })]).optional(),
}).refine((correction) => Object.values(correction).some((value) => value !== undefined));
/** By the hash of the picture, as `MapRow` has it. */
const fileSchema = z.record(hashSchema, correctionSchema);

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
  return new Map(Object.entries(read.data).map(([hash, { marks, grid, feet, use, walls }]) => [hash, { ...(marks && { marks }), ...(grid && { grid }), ...(feet !== undefined && { feet }), ...(use && { use }), ...(walls !== undefined && { walls }) }]));
}
