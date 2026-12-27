import { clip } from '@dungeon/shared';
import type { GameStore, Summary, Turn } from '../db/store';
import { SUMMARY_PROMPT, buildRetelling, playerStory } from './prompt';

export interface MemoryLimits {
  /** Sum up once more turns than this, or more text than this, are told in full. */
  turns: number;
  characters: number;
  /** What then goes on being told in full. */
  keepTurns: number;
  keepCharacters: number;
}
export const MEMORY: MemoryLimits = { turns: 40, characters: 60_000, keepTurns: 20, keepCharacters: 30_000 };

/** The most turns and text to sum up at once. What is left comes next time. */
const BATCH = { turns: 200, characters: 120_000 };
const MAX_SUMMARY = 10_000;

const size = (turn: Turn) => playerStory([turn], turn.privateTo).join().length;

/** The turns to sum up now, oldest first. */
function due(turns: Turn[], limits: MemoryLimits): Turn[] {
  const sizes = turns.map(size);
  const sum = (from: number, to?: number) => sizes.slice(from, to).reduce((a, b) => a + b, 0);
  if (turns.length <= limits.turns && sum(0) <= limits.characters) return [];
  let end = Math.max(0, turns.length - limits.keepTurns);
  while (end < turns.length && sum(end) > limits.keepCharacters) end++;
  while (end > 1 && sum(0, end) > BATCH.characters) end--;
  return turns.slice(0, end);
}

/**
 * Puts the story of the older turns in place of them, once there are many. What everyone saw and
 * what each player saw in private are told apart, each from nothing but itself, so that no summary
 * holds a secret of another or of the DM.
 */
export async function sumUp({ store, retell, limits }: {
  store: GameStore;
  /** Has the model write a text. */
  retell: (request: { system: string; context: string }) => Promise<string>;
  limits: MemoryLimits;
}): Promise<void> {
  const old = due(await store.unsummarised(BATCH.turns), limits);
  const last = old.at(-1);
  if (!last) return;
  const before = await store.summaries();
  const texts: Summary[] = [];
  for (const audience of new Set([null, ...old.map(({ privateTo }) => privateTo)])) {
    const known = before.filter((summary) => summary.audience === audience);
    const seen = playerStory(old, audience);
    // Written even if everyone saw nothing: it says how far the story is told.
    const text = seen.length
      ? clip(await retell({ system: SUMMARY_PROMPT, context: buildRetelling(known, seen, Infinity) }), MAX_SUMMARY)
      : (known[0]?.text ?? '');
    const audienceName = old.find(({ privateTo }) => privateTo === audience)?.messages[0]?.authorName ?? null;
    texts.push({ audience, audienceName: audience === null ? null : audienceName, text });
  }
  await store.saveSummaries(last.seq, texts);
}
