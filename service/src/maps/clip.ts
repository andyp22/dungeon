export interface Place {
  x: number;
  y: number;
}

/** The part of a line that lies in a box, if any does. A wall can cross all of a map from outside. */
export function clipped(from: Place, to: Place, box: Place & { width: number; height: number }): [Place, Place] | undefined {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  let [enters, leaves] = [0, 1];
  // For each side: how fast the line goes out over it, and how far inside it starts.
  for (const [out, inside] of [[-dx, from.x - box.x], [dx, box.x + box.width - from.x], [-dy, from.y - box.y], [dy, box.y + box.height - from.y]] as const) {
    if (out === 0) {
      if (inside < 0) return undefined;
    } else if (out < 0) enters = Math.max(enters, inside / out);
    else leaves = Math.min(leaves, inside / out);
  }
  if (enters > leaves) return undefined;
  const at = (t: number): Place => ({ x: from.x + t * dx, y: from.y + t * dy });
  return [enters === 0 ? from : at(enters), leaves === 1 ? to : at(leaves)];
}
