/** What the DM says of a dungeon: which rooms there are and how they are joined. Code decides where. */
import { z } from 'zod';

export const DUNGEON_LIMITS = { rooms: 20, links: 40, contents: 6, squares: 40 } as const;

export const ROOM_SIZES = ['small', 'medium', 'large', 'huge'] as const;
export const CONTENTS = ['pillars', 'rubble', 'water', 'stairs', 'table', 'altar', 'chest', 'crates'] as const;
export const LINK_KINDS = ['open', 'door', 'locked', 'secret'] as const;

const roomKey = z.string().regex(/^[a-z0-9_-]{1,30}$/).describe('A short key of your own, such as guard or r1. It is not shown');

export const roomSchema = z.strictObject({
  key: roomKey,
  size: z.enum(ROOM_SIZES),
  shape: z.enum(['rectangle', 'round']).default('rectangle'),
  contents: z.array(z.enum(CONTENTS)).max(DUNGEON_LIMITS.contents).default([]),
  /** A dark room is black to those who carry no light and cannot see in the dark, so it is asked for. */
  light: z.enum(['dark', 'torches']).default('torches'),
});

const linkSchema = z.strictObject({
  from: roomKey,
  to: roomKey,
  kind: z.enum(LINK_KINDS).default('door').describe('A door or a lock is at the room given as from. A secret door looks like wall'),
});

export const dungeonSchema = z
  .strictObject({
    rooms: z.array(roomSchema).min(1).max(DUNGEON_LIMITS.rooms),
    links: z.array(linkSchema).max(DUNGEON_LIMITS.links),
    entrance: roomKey.describe('The room the party comes in by'),
  })
  .superRefine(({ rooms, links, entrance }, context) => {
    const problem = (message: string) => context.addIssue({ code: 'custom', message });
    const keys = new Set(rooms.map(({ key }) => key));
    if (keys.size < rooms.length) return problem('two rooms have the same key');
    const unknown = [...links.flatMap(({ from, to }) => [from, to]), entrance].find((key) => !keys.has(key));
    if (unknown !== undefined) return problem(`there is no room "${unknown}"`);
    if (links.some(({ from, to }) => from === to)) return problem('a room is linked to itself');
    if (new Set(links.map(({ from, to }) => [from, to].sort().join(' '))).size < links.length) return problem('two rooms are linked twice');
    const reached = new Set([entrance]);
    for (let before = 0; before < reached.size;) {
      before = reached.size;
      for (const { from, to } of links) {
        if (reached.has(from)) reached.add(to);
        if (reached.has(to)) reached.add(from);
      }
    }
    const lost = rooms.find(({ key }) => !reached.has(key));
    if (lost) problem(`room "${lost.key}" cannot be reached from the entrance`);
  });

export type Dungeon = z.infer<typeof dungeonSchema>;
export type Room = Dungeon['rooms'][number];
export type Link = Dungeon['links'][number];
export type Content = (typeof CONTENTS)[number];
