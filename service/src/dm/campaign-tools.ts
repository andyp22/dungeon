import { z } from 'zod';
import { nameKey } from './plan';
import { Refused, type ToolDefinition, recall, save } from './tool';

const name = z.string().trim().min(1).max(200);

export const ENDED_ALREADY = 'That chapter has ended already, and nothing was changed.';

/** The tools that a DM has only once its campaign is planned. */
export const PLAN_PLAY_TOOLS: readonly ToolDefinition[] = [
  recall({
    name: 'read_encounter',
    description:
      'Reads one planned encounter of the chapter now: its monsters with their compendium entries and numbers, the ground, what they want, when they give up, what a map for it shows and, as mapId, the map of the library that was chosen for it, if one was. It is secret. Read it when the encounter is near, and bring the monsters in only when the players meet them.',
    schema: z.strictObject({ name: name.describe('The name of the encounter, as the plan gives it') }),
    run: async (records, { name: wanted }) => {
      const plan = await records.plan();
      const now = plan?.chapters.find(({ ending }) => ending === null)?.number;
      const here = plan?.encounters.filter(({ chapter }) => chapter === now) ?? [];
      const found = here.find((encounter) => nameKey(encounter.name) === nameKey(wanted));
      if (!found) throw new Refused(`This chapter has no encounter of that name. It has: ${here.map((encounter) => encounter.name).join(', ') || 'none'}`);
      const { ground, want, giveUp, map, mapId, rating, monsters } = found;
      // One that cannot be shown, as when its file is gone, is not offered.
      const usable = mapId != null && (await records.maps.has(mapId)) && !(await records.maps.about(mapId)).lookOnly;
      return { name: found.name, monsters: monsters.map(({ entry, name: what, count, cr }) => ({ entry, name: what, count, cr })), ground, want, giveUp, map, ...(usable && { mapId }), rating };
    },
  }),
  save({
    name: 'find_clue',
    description: 'Marks a clue of the plan as found, so that you and later planning know what the party has learned. Call it when their characters have found it, by whatever way.',
    schema: z.strictObject({ name: name.describe('The name of the clue, as the plan gives it') }),
    run: async ({ findClue }, { name: clue }) => {
      const marked = await findClue(clue);
      return marked.found ? 'marked as found' : `There is no clue of that name, and nothing was marked. There are: ${marked.clues.join(', ') || 'none'}`;
    },
  }),
  save({
    name: 'complete_chapter',
    description:
      'Ends the chapter now, when the party has taken a way onward or the chapter can go no further. The next one is then planned from what happened, which takes a few minutes. It cannot be undone, so do not call it early.',
    schema: z.strictObject({
      chapter: z.int().min(1).max(20).describe('The number of the chapter that ends, as the plan gives it'),
      happened: z.string().trim().min(1).max(2_000).describe('What the party did in it, how it ended and where they stand now. The next chapter is planned from this; players never see it'),
    }),
    run: async ({ completeChapter }, { chapter, happened }) => {
      const end = await completeChapter(chapter, happened);
      switch (end.outcome) {
        case 'next':
          return 'The chapter has ended. The next one is planned right after your reply, which takes a few minutes, and the players are told that by themselves. Close your reply where this chapter ends: do not begin the next one and do not speak of planning.';
        case 'over':
          return 'That was the last chapter, and the campaign is over. Tell its end in your reply, by how it went: whether the goal was won or lost.';
        case 'already':
          return ENDED_ALREADY;
        case 'refused':
          throw new Refused(`Not ended: ${end.why}.`);
      }
    },
  }),
];
