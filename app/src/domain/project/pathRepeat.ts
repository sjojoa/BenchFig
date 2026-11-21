import type { ProjectObject, RepeatArrangement } from "./schema";

// Path repeats: copies every `spacing` px along a drawn polyline. Points are relative to the source
// (the first copy), so points[0] is [0, 0]. Editing keeps that: the source moves to the new start.

export type PathArrangement = Extract<RepeatArrangement, { kind: "path" }>;
type Pt = [number, number];
interface Segment { start: Pt; end: Pt; length: number; from: number }

const vertices = (a: PathArrangement): Pt[] => a.closed ? [...a.points, a.points[0]!] : a.points;
const turn = (degrees: number) => ((degrees + 540) % 360) - 180;

function polyline(points: Pt[]) {
  const segments: Segment[] = [];
  let length = 0;
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1]!, end = points[index]!, size = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (size > 0) { segments.push({ start, end, length: size, from: length }); length += size; }
  }
  return { segments, length };
}

function pointAt(line: ReturnType<typeof polyline>, distance: number) {
  const d = Math.min(Math.max(distance, 0), line.length);
  const segment = line.segments.find(item => d <= item.from + item.length) ?? line.segments.at(-1)!;
  const t = (d - segment.from) / segment.length;
  return { x: segment.start[0] + (segment.end[0] - segment.start[0]) * t, y: segment.start[1] + (segment.end[1] - segment.start[1]) * t,
    heading: Math.atan2(segment.end[1] - segment.start[1], segment.end[0] - segment.start[0]) * 180 / Math.PI };
}

/** The polyline from `from` to `to` px along `points`. */
function slice(points: Pt[], from: number, to: number): Pt[] {
  const line = polyline(points), a = pointAt(line, from), b = pointAt(line, to);
  const inner = line.segments.filter(segment => segment.from + segment.length > from + 1e-9 && segment.from + segment.length < to - 1e-9).map(segment => segment.end);
  return [[a.x, a.y], ...inner, [b.x, b.y]];
}

export function pathLength(a: PathArrangement) { return polyline(vertices(a)).length; }

/** How many positions the path has room for, before gaps. A closed path spaces them evenly all the way round. */
export function pathSlots(a: PathArrangement) {
  const length = pathLength(a);
  return a.closed ? Math.max(1, Math.round(length / a.spacing)) : Math.floor(length / a.spacing + 1e-9) + 1;
}

/** Each copy drawn: its distance along the path and its offset and turn from the source. Gaps are skipped; the first copy never is. */
export function pathCopies(a: PathArrangement) {
  const line = polyline(vertices(a)), count = pathSlots(a);
  if (!line.segments.length) return [{ index: 0, distance: 0, dx: 0, dy: 0, angle: 0 }];
  const step = a.closed ? line.length / count : a.spacing, first = pointAt(line, 0).heading, gaps = a.gaps ?? [];
  return Array.from({ length: count }, (_, index) => index * step)
    .map((distance, index) => ({ index, distance }))
    .filter(({ index, distance }) => index === 0 || !gaps.some(gap => Math.abs(gap - distance) < step / 2))
    .map(({ index, distance }) => {
      const at = pointAt(line, distance);
      return { index, distance, dx: at.x - a.points[0]![0], dy: at.y - a.points[0]![1], angle: turn(at.heading - first) };
    });
}

// Moves the start of the path to `points[0]`, given in the current points' coordinates: the source follows, turned by the change in heading.
function rebase(source: ProjectObject, a: PathArrangement, points: Pt[], gaps: number[]) {
  const oldHeading = pointAt(polyline(vertices(a)), 0).heading;
  const [x, y] = points[0]!;
  const next: PathArrangement = { ...a, points: points.map(([px, py]) => [px - x, py - y] as Pt) };
  if (gaps.length) next.gaps = gaps; else delete next.gaps;
  const heading = pointAt(polyline(vertices(next)), 0).heading;
  return { source: { ...source, x: source.x + x, y: source.y + y, angle: turn(source.angle + heading - oldHeading) }, arrangement: next };
}

/** Lengthens an open path with a stroke (in the points' coordinates) that starts near either end. */
export function extendPath(source: ProjectObject, a: PathArrangement, stroke: Pt[]) {
  if (a.closed || stroke.length < 2) return null;
  const start = a.points[0]!, end = a.points.at(-1)!, s = stroke[0]!;
  const atEnd = Math.hypot(s[0] - end[0], s[1] - end[1]) <= Math.hypot(s[0] - start[0], s[1] - start[1]);
  const points = atEnd ? [...a.points, ...stroke] : [...[...stroke].reverse(), ...a.points];
  // Prepending moves every existing copy further along the path; gaps move with them.
  const shift = atEnd ? 0 : polyline(points).length - polyline(a.points).length;
  return rebase(source, a, points, (a.gaps ?? []).map(gap => gap + shift));
}

/** Removes the copies a stroke (in the points' coordinates) passes over. Copies removed at an open path's ends
 * shorten it; others become gaps. Null when no copy would remain. */
export function eraseFromPath(source: ProjectObject, a: PathArrangement, stroke: Pt[]) {
  const copies = pathCopies(a), radius = (a.closed ? pathLength(a) / pathSlots(a) : a.spacing) * 0.55;
  // The stroke's own samples can be far apart when the pointer moves fast.
  const dense = stroke.flatMap((point, index) => {
    const next = stroke[index + 1];
    if (!next) return [point];
    const steps = Math.max(1, Math.ceil(Math.hypot(next[0] - point[0], next[1] - point[1]) / 2));
    return Array.from({ length: steps }, (_, step) => [point[0] + (next[0] - point[0]) * step / steps, point[1] + (next[1] - point[1]) * step / steps] as Pt);
  });
  const hit = new Set(copies.filter(copy => dense.some(([x, y]) => Math.hypot(x - copy.dx, y - copy.dy) <= radius)).map(copy => copy.index));
  if (!hit.size) return { source, arrangement: a };
  const kept = copies.filter(copy => !hit.has(copy.index));
  if (!kept.length) return null;
  const removed = [...(a.gaps ?? []), ...copies.filter(copy => hit.has(copy.index)).map(copy => copy.distance)];
  if (a.closed) {
    if (!hit.has(0)) return { source, arrangement: { ...a, gaps: removed } };
    // The first copy is the source and is never a gap: start the ring at the first copy kept instead.
    const length = pathLength(a), from = kept[0]!.distance, ring = vertices(a);
    const points = [...slice(ring, from, length), ...slice(ring, 0, from).slice(1, -1)];
    return rebase(source, a, points, removed.map(gap => (gap - from + length) % length));
  }
  const from = kept[0]!.distance, to = kept.at(-1)!.distance;
  return rebase(source, a, slice(a.points, from, to), removed.map(gap => gap - from).filter(gap => gap > 0 && gap < to - from));
}
