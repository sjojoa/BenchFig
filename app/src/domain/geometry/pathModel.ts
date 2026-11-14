import { INPUT_LIMITS, InputError } from "../security/input";

// An editable model of SVG path data: every subpath is a list of anchors joined by cubic (or straight)
// segments. Lines stay lines, quadratics become cubics by the exact 2/3 rule, and elliptical arcs
// become cubics of at most 90 degrees around their standard centre. Each segment remembers the
// source command it came from, so serialization repeats the original bytes of everything an edit did
// not change; changed segments are written in absolute form with as many decimals as their geometry
// needs (never fixed rounding). Unsupported data is refused; the caller keeps its raw `d`.

export interface Point { x: number; y: number }
export type AnchorKind = "corner" | "smooth";
export interface Anchor { x: number; y: number; in: Point | null; out: Point | null; kind: AnchorKind }
/** The source command a segment came from (several segments for an arc split at 90 degrees). */
interface Origin { index: number; text: string; letter: string; start: Point; reflected: Point | null }
export interface Subpath { anchors: Anchor[]; closed: boolean; origins: (Origin | null)[]; move: Origin | null; closeText: string | null }
export interface PathModel { subpaths: Subpath[]; source: string; changed: boolean }

const EPSILON_CLOSE = 1e-7, EPSILON_JOIN = 1e-3, PRECISION = 5e-5;
const refuse = (message: string) => new InputError("path_unsupported", message);
const same = (a: Point | null, b: Point | null, epsilon = 1e-9) => a === b || (a !== null && b !== null && Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon);
const copy = (point: Point): Point => ({ x: point.x, y: point.y });

// ---- Parsing ----

interface Token { letter: string; numbers: number[]; text: string; start: number }

function tokenize(d: string): Token[] {
  if (d.length > INPUT_LIMITS.pathLength) throw refuse("This path is too long to edit.");
  const tokens: Token[] = [];
  const pattern = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([\s,]+)|(.)/g;
  let current: Token | null = null;
  for (let match = pattern.exec(d); match; match = pattern.exec(d)) {
    if (match[4]) throw refuse("This path contains characters outside SVG path data.");
    if (match[1]) {
      current = { letter: match[1], numbers: [], text: match[1], start: match.index };
      tokens.push(current);
      if (tokens.length > INPUT_LIMITS.pathCommands) throw refuse("This path has too many commands to edit.");
    } else if (match[2]) {
      if (!current) throw refuse("Path data must start with a move command.");
      const value = Number(match[2]);
      if (!Number.isFinite(value) || Math.abs(value) > INPUT_LIMITS.coordinate) throw refuse("A path coordinate is outside the supported range.");
      current.numbers.push(value);
      current.text += match[0];
    } else if (current) current.text += match[0];
  }
  return tokens;
}

const ARITY: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

// Splits implicitly repeated parameter groups into one command each, keeping each group's own text.
function commands(tokens: Token[]): { letter: string; values: number[]; text: string }[] {
  const out: { letter: string; values: number[]; text: string }[] = [];
  for (const token of tokens) {
    const lower = token.letter.toLowerCase(), arity = ARITY[lower]!;
    if (arity === 0) { if (token.numbers.length) throw refuse("A close command cannot take numbers."); out.push({ letter: token.letter, values: [], text: token.text }); continue; }
    if (!token.numbers.length || token.numbers.length % arity) throw refuse("A path command has the wrong number of values.");
    for (let at = 0; at < token.numbers.length; at += arity) {
      // After a move, further pairs are implicit line-tos of the same relativity.
      const letter = at > 0 && lower === "m" ? (token.letter === "m" ? "l" : "L") : token.letter;
      const values = token.numbers.slice(at, at + arity);
      out.push({ letter, values, text: at === 0 ? token.text : `${letter}${values.join(" ")}` });
    }
  }
  if (out.length && out[0]!.letter.toLowerCase() !== "m") throw refuse("Path data must start with a move command.");
  return out;
}

/** Endpoint-parameterised arc to cubic pieces of at most 90 degrees (SVG 1.1 F.6.5 and F.6.6). */
export function arcToCubics(start: Point, rx: number, ry: number, rotation: number, large: boolean, sweep: boolean, end: Point): [Point, Point, Point][] {
  // A zero-length or zero-radius arc is drawn as a straight line (the caller adds it).
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (same(start, end, 0) || rx < 1e-12 || ry < 1e-12) return [];
  const phi = rotation * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (start.x - end.x) / 2, dy = (start.y - end.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const factor = (large !== sweep ? 1 : -1) * Math.sqrt(Math.max(0, numerator / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
  const cx1 = factor * rx * y1 / ry, cy1 = -factor * ry * x1 / rx;
  const cx = cos * cx1 - sin * cy1 + (start.x + end.x) / 2, cy = sin * cx1 + cos * cy1 + (start.y + end.y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const theta = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const pieces = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9)), step = delta / pieces;
  const k = 4 / 3 * Math.tan(step / 4);
  const at = (t: number) => ({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos });
  const derivative = (t: number) => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos });
  const out: [Point, Point, Point][] = [];
  for (let index = 0; index < pieces; index++) {
    const a = theta + index * step, b = a + step, p0 = at(a), p3 = index === pieces - 1 ? copy(end) : at(b), d0 = derivative(a), d3 = derivative(b);
    out.push([{ x: p0.x + k * d0.x, y: p0.y + k * d0.y }, { x: p3.x - k * d3.x, y: p3.y - k * d3.y }, p3]);
  }
  return out;
}

/** Parses path data into the anchor model; refuses anything it cannot represent exactly. */
export function parsePath(d: string): PathModel {
  const list = commands(tokenize(d));
  const subpaths: Subpath[] = [];
  let current: Subpath | null = null, point: Point = { x: 0, y: 0 }, start: Point = { x: 0, y: 0 };
  let lastCubic: Point | null = null, lastQuad: Point | null = null;
  const segment = (c1: Point | null, c2: Point | null, end: Point, origin: Origin | null) => {
    const anchors = current!.anchors;
    anchors.at(-1)!.out = c1 ? copy(c1) : null;
    anchors.push({ x: end.x, y: end.y, in: c2 ? copy(c2) : null, out: null, kind: "corner" });
    current!.origins.push(origin);
  };
  list.forEach((command, index) => {
    const lower = command.letter.toLowerCase(), relative = command.letter === lower, v = command.values;
    const abs = (x: number, y: number): Point => relative ? { x: point.x + x, y: point.y + y } : { x, y };
    const origin = (reflected: Point | null = null): Origin => ({ index, text: command.text, letter: command.letter, start: copy(point), reflected });
    if (lower === "m") {
      point = abs(v[0]!, v[1]!); start = copy(point);
      current = { anchors: [{ x: point.x, y: point.y, in: null, out: null, kind: "corner" }], closed: false, origins: [], move: origin(), closeText: null };
      current.move!.start = copy(point);
      subpaths.push(current);
      lastCubic = lastQuad = null;
      return;
    }
    if (!current) throw refuse("Path data must start with a move command.");
    if (current.closed) {
      // Drawing after Z continues from the subpath start in a new subpath.
      current = { anchors: [{ x: start.x, y: start.y, in: null, out: null, kind: "corner" }], closed: false, origins: [], move: null, closeText: null };
      subpaths.push(current);
    }
    if (lower === "z") {
      current.closed = true; current.closeText = command.text; point = copy(start); lastCubic = lastQuad = null;
      return;
    }
    if (lower === "l" || lower === "h" || lower === "v") {
      const end = lower === "l" ? abs(v[0]!, v[1]!) : lower === "h" ? { x: relative ? point.x + v[0]! : v[0]!, y: point.y } : { x: point.x, y: relative ? point.y + v[0]! : v[0]! };
      segment(null, null, end, origin()); point = end; lastCubic = lastQuad = null;
    } else if (lower === "c" || lower === "s") {
      const reflected: Point = lastCubic ? { x: 2 * point.x - lastCubic.x, y: 2 * point.y - lastCubic.y } : copy(point);
      const c1 = lower === "c" ? abs(v[0]!, v[1]!) : reflected;
      const c2 = lower === "c" ? abs(v[2]!, v[3]!) : abs(v[0]!, v[1]!), end = lower === "c" ? abs(v[4]!, v[5]!) : abs(v[2]!, v[3]!);
      segment(c1, c2, end, origin(lower === "s" ? reflected : null)); point = end; lastCubic = c2; lastQuad = null;
    } else if (lower === "q" || lower === "t") {
      const control = lower === "q" ? abs(v[0]!, v[1]!) : lastQuad ? { x: 2 * point.x - lastQuad.x, y: 2 * point.y - lastQuad.y } : copy(point);
      const end = lower === "q" ? abs(v[2]!, v[3]!) : abs(v[0]!, v[1]!);
      // Degree elevation: exact.
      const c1 = { x: point.x + 2 / 3 * (control.x - point.x), y: point.y + 2 / 3 * (control.y - point.y) };
      const c2 = { x: end.x + 2 / 3 * (control.x - end.x), y: end.y + 2 / 3 * (control.y - end.y) };
      segment(c1, c2, end, origin(lower === "t" ? control : null)); point = end; lastQuad = control; lastCubic = null;
    } else {
      const end = abs(v[5]!, v[6]!);
      if ((v[3] !== 0 && v[3] !== 1) || (v[4] !== 0 && v[4] !== 1)) throw refuse("An arc flag must be 0 or 1.");
      const pieces = arcToCubics(point, v[0]!, v[1]!, v[2]!, v[3] === 1, v[4] === 1, end);
      if (!pieces.length) segment(null, null, end, origin());
      // Every piece of one arc shares its origin, so an untouched arc is written back as the arc.
      for (const [c1, c2, p] of pieces) segment(c1, c2, p, origin());
      point = end; lastCubic = lastQuad = null;
    }
  });
  for (const subpath of subpaths) {
    mergeClosure(subpath);
    // Handles pointing opposite ways along one line make a smooth anchor (as S and T draw them).
    for (const anchor of subpath.anchors) if (opposite(anchor)) anchor.kind = "smooth";
  }
  return { subpaths, source: d, changed: false };
}

function opposite(anchor: Anchor): boolean {
  if (!anchor.in || !anchor.out) return false;
  const ax = anchor.in.x - anchor.x, ay = anchor.in.y - anchor.y, bx = anchor.out.x - anchor.x, by = anchor.out.y - anchor.y;
  const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
  return lengths > 1e-12 && Math.abs(ax * by - ay * bx) <= 1e-9 * lengths && ax * bx + ay * by < 0;
}

// A closed subpath whose last anchor lands on its first (within 1e-7) has one anchor there; the
// final segment's incoming handle moves to the first anchor.
function mergeClosure(subpath: Subpath) {
  const { anchors } = subpath;
  if (!subpath.closed || anchors.length < 2 || !same(anchors[0]!, anchors.at(-1)!, EPSILON_CLOSE)) return;
  const last = anchors.pop()!;
  anchors[0]!.in = last.in;
  (subpath as Subpath & { mergedClosure?: boolean }).mergedClosure = true;
}

// ---- Serialization ----

/** The fewest decimals (up to 10) that keep `value` within 5e-5, written without exponent. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) > INPUT_LIMITS.coordinate) throw refuse("An edited coordinate is outside the supported range.");
  for (let digits = 0; digits <= 10; digits++) {
    const text = value.toFixed(digits);
    if (Math.abs(Number(text) - value) <= PRECISION) return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text === "-0" ? "0" : text;
  }
  return value.toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
}
const pair = (point: Point) => `${formatNumber(point.x)} ${formatNumber(point.y)}`;

interface Piece { from: Anchor; to: Anchor; origin: Origin | null }
function pieces(subpath: Subpath): Piece[] {
  const { anchors, origins } = subpath, list: Piece[] = [];
  for (let index = 1; index < anchors.length; index++) list.push({ from: anchors[index - 1]!, to: anchors[index]!, origin: origins[index - 1] ?? null });
  if ((subpath as Subpath & { mergedClosure?: boolean }).mergedClosure && anchors.length)
    list.push({ from: anchors.at(-1)!, to: anchors[0]!, origin: origins[anchors.length - 1] ?? null });
  return list;
}

/**
 * Writes the model back. An unchanged model returns its source exactly. Otherwise each source command
 * whose whole geometry (and, for a relative or reflected command, its start point and implied control)
 * is unchanged keeps its original text; everything else is written as absolute L or C.
 */
export function serializePath(model: PathModel, original?: PathModel): string {
  if (!model.changed && original === undefined) return model.source;
  const base = original ?? parsePath(model.source);
  const unchanged = new Map<number, boolean>();
  const reference = new Map<number, Piece[]>();
  for (const subpath of base.subpaths) for (const piece of pieces(subpath)) if (piece.origin) {
    const list = reference.get(piece.origin.index) ?? [];
    list.push(piece);
    reference.set(piece.origin.index, list);
  }
  const current = new Map<number, Piece[]>();
  for (const subpath of model.subpaths) for (const piece of pieces(subpath)) if (piece.origin) {
    const list = current.get(piece.origin.index) ?? [];
    list.push(piece);
    current.set(piece.origin.index, list);
  }
  for (const [index, list] of current) {
    const before = reference.get(index);
    unchanged.set(index, Boolean(before && before.length === list.length && list.every((piece, at) => {
      const old = before[at]!;
      return same(piece.from, old.from) && same(piece.to, old.to) && same(piece.from.out, old.from.out) && same(piece.to.in, old.to.in);
    })));
  }
  const out: string[] = [];
  for (const subpath of model.subpaths) {
    const first = subpath.anchors[0];
    if (!first) continue;
    const moveKept = subpath.move && base.subpaths.some(item => item.move?.index === subpath.move!.index && same(item.anchors[0] ?? null, first));
    out.push(moveKept && subpath.move!.letter === "M" ? subpath.move!.text.trim() : `M${pair(first)}`);
    // What the previous written command leaves for a reflection: S reflects the last cubic control,
    // T the last quadratic control; anything else reflects the current point.
    let previous: { kind: "cubic" | "quadratic" | "other"; control: Point | null; quadratic: Point | null } = { kind: "other", control: null, quadratic: null };
    const written = new Set<number>();
    for (const piece of pieces(subpath)) {
      const origin = piece.origin, letter = origin?.letter ?? "";
      const relative = letter !== letter.toUpperCase();
      const reflection = "Ss".includes(letter) && letter ? (previous.kind === "cubic" && previous.control
        ? { x: 2 * piece.from.x - previous.control.x, y: 2 * piece.from.y - previous.control.y } : copy(piece.from))
        : "Tt".includes(letter) && letter ? (previous.kind === "quadratic" && previous.quadratic
          ? { x: 2 * piece.from.x - previous.quadratic.x, y: 2 * piece.from.y - previous.quadratic.y } : copy(piece.from)) : null;
      // A relative command needs the same start point; a reflected one also the same implied control.
      const keep = Boolean(origin && unchanged.get(origin.index) && (!relative || same(origin.start, piece.from)) &&
        (reflection === null || same(reflection, origin.reflected)));
      if (keep && origin) {
        if (!written.has(origin.index)) { out.push(origin.text.trim()); written.add(origin.index); }
        const lower = letter.toLowerCase();
        previous = lower === "c" || lower === "s" ? { kind: "cubic", control: piece.to.in, quadratic: null }
          : lower === "q" || lower === "t" ? { kind: "quadratic", control: null, quadratic: lower === "t" ? origin.reflected : quadraticControl(piece) }
          : { kind: "other", control: null, quadratic: null };
      } else if (!piece.from.out && !piece.to.in) {
        out.push(`L${pair(piece.to)}`);
        previous = { kind: "other", control: null, quadratic: null };
      } else {
        out.push(`C${pair(piece.from.out ?? piece.from)} ${pair(piece.to.in ?? piece.to)} ${pair(piece.to)}`);
        previous = { kind: "cubic", control: piece.to.in ?? piece.to, quadratic: null };
      }
    }
    if (subpath.closed) out.push(subpath.closeText?.trim() || "Z");
  }
  return out.join(" ");
}

// The quadratic control a degree-elevated segment came from (exact inverse of the 2/3 rule).
function quadraticControl(piece: Piece): Point | null {
  if (!piece.from.out) return null;
  return { x: piece.from.x + 1.5 * (piece.from.out.x - piece.from.x), y: piece.from.y + 1.5 * (piece.from.out.y - piece.from.y) };
}

// ---- Editing operations (each returns a new model; the input stays unchanged) ----

function edit(model: PathModel, change: (subpaths: Subpath[]) => void): PathModel {
  const subpaths = model.subpaths.map(subpath => ({ ...subpath, anchors: subpath.anchors.map(anchor => ({ ...anchor, in: anchor.in && copy(anchor.in), out: anchor.out && copy(anchor.out) })), origins: [...subpath.origins] }));
  change(subpaths);
  return { subpaths, source: model.source, changed: true };
}
const anchorAt = (subpaths: Subpath[], path: number, index: number) => {
  const anchor = subpaths[path]?.anchors[index];
  if (!anchor) throw refuse("That point no longer exists.");
  return anchor;
};

/** Moves an anchor with both its handles. */
export function moveAnchor(model: PathModel, path: number, index: number, dx: number, dy: number): PathModel {
  return edit(model, subpaths => {
    const anchor = anchorAt(subpaths, path, index);
    anchor.x += dx; anchor.y += dy;
    if (anchor.in) { anchor.in.x += dx; anchor.in.y += dy; }
    if (anchor.out) { anchor.out.x += dx; anchor.out.y += dy; }
  });
}

/** Moves one handle; a smooth anchor turns the other handle to stay collinear (keeping its length) unless `independent`. */
export function moveHandle(model: PathModel, path: number, index: number, side: "in" | "out", to: Point, independent = false): PathModel {
  return edit(model, subpaths => {
    const anchor = anchorAt(subpaths, path, index);
    anchor[side] = copy(to);
    const other = side === "in" ? "out" : "in";
    if (independent) { anchor.kind = "corner"; return; }
    const opposite = anchor[other];
    if (anchor.kind !== "smooth" || !opposite) return;
    const length = Math.hypot(opposite.x - anchor.x, opposite.y - anchor.y), dx = anchor.x - to.x, dy = anchor.y - to.y, norm = Math.hypot(dx, dy);
    if (norm > 1e-12) anchor[other] = { x: anchor.x + dx / norm * length, y: anchor.y + dy / norm * length };
  });
}

/** Smooth aligns the two handles through the anchor (averaging their directions); corner frees them. */
export function setAnchorKind(model: PathModel, path: number, index: number, kind: AnchorKind): PathModel {
  return edit(model, subpaths => {
    const anchor = anchorAt(subpaths, path, index);
    anchor.kind = kind;
    if (kind !== "smooth" || !anchor.in || !anchor.out) return;
    const lin = Math.hypot(anchor.in.x - anchor.x, anchor.in.y - anchor.y), lout = Math.hypot(anchor.out.x - anchor.x, anchor.out.y - anchor.y);
    let dx = (anchor.out.x - anchor.x) / (lout || 1) - (anchor.in.x - anchor.x) / (lin || 1), dy = (anchor.out.y - anchor.y) / (lout || 1) - (anchor.in.y - anchor.y) / (lin || 1);
    const norm = Math.hypot(dx, dy) || 1; dx /= norm; dy /= norm;
    anchor.out = { x: anchor.x + dx * lout, y: anchor.y + dy * lout };
    anchor.in = { x: anchor.x - dx * lin, y: anchor.y - dy * lin };
  });
}

/** de Casteljau at `t`: the exact two halves of a cubic. */
export function splitCubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): [Point, Point, Point, Point, Point] {
  const lerp = (a: Point, b: Point) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const a = lerp(p0, p1), b = lerp(p1, p2), c = lerp(p2, p3), d = lerp(a, b), e = lerp(b, c), m = lerp(d, e);
  return [a, d, m, e, c];
}

/** Adds an anchor on segment `segment` (from anchor `segment` to the next) at `t`, without changing the shape. */
export function insertAnchor(model: PathModel, path: number, segment: number, t: number): PathModel {
  if (!(t > 0 && t < 1)) throw refuse("A new point must lie inside a segment.");
  return edit(model, subpaths => {
    const subpath = subpaths[path];
    if (!subpath) throw refuse("That path no longer exists.");
    const closing = (subpath as Subpath & { mergedClosure?: boolean }).mergedClosure && segment === subpath.anchors.length - 1;
    const from = anchorAt(subpaths, path, segment), to = closing ? subpath.anchors[0]! : anchorAt(subpaths, path, segment + 1);
    let added: Anchor;
    if (!from.out && !to.in) added = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, in: null, out: null, kind: "corner" };
    else {
      const [a, d, m, e, c] = splitCubic(from, from.out ?? from, to.in ?? to, to, t);
      from.out = a; to.in = c;
      added = { x: m.x, y: m.y, in: d, out: e, kind: "smooth" };
    }
    subpath.anchors.splice(segment + 1, 0, added);
    // Both halves are new geometry: neither keeps the source command's text.
    subpath.origins.splice(segment, 1, null, null);
  });
}

/** Removes an anchor; its neighbours keep their outer handles. A subpath keeps at least two anchors. */
export function deleteAnchor(model: PathModel, path: number, index: number): PathModel {
  return edit(model, subpaths => {
    const subpath = subpaths[path];
    if (!subpath || subpath.anchors.length <= 2) throw refuse("A path needs at least two points.");
    anchorAt(subpaths, path, index);
    subpath.anchors.splice(index, 1);
    subpath.origins.splice(Math.max(0, index - 1), index === 0 ? 1 : 2, ...(index === 0 || index === subpath.anchors.length ? [] : [null]));
  });
}

/** Opens a closed subpath at an anchor, or splits an open one into two there. */
export function splitAt(model: PathModel, path: number, index: number): PathModel {
  return edit(model, subpaths => {
    const subpath = subpaths[path];
    if (!subpath) throw refuse("That path no longer exists.");
    anchorAt(subpaths, path, index);
    if (subpath.closed) {
      const anchors = [...subpath.anchors.slice(index), ...subpath.anchors.slice(0, index)];
      const startCopy = { ...anchors[0]!, in: anchors[0]!.in && copy(anchors[0]!.in), out: null };
      anchors[0] = { ...anchors[0]!, in: null };
      subpaths[path] = { anchors: [...anchors, startCopy], closed: false, origins: anchors.map(() => null), move: null, closeText: null };
      return;
    }
    if (index === 0 || index === subpath.anchors.length - 1) throw refuse("Split an open path at an inner point.");
    const head = subpath.anchors.slice(0, index + 1), tail = subpath.anchors.slice(index);
    const joint = tail[0]!;
    head[index] = { ...joint, out: null };
    tail[0] = { ...joint, in: null };
    subpaths.splice(path, 1, { anchors: head, closed: false, origins: subpath.origins.slice(0, index), move: subpath.move, closeText: null },
      { anchors: tail, closed: false, origins: subpath.origins.slice(index), move: null, closeText: null });
  });
}

/** Joins the end of open subpath `a` to the start of open subpath `b` when they coincide within 1e-3. */
export function joinEndpoints(model: PathModel, a: number, b: number): PathModel {
  return edit(model, subpaths => {
    const first = subpaths[a], second = subpaths[b];
    if (!first || !second || first.closed || second.closed) throw refuse("Only open paths can be joined.");
    const end = first.anchors.at(-1)!, start = second.anchors[0]!;
    if (!same(end, start, EPSILON_JOIN)) throw refuse("Endpoints must coincide to be joined.");
    if (a === b) { first.closed = true; first.anchors[0]!.in = end.in; first.anchors.pop(); (first as Subpath & { mergedClosure?: boolean }).mergedClosure = true; first.closeText = null; return; }
    end.out = start.out;
    first.anchors.push(...second.anchors.slice(1));
    first.origins.push(...second.origins);
    subpaths.splice(b, 1);
  });
}

// ---- Measurement ----

export function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return { x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y };
}

/** Points sampled along every segment (and the implied closing line), for distance checks and hit testing. */
export function samplePath(model: PathModel, perSegment = 32): Point[][] {
  return model.subpaths.map(subpath => {
    const points = pieces(subpath).flatMap(piece => Array.from({ length: perSegment + 1 },
      (_, step) => cubicPoint(piece.from, piece.from.out ?? piece.from, piece.to.in ?? piece.to, piece.to, step / perSegment)));
    const first = subpath.anchors[0], last = subpath.anchors.at(-1);
    if (subpath.closed && first && last && !(subpath as Subpath & { mergedClosure?: boolean }).mergedClosure)
      for (let step = 0; step <= perSegment; step++) points.push({ x: last.x + (first.x - last.x) * step / perSegment, y: last.y + (first.y - last.y) * step / perSegment });
    return points.length ? points : first ? [{ x: first.x, y: first.y }] : [];
  });
}

/** The segment and parameter nearest to `point` within `tolerance`, for adding an anchor under the pointer. */
export function nearestSegment(model: PathModel, point: Point, tolerance: number): { path: number; segment: number; t: number } | null {
  let found: { path: number; segment: number; t: number } | null = null, nearest = tolerance;
  model.subpaths.forEach((subpath, path) => pieces(subpath).forEach((piece, segment) => {
    for (let step = 1; step < 64; step++) {
      const t = step / 64, at = cubicPoint(piece.from, piece.from.out ?? piece.from, piece.to.in ?? piece.to, piece.to, t);
      const distance = Math.hypot(at.x - point.x, at.y - point.y);
      if (distance <= nearest) { nearest = distance; found = { path, segment, t }; }
    }
  }));
  return found;
}
