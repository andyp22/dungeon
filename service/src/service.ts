import { type Bridge, startBridge } from './bridge/server';
import type { Config } from './config';
import { openDatabase } from './db/open';
import { gameStore } from './db/store';
import { createDungeonMaster } from './dm/dungeon-master';
import { createProvider } from './dm/providers';
import { runKeeper } from './keeper/keeper';
import { createSignIn } from './keeper/sign-in';

export interface ServiceOptions {
  /** Where the DM's browser keeps its profile. */
  profileDir: string;
  log: (message: string) => void;
}

/** Opens the database, starts the bridge, answers chat and keeps the DM signed in to Foundry. */
export async function startService({ databaseUrl, gm, foundry, bridge: settings }: Config, { profileDir, log }: ServiceOptions) {
  const { db, close } = await openDatabase(databaseUrl);
  const provider = createProvider(gm);
  const dm = createDungeonMaster({
    storeFor: (game) => gameStore(db, game),
    provider,
    model: gm.model,
    planModel: gm.planModel,
    execute: (command, game) => bridge.execute(command, game),
    log,
  });
  let bridge: Bridge;
  try {
    bridge = await startBridge({ ...settings, onChat: dm.receive, onRoll: dm.receiveRoll, onAction: dm.receiveAction, onFight: dm.receiveFight, onSettings: dm.receiveSettings, onConnect: dm.wake, log });
  } catch (error) {
    await close();
    throw error;
  }
  log(`Listening on ${bridge.address}:${bridge.port}. The DM is ${provider.name === 'fake' ? 'a fake, not Claude' : `${gm.model} through ${provider.name}, and ${gm.planModel} plans campaigns`}`);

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
  // The database last: whatever is called off still says how far it got.
  const stopped = keeper
    .then(() => dm.stop())
    .then(() => bridge.close())
    .then(close);
  return {
    /** Resolves once everything is closed: after `stop`, or when only the user can help. */
    stopped,
    stop: () => {
      stop.abort();
      void dm.stop();
      return stopped;
    },
  };
}
