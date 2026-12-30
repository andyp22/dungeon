import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { TOOLS } from '../tools';
import { type QueryFn, createAgentSdkProvider, neutralRoot } from './agent-sdk';
import type { DmRequest } from './types';

type Options = Parameters<QueryFn>[0]['options'];

const gameTools = TOOLS.map((tool) => `mcp__game__${tool.name}`);
const init = (tools: string[] = gameTools) => ({ type: 'system', subtype: 'init', tools });
const stream = (event: object, parent: string | null = null) => ({ type: 'stream_event', parent_tool_use_id: parent, event });
const messageStart = (input: number) =>
  stream({
    type: 'message_start',
    message: {
      model: 'main-model',
      usage: { input_tokens: input, output_tokens: 1, cache_read_input_tokens: 20, cache_creation_input_tokens: null },
    },
  });
const delta = (text: string) => stream({ type: 'content_block_delta', delta: { type: 'text_delta', text } });

/**
 * What the SDK sends, as seen from 0.3.358: the stream as it comes, and an `assistant` message for
 * each block that is complete, just before the stream says that the block has ended.
 */
const asBlock = (block: string | object) => (typeof block === 'string' ? { type: 'text', text: block } : block);
const assistant = (id: string, block: string | object) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  uuid: `uuid of ${typeof block === 'string' ? block : 'a block'}`,
  message: { id, model: 'main-model', content: [asBlock(block)], stop_reason: null },
});
const said = (id: string, block: string | object) => [
  stream({ type: 'content_block_start', content_block: { ...asBlock(block), text: '' } }),
  ...(typeof block === 'string' ? [delta(block)] : []),
  assistant(id, block),
  stream({ type: 'content_block_stop' }),
];
const response = (id: string, ...blocks: (string | object)[]) => [
  messageStart(10),
  ...blocks.flatMap((block) => said(id, block)),
  stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }),
  stream({ type: 'message_stop' }),
];
/** A response that broke off: the stream looks complete, but there is no `assistant` message or `message_delta`. */
const cutOff = (text: string) => [
  messageStart(10),
  stream({ type: 'content_block_start', content_block: { type: 'text', text: '' } }),
  delta(text),
  stream({ type: 'content_block_stop' }),
  stream({ type: 'message_stop' }),
];
const retry = { type: 'system', subtype: 'api_retry' };
const resume = { type: 'user', message: { content: [{ type: 'text', text: 'Your response above was cut off mid-stream. Resume directly.' }] } };
const toolResult = { type: 'user', message: { content: [{ type: 'tool_result', content: '{}' }] } };
const result = (over: object = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  stop_reason: 'end_turn',
  modelUsage: { 'main-model': { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } },
  ...over,
});

/** A query that records what it was given and yields these messages. Never starts Claude Code. */
function fakeQuery(messages: object[], during?: (options: Options) => Promise<void> | void) {
  const calls: Parameters<QueryFn>[0][] = [];
  const query = ((params: Parameters<QueryFn>[0]) => {
    calls.push(params);
    return (async function* () {
      await during?.(params.options);
      yield* messages;
    })();
  }) as unknown as QueryFn;
  return { query, calls };
}

const request = (over: Partial<DmRequest> = {}) => ({
  model: 'some-model',
  system: 'the rules',
  context: 'the state',
  tools: TOOLS,
  callTool: vi.fn(() => Promise.resolve({ content: '{"ok":1}', isError: false })),
  recordUsage: vi.fn(),
  signal: new AbortController().signal,
  ...over,
});

/** Never works in the shared place that is the default. */
const provider = (options: Parameters<typeof createAgentSdkProvider>[0]) => createAgentSdkProvider({ root: tmpdir(), ...options });

describe('the Agent SDK provider', () => {
  it('runs with only the game tools, nothing from disk and nothing kept', async () => {
    let found: string[] | undefined;
    const { query, calls } = fakeQuery([init(), result()], (options) => {
      found = readdirSync(options.cwd ?? '');
    });
    await provider({ query }).run(request());

    expect(calls[0]?.prompt).toBe('the state');
    const options = calls[0]?.options;
    expect(options).toMatchObject({
      model: 'some-model',
      systemPrompt: 'the rules',
      maxTurns: 60,
      tools: [],
      allowedTools: gameTools,
      strictMcpConfig: true,
      settingSources: [],
      settings: { autoMemoryEnabled: false, disableAllHooks: true, disableClaudeAiConnectors: true, disableBundledSkills: true },
      persistSession: false,
      // Given, so that Claude Code does not ask a model for one, with all the DM was given.
      title: 'Dungeon Master',
      permissionMode: 'dontAsk',
      skills: [],
      plugins: [],
      verbatimPrompts: true,
    });
    expect(Object.keys(options?.mcpServers ?? {})).toEqual(['game']);
    expect(found).toEqual([]);
    expect(existsSync(options?.cwd ?? '')).toBe(false);
  });

  it('sends pictures before the words', async () => {
    const { query, calls } = fakeQuery([init(), result()]);
    await provider({ query }).run(request({ images: [{ mediaType: 'image/jpeg', data: Buffer.from('dots') }] }));
    const sent: object[] = [];
    for await (const message of calls[0]?.prompt as AsyncIterable<object>) sent.push(message);
    expect(sent).toEqual([{
      type: 'user',
      parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from('dots').toString('base64') } }, { type: 'text', text: 'the state' }] },
    }]);
  });

  // A plan is long, and takes many searches.
  it('gives a planning turn more effort, room and turns', async () => {
    const { query, calls } = fakeQuery([init(), result()]);
    await provider({ query, env: {} }).run(request({ planning: true }));
    expect(calls[0]?.options).toMatchObject({ effort: 'high', maxTurns: 150 });
    expect(calls[0]?.options.env).toMatchObject({ CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000' });
    await provider({ query, env: {} }).run(request());
    expect(calls[1]?.options).toMatchObject({ effort: 'medium', maxTurns: 60 });
    expect(calls[1]?.options.env).not.toHaveProperty('CLAUDE_CODE_MAX_OUTPUT_TOKENS');
  });

  // A player may take many minutes to roll.
  it('lets a tool take as long as a turn could ever wait', async () => {
    const { query, calls } = fakeQuery([init(), result()]);
    await provider({ query, env: { MCP_TOOL_TIMEOUT: '1000' } }).run(request());
    expect(calls[0]?.options.mcpServers?.game).toMatchObject({ timeout: 86_400_000 });
  });

  it('can run without any tools, and then takes none', async () => {
    const { query, calls } = fakeQuery([init([]), ...response('a', 'Hello.'), result()]);
    expect(await provider({ query }).run(request({ tools: [] }))).toBe('Hello.');
    expect(calls[0]?.options).toMatchObject({ mcpServers: {}, allowedTools: [] });
    await expect(provider(fakeQuery([init(), result()])).run(request({ tools: [] }))).rejects.toThrow(/not the game's/);
  });

  const elsewhere = mkdtempSync(join(tmpdir(), 'dungeon-test-'));
  afterAll(() => rmSync(elsewhere, { recursive: true }));
  it.each([
    ['where it is told', elsewhere, elsewhere],
    ['among the temporary files when it cannot', join(tmpdir(), 'dungeon-no-such-directory'), tmpdir()],
  ])('works in a new directory %s', async (_where, root, expected) => {
    const { query, calls } = fakeQuery([init(), result()]);
    await provider({ query, root }).run(request());
    expect(dirname(calls[0]?.options.cwd ?? '')).toBe(expected);
  });

  // The user's own temporary directory is under their name on Windows, and may be on Linux.
  it.each([
    ['win32', { ProgramData: 'D:\\ProgramData', TEMP: 'C:\\Users\\ann\\Temp' }, 'D:\\ProgramData'],
    ['win32', {}, 'C:\\ProgramData'],
    ['linux', { TMPDIR: '/home/ann/tmp' }, '/tmp'],
  ] as const)('has a place on %s that does not name the user', (platform, env, expected) => {
    expect(neutralRoot(platform, env)).toBe(expected);
  });

  it("uses the user's own sign-in, and gives the SDK none of the service's secrets", async () => {
    const { query, calls } = fakeQuery([init(), result()]);
    const env = {
      PATH: 'p',
      CLAUDE_CODE_OAUTH_TOKEN: 'sign-in',
      ANTHROPIC_API_KEY: 'k',
      Anthropic_Auth_Token: 't',
      ANTHROPIC_BASE_URL: 'http://elsewhere',
      CLAUDECODE: '1',
      FORCE_PROMPT_CACHING_5M: '1',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1',
      AWS_BEARER_TOKEN_BEDROCK: 't',
      DATABASE_URL: 'd',
      TEST_DATABASE_URL: 'd',
      BRIDGE_TOKEN: 'b',
      FOUNDRY_DM_PASSWORD: 'f',
    };
    await provider({ query, env }).run(request());
    expect(calls[0]?.options.env).toEqual({
      PATH: 'p',
      CLAUDE_CODE_OAUTH_TOKEN: 'sign-in',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      CLAUDE_CODE_PROMPT_CACHE_TTL: '1h',
      ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
      ENABLE_TOOL_SEARCH: 'false',
      CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0',
      CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1',
    });
  });

  it('serves the game tools to the model', async () => {
    const callTool = vi.fn(() => Promise.resolve({ content: '{"error":"no"}', isError: true }));
    const { query } = fakeQuery([init(), result()], async (options) => {
      const server = options.mcpServers?.game as unknown as { instance: { connect: (transport: unknown) => Promise<void> } };
      const [ours, theirs] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'test', version: '1' });
      await server.instance.connect(theirs);
      await client.connect(ours);
      expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(TOOLS.map(({ name }) => name));
      expect(await client.callTool({ name: 'add_gm_note', arguments: { text: 'hi' } })).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: '{"error":"no"}' }],
      });
      await client.close();
    });
    await provider({ query }).run(request({ callTool }));
    expect(callTool).toHaveBeenCalledExactlyOnceWith('add_gm_note', { text: 'hi' });
  });

  it('gives the paragraphs of the reply, and reports what each model used', async () => {
    const made = request();
    const inner = said('a', 'inner').map((message) => ({ ...message, parent_tool_use_id: 'sub' }));
    const { query } = fakeQuery([init(), ...response('a', { type: 'thinking' }, 'Hello.', 'Bye.'), ...inner, result()]);
    expect(await provider({ query }).run(made)).toBe('Hello.\n\nBye.');
    expect(made.recordUsage).toHaveBeenCalledExactlyOnceWith({
      model: 'main-model', inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4,
    });
  });

  const apiError = { ...assistant('e', 'API Error: Connection lost mid-response.'), error: 'server_error' };
  const note = { type: 'tool_use', name: 'mcp__game__add_gm_note', input: {} };
  const full = 'The door creaks open. A cold wind.';
  it.each<[string, object[], string]>([
    ['a response was cut off and asked for again', [...cutOff('The door creaks op'), retry, ...response('b', full)], full],
    ['a cut off response was asked for again without streaming', [...cutOff('The door creaks op'), assistant('b', full)], full],
    ['a response went on after a break', [...said('a', 'Whole.'), ...cutOff('Half blo'), resume, ...response('b', 'The rest.')], 'Whole.\n\nThe rest.'],
    ["the SDK told of a failure in the model's place", [...response('a', note), apiError, ...response('b', full)], full],
    ['a message was left unfinished', [{ ...assistant('a', 'The door creaks op'), aborted: true }, ...response('b', full)], full],
    ['a message was replaced', [assistant('a', 'Refused'), { ...assistant('b', full), supersedes: ['uuid of Refused'] }], full],
    ['messages were taken back', [assistant('a', 'Refused'), assistant('b', full), { type: 'system', subtype: 'model_refusal_fallback', retracted_message_uuids: ['uuid of Refused'] }], full],
    // What is written before a call may tell what the call is to keep secret.
    ['tools were called', [...response('a', 'I note the killer.', note), ...response('b', 'And his motive.', note), ...response('c', full)], full],
    ['a response went on after its call', [assistant('a', note), toolResult, assistant('a', 'Noted, the killer.'), ...response('b', full)], full],
    ['nothing was said after the last call', [...response('a', 'I note the killer.', note), ...response('b')], ''],
  ])('gives only the reply when %s', async (_when, messages, expected) => {
    expect(await provider(fakeQuery([init(), ...messages, result()])).run(request())).toBe(expected);
  });

  /** One finished response and one cut off part way, as the stream shows them. */
  const soFar = [
    init(), messageStart(10), delta('a'), stream({ type: 'message_delta', delta: {}, usage: { output_tokens: 50 } }), messageStart(30), delta('b'),
  ];
  const spent = { model: 'main-model', inputTokens: 40, outputTokens: 51, cacheReadTokens: 40, cacheWriteTokens: 0 };

  it.each([
    ['ends without a result', soFar],
    ['gives one that counts nothing', [...soFar, result({ is_error: true, modelUsage: {} })]],
  ])('records what the stream showed when a run %s', async (_how, messages) => {
    const made = request();
    await expect(provider(fakeQuery(messages)).run(made)).rejects.toThrow();
    expect(made.recordUsage).toHaveBeenCalledExactlyOnceWith(spent);
  });

  it('stops at once when it is called off while the model is silent, and records what was used', async () => {
    const controller = new AbortController();
    const made = request({ signal: controller.signal });
    let options: Options | undefined;
    // Pays no attention to being aborted and never says another thing.
    const query = ((params: Parameters<QueryFn>[0]) => {
      options = params.options;
      return (async function* () {
        yield* soFar;
        await new Promise(() => {});
      })();
    }) as unknown as QueryFn;
    const run = provider({ query }).run(made);
    setTimeout(() => controller.abort(), 50);
    await expect(run).rejects.toThrow(/abort/i);
    expect(options?.abortController?.signal.aborted).toBe(true);
    expect(made.recordUsage).toHaveBeenCalledExactlyOnceWith(spent);
  });

  it.each([
    ['any other tool is on offer', [init([...gameTools, 'Bash']), delta('x'), result()], /Bash/],
    ["another server's tool is on offer", [init([...gameTools, 'mcp__gmail__send']), result()], /mcp__gmail__send/],
    ['the game tools are missing', [init([]), result()], /did not offer/],
    ['it streams before saying what tools it has', [delta('early'), init(), result()], /before/],
    ['it answers before saying what tools it has', [assistant('a', 'early'), init(), result()], /before/],
    ['it ends without ever saying what tools it has', [result()], /before/],
    ['the run fails', [init(), result({ subtype: 'error_max_turns', is_error: true })], /error_max_turns/],
    ['the user is not signed in', [init(), result({ is_error: true, result: 'Not logged in' })], /Not logged in/],
    ['the model refuses', [init(), result({ stop_reason: 'refusal' })], /refusal/],
  ])('fails when %s', async (_why, messages, expected) => {
    await expect(provider(fakeQuery(messages)).run(request())).rejects.toThrow(expected);
  });
});
