// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { withoutSecrets } from './sheets';

const secret = '<section class="secret revealed-no" id="secret-1">He is the TRAITOR.</section>';
const actor = () => ({
  name: 'Priest', type: 'npc', img: 'priest.webp',
  flags: { 'some-adventure': { notes: 'TRAITOR' }, dnd5e: { x: 1 } },
  system: {
    attributes: { ac: { flat: 13 } },
    details: { biography: { value: `<p>TRAITOR</p>`, public: 'TRAITOR' }, ideal: 'TRAITOR', bond: 'TRAITOR', flaw: 'TRAITOR', trait: 'TRAITOR', appearance: 'TRAITOR', cr: 2, alignment: 'Neutral' },
  },
  prototypeToken: { name: 'TRAITOR', texture: { src: 'a.webp' }, flags: { x: 'TRAITOR' } },
  effects: [{ name: 'Blessed', changes: [{ key: 'a' }], description: 'TRAITOR', flags: { x: 'TRAITOR', dnd5e: { type: 'y' } } }],
  items: [
    { name: 'Mace', type: 'weapon', flags: { x: 'TRAITOR', dnd5e: { riders: 1 } }, system: { description: { value: `<p>Heavy.</p>${secret}`, chat: `Bonk${secret}` }, identified: true }, effects: [{ name: 'Glow', description: 'TRAITOR' }] },
    { name: 'Ring of the TRAITOR', type: 'equipment', system: { identified: false, unidentified: { name: 'Plain ring', description: '<p>Shiny.</p>' }, description: { value: 'TRAITOR', chat: 'TRAITOR' } } },
    { name: 'Odd', type: 'loot', system: {} },
  ],
});

it('takes the writing for the Game Master off a sheet that others may see, and keeps the rules', () => {
  const given = actor();
  const clean = withoutSecrets(given);
  expect(JSON.stringify(clean)).not.toContain('TRAITOR');
  expect(clean).toMatchObject({
    name: 'Priest', img: 'priest.webp', flags: { dnd5e: { x: 1 } },
    system: { attributes: { ac: { flat: 13 } }, details: { biography: { value: '', public: '' }, ideal: '', cr: 2, alignment: 'Neutral' } },
    prototypeToken: { texture: { src: 'a.webp' }, name: 'Priest' },
    effects: [{ name: 'Blessed', changes: [{ key: 'a' }], flags: { dnd5e: { type: 'y' } } }],
    items: [{ name: 'Mace', flags: { dnd5e: { riders: 1 } }, system: { description: { value: '<p>Heavy.</p>', chat: 'Bonk' } } }, { name: 'Plain ring' }, { name: 'Odd' }],
  });
  // What it was given is the compendium's own.
  expect(given).toEqual(actor());
});

it('works for a sheet with nothing on it', () => {
  expect(withoutSecrets({ name: 'X' })).toMatchObject({ name: 'X', flags: {} });
});
