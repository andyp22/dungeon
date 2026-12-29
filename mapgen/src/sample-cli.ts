// Usage: npm run maps:sample [-- <seed>]
// Draws made-up dungeons, which are no part of any campaign, to judge the look of the generator by.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draw } from './draw';
import { layOut } from './layout';
import { dungeonSchema } from './spec';

const SAMPLES = {
  'sample-1-crypt': {
    rooms: [
      { key: 'entry', size: 'medium', contents: ['stairs', 'rubble'], light: 'torches' },
      { key: 'hall', size: 'large', contents: ['pillars'], light: 'torches' },
      { key: 'guard', size: 'small', contents: ['table', 'crates'] },
      { key: 'shrine', size: 'medium', shape: 'round', contents: ['altar'], light: 'torches' },
      { key: 'vault', size: 'small', contents: ['chest'] },
    ],
    links: [
      { from: 'entry', to: 'hall' },
      { from: 'hall', to: 'guard' },
      { from: 'hall', to: 'shrine', kind: 'open' },
      { from: 'shrine', to: 'vault', kind: 'secret' },
    ],
    entrance: 'entry',
  },
  'sample-2-cistern': {
    rooms: [
      { key: 'gate', size: 'small', contents: ['stairs'] },
      { key: 'cistern', size: 'huge', shape: 'round', contents: ['water'] },
      { key: 'store', size: 'medium', contents: ['crates', 'rubble'] },
      { key: 'post', size: 'medium', contents: ['table', 'chest'], light: 'torches' },
    ],
    links: [
      { from: 'gate', to: 'cistern', kind: 'open' },
      { from: 'cistern', to: 'store' },
      { from: 'cistern', to: 'post', kind: 'locked' },
      { from: 'post', to: 'store' },
    ],
    entrance: 'gate',
  },
  'sample-3-small': {
    rooms: [
      { key: 'cell', size: 'medium', contents: ['rubble'], light: 'torches' },
      { key: 'den', size: 'large', contents: ['pillars', 'water', 'chest'] },
    ],
    links: [{ from: 'cell', to: 'den' }],
    entrance: 'cell',
  },
};

const seed = process.argv[2] ?? 'sample';
const folder = fileURLToPath(new URL('../../data/samples', import.meta.url));
await mkdir(folder, { recursive: true });
for (const [name, spec] of Object.entries(SAMPLES)) {
  const layout = layOut(dungeonSchema.parse(spec), `${seed}/${name}`);
  const path = join(folder, `${name}.webp`);
  await writeFile(path, (await draw(layout, `${seed}/${name}`)).image);
  console.log(`${path}: ${layout.columns} x ${layout.rows} squares`);
}
