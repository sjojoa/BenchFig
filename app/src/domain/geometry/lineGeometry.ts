// Line and connector geometry: the shaft and each end are separate outlines, so SVG, PNG and PDF draw
// exactly what the canvas draws (no markers). Only the shaft takes a dash; ends are always solid.

export type LineEndKind = "none" | "arrow" | "open-arrow" | "bar" | "circle" | "diamond";
export interface LineEnds { start: LineEndKind; end: LineEndKind; scale: number }
export type Routing = "straight" | "elbow" | "curved";
export interface Point { x: number; y: number }
/** An end outline; `reach` is the farthest any point of it lies from its tip (strokes aside). */
export interface EndShape { d: string; filled: boolean; retreat: number; reach: number }

interface LineLike { kind: string; points: [number, number, number, number]; routing?: Routing; ends?: LineEnds; start?: unknown; end?: unknown }

const round = (value: number) => Math.round(value * 1e6) / 1e6;
const point = (value: Point) => `${round(value.x)} ${round(value.y)}`;

export function connectorPath(points: [number, number, number, number], routing: Routing = "straight"): string {
  const [x1, y1, x2, y2] = points;
  const middle = (x1 + x2) / 2;
  if (routing === "elbow") return `M ${x1} ${y1} L ${middle} ${y1} L ${middle} ${y2} L ${x2} ${y2}`;
  if (routing === "curved") return `M ${x1} ${y1} C ${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
  return `M ${x1} ${y1} L ${x2} ${y2}`;
}

// The unit direction in which the path arrives at each end: from the inside towards the end point.
function arrivals(points: [number, number, number, number], routing: Routing): { start: Point; end: Point } {
  const [x1, y1, x2, y2] = points;
  const unit = (dx: number, dy: number): Point => { const length = Math.hypot(dx, dy) || 1; return { x: dx / length, y: dy / length }; };
  if (routing === "straight") return { start: unit(x1 - x2, y1 - y2), end: unit(x2 - x1, y2 - y1) };
  // Elbow and curved paths leave and arrive horizontally, unless the ends share an x coordinate.
  if (Math.abs(x2 - x1) < 1e-9) return { start: unit(0, y1 - y2), end: unit(0, y2 - y1) };
  return { start: unit(x1 - x2, 0), end: unit(x2 - x1, 0) };
}

/**
 * The outline of one end at `tip`, arriving along `direction`, sized by the stroke width and the
 * end scale. `retreat` is how far the shaft stops short of the tip. The arrow's proportions at a
 * 3 px stroke and scale 1 equal the fixed arrow of format 4 exactly (head 16 × 14, shaft 15 short).
 */
export function endShape(kind: LineEndKind, tip: Point, direction: Point, strokeWidth: number, scale: number): EndShape | null {
  if (kind === "none") return null;
  const unit = Math.max(strokeWidth, 0.5) / 3 * scale;
  const normal = { x: -direction.y, y: direction.x };
  const at = (along: number, across: number): Point => ({ x: tip.x - direction.x * along + normal.x * across, y: tip.y - direction.y * along + normal.y * across });
  if (kind === "arrow") {
    const length = 16 * unit, half = 7 * unit;
    return { d: `M ${point(tip)} L ${point(at(length, half))} L ${point(at(length, -half))} Z`, filled: true, retreat: 15 * unit, reach: Math.hypot(length, half) };
  }
  if (kind === "open-arrow") {
    const length = 12 * unit, half = 6 * unit;
    return { d: `M ${point(at(length, half))} L ${point(tip)} L ${point(at(length, -half))}`, filled: false, retreat: strokeWidth / 2, reach: Math.hypot(length, half) };
  }
  if (kind === "bar") {
    const half = 7 * unit;
    return { d: `M ${point(at(0, half))} L ${point(at(0, -half))}`, filled: false, retreat: 0, reach: half };
  }
  if (kind === "circle") {
    // A dot whose far side touches the end point; the shaft stops at its centre.
    const radius = 4 * unit;
    return { d: `M ${point(at(0, 0))} A ${round(radius)} ${round(radius)} 0 1 0 ${point(at(2 * radius, 0))} A ${round(radius)} ${round(radius)} 0 1 0 ${point(at(0, 0))} Z`,
      filled: true, retreat: radius, reach: 2 * radius };
  }
  const length = 16 * unit, half = 6 * unit;
  return { d: `M ${point(tip)} L ${point(at(length / 2, half))} L ${point(at(length, 0))} L ${point(at(length / 2, -half))} Z`, filled: true, retreat: length,
    reach: Math.max(length, Math.hypot(length / 2, half)) };
}

/** What a stretch of a line's points measures and how fast its measured box can change, for a stretch
 * parameter g > 0 that every stretched coordinate is proportional to. */
export interface StretchProblem {
  /** The box size along the measured axis at g. */
  size: (g: number) => number;
  /** The size asked for. */
  target: number;
  /** The parameters allowed: the line stays drawable and within the coordinate limit. */
  lowest: number;
  highest: number;
  /** The largest magnitude of the points' coordinates along the measured (and stretched) axis, per unit of g. */
  reach: number;
  /** The farthest any end outline or shortened shaft end lies from its tip. */
  ends: number;
  /** For a stretch along one axis of a straight line slanted to it, its extent along the stretched axis per
   * unit of g and its extent along the other one (both positive and finite): the stretch turns the line.
   * Null when it does not (both axes stretched, a routed connector, or a line level with the stretched
   * axis). The two are kept apart because their ratio can overflow or underflow even when both are valid. */
  turning: { along: number; across: number } | null;
}
export type LineStretch = Pick<StretchProblem, "lowest" | "highest" | "reach" | "turning"> & {
  /** The points at the parameter: their stretched coordinates scaled until the largest measures `span`. */
  at: (span: number) => [number, number, number, number];
};

/**
 * A stretch of a line's points along x, y or both, measured along `axis` (a stretched axis), set up for
 * fitStretch. Its parameter is the largest magnitude the stretched coordinates take (the span), not the
 * factor that multiplies them: a line whose coordinates are tiny (1e-306, subnormal, 5e-324) can need a
 * factor beyond the largest double to reach an ordinary size, while its span stays between the shortest
 * drawable line (0.1 px) and `limit`. The bounds, the growth rate and the turning extents all refer to the
 * span, and a point is scaled by span / largest, or, where that factor overflows, by its own fraction of
 * the largest (at most 1) times the span, so no product overflows. Null when the stretched coordinates
 * do not span a length, or no span between the shortest line and the limit exists.
 */
export function lineStretch(points: [number, number, number, number], stretch: { x: boolean; y: boolean }, axis: "x" | "y",
  limit: number, turns: boolean): LineStretch | null {
  const [x1, y1, x2, y2] = points;
  const stretched = Math.hypot(stretch.x ? x2 - x1 : 0, stretch.y ? y2 - y1 : 0);
  const kept = Math.hypot(stretch.x ? 0 : x2 - x1, stretch.y ? 0 : y2 - y1);
  const largest = Math.max(0, ...(stretch.x ? [x1, x2] : []).concat(stretch.y ? [y1, y2] : []).map(Math.abs));
  if (!(Number.isFinite(stretched) && Number.isFinite(largest) && stretched > 0 && largest > 0)) return null;
  const scale = (value: number, span: number) => {
    const factor = span / largest;
    return Number.isFinite(factor) ? value * factor : value / largest * span;
  };
  // Shorter than 0.1 px the line is not drawable; a span 1e-15 of the limit is the smallest searched.
  const lowest = Math.max(largest / stretched * Math.sqrt(Math.max(0, 0.01 - kept ** 2)), limit * 1e-15);
  if (!(lowest < limit)) return null;
  const measured = Math.max(...(axis === "x" ? [x1, x2] : [y1, y2]).map(Math.abs));
  return {
    lowest, highest: limit, reach: measured / largest,
    turning: turns && stretch.x !== stretch.y && kept > 0 ? { along: stretched / largest, across: kept } : null,
    at: span => [stretch.x ? scale(x1, span) : x1, stretch.y ? scale(y1, span) : y1, stretch.x ? scale(x2, span) : x2, stretch.y ? scale(y2, span) : y2],
  };
}
export type StretchFit = { stretch: number; size: number; status: "exact" | "smallest" | "largest" };

// The size measured from rounded outline coordinates can be off by a few millionths; a solution must
// measure the target within EXACT; the extreme is certified within EXTREME (no other stretch measures
// less, or more, by more than that) and then refined locally; WORK bounds the measurements.
const MEASURE_NOISE = 4e-6, EXACT = 1e-6, EXTREME = 1e-3, WORK = 20000;

/**
 * The stretch that gives a line's finished box the target size, found over the whole allowed range.
 * The box size is the largest |coordinate| of the outline's points, doubled, plus constant strokes; as a
 * function of t = ln g each point coordinate moves at most as fast as its tip coordinate (g times the
 * point's coordinate, at most `reach`·g) plus its distance from the tip times the turning rate of the
 * line's direction, which for a stretch along one axis is z/(1 + z²) with z = (along / across)·g (at most
 * 1/2, and zero when the line does not turn). That bound makes the size Lipschitz on every interval of t, so an
 * interval whose end values are farther from the target than the bound allows holds no solution and one
 * whose lower bound exceeds the best size seen holds no smaller size. The search keeps every interval
 * that could hold a solution, rightmost first (the most stretched solution, on the growing side), and
 * only declares a request unreachable once no interval can hold one. A request below every size gets
 * the smallest size, one above every size the largest. Null when the bounded work runs out first, or a
 * size is not finite: nothing is then changed.
 */
export function fitStretch(problem: StretchProblem): StretchFit | null {
  const { size, target, reach, ends, turning } = problem;
  let work = 0;
  const measure = (t: number) => { work++; return size(Math.exp(t)) - target; };
  // The turning rate is taken in the logarithm of z: ln z = ln(along) − ln(across) + t is finite for any
  // finite positive extents, where the ratio itself may be infinite (a slant of 5e-324) or its square may
  // overflow (1e-200). z/(1 + z²) rises to 1/2 at z = 1 and falls after, so its largest value on [a, b] is
  // at the end nearer z = 1. It equals w/(1 + w²) with w = e^−|ln z| = min(z, 1/z) ≤ 1, which never
  // overflows; w underflows to zero only where the rate is below the smallest double, far below the
  // measuring noise the search allows for. An extent that is not positive and finite gets the largest
  // rate, 1/2.
  const tilt = turning ? Math.log(turning.along) - Math.log(turning.across) : null;
  const rate = (logZ: number) => {
    const w = Math.exp(-Math.abs(logZ));
    return w / (1 + w * w);
  };
  // The fastest the size can change on [a, b] of t (both sides of the box move, hence the doubling).
  const turnRate = (a: number, b: number) => {
    if (tilt === null) return 0;
    if (!Number.isFinite(tilt)) return 0.5;
    return tilt + b <= 0 ? rate(tilt + b) : tilt + a >= 0 ? rate(tilt + a) : 0.5;
  };
  const slope = (a: number, b: number) => 2 * (reach * Math.exp(b) + ends * turnRate(a, b));
  type Span = { a: number; b: number; fa: number; fb: number };
  const first = Math.log(problem.lowest), last = Math.log(problem.highest);
  if (!(Number.isFinite(first) && Number.isFinite(last) && first < last)) return null;
  const whole: Span = { a: first, b: last, fa: measure(first), fb: measure(last) };
  const samples: { t: number; f: number }[] = [{ t: whole.a, f: whole.fa }, { t: whole.b, f: whole.fb }];
  if (!samples.every(sample => Number.isFinite(sample.f))) return null;
  const split = (span: Span) => {
    const m = span.a + (span.b - span.a) / 2, fm = measure(m);
    samples.push({ t: m, f: fm });
    return { left: { a: span.a, b: m, fa: span.fa, fb: fm }, right: { a: m, b: span.b, fa: fm, fb: span.fb }, fm };
  };
  const crosses = (span: Span) => (span.fa <= 0 && span.fb >= 0) || (span.fa >= 0 && span.fb <= 0);
  const mayHold = (span: Span) => crosses(span) || Math.abs(span.fa) + Math.abs(span.fb) <= slope(span.a, span.b) * (span.b - span.a) + 2 * MEASURE_NOISE;
  // The rightmost solution: depth first, right halves first, discarding spans that cannot hold one.
  const stack: Span[] = [whole];
  while (stack.length) {
    if (work > WORK) return null;
    const span = stack.pop()!;
    if (!mayHold(span)) continue;
    // A span across which the size cannot change by more than EXACT is one point to the precision a
    // solution is held to: it is refined, not split. Splitting it further only measures rounding plateaus
    // within the noise of the target (each kept by MEASURE_NOISE), which can spend all the work.
    if (span.b - span.a <= 1e-9 || slope(span.a, span.b) * (span.b - span.a) <= EXACT) {
      const found = refine(span);
      if (found) return found;
      continue;
    }
    const { left, right, fm } = split(span);
    if (!Number.isFinite(fm)) return null;
    stack.push(left, right);
  }
  // No solution: the request lies below or above every size the line can take. Sizes on both sides of it
  // without a solution measured between them would mean an unresolved crossing: nothing is changed.
  const above = samples.every(sample => sample.f < 0);
  if (!above && !samples.every(sample => sample.f > 0)) return null;
  const extreme = (sign: 1 | -1) => {
    let best = samples.reduce((chosen, sample) => sign * sample.f < sign * chosen.f ? sample : chosen);
    const spans: Span[] = [whole];
    let finest = whole.b - whole.a;
    while (spans.length) {
      if (work > WORK) return null;
      const span = spans.pop()!;
      const bound = sign * (span.fa + span.fb) / 2 - slope(span.a, span.b) * (span.b - span.a) / 2 - MEASURE_NOISE;
      if (bound >= sign * best.f - EXTREME) continue;
      const { left, right, fm } = split(span);
      if (!Number.isFinite(fm)) return null;
      finest = Math.min(finest, left.b - left.a);
      if (sign * fm < sign * best.f) best = { t: left.b, f: fm };
      spans.push(left, right);
    }
    // No stretch measures beyond the best by more than EXTREME; a golden-section search over the few
    // finest spans around it finds the bottom (or top) of its basin, which only brings the best closer.
    const ratio = (Math.sqrt(5) - 1) / 2;
    let a = Math.max(first, best.t - 4 * finest), b = Math.min(last, best.t + 4 * finest);
    let c = b - ratio * (b - a), d = a + ratio * (b - a), fc = sign * measure(c), fd = sign * measure(d);
    for (let step = 0; step < 80 && b - a > 1e-13 * Math.max(1, Math.abs(b)); step++) {
      if (fc <= fd) { b = d; d = c; fd = fc; c = b - ratio * (b - a); fc = sign * measure(c); }
      else { a = c; c = d; fc = fd; d = a + ratio * (b - a); fd = sign * measure(d); }
    }
    const t = (a + b) / 2, f = measure(t);
    return Number.isFinite(f) && sign * f < sign * best.f ? { t, f } : best;
  };
  const best = extreme(above ? -1 : 1);
  if (!best) return null;
  return { stretch: Math.exp(best.t), size: best.f + target, status: above ? "largest" : "smallest" };

  // Inside a span narrower than the measurement can resolve: a crossing is refined by false position with
  // the Illinois correction, interpolating without multiplying the ends (which can overflow); a touch is
  // taken only when it measures the target.
  function refine(span: Span): StretchFit | null {
    let low = Math.exp(span.a), high = Math.exp(span.b), fLow = span.fa, fHigh = span.fb;
    const candidates = [{ g: low, f: fLow }, { g: high, f: fHigh }];
    if (crosses(span) && fLow !== fHigh) {
      for (let step = 0, side = 0; step < 100 && work <= WORK; step++) {
        let g = low + (high - low) * (fLow / (fLow - fHigh));
        if (!(g > low && g < high)) g = low + (high - low) / 2;
        work++;
        const f = size(g) - target;
        if (!Number.isFinite(f)) return null;
        candidates.push({ g, f });
        if (Math.abs(f) <= EXACT / 10 || high - low <= 1e-15 * high) break;
        if ((f < 0) === (fLow < 0)) { low = g; fLow = f; if (side < 0) fHigh /= 2; side = -1; }
        else { high = g; fHigh = f; if (side > 0) fLow /= 2; side = 1; }
      }
    }
    const nearest = candidates.reduce((chosen, candidate) => Math.abs(candidate.f) < Math.abs(chosen.f) ? candidate : chosen);
    return Math.abs(nearest.f) <= EXACT ? { stretch: nearest.g, size: nearest.f + target, status: "exact" } : null;
  }
}

/** The shaft path, shortened at each end by that end's retreat, and the end outlines. */
export function lineGeometry(points: [number, number, number, number], routing: Routing, strokeWidth: number,
  ends: LineEnds | undefined): { shaft: string; heads: EndShape[] } {
  const [x1, y1, x2, y2] = points;
  const directions = arrivals(points, routing);
  const start = endShape(ends?.start ?? "none", { x: x1, y: y1 }, directions.start, strokeWidth, ends?.scale ?? 1);
  const end = endShape(ends?.end ?? "none", { x: x2, y: y2 }, directions.end, strokeWidth, ends?.scale ?? 1);
  const trimmed: [number, number, number, number] = [
    x1 - directions.start.x * (start?.retreat ?? 0), y1 - directions.start.y * (start?.retreat ?? 0),
    x2 - directions.end.x * (end?.retreat ?? 0), y2 - directions.end.y * (end?.retreat ?? 0),
  ];
  return { shaft: connectorPath(trimmed.map(round) as [number, number, number, number], routing), heads: [start, end].filter((shape): shape is EndShape => shape !== null) };
}

const END_COMMANDS: Record<LineEndKind, number> = { none: 0, arrow: 4, "open-arrow": 3, bar: 2, circle: 4, diamond: 5 };

/** Path commands and elements a line contributes to the document vector budget. */
export function lineGeometryBudget(object: LineLike): { commands: number; elements: number } {
  const routing = object.routing ?? "straight";
  const shaft = routing === "elbow" ? 4 : 2;
  const ends = [object.ends?.start ?? "none", object.ends?.end ?? "none"] as const;
  return { commands: shaft + END_COMMANDS[ends[0]] + END_COMMANDS[ends[1]], elements: 1 + ends.filter(kind => kind !== "none").length };
}

interface LegacyArrow {
  id: string; name: string; x: number; y: number; width: number; height: number; scaleX: number; scaleY: number; angle: number;
  opacity: number; visible: boolean; locked: boolean; fill: string | null; stroke: string | null; strokeWidth: number;
}

/**
 * Format 4 drew an arrow as a fixed group: a 3 px line ending 12 px before a 16 × 14 triangle, the
 * group centred on its bounding box. This is the same drawing as a line with an arrow end, in the
 * object's local coordinates, so it renders identically.
 */
export function legacyArrowToLine(arrow: LegacyArrow) {
  const width = Math.max(0.1, arrow.width - 5);
  // The group's box spans the shaft's stroke on the left and the triangle's stroke on the right,
  // so its centre sits 1 px right of the drawing's own origin.
  const points: [number, number, number, number] = [-width / 2 - 1, 0, width / 2 + 2, 0];
  return {
    id: arrow.id, name: arrow.name, kind: "line" as const, x: arrow.x, y: arrow.y, width: arrow.width, height: arrow.height,
    scaleX: arrow.scaleX, scaleY: arrow.scaleY, angle: arrow.angle, opacity: arrow.opacity, visible: arrow.visible, locked: arrow.locked,
    fill: null, stroke: arrow.stroke ?? "#263238", strokeWidth: 3, points,
    ends: { start: "none" as const, end: "arrow" as const, scale: 1 },
  };
}
