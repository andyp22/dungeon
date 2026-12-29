/** A fight weighed against the party, when it is planned and before it starts in play. */
import type { Character } from '@dungeon/shared';
import { MOST_OVER_DEADLY, rate, thresholds } from './difficulty';
import type { Monster } from './plan';
import { type Look, Refused } from './tool';

export interface Party {
  /** The levels that encounters are weighed against. */
  levels: number[];
  /** What was assumed to get them. */
  notes: string[];
}

/** The party as it stands. What is missing is assumed to be weak, so that no encounter comes out too hard. */
export function partyOf(characters: readonly Character[]): Party {
  const notes: string[] = [];
  const levels = characters.map(({ name, level }) => {
    if (level >= 1) return level;
    notes.push(`${name} has no class levels and is counted as level 1.`);
    return 1;
  });
  if (!characters.some(({ companion }) => !companion)) {
    notes.push("There is no player's character in Foundry yet, so one of level 1 is counted for them.");
    levels.push(1);
  }
  return { levels, notes };
}

/**
 * Weighs monsters against the party. An enemy built as a character has no rating and is worth nothing
 * here: a fight with one is unrated, and the numbers are of the others alone.
 */
export function weigh(monsters: readonly Pick<Monster, 'xp' | 'count'>[], { levels }: Party) {
  const rated = monsters.flatMap(({ xp, count }) => (xp === undefined ? [] : [{ xp, count }]));
  const { tooHard, rating, ...weight } = rate(rated, levels);
  const needed = thresholds(levels);
  return { ...weight, rating: rated.length < monsters.length ? ('unrated' as const) : rating, needed, tooHard, most: needed.deadly * MOST_OVER_DEADLY };
}

export async function monster(look: Look, { entry, count }: { entry: string; count: number }): Promise<Monster> {
  const found = await look('read_compendium', { entry, page: 1 });
  const { cr, xp, name, type } = found;
  if (type === 'character') return { entry: found.entry, name, count };
  if (type !== 'npc' || cr === undefined || xp === undefined) throw new Refused(`${name} is not a monster with a challenge rating`);
  return { entry: found.entry, name, count, cr, xp };
}
