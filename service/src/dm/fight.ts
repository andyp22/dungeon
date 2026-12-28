import type { Fight, Fighter } from '@dungeon/shared';

/** Whose turn it is, or null while it is nobody's. */
export const current = (fight: Fight): Fighter | null => fight.order.find(({ combatant }) => combatant === fight.turn) ?? null;

/** One turn of one fighter. Null outside a fight. */
export const fightKey = (fight: Fight | null): string | null => (fight?.turn ? `${fight.id}:${fight.round}:${fight.turn}` : null);

/** The round that such a turn is in. */
export const roundOf = (key: string): string => key.split(':').slice(0, 2).join(':');

/** The round before that one. */
export const roundBefore = (key: string): string => {
  const [id, round] = key.split(':');
  return `${id}:${Number(round) - 1}`;
};

/** Whether a player decides what this one does now. For one who can do nothing, the DM goes on. */
export const waitsForPlayer = (fighter: Fighter): boolean => fighter.kind === 'player' && fighter.canAct;
