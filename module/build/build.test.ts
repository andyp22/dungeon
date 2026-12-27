import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';

type Output = Extract<Awaited<ReturnType<typeof build>>, unknown[]>[number]['output'];

let output: Output;
beforeAll(async () => {
  const result = await build({
    configFile: fileURLToPath(new URL('vite.config.ts', import.meta.url)),
    logLevel: 'silent',
    build: { write: false },
  });
  if (!Array.isArray(result) || !result[0]) throw new Error('expected one bundle');
  output = result[0].output;
}, 60_000);

const manifest = () => {
  const file = output.find(({ fileName }) => fileName === 'module.json');
  if (file?.type !== 'asset') throw new Error('no module.json in the build');
  return JSON.parse(String(file.source)) as { esmodules: string[] };
};

describe('the built module', () => {
  it('has a manifest for Foundry 13 and dnd5e 5', () => {
    expect(manifest()).toMatchObject({
      id: 'claude-dungeon-master',
      title: 'Claude Dungeon Master',
      version: '0.1.0',
      compatibility: { minimum: '13', verified: '13.351', maximum: '13' },
      relationships: {
        systems: [{ id: 'dnd5e', type: 'system', compatibility: { minimum: '5.2.5', verified: '5.2.5' } }],
      },
    });
  });

  it('contains every script the manifest names, with nothing left to import', () => {
    const { esmodules } = manifest();
    expect(esmodules).toHaveLength(1);
    for (const name of esmodules) {
      const chunk = output.find(({ fileName }) => fileName === name);
      if (chunk?.type !== 'chunk') throw new Error(`${name} is not in the build`);
      expect(chunk.isEntry).toBe(true);
      expect([...chunk.imports, ...chunk.dynamicImports]).toEqual([]);
      expect(chunk.code).toContain('Hooks.once');
    }
  });
});
