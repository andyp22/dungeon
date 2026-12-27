import { z } from 'zod';

export type DiceTerm =
  | { sign: 1 | -1; value: number }
  | { sign: 1 | -1; count: number; faces: number; keep?: string };

const MAX_TERMS = 20;
const MAX_DICE = 100;
const MAX_FACES = 1_000;
const TERM = /^(?:(\d{1,4})|(\d{0,3})d(\d{1,4})((?:kh|kl|dh|dl)\d{0,2})?)$/;

/**
 * The terms of a formula of dice and whole numbers, added and subtracted: 2d6+3, 2d20kh1-1. Null for
 * anything else. Foundry's own formulas can read an actor's data, call functions and nest, and this
 * text is the model's, so none of that is let through.
 */
export function diceTerms(formula: string): DiceTerm[] | null {
  if (formula.length > 200) return null;
  // The operators stay in the list, between the terms.
  const pieces = formula.trim().toLowerCase().split(/\s*([+-])\s*/);
  if (pieces[0] === '') pieces.shift();
  else pieces.unshift('+');
  if (pieces.length < 2 || pieces.length > MAX_TERMS * 2) return null;

  const terms: DiceTerm[] = [];
  let dice = 0;
  for (let i = 0; i < pieces.length; i += 2) {
    const sign = pieces[i] === '-' ? -1 : 1;
    const match = TERM.exec(pieces[i + 1] ?? '');
    if (!match) return null;
    const [, value, count, faces, keep] = match;
    if (value !== undefined) {
      terms.push({ sign, value: Number(value) });
      continue;
    }
    const die = { sign, count: Number(count || 1), faces: Number(faces) } as const;
    dice += die.count;
    if (!die.count || !die.faces || die.faces > MAX_FACES || dice > MAX_DICE) return null;
    terms.push({ ...die, ...(keep && { keep }) });
  }
  return terms;
}

export const diceFormulaSchema = z
  .string()
  .refine((formula) => diceTerms(formula) !== null, 'must be dice and whole numbers only, such as 2d6+3 or 2d20kh1-1');
