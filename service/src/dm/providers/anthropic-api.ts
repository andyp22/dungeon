import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { createNarration } from './narration';
import { type DmProvider, type DmRequest, type DmTool, PLANNING, PLAY, type TokenCounts, contentOf } from './types';

type Params = Parameters<Anthropic['beta']['messages']['stream']>[0];
type Message = Anthropic.Beta.BetaMessage;
type Content = Message['content'];

/** The part of the SDK's client used here, checked against 1.25.0. */
export interface StreamingClient {
  beta: {
    messages: {
      stream: (
        params: Params,
        options?: { signal?: AbortSignal },
      ) => AsyncIterable<Anthropic.Beta.BetaRawMessageStreamEvent> & { finalMessage: () => Promise<Message> };
    };
  };
}

// The tool executor checks every input against the schema, so the tools need not be strict.
const toolParam = ({ name, description, schema }: DmTool) => ({
  name,
  description,
  input_schema: z.toJSONSchema(schema, { io: 'input' }) as Anthropic.Beta.BetaTool.InputSchema,
});

/**
 * What goes back to the API. After a refusal part way, the refusing model's thinking and tool calls
 * before the last `fallback` block are left out, and must not be run.
 */
function echo(content: Content): Content {
  const boundary = content.findLastIndex(({ type }) => type === 'fallback');
  return content.filter(({ type }, i) => i >= boundary || type === 'text' || type === 'fallback');
}

/** One count per model that did some of the work. */
function counts({ usage, model }: Message): TokenCounts[] {
  const fellBack = usage.iterations?.some(({ type }) => type === 'fallback_message');
  const parts = fellBack && usage.iterations ? usage.iterations : [usage];
  return parts.map((part) => ({
    model: ('model' in part && part.model) || model,
    inputTokens: part.input_tokens,
    outputTokens: part.output_tokens,
    cacheReadTokens: part.cache_read_input_tokens ?? 0,
    cacheWriteTokens: part.cache_creation_input_tokens ?? 0,
  }));
}

/** The DM over the Messages API, with an API key. */
export function createAnthropicProvider(client: StreamingClient): DmProvider {
  /** Makes one request. What a request that does not finish has used is recorded too. */
  async function ask(request: DmRequest, params: Params): Promise<Message> {
    const stream = client.beta.messages.stream(params, { signal: request.signal });
    let partial: TokenCounts | undefined;
    try {
      for await (const event of stream) {
        if (event.type === 'message_start') [partial] = counts(event.message);
        else if (event.type === 'message_delta' && partial) partial.outputTokens = event.usage.output_tokens;
      }
      const message = await stream.finalMessage();
      partial = undefined;
      for (const usage of counts(message)) request.recordUsage(usage);
      return message;
    } finally {
      if (partial) request.recordUsage(partial);
    }
  }

  async function run(request: DmRequest): Promise<string> {
    const narration = createNarration();
    const tools = request.tools.map(toolParam);
    const messages: Params['messages'] = [{ role: 'user', content: contentOf(request) }];

    const { maxTokens, maxRounds, effort } = request.planning ? PLANNING : PLAY;
    for (let round = 0; round < maxRounds; round++) {
      request.signal.throwIfAborted();
      const message = await ask(request, {
        model: request.model,
        max_tokens: maxTokens,
        system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
        cache_control: { type: 'ephemeral' },
        messages,
        ...(tools.length > 0 && { tools }),
        thinking: { type: 'adaptive' },
        output_config: { effort },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      for (const block of message.content) {
        narration.break();
        if (block.type === 'text') narration.add(block.text);
      }

      const reason = message.stop_reason;
      if (reason === 'end_turn' || reason === 'stop_sequence') return narration.text();
      if (reason !== 'tool_use' && reason !== 'pause_turn') throw new Error(`The model stopped: ${reason}`);

      const content = echo(message.content);
      messages.push({ role: 'assistant', content: content as Anthropic.Beta.BetaContentBlockParam[] });
      if (reason === 'pause_turn') continue;
      narration.clear();

      let accepted = false;
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of content) {
        if (block.type !== 'tool_use') continue;
        const outcome = await request.callTool(block.name, block.input);
        results.push({ type: 'tool_result', tool_use_id: block.id, content: outcome.content, is_error: outcome.isError });
        accepted ||= !outcome.isError;
      }
      if (request.once && accepted) return narration.text();
      messages.push({ role: 'user', content: results });
    }
    throw new Error('The model took too long to finish');
  }

  return { name: 'anthropic-api', run };
}
