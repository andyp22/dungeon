import Anthropic from '@anthropic-ai/sdk';
import type { Config } from '../../config';
import { createAgentSdkProvider } from './agent-sdk';
import { createAnthropicProvider } from './anthropic-api';
import { createFakeProvider } from './fake';
import type { DmProvider } from './types';

/** The DM that GM_PROVIDER names. */
export function createProvider({ provider, apiKey }: Config['gm']): DmProvider {
  switch (provider) {
    case 'agent-sdk':
      return createAgentSdkProvider();
    case 'anthropic-api':
      return createAnthropicProvider(new Anthropic({ apiKey }));
    case 'fake':
      return createFakeProvider();
  }
}
