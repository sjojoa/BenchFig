import { identityTransform, plotTransform } from '../plots/transform';
import { z } from "zod";
import { projectAssetSchema, legacyProjectAssetSchema } from "../assets/schema";
import { NOTICE_LIMITS } from "../licensing/notices";
import { sanitizeSvg, isSafePaint } from "../assets/sanitize";
import { matchesApprovedAsset } from "../assets/reviewedCatalog";
import { INPUT_LIMITS, InputError, preflightValue } from "../security/input";
import { SHAPE_IDS } from "../shapes/registry";
import { decodeProjectImage, type ProjectImage } from "../media/images";
import { dataSourceSchema, datasetSchema } from "../data/schema";
import { plotSpecSchema } from '../plots/spec';
import { buildPlotScene } from '../plots/scene';
import { lineGeometryBudget } from '../geometry/lineGeometry';
import { walkSemantic, type SemanticVisit } from './semantic';

export const FORMAT_VERSION = "6.0.0" as const;

// ---- Format 4.0.0, frozen: older files are validated against exactly what format 4 allowed. ----

const commonObjectSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(INPUT_LIMITS.textLength),
  x: z.number().finite().min(-INPUT_LIMITS.coordinate).max(INPUT_LIMITS.coordinate),
  y: z.number().finite().min(-INPUT_LIMITS.coordinate).max(INPUT_LIMITS.coordinate),
  width: z.number().positive().max(INPUT_LIMITS.coordinate),
  height: z.number().positive().max(INPUT_LIMITS.coordinate),
  scaleX: z.number().min(0.001).max(INPUT_LIMITS.scale),
  scaleY: z.number().min(0.001).max(INPUT_LIMITS.scale),
  angle: z.number().finite().min(-360_000).max(360_000),
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
  locked: z.boolean(),
  fill: z.string().max(128).refine(isSafePaint).nullable(),
  stroke: z.string().max(128).refine(isSafePaint).nullable(),
  strokeWidth: z.number().min(0).max(10_000),
}).strict();

const textFields = {
  text: z.string().max(INPUT_LIMITS.textLength),
  fontFamily: z.string().min(1).max(128).regex(/^[A-Za-z][A-Za-z0-9 ,'-]*$/),
  fontSize: z.number().positive().max(10_000),
  fontWeight: z.union([z.enum(["normal", "bold"]), z.number().int().min(100).max(900)]),
  textAlign: z.enum(["left", "center", "right", "justify"]),
};
const linePointsSchema = z.tuple(Array.from({ length: 4 }, () => z.number().finite().min(-INPUT_LIMITS.coordinate).max(INPUT_LIMITS.coordinate)) as [z.ZodNumber, z.ZodNumber, z.ZodNumber, z.ZodNumber]);
const connectorAttachmentSchema = z.object({
  objectId: z.string().min(1).max(128),
  site: z.enum(["center", "top", "right", "bottom", "left"]),
}).strict();
const connectorFields = {
  points: linePointsSchema,
  start: connectorAttachmentSchema.nullable().optional(),
  end: connectorAttachmentSchema.nullable().optional(),
  routing: z.enum(["straight", "elbow", "curved"]).optional(),
};
const shapeFields = {
  shapeId: z.enum(SHAPE_IDS),
  adjustment: z.number().finite().min(0.15).max(0.85),
  label: z.string().max(INPUT_LIMITS.textLength),
};
const imageFields = {
  mediaId: z.string().regex(/^image-[a-f0-9]{64}$/),
  cropX: z.number().int().min(0).max(INPUT_LIMITS.pngSide),
  cropY: z.number().int().min(0).max(INPUT_LIMITS.pngSide),
  cropWidth: z.number().int().positive().max(INPUT_LIMITS.pngSide),
  cropHeight: z.number().int().positive().max(INPUT_LIMITS.pngSide),
  flipX: z.boolean(),
  flipY: z.boolean(),
  // Shown through a circle (an ellipse for a non-square crop) instead of the rectangle.
  round: z.boolean().optional(),
};
const mediaSchema = z.object({
  id: z.string().regex(/^image-[a-f0-9]{64}$/),
  name: z.string().min(1).max(256),
  mimeType: z.enum(["image/png", "image/jpeg"]),
  data: z.string().min(4).max(Math.ceil(INPUT_LIMITS.imageBytes / 3) * 4),
  width: z.number().int().positive().max(INPUT_LIMITS.pngSide),
  height: z.number().int().positive().max(INPUT_LIMITS.pngSide),
}).strict();

type Version4Object = z.infer<typeof commonObjectSchema> & Record<string, unknown> & { kind: string; children?: Version4Object[] };
const version4ObjectSchema: z.ZodType<Version4Object> = z.lazy(() => z.union([
  commonObjectSchema.extend({ kind: z.literal("rect") }),
  commonObjectSchema.extend({ kind: z.literal("ellipse") }),
  commonObjectSchema.extend({ kind: z.literal("text"), ...textFields }),
  commonObjectSchema.extend({ kind: z.enum(["line", "arrow"]), points: linePointsSchema }),
  commonObjectSchema.extend({ kind: z.literal("connector"), ...connectorFields }),
  commonObjectSchema.extend({ kind: z.literal("svg"), assetId: z.string().min(1).max(128) }),
  commonObjectSchema.extend({ kind: z.literal("shape"), ...shapeFields }),
  commonObjectSchema.extend({ kind: z.literal("image"), ...imageFields }),
  commonObjectSchema.extend({ kind: z.literal("plot"), plot: plotSpecSchema }),
  commonObjectSchema.extend({ kind: z.literal("group"), children: z.array(version4ObjectSchema).max(INPUT_LIMITS.objects) }),
])) as z.ZodType<Version4Object>;

const metadataSchema = z.object({
  id: z.string().min(1).max(128),
  title: z.string().min(1).max(INPUT_LIMITS.textLength),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  applicationVersion: z.string().min(1).max(128),
}).strict();
const version4DocumentSchema = z.object({
  width: z.number().int().min(100).max(10_000),
  height: z.number().int().min(100).max(10_000),
  unit: z.literal("px"),
  background: z.string().min(1).max(128).refine(isSafePaint),
  preset: z.string().min(1).max(128),
}).strict();
const version4SettingsSchema = z.object({
  grid: z.object({ enabled: z.boolean(), size: z.number().int().min(2).max(200), snap: z.boolean() }).strict(),
  locale: z.enum(["en", "fr"]),
}).strict();

export const version4ProjectSchema = z.object({
  formatVersion: z.literal("4.0.0"),
  metadata: metadataSchema,
  document: version4DocumentSchema,
  objects: z.array(version4ObjectSchema).max(INPUT_LIMITS.objects),
  assets: z.array(projectAssetSchema).max(INPUT_LIMITS.assets),
  media: z.array(mediaSchema).max(100),
  dataSources: z.array(dataSourceSchema).max(INPUT_LIMITS.dataSources),
  datasets: z.array(datasetSchema).max(INPUT_LIMITS.datasets),
  settings: version4SettingsSchema,
}).strict();
export type Version4Project = z.infer<typeof version4ProjectSchema>;

export const version3ProjectSchema = version4ProjectSchema.extend({
  formatVersion: z.literal("3.0.0"),
  assets: z.array(legacyProjectAssetSchema).max(INPUT_LIMITS.assets),
}).strict();

// ---- Format 5.0.0 ----

export const STYLE_LIMITS = Object.freeze({ colors: 64, text: 32, lines: 32, guides: 200, exportRows: 8, regions: 64, dash: 6 });
const styleId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const paint = z.string().max(128).refine(isSafePaint);
export const strokeStyleSchema = z.object({
  cap: z.enum(["butt", "round", "square"]),
  join: z.enum(["miter", "round", "bevel"]),
  dash: z.array(z.number().finite().min(0).max(1000)).max(STYLE_LIMITS.dash),
  dashOffset: z.number().finite().min(0).max(1000),
}).strict();
export const LINE_END_KINDS = ["none", "arrow", "open-arrow", "bar", "circle", "diamond"] as const;
export const lineEndsSchema = z.object({
  start: z.enum(LINE_END_KINDS),
  end: z.enum(LINE_END_KINDS),
  scale: z.number().finite().min(0.25).max(4),
}).strict();
const references = { fillRef: styleId.optional(), strokeRef: styleId.optional(), strokeStyle: strokeStyleSchema.optional() };
const common5 = commonObjectSchema.extend(references);
const lineExtras = { ends: lineEndsSchema.optional(), lineStyleRef: styleId.optional() };

const rectObjectSchema = common5.extend({ kind: z.literal("rect"), cornerRadius: z.number().finite().min(0).max(10_000).optional() });
const ellipseObjectSchema = common5.extend({ kind: z.literal("ellipse") });
const textObjectSchema = common5.extend({ kind: z.literal("text"), ...textFields, textStyleRef: styleId.optional() });
const lineObjectSchema = common5.extend({ kind: z.literal("line"), points: linePointsSchema, ...lineExtras });
const connectorObjectSchema = common5.extend({ kind: z.literal("connector"), ...connectorFields, ...lineExtras });
const hexColor = z.string().regex(/^#[0-9a-f]{6}$/);
// A protein or nucleic-acid structure drawn from a PDB entry or a local file: kept so it can be redrawn
// in a new view, style or colouring. The drawing itself only scales as a whole.
export const structureSpecSchema = z.object({
  kind: z.literal("structure"),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("pdb"), id: z.string().regex(/^[0-9][A-Za-z0-9]{3}$/) }).strict(),
    z.object({ kind: z.literal("file"), name: z.string().min(1).max(256) }).strict(),
  ]),
  style: z.enum(["surface", "cartoon", "spheres", "sticks"]),
  color: z.enum(["chain", "rainbow", "secondary", "element", "single"]),
  colors: z.record(z.string().max(40), hexColor).refine(map => Object.keys(map).length <= 128, "Too many structure colours."),
  highlights: z.string().max(4000),
  hidden: z.array(z.string().min(1).max(8)).max(500),
  ligands: z.boolean(),
  outline: z.boolean(),
  rotation: z.array(z.number().finite().min(-1.0001).max(1.0001)).length(9),
  /** ChimeraX atom specs: only what Show selects is drawn (all when blank), less what Hide selects. */
  show: z.string().max(4000).optional(),
  hide: z.string().max(4000).optional(),
  /** Placed in its membrane, as the OPM database orients it, with lipids drawn around it. */
  membrane: z.boolean().optional(),
  /** Keep lipids that would be drawn over the protein (by default they are left out, so the protein is in front). */
  lipidsOverProtein: z.boolean().optional(),
  /** Inserted at the same ångström scale as the figure's other to-scale structures. */
  toScale: z.boolean().optional(),
}).strict();
export type StructureSpec = z.infer<typeof structureSpecSchema>;
const svgObjectSchema = common5.extend({ kind: z.literal("svg"), assetId: z.string().min(1).max(128),
  // Recoloured colour families: each original colour of the drawing to the colour it is painted.
  colorMap: z.record(hexColor, hexColor).refine(map => Object.keys(map).length <= 256, "Too many recoloured colours.").optional(),
  structure: structureSpecSchema.optional() });
const shapeObjectSchema = common5.extend({ kind: z.literal("shape"), ...shapeFields });
const imageObjectSchema = common5.extend({ kind: z.literal("image"), ...imageFields });
const plotObjectSchema = common5.extend({ kind: z.literal('plot'), plot: plotSpecSchema });

type LeafObject =
  | z.infer<typeof plotObjectSchema>
  | z.infer<typeof rectObjectSchema>
  | z.infer<typeof ellipseObjectSchema>
  | z.infer<typeof textObjectSchema>
  | z.infer<typeof lineObjectSchema>
  | z.infer<typeof connectorObjectSchema>
  | z.infer<typeof svgObjectSchema>
  | z.infer<typeof shapeObjectSchema>
  | z.infer<typeof imageObjectSchema>;
const leafSchemas = [rectObjectSchema, ellipseObjectSchema, textObjectSchema, lineObjectSchema, connectorObjectSchema, svgObjectSchema,
  shapeObjectSchema, imageObjectSchema, plotObjectSchema] as const;

// ---- Format 5.0.0 objects, frozen: a format 5 file can never contain format 6 kinds. ----

export type Version5Object = LeafObject | (z.infer<typeof common5> & { kind: "group"; children: Version5Object[] });
const version5ObjectSchema: z.ZodType<Version5Object> = z.lazy(() =>
  z.union([...leafSchemas, common5.extend({ kind: z.literal("group"), children: z.array(version5ObjectSchema).max(INPUT_LIMITS.objects) })]));

// ---- Format 6.0.0: component instances and repeats. ----

export const COMPONENT_LIMIT = 100;
const coordinate = z.number().finite().min(-INPUT_LIMITS.coordinate).max(INPUT_LIMITS.coordinate);
export const repeatArrangementSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("linear"), count: z.number().int().min(1).max(200), spacingX: coordinate, spacingY: coordinate }).strict(),
  z.object({ kind: z.literal("grid"), rows: z.number().int().min(1).max(32), columns: z.number().int().min(1).max(32), spacingX: coordinate, spacingY: coordinate }).strict(),
  z.object({ kind: z.literal("radial"), count: z.number().int().min(1).max(200), radius: z.number().finite().min(0).max(INPUT_LIMITS.coordinate),
    startAngle: z.number().finite().min(-360_000).max(360_000), endAngle: z.number().finite().min(-360_000).max(360_000) }).strict(),
  // Copies every `spacing` px along a drawn path (points relative to the first copy), turned to follow it.
  z.object({ kind: z.literal("path"), points: z.array(z.tuple([coordinate, coordinate])).min(2).max(2000),
    spacing: z.number().finite().min(1).max(INPUT_LIMITS.coordinate), closed: z.boolean(),
    // Distances along the path of copies removed from the middle (left as gaps).
    gaps: z.array(z.number().finite().min(0).max(1e7)).max(400).optional(),
    // A smooth curve through the points (bend points) instead of straight segments between them.
    smooth: z.boolean().optional() }).strict(),
]);
export type RepeatArrangement = z.infer<typeof repeatArrangementSchema>;
const tintSchema = z.object({ color: paint, ref: styleId.optional() }).strict();

// A group drawn from settings, redrawn when they change: an agarose gel (lanes of bands typed as sizes).
export const gelSpecSchema = z.object({ kind: z.literal("gel"), ladder: z.enum(["1kb", "100bp", "none"]), look: z.enum(["stained", "inverted"]),
  sizeLabels: z.boolean(), lanes: z.array(z.object({ label: z.string().max(24), bands: z.string().max(400) }).strict()).max(24) }).strict();
export type GelSpec = z.infer<typeof gelSpecSchema>;

export type ProjectObject =
  | LeafObject
  | (z.infer<typeof common5> & { kind: "group"; children: ProjectObject[]; generator?: GelSpec })
  | (z.infer<typeof common5> & { kind: "component"; componentId: string; tint: z.infer<typeof tintSchema> | null })
  | (z.infer<typeof common5> & { kind: "repeat"; source: ProjectObject; arrangement: RepeatArrangement });

export const projectObjectSchema: z.ZodType<ProjectObject> = z.lazy(() =>
  z.union([
    ...leafSchemas,
    common5.extend({ kind: z.literal("group"), children: z.array(projectObjectSchema).max(INPUT_LIMITS.objects), generator: gelSpecSchema.optional() }),
    // An instance draws its definition; its own children are never stored.
    common5.extend({ kind: z.literal("component"), componentId: styleId, tint: tintSchema.nullable() }),
    // A repeat draws its source (in the repeat's own coordinates) once per copy.
    common5.extend({ kind: z.literal("repeat"), source: projectObjectSchema, arrangement: repeatArrangementSchema }),
  ]),
);

export const componentDefinitionSchema = z.object({
  id: styleId,
  name: z.string().min(1).max(128),
  naturalSize: z.object({ width: z.number().positive().max(INPUT_LIMITS.coordinate), height: z.number().positive().max(INPUT_LIMITS.coordinate) }).strict(),
  object: projectObjectSchema,
}).strict();
export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;

export const DISPLAY_UNITS = ["px", "mm", "cm", "in", "pt"] as const;
export const exportRowSchema = z.object({
  format: z.enum(["png", "svg", "pdf"]),
  dpi: z.number().int().min(72).max(2400),
  suffix: z.string().regex(/^[A-Za-z0-9_-]{0,32}$/),
  background: z.enum(["page", "transparent"]),
}).strict();
export const exportSettingsSchema = z.object({
  rows: z.array(exportRowSchema).min(1).max(STYLE_LIMITS.exportRows),
  scope: z.enum(["figure", "panels"]),
  // Top-level groups exported as separate panels; a stale ID is rejected.
  regions: z.array(z.string().min(1).max(128)).max(STYLE_LIMITS.regions),
}).strict();
const styleName = z.string().min(1).max(64);
export const stylesSchema = z.object({
  colors: z.array(z.object({ id: styleId, name: styleName, color: paint }).strict()).max(STYLE_LIMITS.colors),
  text: z.array(z.object({ id: styleId, name: styleName, fontFamily: textFields.fontFamily.optional(), fontSize: textFields.fontSize.optional(),
    fontWeight: textFields.fontWeight.optional(), fill: paint.optional() }).strict()).max(STYLE_LIMITS.text),
  lines: z.array(z.object({ id: styleId, name: styleName, stroke: paint.optional(), strokeWidth: z.number().min(0).max(10_000).optional(),
    strokeStyle: strokeStyleSchema.optional(), ends: lineEndsSchema.optional() }).strict()).max(STYLE_LIMITS.lines),
}).strict();
export const guideSchema = z.object({
  id: styleId,
  axis: z.enum(["x", "y"]),
  position: z.number().finite().min(-INPUT_LIMITS.coordinate).max(INPUT_LIMITS.coordinate),
}).strict();

const version5Shape = {
  metadata: metadataSchema,
  document: version4DocumentSchema.extend({ displayUnit: z.enum(DISPLAY_UNITS), export: exportSettingsSchema }).strict(),
  assets: z.array(projectAssetSchema).max(INPUT_LIMITS.assets),
  media: z.array(mediaSchema).max(100),
  dataSources: z.array(dataSourceSchema).max(INPUT_LIMITS.dataSources),
  datasets: z.array(datasetSchema).max(INPUT_LIMITS.datasets),
  styles: stylesSchema,
  guides: z.array(guideSchema).max(STYLE_LIMITS.guides),
  settings: version4SettingsSchema.extend({ guidesLocked: z.boolean() }).strict(),
};

/** Format 5.0.0, frozen for migration: no components, no instances, no repeats. */
export const version5ProjectSchema = z.object({
  formatVersion: z.literal("5.0.0"),
  objects: z.array(version5ObjectSchema).max(INPUT_LIMITS.objects),
  ...version5Shape,
}).strict();
export type Version5Project = z.infer<typeof version5ProjectSchema>;

export const openBioFigureProjectSchema = z.object({
  formatVersion: z.literal(FORMAT_VERSION),
  objects: z.array(projectObjectSchema).max(INPUT_LIMITS.objects),
  ...version5Shape,
  components: z.array(componentDefinitionSchema).max(COMPONENT_LIMIT),
}).strict();

export type OpenBioFigureProject = z.infer<typeof openBioFigureProjectSchema>;
export type ProjectStyles = OpenBioFigureProject["styles"];
export type ExportSettings = OpenBioFigureProject["document"]["export"];
export type Guide = OpenBioFigureProject["guides"][number];

const samePaint = (left: string | null | undefined, right: string | null | undefined) => (left ?? "").toLowerCase() === (right ?? "").toLowerCase();

function unique(ids: string[], what: string) {
  if (new Set(ids).size !== ids.length) throw new InputError("duplicate_id", `${what} IDs must be unique.`);
}

// Every reference must name a live definition, and a linked colour must equal its swatch: the stored
// literal is the resolved value every consumer reads.
function checkReferences(project: OpenBioFigureProject) {
  const { styles } = project;
  unique(styles.colors.map(item => item.id), "Colour style");
  unique(styles.text.map(item => item.id), "Text style");
  unique(styles.lines.map(item => item.id), "Line style");
  unique(project.guides.map(item => item.id), "Guide");
  const colors = new Map(styles.colors.map(item => [item.id, item.color]));
  const text = new Set(styles.text.map(item => item.id)), lines = new Set(styles.lines.map(item => item.id));
  const stale = () => { throw new InputError("missing_style", "A style reference is missing or out of date."); };
  const visit = (objects: ProjectObject[]) => {
    for (const object of objects) {
      if (object.fillRef !== undefined && (!colors.has(object.fillRef) || !samePaint(colors.get(object.fillRef), object.fill))) stale();
      if (object.strokeRef !== undefined && (!colors.has(object.strokeRef) || !samePaint(colors.get(object.strokeRef), object.stroke))) stale();
      if (object.kind === "text" && object.textStyleRef !== undefined && !text.has(object.textStyleRef)) stale();
      if ((object.kind === "line" || object.kind === "connector") && object.lineStyleRef !== undefined && !lines.has(object.lineStyleRef)) stale();
      if (object.kind === "plot") for (const entry of object.plot.appearance.groupColors)
        if (entry.ref !== undefined && (!colors.has(entry.ref) || !samePaint(colors.get(entry.ref), entry.color))) stale();
      if (object.kind === "component" && object.tint?.ref !== undefined &&
          (!colors.has(object.tint.ref) || !samePaint(colors.get(object.tint.ref), object.tint.color))) stale();
      if (object.kind === "group") visit(object.children);
      if (object.kind === "repeat") visit([object.source]);
    }
  };
  visit(project.objects);
  for (const definition of project.components) visit([definition.object]);
  const panels = new Set(project.objects.filter(object => object.kind === "group").map(object => object.id));
  unique(project.document.export.regions, "Export region");
  if (project.document.export.regions.some(id => !panels.has(id)))
    throw new InputError("missing_region", "An export panel no longer exists as a top-level group.");
}

export function parseProject(value: unknown): OpenBioFigureProject {
  preflightValue(value);
  const result = openBioFigureProjectSchema.safeParse(value);
  if (!result.success) throw new InputError("invalid_project", "Project structure or values are unsupported.");
  const project = result.data;
  checkReferences(project);
  if (project.assets.reduce((sum, asset) => sum + asset.licenseNotices.reduce((bytes, notice) => bytes + new TextEncoder().encode(notice.text).length, 0), 0) > NOTICE_LIMITS.projectBytes)
    throw new InputError("notice_limit", "License notices exceed the project byte budget.");
  const sources = new Set<string>();
  for (const source of project.dataSources) {
    if (sources.has(source.id)) throw new InputError("duplicate_id", "Project data source IDs must be unique.");
    sources.add(source.id);
  }
  const datasets = new Set<string>();
  const usedSources = new Set<string>();
  for (const dataset of project.datasets) {
    if (datasets.has(dataset.id)) throw new InputError("duplicate_id", "Project dataset IDs must be unique.");
    datasets.add(dataset.id);
    if (!sources.has(dataset.sourceId)) throw new InputError("missing_data_source", "A dataset references a missing data source.");
    usedSources.add(dataset.sourceId);
    if (dataset.columns.some((column, index) => column.key !== `c${index}`))
      throw new InputError("invalid_columns", "Dataset column keys must be unique and contiguous in source order.");
  }
  if (usedSources.size !== sources.size)
    throw new InputError("unused_data_source", "Every data source must be referenced by a dataset.");
  if (project.document.width * project.document.height > INPUT_LIMITS.pngPixels)
    throw new InputError("document_too_large", "The document exceeds the canvas budget. Reduce its dimensions.");
  const assets = new Map<string, { commands: number; elements: number }>();
  const media = new Map<string, ProjectImage>();
  for (const image of project.media) {
    if (media.has(image.id)) throw new InputError("duplicate_id", "Project image IDs must be unique.");
    decodeProjectImage(image);
    media.set(image.id, image);
  }
  let retainedCommands = 0;
  for (const asset of project.assets) {
    if (assets.has(asset.id)) throw new InputError("duplicate_id", "Project asset IDs must be unique.");
    const sanitized = sanitizeSvg(asset.svg);
    asset.svg = sanitized.svg;
    if (sanitized.changed) {
      const note = "Inert comments were removed and SVG serialization was normalized during import.";
      const notes = asset.attribution.modificationNotes ? asset.attribution.modificationNotes + " " + note : note;
      if (notes.length > INPUT_LIMITS.textLength)
        throw new InputError("text_limit", "SVG modification notes exceed the supported text limit.");
      asset.attribution.modified = true;
      asset.attribution.modificationNotes = notes;
    }
    // A portable file or recovery record cannot grant reviewed catalogue status.
    // Reconstruct approval from the application-owned manifest and SVG fingerprint.
    asset.verified = matchesApprovedAsset(asset);
    assets.set(asset.id, { commands: sanitized.pathCommands, elements: sanitized.elements });
    retainedCommands += sanitized.pathCommands;
  }
  const ids = new Set<string>();
  const connectorIds = new Set<string>();
  let objectCount = 0;
  let commands = 0;
  let elements = 0;
  const plotBudget = { elements: 0, commands: 0, text: 0, bytes: 0 };
  // Every object is charged as many times as it is drawn: copies of a repeat multiply its source, and
  // an instance charges its whole definition. Budgets are checked as they grow, so an expansion that
  // cannot fit is refused before anything is built.
  const exceeded = (times: number) => {
    if (objectCount > INPUT_LIMITS.objects)
      throw new InputError("object_limit", times > 1 ? "This repeat would draw more objects than a figure supports. Reduce its copies or its source."
        : "Project object count exceeds the supported limit.");
    if (commands > INPUT_LIMITS.documentPathCommands || elements > INPUT_LIMITS.documentVectorElements)
      throw new InputError("vector_limit", times > 1 ? "This repeat would draw more vector paths than a figure supports. Reduce its copies or its source."
        : "Expanded artwork exceeds the project vector budget.");
  };
  const charge = (object: ProjectObject, context: SemanticVisit, track: { ids: Set<string>; connectors: Set<string> } | null) => {
    const times = context.multiplicity;
    objectCount += times;
    if (track) {
      if (track.ids.has(object.id)) throw new InputError("duplicate_id", "Project object IDs must be unique.");
      track.ids.add(object.id);
      if (object.kind === "connector") track.connectors.add(object.id);
    }
    const { scaleX, scaleY } = plotTransform(context.parent, object);
    if (Math.max(scaleX, scaleY) > INPUT_LIMITS.scale ||
        object.width * scaleX > INPUT_LIMITS.coordinate || object.height * scaleY > INPUT_LIMITS.coordinate)
      throw new InputError("transform_limit", "Project transforms exceed the supported geometry budget.");
    if (object.kind === "svg") {
      const asset = assets.get(object.assetId);
      if (!asset) throw new InputError("missing_asset", "Project contains a missing asset reference.");
      commands += asset.commands * times;
      elements += asset.elements * times;
    }
    // Generated line geometry (the shaft and each end outline) counts against the vector budget.
    if (object.kind === "line" || object.kind === "connector") {
      const budget = lineGeometryBudget(object);
      commands += budget.commands * times;
      elements += budget.elements * times;
    }
    if (object.kind === 'plot') {
      const dataset = project.datasets.find(dataset => dataset.id === object.plot.datasetId);
      const source = project.dataSources.find(source => source.id === dataset?.sourceId);
      const scene = buildPlotScene(source, dataset, object.plot, object.width * scaleX, object.height * scaleY);
      for (const key of ['elements', 'commands', 'text', 'bytes'] as const) plotBudget[key] += scene.budget[key] * times;
      if (plotBudget.elements > INPUT_LIMITS.plotElements || plotBudget.commands > INPUT_LIMITS.plotPathCommands || plotBudget.text > INPUT_LIMITS.plotText || plotBudget.bytes > INPUT_LIMITS.plotBytes)
        throw new InputError('plot_budget', 'The figure exceeds its plot export budget. Reduce points, labels or plots before applying.');
      commands += scene.budget.commands * times; elements += scene.budget.elements * times;
    }
    if (object.kind === "image") {
      const image = media.get(object.mediaId);
      if (!image || object.cropX + object.cropWidth > image.width || object.cropY + object.cropHeight > image.height)
        throw new InputError("missing_image", "Project image or crop is invalid.");
    }
    exceeded(times);
  };
  // Connectors attach to objects of the same tree (the figure's, or one definition's), never to a connector.
  const checkAttachments = (objects: readonly ProjectObject[], known: Set<string>, connectors: Set<string>) => {
    for (const object of objects) {
      if (object.kind === "connector")
        for (const attachment of [object.start, object.end])
          if (attachment && (!known.has(attachment.objectId) || connectors.has(attachment.objectId)))
            throw new InputError("missing_attachment", "A connector references a missing object.");
      if (object.kind === "group") checkAttachments(object.children, known, connectors);
      if (object.kind === "repeat") checkAttachments([object.source], known, connectors);
    }
  };
  // Every definition is validated on its own, used or not: references, cycles, repeat nesting, its own
  // IDs and its full expanded size. Its charges are then set aside; instances charge it again.
  const components = project.components;
  unique(components.map(item => item.id), "Component");
  for (const definition of components) {
    const saved = { objectCount, commands, elements, plots: { ...plotBudget } };
    const own = { ids: new Set<string>(), connectors: new Set<string>() };
    walkSemantic([definition.object], { components, visit: (object, context) => charge(object, context, context.owner === definition.id ? own : null) },
      identityTransform, 1, 0, [definition.id], false, definition.id);
    checkAttachments([definition.object], own.ids, own.connectors);
    objectCount = saved.objectCount; commands = saved.commands; elements = saved.elements; Object.assign(plotBudget, saved.plots);
  }
  const track = { ids, connectors: connectorIds };
  walkSemantic(project.objects, { components, visit: (object, context) => charge(object, context, context.owner === null ? track : null) });
  checkAttachments(project.objects, ids, connectorIds);
  if (Math.max(commands, retainedCommands) > INPUT_LIMITS.documentPathCommands || elements > INPUT_LIMITS.documentVectorElements)
    throw new InputError("vector_limit", "Expanded artwork exceeds the project vector budget.");
  return project;
}
