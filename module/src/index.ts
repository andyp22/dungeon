import { PROTOCOL_VERSION } from '@dungeon/shared';
import { MODULE_ID } from './id';

Hooks.once('init', () => {
  console.log(`${MODULE_ID} | ready, protocol ${PROTOCOL_VERSION}`);
});
