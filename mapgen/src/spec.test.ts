import { describe, expect, it } from 'vitest';
import { dungeonSchema } from './spec';

const room = (key: string) => ({ key, size: 'medium' });
const dungeon = (changes: object = {}) => ({ rooms: [room('a'), room('b')], links: [{ from: 'a', to: 'b' }], entrance: 'a', ...changes });

describe('a description of a dungeon', () => {
  it('has plain defaults', () => {
    expect(dungeonSchema.parse(dungeon())).toEqual({
      rooms: [
        { key: 'a', size: 'medium', shape: 'rectangle', contents: [], light: 'torches' },
        { key: 'b', size: 'medium', shape: 'rectangle', contents: [], light: 'torches' },
      ],
      links: [{ from: 'a', to: 'b', kind: 'door' }],
      entrance: 'a',
    });
  });

  it.each<[string, object, RegExp]>([
    ['two rooms of one key', { rooms: [room('a'), room('a')], links: [] }, /key/],
    ['a link to no room', { links: [{ from: 'a', to: 'c' }] }, /no room "c"/],
    ['a link of a room to itself', { links: [{ from: 'a', to: 'a' }] }, /itself/],
    ['two links between the same rooms', { links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] }, /twice/],
    ['an entrance that is no room', { entrance: 'c' }, /no room "c"/],
    ['a room that cannot be reached', { rooms: [room('a'), room('b'), room('c')] }, /"c" cannot be reached/],
    ['words of its own', { title: 'The crypt' }, /title/],
    ['more than 20 rooms', { rooms: Array.from({ length: 21 }, (_, i) => room(`r${i}`)) }, /20/],
  ])('refuses %s', (_, changes, why) => {
    const parsed = dungeonSchema.safeParse(dungeon(changes));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map(({ path, message }) => `${path.join('.')} ${message}`).join('\n')).toMatch(why);
  });
});
