import { MODULE_ID } from '../../shared/src/module-id.ts';

/** The manifest Foundry reads (fields checked against 13.351). `script` is the built entry file. */
export const manifest = (version: string, script: string) => ({
  id: MODULE_ID,
  title: 'Claude Dungeon Master',
  description: 'Lets Claude run a D&D 5e (2014 rules) game as the Dungeon Master.',
  version,
  // dnd5e 6 needs Foundry 14, and upgrading would migrate existing worlds.
  compatibility: { minimum: '13', verified: '13.351', maximum: '13' },
  esmodules: [script],
  relationships: {
    systems: [{ id: 'dnd5e', type: 'system', compatibility: { minimum: '5.2.5', verified: '5.2.5' } }],
  },
});
