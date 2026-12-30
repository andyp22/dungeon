/** From and to: x, y, x, y. */
export type WallPlace = [x1: number, y1: number, x2: number, y2: number];

/** The cosine of how far a gap may turn away from the wall that it is cut out of. */
const ALONG = 0.9;

function cut([x1, y1, x2, y2]: WallPlace, gap: WallPlace, within: number): WallPlace[] | null {
  const long = Math.hypot(x2 - x1, y2 - y1);
  const wide = Math.hypot(gap[2] - gap[0], gap[3] - gap[1]);
  if (!long || !wide) return null;
  const [ux, uy] = [(x2 - x1) / long, (y2 - y1) / long];
  const [vx, vy] = [(gap[2] - gap[0]) / wide, (gap[3] - gap[1]) / wide];
  if (Math.abs(ux * vx + uy * vy) < ALONG) return null;
  const along = (x: number, y: number) => (x - x1) * ux + (y - y1) * uy;
  const ends = [{ x: gap[0], y: gap[1], t: along(gap[0], gap[1]) }, { x: gap[2], y: gap[3], t: along(gap[2], gap[3]) }].sort((a, b) => a.t - b.t);
  const [near, far] = [ends[0]!, ends[1]!];
  const [from, to] = [Math.max(0, near.t), Math.min(long, far.t)];
  // What they share at an end may come of rounding.
  if (to - from < within / 4) return null;
  const off = (t: number) => Math.abs((x1 + ux * t - gap[0]) * vy - (y1 + uy * t - gap[1]) * vx);
  if (Math.max(off(from), off(to)) > within) return null;
  // The rest ends in the very corners of the gap, so that what is built there closes it.
  const rest: WallPlace[] = [];
  if (near.t > 0 && (near.x !== x1 || near.y !== y1)) rest.push([x1, y1, near.x, near.y]);
  if (far.t < long && (far.x !== x2 || far.y !== y2)) rest.push([far.x, far.y, x2, y2]);
  return rest;
}

/** What is left of a wall when gaps are cut out of it that run along it, off by no more than `within`. Null if none does. */
export function withoutGaps(wall: WallPlace, gaps: readonly WallPlace[], within: number): WallPlace[] | null {
  let rest = [wall];
  let isCut = false;
  for (const gap of gaps) {
    rest = rest.flatMap((part) => {
      const parts = cut(part, gap, within);
      isCut ||= parts !== null;
      return parts ?? [part];
    });
  }
  return isCut ? rest : null;
}
