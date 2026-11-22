import type { ComponentDefinition, ProjectObject, ProjectStyles } from "../project/schema";
import { repeatAlongPath } from "../project/components";
import { drawnPath, strokePoints } from "../project/pathRepeat";
import { defaultGelSpec, gelObject } from "./gel";
import { REPEAT_LIMITS } from "../project/semantic";

export type ScientificElementKind =
  "cell" | "membrane" | "dna" | "panel" | "scale-bar" | "activation" | "inhibition" | "dashed-interaction" | "well-plate" | "gel";
type LineStyle = ProjectStyles["lines"][number];

const newId = () => globalThis.crypto.randomUUID();

const common = (
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
) => ({
  id: newId(),
  name,
  x,
  y,
  width,
  height,
  scaleX: 1,
  scaleY: 1,
  angle: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#dff4f5",
  stroke: "#087f8c",
  strokeWidth: 2,
});

const ellipse = (
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill = "#dff4f5",
): ProjectObject => ({
  ...common(name, x, y, width, height),
  kind: "ellipse",
  fill,
});

const rect = (
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill = "#ffffff",
): ProjectObject => ({
  ...common(name, x, y, width, height),
  kind: "rect",
  fill,
});

const line = (
  name: string,
  x: number,
  y: number,
  width: number,
  angle = 0,
  stroke = "#35545a",
  strokeWidth = 2,
): ProjectObject => ({
  ...common(name, x, y, width, 1),
  kind: "line",
  angle,
  fill: null,
  stroke,
  strokeWidth,
  points: [0, 0.5, width, 0.5],
});

const text = (
  name: string,
  value: string,
  x: number,
  y: number,
  fontSize: number,
): ProjectObject => ({
  ...common(
    name,
    x,
    y,
    Math.max(20, value.length * fontSize * 0.62),
    fontSize * 1.3,
  ),
  kind: "text",
  text: value,
  fill: "#263238",
  stroke: null,
  strokeWidth: 0,
  fontFamily: "IBM Plex Sans",
  fontSize,
  fontWeight: 600,
  textAlign: "center",
});

const group = (
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  children: ProjectObject[],
): ProjectObject => ({
  ...common(name, x, y, width, height),
  kind: "group",
  fill: null,
  stroke: null,
  strokeWidth: 0,
  children,
});

function cell(x: number, y: number): ProjectObject {
  return group("Editable cell", x, y, 260, 190, [
    ellipse("Cell membrane", 0, 0, 250, 180, "#edf9f9"),
    ellipse("Nucleus", -35, -12, 78, 68, "#c8e8eb"),
    ellipse("Organelle 1", 58, -38, 50, 20, "#f8dca8"),
    ellipse("Organelle 2", 68, 34, 58, 22, "#f8dca8"),
    ellipse("Vesicle", -78, 45, 22, 22, "#d9c9ec"),
  ]);
}

// One lipid pair, repeated: editing the pair in place updates every copy.
const lipidPair = (x: number, y: number) => group("Lipid pair", x, y, 16, 90, [
  ellipse("Outer head", 0, -34, 13, 13), ellipse("Inner head", 0, 34, 13, 13),
  line("Outer tail", 0, -16, 30, 90), line("Inner tail", 0, 16, 30, -90),
]);

// A straight line from (x1, y1) to (x2, y2).
const segment = (name: string, x1: number, y1: number, x2: number, y2: number, stroke: string, width: number) =>
  line(name, (x1 + x2) / 2, (y1 + y2) / 2, Math.hypot(x2 - x1, y2 - y1), Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI, stroke, width);

// A phospholipid in each leaflet: a shaded head and two tails bowed apart, with a gap at the midplane.
function twoTailLipidPair(x: number, y: number) {
  const leaflet = (side: "Outer" | "Inner", sign: number) => {
    const head: ProjectObject = { ...ellipse(`${side} head`, 0, sign * 46, 17, 17, "#B9503F"), stroke: "#8E3426", strokeWidth: 1 };
    const shine: ProjectObject = { ...ellipse(`${side} head shine`, -1.5, sign * 46 - 1.5, 10, 10, "#D98468"), stroke: null, strokeWidth: 0 };
    // Each tail: from under the head, out, and back in towards the middle of the bilayer.
    const tails = [-1, 1].flatMap(dir => [
      segment(`${side} tail ${dir < 0 ? 1 : 2}a`, dir * 2.5, sign * 38, dir * 5.5, sign * 21, "#B5577F", 1.4),
      segment(`${side} tail ${dir < 0 ? 1 : 2}b`, dir * 5.5, sign * 21, dir * 2.5, sign * 5, "#B5577F", 1.4),
    ]);
    return [...tails, head, shine];
  };
  return group("Lipid pair", x, y, 18, 110, [...leaflet("Outer", -1), ...leaflet("Inner", 1)]);
}

function membrane(x: number, y: number): ProjectObject {
  const pair = lipidPair(-117, 0);
  return { ...common("Phospholipid bilayer", x, y, 260, 90), kind: "repeat", fill: null, stroke: null, strokeWidth: 0,
    source: pair, arrangement: { kind: "linear", count: 10, spacingX: 26, spacingY: 0 } };
}

// Path brushes: one small drawing repeated along a freehand stroke, turned to follow it.
// Each is drawn along x (the stroke's direction) and `spacing` px long, so neighbours join.
const filled = (object: ProjectObject, fill: string, stroke: string | null, strokeWidth = 1): ProjectObject =>
  ({ ...object, fill, stroke, strokeWidth: stroke ? strokeWidth : 0 });

function dnaTurn() {
  // One helical turn: two backbones crossing twice, with base-pair rungs between them.
  const period = 48, amplitude = 13, steps = 12, parts: ProjectObject[] = [];
  const y = (x: number, sign: number) => sign * amplitude * Math.sin(2 * Math.PI * (x + period / 2) / period);
  for (const x of [-18, -6, 6, 18]) parts.push(segment("Base pair", x, y(x, 1), x, y(x, -1), "#9AA5AB", 1.6));
  for (const [sign, color] of [[1, "#0072B2"], [-1, "#D55E00"]] as const)
    for (let i = 0; i < steps; i++) {
      const x1 = -period / 2 + i * period / steps, x2 = x1 + period / steps;
      parts.push(segment(sign > 0 ? "Strand 1" : "Strand 2", x1, y(x1, sign), x2, y(x2, sign), color, 2.4));
    }
  return group("DNA turn", 0, 0, period, amplitude * 2, parts);
}

const actinPair = () => group("Actin subunits", 0, 0, 13, 15, [
  filled(ellipse("Actin", -2.5, -3.6, 8.5, 8.5), "#9CCC65", "#558B2F"),
  filled(ellipse("Actin", 2.5, 3.6, 8.5, 8.5), "#9CCC65", "#558B2F"),
]);

function tubulinColumns() {
  // Two columns of a microtubule's side view: alpha and beta tubulin alternate along its length.
  const parts: ProjectObject[] = [];
  for (const [x, fill] of [[-3.75, "#4DB6AC"], [3.75, "#B2DFDB"]] as const)
    for (const y of [-10.5, -3.5, 3.5, 10.5]) parts.push(filled(ellipse("Tubulin", x, y, 7.2, 6.6), fill, "#00796B", 0.8));
  return group("Tubulin dimers", 0, 0, 15, 28, parts);
}

const epithelialCell = () => group("Epithelial cell", 0, 0, 30, 46, [
  { ...filled(rect("Cell", 0, 0, 30, 46), "#FBE3E0", "#C98B86", 1.2), cornerRadius: 4 } as ProjectObject,
  filled(ellipse("Nucleus", 0, 6, 12, 14), "#9C6FB6", "#6E4A85", 0.8),
]);

export const PATH_BRUSHES = {
  membrane: { name: "Phospholipid bilayer", spacing: 18, source: () => twoTailLipidPair(0, 0) },
  "membrane-simple": { name: "Phospholipid bilayer", spacing: 26, source: () => lipidPair(0, 0) },
  dna: { name: "DNA strand", spacing: 48, source: dnaTurn },
  actin: { name: "Actin filament", spacing: 10, source: actinPair },
  microtubule: { name: "Microtubule", spacing: 15, source: tubulinColumns },
  epithelium: { name: "Cell layer", spacing: 30, source: epithelialCell },
  beads: { name: "Beaded line", spacing: 14, source: () => filled(ellipse("Bead", 0, 0, 10, 10), "#78909C", "#455A64") },
  dashes: { name: "Dashed line", spacing: 16, source: () => line("Dash", 0, 0, 10, 0, "#455A64", 2) },
} as const satisfies Record<string, { name: string; spacing: number; source: () => ProjectObject }>;
export type PathBrushKind = keyof typeof PATH_BRUSHES;
export const PATH_BRUSH_KINDS = Object.keys(PATH_BRUSHES) as PathBrushKind[];

/** A brush drawing repeated along page `points` (a stroke), spaced wider if the path would need over 200 copies. */
export function brushAlongPath(kind: PathBrushKind, points: [number, number][], closed: boolean): ProjectObject | null {
  const brush = PATH_BRUSHES[kind];
  const length = points.slice(1).reduce((sum, [x, y], index) => sum + Math.hypot(x - points[index]![0], y - points[index]![1]), 0)
    + (closed ? Math.hypot(points[0]![0] - points.at(-1)![0], points[0]![1] - points.at(-1)![1]) : 0);
  if (points.length < 2 || length < brush.spacing) return null;
  const spacing = Math.max(brush.spacing, length / (REPEAT_LIMITS.count - 1));
  // A few bend points on a smooth curve, so the path can be reshaped point by point afterwards.
  const bends = strokePoints(points, closed);
  const [x0, y0] = bends[0]!, drawn = drawnPath({ kind: "path", points: bends.map(([x, y]) => [x - x0, y - y0]), spacing, closed, smooth: true });
  const next = drawn.find(([x, y]) => Math.hypot(x, y) > 1e-6) ?? [1, 0];
  const source = { ...brush.source(), angle: Math.atan2(next[1], next[0]) * 180 / Math.PI };
  return repeatAlongPath(source, brush.name, bends, closed, spacing, true);
}

/** A bilayer along a stroke: two-tailed lipids (or one-tailed, `tails` 1). */
export const membraneAlongPath = (points: [number, number][], closed: boolean, tails: 1 | 2 = 2) =>
  brushAlongPath(tails === 2 ? "membrane" : "membrane-simple", points, closed);

// A 96-well plate: one well repeated 8 × 12 inside a plate outline.
function wellPlate(x: number, y: number): ProjectObject {
  const well = ellipse("Well", -99, -63, 14, 14, "#ffffff");
  return group("96-well plate", x, y, 236, 158, [
    rect("Plate", 0, 0, 236, 158, "#f4f7f8"),
    { ...common("Wells", 0, 0, 212, 140), kind: "repeat", fill: null, stroke: null, strokeWidth: 0,
      source: well, arrangement: { kind: "grid", rows: 8, columns: 12, spacingX: 18, spacingY: 18 } },
  ]);
}

/** The component an element is placed as, when it is one: a cell is reused as linked instances. */
export function scientificComponent(kind: ScientificElementKind): ComponentDefinition | null {
  if (kind !== "cell") return null;
  return { id: "cell", name: "Editable cell", naturalSize: { width: 260, height: 190 }, object: cell(0, 0) };
}

function dna(x: number, y: number): ProjectObject {
  const children: ProjectObject[] = [];
  const height = 240, radius = 42, segments = 96;
  const strandX = (fraction: number) => radius * Math.sin(fraction * Math.PI * 4 - Math.PI / 2);
  // A schematic double helix: connected opposing backbones and paired rungs.
  // Each segment remains a native editable line, including after ungrouping.
  for (let index = 0; index < 24; index += 1) {
    const fraction = (index + 0.5) / 24;
    const offset = strandX(fraction), rowY = -height / 2 + fraction * height;
    children.push(line(`Base pair ${index + 1}, teal half`, offset / 2, rowY, Math.abs(offset), 0, '#087f8c', 3));
    children.push(line(`Base pair ${index + 1}, violet half`, -offset / 2, rowY, Math.abs(offset), 0, '#8657b5', 3));
  }
  for (const side of [1, -1]) {
    for (let index = 0; index < segments; index += 1) {
      const startX = side * strandX(index / segments);
      const endX = side * strandX((index + 1) / segments);
      const startY = -height / 2 + index / segments * height;
      const endY = -height / 2 + (index + 1) / segments * height;
      children.push(line(
        `${side === 1 ? 'Teal' : 'Violet'} backbone ${index + 1}`,
        (startX + endX) / 2, (startY + endY) / 2,
        Math.hypot(endX - startX, endY - startY),
        Math.atan2(endY - startY, endX - startX) * 180 / Math.PI,
        side === 1 ? '#087f8c' : '#8657b5', 5,
      ));
    }
  }
  return group("DNA double helix", x, y, 100, 250, children);
}

function figurePanel(x: number, y: number): ProjectObject {
  return group("Figure panel", x, y, 360, 270, [
    rect("Panel frame", 0, 0, 350, 260, "#ffffff"),
    text("Panel label", "A", -150, -105, 30),
  ]);
}

function scaleBar(x: number, y: number): ProjectObject {
  return group("Scale bar", x, y, 150, 36, [
    line("Scale line", 0, -5, 120, 0, "#263238", 5),
    text("Scale label", "10 µm", 0, 14, 15),
  ]);
}

type Interaction = "activation" | "inhibition" | "dashed-interaction";
const INTERACTIONS: Record<Interaction, { name: string; ends: NonNullable<LineStyle["ends"]>; strokeStyle?: LineStyle["strokeStyle"] }> = {
  activation: { name: "Activation", ends: { start: "none", end: "arrow", scale: 1 } },
  inhibition: { name: "Inhibition", ends: { start: "none", end: "bar", scale: 1 } },
  "dashed-interaction": { name: "Dashed interaction", ends: { start: "none", end: "none", scale: 1 },
    strokeStyle: { cap: "butt", join: "miter", dash: [6, 4], dashOffset: 0 } },
};

// A pathway interaction: linked to the figure's line style of the same ID while it exists, otherwise
// drawn with that style's default values.
function interaction(kind: Interaction, x: number, y: number, styles: LineStyle[]): ProjectObject {
  const fallback = INTERACTIONS[kind], style = styles.find(candidate => candidate.id === kind);
  const strokeStyle = style ? style.strokeStyle : fallback.strokeStyle;
  return {
    ...common(fallback.name, x, y, 180, 14), kind: "line", fill: null,
    stroke: style?.stroke ?? "#263238", strokeWidth: style?.strokeWidth ?? 2,
    points: [-90, 0, 90, 0], ends: structuredClone(style?.ends ?? fallback.ends),
    ...(strokeStyle ? { strokeStyle: structuredClone(strokeStyle) } : {}),
    ...(style ? { lineStyleRef: style.id } : {}),
  };
}

export function createScientificElement(
  kind: ScientificElementKind,
  x: number,
  y: number,
  styles: LineStyle[] = [],
): ProjectObject {
  if (kind === "activation" || kind === "inhibition" || kind === "dashed-interaction") return interaction(kind, x, y, styles);
  if (kind === "cell") return cell(x, y);
  if (kind === "membrane") return membrane(x, y);
  if (kind === "well-plate") return wellPlate(x, y);
  if (kind === "gel") return gelObject(defaultGelSpec(), x, y);
  if (kind === "dna") return dna(x, y);
  if (kind === "panel") return figurePanel(x, y);
  return scaleBar(x, y);
}
