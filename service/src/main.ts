import { fileURLToPath } from 'node:url';
import { loadConfig } from './config';
import { startService } from './service';

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

const service = await startService(loadConfig(process.env), {
  profileDir: fileURLToPath(new URL('../../data/keeper', import.meta.url)),
  // Until there is a DM to answer, chat is only counted. The text can be a whisper, so it is not logged.
  onChat: ({ author, whisperTo, content }) => {
    log(`${whisperTo.length ? 'Whisper' : 'Chat'} from ${author.name}: ${content.length} characters`);
    return Promise.resolve();
  },
  log,
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    log('Stopping');
    void service.stop();
  });
}
