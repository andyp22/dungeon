import type { RollData } from '@dungeon/shared';

/** A roll of Foundry as the protocol has it. */
export const rollData = ({ formula, total, dice, options }: FoundryRoll): RollData => ({
  formula,
  total,
  dice: dice.map(({ faces, results }) => ({
    faces,
    results: results.map(({ result, active, count }) => ({ result, active: active ?? true, ...(count !== undefined && { count }) })),
  })),
  ...(typeof options?.type === 'string' && { type: options.type }),
});

/** Evaluates a roll that nobody sees. */
export const rollUnseen = async (roll: FoundryRoll) => rollData(await roll.evaluate({ allowInteractive: false }));
