import { describe, expect, it } from 'vitest';
import { layOut } from './layout';
import { dungeonSchema } from './spec';
import { summarise } from './summary';

const spec = dungeonSchema.parse({
  rooms: [{ key: 'hall', size: 'large', contents: ['pillars'] }, { key: 'vault', size: 'small', shape: 'round', light: 'dark' }, { key: 'cell', size: 'small' }],
  links: [{ from: 'hall', to: 'vault', kind: 'locked' }, { from: 'hall', to: 'cell', kind: 'open' }],
  entrance: 'hall',
});
const layout = layOut(spec, 'summary');
const summary = summarise(spec, layout);

describe('what the DM is told of a layout', () => {
  it('is its size and start, and each room with where it is and a free square in its middle', () => {
    expect(summary.size).toBe(`${layout.columns} x ${layout.rows}`);
    expect(summary.start).toEqual(layout.start);
    expect(summary.rooms.map(({ key }) => key)).toEqual(['hall', 'vault', 'cell']);
    expect(summary.rooms[0]).toMatchObject({ contents: ['pillars'], light: 'torches', entrance: true });
    for (const [i, room] of summary.rooms.entries()) {
      const placed = layout.rooms[i];
      expect(placed?.squares).toContainEqual(room.middle);
      expect(room.from).toEqual({ col: placed?.col, row: placed?.row });
      expect(room.to).toEqual({ col: (placed?.col ?? 0) + (placed?.width ?? 0) - 1, row: (placed?.row ?? 0) + (placed?.height ?? 0) - 1 });
      for (const prop of layout.props) expect(prop.col === room.middle.col && prop.row === room.middle.row).toBe(false);
    }
  });

  it('is what each room holds, and not what was asked for and found no place', () => {
    const asked = dungeonSchema.parse({ rooms: [{ key: 'a', size: 'small', contents: ['pillars', 'chest', 'crates', 'rubble', 'water', 'table', 'altar', 'stairs'].slice(0, 6) }], links: [], entrance: 'a' });
    let left = 0;
    for (let i = 0; i < 40; i++) {
      const made = layOut(asked, `told-${i}`);
      const there = new Set(made.props.map(({ kind }) => ({ pillar: 'pillars', crate: 'crates' })[kind as 'pillar' | 'crate'] ?? kind));
      const told = summarise(asked, made).rooms[0]?.contents ?? [];
      expect(new Set(told)).toEqual(there);
      left += 6 - told.length;
    }
    expect(left).toBeGreaterThan(0);
  });

  it('is which rooms open into each other without a door', () => {
    expect(summary.openings).toEqual([['hall', 'cell']]);
  });

  it('is each door, with the rooms it is between and the squares on its two sides', () => {
    expect(summary.doors).toHaveLength(layout.doors.length);
    const [door] = summary.doors;
    expect(door).toMatchObject({ between: ['hall', 'vault'], kind: 'locked' });
    const [a, b] = door?.at ?? [];
    expect(Math.abs((a?.col ?? 0) - (b?.col ?? 0)) + Math.abs((a?.row ?? 0) - (b?.row ?? 0))).toBe(1);
  });
});
