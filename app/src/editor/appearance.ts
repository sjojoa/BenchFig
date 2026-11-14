import type { ProjectObject, ProjectStyles } from "../domain/project/schema";
import type { LineEnds } from "../domain/geometry/lineGeometry";

/**
 * A copied appearance. It holds resolved values, and the style links they came from, and lives in
 * the open editor, never in the project; it is cleared when another figure opens. A link whose style
 * was deleted meanwhile falls back to the resolved value kept here.
 */
export interface Appearance {
  fill?: string | null;
  fillRef?: string;
  stroke?: string | null;
  strokeRef?: string;
  strokeWidth?: number;
  strokeStyle?: NonNullable<ProjectObject["strokeStyle"]>;
  opacity?: number;
  fontFamily?: string;
  fontSize?: number;
  textAlign?: "left" | "center" | "right" | "justify";
  textStyleRef?: string;
  ends?: LineEnds;
  lineStyleRef?: string;
  cornerRadius?: number;
}

type Field = keyof Appearance;
const FIELDS: Record<ProjectObject["kind"], readonly Field[]> = {
  rect: ["fill", "fillRef", "stroke", "strokeRef", "strokeWidth", "strokeStyle", "opacity", "cornerRadius"],
  ellipse: ["fill", "fillRef", "stroke", "strokeRef", "strokeWidth", "strokeStyle", "opacity"],
  shape: ["fill", "fillRef", "stroke", "strokeRef", "strokeWidth", "opacity"],
  text: ["fill", "fillRef", "opacity", "fontFamily", "fontSize", "textAlign", "textStyleRef"],
  line: ["stroke", "strokeRef", "strokeWidth", "strokeStyle", "opacity", "ends", "lineStyleRef"],
  connector: ["stroke", "strokeRef", "strokeWidth", "strokeStyle", "opacity", "ends", "lineStyleRef"],
  svg: ["fill", "fillRef", "stroke", "strokeRef", "opacity"],
  group: ["opacity"],
  image: ["opacity"],
  plot: ["opacity"],
  component: ["opacity"],
  repeat: ["opacity"],
};
// A link travels only with the value it resolves.
const LINKED: Partial<Record<Field, Field>> = { fillRef: "fill", strokeRef: "stroke" };

/** The appearance an object carries, limited to the fields its kind supports. */
export function appearanceOf(object: ProjectObject): Appearance {
  const values: Appearance = {};
  const source = object as ProjectObject & Appearance;
  for (const field of FIELDS[object.kind]) if (source[field] !== undefined) Object.assign(values, { [field]: structuredClone(source[field]) });
  return values;
}

/** The subset of a copied appearance that applies to an object of `kind`; empty when nothing applies. */
export function compatibleAppearance(appearance: Appearance, kind: ProjectObject["kind"]): Appearance {
  const values: Appearance = {};
  for (const field of FIELDS[kind]) {
    // A drawing without a colour override keeps its own paint; null never erases artwork colours.
    if (appearance[field] === undefined || (kind === "svg" && appearance[field] === null)) continue;
    const value = LINKED[field];
    if (value && values[value] === undefined && appearance[value] === undefined) continue;
    Object.assign(values, { [field]: structuredClone(appearance[field]) });
  }
  for (const [link, value] of Object.entries(LINKED) as [Field, Field][])
    if (values[link] !== undefined && values[value] === undefined) delete values[link];
  return values;
}

/**
 * Checks a copied appearance against the figure's current styles: a link to a live swatch takes the
 * swatch's colour; a link whose style is gone is dropped and the copied resolved value stays.
 */
export function resolveAppearance(appearance: Appearance, styles: ProjectStyles): Appearance {
  const values = structuredClone(appearance);
  const swatch = (id: string | undefined) => id === undefined ? undefined : styles.colors.find(style => style.id === id);
  const fill = swatch(values.fillRef), stroke = swatch(values.strokeRef);
  if (values.fillRef !== undefined) { if (fill) values.fill = fill.color; else delete values.fillRef; }
  if (values.strokeRef !== undefined) { if (stroke) values.stroke = stroke.color; else delete values.strokeRef; }
  if (values.textStyleRef !== undefined && !styles.text.some(style => style.id === values.textStyleRef)) delete values.textStyleRef;
  if (values.lineStyleRef !== undefined && !styles.lines.some(style => style.id === values.lineStyleRef)) delete values.lineStyleRef;
  return values;
}
