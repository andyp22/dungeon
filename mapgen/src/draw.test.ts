import { createCanvas, loadImage } from '@napi-rs/canvas';
import { beforeAll, describe, expect, it } from 'vitest';
import { PIXELS, draw } from './draw';
import { type Layout, type Segment, layOut } from './layout';
import { dungeonSchema } from './spec';

const spec = dungeonSchema.parse({
  rooms: [
    { key: 'a', size: 'medium', contents: ['pillars', 'stairs', 'water'], light: 'torches' },
    { key: 'b', size: 'small', contents: ['table', 'chest', 'crates'] },
    { key: 'c', size: 'small', shape: 'round', contents: ['altar', 'rubble'] },
  ],
  links: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c', kind: 'secret' }],
  entrance: 'a',
});
const layout = layOut(spec, 'draw');

/** The same map with its doors of one kind made into another. */
const changed = (from: Segment['kind'], to: Segment['kind']): Layout => {
  const change = <Each extends Segment>(segment: Each): Each => (segment.kind === from ? { ...segment, kind: to } : segment);
  return { ...layout, walls: layout.walls.map(change), doors: layout.doors.map(change).filter(({ kind }) => kind !== 'wall') };
};

describe('the picture of a layout', () => {
  let picture: Awaited<ReturnType<typeof draw>>;
  beforeAll(async () => {
    picture = await draw(layout, 'draw');
  });

  it('is a WebP picture of 100 pixels a square', async () => {
    expect(PIXELS).toBe(100);
    expect(picture.image.subarray(8, 12).toString('latin1')).toBe('WEBP');
    const image = await loadImage(picture.image);
    expect([image.width, image.height]).toEqual([layout.columns * PIXELS, layout.rows * PIXELS]);
  });

  it('is the same for the same layout and seed', async () => {
    expect((await draw(layout, 'draw')).image.equals(picture.image)).toBe(true);
    expect((await draw(layout, 'other')).image.equals(picture.image)).toBe(false);
  });

  it('has floor that is lighter than the rock around it', async () => {
    const image = await loadImage(picture.image);
    const context = createCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    const brightness = (col: number, row: number) => {
      const { data } = context.getImageData(col * PIXELS + 25, row * PIXELS + 25, 50, 50);
      return data.reduce((sum, value, i) => (i % 4 === 3 ? sum : sum + value), 0) / (50 * 50 * 3);
    };
    const { col, row } = layout.start;
    expect(brightness(col, row)).toBeGreaterThan(brightness(0, 0) + 30);
  });

  it('does not show a secret door', async () => {
    expect(layout.doors.some(({ kind }) => kind === 'secret')).toBe(true);
    expect((await draw(changed('secret', 'wall'), 'draw')).image.equals(picture.image)).toBe(true);
  });

  it('does not show that a door is locked', async () => {
    expect((await draw(changed('door', 'locked'), 'draw')).image.equals(picture.image)).toBe(true);
  });

  it('shows a door', async () => {
    expect((await draw(changed('door', 'wall'), 'draw')).image.equals(picture.image)).toBe(false);
  });
});
