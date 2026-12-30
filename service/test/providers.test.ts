import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http, { type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYSTEM_PROMPT } from '../src/dm/prompt';
import { type QueryFn, createAgentSdkProvider } from '../src/dm/providers/agent-sdk';
import { createAnthropicProvider } from '../src/dm/providers/anthropic-api';
import type { DmProvider, DmRequest, DmTool, TokenCounts } from '../src/dm/providers/types';
import { TOOLS } from '../src/dm/tools';

// The real SDKs, with Claude Code's own program, against a server here that plays the API. No model
// is reached: the token is made up, and anything meant for another address goes to a dead proxy.

const FULL = 'The door creaks open. A cold wind.';
type Answer = (response: ServerResponse) => void;

let answers: Answer[];
let bodies: string[];
let server: http.Server;
let url: string;
let scratch: string;
let count = 0;

beforeEach(async () => {
  bodies = [];
  server = http.createServer((incoming, response) => {
    let body = '';
    incoming.on('data', (piece) => (body += piece));
    incoming.on('end', () => {
      if (!/^\/v1\/messages(\?|$)/.test(incoming.url ?? '')) return response.writeHead(404).end('{}');
      bodies.push(body);
      const problem = misordered(body);
      if (problem) return response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: problem } }));
      if ((JSON.parse(body) as { stream?: boolean }).stream) return (answers.shift() ?? says(['Unscripted']))(response);
      // Claude Code asks this way after an error in the stream.
      return response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({ ...message(), content: [{ type: 'text', text: FULL }], stop_reason: 'end_turn' }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  scratch = await mkdtemp(join(tmpdir(), 'dungeon-test-'));
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** The API's rule: in the order of tools, system and messages, no cache mark may last longer than one before it. */
function misordered(body: string): string | undefined {
  type Marked = { cache_control?: { ttl?: string } };
  const { tools = [], system = [], messages = [] } = JSON.parse(body) as { tools?: Marked[]; system?: Marked[] | string; messages?: { content: Marked[] | string }[] };
  const blocks = [...tools, ...(typeof system === 'string' ? [] : system), ...messages.flatMap(({ content }) => (typeof content === 'string' ? [] : content))];
  const lives = blocks.flatMap(({ cache_control: mark }) => (mark ? [mark.ttl ?? '5m'] : []));
  return lives.indexOf('1h', lives.indexOf('5m') + 1) > -1 && lives.includes('5m') ? "a ttl='1h' cache_control block must not come after a ttl='5m' cache_control block" : undefined;
}

const message = () => ({
  id: `msg_${++count}`, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [] as object[],
  stop_reason: null as string | null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 },
});
const send = (response: ServerResponse, event: Record<string, unknown> & { type: string }) =>
  response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
const start = (response: ServerResponse) => {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  send(response, { type: 'message_start', message: message() });
};
const part = (response: ServerResponse, index: number, content_block: object, delta: object) => {
  send(response, { type: 'content_block_start', index, content_block });
  send(response, { type: 'content_block_delta', index, delta });
};
const text = (response: ServerResponse, index: number, words: string) =>
  part(response, index, { type: 'text', text: '' }, { type: 'text_delta', text: words });
const says = (texts: string[], note?: string): Answer => (response) => {
  start(response);
  texts.forEach((words, index) => {
    text(response, index, words);
    send(response, { type: 'content_block_stop', index });
  });
  if (note) {
    const index = texts.length;
    part(response, index, { type: 'tool_use', id: `toolu_${++count}`, name: noteTool(), input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify({ text: note }) });
    send(response, { type: 'content_block_stop', index });
  }
  send(response, { type: 'message_delta', delta: { stop_reason: note ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } });
  send(response, { type: 'message_stop' });
  response.end();
};
const cut: Answer = (response) => {
  start(response);
  text(response, 0, 'The door creaks op');
  setTimeout(() => response.destroy(), 200);
};
/** A tool call that is complete, in a response that then breaks off. */
const callsAndCuts: Answer = (response) => {
  start(response);
  part(response, 0, { type: 'tool_use', id: 'toolu_cut', name: noteTool(), input: {} }, { type: 'input_json_delta', partial_json: '{"text":"once"}' });
  send(response, { type: 'content_block_stop', index: 0 });
  setTimeout(() => response.destroy(), 1_000);
};
const noteTool = () => (JSON.parse(bodies.at(-1) ?? '') as { tools: { name: string }[] }).tools.find(({ name }) => name.endsWith('add_gm_note'))?.name;
const overloaded: Answer = (response) => {
  start(response);
  text(response, 0, 'The door creaks op');
  send(response, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
  response.end();
};

const agentSdk = (env: Record<string, string> = { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }) =>
  createAgentSdkProvider({
    root: scratch,
    query: (({ prompt, options }) =>
      query({
        prompt,
        options: {
          ...options,
          env: {
            ...options.env,
            ANTHROPIC_BASE_URL: url,
            ANTHROPIC_AUTH_TOKEN: 'made-up',
            CLAUDE_CODE_OAUTH_TOKEN: undefined,
            CLAUDE_CONFIG_DIR: join(scratch, 'config'),
            ...env,
            HTTPS_PROXY: 'http://127.0.0.1:9',
            NO_PROXY: '127.0.0.1',
          },
        },
      })) as QueryFn,
  });
const messagesApi = () => createAnthropicProvider(new Anthropic({ apiKey: 'made-up', baseURL: url }));

const callTool = vi.fn<DmRequest['callTool']>(() => Promise.resolve({ content: '"saved"', isError: false }));
const run = (provider: DmProvider, tools: readonly DmTool[] = TOOLS, over: Partial<DmRequest> = {}) =>
  provider.run({
    model: 'claude-opus-5-6', system: SYSTEM_PROMPT, context: 'hello', tools, callTool, recordUsage: () => {}, signal: AbortSignal.timeout(50_000), ...over,
  });

/** A story of two turns that will be given again, and what is only for this one. */
const STORY = { context: 'door one door two the rest', breaks: [9, 18] };
const asked = () => (JSON.parse(bodies[0] ?? '') as { messages: { content: { text?: string; cache_control?: unknown }[] }[] }).messages[0]?.content ?? [];
/** The lasting parts go apart, and the last of them is where the next turn can read the cache up to. */
const expectStory = () => {
  const blocks = asked().filter(({ text }) => /door|rest/.test(text ?? ''));
  expect(blocks.map(({ text }) => text)).toEqual(['door one ', 'door two ', 'the rest']);
  expect(blocks[1]?.cache_control).toMatchObject({ type: 'ephemeral' });
  expect(blocks[0]?.cache_control).toBeUndefined();
};

describe('the Agent SDK', { timeout: 60_000 }, () => {
  it.each([
    ['cut off', [cut, says([FULL])]],
    ['broken by an error', [overloaded]],
  ])('gives the reply whole after a response is %s', async (_how, script) => {
    answers = script;
    expect(await run(agentSdk())).toBe(FULL);
    expect(bodies).toHaveLength(2);
  });

  // The game tools change something each time they are called.
  it('runs a call once when its response breaks off after it', async () => {
    callTool.mockClear();
    answers = [callsAndCuts, says([FULL])];
    expect(await run(agentSdk())).toBe(FULL);
    expect(callTool).toHaveBeenCalledOnce();
    expect(bodies[1]).toMatch(/toolu_cut.*tool_result/);
  });

  it('writes a text without any tools', async () => {
    answers = [says([FULL])];
    expect(await run(agentSdk(), [])).toBe(FULL);
    expect((JSON.parse(bodies[0] ?? '') as { tools?: unknown[] }).tools ?? []).toEqual([]);
  });

  it('gives the lasting part of the context to be cached by itself', async () => {
    answers = [says([FULL])];
    expect(await run(agentSdk(), TOOLS, STORY)).toBe(FULL);
    expectStory();
  });

  // Claude Code marks its own parts to last an hour on a subscription, and ours must not be shorter.
  it('has the cache last as long on the sign-in of a subscription', async () => {
    answers = [says([FULL])];
    const signedIn = { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ANTHROPIC_AUTH_TOKEN: '', CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-made-up' };
    expect(await run(agentSdk(signedIn), TOOLS, STORY)).toBe(FULL);
    expectStory();
  });

  it('has the cache of a run that ends at its call last five minutes everywhere', async () => {
    const signedIn = { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ANTHROPIC_AUTH_TOKEN: '', CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-made-up' };
    answers = [says([], 'accepted')];
    await run(agentSdk(signedIn), TOOLS, { ...STORY, once: true });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain('"cache_control"');
    expect(bodies[0]).not.toContain('"ttl":"1h"');
  });

  it('ends at its call though the response breaks off after it', async () => {
    answers = [callsAndCuts, says([FULL])];
    const used: TokenCounts[] = [];
    await run(agentSdk(), TOOLS, { once: true, recordUsage: (usage) => used.push(usage) });
    expect(bodies).toHaveLength(1);
    expect(used).toMatchObject([{ inputTokens: 10 }]);
  });

  // Claude Code names a new session by asking a small model, with everything the DM was given.
  it('asks for nothing but the reply', async () => {
    const late: Answer = (response) => void setTimeout(() => says([FULL])(response), 3_000);
    answers = [late, late, late];
    await run(agentSdk({}), TOOLS, { context: 'I open the door and look around the room carefully.' });
    expect(bodies.map((body) => (JSON.parse(body) as { model: string }).model)).toEqual(['claude-opus-5-6']);
  });

  it('is not told who the user is or where the project is', async () => {
    answers = [says([FULL])];
    await run(agentSdk());
    const [body = ''] = bodies;
    expect(body).toContain('hello');
    const written = (path: string) => JSON.stringify(path).slice(1, -1).toLowerCase();
    for (const path of [homedir(), process.cwd(), scratch]) expect(body.toLowerCase()).not.toContain(written(path));
    expect(body).not.toMatch(new RegExp(`[\\\\/]${userInfo().username}\\b`, 'i'));
  });
});

describe('the Messages API', () => {
  it('gives the lasting part of the context to be cached by itself', async () => {
    answers = [says([FULL])];
    await run(messagesApi(), TOOLS, STORY);
    expectStory();
  });

  // The turn is then tried again from the start, so half a response never becomes a reply.
  it.each([
    ['cut off', cut],
    ['broken by an error', overloaded],
  ])('fails when a response is %s', async (_how, answer) => {
    answers = [answer];
    await expect(run(messagesApi())).rejects.toThrow();
    expect(bodies).toHaveLength(1);
  });
});

it.each([
  ['the Agent SDK', agentSdk],
  ['the Messages API', messagesApi],
])('sends a picture as it is, before the words, through %s', { timeout: 60_000 }, async (_name, provider) => {
  const picture = createCanvas(300, 200).toBuffer('image/jpeg');
  answers = [says([FULL])];
  expect(await run(provider(), TOOLS, { images: [{ mediaType: 'image/jpeg', data: picture }] })).toBe(FULL);
  const blocks = asked() as { type: string; text?: string; source?: unknown }[];
  const at = blocks.findIndex(({ type }) => type === 'image');
  expect(blocks[at]?.source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: picture.toString('base64') });
  expect(blocks.findIndex(({ text }) => text === 'hello')).toBeGreaterThan(at);
});

it.each([
  ['the Agent SDK', agentSdk, 0],
  // The response has then long ended.
  ['the Agent SDK, with a slow call', agentSdk, 500],
  ['the Messages API', messagesApi, 0],
])('asks no more once a call was accepted, when told to end there, through %s', { timeout: 60_000 }, async (_name, provider, slow) => {
  callTool.mockClear();
  callTool.mockResolvedValueOnce({ content: '"no"', isError: true });
  callTool.mockImplementationOnce(() => new Promise((done) => setTimeout(() => done({ content: '"saved"', isError: false }), slow)));
  answers = [says(['One.'], 'refused'), says(['Two.'], 'accepted'), says([FULL])];
  const used: TokenCounts[] = [];
  const began = Date.now();
  expect(await run(provider(), TOOLS, { once: true, recordUsage: (usage) => used.push(usage) })).toBe('');
  const took = Date.now() - began;
  // Time for another request, if there were to be one.
  await new Promise((done) => setTimeout(done, 1_000));
  expect(callTool.mock.calls).toEqual([['add_gm_note', { text: 'refused' }], ['add_gm_note', { text: 'accepted' }]]);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toMatch(/tool_result/);
  expect(used.reduce((sum, { outputTokens }) => sum + outputTokens, 0)).toBe(40);
  expect(used.reduce((sum, { inputTokens }) => sum + inputTokens, 0)).toBe(20);
  // It saw the end, and did not only wait for silence.
  expect(took).toBeLessThan(9_000);
  expect((await readdir(scratch)).filter((name) => name.startsWith('dungeon-dm-'))).toEqual([]);
});

it.each([
  ['the Agent SDK', agentSdk],
  ['the Messages API', messagesApi],
])('leaves out what is said before a tool call, through %s', { timeout: 60_000 }, async (_name, provider) => {
  callTool.mockClear();
  answers = [says(['I note that the innkeeper is the killer.'], 'The innkeeper did it'), says(['One.', 'Two.'])];
  expect(await run(provider())).toBe('One.\n\nTwo.');
  expect(callTool).toHaveBeenCalledExactlyOnceWith('add_gm_note', { text: 'The innkeeper did it' });
});
