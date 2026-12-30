import { untilAborted } from '../../abort';
import { createNarration } from './narration';
import type { DmProvider, DmRequest } from './types';

export type FakeStep =
  | { text: string }
  | { tool: string; input: unknown }
  | { fail: string }
  /** Say nothing more until the turn is called off. */
  | { stall: true };

/** What it says without a script. */
export const CANNED = 'The fake Dungeon Master nods. Nothing here comes from Claude.';

/** A DM that follows a script, one list of steps per run. For tests, and for running without a model. */
export function createFakeProvider(script: FakeStep[][] = []) {
  const requests: DmRequest[] = [];

  async function run(request: DmRequest): Promise<string> {
    request.signal.throwIfAborted();
    const steps = script[requests.push(request) - 1] ?? [{ text: CANNED }];
    const narration = createNarration();
    try {
      for (const step of steps) {
        request.signal.throwIfAborted();
        if ('fail' in step) throw new Error(step.fail);
        else if ('stall' in step) await untilAborted(new Promise(() => {}), request.signal);
        else if ('tool' in step) {
          const { isError } = await request.callTool(step.tool, step.input);
          narration.clear();
          if (request.once && !isError) break;
        } else narration.add(step.text);
      }
      return narration.text();
    } finally {
      request.recordUsage({
        model: request.model,
        inputTokens: Math.ceil(request.context.length / 4),
        outputTokens: Math.ceil(narration.text().length / 4),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      });
    }
  }

  return { name: 'fake' as const, run, requests } satisfies DmProvider & Record<string, unknown>;
}
