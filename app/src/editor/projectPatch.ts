import type { OpenBioFigureProject, ProjectObject } from "../domain/project/schema";

// Fields that FabricEditor can set on an existing canvas object exactly as a full load would.
const PLACEMENT = ["name", "x", "y", "scaleX", "scaleY", "angle", "opacity", "visible", "locked"] as const;
// Paint is applied in place only to plain Fabric shapes; drawings, arrows, native shapes, plots and
// groups paint their parts when they are built.
const PAINTED = new Set<ProjectObject["kind"]>(["rect", "ellipse", "text", "line"]);
const PATH_CONNECTOR = ["points", "width", "height", "start", "end", "routing", "fill", "stroke", "strokeWidth"] as const;

/** A connector drawn as a routed path (attached or not straight) rather than as a plain line. */
export function isPathConnector(object: ProjectObject): boolean {
  return object.kind === "connector" && Boolean(object.start || object.end || (object.routing && object.routing !== "straight"));
}

/** A line or connector drawn as a shaft with end outlines, which only a rebuild repaints. */
export function hasLineEnds(object: ProjectObject): boolean {
  return (object.kind === "line" || object.kind === "connector") && object.ends !== undefined &&
    (object.ends.start !== "none" || object.ends.end !== "none");
}

function patchableFields(object: ProjectObject): Set<string> {
  // A routed connector with ends follows its attachments, so any change to it is rebuilt.
  if (hasLineEnds(object) && isPathConnector(object)) return new Set();
  const fields = new Set<string>(PLACEMENT);
  if (hasLineEnds(object)) return fields;
  if (PAINTED.has(object.kind) || (object.kind === "connector" && !isPathConnector(object)))
    for (const field of ["fill", "stroke", "strokeWidth"]) fields.add(field);
  if (isPathConnector(object)) for (const field of PATH_CONNECTOR) fields.add(field);
  return fields;
}

/** JSON with object keys sorted: serialized and parsed projects order their keys differently. */
export const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
    : item);

const remainder = (object: ProjectObject, fields: Set<string>) =>
  canonical(Object.fromEntries(Object.entries(object).filter(([key]) => !fields.has(key))));

const documentShape = ({ background, ...document }: OpenBioFigureProject["document"]) => {
  void background;
  return canonical(document);
};

/**
 * Decides whether `next` can be shown by updating the current canvas objects in place. Returns the
 * indices of the top-level objects to update (possibly none), or null when anything else differs:
 * assets, media, data, the page size, the object list or structure, or a field that only a rebuild
 * applies. A null plan falls back to a full load.
 */
export function planProjectPatch(current: OpenBioFigureProject, next: OpenBioFigureProject): number[] | null {
  if (current.formatVersion !== next.formatVersion || documentShape(current.document) !== documentShape(next.document)) return null;
  // A changed component definition redraws every instance, so it always takes a full load.
  for (const key of ["assets", "media", "datasets", "dataSources", "components"] as const)
    if (canonical(current[key]) !== canonical(next[key])) return null;
  if (current.objects.length !== next.objects.length) return null;
  const changed: number[] = [];
  for (let index = 0; index < next.objects.length; index++) {
    const before = current.objects[index]!, after = next.objects[index]!;
    if (before.id !== after.id || before.kind !== after.kind || isPathConnector(before) !== isPathConnector(after) ||
        hasLineEnds(before) !== hasLineEnds(after)) return null;
    if (canonical(before) === canonical(after)) continue;
    const fields = patchableFields(after);
    if (remainder(before, fields) !== remainder(after, fields)) return null;
    changed.push(index);
  }
  return changed;
}
