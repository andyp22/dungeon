import { type CommandArgs, type PlayerAction, type RollData, type RollLacks, type RollResultEvent, type RollSpec, diceTerms } from '@dungeon/shared';

/** What a player was asked to roll. The difficulty is no part of it. */
export type AskedRoll = Pick<CommandArgs<'post_roll_request'>, 'roll' | 'advantage' | 'bonus'>;

const ABILITY_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const SKILL_NAMES = {
  acr: 'Acrobatics', ani: 'Animal Handling', arc: 'Arcana', ath: 'Athletics', dec: 'Deception', his: 'History', ins: 'Insight',
  inv: 'Investigation', itm: 'Intimidation', med: 'Medicine', nat: 'Nature', per: 'Persuasion', prc: 'Perception', prf: 'Performance',
  rel: 'Religion', slt: 'Sleight of Hand', ste: 'Stealth', sur: 'Survival',
};

export function describeRoll(roll: RollSpec): string {
  switch (roll.kind) {
    case 'check':
      return `${ABILITY_NAMES[roll.ability]} check`;
    case 'save':
      return `${ABILITY_NAMES[roll.ability]} saving throw`;
    case 'skill':
      return `${SKILL_NAMES[roll.skill]}${roll.ability ? ` (${ABILITY_NAMES[roll.ability]})` : ''} check`;
    case 'tool':
      return `${roll.tool} tool (${ABILITY_NAMES[roll.ability]}) check`;
    case 'death':
      return 'death saving throw';
    case 'dice':
      return roll.formula;
    case 'initiative':
      return 'initiative';
    case 'attack':
      return 'attack';
    case 'damage':
      return roll.critical ? 'critical damage' : 'damage';
  }
}

type Die = RollData['dice'][number];
const valueOf = ({ results }: Die) => results.reduce((sum, { result, active, count }) => sum + (active ? (count ?? result) : 0), 0);

/** Far above what a character sheet and spells add to a d20 at level 20. */
const MAX_MODIFIER = 50;

/** The total a formula gives with these dice, or null if it holds more than sums. */
function recount(formula: string, dice: Die[]): number | null {
  const pieces = formula.replace(/\[[^\]]*\]|\s/g, '').split(/([+-]+)/);
  if (pieces[0] === '') pieces.shift();
  else pieces.unshift('+');
  let total = 0;
  let next = 0;
  for (let i = 0; i < pieces.length; i += 2) {
    const sign = [...(pieces[i] ?? '')].filter((operator) => operator === '-').length % 2 ? -1 : 1;
    const term = pieces[i + 1] ?? '';
    if (/^\d+$/.test(term)) total += sign * Number(term);
    else if (/^\d*d\d+[a-z0-9=<>]*$/i.test(term)) {
      const die = dice[next++];
      if (!die) return null;
      total += sign * valueOf(die);
    } else return null;
  }
  return next === dice.length ? total : null;
}

/** Far above what one blow or spell does. */
const MAX_DAMAGE = 1_000;

const whyNotDamage = (rolls: RollData[]): string | null =>
  rolls.some(({ formula, dice, total }) => total > MAX_DAMAGE || ![null, total].includes(recount(formula, dice))) ? 'the damage does not add up' : null;

/** Whether a d20 roll is one that `dnd5e` can have made: advantage, rerolls and minimums come from the sheet too. */
function whyNotD20({ formula, total, dice }: RollData, bonus: string | undefined): string | null {
  const [d20, ...others] = dice;
  if (d20?.faces !== 20 || d20.results.filter(({ active }) => active).length !== 1) return 'it is not one d20';
  const counted = recount(formula, dice);
  if (counted !== null && counted !== total) return 'the total is not the sum of the dice';
  if (Math.abs(total - valueOf(d20)) > MAX_MODIFIER) return 'the modifier is too large';
  for (const term of diceTerms(bonus ?? '0') ?? []) {
    if ('faces' in term && !others.some(({ faces, results }) => faces === term.faces && results.length === term.count)) return 'the bonus dice are missing';
  }
  return null;
}

/** Whether a die term kept what its formula says: the highest or lowest few. */
function keepsRight({ results }: Die, count: number, keep: string | undefined): boolean {
  if (results.length !== count) return false;
  const active = results.filter(({ active: kept }) => kept).map(({ result }) => result);
  if (!keep) return active.length === count;
  const n = Number(keep.slice(2) || 1);
  const highest = keep.startsWith('kh') || keep.startsWith('dl');
  const kept = Math.max(0, Math.min(count, keep.startsWith('k') ? n : count - n));
  const sorted = results.map(({ result }) => result).sort((a, b) => (highest ? b - a : a - b)).slice(0, kept);
  return active.sort((a, b) => (highest ? b - a : a - b)).join() === sorted.join();
}

function whyNotDice({ total, dice }: RollData, terms: NonNullable<ReturnType<typeof diceTerms>>): string | null {
  let expected = 0;
  let next = 0;
  for (const term of terms) {
    if (!('faces' in term)) {
      expected += term.sign * term.value;
      continue;
    }
    const die = dice[next++];
    if (die?.faces !== term.faces || !keepsRight(die, term.count, term.keep)) return 'they are not the dice asked for';
    expected += term.sign * valueOf(die);
  }
  if (next !== dice.length) return 'they are not the dice asked for';
  return expected === total ? null : 'the total is not the sum of the dice';
}

/** The kinds of roll that `dnd5e` 5.2.5 names in its chat messages. */
const D20_ROLLS = new Set(['attack', 'ability', 'save', 'skill', 'tool', 'death']);
const OTHER_ROLLS = new Set(['damage', 'healing', 'generic', 'hitDie', 'hitPoints']);

/** Why the numbers of a roll that a player made on their own could not be honest, or null. */
export function whyDoubt(kind: string, rolls: RollData[]): string | null {
  if (D20_ROLLS.has(kind)) return rolls.map((roll) => whyNotD20(roll, undefined)).find((why) => why !== null) ?? null;
  // The player's client writes the kind, so one that is misspelt is no mistake of dnd5e.
  return OTHER_ROLLS.has(kind) ? whyNotDamage(rolls) : 'dnd5e makes no such roll';
}

/**
 * Why a roll does not answer a request, or null if it does. The player's client writes the roll, so
 * it can be made up: this makes sure of who and what, and that the numbers could be honest. The
 * reason is safe to log.
 */
export function whyNotAnswer(
  { actorId, asked, request }: { actorId: string; asked: string[]; request: AskedRoll },
  { author, actor, rolls }: Pick<RollResultEvent, 'author' | 'actor' | 'rolls'>,
): string | null {
  if (!asked.includes(author.userId)) return 'its author was not asked';
  if (actor.id !== actorId) return 'it is for another character';
  if (!actor.ownedByAuthor) return 'its author does not own the character';
  if (request.roll.kind === 'damage') return whyNotDamage(rolls);
  const [roll, ...more] = rolls;
  if (!roll || more.length) return 'it is not one roll';
  // Some tables give everyone a fixed initiative.
  if (request.roll.kind === 'initiative' && !roll.dice.length) return Math.abs(roll.total) > MAX_MODIFIER ? 'the number is too large' : null;
  if (request.roll.kind !== 'dice') return whyNotD20(roll, request.bonus);
  return whyNotDice(roll, [...(diceTerms(request.roll.formula) ?? []), ...(diceTerms(request.bonus ?? '') ?? [])]);
}

export type SheetRoll = Extract<PlayerAction, { kind: 'roll' }>;
/** `other` is a roll that has nothing to do with the card. `why` is safe to log, and `because` is what the player can put right. */
export type Verdict = { verdict: 'accepted' } | { verdict: 'other' } | { verdict: 'refused'; why: string; because?: RollLacks };

/** Whether the sheet was asked for the same thing as the card asks for. Initiative and plain dice are rolled with the card alone. */
function isSameRoll(asked: RollSpec, { roll, sheet = {} }: SheetRoll): boolean {
  switch (asked.kind) {
    case 'check':
      return roll === 'ability' && sheet.ability === asked.ability;
    case 'save':
      return roll === 'save' && sheet.ability === asked.ability;
    case 'skill':
      return roll === 'skill' && sheet.skill === asked.skill;
    case 'tool':
      return roll === 'tool' && sheet.tool === asked.tool;
    case 'death':
      return roll === 'death';
    case 'attack':
    case 'damage':
      return roll === asked.kind && sheet.itemId === asked.item && sheet.activityId === asked.activity;
    case 'initiative':
    case 'dice':
      return false;
  }
}

/** Of a d20 roll with several d20, which one counts: `2d20kh`, or `2d20r1=1kl` with a reroll. */
const keptOf = ({ formula, dice }: RollData) => ((dice[0]?.results.length ?? 0) > 1 ? /^\d+d20[^\s+-]*k([hl])/.exec(formula)?.[1] : undefined);

/**
 * What the card asks for and the roll cannot be seen to have. Advantage or a bonus that the card does
 * not ask for counts, whether the sheet gave it or the player chose it: the roll does not say which.
 */
function lacksOf({ roll: asked, advantage, bonus }: AskedRoll, { rolls, sheet = {} }: SheetRoll): RollLacks | null {
  const [roll] = rolls;
  if (advantage !== 'normal' && (!roll || keptOf(roll) !== (advantage === 'advantage' ? 'h' : 'l'))) return advantage;
  // A fixed number looks like any other of the sheet.
  if (bonus && (!roll || (diceTerms(bonus) ?? []).some((term) => !('faces' in term)) || whyNotD20(roll, bonus) !== null)) return 'bonus';
  if ((asked.kind === 'skill' || asked.kind === 'tool') && asked.ability && asked.ability !== sheet.ability) return 'ability';
  if (asked.kind === 'damage') {
    if (asked.critical !== sheet.critical) return asked.critical ? 'critical' : 'not-critical';
    // The message of the damage does not tell the slot.
    if (asked.scaling) return 'slot';
    // Nor how the attack was made. It counts if neither its attack nor its dice say otherwise.
    const both = asked.mode === 'twoHanded';
    if (asked.mode && ((sheet.mode ?? asked.mode) !== asked.mode || (sheet.twoHanded ?? both) !== both)) return 'mode';
  }
  if (asked.kind === 'attack' && asked.mode && asked.mode !== sheet.mode) return 'mode';
  return null;
}

/** Whether a roll that a player made on the sheet answers a card, checked as one that was made with the card. */
export function judgeSheetRoll(open: { actorId: string; asked: string[]; request: AskedRoll }, by: Pick<RollResultEvent, 'author' | 'actor'>, action: SheetRoll): Verdict {
  const { roll: asked } = open.request;
  // Its attack did not count, or has yet to be made with the card.
  if (asked.kind === 'attack' && isSameRoll({ ...asked, kind: 'damage', critical: false }, action)) return { verdict: 'refused', why: 'the attack it follows is not settled' };
  if (!isSameRoll(asked, action)) return { verdict: 'other' };
  const { advantage } = open.request;
  const why = whyNotAnswer({ ...open, request: { roll: asked, advantage } }, { ...by, rolls: action.rolls });
  if (why !== null) return { verdict: 'refused', why };
  const because = lacksOf(open.request, action);
  return because ? { verdict: 'refused', why: `the card asks for something else (${because})`, because } : { verdict: 'accepted' };
}

/** Why a roll on the sheet did not count, for the DM. */
export const NOT_COUNTED: Record<RollLacks, string> = {
  advantage: 'it was made without advantage',
  disadvantage: 'it was made without disadvantage',
  bonus: 'the bonus could not be found in it',
  critical: 'it was not rolled as critical damage',
  'not-critical': 'it was rolled as critical damage',
  ability: 'it used another ability',
  mode: 'the weapon was used in another way',
  slot: 'it could not be seen to count the higher spell slot',
};
