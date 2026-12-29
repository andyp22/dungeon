/** What Foundry's scene of a layout is made of: the same walls, doors and torches that were drawn. */
import type { MapScene } from '@dungeon/shared';
import { PIXELS } from './draw';
import type { Layout, Prop, Torch } from './layout';

/** A little more than the pillar as drawn, in pixels. */
const PILLAR = 34;
/** How far a torch stands from its wall, as drawn. */
const BRACKET = 24;
/** In squares: 20 feet of bright light and 20 more of dim, as a torch gives. */
const TORCH = { range: 8, color: '#ff9c3a', alpha: 0.25 };

/** Eight walls around a pillar, within its square, so that it blocks sight and nobody is put on it. */
function around({ col, row }: Prop): MapScene['walls'] {
  const corner = (i: number): [number, number] => {
    const angle = ((i + 0.5) / 8) * Math.PI * 2;
    return [Math.round((col + 0.5) * PIXELS + Math.cos(angle) * PILLAR), Math.round((row + 0.5) * PIXELS + Math.sin(angle) * PILLAR)];
  };
  return Array.from({ length: 8 }, (_, i) => ({ c: [...corner(i), ...corner((i + 1) % 8)] as [number, number, number, number], kind: 'wall' as const }));
}

function light({ col, row, side }: Torch): MapScene['lights'][number] {
  const [dx, dy] = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }[side] as [number, number];
  const reach = PIXELS / 2 - BRACKET;
  return { x: col * PIXELS + PIXELS / 2 + dx * reach, y: row * PIXELS + PIXELS / 2 + dy * reach, ...TORCH };
}

/** The scene without the name of the copy of its picture, which it does not have yet. */
export function toScene({ columns, rows, walls, props, torches, start }: Layout): Omit<MapScene, 'file'> {
  return {
    width: columns * PIXELS,
    height: rows * PIXELS,
    gridSize: PIXELS,
    walls: [
      ...walls.map(({ c, kind }) => ({ c: c.map((value) => value * PIXELS) as [number, number, number, number], kind })),
      ...props.filter(({ kind }) => kind === 'pillar').flatMap(around),
    ],
    lights: torches.map(light),
    lit: false,
    start,
  };
}
