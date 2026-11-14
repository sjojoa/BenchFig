export interface Box { left: number; top: number; width: number; height: number }

/** A value an edge or centre can snap to, with the extent of its source along the other axis. */
export interface SnapTarget { value: number; kind: "page" | "edge" | "center" | "guide"; from: number; to: number }
export interface SnapTargets { xs: SnapTarget[]; ys: SnapTarget[]; boxes: Box[] }
/** A guide line at `position` on `axis` ("x" is a vertical line), drawn from `from` to `to`. */
export interface Guide { axis: "x" | "y"; position: number; from: number; to: number; kind: "align" | "center" | "page" | "gap" | "guide" }
/** A ruler guide the user placed: "x" is a vertical guide at x = position. */
export interface RulerGuide { axis: "x" | "y"; position: number }
export interface SnapCandidate { id: string; box: Box; visible: boolean }
export interface SnapResult { dx: number; dy: number; guides: Guide[] }

const byValue = (left: SnapTarget, right: SnapTarget) => left.value - right.value;
const span = (box: Box, axis: "x" | "y") => axis === "x"
  ? [box.left, box.left + box.width / 2, box.left + box.width] as const
  : [box.top, box.top + box.height / 2, box.top + box.height] as const;
const cross = (box: Box, axis: "x" | "y") => axis === "x" ? [box.top, box.top + box.height] : [box.left, box.left + box.width];

/**
 * Collects the page edges and centre and the edges and centres of every visible object outside
 * `exclude` (the moving selection and its descendants). Locked objects stay targets; hidden ones do not.
 * Ruler guides are targets across the whole page, with the same tolerance as everything else.
 * `spacingBoxes` (group members, in page coordinates) only take part in equal spacing.
 */
export function gatherTargets(candidates: readonly SnapCandidate[], page: { width: number; height: number },
  exclude: ReadonlySet<string>, rulerGuides: readonly RulerGuide[] = [], spacingBoxes: readonly Box[] = []): SnapTargets {
  const xs: SnapTarget[] = [0, page.width / 2, page.width].map((value, index) =>
    ({ value, kind: index === 1 ? "center" : "page", from: 0, to: page.height }));
  const ys: SnapTarget[] = [0, page.height / 2, page.height].map((value, index) =>
    ({ value, kind: index === 1 ? "center" : "page", from: 0, to: page.width }));
  for (const guide of rulerGuides) {
    if (!Number.isFinite(guide.position)) continue;
    if (guide.axis === "x") xs.push({ value: guide.position, kind: "guide", from: 0, to: page.height });
    else ys.push({ value: guide.position, kind: "guide", from: 0, to: page.width });
  }
  const boxes: Box[] = [];
  for (const candidate of candidates) {
    if (!candidate.visible || exclude.has(candidate.id)) continue;
    const box = candidate.box;
    if (![box.left, box.top, box.width, box.height].every(Number.isFinite)) continue;
    boxes.push(box);
    span(box, "x").forEach((value, index) => xs.push({ value, kind: index === 1 ? "center" : "edge", from: box.top, to: box.top + box.height }));
    span(box, "y").forEach((value, index) => ys.push({ value, kind: index === 1 ? "center" : "edge", from: box.left, to: box.left + box.width }));
  }
  for (const box of spacingBoxes) if ([box.left, box.top, box.width, box.height].every(Number.isFinite)) boxes.push(box);
  return { xs: xs.sort(byValue), ys: ys.sort(byValue), boxes };
}

/** The target nearest to `value` within `tolerance`, found by bisection of the sorted targets. */
export function nearestTarget(sorted: readonly SnapTarget[], value: number, tolerance: number): SnapTarget | null {
  let low = 0, high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]!.value < value) low = middle + 1; else high = middle;
  }
  let best: SnapTarget | null = null;
  for (const index of [low - 1, low]) {
    const target = sorted[index];
    if (target && Math.abs(target.value - value) <= tolerance && (!best || Math.abs(target.value - value) < Math.abs(best.value - value))) best = target;
  }
  return best;
}

function alignAxis(targets: readonly SnapTarget[], box: Box, axis: "x" | "y", tolerance: number) {
  let best: { delta: number; target: SnapTarget; anchor: number } | null = null;
  span(box, axis).forEach((value, anchor) => {
    const target = nearestTarget(targets, value, tolerance);
    if (target && (!best || Math.abs(target.value - value) < Math.abs(best.delta))) best = { delta: target.value - value, target, anchor };
  });
  if (!best) return null;
  const found = best as { delta: number; target: SnapTarget; anchor: number };
  const [start, end] = cross(box, axis);
  const guide: Guide = { axis, position: found.target.value, from: Math.min(found.target.from, start!), to: Math.max(found.target.to, end!),
    kind: found.target.kind === "page" || found.target.kind === "guide" ? found.target.kind
      : found.target.kind === "center" && found.anchor === 1 ? "center" : "align" };
  return { delta: found.delta, guide };
}

/**
 * Equal spacing along one axis: among the boxes sharing the moving box's row (or column), the box may
 * repeat an existing gap next to its nearest neighbour, or sit halfway between its two neighbours.
 */
function spaceAxis(boxes: readonly Box[], box: Box, axis: "x" | "y", tolerance: number) {
  const start = (item: Box) => axis === "x" ? item.left : item.top;
  const size = (item: Box) => axis === "x" ? item.width : item.height;
  const [low, high] = cross(box, axis);
  const row = boxes.filter(item => { const [a, b] = cross(item, axis); return a! < high! && b! > low!; })
    .sort((left, right) => start(left) - start(right));
  const gaps = row.slice(1).map((item, index) => start(item) - (start(row[index]!) + size(row[index]!))).filter(gap => gap > 0);
  const before = row.filter(item => start(item) + size(item) <= start(box)).at(-1);
  const after = row.find(item => start(item) >= start(box) + size(box));
  const candidates: { delta: number; segments: [number, number][] }[] = [];
  if (before) for (const gap of gaps) {
    const position = start(before) + size(before) + gap;
    candidates.push({ delta: position - start(box), segments: [[start(before) + size(before), position]] });
  }
  if (after) for (const gap of gaps) {
    const position = start(after) - gap - size(box);
    candidates.push({ delta: position - start(box), segments: [[position + size(box), start(after)]] });
  }
  if (before && after) {
    const free = start(after) - (start(before) + size(before)) - size(box);
    if (free > 0) {
      const position = start(before) + size(before) + free / 2;
      candidates.push({ delta: position - start(box), segments: [[start(before) + size(before), position], [position + size(box), start(after)]] });
    }
  }
  const best = candidates.filter(candidate => Math.abs(candidate.delta) <= tolerance)
    .sort((left, right) => Math.abs(left.delta) - Math.abs(right.delta))[0];
  if (!best) return null;
  const at = (low! + high!) / 2;
  const guides: Guide[] = best.segments.map(([from, to]) => ({ axis: axis === "x" ? "y" : "x", position: at, from, to, kind: "gap" }));
  return { delta: best.delta, guides };
}

/**
 * Snaps a moving box: per axis, its left/centre/right (top/middle/bottom) align to the nearest target;
 * an axis that does not align may take an equal gap instead. `tolerance` is in document units.
 */
export function snapMove(targets: SnapTargets, box: Box, tolerance: number, options: { spacing?: boolean } = {}): SnapResult {
  const guides: Guide[] = [];
  const deltas = { x: 0, y: 0 };
  for (const axis of ["x", "y"] as const) {
    const aligned = alignAxis(axis === "x" ? targets.xs : targets.ys, box, axis, tolerance);
    if (aligned) { deltas[axis] = aligned.delta; guides.push(aligned.guide); continue; }
    if (options.spacing === false) continue;
    const spaced = spaceAxis(targets.boxes, box, axis, tolerance);
    if (spaced) { deltas[axis] = spaced.delta; guides.push(...spaced.guides); }
  }
  // Gap guides cross the row at the box's middle, which moves with the other axis's snap.
  return { dx: deltas.x, dy: deltas.y, guides: guides.map(guide => guide.kind === "gap"
    ? { ...guide, position: guide.position + (guide.axis === "y" ? deltas.y : deltas.x) }
    : guide) };
}

/**
 * Snaps the moved edges of a box being resized. `edges` names the moving side per axis (-1 left/top,
 * 1 right/bottom, 0 none). A snap that would flip the box, or that in a proportional resize would carry
 * the other axis by more than twice the tolerance, is rejected.
 */
export function snapScale(targets: SnapTargets, box: Box, edges: { x: -1 | 0 | 1; y: -1 | 0 | 1 }, proportional: boolean,
  tolerance: number): { box: Box; guides: Guide[] } {
  const result = { ...box };
  const guides: Guide[] = [];
  const proposals: { axis: "x" | "y"; delta: number; guide: Guide }[] = [];
  for (const axis of ["x", "y"] as const) {
    const side = edges[axis];
    if (!side) continue;
    const [min, , max] = span(box, axis);
    const edge = side < 0 ? min : max;
    const target = nearestTarget(axis === "x" ? targets.xs : targets.ys, edge, tolerance);
    if (!target) continue;
    const size = (max - min) + (side < 0 ? edge - target.value : target.value - edge);
    if (size < 1) continue;
    const [start, end] = cross(box, axis);
    proposals.push({ axis, delta: target.value - edge,
      guide: { axis, position: target.value, from: Math.min(target.from, start!), to: Math.max(target.to, end!),
        kind: target.kind === "page" || target.kind === "guide" ? target.kind : "align" } });
  }
  if (!proposals.length) return { box: result, guides };
  const resize = (axis: "x" | "y", delta: number) => {
    const side = edges[axis];
    if (axis === "x") { if (side < 0) { result.left += delta; result.width -= delta; } else if (side > 0) result.width += delta; else { result.left -= delta / 2; result.width += delta; } }
    else if (side < 0) { result.top += delta; result.height -= delta; } else if (side > 0) result.height += delta; else { result.top -= delta / 2; result.height += delta; }
  };
  if (!proportional) {
    for (const proposal of proposals) { resize(proposal.axis, proposal.delta); guides.push(proposal.guide); }
    return { box: result, guides };
  }
  const chosen = proposals.sort((left, right) => Math.abs(left.delta) - Math.abs(right.delta))[0]!;
  const ratio = chosen.axis === "x" ? (box.width + Math.sign(edges.x || 1) * chosen.delta) / box.width
    : (box.height + Math.sign(edges.y || 1) * chosen.delta) / box.height;
  const other = chosen.axis === "x" ? "y" : "x";
  const carried = (other === "x" ? box.width : box.height) * (ratio - 1);
  if (!(ratio > 0) || Math.abs(edges[other] ? carried : carried / 2) > 2 * tolerance) return { box: { ...box }, guides };
  resize(chosen.axis, chosen.delta);
  resize(other, edges[other] === 0 ? carried : Math.sign(edges[other]) * carried);
  return { box: result, guides: [chosen.guide] };
}
