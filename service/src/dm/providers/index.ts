import Anthropic from '@anthropic-ai/sdk';
import type { Config } from '../../config';
import { createAgentSdkProvider } from './agent-sdk';
import { createAnthropicProvider } from './anthropic-api';
import { createFakeProvider } from './fake';
import type { DmProvider } from './types';

/** The DM that GM_PROVIDER names. */
export function createProvider({ provider, apiKey }: Pick<Config['gm'], 'provider' | 'apiKey'>): DmProvider {
  switch (provider) {
    case 'agent-sdk':
      return createAgentSdkProvider();
    case 'anthropic-api':
      // Said here, so that ANTHROPIC_LOG=debug cannot have requests, secrets and all, written to the window.
      return createAnthropicProvider(new Anthropic({ apiKey, logLevel: 'warn' }));
    case 'fake':
      return createFakeProvider();
  }
}
