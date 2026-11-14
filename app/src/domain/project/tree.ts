import { InputError } from "../security/input";
import type { ProjectObject } from "./schema";

// Object tree traversal and invariants for nested groups. Format 5 already stores groups with their
// children in local coordinates (relative to the group's centre, before its scale and rotation);
// nothing here adds a persisted field.

export type GroupObject = Extract<ProjectObject, { kind: "group" }>;

/** Visits every object depth-first, front of the list first, with its parent group and depth. */
export function walkObjects(objects: readonly ProjectObject[], visit: (object: ProjectObject, parent: GroupObject | null, depth: number) => void,
  parent: GroupObject | null = null, depth = 0) {
  for (const object of objects) {
    visit(object, parent, depth);
    if (object.kind === "group") walkObjects(object.children, visit, object, depth + 1);
  }
}

/** The chain from a top-level object down to `id` (inclusive), or null when absent. */
export function objectPath(objects: readonly ProjectObject[], id: string): ProjectObject[] | null {
  for (const object of objects) {
    if (object.id === id) return [object];
    if (object.kind === "group") {
      const below = objectPath(object.children, id);
      if (below) return [object, ...below];
    }
  }
  return null;
}

/** Hidden or locked through the object itself or any ancestor. */
export function effectiveState(objects: readonly ProjectObject[], id: string): { visible: boolean; locked: boolean } | null {
  const path = objectPath(objects, id);
  return path ? { visible: path.every(item => item.visible), locked: path.some(item => item.locked) } : null;
}

/** A copy of the tree with `id` replaced by `next` wherever it is nested. */
export function replaceObject(objects: readonly ProjectObject[], id: string, next: ProjectObject): ProjectObject[] {
  return objects.map(object => object.id === id ? next
    : object.kind === "group" ? { ...object, children: replaceObject(object.children, id, next) } : object);
}

/** A 2D affine transform [a, b, c, d, e, f]. */
export type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(left: Matrix, right: Matrix): Matrix {
  return [left[0] * right[0] + left[2] * right[1], left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3], left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4], left[1] * right[4] + left[3] * right[5] + left[5]];
}

export function invert(matrix: Matrix): Matrix {
  const [a, b, c, d, e, f] = matrix, determinant = a * d - b * c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) throw new InputError("transform_limit", "A group transform cannot be inverted.");
  return [d / determinant, -b / determinant, -c / determinant, a / determinant, (c * f - d * e) / determinant, (b * e - a * f) / determinant];
}

/** An object's own placement: translate to its centre, rotate, then scale. */
export function localMatrix(object: Pick<ProjectObject, "x" | "y" | "angle" | "scaleX" | "scaleY">): Matrix {
  const radians = object.angle * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  return [cos * object.scaleX, sin * object.scaleX, -sin * object.scaleY, cos * object.scaleY, object.x, object.y];
}

/** The document-space transform of `id`, through every ancestor. */
export function worldMatrix(objects: readonly ProjectObject[], id: string): Matrix | null {
  const path = objectPath(objects, id);
  return path ? path.reduce<Matrix>((matrix, object) => multiply(matrix, localMatrix(object)), IDENTITY) : null;
}

/** Placement (centre, rotation, scale) from a transform without skew; throws when it is skewed. */
export function decompose(matrix: Matrix): Pick<ProjectObject, "x" | "y" | "angle" | "scaleX" | "scaleY"> {
  const [a, b, c, d, e, f] = matrix;
  const scaleX = Math.hypot(a, b), determinant = a * d - b * c, scaleY = determinant / scaleX;
  const skew = (a * c + b * d) / (scaleX * scaleX);
  if (scaleX < 1e-9 || scaleY <= 1e-9 || Math.abs(skew) > 1e-6)
    throw new InputError("transform_limit", "This move would skew or mirror the object; ungroup the scaled parent first.");
  return { x: e, y: f, angle: Math.atan2(b, a) * 180 / Math.PI, scaleX, scaleY };
}

/**
 * Checks a move of `id` into `targetId` (null for the page) at `index` before anything changes:
 * the object and target must exist, the target must be a group that is neither the object nor one of
 * its descendants, and the index must be within the target's children (after removal).
 */
export function checkReparent(objects: readonly ProjectObject[], id: string, targetId: string | null, index: number) {
  const path = objectPath(objects, id);
  if (!path) throw new InputError("missing_object", "The object to move no longer exists.");
  const target = targetId === null ? null : objectPath(objects, targetId)?.at(-1);
  if (targetId !== null && (!target || target.kind !== "group")) throw new InputError("invalid_target", "Objects can only be moved into a group.");
  if (targetId !== null && objectPath(objects, targetId)!.some(item => item.id === id))
    throw new InputError("reparent_cycle", "A group cannot be moved into itself or one of its own groups.");
  const siblings = targetId === null ? objects : (target as GroupObject).children;
  const remaining = siblings.filter(item => item.id !== id).length;
  if (!Number.isInteger(index) || index < 0 || index > remaining) throw new InputError("invalid_index", "The layer position is out of range.");
}

/**
 * Moves `id` into `targetId` (null for the page) at `index` (in list order, back to front), keeping
 * its document placement: its local transform is recomputed for the new parent.
 */
export function reparent(objects: readonly ProjectObject[], id: string, targetId: string | null, index: number): ProjectObject[] {
  checkReparent(objects, id, targetId, index);
  const world = worldMatrix(objects, id)!;
  const moving = structuredClone(objectPath(objects, id)!.at(-1)!);
  const remove = (items: readonly ProjectObject[]): ProjectObject[] => items.filter(item => item.id !== id)
    .map(item => item.kind === "group" ? { ...item, children: remove(item.children) } : item);
  const without = remove(objects);
  const parentWorld = targetId === null ? IDENTITY : worldMatrix(without, targetId)!;
  Object.assign(moving, decompose(multiply(invert(parentWorld), world)));
  if (targetId === null) return [...without.slice(0, index), moving, ...without.slice(index)];
  const insert = (items: ProjectObject[]): ProjectObject[] => items.map(item => item.kind !== "group" ? item
    : item.id === targetId ? { ...item, children: [...item.children.slice(0, index), moving, ...item.children.slice(index)] }
      : { ...item, children: insert(item.children) });
  return insert(without);
}
