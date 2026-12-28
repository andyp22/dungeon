import { type CommandArgs, type RollData, type RollResultEvent, type RollSpec, diceTerms } from '@dungeon/shared';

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
