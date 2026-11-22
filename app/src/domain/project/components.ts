import { product } from "../../product";
import { InputError } from "../security/input";
import { COMPONENT_LIMIT, type ComponentDefinition, type OpenBioFigureProject, type ProjectObject, type RepeatArrangement } from "./schema";
import { expandToGroup, repeatPlacements, tintedAssets } from "./semantic";
import { eraseFromPath, extendPath, insertIndex, reshapePath, strokePoints } from "./pathRepeat";

// Component and repeat lifecycle as project transformations: each returns a new project (validated by
// the caller as one undo step) and how many objects it changed.

export interface StructureChange { project: OpenBioFigureProject; affected: number; id: string }

const freshId = () => globalThis.crypto.randomUUID();
const componentId = (project: OpenBioFigureProject, name: string) => {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "component";
  const taken = new Set(project.components.map(item => item.id));
  let id = base;
  for (let index = 2; taken.has(id); index++) id = `${base}-${index}`;
  return id;
};
const missing = () => new InputError("missing_object", "The selected object no longer exists.");

function eachObject(objects: ProjectObject[], visit: (object: ProjectObject, siblings: ProjectObject[], index: number) => void) {
  objects.forEach((object, index) => {
    visit(object, objects, index);
    if (object.kind === "group") eachObject(object.children, visit);
  });
}

// Connectors attached to `from` attach to `to` instead, anywhere in the figure.
function remapAttachments(objects: ProjectObject[], from: string, to: string) {
  eachObject(objects, object => {
    if (object.kind !== "connector") return;
    if (object.start?.objectId === from) object.start = { ...object.start, objectId: to };
    if (object.end?.objectId === from) object.end = { ...object.end, objectId: to };
  });
}

// An object that stops being a top-level group stops being an export panel, in the same step.
function pruneRegions(project: OpenBioFigureProject) {
  const panels = new Set(project.objects.filter(object => object.kind === "group").map(object => object.id));
  project.document.export.regions = project.document.export.regions.filter(id => panels.has(id));
}

/** Instances of a component anywhere in the figure, including inside other definitions. */
export function instanceCount(project: OpenBioFigureProject, id: string): number {
  let count = 0;
  const visit = (objects: ProjectObject[]) => objects.forEach(object => {
    if (object.kind === "component" && object.componentId === id) count++;
    if (object.kind === "group") visit(object.children);
    if (object.kind === "repeat") visit([object.source]);
  });
  visit(project.objects);
  for (const definition of project.components) visit([definition.object]);
  return count;
}

/** Turns a top-level object into a component definition and puts an instance in its place. */
export function makeComponent(source: OpenBioFigureProject, objectId: string, name: string): StructureChange {
  const project = structuredClone(source);
  if (project.components.length >= COMPONENT_LIMIT) throw new InputError("component_limit", `A figure holds at most ${COMPONENT_LIMIT} components.`);
  const index = project.objects.findIndex(object => object.id === objectId);
  if (index < 0) throw missing();
  const object = project.objects[index]!;
  if (object.kind === "repeat") throw new InputError("invalid_target", "Expand the repeat before making it a component.");
  const id = componentId(project, name);
  const naturalSize = { width: Math.max(0.1, object.width * object.scaleX), height: Math.max(0.1, object.height * object.scaleY) };
  // The definition is drawn about the instance's centre, upright and at its own size.
  project.components.push({ id, name: name.slice(0, 128) || "Component", naturalSize, object: { ...object, x: 0, y: 0 } });
  const instance: ProjectObject = { id: freshId(), name: object.name, kind: "component", x: object.x, y: object.y, width: naturalSize.width,
    height: naturalSize.height, scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: object.visible, locked: false, fill: null, stroke: null,
    strokeWidth: 0, componentId: id, tint: null };
  project.objects[index] = instance;
  remapAttachments(project.objects, objectId, instance.id);
  pruneRegions(project);
  return { project, affected: 1, id: instance.id };
}

/** Adds an instance of a component at `point` (page coordinates). */
export function insertInstance(source: OpenBioFigureProject, id: string, point: { x: number; y: number }): StructureChange {
  const project = structuredClone(source);
  const definition = project.components.find(item => item.id === id);
  if (!definition) throw new InputError("missing_component", "This component no longer exists.");
  const instance: ProjectObject = { id: freshId(), name: definition.name, kind: "component", x: point.x, y: point.y,
    width: definition.naturalSize.width, height: definition.naturalSize.height, scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true,
    locked: false, fill: null, stroke: null, strokeWidth: 0, componentId: id, tint: null };
  project.objects.push(instance);
  return { project, affected: 1, id: instance.id };
}

/**
 * Replaces a definition's drawing (after it was edited inside an instance). Every instance takes the new
 * natural size, so each keeps its own scale: an instance drawn at twice the old size is drawn at twice
 * the new one. Other components and unlinked objects are unchanged.
 */
export function redefineComponent(source: OpenBioFigureProject, id: string, object: ProjectObject, naturalSize: ComponentDefinition["naturalSize"]): StructureChange {
  const project = structuredClone(source);
  const definition = project.components.find(item => item.id === id);
  if (!definition) throw new InputError("missing_component", "This component no longer exists.");
  definition.object = structuredClone(object);
  definition.naturalSize = { width: Math.max(0.1, naturalSize.width), height: Math.max(0.1, naturalSize.height) };
  let affected = 0;
  const visit = (objects: ProjectObject[]) => objects.forEach(item => {
    if (item.kind === "component" && item.componentId === id) { item.width = definition.naturalSize.width; item.height = definition.naturalSize.height; affected++; }
    if (item.kind === "group") visit(item.children);
    if (item.kind === "repeat") visit([item.source]);
  });
  visit(project.objects);
  for (const other of project.components) visit([other.object]);
  return { project, affected, id };
}

/**
 * Sets, links or clears an instance's tint. A linked tint stores the swatch's current colour as its
 * resolved value; a literal tint has no link. Null clears it. Returns the instance's own ID.
 */
export function setInstanceTint(source: OpenBioFigureProject, id: string, tint: { color: string; ref?: string } | null): StructureChange {
  const project = structuredClone(source);
  let found: Extract<ProjectObject, { kind: "component" }> | null = null;
  eachObject(project.objects, object => { if (object.id === id && object.kind === "component") found = object; });
  if (!found) throw missing();
  const instance = found as Extract<ProjectObject, { kind: "component" }>;
  if (tint?.ref !== undefined) {
    const swatch = project.styles.colors.find(item => item.id === tint.ref);
    if (!swatch) throw new InputError("missing_style", "This palette color no longer exists.");
    instance.tint = { color: swatch.color, ref: swatch.id };
  } else instance.tint = tint ? { color: tint.color } : null;
  if (instance.tint) noteTintedArtwork(project, instance.componentId);
  return { project, affected: 1, id };
}

/** A tint recolours the drawings its component shows: each is recorded as modified, as a colour override is. */
export function noteTintedArtwork(project: OpenBioFigureProject, componentId: string) {
  const definition = project.components.find(item => item.id === componentId);
  if (!definition) return;
  const ids = new Set(tintedAssets(definition.object)), note = `Visual style adjusted in ${product.displayName}.`;
  for (const asset of project.assets) {
    if (!ids.has(asset.id)) continue;
    const prior = asset.attribution.modificationNotes ?? "";
    asset.attribution.modified = true;
    asset.attribution.modificationNotes = prior.includes(note) ? prior : [prior, note].filter(Boolean).join(" ");
  }
}

/** Replaces an instance or a repeat with the plain group it draws: fresh IDs, attachments follow, one step. */
export function expandInPlace(source: OpenBioFigureProject, id: string): StructureChange {
  const project = structuredClone(source);
  let result: StructureChange | null = null;
  eachObject(project.objects, (object, siblings, index) => {
    if (object.id !== id || (object.kind !== "component" && object.kind !== "repeat")) return;
    const group = expandToGroup(object, project.components);
    siblings[index] = group;
    result = { project, affected: 1, id: group.id };
  });
  if (!result) throw missing();
  remapAttachments(project.objects, id, (result as StructureChange).id);
  pruneRegions(project);
  return result;
}

// The approximate box of a repeat's copies in its own coordinates (each copy's own box, unrotated extent).
function copiesBox(sourceObject: ProjectObject, arrangement: RepeatArrangement) {
  const halfW = sourceObject.width * Math.abs(sourceObject.scaleX) / 2, halfH = sourceObject.height * Math.abs(sourceObject.scaleY) / 2;
  const reach = arrangement.kind === "radial" || arrangement.kind === "path" ? Math.hypot(halfW, halfH) : 0;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const placement of repeatPlacements(arrangement)) {
    const x = sourceObject.x + placement.dx, y = sourceObject.y + placement.dy, w = reach || halfW, h = reach || halfH;
    left = Math.min(left, x - w); right = Math.max(right, x + w); top = Math.min(top, y - h); bottom = Math.max(bottom, y + h);
  }
  return { cx: (left + right) / 2, cy: (top + bottom) / 2, width: Math.max(0.1, right - left), height: Math.max(0.1, bottom - top) };
}

// Re-centres a repeat on its copies without moving them on the page: the source (first copy) stays put.
function recenter(repeat: Extract<ProjectObject, { kind: "repeat" }>) {
  const box = copiesBox(repeat.source, repeat.arrangement);
  const radians = repeat.angle * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  const ox = box.cx * repeat.scaleX, oy = box.cy * repeat.scaleY;
  repeat.x += ox * cos - oy * sin;
  repeat.y += ox * sin + oy * cos;
  repeat.source = { ...repeat.source, x: repeat.source.x - box.cx, y: repeat.source.y - box.cy };
  repeat.width = box.width;
  repeat.height = box.height;
}

/** Turns a top-level object into the source of a repeat with `arrangement`, in place. */
export function makeRepeat(source: OpenBioFigureProject, objectId: string, arrangement: RepeatArrangement): StructureChange {
  const project = structuredClone(source);
  const index = project.objects.findIndex(object => object.id === objectId);
  if (index < 0) throw missing();
  const object = project.objects[index]!;
  if (object.kind === "repeat") throw new InputError("repeat_nested", "A repeat cannot repeat another repeat, directly or inside a component.");
  const repeat: Extract<ProjectObject, { kind: "repeat" }> = { id: freshId(), name: object.name, kind: "repeat", x: object.x, y: object.y,
    width: object.width, height: object.height, scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: object.visible, locked: false,
    fill: null, stroke: null, strokeWidth: 0, source: { ...object, x: 0, y: 0 }, arrangement };
  recenter(repeat);
  project.objects[index] = repeat;
  remapAttachments(project.objects, objectId, repeat.id);
  pruneRegions(project);
  return { project, affected: 1, id: repeat.id };
}

/** A repeat of `source` along page `points` (2 or more), the first copy at the first point. */
export function repeatAlongPath(source: ProjectObject, name: string, points: [number, number][], closed: boolean, spacing: number, smooth = false): Extract<ProjectObject, { kind: "repeat" }> {
  const [x, y] = points[0]!;
  const repeat: Extract<ProjectObject, { kind: "repeat" }> = { id: freshId(), name, kind: "repeat", x, y, width: 1, height: 1, scaleX: 1, scaleY: 1,
    angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0, source: { ...source, x: 0, y: 0 },
    arrangement: { kind: "path", points: points.map(([px, py]) => [px - x, py - y]), spacing, closed, ...(smooth ? { smooth } : {}) } };
  recenter(repeat);
  return repeat;
}

/** Extends a path repeat with a stroke, or erases the copies a stroke crosses (removing the repeat when none remain).
 * The stroke is in the repeat's own coordinates, as its source is. */
export function editPathRepeat(source: OpenBioFigureProject, id: string, mode: "extend" | "erase", stroke: [number, number][]): StructureChange & { removed: boolean } {
  const project = structuredClone(source);
  let result: (StructureChange & { removed: boolean }) | null = null;
  eachObject(project.objects, (object, siblings, index) => {
    if (object.id !== id || object.kind !== "repeat" || object.arrangement.kind !== "path") return;
    const local = stroke.map(([x, y]) => [x - object.source.x, y - object.source.y] as [number, number]);
    const edited = mode === "extend" ? extendPath(object.source, object.arrangement, local) : eraseFromPath(object.source, object.arrangement, local);
    if (edited === null && mode === "erase") { siblings.splice(index, 1); result = { project, affected: 1, id, removed: true }; return; }
    if (!edited) return;
    object.source = edited.source;
    object.arrangement = edited.arrangement;
    recenter(object);
    result = { project, affected: 1, id, removed: false };
  });
  if (!result) throw missing();
  if ((result as StructureChange & { removed: boolean }).removed) pruneRegions(project);
  return result;
}

export type PathPointEdit = { move: number; to: [number, number] } | { insert: [number, number] } | { remove: number } | { smooth: boolean };

/** Reshapes a path repeat point by point: move, add or remove a bend point, or switch the smooth curve.
 * Points are in the repeat's own coordinates, as its source is. Returns the edited point's index. */
export function editPathPoints(source: OpenBioFigureProject, id: string, edit: PathPointEdit): StructureChange & { index: number } {
  const project = structuredClone(source);
  let result: (StructureChange & { index: number }) | null = null;
  eachObject(project.objects, object => {
    if (object.id !== id || object.kind !== "repeat" || object.arrangement.kind !== "path") return;
    const a = object.arrangement, local = ([x, y]: [number, number]) => [x - object.source.x, y - object.source.y] as [number, number];
    let points = a.points.map(point => [...point] as [number, number]), index = 0;
    const changes = "smooth" in edit ? { smooth: edit.smooth } : {};
    if ("smooth" in edit) {
      // Switching a long freehand path to smooth first reduces it to its bend points.
      if (edit.smooth && points.length > 12) points = strokePoints(points, a.closed);
    } else if ("move" in edit) { index = edit.move; if (!points[index]) throw missing(); points[index] = local(edit.to); }
    else if ("insert" in edit) { const at = local(edit.insert); index = insertIndex(a, at).index; points.splice(index, 0, at); }
    else {
      if (points.length <= (a.closed ? 3 : 2)) throw new InputError("path_points", "A path needs at least two points (three when closed).");
      index = Math.max(0, edit.remove - 1); points.splice(edit.remove, 1);
    }
    const edited = reshapePath(object.source, a, points, changes);
    if (!edited) throw new InputError("path_points", "That would leave the path with no length.");
    object.source = edited.source;
    object.arrangement = edited.arrangement;
    recenter(object);
    result = { project, affected: 1, id, index };
  });
  if (!result) throw missing();
  return result;
}

/** Changes a repeat's arrangement or source; the first copy keeps its place on the page. */
export function updateRepeat(source: OpenBioFigureProject, id: string, change: { arrangement?: RepeatArrangement; source?: ProjectObject }): StructureChange {
  const project = structuredClone(source);
  let found: Extract<ProjectObject, { kind: "repeat" }> | null = null;
  eachObject(project.objects, object => { if (object.id === id && object.kind === "repeat") found = object; });
  if (!found) throw missing();
  const repeat = found as Extract<ProjectObject, { kind: "repeat" }>;
  if (change.source) repeat.source = structuredClone(change.source);
  if (change.arrangement) repeat.arrangement = structuredClone(change.arrangement);
  recenter(repeat);
  return { project, affected: 1, id };
}
