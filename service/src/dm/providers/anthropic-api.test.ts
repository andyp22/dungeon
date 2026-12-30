import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { TOOLS } from '../tools';
import { type StreamingClient, createAnthropicProvider } from './anthropic-api';
import type { DmRequest } from './types';

type Params = Parameters<StreamingClient['beta']['messages']['stream']>[0];
type Block = Record<string, unknown> & { type: string };

const usage = (n: number) => ({
  input_tokens: n, output_tokens: n + 1, cache_read_input_tokens: n + 2, cache_creation_input_tokens: null, iterations: null,
});
const said = (text: string): Block => ({ type: 'text', text });
const call = (id: string, name: string, input: unknown = {}): Block => ({ type: 'tool_use', id, name, input });
const reply = (stop_reason: string, content: Block[], over: object = {}) => ({
  model: 'answering-model', stop_reason, content, usage: usage(1), ...over,
});

/** A client that gives these replies in turn. Never reaches the network. */
function stub(...replies: ReturnType<typeof reply>[]) {
  const sent: Params[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: Params, options?: { signal?: AbortSignal }) {
          const message = replies[sent.length];
          sent.push(structuredClone(params));
          signals.push(options?.signal);
          return {
            async *[Symbol.asyncIterator]() {
              await Promise.resolve();
              yield { type: 'message_start', message };
            },
            finalMessage: () => Promise.resolve(message),
          };
        },
      },
    },
  } as unknown as StreamingClient;
  return { client, sent, signals };
}

const request = (over: Partial<DmRequest> = {}) => ({
  model: 'some-model',
  system: 'the rules',
  context: 'the state',
  tools: TOOLS,
  callTool: vi.fn((name: string) => Promise.resolve({ content: `did ${name}`, isError: name === 'bad' })),
  recordUsage: vi.fn(),
  signal: new AbortController().signal,
  ...over,
});

describe('the Messages API provider', () => {
  it('asks with caching, adaptive thinking and a refusal fallback, and gives the narration', async () => {
    const { client, sent, signals } = stub(reply('end_turn', [{ type: 'thinking' }, said('Hello.')]));
    const made = request();
    expect(await createAnthropicProvider(client).run(made)).toBe('Hello.');
    expect(made.recordUsage).toHaveBeenCalledExactlyOnceWith({
      model: 'answering-model', inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0,
    });
    expect(signals[0]).toBe(made.signal);
    expect(sent[0]).toMatchObject({
      model: 'some-model',
      system: [{ type: 'text', text: 'the rules', cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: 'the state' }],
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      tools: TOOLS.map(({ name, schema }) => ({ name, input_schema: z.toJSONSchema(schema, { io: 'input' }) })),
    });
  });

  it('sends pictures before the words, and marks the cache as it does without them', async () => {
    const images = [{ mediaType: 'image/png' as const, data: Buffer.from('dots') }];
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from('dots').toString('base64') } };
    const { client, sent } = stub(reply('end_turn', []), reply('end_turn', []));
    await createAnthropicProvider(client).run(request({ images }));
    await createAnthropicProvider(client).run(request({ images, breaks: [4] }));
    expect(sent.map(({ messages }) => messages[0]?.content)).toEqual([
      [image, said('the state')],
      [image, { ...said('the '), cache_control: { type: 'ephemeral', ttl: '5m' } }, said('state')],
    ]);
  });

  it('can ask without any tools', async () => {
    const { client, sent } = stub(reply('end_turn', [said('Hello.')]));
    expect(await createAnthropicProvider(client).run(request({ tools: [] }))).toBe('Hello.');
    expect(sent[0]).not.toHaveProperty('tools');
  });

  // What is written before a call may tell what the call is to keep secret.
  it('runs the tools it is asked to, sends the results back together and gives only what follows', async () => {
    const first = [{ type: 'thinking', thinking: '', signature: 'sig' }, said('One.'), call('1', 'one', { a: 1 }), call('2', 'bad')];
    const { client, sent } = stub(reply('tool_use', first), reply('end_turn', [said('Two.'), { type: 'thinking' }, said('Three.')]));
    const made = request();
    expect(await createAnthropicProvider(client).run(made)).toBe('Two.\n\nThree.');
    expect(made.callTool).toHaveBeenNthCalledWith(1, 'one', { a: 1 });
    expect(sent[1]?.messages).toEqual([
      { role: 'user', content: 'the state' },
      { role: 'assistant', content: first },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: '1', content: 'did one', is_error: false },
          { type: 'tool_result', tool_use_id: '2', content: 'did bad', is_error: true },
        ],
      },
    ]);
  });

  it('asks no more once a call was accepted, when told to end there', async () => {
    const { client, sent } = stub(reply('tool_use', [call('1', 'bad')]), reply('tool_use', [said('So.'), call('2', 'one'), call('3', 'bad')]), reply('end_turn', [said('Never.')]));
    const made = request({ once: true });
    expect(await createAnthropicProvider(client).run(made)).toBe('');
    expect(sent).toHaveLength(2);
    expect(sent[1]?.messages[2]?.content).toMatchObject([{ content: 'did bad', is_error: true }]);
    expect(made.callTool).toHaveBeenCalledTimes(3);
    expect(made.recordUsage).toHaveBeenCalledTimes(2);
  });

  // Several turns of a fight, with a few calls each.
  it('has room for a long answer, but not for one without an end', async () => {
    const calls = (n: number) => Array.from({ length: n }, (_, i) => reply('tool_use', [call(`${i}`, 'one')]));
    expect(await createAnthropicProvider(stub(...calls(59), reply('end_turn', [said('Done.')])).client).run(request())).toBe('Done.');
    const endless = stub(...calls(80));
    await expect(createAnthropicProvider(endless.client).run(request())).rejects.toThrow(/too long/);
    expect(endless.sent).toHaveLength(60);
  });

  // A plan is long, and takes many searches.
  it('gives a planning turn more effort, room and requests', async () => {
    const calls = (n: number) => Array.from({ length: n }, (_, i) => reply('tool_use', [call(`${i}`, 'one')]));
    const { client, sent } = stub(...calls(99), reply('end_turn', [said('Done.')]));
    await createAnthropicProvider(client).run(request({ planning: true }));
    expect(sent[0]).toMatchObject({ max_tokens: 64_000, output_config: { effort: 'high' }, thinking: { type: 'adaptive' } });
    const endless = stub(...calls(200));
    await expect(createAnthropicProvider(endless.client).run(request({ planning: true }))).rejects.toThrow(/too long/);
    expect(endless.sent).toHaveLength(150);
  });

  it('goes on with the reply after a pause', async () => {
    const { client } = stub(reply('pause_turn', [said('One.')]), reply('end_turn', [said('Two.')]));
    expect(await createAnthropicProvider(client).run(request())).toBe('One.\n\nTwo.');
  });

  it('gives nothing when nothing follows the last call', async () => {
    const { client } = stub(reply('tool_use', [said('I note the killer.'), call('1', 'one')]), reply('end_turn', []));
    expect(await createAnthropicProvider(client).run(request())).toBe('');
  });

  it('leaves out the calls a refusing model made before its fallback', async () => {
    const boundary: Block = { type: 'fallback', from: {}, to: {} };
    const { client, sent } = stub(reply('tool_use', [said('Partial'), call('1', 'refused'), boundary, call('2', 'kept')]), reply('end_turn', []));
    const made = request();
    await createAnthropicProvider(client).run(made);
    expect(made.callTool).toHaveBeenCalledExactlyOnceWith('kept', {});
    expect(sent[1]?.messages[1]?.content).toEqual([said('Partial'), boundary, call('2', 'kept')]);
  });

  it('counts each model that worked on a response', async () => {
    const one = { input_tokens: 5, output_tokens: 6, cache_read_input_tokens: 0, cache_creation_input_tokens: 7 };
    const iterations = [{ type: 'message', model: null, ...one }, { type: 'fallback_message', model: 'second-model', ...one }];
    const models: string[] = [];
    const made = request({ recordUsage: ({ model }) => models.push(model) });
    await createAnthropicProvider(stub(reply('end_turn', [], { usage: { ...usage(1), iterations } })).client).run(made);
    expect(models).toEqual(['answering-model', 'second-model']);
  });

  it.each(['refusal', 'max_tokens', 'schema_enforcement_failed', 'model_context_window_exceeded'])(
    'fails on %s, running no tools, after counting the tokens',
    async (reason) => {
      const made = request();
      await expect(createAnthropicProvider(stub(reply(reason, [call('1', 'one')])).client).run(made)).rejects.toThrow(reason);
      expect(made.recordUsage).toHaveBeenCalledOnce();
      expect(made.callTool).not.toHaveBeenCalled();
    },
  );

  it('records what a request cut off part way had used', async () => {
    const client = {
      beta: {
        messages: {
          stream: () => ({
            async *[Symbol.asyncIterator]() {
              await Promise.resolve();
              yield { type: 'message_start', message: { model: 'answering-model', usage: usage(10) } };
              yield { type: 'message_delta', delta: {}, usage: { output_tokens: 40 } };
              throw new DOMException('aborted', 'AbortError');
            },
          }),
        },
      },
    } as unknown as StreamingClient;
    const made = request();
    await expect(createAnthropicProvider(client).run(made)).rejects.toThrow('aborted');
    expect(made.recordUsage).toHaveBeenCalledExactlyOnceWith({
      model: 'answering-model', inputTokens: 10, outputTokens: 40, cacheReadTokens: 12, cacheWriteTokens: 0,
    });
  });

  it('gives up on a model that never stops calling tools', async () => {
    const { client, sent } = stub(...Array.from({ length: 100 }, () => reply('tool_use', [call('1', 'one')])));
    await expect(createAnthropicProvider(client).run(request())).rejects.toThrow(/too long/);
    expect(sent.length).toBeLessThan(100);
  });

  it('stops between requests when it is called off', async () => {
    const controller = new AbortController();
    const { client, sent } = stub(reply('tool_use', [call('1', 'one')]), reply('end_turn', []));
    const callTool = () => {
      controller.abort();
      return Promise.resolve({ content: '', isError: true });
    };
    await expect(createAnthropicProvider(client).run(request({ signal: controller.signal, callTool }))).rejects.toThrow();
    expect(sent).toHaveLength(1);
  });
});
