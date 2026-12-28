import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOCOL_VERSION, type ServiceMessage } from '@dungeon/shared';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { loadTestDatabaseUrl } from '../src/config';
import { CANNED } from '../src/dm/providers/fake';
import { startService } from '../src/service';
import { openEmptyTestDatabase } from './database';

const TOKEN = '0123456789abcdef0123456789abcdef';
const DM = 'dmUser0000000001';
const profileDir = mkdtempSync(join(tmpdir(), 'dungeon-service-'));
const log = vi.fn<(line: string) => void>();
let sockets: WebSocket[] = [];

/** The whole service with the fake DM. Nothing listens at the Foundry address, so nobody signs in. */
const start = () =>
  startService(
    {
      databaseUrl: loadTestDatabaseUrl(process.env),
      gm: { provider: 'fake', model: 'none', planModel: 'none', apiKey: undefined },
      foundry: { url: 'http://127.0.0.1:9', user: 'DM', password: 'x' },
      maps: { foundryData: undefined },
      bridge: { host: '127.0.0.1', port: 0, token: TOKEN },
    },
    { profileDir, log },
  );

/** Stands in for the module. */
async function connect() {
  const port = /Listening on 127\.0\.0\.1:(\d+)/.exec(log.mock.calls.map(([line]) => line).findLast((line) => line.includes('Listening')) ?? '')?.[1];
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  sockets.push(socket);
  const received: ServiceMessage[] = [];
  socket.on('message', (data) => received.push(JSON.parse((data as Buffer).toString()) as ServiceMessage));
  await new Promise((resolve) => socket.on('open', resolve));
  const send = (message: object) => socket.send(JSON.stringify(message));
  send({ type: 'hello', protocol: PROTOCOL_VERSION, token: TOKEN, worldId: 'w', userId: DM, versions: { foundry: '13.351', system: '5.2.5', module: '0.1.0' } });
  const command = () =>
    vi.waitFor(() => {
      const found = received.find(({ type }) => type === 'command');
      if (!found) throw new Error('no command yet');
      return found;
    }, { timeout: 5_000 });
  return { send, received, command };
}

beforeAll(async () => (await openEmptyTestDatabase()).close());
afterAll(() => {
  for (const socket of sockets) socket.terminate();
  sockets = [];
  rmSync(profileDir, { recursive: true, force: true });
});

it('answers chat, and goes on with the same reply after a restart', async () => {
  const first = await start();
  const module = await connect();
  module.send({
    type: 'chat',
    messageId: 'message000000001',
    author: { userId: 'player0000000001', name: 'Ann', isGm: false },
    speaker: { alias: 'Ann', actor: null },
    content: 'Hello',
    whisperTo: [DM],
  });
  const command = await module.command();
  expect(module.received).toContainEqual({ type: 'chat-received', messageId: 'message000000001' });
  expect(command).toMatchObject({ name: 'post_chat', args: { text: CANNED, to: ['player0000000001'] } });
  await first.stop();

  const second = await start();
  expect(await (await connect()).command()).toEqual(command);
  await second.stop();
});
