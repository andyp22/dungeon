import { type MapWall, mapSceneSchema } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { layOut } from './layout';
import { toScene } from './scene';
import { dungeonSchema } from './spec';

const layout = layOut(
  dungeonSchema.parse({
    rooms: [
      { key: 'a', size: 'large', contents: ['pillars'], light: 'torches' },
      { key: 'b', size: 'small', light: 'dark' },
      { key: 'c', size: 'small', light: 'dark' },
      { key: 'd', size: 'small', light: 'dark' },
    ],
    links: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c', kind: 'secret' }, { from: 'a', to: 'd', kind: 'locked' }],
    entrance: 'a',
  }),
  'scene',
);
const scene = toScene(layout);
const kindOf = (wall: MapWall) => ('kind' in wall ? wall.kind : undefined);
const pillars = layout.props.filter(({ kind }) => kind === 'pillar');

describe('the scene of a layout', () => {
  it('is one that a map can be', () => {
    expect(mapSceneSchema.parse({ file: `${'0'.repeat(32)}.webp`, ...scene })).toBeTruthy();
    expect(scene).toMatchObject({ width: layout.columns * 100, height: layout.rows * 100, gridSize: 100, start: layout.start });
  });

  it('is dark but for its torches', () => {
    expect(scene.lit).toBe(false);
    expect(scene.lights).toHaveLength(layout.torches.length);
    for (const [i, { col, row }] of layout.torches.entries()) {
      const light = scene.lights[i];
      expect(Math.floor((light?.x ?? 0) / 100)).toBe(col);
      expect(Math.floor((light?.y ?? 0) / 100)).toBe(row);
      expect(light).toMatchObject({ range: 8 });
    }
  });

  it('has the walls and doors of the layout in pixels', () => {
    const lines = scene.walls.map((wall) => `${kindOf(wall)} ${wall.c.join()}`);
    for (const { c, kind } of layout.walls) expect(lines).toContain(`${kind} ${c.map((value) => value * 100).join()}`);
    expect(new Set(scene.walls.map(kindOf))).toEqual(new Set(['wall', 'door', 'secret', 'locked']));
  });

  it('closes each pillar in with walls inside its square', () => {
    expect(pillars.length).toBeGreaterThan(0);
    expect(scene.walls).toHaveLength(layout.walls.length + pillars.length * 8);
    for (const { col, row } of pillars) {
      const inside = scene.walls.filter(({ c: [x1, y1, x2, y2] }) =>
        [x1, x2].every((x) => x > col * 100 && x < (col + 1) * 100) && [y1, y2].every((y) => y > row * 100 && y < (row + 1) * 100));
      expect(inside).toHaveLength(8);
      // Closed: every corner is where one side ends and the next begins.
      const corners = inside.flatMap(({ c: [x1, y1, x2, y2] }) => [`${x1},${y1}`, `${x2},${y2}`]);
      for (const corner of corners) expect(corners.filter((other) => other === corner)).toHaveLength(2);
    }
  });
});
