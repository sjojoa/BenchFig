import { plotTransform, type LinearTransform } from "../plots/transform";
import { InputError, INPUT_LIMITS } from "../security/input";
import type { ComponentDefinition, ProjectObject, RepeatArrangement } from "./schema";
import { pathCopies, pathSlots } from "./pathRepeat";

// Semantic traversal of a figure: groups, component instances (which draw their definition) and
// repeats (which draw their source once per copy). Validation, budgets, plot preparation, credits and
// rendering all walk the same structure, so nothing is materialised before it is known to fit.

export const REPEAT_LIMITS = Object.freeze({ count: 200, gridSide: 32, gridCells: 400 });

/** How many copies an arrangement makes; refuses a grid over 400 cells with its own message. */
export function repeatCount(arrangement: RepeatArrangement): number {
  if (arrangement.kind === "grid") {
    const cells = arrangement.rows * arrangement.columns;
    if (cells > REPEAT_LIMITS.gridCells)
      throw new InputError("repeat_limit", `A grid repeat has at most ${REPEAT_LIMITS.gridCells} copies; ${arrangement.rows} × ${arrangement.columns} makes ${cells}.`);
    return cells;
  }
  if (arrangement.kind === "path") {
    const slots = pathSlots(arrangement);
    if (slots > REPEAT_LIMITS.count)
      throw new InputError("repeat_limit", `A path repeat has at most ${REPEAT_LIMITS.count} copies; this spacing makes ${slots}. Increase the spacing.`);
    return pathCopies(arrangement).length;
  }
  return arrangement.count;
}

/** Where each copy goes relative to the source: the first copy is the source itself and never moves. */
export function repeatPlacements(arrangement: RepeatArrangement): { dx: number; dy: number; angle: number }[] {
  const count = repeatCount(arrangement);
  if (arrangement.kind === "path") return pathCopies(arrangement).map(({ dx, dy, angle }) => ({ dx, dy, angle }));
  if (arrangement.kind === "linear")
    return Array.from({ length: count }, (_, index) => ({ dx: index * arrangement.spacingX, dy: index * arrangement.spacingY, angle: 0 }));
  if (arrangement.kind === "grid")
    return Array.from({ length: count }, (_, index) => ({ dx: (index % arrangement.columns) * arrangement.spacingX,
      dy: Math.floor(index / arrangement.columns) * arrangement.spacingY, angle: 0 }));
  // Radial: copies on a circle through the source, turned with it; a full turn spaces them evenly.
  const span = arrangement.endAngle - arrangement.startAngle, full = Math.abs(span) >= 360 - 1e-9;
  const step = count < 2 ? 0 : full ? span / count : span / (count - 1);
  const start = arrangement.startAngle * Math.PI / 180, r = arrangement.radius;
  return Array.from({ length: count }, (_, index) => {
    const turn = index * step, angle = start + turn * Math.PI / 180;
    return { dx: r * (Math.cos(angle) - Math.cos(start)), dy: r * (Math.sin(angle) - Math.sin(start)), angle: turn };
  });
}

export interface SemanticVisit {
  /** The parent's linear transform (scale, rotation) composed down to this object. */
  parent: LinearTransform;
  /** How many times this object is drawn (copies of enclosing repeats multiply). */
  multiplicity: number;
  depth: number;
  /** The definition whose own tree this object belongs to, or null for the figure's own objects. */
  owner: string | null;
}

export interface SemanticOptions {
  components: readonly ComponentDefinition[];
  /** Called for every object reached, before its contents. */
  visit: (object: ProjectObject, context: SemanticVisit) => void;
}

/**
 * Walks `objects` and everything they draw. Refuses missing or cyclic component references, a repeat
 * inside a repeat's source (directly or through a definition) and excessive nesting, before any visit
 * of the offending contents.
 */
export function walkSemantic(objects: readonly ProjectObject[], options: SemanticOptions, parent: LinearTransform = [1, 0, 0, 1],
  multiplicity = 1, depth = 0, stack: readonly string[] = [], inRepeat = false, owner: string | null = null) {
  const definitions = new Map(options.components.map(definition => [definition.id, definition]));
  const walk = (items: readonly ProjectObject[], matrix: LinearTransform, times: number, level: number, chain: readonly string[], repeated: boolean, tree: string | null) => {
    if (level > INPUT_LIMITS.jsonDepth) throw new InputError("input_complexity", "Project nesting exceeds the supported limit.");
    for (const object of items) {
      options.visit(object, { parent: matrix, multiplicity: times, depth: level, owner: tree });
      const own = plotTransform(matrix, object).matrix;
      if (object.kind === "group") walk(object.children, own, times, level + 1, chain, repeated, tree);
      else if (object.kind === "component") {
        const definition = definitions.get(object.componentId);
        if (!definition) throw new InputError("missing_component", "A component instance refers to a component that does not exist.");
        if (chain.includes(definition.id)) throw new InputError("component_cycle", "A component cannot contain an instance of itself.");
        walk([definition.object], own, times, level + 1, [...chain, definition.id], repeated, definition.id);
      } else if (object.kind === "repeat") {
        if (repeated) throw new InputError("repeat_nested", "A repeat cannot repeat another repeat, directly or inside a component.");
        walk([object.source], own, times * repeatCount(object.arrangement), level + 1, chain, true, tree);
      }
    }
  };
  walk(objects, parent, multiplicity, depth, stack, inRepeat, owner);
}

/** Every plot drawn anywhere: in the figure, inside definitions and in repeat sources. */
export function allPlots(objects: readonly ProjectObject[], components: readonly ComponentDefinition[]): Extract<ProjectObject, { kind: "plot" }>[] {
  const found: Extract<ProjectObject, { kind: "plot" }>[] = [];
  const collect = (items: readonly ProjectObject[]) => items.forEach(item => {
    if (item.kind === "plot") found.push(item);
    if (item.kind === "group") collect(item.children);
    if (item.kind === "repeat") collect([item.source]);
  });
  collect(objects);
  for (const definition of components) collect([definition.object]);
  return found;
}

let generated = 0;
const freshId = () => globalThis.crypto?.randomUUID?.() ?? `expanded-${Date.now()}-${++generated}`;

/** A copy of `object` with fresh IDs throughout, attachments inside it remapped to the copies. */
export function withFreshIds(object: ProjectObject, ids = new Map<string, string>()): ProjectObject {
  const copy = structuredClone(object);
  const renew = (item: ProjectObject) => {
    const next = freshId();
    ids.set(item.id, next);
    item.id = next;
    if (item.kind === "group") item.children.forEach(renew);
    if (item.kind === "repeat") renew(item.source);
  };
  renew(copy);
  const remap = (item: ProjectObject) => {
    if (item.kind === "connector") {
      if (item.start && ids.has(item.start.objectId)) item.start = { ...item.start, objectId: ids.get(item.start.objectId)! };
      if (item.end && ids.has(item.end.objectId)) item.end = { ...item.end, objectId: ids.get(item.end.objectId)! };
    }
    if (item.kind === "group") item.children.forEach(remap);
    if (item.kind === "repeat") remap(item.source);
  };
  remap(copy);
  return copy;
}

/**
 * The plain group an instance or a repeat draws (Detach and Expand): fresh IDs, the same placement,
 * nothing linked any more. Nested instances and repeats stay instances and repeats inside it.
 */
export function expandToGroup(object: Extract<ProjectObject, { kind: "component" | "repeat" }>, components: readonly ComponentDefinition[]): Extract<ProjectObject, { kind: "group" }> {
  const { name, x, y, width, height, scaleX, scaleY, angle, opacity, visible, locked } = object;
  let children: ProjectObject[];
  if (object.kind === "component") {
    const definition = components.find(item => item.id === object.componentId);
    if (!definition) throw new InputError("missing_component", "A component instance refers to a component that does not exist.");
    const child = withFreshIds(definition.object);
    if (object.tint) tintTree(child, object.tint.color);
    children = [child];
  } else {
    children = repeatPlacements(object.arrangement).map(placement => {
      const child = withFreshIds(object.source);
      return { ...child, x: child.x + placement.dx, y: child.y + placement.dy, angle: child.angle + placement.angle };
    });
  }
  return { id: freshId(), name, kind: "group", x, y, width, height, scaleX, scaleY, angle, opacity, visible, locked,
    fill: null, stroke: null, strokeWidth: 0, children };
}

/** An instance tint paints every filled part, and every drawing, of what it shows, as a drawing's color override does. */
/** The artwork a tint recolours in `object`: drawings reached through groups, as tintTree paints them. */
export function tintedAssets(object: ProjectObject): string[] {
  if (object.kind === "group") return object.children.flatMap(tintedAssets);
  return object.kind === "svg" ? [object.assetId] : [];
}

export function tintTree(object: ProjectObject, color: string) {
  if (object.kind === "group") { object.children.forEach(child => tintTree(child, color)); return; }
  if (object.kind === "svg" || (object.fill !== null && object.kind !== "plot" && object.kind !== "image")) { object.fill = color; delete object.fillRef; }
}
