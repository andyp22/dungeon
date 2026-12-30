import { describe, expect, it, vi } from 'vitest';
import { createFakeProvider } from './fake';

describe('the fake provider', () => {
  const script = [[{ tool: 'note', input: 'bad' }, { tool: 'note', input: 'good' }, { tool: 'note', input: 'more' }, { text: 'Done.' }]];
  const run = async (once?: boolean) => {
    const callTool = vi.fn((_name: string, input: unknown) => Promise.resolve({ content: '{}', isError: input === 'bad' }));
    const recordUsage = vi.fn();
    const text = await createFakeProvider(script).run({
      model: 'm', system: '', context: 'four', tools: [], callTool, recordUsage, signal: new AbortController().signal, ...(once && { once }),
    });
    expect(recordUsage).toHaveBeenCalledOnce();
    return { text, inputs: callTool.mock.calls.map(([, input]) => input) };
  };

  it('ends after an accepted call when told to, as the others do', async () => {
    expect(await run(true)).toEqual({ text: '', inputs: ['bad', 'good'] });
  });

  it('follows the script to its end otherwise', async () => {
    expect(await run()).toEqual({ text: 'Done.', inputs: ['bad', 'good', 'more'] });
  });
});
