import { z } from 'zod';
import { foundryIdSchema, requestIdSchema } from './ids';
import { describeIssues } from './issues';

/** Raise this when a change to these messages or to a command would break the other side. */
export const PROTOCOL_VERSION = 1;

// Any version is accepted here, so that a mismatch can be reported instead of looking like garbage.
const protocol = z.int().positive();

/** Pairs a ping with its pong. */
const seq = z.int().nonnegative();

// --- Module to service ---------------------------------------------------------------------------

/** The first message on a connection. Nothing else is accepted until the service has checked it. */
const helloSchema = z.object({
  type: z.literal('hello'),
  protocol,
  token: z.string().min(1),
  /** Data is kept per world and user. */
  worldId: z.string().min(1),
  userId: foundryIdSchema,
  versions: z.object({ foundry: z.string(), system: z.string(), module: z.string() }),
});

/**
 * The answer to a ping. The bridge can be alive while Foundry's own connection is down, so the
 * module reports that too.
 */
const pongSchema = z.object({ type: z.literal('pong'), seq, foundryConnected: z.boolean() });

const commandResultSchema = z.discriminatedUnion('ok', [
  z.object({
    type: z.literal('command-result'),
    id: requestIdSchema,
    ok: z.literal(true),
    /** Checked against the command by `parseCommandData`. */
    data: z.unknown(),
  }),
  z.object({
    type: z.literal('command-result'),
    id: requestIdSchema,
    ok: z.literal(false),
    error: z.object({
      /** `rejected`: nothing was changed. `failed`: it broke while running and may be partly applied. */
      code: z.enum(['rejected', 'failed']),
      message: z.string(),
    }),
  }),
]);

/**
 * Who wrote a chat message. Foundry's server refuses a message in another user's name (13.351,
 * `BaseChatMessage`), so this can be trusted. Everything else in a player's message is the
 * player's claim.
 */
const authorSchema = z.object({ userId: foundryIdSchema, name: z.string(), isGm: z.boolean() });

/** An actor a message claims. The DM's client looks the ownership up itself; it is not from the message. */
const claimedActorSchema = z.object({ id: foundryIdSchema, ownedByAuthor: z.boolean() });

/** `messageId` is Foundry's id for the chat message, so an event that is sent again can be recognised. */
const chatSchema = z.object({
  type: z.literal('chat'),
  messageId: foundryIdSchema,
  author: authorSchema,
  speaker: z.object({ alias: z.string(), actor: claimedActorSchema.nullable() }),
  /** HTML as the player's client wrote it. Untrusted. */
  content: z.string(),
  /** User ids. Empty for a public message. */
  whisperTo: z.array(foundryIdSchema),
});

/**
 * The answer to a roll request. The player's client writes it, so it can be forged. Accept it only
 * if the request is open and was put to this author and actor, the author owns the actor, and the
 * rolls fit the request; and accept each request once.
 */
const rollResultSchema = z.object({
  type: z.literal('roll-result'),
  messageId: foundryIdSchema,
  requestId: requestIdSchema,
  author: authorSchema,
  actor: claimedActorSchema,
  rolls: z
    .array(
      z.object({
        formula: z.string(),
        total: z.number(),
        dice: z.array(
          z.object({
            faces: z.int().positive(),
            /** `active` is false for a dropped die, as with advantage. */
            results: z.array(z.object({ result: z.number(), active: z.boolean() })),
          }),
        ),
      }),
    )
    .min(1),
});

const moduleMessageSchema = z.discriminatedUnion('type', [
  helloSchema,
  pongSchema,
  commandResultSchema,
  chatSchema,
  rollResultSchema,
]);

// --- Service to module ---------------------------------------------------------------------------

const welcomeSchema = z.object({ type: z.literal('welcome'), protocol });

/** Sent before the service closes the connection. Trying again will not help. */
const refusedSchema = z.object({
  type: z.literal('refused'),
  protocol,
  reason: z.enum(['bad-token', 'protocol-mismatch']),
});

/** An ordinary message because a browser cannot see WebSocket ping frames. */
const pingSchema = z.object({ type: z.literal('ping'), seq });

/**
 * `id` makes a retry safe: the module records the ids it has applied and answers a repeat with the
 * stored result. Name and arguments are checked by `parseCommand`, which can answer a bad command.
 */
const commandSchema = z.object({
  type: z.literal('command'),
  id: requestIdSchema,
  name: z.string(),
  args: z.unknown(),
});

const serviceMessageSchema = z.discriminatedUnion('type', [welcomeSchema, refusedSchema, pingSchema, commandSchema]);

// -------------------------------------------------------------------------------------------------

export type ModuleMessage = z.infer<typeof moduleMessageSchema>;
export type ServiceMessage = z.infer<typeof serviceMessageSchema>;
export type CommandEnvelope = z.infer<typeof commandSchema>;
export type CommandResult = z.infer<typeof commandResultSchema>;
export type ChatEvent = z.infer<typeof chatSchema>;
export type RollResultEvent = z.infer<typeof rollResultSchema>;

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
