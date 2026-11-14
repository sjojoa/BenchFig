import { INPUT_LIMITS, InputError } from "../security/input";
import { COMPONENT_LIMIT, STYLE_LIMITS, type ComponentDefinition, type OpenBioFigureProject, type ProjectObject } from "./schema";
import type { StructureChange } from "./components";

// Reuse across figures is by copy, never by link: a fragment is a figure reduced to some of its objects
// and exactly what they draw with, and merging adds a fragment to another figure as independent copies.
// The copies look as they did: a style, component, artwork or dataset whose ID the target already uses
// for something else arrives under a new ID, and nothing the target holds changes.

const freshId = () => globalThis.crypto.randomUUID();
const MARGIN = 16;

interface Uses {
  ids: Set<string>; assets: Set<string>; media: Set<string>; datasets: Set<string>; components: Set<string>;
  colors: Set<string>; text: Set<string>; lines: Set<string>;
}

// What `objects` draw with: through groups, repeat sources and every definition their instances draw.
function usesOf(objects: readonly ProjectObject[], components: readonly ComponentDefinition[]): Uses {
  const uses: Uses = { ids: new Set(), assets: new Set(), media: new Set(), datasets: new Set(), components: new Set(),
    colors: new Set(), text: new Set(), lines: new Set() };
  const visit = (items: readonly ProjectObject[], own: boolean) => items.forEach(object => {
    if (own) uses.ids.add(object.id);
    if (object.fillRef !== undefined) uses.colors.add(object.fillRef);
    if (object.strokeRef !== undefined) uses.colors.add(object.strokeRef);
    if (object.kind === "text" && object.textStyleRef !== undefined) uses.text.add(object.textStyleRef);
    if ((object.kind === "line" || object.kind === "connector") && object.lineStyleRef !== undefined) uses.lines.add(object.lineStyleRef);
    if (object.kind === "svg") uses.assets.add(object.assetId);
    if (object.kind === "image") uses.media.add(object.mediaId);
    if (object.kind === "plot") {
      uses.datasets.add(object.plot.datasetId);
      for (const entry of object.plot.appearance.groupColors) if (entry.ref !== undefined) uses.colors.add(entry.ref);
    }
    if (object.kind === "group") visit(object.children, own);
    if (object.kind === "repeat") visit([object.source], own);
    if (object.kind === "component") {
      if (object.tint?.ref !== undefined) uses.colors.add(object.tint.ref);
      if (!uses.components.has(object.componentId)) {
        uses.components.add(object.componentId);
        const definition = components.find(item => item.id === object.componentId);
        if (definition) visit([definition.object], false);
      }
    }
  });
  visit(objects, true);
  return uses;
}

/**
 * `project` reduced to `objects` (in page placement) and only the artwork, images, data, styles and
 * components they use. Attachments to objects left out are dropped; the connector keeps its drawn ends.
 * Reads `project` without changing it.
 */
export function fragmentOf(project: OpenBioFigureProject, objects: readonly ProjectObject[]): OpenBioFigureProject {
  const copies = structuredClone(objects) as ProjectObject[];
  const uses = usesOf(copies, project.components);
  const detach = (items: ProjectObject[]) => items.forEach(object => {
    if (object.kind === "connector") {
      if (object.start && !uses.ids.has(object.start.objectId)) object.start = null;
      if (object.end && !uses.ids.has(object.end.objectId)) object.end = null;
    }
    if (object.kind === "group") detach(object.children);
    if (object.kind === "repeat") detach([object.source]);
  });
  detach(copies);
  const datasets = project.datasets.filter(dataset => uses.datasets.has(dataset.id));
  const sources = new Set(datasets.map(dataset => dataset.sourceId));
  return {
    formatVersion: project.formatVersion,
    metadata: { ...project.metadata },
    document: { ...structuredClone(project.document), export: { ...structuredClone(project.document.export), regions: [] } },
    objects: copies,
    assets: structuredClone(project.assets.filter(asset => uses.assets.has(asset.id))),
    media: structuredClone(project.media.filter(image => uses.media.has(image.id))),
    dataSources: structuredClone(project.dataSources.filter(source => sources.has(source.id))),
    datasets: structuredClone(datasets),
    styles: {
      colors: structuredClone(project.styles.colors.filter(style => uses.colors.has(style.id))),
      text: structuredClone(project.styles.text.filter(style => uses.text.has(style.id))),
      lines: structuredClone(project.styles.lines.filter(style => uses.lines.has(style.id))),
    },
    guides: [],
    settings: structuredClone(project.settings),
    components: structuredClone(project.components.filter(definition => uses.components.has(definition.id))),
  };
}

// An unused variant of `id` ("name-2", "name-3", …) within a 64-character style or component ID.
function unusedId(id: string, taken: ReadonlySet<string>, length = 64) {
  for (let index = 2; ; index++) {
    const suffix = `-${index}`, candidate = id.slice(0, length - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

const tooMany = () => new InputError("transfer_limit",
  "The copy does not fit in this figure: it would have too many styles, components, images, artworks or datasets.");

/**
 * Adds what `fragment`'s objects use to `target` and returns the objects as copies to place, with fresh
 * IDs and every reference renamed where the target already used the ID for something different. The
 * returned project holds the merged artwork, images, data, styles and components but still only
 * `target`'s own objects. Throws before anything is merged when a limit would be exceeded.
 */
export function mergeFragment(target: OpenBioFigureProject, fragment: OpenBioFigureProject): { project: OpenBioFigureProject; objects: ProjectObject[] } {
  const project = structuredClone(target);
  const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  // A copy renamed by an earlier merge is equal in everything but its ID; it is reused, so pasting
  // the same objects again adds nothing new.
  const earlier = <T extends { id: string }>(list: readonly T[], item: T, ignore: Partial<T> = {}) =>
    list.find(candidate => sameJson({ ...candidate, ...ignore, id: "" }, { ...item, ...ignore, id: "" }));

  // Artwork: the review status is recomputed on validation, so it never decides a collision.
  const assetIds = new Map<string, string>(), takenAssets = new Set(project.assets.map(asset => asset.id));
  for (const asset of fragment.assets) {
    const existing = project.assets.find(candidate => candidate.id === asset.id);
    if (existing && sameJson({ ...existing, verified: false }, { ...asset, verified: false })) continue;
    const reused = existing && earlier(project.assets, asset, { verified: false });
    if (reused) { assetIds.set(asset.id, reused.id); continue; }
    const id = existing ? unusedId(asset.id, takenAssets, 128) : asset.id;
    takenAssets.add(id);
    if (id !== asset.id) assetIds.set(asset.id, id);
    project.assets.push({ ...structuredClone(asset), id });
  }
  // Images and data sources are named by their content, so an equal ID is the same bytes.
  for (const image of fragment.media) {
    const existing = project.media.find(candidate => candidate.id === image.id);
    if (existing && existing.data !== image.data) throw new InputError("image_collision", "An image with this ID has different bytes.");
    if (!existing) project.media.push(structuredClone(image));
  }
  for (const source of fragment.dataSources) {
    const existing = project.dataSources.find(candidate => candidate.id === source.id);
    if (existing && existing.content !== source.content) throw new InputError("data_collision", "A data source with this ID has different content.");
    if (!existing) project.dataSources.push(structuredClone(source));
  }
  const datasetIds = new Map<string, string>();
  for (const dataset of fragment.datasets) {
    const existing = project.datasets.find(candidate => candidate.id === dataset.id);
    if (existing && sameJson(existing, dataset)) continue;
    const reused = existing && earlier(project.datasets, dataset);
    if (reused) { datasetIds.set(dataset.id, reused.id); continue; }
    const id = existing ? `dataset-${freshId()}` : dataset.id;
    if (id !== dataset.id) datasetIds.set(dataset.id, id);
    project.datasets.push({ ...structuredClone(dataset), id });
  }
  // Styles: an equal value under the same ID is shared, whatever its name; anything else is added.
  const styleIds = { colors: new Map<string, string>(), text: new Map<string, string>(), lines: new Map<string, string>() };
  for (const kind of ["colors", "text", "lines"] as const) {
    const list = project.styles[kind] as { id: string; name: string }[], taken = new Set(list.map(style => style.id));
    for (const style of fragment.styles[kind] as { id: string; name: string }[]) {
      const existing = list.find(candidate => candidate.id === style.id);
      if (existing && sameJson({ ...existing, name: "" }, { ...style, name: "" })) continue;
      const reused = existing && earlier(list, style);
      if (reused) { styleIds[kind].set(style.id, reused.id); continue; }
      const id = existing ? unusedId(style.id, taken) : style.id;
      taken.add(id);
      if (id !== style.id) styleIds[kind].set(style.id, id);
      list.push({ ...structuredClone(style), id });
    }
  }

  const componentIds = new Map<string, string>();
  const rename = (object: ProjectObject) => {
    const color = (id: string) => styleIds.colors.get(id) ?? id;
    if (object.fillRef !== undefined) object.fillRef = color(object.fillRef);
    if (object.strokeRef !== undefined) object.strokeRef = color(object.strokeRef);
    if (object.kind === "text" && object.textStyleRef !== undefined) object.textStyleRef = styleIds.text.get(object.textStyleRef) ?? object.textStyleRef;
    if ((object.kind === "line" || object.kind === "connector") && object.lineStyleRef !== undefined)
      object.lineStyleRef = styleIds.lines.get(object.lineStyleRef) ?? object.lineStyleRef;
    if (object.kind === "svg") object.assetId = assetIds.get(object.assetId) ?? object.assetId;
    if (object.kind === "plot") {
      object.plot.datasetId = datasetIds.get(object.plot.datasetId) ?? object.plot.datasetId;
      for (const entry of object.plot.appearance.groupColors) if (entry.ref !== undefined) entry.ref = color(entry.ref);
    }
    if (object.kind === "component") {
      object.componentId = componentIds.get(object.componentId) ?? object.componentId;
      if (object.tint?.ref !== undefined) object.tint = { ...object.tint, ref: color(object.tint.ref) };
    }
    if (object.kind === "group") object.children.forEach(rename);
    if (object.kind === "repeat") rename(object.source);
  };
  // Components: a definition is compared once the definitions it draws are decided, so a nested
  // instance names its final component. Definitions never form cycles, so this always ends.
  const takenComponents = new Set(project.components.map(definition => definition.id)), decided = new Set<string>();
  const nested = (object: ProjectObject): string[] => object.kind === "component" ? [object.componentId]
    : object.kind === "group" ? object.children.flatMap(nested) : object.kind === "repeat" ? nested(object.source) : [];
  const decide = (definition: ComponentDefinition, chain: readonly string[]) => {
    if (decided.has(definition.id) || chain.includes(definition.id)) return;
    for (const id of nested(definition.object)) {
      const inner = fragment.components.find(item => item.id === id);
      if (inner) decide(inner, [...chain, definition.id]);
    }
    decided.add(definition.id);
    const copy = structuredClone(definition);
    rename(copy.object);
    const existing = project.components.find(candidate => candidate.id === copy.id);
    if (existing && sameJson({ ...existing, name: "" }, { ...copy, name: "" })) return;
    const reused = existing && earlier(project.components, copy);
    if (reused) { componentIds.set(copy.id, reused.id); return; }
    const id = existing ? unusedId(copy.id, takenComponents) : copy.id;
    takenComponents.add(id);
    if (id !== copy.id) componentIds.set(copy.id, id);
    project.components.push({ ...copy, id });
  };
  fragment.components.forEach(definition => decide(definition, []));

  if (project.assets.length > INPUT_LIMITS.assets || project.media.length > 100 || project.datasets.length > INPUT_LIMITS.datasets ||
      project.dataSources.length > INPUT_LIMITS.dataSources || project.components.length > COMPONENT_LIMIT ||
      project.styles.colors.length > STYLE_LIMITS.colors || project.styles.text.length > STYLE_LIMITS.text || project.styles.lines.length > STYLE_LIMITS.lines)
    throw tooMany();

  // The copies: references renamed, fresh IDs throughout, attachments within the copies follow them.
  const objects = structuredClone(fragment.objects) as ProjectObject[];
  objects.forEach(rename);
  const ids = new Map<string, string>();
  const renew = (object: ProjectObject) => {
    const id = freshId();
    ids.set(object.id, id);
    object.id = id;
    if (object.kind === "group") object.children.forEach(renew);
    if (object.kind === "repeat") renew(object.source);
  };
  objects.forEach(renew);
  const attach = (object: ProjectObject) => {
    if (object.kind === "connector") {
      if (object.start) object.start = ids.has(object.start.objectId) ? { ...object.start, objectId: ids.get(object.start.objectId)! } : null;
      if (object.end) object.end = ids.has(object.end.objectId) ? { ...object.end, objectId: ids.get(object.end.objectId)! } : null;
    }
    if (object.kind === "group") object.children.forEach(attach);
    if (object.kind === "repeat") attach(object.source);
  };
  objects.forEach(attach);
  return { project, objects };
}

/**
 * Adds a copy of `source` to `target` as one group framed by the source's page, centred on `point`:
 * every object keeps its place on that page, and the group can be exported as a panel. The source's
 * guides, page settings and export settings are not copied.
 */
export function insertFigure(target: OpenBioFigureProject, source: OpenBioFigureProject, point: { x: number; y: number }): StructureChange {
  if (!source.objects.length) throw new InputError("empty_figure", "This figure has nothing to insert.");
  const { project, objects } = mergeFragment(target, fragmentOf(source, source.objects));
  const { width, height } = source.document;
  const group: ProjectObject = { id: freshId(), name: source.metadata.title.slice(0, INPUT_LIMITS.textLength), kind: "group",
    x: point.x, y: point.y, width, height, scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false,
    fill: null, stroke: null, strokeWidth: 0,
    children: objects.map(object => ({ ...object, x: object.x - width / 2, y: object.y - height / 2 })) };
  project.objects.push(group);
  return { project, affected: 1, id: group.id };
}

/**
 * A new figure holding copies of `objects` (in `source`'s page placement), on a page fitted to their
 * `bounds` with a small margin, with only what they use.
 */
export function figureFromObjects(source: OpenBioFigureProject, objects: readonly ProjectObject[],
    bounds: { left: number; top: number; width: number; height: number }, title: string, now = new Date().toISOString()): OpenBioFigureProject {
  if (!objects.length) throw new InputError("empty_figure", "This figure has nothing to insert.");
  const fragment = fragmentOf(source, objects);
  const side = (value: number) => Math.min(10_000, Math.max(100, Math.ceil(value + 2 * MARGIN)));
  const width = side(bounds.width), height = side(bounds.height);
  const dx = width / 2 - (bounds.left + bounds.width / 2), dy = height / 2 - (bounds.top + bounds.height / 2);
  return {
    ...fragment,
    metadata: { ...fragment.metadata, id: freshId(), title: title.slice(0, INPUT_LIMITS.textLength) || "Untitled figure", createdAt: now, updatedAt: now },
    document: { ...fragment.document, width, height, preset: "custom", export: { ...fragment.document.export, regions: [] } },
    objects: fragment.objects.map(object => ({ ...object, x: object.x + dx, y: object.y + dy })),
    settings: { ...fragment.settings, guidesLocked: false },
  };
}

/** An independent copy of a whole figure under a new identity. */
export function duplicateFigure(project: OpenBioFigureProject, title: string, now = new Date().toISOString()): OpenBioFigureProject {
  const copy = structuredClone(project);
  copy.metadata = { ...copy.metadata, id: freshId(), title: title.slice(0, INPUT_LIMITS.textLength) || copy.metadata.title, createdAt: now, updatedAt: now };
  return copy;
}
