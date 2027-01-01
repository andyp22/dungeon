import { describe, expect, it } from 'vitest';
import type { PreparedMap } from '../db/store';
import type { PlaceOfMap } from '../prepare/places';
import type { KnownOfMap } from './book-walls';
import { placesNow, placesOf } from './book-places';

/** Rooms of 4 by 4 in a row, by their labels, and a strip below them that is no room. */
const mapOf = (labels: string[]) => {
  const columns = labels.length * 4;
  return { columns, rows: 5, ways: [], rooms: labels.map((label, i) => ({ label, middle: { col: i * 4 + 1, row: 1 }, squares: [0, 1, 2, 3].flatMap((row) => [row * columns + i * 4, 4]) })) };
};
/** A place that begins at a column and a row. */
const place = (columns: number, name: string, col: number, row: number, wide = 1, high = 1): PlaceOfMap => ({ name, squares: Array.from({ length: high }, (_, i) => [(row + i) * columns + col, wide]).flat() });
type Spot = [name: string, col: number, row: number, wide?: number, high?: number];
const placed = (labels: string[], spots: Spot[]) => spots.map((spot) => place(labels.length * 4, ...spot));
const OURS = 'a'.repeat(64);
const pages = (from: number, to: number, file = 'f1') => ({ file, from, to });
const known = (labels: string[], spots: Spot[], book?: ReturnType<typeof pages>): KnownOfMap => ({ secretDoors: [], rooms: [], prepared: { of: 'x', hash: OURS, gridSize: 50, map: mapOf(labels), places: placed(labels, spots), ...(book && { book }) } });
const other = (letter: string, labels: string[], spots: Spot[] = [], book?: ReturnType<typeof pages>, also: string[] = []): PreparedMap => ({ hash: letter.repeat(64), also, known: { secretDoors: [], map: mapOf(labels), places: placed(labels, spots), ...(book && { book }) } });
const idOf = (letter: string) => `book:${letter.repeat(16)}`;

describe('the places of a prepared map', () => {
  it('are told by their names, with their room, a square in the middle and how large they are', () => {
    expect(placesNow(known(['2A', '2B'], [['2a Tables', 1, 1, 3, 2], ['Well', 5, 1], ['Gravel', 1, 4, 3]]), [])).toEqual([
      { name: '2a Tables', room: '2A', at: { col: 2, row: 1 }, size: '3 x 2' },
      { name: 'Well', room: '2B', at: { col: 5, row: 1 } },
      { name: 'Gravel', at: { col: 2, row: 4 }, size: '3 x 1' },
    ]);
  });

  it('have the text of a note, and a square in the room that their name has', () => {
    const of = known(['2A', '2B'], [['2B Hatch', 2, 0, 3]]);
    of.prepared!.places![0]!.text = 'It is stuck.';
    expect(placesNow(of, [])).toEqual([{ name: '2B Hatch', room: '2B', at: { col: 4, row: 0 }, size: '3 x 1', text: 'It is stuck.' }]);
  });

  it('are none on a map without them, or that was taken before they were', () => {
    expect(placesNow({ secretDoors: [], rooms: [] }, [])).toEqual([]);
    const old = known(['1'], []);
    delete old.prepared!.places;
    expect([placesNow(old, []), placesOf(old)({ col: 1, row: 1 })]).toEqual([[], []]);
  });

  it('are where a creature stands, all of them', () => {
    const at = placesOf(known(['2A', '2B'], [['2A Tables', 1, 1, 3, 2], ['2A Fire', 2, 1], ['2A Fire', 1, 1, 2]]));
    // A large creature stands on four squares.
    expect(at({ col: 0, row: 0 }, 2)).toEqual(['2A Tables', '2A Fire']);
    expect([{ col: 2, row: 1 }, { col: 3, row: 2 }, { col: 0, row: 0 }, { col: -1, row: 1 }, { col: 9, row: 0 }].map((square) => at(square))).toEqual([['2A Tables', '2A Fire'], ['2A Tables'], [], [], []]);
  });
});

describe('a place that leads to a room', () => {
  const leads = (of: KnownOfMap, others: PreparedMap[] = []) => placesNow(of, others)[0]!.leadsTo;
  const stairs = (to: string, book?: ReturnType<typeof pages>) => known(['2A', '2B'], [[`2A Stairs to ${to}`, 1, 1]], book);

  it('of the same map comes out at the place there that leads back, or in its middle', () => {
    expect(leads(stairs('2b'))).toEqual({ room: '2B', at: { col: 5, row: 1 } });
    expect(leads(known(['2A', '2B'], [['2A Stairs to 2B', 1, 1], ['2B Stairs to 2A', 7, 3]]))).toEqual({ room: '2B', at: { col: 7, row: 3 } });
  });

  it('of another map has the id by which that is shown, and the square there', () => {
    expect(leads(stairs('2C'), [other('b', ['2C'])])).toEqual({ room: '2C', map: idOf('b'), at: { col: 1, row: 1 } });
    expect(leads(stairs('2C'), [other('b', ['2C', '2D'], [['2D Stairs to 2A', 6, 1], ['2C Ladder to 2A', 1, 1], ['2C stairs to 2a', 3, 2]])])).toEqual({ room: '2C', map: idOf('b'), at: { col: 3, row: 2 } });
    // One over a wall comes out in the room beside it.
    expect(leads(stairs('2C'), [other('b', ['2D', '2C'], [['2C Stairs to 2A', 6, 4]])])).toMatchObject({ at: { col: 6, row: 3 } });
  });

  it('says so if there is no map of that room yet', () => {
    expect(leads(stairs('4E'), [other('b', ['2C'])])).toEqual({ room: '4E', note: 'no map of it yet' });
    expect(leads(known(['2A'], [['2A Door to nowhere', 1, 1]]))).toBeUndefined();
  });

  it('prefers the map that is of the same pages, and then the one that leads back', () => {
    const [near, distant, back] = [other('b', ['2C'], [], pages(4, 9)), other('c', ['2C'], [], pages(40, 49)), other('d', ['2C'], [['2C Stairs to 2A', 2, 2]], pages(3, 5))];
    const ours = stairs('2C', pages(3, 5));
    expect(leads(ours, [distant, near])).toMatchObject({ map: idOf('b') });
    expect(leads(ours, [distant, near, back])).toMatchObject({ map: idOf('d'), at: { col: 2, row: 2 } });
    expect(leads(ours, [near, other('e', ['2C'], [], pages(5, 5))])).toEqual({ room: '2C', note: expect.stringMatching(/several maps/) as string });
    expect(leads(stairs('2C'), [near, distant])).toEqual({ room: '2C', note: expect.stringMatching(/several maps/) as string });
  });

  it('says of a room that is only on a map of other pages that it may be another', () => {
    const ours = stairs('2C', pages(3, 5));
    expect(leads(ours, [other('c', ['2C'], [], pages(40, 49))])).toMatchObject({ map: idOf('c'), note: expect.stringMatching(/other pages/) as string });
    expect(leads(ours, [other('c', ['2C'], [['2C Stairs to 2A', 1, 1]], pages(40, 49))])).not.toHaveProperty('note');
  });

  it('never takes its own map, or a version of another, for a further one', () => {
    const same = other('a', ['2A', '2B', '2C']);
    expect(leads(stairs('2C'), [same])).toEqual({ room: '2C', note: 'no map of it yet' });
    expect(leads(stairs('2C'), [other('b', ['2C'], [], undefined, ['c'.repeat(64)]), other('c', ['2C'])])).toMatchObject({ map: idOf('b') });
    // The same number on two floors.
    expect(leads(stairs('2A'), [same, other('b', ['2A'], [['2A Stairs to 2A', 2, 3]])])).toEqual({ room: '2A', map: idOf('b'), at: { col: 2, row: 3 } });
  });
});
