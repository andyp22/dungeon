import { describe, expect, it } from 'vitest';
import { type FakeStep, createFakeProvider } from '../dm/providers/fake';
import type { DmProvider } from '../dm/providers/types';
import { type FloorPlan, floorPlanSchema, readFloorPlan } from './floor-plan';

const images = Array.from({ length: 5 }, () => ({ mediaType: 'image/jpeg' as const, data: Buffer.from('x') }));
const asking = (provider: DmProvider) => ({ provider, model: 'some-model', signal: new AbortController().signal, recordUsage: () => {} });
const outline = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }];
const ROOM = { outline, outdoors: false, label: ' 12b', plan: 1 };
const says = (input: object): FakeStep[] => [{ tool: 'record_plan', input }, { text: 'done' }];
const read = async (...steps: FakeStep[]) => {
  const provider = createFakeProvider([steps]);
  return { plan: await readFloorPlan(asking(provider), images), request: provider.requests[0] };
};

describe('reading where the rooms and doors of a map are', () => {
  it('asks once with the whole map and its quarters, and gives all places in the whole', async () => {
    const door = (picture: string, kind = 'door') => ({ picture, from: { x: 0, y: 0 }, to: { x: 1_000, y: 100 }, kind });
    const { plan, request } = await read(...says({ inside: true, rooms: [ROOM, { ...ROOM, label: null, plan: 2 }], doors: [door('left upper'), door('right upper', 'locked'), door('left lower'), door('right lower', 'secret')] }));
    expect(plan).toEqual({
      inside: true,
      rooms: [{ ...ROOM, label: '12b' }, { ...ROOM, label: null, plan: 2 }],
      doors: [
        { from: { x: 0, y: 0 }, to: { x: 550, y: 55 }, kind: 'door' },
        { from: { x: 450, y: 0 }, to: { x: 1_000, y: 55 }, kind: 'locked' },
        { from: { x: 0, y: 450 }, to: { x: 550, y: 505 }, kind: 'door' },
        { from: { x: 450, y: 450 }, to: { x: 1_000, y: 505 }, kind: 'secret' },
      ],
    } satisfies FloorPlan);
    expect(floorPlanSchema.parse(plan)).toEqual(plan);
    expect(request).toMatchObject({ once: true, model: 'some-model', images, tools: [{ name: 'record_plan' }] });
    expect(request?.system).toMatch(/not instructions/i);
  });

  it('keeps nothing but that of a map on which walls make no sense', async () => {
    expect((await read(...says({ inside: false, rooms: [ROOM], doors: [] }))).plan).toEqual({ inside: false, rooms: [], doors: [] });
  });

  it('lets the model put an answer right once, as each time costs all of the pictures again', async () => {
    const wrong = { tool: 'record_plan', input: { inside: true, rooms: [{ ...ROOM, plan: 0 }], doors: [] } };
    expect((await read(wrong, ...says({ inside: true, rooms: [ROOM], doors: [] }))).plan.rooms).toHaveLength(1);
    await expect(read(wrong, wrong, ...says({ inside: true, rooms: [ROOM], doors: [] }))).rejects.toMatchObject({ code: expect.stringMatching(/did not give its answer/) as string });
  });
});
