import type { z } from 'zod';

export interface ToolOutcome {
  /** JSON for the model. */
  content: string;
  isError: boolean;
}

export interface DmTool {
  name: string;
  description: string;
  schema: z.ZodObject;
}

export interface TokenCounts {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** A picture for the model to look at. */
export interface DmImage {
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  data: Buffer;
}

export interface DmRequest {
  model: string;
  system: string;
  context: string;
  /**
   * Where in `context` the parts end that the next turn will be given again, unchanged. A provider
   * sends each apart and has the last of them cached, so that the next turn can read up to it.
   */
  breaks?: readonly number[];
  /** Given before the context. */
  images?: readonly DmImage[];
  tools: readonly DmTool[];
  /** A campaign is being planned: think harder, and allow for a long answer and many requests. */
  planning?: boolean;
  /**
   * The run is over as soon as a tool call was accepted, without another request for the model to
   * finish. One that was refused still goes back to it, so that it can correct itself.
   */
  once?: boolean;
  /** Validates and applies a call. Never throws. */
  callTool: (name: string, input: unknown) => Promise<ToolOutcome>;
  signal: AbortSignal;
  /** Tokens spent, as soon as they are known, so that a run that fails part way can still say what it used. */
  recordUsage: (usage: TokenCounts) => void;
}

/** The most a model may write in one response while planning, and the most requests of one run. */
export const PLANNING = { maxTokens: 64_000, maxRounds: 150, effort: 'high' } as const;
export const PLAY = { maxTokens: 32_000, maxRounds: 60, effort: 'medium' } as const;

/** The context in the parts that `breaks` makes of it, with the cache mark on the last lasting one. */
function contextBlocks({ context, breaks = [] }: Pick<DmRequest, 'context' | 'breaks'>, ttl: '5m' | '1h' = '5m') {
  const ends = [...breaks, context.length];
  return ends
    .map((end, i) => ({
      type: 'text' as const,
      text: context.slice(ends[i - 1] ?? 0, end),
      ...(i === breaks.length - 1 && { cache_control: { type: 'ephemeral' as const, ttl } }),
    }))
    .filter(({ text }) => text);
}

/** What the model is given: the context alone, or in blocks when it has parts or there are pictures. */
export function contentOf(request: Pick<DmRequest, 'context' | 'breaks' | 'images'>, ttl?: '5m' | '1h') {
  const { context, breaks, images = [] } = request;
  if (!breaks?.length && !images.length) return context;
  const pictures = images.map(({ mediaType, data }) => ({
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: mediaType, data: data.toString('base64') },
  }));
  return [...pictures, ...contextBlocks(request, ttl)];
}

/**
 * What the turn loop asks of a model: play one turn, handing every tool call to `callTool`, and give
 * the narration. It keeps nothing between turns. It rejects when the turn cannot be completed, and
 * at once when `signal` aborts.
 */
export interface DmProvider {
  name: 'agent-sdk' | 'anthropic-api' | 'fake';
  run: (request: DmRequest) => Promise<string>;
}
