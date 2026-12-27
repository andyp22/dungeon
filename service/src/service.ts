import type { ChatEvent } from '@dungeon/shared';
import { type ModuleClient, startBridge } from './bridge/server';
import type { Config } from './config';
import { runKeeper } from './keeper/keeper';
import { createSignIn } from './keeper/sign-in';

export interface ServiceOptions {
  /** Where the DM's browser keeps its profile. */
  profileDir: string;
  onChat: (event: ChatEvent, client: ModuleClient) => Promise<void>;
  log: (message: string) => void;
}

/** Starts the bridge and keeps the DM signed in to Foundry. */
export async function startService({ foundry, bridge: settings }: Config, { profileDir, onChat, log }: ServiceOptions) {
  const bridge = await startBridge({ ...settings, onChat, log });
  log(`Listening on ${bridge.address}:${bridge.port}`);
  const stop = new AbortController();
  const keeper = runKeeper({
    signIn: createSignIn({
      foundry,
      bridge: { url: `ws://${bridge.address}:${bridge.port}`, token: settings.token },
      profileDir,
    }),
    lastHealthyAt: bridge.lastHealthyAt,
    blocked: bridge.blocked,
    log,
    signal: stop.signal,
  });
  const stopped = keeper.then(() => bridge.close());
  return {
    bridge,
    /** Resolves once everything is closed: after `stop`, or when only the user can help. */
    stopped,
    stop: () => {
      stop.abort();
      return stopped;
    },
  };
}
