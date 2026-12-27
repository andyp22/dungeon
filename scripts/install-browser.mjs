// Downloads the Chromium the keeper uses into node_modules, not into the user's home folder.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const { status, error } = spawnSync(process.execPath, [resolve('node_modules/playwright/cli.js'), 'install', '--no-shell', 'chromium'], {
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: '0' },
  stdio: 'inherit',
});
if (error) throw error;
process.exit(status ?? 1);
