import { describe, expect, it } from 'vitest';
import type { Carried } from '../adventure/walls';
import { wallsOfBook } from './book-walls';

const WALLS: Carried = {
  lines: [[8, 0, 2, 0], [2, 0, 2, 6.013], [2, 6.013, 8, 6], [8, 6, 8, 0], [5, 5, 5.001, 5.001]],
  doors: [{ c: [4, 0, 3, 0], kind: 'locked' }, { c: [5, 6, 6, 6], kind: 'door' }],
  secrets: [{ open: [[8, 3, 8, 2], [9, 2, 9, 3]], add: [[8, 2, 8.5, 2], [8.5, 2, 9, 2], [8, 3, 8.5, 3], [8.5, 3, 9, 3], [8, 2, 8.001, 2]], door: [8.5, 3, 8.5, 2] }],
  rooms: [{ label: '4', at: { col: 5, row: 2 } }],
};

describe('the walls of a map of a book', () => {
  it('are in pixels of the scene, and lie are the same whether or not there are secret doors', () => {
    const { walls } = wallsOfBook(WALLS, 50);
    expect(walls).toEqual([
      { c: [100, 0, 100, 301], kind: 'wall' },
      { c: [100, 0, 400, 0], kind: 'wall' },
      { c: [100, 301, 400, 300], kind: 'wall' },
      { c: [150, 0, 200, 0], kind: 'locked' },
      { c: [250, 300, 300, 300], kind: 'door' },
      { c: [400, 0, 400, 300], kind: 'wall' },
    ]);
    expect(wallsOfBook({ ...WALLS, secrets: [] }, 50).walls).toEqual(walls);
  });

  it('keep for the DM alone what to do to them for each secret door, and where the numbered rooms are', () => {
    expect(wallsOfBook(WALLS, 50).known).toEqual({ secretDoors: [{
      open: [[400, 100, 400, 150], [450, 100, 450, 150]], add: [[400, 100, 425, 100], [425, 100, 450, 100], [400, 150, 425, 150], [425, 150, 450, 150]], door: [425, 100, 425, 150], at: { col: 8, row: 2 },
    }], unmarkedWays: [], rooms: [{ label: '4', middle: { col: 5, row: 2 } }] });
  });

  it('keep the ways that the map does not show in the same way, with the rooms that they join', () => {
    const { secrets: [way] } = WALLS;
    const { walls, known } = wallsOfBook({ ...WALLS, secrets: [], ways: [{ ...way!, between: ['4'] }] }, 50);
    expect(walls).toEqual(wallsOfBook(WALLS, 50).walls);
    expect(known.secretDoors).toEqual([]);
    expect(known.unmarkedWays).toEqual([{ ...wallsOfBook(WALLS, 50).known.secretDoors[0], between: ['4'] }]);
  });

  it('have no wall where a door is, as that would stay when it is opened', () => {
    const { walls } = wallsOfBook({ ...WALLS, lines: [[4, 0, 3, 0], [3, 0, 4, 0], [0, 0, 1, 0], [1, 0, 0, 0]] }, 50);
    expect(walls.filter((wall) => 'kind' in wall && wall.kind === 'wall')).toEqual([{ c: [0, 0, 50, 0], kind: 'wall' }]);
  });
});
