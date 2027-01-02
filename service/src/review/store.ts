/** What the database keeps for the world in which maps are checked. It is a game like any other, so every query names its world and user. */
import { and, eq } from 'drizzle-orm';
import { adventureStore } from '../db/adventures';
import type { ModuleClient } from '../bridge/server';
import type { Database } from '../db/client';
import { campaigns, mapFiles } from '../db/schema';
import { nameKey } from '../dm/plan';
import type { NumberedMap } from './review';

export function reviewStore(db: Database, { worldId, userId }: ModuleClient) {
  const mine = (table: typeof campaigns | typeof mapFiles) => and(eq(table.worldId, worldId), eq(table.userId, userId));
  return {
    /** The maps of that adventure by their number. Nothing if none of that name was imported. */
    async mapsOf(name: string): Promise<Map<number, NumberedMap> | undefined> {
      const store = adventureStore(db);
      const adventure = await store.find(name);
      if (adventure === undefined) return undefined;
      const numbers = await store.numbers(adventure);
      const sameAs = new Map([...(await store.prepared(adventure))].flatMap(([hash, { also }]) => also.map((version) => [version, numbers.get(hash)!] as const)));
      return new Map((await store.maps(adventure)).map((row) => {
        const same = sameAs.get(row.hash);
        return [numbers.get(row.hash)!, { ...row, ...(same !== undefined && { sameAs: same }) }];
      }));
    },

    /** A game reaches the maps of an adventure only through a campaign of its own. */
    async begin(name: string): Promise<void> {
      const agreement = { setting: 'none', play: 'none', leaveOut: 'nothing', length: 'none', character: 'none', companions: 'none' };
      await db.insert(campaigns).values({ worldId, userId, agreement, book: nameKey(name) });
    },

    /** The names of its copies in Foundry's data folder. */
    files: async (): Promise<string[]> => (await db.select({ file: mapFiles.file }).from(mapFiles).where(mine(mapFiles))).map(({ file }) => file),

    async forget(): Promise<void> {
      await db.delete(mapFiles).where(mine(mapFiles));
      await db.delete(campaigns).where(mine(campaigns));
    },
  };
}
