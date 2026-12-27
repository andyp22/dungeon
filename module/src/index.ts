import { BRIDGE_SETTING, MODULE_ID } from '@dungeon/shared';
import { startBridge } from './bridge';
import { currentFoundry } from './foundry';
import { openStore } from './store';

const log = {
  info: (message: string) => console.log(`${MODULE_ID} | ${message}`),
  error: (message: string) => console.error(`${MODULE_ID} | ${message}`),
};

Hooks.once('init', () => {
  // Client scope stays in this browser. A world setting would be sent to every player.
  game.settings.register(MODULE_ID, BRIDGE_SETTING, { scope: 'client', config: false, type: Object, default: {} });
});

Hooks.once('ready', async () => {
  const { url, token } = game.settings.get(MODULE_ID, BRIDGE_SETTING) as { url?: string; token?: string };
  // Only the keeper's browser has the token. Every other client leaves the service alone.
  if (!game.user.isGM || !url || !token) return;

  // Chat may have been missed while the connection was down, and Foundry reloads only after 5 s.
  game.socket.io.on('reconnect', () => location.reload());

  try {
    const foundry = currentFoundry();
    const store = await openStore(indexedDB, foundry.worldId, foundry.userId);
    const bridge = await startBridge({ url, token, foundry, store, log, openSocket: (to) => new WebSocket(to) });
    Hooks.on('createChatMessage', () => bridge.chatChanged());
  } catch (error) {
    log.error(`Could not start: ${String(error)}`);
  }
});
