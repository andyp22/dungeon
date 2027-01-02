import { fileURLToPath } from 'node:url';
import { loadConfig } from './config';
import { startService } from './service';

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

async function main() {
  const service = await startService(loadConfig(process.env), {
    profileDir: fileURLToPath(new URL('../../data/keeper', import.meta.url)),
    mapsDir: fileURLToPath(new URL('../../data/maps', import.meta.url)),
    paintedDir: fileURLToPath(new URL('../../art/maps', import.meta.url)),
    adventuresDir: fileURLToPath(new URL('../../data/adventures', import.meta.url)),
    tilesDir: fileURLToPath(new URL('../../data/prepared-maps/files', import.meta.url)),
    log,
  });
  let asked = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      log('Stopping');
      asked = true;
      void service.stop();
    });
  }
  await service.stopped;
  if (!asked) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
