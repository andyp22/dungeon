/**
 * How hard an encounter is, by the 2014 rules. `dnd5e` 5.2.5 only has the 2024 experience budgets,
 * so the thresholds of the 2014 Basic Rules by character level are kept here.
 */

/** Easy, medium, hard and deadly for one character of each level, from 1. */
const BY_LEVEL = [
  [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500], [250, 500, 750, 1100],
  [300, 600, 900, 1400], [350, 750, 1100, 1700], [450, 900, 1400, 2100], [550, 1100, 1600, 2400], [600, 1200, 1900, 2800],
  [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500], [1100, 2200, 3400, 5100], [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400],
  [1600, 3200, 4800, 7200], [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700],
] as const;

/** What the experience of the monsters is multiplied by, from the lowest step. */
const STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5] as const;

export interface Thresholds {
  easy: number;
  medium: number;
  hard: number;
  deadly: number;
}

/** The thresholds of a party, from the levels of its members. */
export function thresholds(levels: readonly number[]): Thresholds {
  const total = { easy: 0, medium: 0, hard: 0, deadly: 0 };
  for (const level of levels) {
    const [easy, medium, hard, deadly] = BY_LEVEL[Math.min(Math.max(level, 1), BY_LEVEL.length) - 1] as (typeof BY_LEVEL)[number];
    total.easy += easy;
    total.medium += medium;
    total.hard += hard;
    total.deadly += deadly;
  }
  return total;
}

/** For so many monsters against so many characters: fewer than 3 take the next step up, 6 or more the next down. */
export function multiplier(monsters: number, party: number): number {
  const usual = monsters >= 15 ? 6 : monsters >= 11 ? 5 : monsters >= 7 ? 4 : monsters >= 3 ? 3 : monsters === 2 ? 2 : 1;
  return STEPS[usual + (party < 3 ? 1 : party >= 6 ? -1 : 0)] as number;
}

/** How far above the deadly total a planned encounter may go. */
export const MOST_OVER_DEADLY = 1.25;

export type Rating = 'trivial' | 'easy' | 'medium' | 'hard' | 'deadly';

/** Rates monsters, each worth `xp`, against a party. `tooHard` is further above deadly than a plan may go. */
export function rate(monsters: readonly { xp: number; count: number }[], levels: readonly number[]) {
  const count = monsters.reduce((sum, each) => sum + each.count, 0);
  const xp = monsters.reduce((sum, each) => sum + each.xp * each.count, 0);
  const adjustedXp = xp * multiplier(count, levels.length);
  const party = thresholds(levels);
  const rating: Rating = adjustedXp >= party.deadly ? 'deadly' : adjustedXp >= party.hard ? 'hard' : adjustedXp >= party.medium ? 'medium' : adjustedXp >= party.easy ? 'easy' : 'trivial';
  return { xp, adjustedXp, rating, tooHard: adjustedXp > party.deadly * MOST_OVER_DEADLY };
}
