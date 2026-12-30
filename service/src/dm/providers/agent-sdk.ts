import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { type Options, type Query, type SDKMessage, type SDKUserMessage, createSdkMcpServer, query as sdkQuery, tool } from '@anthropic-ai/claude-agent-sdk';
import { clip } from '@dungeon/shared';
import { untilAborted } from '../../abort';
import { type DmProvider, type DmRequest, PLANNING, PLAY, type TokenCounts, contentOf } from './types';

/** The SDK's `query`, checked against 0.3.358. */
export type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options: Options }) => AsyncIterable<SDKMessage> & Partial<Pick<Query, 'interrupt'>>;

const SERVER = 'game';
const PREFIX = `mcp__${SERVER}__`;
/** A tool may wait for a player. Given here, as the SDK's own limit can be lowered from outside. */
const TOOL_TIMEOUT_MS = 24 * 60 * 60_000;
/** For a run that ends at a call: how long the program may be silent, or take to stop, before the run ends all the same. */
const PATIENCE_MS = 10_000;
/**
 * How long the cache lasts. Set, not left to the SDK: the API refuses a mark that lasts longer than
 * one before it, so the SDK's marks and the one on the context must agree. An hour costs more to
 * write, and is for what a later turn reads.
 */
const cacheTtl = ({ once }: DmRequest) => (once ? '5m' : '1h');

/**
 * Never passed on: what would send the run somewhere other than the user's sign-in, such as an API
 * key, another address or a cloud provider, and the service's own secrets.
 */
const WITHHELD = /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_SKIP_|AWS_BEARER_TOKEN_BEDROCK$|CLAUDECODE$|(TEST_)?DATABASE_URL$|BRIDGE_|FOUNDRY_|FORCE_PROMPT_CACHING_5M$)/i;

/** The whole environment of the SDK's process: what is given replaces its own. */
const sdkEnvironment = (env: Record<string, string | undefined>, ttl: '5m' | '1h') => ({
  ...Object.fromEntries(Object.entries(env).filter(([name]) => !WITHHELD.test(name))),
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_PROMPT_CACHE_TTL: ttl,
  ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  // Tool search would hide the game tools until the model went looking for them.
  ENABLE_TOOL_SEARCH: 'false',
  // A slow call would be answered with "still running" and its result come too late.
  CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0',
  // Leaves out the note on the computer and the directory. Not documented, so neutralRoot stands behind it.
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1',
});

/** Where to work, as the model may be told: not under the user's name, and in nobody's git repository. */
export const neutralRoot = (platform: string, env: Record<string, string | undefined>) =>
  platform === 'win32' ? (env.ProgramData ?? 'C:\\ProgramData') : '/tmp';

/** The id that the model's response gives a call. Claude Code 0.3.358 tells it with the call. */
function callIdOf(extra: unknown): string | undefined {
  const id = (extra as { _meta?: Record<string, unknown> } | undefined)?._meta?.['claudecode/toolUseId'];
  return typeof id === 'string' ? id : undefined;
}

/** `accepted` is told of a call that ends the run. */
const gameServer = ({ tools, callTool, once }: DmRequest, accepted: (id: string | undefined) => void) =>
  createSdkMcpServer({
    name: SERVER,
    alwaysLoad: true,
    timeout: TOOL_TIMEOUT_MS,
    tools: tools.map(({ name, description, schema }) =>
      tool(name, description, schema.shape, async (input, extra) => {
        const { content, isError } = await callTool(name, input);
        if (once && !isError) {
          accepted(callIdOf(extra));
          // Never answered, not even when the run has ended: with an answer the program would ask the model again.
          return new Promise<never>(() => {});
        }
        return { content: [{ type: 'text' as const, text: content }], isError };
      }),
    ),
  });

/** A string cannot hold a picture or say where the cache is to be marked: that takes a message of several blocks. */
function promptOf(request: DmRequest): Parameters<QueryFn>[0]['prompt'] {
  const content = contentOf(request, cacheTtl(request));
  if (typeof content === 'string') return content;
  return Readable.from([{ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null } satisfies SDKUserMessage]);
}

function checkTools(tools: string[], needed: boolean) {
  const others = tools.filter((name) => !needed || !name.startsWith(PREFIX));
  if (others.length) throw new Error(`The SDK offered tools that are not the game's: ${others.join(', ')}`);
  if (needed && !tools.length) throw new Error('The SDK did not offer the game tools');
}

type StreamEvent = Extract<SDKMessage, { type: 'stream_event' }>['event'];

/**
 * The tokens the stream has shown, one count per response. The SDK totals a run only in its result,
 * so this is what is known of a run cut off before that. It is a lower bound: a response still
 * being written has shown its input but not all its output.
 */
function tally() {
  const responses: TokenCounts[] = [];
  /** The calls of the response that is being written, and those of the responses that have ended. */
  let calls: string[] = [];
  const ended = new Set<string>();
  return {
    /** Whether the response that made this call has ended, and so shown all that it used. */
    hasEnded: (call: string) => ended.has(call),
    see(event: StreamEvent) {
      const current = responses.at(-1);
      if (event.type === 'message_start') {
        const { model, usage } = event.message;
        calls = [];
        responses.push({
          model,
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
        });
      } else if (event.type === 'message_delta' && current) {
        current.outputTokens = event.usage.output_tokens;
      } else if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') calls.push(event.content_block.id);
      // One that broke off may stop without having said what it used.
      if (event.type === 'message_delta' || event.type === 'message_stop') for (const call of calls) ended.add(call);
    },
    byModel(): TokenCounts[] {
      const totals = new Map<string, TokenCounts>();
      for (const response of responses) {
        const total = totals.get(response.model);
        if (!total) {
          totals.set(response.model, { ...response });
          continue;
        }
        total.inputTokens += response.inputTokens;
        total.outputTokens += response.outputTokens;
        total.cacheReadTokens += response.cacheReadTokens;
        total.cacheWriteTokens += response.cacheWriteTokens;
      }
      return [...totals.values()];
    },
  };
}

/** Waits until the work is done or has failed, but no longer than this. */
async function within(ms: number, work: Promise<unknown> | undefined) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  await Promise.race([work?.catch(() => {}), late]);
  clearTimeout(timer);
}

/**
 * The end of a run that is over once a call was accepted: when the response that made the call has
 * ended too, so that its tokens are known. The call may be run before that or after it, and may
 * overtake messages that were sent earlier. If the end is not seen, as when the response broke off,
 * it is when nothing has come for `patienceMs`.
 */
function createEnding(hasEnded: (call: string) => boolean, patienceMs: number) {
  let accepted: { id: string | undefined } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let end = () => {};
  const over = new Promise<'over'>((resolve) => {
    end = () => resolve('over');
  });
  /** To be called after each message as well. */
  const look = () => {
    clearTimeout(timer);
    if (!accepted || stopped) return;
    if (accepted.id !== undefined && hasEnded(accepted.id)) end();
    else timer = setTimeout(end, patienceMs);
  };
  return {
    over,
    look,
    accept: (id: string | undefined) => {
      accepted ??= { id };
      look();
    },
    isAccepted: () => accepted !== undefined,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/**
 * The reply, from the messages that are complete. The stream will not do: when a response breaks off,
 * the SDK asks again by itself, and the stream shows both or only the broken one. What was said
 * before the last tool call, or beside it, is left out: it is no part of the reply, and may tell a
 * secret.
 */
function createReply() {
  let parts: { uuid: string; text: string }[] = [];
  /** The response that made the last tool call. It comes in several messages. */
  let calling: string | undefined;
  const drop = (uuids: readonly string[] = []) => {
    parts = parts.filter(({ uuid }) => !uuids.includes(uuid));
  };
  return {
    drop,
    see({ uuid, message, error, aborted, supersedes }: Extract<SDKMessage, { type: 'assistant' }>) {
      drop(supersedes);
      // With an error the text is the SDK's own, about the failure.
      if (error || aborted) return;
      for (const block of message.content) {
        if (block.type === 'tool_use') {
          parts = [];
          calling = message.id;
        } else if (block.type === 'text' && message.id !== calling) parts.push({ uuid, text: block.text });
      }
    },
    text: () => parts.map(({ text }) => text.trim()).filter(Boolean).join('\n\n'),
  };
}

/**
 * The DM through the Claude Agent SDK, on the user's own Claude Code sign-in: for local play only.
 *
 * The SDK is Claude Code as a library, so everything it would bring is turned off: built-in tools,
 * settings and memory files, other MCP servers, skills, plugins, hooks and transcripts. Players'
 * words reach it, so it must have nothing but the game tools, and a run that has more is refused.
 */
export function createAgentSdkProvider(
  options: { query?: QueryFn; env?: Record<string, string | undefined>; root?: string; patienceMs?: number } = {},
): DmProvider {
  const { query = sdkQuery, env = process.env, root = neutralRoot(process.platform, process.env), patienceMs = PATIENCE_MS } = options;

  async function run(request: DmRequest): Promise<string> {
    request.signal.throwIfAborted();
    const { maxTokens, maxRounds, effort } = request.planning ? PLANNING : PLAY;
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    request.signal.addEventListener('abort', abort, { once: true });
    // An empty directory, so that there are no project files for it to find.
    const cwd = await mkdtemp(join(root, 'dungeon-dm-')).catch(() => mkdtemp(join(tmpdir(), 'dungeon-dm-')));
    const seen = tally();
    const reply = createReply();
    const ending = createEnding(seen.hasEnded, patienceMs);
    let counted = false;
    let checked = false;
    /** The SDK was asked for a message that has not come. */
    let waiting = false;
    let messages: AsyncIterator<SDKMessage> | undefined;
    try {
      const running = query({
        prompt: promptOf(request),
        options: {
          model: request.model,
          systemPrompt: request.system,
          tools: [],
          allowedTools: request.tools.map(({ name }) => PREFIX + name),
          mcpServers: request.tools.length ? { [SERVER]: gameServer(request, ending.accept) } : {},
          strictMcpConfig: true,
          settingSources: [],
          settings: { autoMemoryEnabled: false, disableAllHooks: true, disableClaudeAiConnectors: true, disableBundledSkills: true },
          skills: [],
          plugins: [],
          persistSession: false,
          // Given, so that Claude Code does not ask a model for one, with all the DM was given.
          title: 'Dungeon Master',
          permissionMode: 'dontAsk',
          // A player's text is not to be read as slash commands or file references.
          verbatimPrompts: true,
          includePartialMessages: true,
          maxTurns: maxRounds,
          thinking: { type: 'adaptive' },
          effort,
          abortController,
          cwd,
          // Claude Code's own limit on one response is enough for play.
          env: { ...sdkEnvironment(env, cacheTtl(request)), ...(request.planning && { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxTokens) }) },
        },
      });
      messages = running[Symbol.asyncIterator]();
      const read = messages;

      for (;;) {
        waiting = true;
        const coming = read.next().catch((error: unknown): IteratorReturnResult<undefined> => {
          if (ending.isAccepted()) return { done: true, value: undefined };
          throw error;
        });
        const next = await untilAborted(Promise.race([coming, ending.over]), request.signal);
        if (next !== 'over') waiting = false;
        if (next === 'over' || (next.done && ending.isAccepted())) {
          if (!checked) throw new Error('The SDK answered before saying what tools it has');
          // Closed while a call has no answer, the program would ask the model once more before it dies.
          if (next === 'over') await untilAborted(within(patienceMs, running.interrupt?.()), request.signal);
          return reply.text();
        }
        if (next.done) throw new Error('The model run ended without a result');
        const message = next.value;
        if (message.type === 'system' && message.subtype === 'init') {
          checkTools(message.tools, request.tools.length > 0);
          checked = true;
        } else if (message.type === 'stream_event' && message.parent_tool_use_id === null) {
          if (!checked) throw new Error('The SDK answered before saying what tools it has');
          seen.see(message.event);
        } else if (message.type === 'assistant' && message.parent_tool_use_id === null) {
          if (!checked) throw new Error('The SDK answered before saying what tools it has');
          reply.see(message);
        } else if (message.type === 'system' && message.subtype === 'model_refusal_fallback') {
          reply.drop(message.retracted_message_uuids);
        } else if (message.type === 'result') {
          // Per model, and covering every request made.
          for (const [model, used] of Object.entries(message.modelUsage)) {
            const usage = {
              model,
              inputTokens: used.inputTokens,
              outputTokens: used.outputTokens,
              cacheReadTokens: used.cacheReadInputTokens,
              cacheWriteTokens: used.cacheCreationInputTokens,
            };
            // A run that crashed may report nothing but zeroes.
            if (!usage.inputTokens && !usage.outputTokens && !usage.cacheReadTokens && !usage.cacheWriteTokens) continue;
            request.recordUsage(usage);
            counted = true;
          }
          if (checked && ending.isAccepted()) return reply.text();
          if (message.subtype !== 'success') throw new Error(`The model run failed: ${message.subtype}`);
          // The text is then the SDK's own, such as a request to sign in.
          if (message.is_error) throw new Error(`The model run failed: ${clip(message.result ?? 'no reason given', 300)}`);
          if (message.stop_reason === 'refusal') throw new Error('The model stopped: refusal');
          if (!checked) throw new Error('The SDK answered before saying what tools it has');
          return reply.text();
        }
        ending.look();
      }
    } finally {
      ending.stop();
      request.signal.removeEventListener('abort', abort);
      if (!counted) for (const usage of seen.byModel()) request.recordUsage(usage);
      // Ends the SDK's process, whatever state it is in. After a result there is nothing left to stop.
      abort();
      // Not waited for when called off: a `next` still pending would hold it up.
      const closed = Promise.resolve(messages?.return?.()).catch(() => {});
      if (!request.signal.aborted) await (waiting ? within(patienceMs, closed) : closed);
      // Windows may hold the directory a moment after the process ends. It is empty either way.
      await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  return { name: 'agent-sdk', run };
}
