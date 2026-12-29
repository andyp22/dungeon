/** What the DM is told of a layout, so that it knows where to put creatures. All places are squares. */
import { type Layout, PROP_OF, type Square } from './layout';
import type { Content, Dungeon, Link } from './spec';

export interface RoomsSummary {
  /** Columns by rows. */
  size: string;
  start: Square;
  rooms: { key: string; from: Square; to: Square; middle: Square; contents: Content[]; light: 'dark' | 'torches'; entrance?: true }[];
  doors: { between: [string, string]; kind: Link['kind']; at: [Square, Square] }[];
  /** Rooms that open into each other without a door. */
  openings: [string, string][];
}

export function summarise(spec: Dungeon, layout: Layout): RoomsSummary {
  const taken = new Set(layout.props.flatMap(({ col, row, width, height }) =>
    Array.from({ length: width * height }, (_, i) => `${col + (i % width)},${row + Math.floor(i / width)}`)));
  return {
    size: `${layout.columns} x ${layout.rows}`,
    start: layout.start,
    rooms: layout.rooms.map((room, i) => {
      const [col, row] = [room.col + (room.width - 1) / 2, room.row + (room.height - 1) / 2];
      const distance = (square: Square) => Math.hypot(square.col - col, square.row - row);
      const free = room.squares.filter((square) => !taken.has(`${square.col},${square.row}`));
      const [middle = layout.start] = free.sort((a, b) => distance(a) - distance(b));
      return {
        key: room.key,
        from: { col: room.col, row: room.row },
        to: { col: room.col + room.width - 1, row: room.row + room.height - 1 },
        middle,
        // What found a place, which can be less than was asked for.
        contents: (spec.rooms[i]?.contents ?? []).filter((content) => layout.props.some((prop) => prop.room === room.key && PROP_OF[content] === prop.kind)),
        light: room.light,
        ...(room.key === spec.entrance && { entrance: true as const }),
      };
    }),
    doors: layout.doors.map(({ c: [x1, y1, x2], kind, link }) => {
      const { from, to } = spec.links[link] as Link;
      const at: [Square, Square] = x1 === x2 ? [{ col: x1 - 1, row: y1 }, { col: x1, row: y1 }] : [{ col: x1, row: y1 - 1 }, { col: x1, row: y1 }];
      return { between: [from, to], kind: kind as Link['kind'], at };
    }),
    openings: spec.links.filter(({ kind }) => kind === 'open').map(({ from, to }) => [from, to]),
  };
}
