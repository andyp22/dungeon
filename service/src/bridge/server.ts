import { createHash, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  CLOSE_REPLACED,
  type ActionEvent,
  type ChatEvent,
  type Command,
  type CommandResult,
  type Fight,
  type RollResultEvent,
  MAX_PAYLOAD_BYTES,
  PROTOCOL_VERSION,
  type ServiceMessage,
  type WorldSettings,
  parseModuleMessage,
} from '@dungeon/shared';
import { type WebSocket, WebSocketServer } from 'ws';

/** Whose game a message belongs to. Data is kept per world and user. */
export interface ModuleClient {
  worldId: string;
  userId: string;
}

const TIMING = {
  /** How long a new connection may take to say hello. */
  helloMs: 5_000,
  pingMs: 5_000,
  /** Longer than the DM's browser is busy when it draws a large scene. */
  pongMs: 20_000,
  /** Longer than the module gives Foundry. */
  commandMs: 60_000,
  /** The first wait before a chat event that was rejected is tried again. It doubles each time. */
  chatRetryMs: 1_000,
};
const MAX_CHAT_RETRY_MS = 30_000;

export interface BridgeOptions {
  host: string;
  /** 0 for any free port. */
  port: number;
  token: string;
  /**
   * Takes charge of a chat event. The module is told only when this resolves. If it rejects, it is
   * called again after a while. The same event can come twice, so check the message id. Events
   * after a rejected one do not wait for it.
   */
  onChat: (event: ChatEvent, client: ModuleClient) => Promise<void>;
  /** The same for a roll that answers a request. */
  onRoll: (event: RollResultEvent, client: ModuleClient) => Promise<void>;
  /** The same for something a player did in Foundry on their own. */
  onAction: (event: ActionEvent, client: ModuleClient) => Promise<void>;
  /** Called on every connection and after every change, with the fight under way. */
  onFight: (fight: Fight | null, client: ModuleClient) => void;
  /** Called on every connection and after every change, with what is set for the world. */
  onSettings: (settings: WorldSettings, client: ModuleClient) => void;
  /** Called each time a module has been let in. */
  onConnect: (client: ModuleClient) => void;
  log: (message: string) => void;
  timing?: typeof TIMING;
}

export interface Bridge {
  address: string;
  port: number;
  /** When the module last answered with its Foundry connection up, or 0. */
  lastHealthyAt: () => number;
  /** Why the module cannot connect until the user does something, or null. */
  blocked: () => string | null;
  /**
   * Has the module of the given game run a command, waiting for it to connect if need be. Another
   * world can be connected meanwhile, and never sees it. Rejects when no answer comes
   * in time; whether it was applied is then unknown, and trying again with the same id is safe.
   */
  execute: (command: Command, game: ModuleClient) => Promise<CommandResult>;
  close: () => Promise<void>;
}

const digest = (text: string) => createHash('sha256').update(text).digest();
const sameToken = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** The WebSocket server the module connects to. Has one authenticated client at a time. */
export async function startBridge({ host, port, token, onChat, onRoll, onAction, onFight, onSettings, onConnect, log, timing = TIMING }: BridgeOptions): Promise<Bridge> {
  let active: { socket: WebSocket; client: ModuleClient } | null = null;
  let healthyAt = 0;
  let blocked: string | null = null;
  const pending = new Map<
    string,
    { command: Command; game: ModuleClient; result: Promise<CommandResult>; settle: (result: CommandResult | Error) => void }
  >();

  const send = (socket: WebSocket, message: ServiceMessage) => socket.send(JSON.stringify(message));
  /** Sends a command if its game is the one connected. */
  const sendCommand = (command: Command, game: ModuleClient) => {
    if (active?.client.worldId !== game.worldId || active.client.userId !== game.userId) return;
    send(active.socket, { type: 'command', ...command });
  };

  /** Pings until the connection closes, and closes it when an answer takes too long. */
  function heartbeat(socket: WebSocket) {
    let seq = 0;
    let sentAt = 0;
    const timer = setInterval(() => {
      if (sentAt === 0) {
        sentAt = Date.now();
        send(socket, { type: 'ping', seq: ++seq });
      } else if (Date.now() - sentAt > timing.pongMs) {
        log('The module stopped answering');
        socket.terminate();
      }
    }, timing.pingMs);
    socket.on('close', () => clearInterval(timer));
    return (answered: number, foundryConnected: boolean) => {
      if (answered !== seq) return;
      sentAt = 0;
      if (foundryConnected) healthyAt = Date.now();
    };
  }

  /**
   * Gives a function that gets a chat message, a roll or an action handled, trying until it works or the connection closes. The connection stays
   * open: commands and the heartbeat do not depend on whatever is wrong with this one message.
   */
  function taker(socket: WebSocket) {
    const retries = new Set<ReturnType<typeof setTimeout>>();
    socket.once('close', () => retries.forEach(clearTimeout));
    return (messageId: string, handle: () => Promise<void>) => {
      let retryMs = timing.chatRetryMs;
      const attempt = () => {
        handle().then(
          () => send(socket, { type: 'chat-received', messageId }),
          (error: unknown) => {
            // The module sends it again on its next connection.
            if (socket.readyState !== socket.OPEN) return;
            if (retryMs === timing.chatRetryMs) log(`Could not handle chat message ${messageId}, and keeps trying: ${String(error)}`);
            const retry = setTimeout(() => {
              retries.delete(retry);
              attempt();
            }, retryMs);
            retries.add(retry);
            retryMs = Math.min(retryMs * 2, MAX_CHAT_RETRY_MS);
          },
        );
      };
      attempt();
    };
  }

  function welcome(socket: WebSocket, client: ModuleClient) {
    active?.socket.close(CLOSE_REPLACED);
    active = { socket, client };
    send(socket, { type: 'welcome', protocol: PROTOCOL_VERSION });
    const pong = heartbeat(socket);
    const take = taker(socket);
    for (const { command, game } of pending.values()) sendCommand(command, game);
    onConnect(client);

    socket.on('message', (data: Buffer) => {
      const parsed = parseModuleMessage(data.toString());
      if (!parsed.ok) return log(`Ignored a message from the module: ${parsed.error}`);
      const { message } = parsed;
      switch (message.type) {
        case 'pong':
          return pong(message.seq, message.foundryConnected);
        case 'command-result':
          return pending.get(message.id)?.settle(message);
        case 'chat':
          return take(message.messageId, () => onChat(message, client));
        case 'roll-result':
          return take(message.messageId, () => onRoll(message, client));
        case 'action':
          return take(message.messageId, () => onAction(message, client));
        case 'fight':
          return onFight(message.fight, client);
        case 'settings':
          return onSettings({ quietSeconds: message.quietSeconds, ...(message.companions && { companions: message.companions }) }, client);
        default:
          log(`Ignored an unexpected ${message.type} from the module`);
      }
    });
  }

  const server = new WebSocketServer({ host, port, maxPayload: MAX_PAYLOAD_BYTES });
  server.on('connection', (socket) => {
    const tooLate = setTimeout(() => socket.terminate(), timing.helloMs);
    socket.on('error', (error) => log(`Connection error: ${error.message}`));
    socket.on('close', () => {
      clearTimeout(tooLate);
      if (socket !== active?.socket) return;
      active = null;
      log('The module disconnected');
    });
    socket.once('message', (data: Buffer) => {
      clearTimeout(tooLate);
      const refuse = (reason: 'bad-token' | 'protocol-mismatch') => {
        log(`Refused a connection: ${reason}`);
        send(socket, { type: 'refused', protocol: PROTOCOL_VERSION, reason });
        socket.close();
      };
      const parsed = parseModuleMessage(data.toString());
      if (!parsed.ok || parsed.message.type !== 'hello') {
        log(`Closed a connection that did not start with a hello${parsed.ok ? '' : `: ${parsed.error}`}`);
        socket.close();
        return;
      }
      const { token: given, protocol, worldId, userId, versions } = parsed.message;
      if (!sameToken(given, token)) return refuse('bad-token');
      if (protocol !== PROTOCOL_VERSION) {
        blocked =
          `The module in Foundry (protocol ${protocol}) does not match this service (protocol ${PROTOCOL_VERSION}). ` +
          'Run npm run module:install, then start the service again.';
        return refuse('protocol-mismatch');
      }
      log(`The module connected from world ${worldId} (Foundry ${versions.foundry}, dnd5e ${versions.system})`);
      welcome(socket, { worldId, userId });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const { address, port: actualPort } = server.address() as AddressInfo;

  return {
    address,
    port: actualPort,
    lastHealthyAt: () => healthyAt,
    blocked: () => blocked,
    execute(command, game) {
      const running = pending.get(command.id);
      if (running) return running.result;
      const { promise, resolve, reject } = Promise.withResolvers<CommandResult>();
      const settle = (result: CommandResult | Error) => {
        clearTimeout(timer);
        pending.delete(command.id);
        if (result instanceof Error) reject(result);
        else resolve(result);
      };
      const timer = setTimeout(
        () => settle(new Error(`No answer to command ${command.id} (${command.name}) in time`)),
        timing.commandMs,
      );
      pending.set(command.id, { command, game, result: promise, settle });
      sendCommand(command, game);
      return promise;
    },
    close() {
      for (const { settle } of [...pending.values()]) settle(new Error('The bridge closed'));
      for (const socket of server.clients) socket.terminate();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
