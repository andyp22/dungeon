import { z } from 'zod';

/** The ids `dnd5e` 5.2.5 uses (`CONFIG.DND5E`), without its 2024 and optional rules. */
export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export const SKILLS = [
  'acr', 'ani', 'arc', 'ath', 'dec', 'his', 'ins', 'inv', 'itm', 'med', 'nat', 'per', 'prc', 'prf', 'rel', 'slt', 'ste', 'sur',
] as const;
export const DAMAGE_TYPES = [
  'acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder',
] as const;
/** Exhaustion has levels and is set apart. */
export const CONDITIONS = [
  'blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated', 'invisible', 'paralyzed', 'petrified',
  'poisoned', 'prone', 'restrained', 'stunned', 'unconscious',
] as const;
/** What the DM may set besides: a dead monster, and whether a spell is still held. */
export const STATUSES = ['dead', 'concentrating'] as const;
export const COINS = ['pp', 'gp', 'ep', 'sp', 'cp'] as const;

export const abilitySchema = z.enum(ABILITIES);
export const skillSchema = z.enum(SKILLS);
export const damageTypeSchema = z.enum(DAMAGE_TYPES);
export const conditionSchema = z.enum([...CONDITIONS, ...STATUSES]);

const amount = z.int().min(0).max(1_000_000);
export const coinsSchema = z.strictObject({
  pp: amount.optional(), gp: amount.optional(), ep: amount.optional(), sp: amount.optional(), cp: amount.optional(),
});
