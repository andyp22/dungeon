import { expect, it, vi } from 'vitest';
import { createFakeProvider } from './fake';
import { createProvider } from './index';
import type { DmRequest } from './types';

const request = (over: Partial<DmRequest> = {}): DmRequest => ({
  model: 'some-model',
  system: '',
  context: 'x'.repeat(40),
  tools: [],
  callTool: vi.fn(() => Promise.resolve({ content: '{}', isError: false })),
  recordUsage: vi.fn(),
  signal: new AbortController().signal,
  ...over,
});

it.each(['agent-sdk', 'anthropic-api', 'fake'] as const)('makes the provider the configuration names: %s', (provider) => {
  expect(createProvider({ provider, model: 'm', apiKey: 'k' }).name).toBe(provider);
});

it('answers from the fake without a script', async () => {
  const recordUsage = vi.fn();
  expect(await createProvider({ provider: 'fake', model: 'm', apiKey: undefined }).run(request({ recordUsage }))).toMatch(/\w/);
  expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ model: 'some-model', inputTokens: 10 }));
});

it('follows a script, one run after the other', async () => {
  const callTool = vi.fn(() => Promise.resolve({ content: '{}', isError: false }));
  const fake = createFakeProvider([[{ text: 'Dropped' }, { tool: 'add_gm_note', input: { text: 'a' } }, { text: 'One' }], [{ fail: 'overloaded' }], [{ stall: true }]]);
  expect(await fake.run(request({ callTool }))).toBe('One');
  expect(callTool).toHaveBeenCalledWith('add_gm_note', { text: 'a' });
  await expect(fake.run(request())).rejects.toThrow('overloaded');
  await expect(fake.run(request({ signal: AbortSignal.timeout(20) }))).rejects.toThrow(/timeout/i);
  expect(fake.requests).toHaveLength(3);
});
