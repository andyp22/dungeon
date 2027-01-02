// Where one can walk on a map: from the middle of one square to that of the next, unless a line is between them.
export interface Bounds {
  /** In pixels, as `gridSize` and the lines are. */
  width: number;
  height: number;
  gridSize: number;
  /** What cannot be crossed: x, y, x, y. */
  lines: Iterable<readonly number[]>;
  /** Goes by a point just beside the middle of each square: a line drawn through the middles then has every square on one side of it, and not a strip of its own. */
  aside?: boolean;
  /** Goes to the square at a corner too where there is no way round it by the squares beside, as in a narrow corridor that slants. */
  diagonal?: boolean;
}

/** Where in a square that point is, from its left and its top, as a part of its side. */
export const ASIDE = 0.51;

/** Whether one line meets the other. Not if they lie along one another. */
export function crosses(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return side(a, b, c, d, e, f) !== side(a, b, c, d, g, h) && side(e, f, g, h, a, b) !== side(e, f, g, h, c, d);
}

/** How far a place is from the nearest of a line. */
export function distanceTo([x1, y1, x2, y2]: readonly [number, number, number, number], x: number, y: number): number {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const along = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - x1 - along * dx, y - y1 - along * dy);
}

/** How far a way from corner to corner has to be from every line, in squares: through less nobody fits, and walls that all but meet leave less. One of 5 feet has more, wherever it lies. */
const ROOM = 0.12;
type Line = [number, number, number, number];
const isTight = (one: Line, other: Line) =>
  crosses(...one, ...other) || Math.min(distanceTo(one, other[0], other[1]), distanceTo(one, other[2], other[3]), distanceTo(other, one[0], one[1]), distanceTo(other, one[2], one[3])) < ROOM;

/** The squares are counted by row and then by column. */
export function walkable({ width, height, gridSize, lines, aside = false, diagonal = false }: Bounds) {
  const [columns, rows] = [Math.round(width / gridSize), Math.round(height / gridSize)];
  const middle = aside ? ASIDE : 0.5;
  const right = new Uint8Array(columns * rows);
  const below = new Uint8Array(columns * rows);
  /** From a square to the one below it on its right, and from the one on its right to the one below it. */
  const [falls, rises] = [new Uint8Array(columns * rows), new Uint8Array(columns * rows)];
  for (const line of lines) {
    const [x1, y1, x2, y2] = line.map((value) => value / gridSize) as [number, number, number, number];
    const [left, most] = [Math.min(x1, x2), Math.max(x1, x2)];
    for (let row = Math.max(0, Math.floor(Math.min(y1, y2)) - 1); row <= Math.min(rows - 1, Math.floor(Math.max(y1, y2))); row++) {
      // Only the part of a slanted line that is near this row.
      const [one, other] = y1 === y2 ? [left, most] : [row, row + 2].map((y) => x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) as [number, number];
      const [from, to] = [Math.max(left, Math.min(one, other)), Math.min(most, Math.max(one, other))];
      for (let col = Math.max(0, Math.floor(from) - 1); col <= Math.min(columns - 1, Math.floor(to) + 1); col++) {
        const [x, y] = [col + middle, row + middle];
        if (crosses(x1, y1, x2, y2, x, y, x + 1, y)) right[row * columns + col] = 1;
        if (crosses(x1, y1, x2, y2, x, y, x, y + 1)) below[row * columns + col] = 1;
        if (!diagonal) continue;
        if (isTight([x1, y1, x2, y2], [x, y, x + 1, y + 1])) falls[row * columns + col] = 1;
        if (isTight([x1, y1, x2, y2], [x + 1, y, x, y + 1])) rises[row * columns + col] = 1;
      }
    }
  }
  /** The squares next to one that can be walked to in one step. */
  const next = (at: number): number[] => {
    const col = at % columns;
    const found: number[] = [];
    if (col + 1 < columns && !right[at]) found.push(at + 1);
    if (col > 0 && !right[at - 1]) found.push(at - 1);
    if (at + columns < columns * rows && !below[at]) found.push(at + columns);
    if (at >= columns && !below[at - columns]) found.push(at - columns);
    if (!diagonal) return found;
    /** `corner` is the square at the top left of the four. */
    const cut = (corner: number, isFalling: boolean) => {
      if (isFalling ? falls[corner] : rises[corner]) return false;
      const [over, under, before, after] = [right[corner], right[corner + columns], below[corner], below[corner + 1]];
      return isFalling ? (over || after) && (before || under) : (over || before) && (after || under);
    };
    const [hasLeft, hasRight, hasAbove, hasBelow] = [col > 0, col + 1 < columns, at >= columns, at + columns < columns * rows];
    if (hasRight && hasBelow && cut(at, true)) found.push(at + columns + 1);
    if (hasLeft && hasAbove && cut(at - columns - 1, true)) found.push(at - columns - 1);
    if (hasLeft && hasBelow && cut(at - 1, false)) found.push(at + columns - 1);
    if (hasRight && hasAbove && cut(at - columns, false)) found.push(at - columns + 1);
    return found;
  };
  return {
    columns,
    rows,
    next,
    /** All that can be walked to from there. */
    from: (starts: number[]): Set<number> => {
      const seen = new Set(starts);
      for (const at of seen) for (const other of next(at)) seen.add(other);
      return seen;
    },
    edge: Array.from({ length: columns * rows }, (_, at) => at).filter((at) => at < columns || at >= columns * (rows - 1) || at % columns === 0 || at % columns === columns - 1),
  };
}
