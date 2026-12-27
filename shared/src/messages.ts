import { z } from 'zod';
import { foundryIdSchema, requestIdSchema } from './ids';
import { describeIssues } from './issues';
import { LIMITS } from './limits';

/** Raise this when a change to these messages or to a command would break the other side. */
export const PROTOCOL_VERSION = 4;

/** The WebSocket close code when a newer DM client takes over. The older one must not come back. */
export const CLOSE_REPLACED = 4001;

// Any version is accepted here, so that a mismatch can be reported instead of looking like garbage.
const protocol = z.int().positive();

const version = z.string().max(LIMITS.version);

/** Pairs a ping with its pong. */
const seq = z.int().nonnegative();

// --- Module to service ---------------------------------------------------------------------------

/** The first message on a connection. Nothing else is accepted until the service has checked it. */
const helloSchema = z.strictObject({
  type: z.literal('hello'),
  protocol,
  token: z.string().min(1).max(LIMITS.token),
  /** Data is kept per world and user. */
  worldId: z.string().min(1).max(LIMITS.name),
  userId: foundryIdSchema,
  versions: z.strictObject({ foundry: version, system: version, module: version }),
});

/**
 * The answer to a ping. The bridge can be alive while Foundry's own connection is down, so the
 * module reports that too.
 */
const pongSchema = z.strictObject({ type: z.literal('pong'), seq, foundryConnected: z.boolean() });

const commandResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    type: z.literal('command-result'),
    id: requestIdSchema,
    ok: z.literal(true),
    /** Checked against the command by `parseCommandData`. */
    data: z.unknown(),
  }),
  z.strictObject({
    type: z.literal('command-result'),
    id: requestIdSchema,
    ok: z.literal(false),
    error: z.strictObject({
      /**
       * `unavailable`: nothing was changed, and the same command can work later. `rejected`: nothing
       * was changed, and it makes no sense as it is. `failed`: it broke while running and may be
       * partly applied.
       */
      code: z.enum(['unavailable', 'rejected', 'failed']),
      message: z.string().max(LIMITS.error),
    }),
  }),
]);

/**
 * Who a chat message says wrote it. Foundry (13.351, `BaseChatMessage`) refuses a player's message
 * in another user's name, so no player can pose as someone else. A GM or assistant GM can post in
 * any user's name, so the name of a player does not prove that the player wrote it. Everything else
 * in a player's message is the player's claim.
 */
const authorSchema = z.strictObject({ userId: foundryIdSchema, name: z.string().max(LIMITS.name), isGm: z.boolean() });

/** An actor a message claims. The DM's client looks the ownership up itself; it is not from the message. */
const claimedActorSchema = z.strictObject({ id: foundryIdSchema, ownedByAuthor: z.boolean() });

/**
 * Something a person typed. Dice rolls and the cards Foundry and dnd5e make are not sent.
 *
 * Sent again on every connection until the service answers `chat-received`, so the service may get
 * one twice. `messageId` is Foundry's id for the chat message, so a repeat can be recognised.
 */
const chatSchema = z.strictObject({
  type: z.literal('chat'),
  messageId: foundryIdSchema,
  author: authorSchema,
  speaker: z.strictObject({ alias: z.string().max(LIMITS.name), actor: claimedActorSchema.nullable() }),
  /** HTML as the player's client wrote it. Untrusted. */
  content: z.string().max(LIMITS.content),
  /** User ids. Empty for a public message. */
  whisperTo: z.array(foundryIdSchema).max(LIMITS.whisperTo),
});

/**
 * One term's dice, as Foundry 13.351 keeps them (`client/dice/terms`). `result` is the face that
 * came up. `count` is there if a modifier gave the die another value, and is what the total uses:
 * 1d20min10 that rolls 3 has result 3 and count 10. `active` is false for a dropped or rerolled die.
 */
const dieSchema = z
  .strictObject({
    faces: z.int().positive(),
    results: z
      .array(z.strictObject({ result: z.int().positive(), active: z.boolean(), count: z.int().optional() }))
      .min(1)
      .max(LIMITS.results),
  })
  .refine(
    ({ faces, results }) => results.every(({ result, count = 0 }) => result <= faces && Math.abs(count) <= faces),
    'has a result its faces cannot give',
  );

/** Whether a formula rolls dice: 2d6, d20, (1 + 1)d6, 2d(4). Text in brackets is a label. */
const rollsDice = (formula: string) => /(?<![a-z])d[\d(]/i.test(formula.replace(/\[[^\]]*\]/g, ''));

/** An evaluated roll. Flat amounts have no dice: a 2014 unarmed strike does 1 + Strength. */
export const rollSchema = z
  .strictObject({ formula: z.string().max(LIMITS.formula), total: z.number(), dice: z.array(dieSchema).max(LIMITS.dice) })
  .refine(({ formula, dice }) => dice.length > 0 || !rollsDice(formula), 'has a total but not the dice in its formula');

/**
 * The answer to a roll request. The player's client writes it, so it can be forged. Accept it only
 * if the request is open and was put to this author and actor, the author owns the actor, and the
 * rolls fit the request; and accept each request once. It is sent again until `chat-received`. A plausible forgery passes the checks here:
 * they only refuse what no honest roll can be.
 */
const rollResultSchema = z.strictObject({
  type: z.literal('roll-result'),
  messageId: foundryIdSchema,
  requestId: requestIdSchema,
  author: authorSchema,
  actor: claimedActorSchema,
  rolls: z.array(rollSchema).min(1).max(LIMITS.rolls),
});

const moduleMessageSchema = z.discriminatedUnion('type', [
  helloSchema,
  pongSchema,
  commandResultSchema,
  chatSchema,
  rollResultSchema,
]);

// --- Service to module ---------------------------------------------------------------------------

const welcomeSchema = z.strictObject({ type: z.literal('welcome'), protocol });

/** Sent before the service closes the connection. Trying again will not help. */
const refusedSchema = z.strictObject({
  type: z.literal('refused'),
  protocol,
  reason: z.enum(['bad-token', 'protocol-mismatch']),
});

/** An ordinary message because a browser cannot see WebSocket ping frames. */
const pingSchema = z.strictObject({ type: z.literal('ping'), seq });

/** The service has taken charge of a `chat` or `roll-result` event. The module will not send it again. */
const chatReceivedSchema = z.strictObject({ type: z.literal('chat-received'), messageId: foundryIdSchema });

/**
 * `id` makes a retry safe: the module records the ids it has applied and answers a repeat with the
 * stored result. Name and arguments are checked by `parseCommand`, which can answer a bad command.
 */
const commandSchema = z.strictObject({
  type: z.literal('command'),
  id: requestIdSchema,
  name: z.string().max(LIMITS.name),
  args: z.unknown(),
});

const serviceMessageSchema = z.discriminatedUnion('type', [
  welcomeSchema,
  refusedSchema,
  pingSchema,
  chatReceivedSchema,
  commandSchema,
]);

// -------------------------------------------------------------------------------------------------

export type ModuleMessage = z.infer<typeof moduleMessageSchema>;
export type ServiceMessage = z.infer<typeof serviceMessageSchema>;
export type CommandEnvelope = z.infer<typeof commandSchema>;
export type CommandResult = z.infer<typeof commandResultSchema>;
export type ChatEvent = z.infer<typeof chatSchema>;
export type RollResultEvent = z.infer<typeof rollResultSchema>;
export type RollData = z.infer<typeof rollSchema>;

export type Parsed<Message> = { ok: true; message: Message } | { ok: false; error: string };

function parse<Message>(schema: z.ZodType<Message>, raw: string): Parsed<Message> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    // The parser's own message quotes the input.
    return { ok: false, error: 'not valid JSON' };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, message: parsed.data } : { ok: false, error: describeIssues(parsed.error) };
}

/** Reads what the module sent. The error is safe to log. */
export const parseModuleMessage = (raw: string): Parsed<ModuleMessage> => parse(moduleMessageSchema, raw);

/** Reads what the service sent. The error is safe to log. */
export const parseServiceMessage = (raw: string): Parsed<ServiceMessage> => parse(serviceMessageSchema, raw);
