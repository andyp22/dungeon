import { afterEach, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION } from '@dungeon/shared';

afterEach(() => vi.unstubAllGlobals());

it('announces itself once Foundry initialises, and does nothing before that', async () => {
  const hooks = new Map<string, () => void>();
  const log = vi.fn();
  vi.stubGlobal('Hooks', { once: (name: string, run: () => void) => hooks.set(name, run) });
  vi.stubGlobal('console', { ...console, log });

  await import('./index');
  expect(log).not.toHaveBeenCalled();

  hooks.get('init')?.();
  expect(log).toHaveBeenCalledWith(`claude-dungeon-master | ready, protocol ${PROTOCOL_VERSION}`);
});
