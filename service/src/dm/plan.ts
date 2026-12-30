import { dungeonSchema } from '@dungeon/mapgen';
import { z } from 'zod';

/**
 * The shape of a campaign plan, as the planner gives it and as it is kept. All of it is secret: it
 * stays in the database, keyed by world and DM user, and is never posted, logged or sent to Foundry.
 */

const short = z.string().trim().min(1).max(200);
const text = z.string().trim().min(1).max(4_000);

export const goalSchema = z
  .strictObject({
    aim: text.describe('What the campaign is for'),
    win: text.describe('How it can be won'),
    lose: text.describe('How it can be lost'),
    told: z.boolean().describe('Whether the players are told the goal at the start'),
    howToWorkItOut: text.optional().describe('Needed if they are not told: how they can work it out'),
  })
  .refine(({ told, howToWorkItOut }) => told || howToWorkItOut !== undefined, { path: ['howToWorkItOut'], message: 'say how the players can work out a goal they are not told' });

export const MAX_CHAPTERS = 20;

const chapterOutline = z.strictObject({ title: short, purpose: text.describe('What the chapter is for'), place: text, leadsToGoal: text.describe('How it leads to the goal') });

export const laterSchema = z.strictObject({
  chapters: z.array(chapterOutline).min(1).max(MAX_CHAPTERS).describe('The chapter you are planning and every one after it, in order. They take the place of those in the outline'),
});

export const outlineSchema = z.strictObject({
  truth: text.describe('What is really going on'),
  opponent: text.describe('Who or what stands against the party'),
  opponentAim: text.describe('What the opponent is after'),
  chapters: z.array(chapterOutline).min(1).max(MAX_CHAPTERS).describe('Every chapter of the campaign, in order'),
});

export const chapterSchema = z.strictObject({
  places: z.array(z.strictObject({ name: short, description: text })).min(1).max(20),
  ifNothing: text.describe('What happens if the party does nothing'),
  onward: text.describe('The ways onward to the next chapter'),
  rewards: text,
  sources: z.array(z.string().min(1).max(200)).max(40).optional().describe('Of an adventure: the entry ids (installed) or section refs (imported) of what this chapter was made from, to read again in play'),
});

export const clueSchema = z.strictObject({
  name: short.describe('A short name of your own for the clue. Saving the same name again replaces it'),
  chapter: z.int().min(1).max(MAX_CHAPTERS).describe('The chapter it is found in'),
  toGoal: z.boolean().describe('Whether it leads to the goal of the campaign'),
  conclusion: text.describe('What it lets the party conclude'),
  place: text.describe('Where and how it is found'),
  clue: text.describe('What is found'),
});

export const personSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  notes: z.string().trim().min(1).max(4_000).describe('Who they are, how they speak, what they know'),
  agenda: z.string().trim().min(1).max(2_000).describe('What they want and plan'),
});

/** The shapes a map can be painted in, and the squares of each. The long side sets the size of a square. */
export const PAINT_SHAPES = {
  wide: { aspect: '3:2', columns: 30, rows: 20 },
  tall: { aspect: '2:3', columns: 20, rows: 30 },
  square: { aspect: '1:1', columns: 24, rows: 24 },
} as const;
export type PaintShape = keyof typeof PAINT_SHAPES;

export const paintSchema = z.strictObject({
  picture: z.string().trim().min(1).max(1_500).describe('What the painter is to show, seen from straight above: the land, what stands on it and the light. No creatures or people, no writing, no grid, and no names'),
  shape: z.enum(['wide', 'tall', 'square']).describe('wide is 30 by 20 squares of 5 feet, tall 20 by 30 and square 24 by 24'),
});

export const encounterSchema = z.strictObject({
  name: short.describe('A short name of your own for the encounter. Saving the same name again replaces it'),
  monsters: z
    .array(z.strictObject({ entry: z.string().min(1).max(200).describe('The entry id that search_compendium gave'), count: z.int().min(1).max(30) }))
    .min(1)
    .max(10),
  ground: text.describe('Where it takes place, and what there matters in a fight'),
  want: text.describe('What the monsters want'),
  giveUp: text.describe('When they flee, surrender or give up'),
  map: text.describe('What a map for it has to show'),
  mapId: z.string().min(1).max(200).optional().describe('The id of a map of the library that shows it, as search_maps gave it. Leave it out if none fits'),
  paint: paintSchema.optional().describe('A map to be painted, if none of the library fits and the ground is outdoors or a set piece that needs no walls'),
  draw: dungeonSchema.optional().describe('A stone dungeon to be drawn, if no map of the library fits and the ground is indoors or underground, but no cave'),
});

export type Goal = z.infer<typeof goalSchema>;
export type Outline = z.infer<typeof outlineSchema>;
export type ChapterDetail = z.infer<typeof chapterSchema>;
export type Clue = z.infer<typeof clueSchema>;
export type Person = z.infer<typeof personSchema>;

export interface Monster {
  entry: string;
  name: string;
  count: number;
  /** Neither for an enemy built as a character, which has no rating. */
  cr?: number;
  xp?: number;
}

export type Encounter = Omit<z.infer<typeof encounterSchema>, 'monsters'> & {
  /** With which `draw` is laid out, so that the map is the one the planner was told of. */
  drawSeed?: string;
  monsters: Monster[];
  rating: string;
  adjustedXp: number;
};

/** What a planning turn has saved so far. Nothing of it counts until the plan is finished. */
export interface Draft {
  goal?: Goal;
  outline?: Outline;
  /** The first chapter. */
  chapter?: ChapterDetail;
  /** When a later chapter is planned: that chapter and all after it, if they were revised. */
  later?: Outline['chapters'];
  clues: Clue[];
  people: Person[];
  encounters: Encounter[];
}

export const emptyDraft = (): Draft => ({ clues: [], people: [], encounters: [] });

/** A whole plan. */
export type Plan = Required<Omit<Draft, 'later'>>;

/** The whole plan of a later chapter. */
export type ChapterPlan = Pick<Plan, 'chapter' | 'clues' | 'people' | 'encounters'> & Pick<Draft, 'later'>;

/** How many clues must lead to a goal that the players are not told. */
export const CLUES_TO_GOAL = 3;

export const nameKey = (name: string) => name.trim().toLowerCase();

/** The list with `item` added, or put in the place of the one of the same name. */
export const upsert = <Item extends { name: string }>(list: readonly Item[], item: Item): Item[] => {
  const at = list.findIndex(({ name }) => nameKey(name) === nameKey(item.name));
  return at < 0 ? [...list, item] : list.with(at, item);
};

/** What is still missing before the draft is a plan. */
export function missing({ goal, outline, chapter, clues }: Draft): string[] {
  const chapters = outline?.chapters.length;
  const toGoal = clues.filter((clue) => clue.toGoal).length;
  return [
    ...(goal ? [] : ['the goal (save_goal)']),
    ...(outline ? [] : ['the outline (save_outline)']),
    ...(chapter ? [] : ['the first chapter (save_chapter)']),
    ...(goal && !goal.told && toGoal < CLUES_TO_GOAL ? [`clues to the goal: the players are not told it, so ${CLUES_TO_GOAL} must lead to it, and ${toGoal} do (save_clues)`] : []),
    ...(chapters === undefined ? [] : clues.filter((clue) => clue.chapter > chapters).map((clue) => `the chapter of the clue "${clue.name}": the outline has ${chapters}`)),
  ];
}

/** The whole plan, or nothing. */
export function wholePlan(draft: Draft): Plan | undefined {
  const { goal, outline, chapter } = draft;
  return goal && outline && chapter && !missing(draft).length ? { ...draft, goal, outline, chapter } : undefined;
}
