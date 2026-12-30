import { z } from 'zod';

const answer = z.string().trim().min(1).max(1_000);

/** What the players and the DM agreed on in session zero. Not a secret from them. */
export const agreementSchema = z
  .strictObject({
    setting: answer.describe('Setting and tone'),
    play: answer.describe('What kind of play they enjoy: fighting, talking, exploring, puzzles'),
    leaveOut: answer.describe('What to leave out of the game, or "nothing"'),
    length: answer.describe('How long the campaign should be'),
    character: answer.describe('Their character, as made in Foundry'),
    companions: answer.describe('Whether they want companions, and what kind'),
    wishes: answer.optional().describe('Anything else they asked for'),
    adventure: z.string().min(1).max(200).optional().describe('Only if they chose an installed adventure: its entry id, as search_compendium gave it'),
    book: z.string().trim().min(1).max(200).optional().describe('Only if they chose an adventure imported from a book: its name, as listed'),
  })
  .refine(({ adventure, book }) => adventure === undefined || book === undefined, 'give adventure or book, not both');

export type Agreement = z.infer<typeof agreementSchema>;
