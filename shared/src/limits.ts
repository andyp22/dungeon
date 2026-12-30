/**
 * The longest strings and lists a message may hold: far above honest use, so that a hostile client
 * cannot flood the service. Foundry sets no limit on most of these, so the module checks or
 * shortens what it sends.
 */
export const LIMITS = {
  token: 256,
  /** User, alias, world and command names. */
  name: 1_000,
  version: 64,
  error: 2_000,
  /** Chat is HTML, and dnd5e cards are long. */
  content: 100_000,
  whisperTo: 256,
  rolls: 100,
  formula: 2_000,
  /** Dice terms in one roll. */
  dice: 100,
  /** Foundry rolls at most 999 dice in a term; explosions and rerolls add more. */
  results: 2_000,
  /** Roll cards that one roll could answer. */
  cards: 20,
  /** The words on a roll card. */
  label: 300,
  /** Compendium entries in one answer. */
  hits: 25,
  /** The text of a compendium entry in one answer. */
  pageText: 8_000,
  sections: 100,
  /** Tokens and characters in one answer. */
  creatures: 100,
  fighters: 100,
  /** Doors in one answer. */
  doors: 500,
  /** Creatures one item is used on. */
  targets: 30,
  /** Corners of a move. */
  path: 40,
  /** Creatures put on the map at once. */
  spawn: 20,
} as const;

/** How long a player must have done nothing in Foundry before the DM reacts to what they did in a fight. */
export const QUIET_SECONDS = { min: 1, max: 300, default: 8 } as const;

/**
 * The largest WebSocket message to accept. The service must pass this to its WebSocket server,
 * because a hello is parsed before its token is checked. The longest chat fits. A list within the
 * limits above can still be too big, and a too big message closes the connection, so the module
 * measures a message before sending it: a player must not be able to cut the DM off with one.
 */
export const MAX_PAYLOAD_BYTES = 1024 * 1024;
