import { BRIDGE_SETTING, MODULE_ID } from '@dungeon/shared';
import { startBridge } from './bridge';
import { currentFoundry, drawRollCard } from './foundry';
import { registerSettings } from './settings';
import { openStore } from './store';

const log = {
  info: (message: string) => console.log(`${MODULE_ID} | ${message}`),
  error: (message: string) => console.error(`${MODULE_ID} | ${message}`),
};

const bridgeSetting = () => game.settings.get(MODULE_ID, BRIDGE_SETTING) as { url?: string; token?: string };

Hooks.once('init', () => {
  registerSettings();
  // On every client: a player rolls on their own.
  Hooks.on('renderChatMessageHTML', drawRollCard);

  // Chat may have been missed while the connection was down, and Foundry reloads only after 5 s.
  // Registered here and not at `ready`, as the world is read before init and can take long to load.
  if (bridgeSetting().token) game.socket.io.on('reconnect', () => location.reload());
});

Hooks.once('ready', async () => {
  const { url, token } = bridgeSetting();
  // Only the keeper's browser has the token. Every other client leaves the service alone.
  if (!game.user.isGM || !url || !token) return;

  // Foundry starts a world paused, and only a Game Master can lift that. The players have none.
  if (game.paused) game.togglePause(false, { broadcast: true });

  try {
    let changed = () => {};
    const foundry = currentFoundry(() => changed());
    const store = await openStore(indexedDB, foundry.worldId, foundry.userId);
    const bridge = await startBridge({ url, token, foundry, store, log, openSocket: (to) => new WebSocket(to) });
    changed = bridge.chatChanged;
    Hooks.on('createChatMessage', changed);
    changed();
  } catch (error) {
    log.error(`Could not start: ${String(error)}`);
  }
});
