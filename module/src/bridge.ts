import { CLOSE_REPLACED, type ModuleMessage, PROTOCOL_VERSION, type ServiceMessage, parseServiceMessage } from '@dungeon/shared';
import { toChatEvent, toRollResult } from './chat';
import { createCommandRunner } from './commands';
import type { Foundry } from './foundry';
import type { Store } from './store';

const FIRST_RETRY_MS = 1_000;
export const MAX_RETRY_MS = 10_000;
/** The service pings every few seconds. Longer without a word, and the connection is dead. */
export const SILENCE_MS = 30_000;

export interface BridgeOptions {
  url: string;
  token: string;
  foundry: Foundry;
  store: Store;
  openSocket: (url: string) => WebSocket;
  log: { info: (message: string) => void; error: (message: string) => void };
}

/** Keeps the DM's client connected to the service. Call `chatChanged` after a chat message is created, or anything else happened in Foundry. */
export async function startBridge({ url, token, foundry, store, openSocket, log }: BridgeOptions) {
  const run = createCommandRunner(foundry, store);
  const existing = foundry.chatLog();
  const handled = await store.handledMessages(existing.map(({ id }) => id), existing.filter(({ action }) => action).map(({ id }) => id));

  let retryMs = FIRST_RETRY_MS;
  /** Tells what is set and how the fight stands, and forwards new player chat, the rolls the DM asked for and what players did. Does nothing without a welcomed connection. */
  let forwardChat = () => {};

  function connect() {
    const socket = openSocket(url);
    const sent = new Set<string>();
    let toldFight: string | undefined;
    let toldSettings: string | undefined;
    let open = true;
    let stopped = false;

    const send = (message: ModuleMessage) => {
      if (open) socket.send(JSON.stringify(message));
    };
    let silence: ReturnType<typeof setTimeout>;
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(() => {
        log.error('The service went silent; connecting again');
        // The close event of a dead connection can take long to come.
        closed();
        socket.close();
      }, SILENCE_MS);
    };

    function closed(code?: number) {
      if (!open) return;
      open = false;
      clearTimeout(silence);
      forwardChat = () => {};
      if (code === CLOSE_REPLACED) {
        log.error('Another DM client took over the connection to the service');
        return;
      }
      if (stopped) return;
      setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }

    async function receive(message: ServiceMessage) {
      switch (message.type) {
        case 'welcome':
          log.info('Connected to the service');
          retryMs = FIRST_RETRY_MS;
          forwardChat = () => {
            const settings = { quietSeconds: foundry.quietSeconds(), companions: foundry.companions() };
            if (JSON.stringify(settings) !== toldSettings) {
              toldSettings = JSON.stringify(settings);
              send({ type: 'settings', ...settings });
            }
            // Before the rest, so that the service knows whose turn it is when it hears of the rest.
            const fight = foundry.fight();
            const told = JSON.stringify(fight);
            if (told !== toldFight) {
              toldFight = told;
              send({ type: 'fight', fight });
            }
            for (const entry of foundry.chatLog()) {
              if (handled.has(entry.id) || sent.has(entry.id)) continue;
              const event = toChatEvent(entry, foundry.userId) ?? toRollResult(entry, foundry.userId) ?? entry.action;
              if (!event) continue;
              sent.add(entry.id);
              send(event);
            }
            for (const event of foundry.waitingActions()) {
              if (sent.has(event.messageId)) continue;
              sent.add(event.messageId);
              send(event);
            }
          };
          forwardChat();
          return;
        case 'refused':
          stopped = true;
          log.error(`The service refused the connection: ${message.reason}`);
          return;
        case 'ping':
          send({ type: 'pong', seq: message.seq, foundryConnected: foundry.connected() });
          return;
        case 'chat-received':
          foundry.actionReceived(message.messageId);
          handled.add(message.messageId);
          await store.addHandledMessage(message.messageId);
          return;
        case 'command':
          send(await run(message));
      }
    }

    let welcomed = false;
    listen();
    socket.addEventListener('open', () =>
      send({
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        token,
        worldId: foundry.worldId,
        userId: foundry.userId,
        versions: foundry.versions,
      }),
    );
    socket.addEventListener('message', ({ data }: MessageEvent) => {
      listen();
      const parsed = parseServiceMessage(String(data));
      if (!parsed.ok) return log.error(`Ignored a message from the service: ${parsed.error}`);
      const { message } = parsed;
      if (message.type === 'welcome') welcomed = true;
      else if (!welcomed && message.type !== 'refused') return;
      receive(message).catch((error: unknown) => log.error(`Could not handle ${message.type}: ${String(error)}`));
    });
    socket.addEventListener('close', ({ code }: CloseEvent) => closed(code));
  }

  connect();
  return { chatChanged: () => forwardChat() };
}
