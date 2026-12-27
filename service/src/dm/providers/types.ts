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

export interface DmRequest {
  model: string;
  system: string;
  context: string;
  tools: readonly DmTool[];
  /** Validates and applies a call. Never throws. */
  callTool: (name: string, input: unknown) => Promise<ToolOutcome>;
  signal: AbortSignal;
  /** Tokens spent, as soon as they are known, so that a run that fails part way can still say what it used. */
  recordUsage: (usage: TokenCounts) => void;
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
