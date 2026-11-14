import { product } from "../../product";
import { isSafePaint } from "../assets/sanitize";
import { InputError } from "../security/input";
import { STYLE_LIMITS, type OpenBioFigureProject, type ProjectObject, type ProjectStyles } from "../project/schema";
import { noteTintedArtwork } from "../project/components";

export type StyleFamily = keyof ProjectStyles;
export type ColorStyle = ProjectStyles["colors"][number];
export type TextStyle = ProjectStyles["text"][number];
export type LineStyle = ProjectStyles["lines"][number];

/** A project after a shared style edit, and how many objects it changed or unlinked. */
export interface StyleChange { project: OpenBioFigureProject; affected: number; id: string }

const TEXT_FIELDS = ["fontFamily", "fontSize", "fontWeight", "fill"] as const;
const LINE_FIELDS = ["stroke", "strokeWidth", "strokeStyle", "ends"] as const;
const FILLED = new Set<ProjectObject["kind"]>(["rect", "ellipse", "shape", "text", "svg"]);
const STROKED = new Set<ProjectObject["kind"]>(["rect", "ellipse", "shape", "line", "connector", "svg"]);

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const samePaint = (left: string | null | undefined, right: string | null | undefined) => (left ?? "").toLowerCase() === (right ?? "").toLowerCase();
const missing = () => new InputError("missing_style", "This style no longer exists.");

function eachObject(objects: ProjectObject[], visit: (object: ProjectObject) => void) {
  for (const object of objects) {
    visit(object);
    if (object.kind === "group") eachObject(object.children, visit);
    if (object.kind === "repeat") eachObject([object.source], visit);
  }
}

// Every stored object: the figure's own, repeat sources and component definitions (each once), so a
// linked style is followed wherever it is drawn from.
function eachStored(project: OpenBioFigureProject, visit: (object: ProjectObject) => void) {
  eachObject(project.objects, visit);
  eachObject(project.components.map(definition => definition.object), visit);
}

function validName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 64) throw new InputError("invalid_style", "Style names need 1 to 64 characters.");
  return trimmed;
}

function validPaint(color: string): string {
  if (color.length > 128 || !isSafePaint(color)) throw new InputError("invalid_style", "This color is not supported.");
  return color;
}

/** A stable ID derived from the name, unique within its family. */
export function newStyleId(styles: ProjectStyles, family: StyleFamily, name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || family;
  const taken = new Set<string>(styles[family].map(style => style.id));
  let id = base;
  for (let index = 2; taken.has(id); index++) id = `${base}-${index}`;
  return id;
}

// Recolouring a placed drawing is a modification of that artwork, recorded in its provenance.
function noteArtwork(project: OpenBioFigureProject, assetId: string) {
  const asset = project.assets.find(candidate => candidate.id === assetId);
  if (!asset) return;
  const note = `Visual style adjusted in ${product.displayName}.`;
  const prior = asset.attribution.modificationNotes ?? "";
  asset.attribution.modified = true;
  asset.attribution.modificationNotes = prior.includes(note) ? prior : [prior, note].filter(Boolean).join(" ");
}

/** How many objects a change to the style would update: shown before the change and in its label. */
export function linkedCount(project: OpenBioFigureProject, family: StyleFamily, id: string): number {
  let count = 0;
  eachStored(project, object => {
    const linked = family === "colors"
      ? object.fillRef === id || object.strokeRef === id || (object.kind === "plot" && object.plot.appearance.groupColors.some(entry => entry.ref === id)) ||
        (object.kind === "component" && object.tint?.ref === id)
      : family === "text" ? object.kind === "text" && object.textStyleRef === id
      : (object.kind === "line" || object.kind === "connector") && object.lineStyleRef === id;
    if (linked) count++;
  });
  return count;
}

function withLimit(project: OpenBioFigureProject, family: StyleFamily) {
  if (project.styles[family].length >= STYLE_LIMITS[family]) throw new InputError("style_limit", "This figure has the maximum number of styles of this kind.");
}

export function addColorStyle(source: OpenBioFigureProject, name: string, color: string): StyleChange {
  const project = structuredClone(source);
  withLimit(project, "colors");
  const id = newStyleId(project.styles, "colors", name);
  project.styles.colors.push({ id, name: validName(name), color: validPaint(color) });
  return { project, affected: 0, id };
}

type TextValues = Partial<Pick<TextStyle, (typeof TEXT_FIELDS)[number]>>;
type LineValues = Partial<Pick<LineStyle, (typeof LINE_FIELDS)[number]>>;

export function addTextStyle(source: OpenBioFigureProject, name: string, values: TextValues): StyleChange {
  const project = structuredClone(source);
  withLimit(project, "text");
  const id = newStyleId(project.styles, "text", name);
  project.styles.text.push({ id, name: validName(name), ...structuredClone(values) });
  return { project, affected: 0, id };
}

export function addLineStyle(source: OpenBioFigureProject, name: string, values: LineValues): StyleChange {
  const project = structuredClone(source);
  withLimit(project, "lines");
  const id = newStyleId(project.styles, "lines", name);
  project.styles.lines.push({ id, name: validName(name), ...structuredClone(values) });
  return { project, affected: 0, id };
}

export function renameStyle(source: OpenBioFigureProject, family: StyleFamily, id: string, name: string): StyleChange {
  const project = structuredClone(source);
  const style = project.styles[family].find(candidate => candidate.id === id);
  if (!style) throw missing();
  style.name = validName(name);
  return { project, affected: 0, id };
}

/**
 * Changes a colour swatch and every linked use of it: fills and strokes of objects at any depth,
 * drawing overrides and plot group colours. An unlinked object of the same colour is left alone.
 */
export function setSwatchColor(source: OpenBioFigureProject, id: string, color: string): StyleChange {
  const project = structuredClone(source);
  const swatch = project.styles.colors.find(candidate => candidate.id === id);
  if (!swatch) throw missing();
  validPaint(color);
  let affected = 0;
  if (samePaint(swatch.color, color)) return { project, affected, id };
  swatch.color = color;
  eachStored(project, object => {
    let touched = false;
    if (object.fillRef === id) { object.fill = color; touched = true; }
    if (object.strokeRef === id) { object.stroke = color; touched = true; }
    if (object.kind === "plot") for (const entry of object.plot.appearance.groupColors)
      if (entry.ref === id) { entry.color = color; touched = true; }
    // A tint linked to the swatch keeps the swatch's colour as its resolved value.
    if (object.kind === "component" && object.tint?.ref === id) { object.tint = { color, ref: id }; touched = true; noteTintedArtwork(project, object.componentId); }
    if (touched && object.kind === "svg") noteArtwork(project, object.assetId);
    if (touched) affected++;
  });
  return { project, affected, id };
}

// A redefined text or line style changes each linked object's attribute only where the object still
// follows the style; an attribute the object overrides locally stays as it is.
function redefine(style: Record<string, unknown>, values: Record<string, unknown>, fields: readonly string[],
  objects: ProjectObject[], linked: (object: ProjectObject) => boolean): number {
  const old = structuredClone(style);
  for (const field of fields) if (values[field] !== undefined) style[field] = structuredClone(values[field]);
  let affected = 0;
  eachObject(objects, object => {
    if (!linked(object)) return;
    const target = object as Record<string, unknown>;
    let touched = false;
    for (const field of fields) {
      const next = values[field];
      if (next === undefined || same(next, old[field])) continue;
      // A colour linked to a swatch follows the swatch, not the style.
      if ((field === "fill" && object.fillRef !== undefined) || (field === "stroke" && object.strokeRef !== undefined)) continue;
      if (old[field] !== undefined && !same(target[field], old[field])) continue;
      target[field] = structuredClone(next);
      touched = true;
    }
    if (touched) affected++;
  });
  return affected;
}

export function redefineTextStyle(source: OpenBioFigureProject, id: string, values: TextValues): StyleChange {
  const project = structuredClone(source);
  const style = project.styles.text.find(candidate => candidate.id === id);
  if (!style) throw missing();
  if (values.fill !== undefined) validPaint(values.fill);
  const affected = redefine(style as Record<string, unknown>, values as Record<string, unknown>, TEXT_FIELDS,
    [...project.objects, ...project.components.map(definition => definition.object)], object => object.kind === "text" && object.textStyleRef === id);
  return { project, affected, id };
}

export function redefineLineStyle(source: OpenBioFigureProject, id: string, values: LineValues): StyleChange {
  const project = structuredClone(source);
  const style = project.styles.lines.find(candidate => candidate.id === id);
  if (!style) throw missing();
  if (values.stroke !== undefined) validPaint(values.stroke);
  const affected = redefine(style as Record<string, unknown>, values as Record<string, unknown>, LINE_FIELDS,
    [...project.objects, ...project.components.map(definition => definition.object)],
    object => (object.kind === "line" || object.kind === "connector") && object.lineStyleRef === id);
  return { project, affected, id };
}

/** Removes a style; every object that used it keeps the resolved values it shows now. */
export function deleteStyle(source: OpenBioFigureProject, family: StyleFamily, id: string): StyleChange {
  const project = structuredClone(source);
  const before = project.styles[family].length;
  (project.styles as Record<StyleFamily, { id: string }[]>)[family] = project.styles[family].filter(style => style.id !== id);
  if (project.styles[family].length === before) throw missing();
  let affected = 0;
  eachStored(project, object => {
    let touched = false;
    if (family === "colors") {
      if (object.fillRef === id) { delete object.fillRef; touched = true; }
      if (object.strokeRef === id) { delete object.strokeRef; touched = true; }
      if (object.kind === "plot") for (const entry of object.plot.appearance.groupColors)
        if (entry.ref === id) { delete entry.ref; touched = true; }
      if (object.kind === "component" && object.tint?.ref === id) { object.tint = { color: object.tint.color }; touched = true; }
    } else if (family === "text" && object.kind === "text" && object.textStyleRef === id) { delete object.textStyleRef; touched = true; }
    else if (family === "lines" && (object.kind === "line" || object.kind === "connector") && object.lineStyleRef === id) { delete object.lineStyleRef; touched = true; }
    if (touched) affected++;
  });
  return { project, affected, id };
}

/**
 * Links the objects `ids` (and the members of selected groups) to a style and gives them its values.
 * A swatch applies to the fill or the stroke of kinds that have one.
 */
export function applyStyle(source: OpenBioFigureProject, family: StyleFamily, id: string, ids: readonly string[],
  target: "fill" | "stroke" = "fill"): StyleChange {
  const project = structuredClone(source);
  const chosen = new Set(ids);
  const color = family === "colors" ? project.styles.colors.find(style => style.id === id) : undefined;
  const text = family === "text" ? project.styles.text.find(style => style.id === id) : undefined;
  const line = family === "lines" ? project.styles.lines.find(style => style.id === id) : undefined;
  if (!color && !text && !line) throw missing();
  let affected = 0;
  const link = (object: ProjectObject) => {
    let touched = false;
    if (color && target === "fill" && FILLED.has(object.kind)) { object.fill = color.color; object.fillRef = id; touched = true; }
    if (color && target === "stroke" && STROKED.has(object.kind)) { object.stroke = color.color; object.strokeRef = id; touched = true; }
    if (text && object.kind === "text") {
      for (const field of TEXT_FIELDS) if (text[field] !== undefined) Object.assign(object, { [field]: structuredClone(text[field]) });
      if (text.fill !== undefined) delete object.fillRef;
      object.textStyleRef = id;
      touched = true;
    }
    if (line && (object.kind === "line" || object.kind === "connector")) {
      for (const field of LINE_FIELDS) if (line[field] !== undefined) Object.assign(object, { [field]: structuredClone(line[field]) });
      if (line.stroke !== undefined) delete object.strokeRef;
      object.lineStyleRef = id;
      touched = true;
    }
    if (touched && color && object.kind === "svg") noteArtwork(project, object.assetId);
    if (touched) affected++;
    if (object.kind === "group") object.children.forEach(link);
  };
  const visit = (objects: ProjectObject[]) => objects.forEach(object => {
    if (chosen.has(object.id)) link(object);
    else if (object.kind === "group") visit(object.children);
  });
  visit(project.objects);
  return { project, affected, id };
}

/** Links one plot group's colour to a swatch, or unlinks it (keeping its colour) with `id` null. */
export function linkPlotGroupColor(source: OpenBioFigureProject, plotId: string, level: string, id: string | null): StyleChange {
  const project = structuredClone(source);
  const swatch = id === null ? null : project.styles.colors.find(style => style.id === id);
  if (id !== null && !swatch) throw missing();
  let affected = 0;
  eachStored(project, object => {
    if (object.kind !== "plot" || object.id !== plotId) return;
    const colors = object.plot.appearance.groupColors;
    const entry = colors.find(candidate => candidate.level === level);
    if (swatch) {
      if (entry) Object.assign(entry, { color: swatch.color, ref: swatch.id });
      else if (colors.length < 50) colors.push({ level, color: swatch.color, ref: swatch.id });
      else return;
    } else if (entry) delete entry.ref;
    affected = 1;
  });
  return { project, affected, id: id ?? "" };
}

/** The fields a direct edit unlinks: an edited colour leaves its swatch; text and line style links stay. */
export function unlinkedRefs(values: { fill?: unknown; stroke?: unknown }): ("fillRef" | "strokeRef")[] {
  return [...(values.fill !== undefined ? ["fillRef" as const] : []), ...(values.stroke !== undefined ? ["strokeRef" as const] : [])];
}
