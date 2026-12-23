import { product } from "../product";
import { identityTransform, plotTransform, type LinearTransform } from '../domain/plots/transform';
import { loadFigureFonts, prepareProjectPlots } from '../domain/plots/prepare';
import {
  ActiveSelection,
  Canvas,
  Ellipse,
  Circle,
  Color,
  FabricObject,
  FabricImage,
  FabricText,
  Group,
  IText,
  Line,
  Path,
  PencilBrush,
  Rect,
  LayoutStrategy,
  Point,
  util,
  type TPointerEvent,
} from "fabric";
import { checkReparent, objectPath, replaceObject } from "../domain/project/tree";
import { brushAlongPath, type PathBrushKind } from "../domain/scientific/elements";
import { structureScale } from "../domain/scientific/structureAsset";
import { makeZoomInset } from "../domain/project/inset";
import { repeatPlacements, tintTree } from "../domain/project/semantic";
import { drawnPath } from "../domain/project/pathRepeat";
import { colorFamilies, recolorFamily, type ColorUse } from "../domain/styles/colorFamilies";
import { gelParts } from "../domain/scientific/gel";
import { editPathPoints, editPathRepeat, expandInPlace, type PathPointEdit, insertInstance, instanceCount, makeComponent, makeRepeat, redefineComponent, setInstanceTint, updateRepeat } from "../domain/project/components";
import { figureFromObjects, fragmentOf, insertFigure, mergeFragment } from "../domain/project/transfer";
import { drawingGroup, loadDrawingParts } from "./svgDrawing";
import { createNativeShape, updateNativeShape } from "./nativeShape";
import { createPlotObject, updatePlotObject } from './plotObject';
import { canonical, hasLineEnds, isPathConnector, planProjectPatch } from "./projectPatch";
import type { CommandText } from "./commands";
import { appearanceOf, compatibleAppearance, resolveAppearance, type Appearance } from "./appearance";
import { gatherTargets, snapMove, snapScale, type Box, type Guide, type SnapTargets } from "../domain/geometry/snapping";
import { endShape, fitStretch, lineGeometry, lineStretch, type LineEnds } from "../domain/geometry/lineGeometry";
import { rasterSize, regionProject, type ExportRegion } from "../domain/export/physical";
import { alignOffsets, distributeOffsets, isNoop, unionBox, type AlignMode, type AlignTarget, type DistributeMode } from "../domain/geometry/layout";
import type { ReferencePoint } from "../domain/preferences/preferences";
import type { PlotSpec } from '../domain/plots/spec';
import type { DataSource, Dataset } from '../domain/data/schema';
import type { ProjectAsset } from "../domain/assets/schema";
import { sanitizeSvg, isSafePaint } from "../domain/assets/sanitize";
import { bakeArtworkPaint, createArtworkVariant } from "../domain/assets/artwork";
import {
  parseProject,
  type ComponentDefinition,
  type RepeatArrangement,
  type GelSpec,
  type StructureSpec,
  type ExportSettings,
  type Guide as RulerGuide,
  type OpenBioFigureProject,
  type ProjectObject,
} from "../domain/project/schema";
import { assertPngDimensions, INPUT_LIMITS, InputError } from "../domain/security/input";
import { findShape, SHAPE_STYLE, type ShapeId } from "../domain/shapes/registry";
import { imageDataUrl, type ProjectImage } from "../domain/media/images";
import { THUMBNAIL_LIMITS } from "../domain/storage/figureLibrary";
import {
  createScientificElement,
  scientificComponent,
  type ScientificElementKind,
} from "../domain/scientific/elements";

type ObjectKind = ProjectObject["kind"];
type ConnectorObject = Extract<ProjectObject, { kind: "connector" }>;
type ConnectorAttachment = NonNullable<ConnectorObject["start"]>;
type ConnectorRouting = NonNullable<ConnectorObject["routing"]>;
type ManagedObject = FabricObject & {
  obfId?: string;
  obfKind?: ObjectKind;
  obfName?: string;
  obfAssetId?: string;
  /** A drawing's recoloured colours: each original colour (#rrggbb) to the colour it is painted. */
  obfColorMap?: Record<string, string>;
  /** A group drawn from settings (a gel): the settings it is redrawn from. */
  obfGenerator?: GelSpec;
  /** A drawing of a molecular structure: the settings it was drawn with. It scales only as a whole. */
  obfStructure?: StructureSpec;
  obfShapeId?: ShapeId;
  obfAdjustment?: number;
  obfLabel?: string;
  obfPlot?: PlotSpec;
  obfPlotNotices?: string[];
  obfPlotError?: string | null;
  obfMediaId?: string;
  obfRound?: boolean;
  obfConnectorStart?: ConnectorAttachment | null;
  obfConnectorEnd?: ConnectorAttachment | null;
  obfConnectorRouting?: ConnectorRouting;
  obfConnectorPoints?: [number, number, number, number];
  /** Format 5 fields that Fabric does not hold: style links, the stroke style, line ends and corner radius. */
  obfExtras?: Extras;
  /** A line drawn as a shaft with end outlines: its end points relative to its centre. */
  obfLinePoints?: [number, number, number, number];
  /** A component instance: what it draws is its definition, never saved as its own children. */
  obfComponentId?: string;
  obfTint?: { color: string; ref?: string } | null;
  /** A repeat: its source and arrangement; the copies drawn are never saved. */
  obfRepeat?: { source: ProjectObject; arrangement: RepeatArrangement };
};
type StrokeStyle = NonNullable<ProjectObject["strokeStyle"]>;
interface Extras {
  fillRef?: string; strokeRef?: string; strokeStyle?: StrokeStyle; ends?: LineEnds;
  lineStyleRef?: string; textStyleRef?: string; cornerRadius?: number;
}
const EXTRA_FIELDS = ["fillRef", "strokeRef", "strokeStyle", "ends", "lineStyleRef", "textStyleRef", "cornerRadius"] as const;

export interface SelectionSnapshot {
  count: number;
  id: string | null;
  kind: ObjectKind | "mixed" | null;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  opacity: number;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  fontFamily?: string;
  fontSize?: number;
  textAlign?: "left" | "center" | "right" | "justify";
  shapeId?: ShapeId;
  adjustment?: number;
  label?: string;
  plot?: PlotSpec;
  plotNotices?: string[];
  plotError?: string | null;
  mediaId?: string;
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;
  imageWidth?: number;
  imageHeight?: number;
  flipX?: boolean;
  round?: boolean;
  flipY?: boolean;
  connectorStart?: ConnectorAttachment | null;
  connectorEnd?: ConnectorAttachment | null;
  connectorRouting?: ConnectorRouting;
  strokeStyle?: StrokeStyle | null;
  ends?: LineEnds | null;
  /** Exchanges the start and end of the selected lines; never part of a snapshot. */
  swapEnds?: boolean;
  cornerRadius?: number;
  fillRef?: string | null;
  strokeRef?: string | null;
  textStyleRef?: string | null;
  lineStyleRef?: string | null;
  /** A component instance: its component, and how many instances a change to it would update. */
  componentId?: string;
  componentName?: string;
  instances?: number;
  /** An instance's tint: a literal colour, or a palette colour's resolved value with its link; null for none. */
  tint?: { color: string; ref?: string } | null;
  /** A repeat's arrangement. */
  repeat?: RepeatArrangement;
  /** The selected path repeat shows its bend points for editing. */
  editingPoints?: boolean;
  /** A gel's settings, when the group is drawn from them. */
  generator?: GelSpec;
  /** A molecular structure's drawing settings, when the drawing is one. */
  structure?: StructureSpec;
  /** A drawing's colour families, each with the colour its main shade is painted now. */
  colorFamilies?: { id: string; label: string; base: string; current: string }[];
  locked: boolean;
  visible: boolean;
  /** Fields whose values differ across a multiple selection; the shown value is the first object's. */
  mixed: string[];
  /** The selection's bounding box in document coordinates, strokes included. */
  bounds: Box;
  /** The members of a multiple selection, for choosing the key object. */
  members: { id: string; name: string }[];
  keyObjectId: string | null;
}

/** A live measurement while dragging or resizing, for the status bar and the canvas readout. */
export type Readout = { kind: "move"; dx: number; dy: number } | { kind: "size"; width: number; height: number };

export interface EditorOptions {
  smartGuides: boolean;
  spacingGuides: boolean;
  measurementLabels: boolean;
  /** Snap distance in screen pixels; divided by `zoom` on the canvas. */
  snapTolerancePx: number;
  zoom: number;
  referencePoint: ReferencePoint;
  constrainProportions: boolean;
  scaleStrokes: boolean;
  /** Translated words drawn beside guides. */
  guideLabels: { align: string; center: string; page: string; gap: string; guide: string };
  onReadout: (readout: Readout | null) => void;
  onGesture: (active: boolean) => void;
}

export interface LayerSnapshot {
  id: string;
  name: string;
  kind: ObjectKind;
  locked: boolean;
  visible: boolean;
  selected: boolean;
  description?: string;
  /** 0 for a top-level object. */
  depth: number;
  parentId: string | null;
  /** Children front to back, for groups. */
  childIds: string[];
  /** Place among its siblings, 0 being the front, and how many siblings there are. */
  position: number;
  siblings: number;
  /** Visible and unlocked through itself and every ancestor. */
  effectiveVisible: boolean;
  effectiveLocked: boolean;
}

/** The label of one undo step, shown as "Undo Move" and the like. */
export type HistoryLabel = CommandText;

export interface EditorSnapshot {
  project: OpenBioFigureProject;
  selection: SelectionSnapshot | null;
  layers: LayerSnapshot[];
  /** The step a content change records; null for loads and selection changes. */
  label: HistoryLabel | null;
  /** A preview inside an open undo group: shown, but neither recorded nor saved until the group ends. */
  transient: boolean;
  /** The groups open for editing, outermost first (the breadcrumb); empty when none is. */
  isolation: { id: string; name: string }[];
}

export interface ArtworkTarget {
  object: Extract<ProjectObject, { kind: "svg" }>;
  asset: ProjectAsset;
  svg: string;
  documentId: string;
}

const newId = (): string => globalThis.crypto.randomUUID();

const defaults = {
  fill: "#DFF4F5",
  stroke: "#066F79",
  strokeWidth: 2,
  opacity: 1,
  originX: "center" as const,
  originY: "center" as const,
};

function tag(
  object: FabricObject,
  kind: ObjectKind,
  name: string,
  id = newId(),
): ManagedObject {
  const managed = object as ManagedObject;
  managed.obfId = id;
  managed.obfKind = kind;
  managed.obfName = name;
  object.set({ originX: "center", originY: "center" });
  return managed;
}

function colorValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function connectorPath(points: [number, number, number, number], routing: ConnectorRouting): string {
  const [x1, y1, x2, y2] = points;
  const middle = (x1 + x2) / 2;
  if (routing === "elbow") return `M ${x1} ${y1} L ${middle} ${y1} L ${middle} ${y2} L ${x2} ${y2}`;
  if (routing === "curved") return `M ${x1} ${y1} C ${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
  return `M ${x1} ${y1} L ${x2} ${y2}`;
}

function attachmentPoint(object: FabricObject, site: ConnectorAttachment["site"]): { x: number; y: number } {
  const center = object.getCenterPoint();
  if (site === "center") return center;
  const corners = object.getCoords();
  const [a, b] = site === "top" ? [corners[0]!, corners[1]!]
    : site === "right" ? [corners[1]!, corners[2]!]
    : site === "bottom" ? [corners[2]!, corners[3]!] : [corners[3]!, corners[0]!];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function allManagedObjects(objects: FabricObject[]): ManagedObject[] {
  return objects.flatMap(object => {
    const managed = object as ManagedObject;
    return managed.obfKind === "group" && object instanceof Group
      ? [managed, ...allManagedObjects(object.getObjects())] : [managed];
  });
}

function makeAttachedConnector(value: ConnectorObject): ManagedObject {
  const points: [number, number, number, number] = [
    value.x + value.points[0], value.y + value.points[1],
    value.x + value.points[2], value.y + value.points[3],
  ];
  const path = new Path(connectorPath(points, value.routing ?? "straight"), {
    fill: null, stroke: value.stroke ?? "#263238", strokeWidth: value.strokeWidth,
    originX: "center", originY: "center", selectable: !value.locked, evented: !value.locked,
    lockMovementX: true, lockMovementY: true, hasControls: false,
  });
  const managed = tag(path, "connector", value.name, value.id);
  managed.obfConnectorStart = value.start ?? null;
  managed.obfConnectorEnd = value.end ?? null;
  managed.obfConnectorRouting = value.routing ?? "straight";
  managed.obfConnectorPoints = points;
  managed.set({ opacity: value.opacity, visible: value.visible });
  return managed;
}

// The group an object belongs to in the figure (an ActiveSelection only borrows its members).
// Every managed object drawn, also inside instances and repeats (the content of every instance and copy;
// those share IDs), but not the parts of a line assembly.
function drawnObjects(objects: FabricObject[]): ManagedObject[] {
  return objects.flatMap(object => {
    const managed = object as ManagedObject;
    return object instanceof Group && ["group", "component", "repeat"].includes(managed.obfKind ?? "")
      ? [managed, ...drawnObjects(object.getObjects())] : [managed];
  });
}

function parentOf(object: FabricObject): (Group & ManagedObject) | null {
  const parent = object.parent;
  return parent instanceof Group && !(parent instanceof ActiveSelection) ? parent as Group & ManagedObject : null;
}

function ancestorsOf(object: FabricObject): (Group & ManagedObject)[] {
  const chain: (Group & ManagedObject)[] = [];
  for (let parent = parentOf(object); parent; parent = parentOf(parent)) chain.push(parent);
  return chain;
}

// The figure's own hide and lock flags, inherited from every ancestor group.
const effectivelyVisible = (object: FabricObject) => object.visible && ancestorsOf(object).every(group => group.visible);
const effectivelyLocked = (object: FabricObject) => !object.selectable || ancestorsOf(object).some(group => !group.selectable);

// Placement relative to the object's own parent (or the page), also while a multiple selection holds it;
// `inWorld` gives document placement, for copies that may be pasted elsewhere.
function common(object: ManagedObject, inWorld = false) {
  const parent = parentOf(object);
  const borrowed = object.group instanceof ActiveSelection;
  const world = inWorld || borrowed ? util.qrDecompose(parent && !inWorld
    ? util.multiplyTransformMatrices(util.invertTransform(parent.calcTransformMatrix()), object.calcTransformMatrix())
    : object.calcTransformMatrix()) : null;
  return {
    id: object.obfId ?? newId(),
    name: object.obfName ?? "Object",
    x: world?.translateX ?? object.left,
    y: world?.translateY ?? object.top,
    width: Math.max(0.1, object.width),
    height: Math.max(0.1, object.height),
    scaleX: Math.max(0.001, world?.scaleX ?? object.scaleX),
    scaleY: Math.max(0.001, world?.scaleY ?? object.scaleY),
    angle: world?.angle ?? object.angle,
    opacity: object.opacity,
    visible: object.visible,
    locked: !object.selectable,
    fill: colorValue(object.fill),
    stroke: colorValue(object.stroke),
    strokeWidth: object.strokeWidth,
  };
}

function serializeObject(object: ManagedObject, inWorld = false): ProjectObject {
  return withExtras(object, serializeBase(object, inWorld));
}

function serializeBase(object: ManagedObject, inWorld = false): ProjectObject {
  const kind = object.obfKind ?? "rect";
  const base = common(object, inWorld);
  if (kind === "component" && object.obfComponentId)
    return { ...base, kind, componentId: object.obfComponentId, tint: object.obfTint ? { ...object.obfTint } : null };
  if (kind === "repeat" && object.obfRepeat)
    return { ...base, kind, source: structuredClone(object.obfRepeat.source), arrangement: structuredClone(object.obfRepeat.arrangement) };
  if ((kind === "line" || kind === "connector") && isLineAssembly(object)) {
    const points = [...object.obfLinePoints!] as [number, number, number, number];
    if (kind === "line") return { ...base, kind, points };
    if (object.obfConnectorPoints) return { ...base, kind, points, start: object.obfConnectorStart ?? null, end: object.obfConnectorEnd ?? null,
      routing: object.obfConnectorRouting ?? "straight", scaleX: 1, scaleY: 1, angle: 0 };
    return { ...base, kind, points };
  }
  if (kind === "text") {
    const text = object as IText & ManagedObject;
    return {
      ...base,
      kind,
      text: text.text,
      fontFamily: text.fontFamily,
      fontSize: text.fontSize,
      fontWeight: typeof text.fontWeight === "number" || text.fontWeight === "normal" || text.fontWeight === "bold"
        ? text.fontWeight : Number(text.fontWeight),
      textAlign: text.textAlign as "left" | "center" | "right" | "justify",
    };
  }
  if (kind === "svg")
    return { ...base, kind, assetId: object.obfAssetId ?? "unknown", ...(object.obfColorMap && Object.keys(object.obfColorMap).length ? { colorMap: { ...object.obfColorMap } } : {}),
      ...(object.obfStructure ? { structure: structuredClone(object.obfStructure) } : {}) };
  if (kind === "shape")
    return { ...base, kind, shapeId: object.obfShapeId ?? "rectangle", adjustment: object.obfAdjustment ?? 0.4, label: object.obfLabel ?? "" };
  if (kind === 'plot') {
    if (!object.obfPlot) throw new InputError('plot_state', 'The plot specification is missing.');
    return { ...base, kind, plot: structuredClone(object.obfPlot) };
  }
  if (kind === "image") {
    const image = object as FabricImage & ManagedObject;
    return { ...base, kind, mediaId: image.obfMediaId ?? "unknown", cropX: image.cropX, cropY: image.cropY,
      cropWidth: Math.max(1, Math.round(image.width)), cropHeight: Math.max(1, Math.round(image.height)), flipX: image.flipX, flipY: image.flipY,
      ...(image.obfRound ? { round: true } : {}) };
  }
  if (kind === "connector" && object instanceof Path && (object as ManagedObject).obfConnectorPoints) {
    const connector = object as ManagedObject & Path;
    const [x1, y1, x2, y2] = connector.obfConnectorPoints!;
    return { ...base, kind, points: [x1 - base.x, y1 - base.y, x2 - base.x, y2 - base.y],
      start: connector.obfConnectorStart ?? null, end: connector.obfConnectorEnd ?? null,
      routing: connector.obfConnectorRouting ?? "straight", scaleX: 1, scaleY: 1, angle: 0 };
  }
  if (kind === "line" || kind === "connector") {
    const line = object as Line;
    return { ...base, kind, points: [line.x1, line.y1, line.x2, line.y2] };
  }
  if (kind === "group") {
    const group = object as Group & ManagedObject;
    return {
      ...base,
      kind,
      children: group
        .getObjects()
        .map((child) => serializeObject(child as ManagedObject)),
      ...(group.obfGenerator ? { generator: structuredClone(group.obfGenerator) } : {}),
    };
  }
  // An instance or repeat always carries what it draws; one without it cannot be written back.
  if (kind === "component" || kind === "repeat")
    throw new InputError("component_state", "A component instance or repeat lost what it draws.");
  return { ...base, kind };
}

// What a format 4 figure could hold keeps Fabric's object cache, so such figures draw exactly as they
// always have. Styled strokes, rounded corners and line ends other than the legacy arrow are drawn
// directly as vectors: a cached bitmap placed at a fractional position would soften them against the export.
function drawsDirectly(kind: ProjectObject["kind"], extras: Extras): boolean {
  const style = extras.strokeStyle, ends = extras.ends;
  if (style && (style.dash.length > 0 || style.dashOffset !== 0 || style.cap !== "butt" || style.join !== "miter")) return true;
  if ((extras.cornerRadius ?? 0) > 0) return true;
  if (!ends || (ends.start === "none" && ends.end === "none")) return false;
  return !(kind === "line" && ends.start === "none" && ends.end === "arrow" && ends.scale === 1);
}

// Text drawn opaque is drawn directly, never from a cached bitmap: the browser puts a text baseline on the
// device pixel grid, so text drawn into a cache, whose bitmap is then placed at a fractional position, lands up
// to a pixel off where the exported SVG draws it. Text drawn at an opacity below 1, its own or a containing
// group's, caches as Fabric decides, so that all it paints (glyphs, stroke, decorations, background)
// composites once at that opacity, as the SVG export composites it, rather than each paint at the opacity where
// they overlap. Fabric draws an object at its opacity times its parents' where they draw it, and at its
// opacity times its group's (getObjectOpacity) where it is drawn as a member of a selection.
FabricText.prototype.shouldCache = function (this: FabricText) {
  let opacity = this.opacity;
  for (let parent = this.parent; parent; parent = parent.parent) opacity *= parent.opacity;
  const caching = this.objectCaching && Math.min(opacity, this.getObjectOpacity()) < 1;
  this.ownCaching = (caching && (!this.parent || !this.parent.isOnACache())) || this.needsItsOwnCache();
  return this.ownCaching;
};
// The SVG export places each line of text at its baseline, which the browser lays out in units of 1/64 of
// the text's own pixel before transforming it; the canvas draws the exact baseline. Where that rounding
// carries a baseline across the half pixel the glyphs are placed on, the two draw the line a pixel apart,
// so the canvas puts each baseline on the same 1/64 grid.
const renderTextLine = FabricText.prototype._renderTextLine;
FabricText.prototype._renderTextLine = function (this: FabricText, method, ctx, line, left, top, lineIndex) {
  const drop = this.lineHeight ? this.getHeightOfLine(lineIndex) / this.lineHeight * this._fontSizeFraction : 0;
  renderTextLine.call(this, method, ctx, line, left, Math.round((top - drop) * 64) / 64 + drop, lineIndex);
};

function applyCommon(
  object: FabricObject,
  value: ProjectObject,
): ManagedObject {
  object.set({
    left: value.x,
    top: value.y,
    width: object instanceof Line ? object.width : value.width,
    height: object instanceof Line ? object.height : value.height,
    scaleX: value.scaleX,
    scaleY: value.scaleY,
    angle: value.angle,
    opacity: value.opacity,
    visible: value.visible,
    fill: value.fill ?? undefined,
    stroke: value.stroke ?? undefined,
    strokeWidth: value.strokeWidth,
    selectable: !value.locked,
    evented: !value.locked,
    lockMovementX: value.locked,
    lockMovementY: value.locked,
    originX: "center",
    originY: "center",
  });
  const extras = extrasOf(value);
  if (drawsDirectly(value.kind, extras)) object.objectCaching = false;
  if (object instanceof Rect || object instanceof Ellipse || object instanceof Line || object instanceof Path) object.set(strokeStyleProps(extras.strokeStyle));
  if (object instanceof Rect) object.set({ rx: extras.cornerRadius ?? 0, ry: extras.cornerRadius ?? 0 });
  const managed = tag(object, value.kind, value.name, value.id);
  managed.obfExtras = extras;
  return managed;
}

function extrasOf(value: ProjectObject): Extras {
  const extras: Extras = {};
  for (const field of EXTRA_FIELDS) {
    const item = (value as Record<string, unknown>)[field];
    if (item !== undefined) Object.assign(extras, { [field]: structuredClone(item) });
  }
  return extras;
}

// Adds the format 5 fields an object carries, limited to those its kind supports.
function withExtras(object: ManagedObject, value: ProjectObject): ProjectObject {
  const extras = object.obfExtras ?? {}, target = value as Record<string, unknown>;
  const lineKind = value.kind === "line" || value.kind === "connector";
  for (const field of EXTRA_FIELDS) {
    const item = extras[field];
    if (item === undefined || (field === "cornerRadius" && value.kind !== "rect") || (field === "textStyleRef" && value.kind !== "text") ||
        ((field === "ends" || field === "lineStyleRef") && !lineKind)) continue;
    target[field] = structuredClone(item);
  }
  return value;
}

// Fabric's own stroke style properties, for primitives that draw a stroke themselves.
function strokeStyleProps(style: StrokeStyle | undefined): { strokeLineCap: CanvasLineCap; strokeLineJoin: CanvasLineJoin;
  strokeDashArray: number[] | null; strokeDashOffset: number } {
  return { strokeLineCap: style?.cap ?? "butt", strokeLineJoin: style?.join ?? "miter",
    strokeDashArray: style?.dash.length ? [...style.dash] : null, strokeDashOffset: style?.dashOffset ?? 0 };
}

/** A captured document-wide change: computed from the settled project when it is published. */
type DraftChange = (project: OpenBioFigureProject) => { project: OpenBioFigureProject; label: HistoryLabel; select?: string[] } | null;
// An edit captured when an open instance or repeat closed: the figure it was made in, the instance or
// repeat it came from, and how it changes the figure.
interface Draft { documentId: string; target: string; change: DraftChange }

// Groups that can be opened for editing their members: plain groups, component instances (editing
// their definition) and repeats (editing their source).
const isOpenable = (object: FabricObject): object is Group & ManagedObject =>
  object instanceof Group && ["group", "component", "repeat"].includes((object as ManagedObject).obfKind ?? "");

const isLineAssembly = (object: FabricObject): object is Group & ManagedObject =>
  object instanceof Group && Boolean((object as ManagedObject).obfLinePoints);

// A layout that never runs: the group keeps the box and place it has (see #pushIsolation and #swap).
class HeldLayout extends LayoutStrategy {
  static override type = "held";
  override shouldPerformLayout() { return false; }
}

// Fabric adds to a pointer's client position the scroll offsets above the element under the pointer,
// and to the canvas's offset those above the canvas. A drag keeps reading moves over whatever element
// the pointer crosses: over the workspace margin (whose own scroll is not counted), a side panel or the
// ribbon, the two differ by the scroll of the workspace or the panel, and the dragged object jumps by it,
// back and forth as the pointer crosses the page edge. The pointer is measured against the canvas's box
// on screen instead, the same whatever element it is over.
class EditorCanvas extends Canvas {
  protected override _getPointerImpl(event: TPointerEvent, fromViewport = false): Point {
    const element = this.upperCanvasEl, bounds = element.getBoundingClientRect();
    const client = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!client || !bounds.width || !bounds.height) return super._getPointerImpl(event, fromViewport);
    let pointer = new Point(client.clientX - bounds.left, client.clientY - bounds.top);
    if (!fromViewport) pointer = util.sendPointToPlane(pointer, undefined, this.viewportTransform);
    return pointer.scalarDivide(this.getRetinaScaling())
      .multiply(new Point(element.width / bounds.width, element.height / bounds.height));
  }
}

// A path the editor built (an older routed connector): a Fabric path that carries the figure's metadata.
const isManagedPath = (object: FabricObject): object is Path & ManagedObject => object instanceof Path;

// The shaft and end outlines of a line with ends, in the object's local coordinates. Only the shaft is
// dashed; open ends are solid unfilled strokes and closed ends are filled with the line colour.
function lineParts(points: [number, number, number, number], routing: ConnectorRouting, stroke: string, strokeWidth: number,
  style: StrokeStyle | undefined, ends: LineEnds): Path[] {
  const geometry = lineGeometry(points, routing, strokeWidth, ends);
  // The parts never cache on their own: they are drawn in their line's cache, or directly with it.
  const join = { strokeLineCap: style?.cap ?? "butt", strokeLineJoin: style?.join ?? "miter", originX: "center", originY: "center", objectCaching: false } as const;
  return [
    new Path(geometry.shaft, { ...join, ...strokeStyleProps(style), fill: null, stroke, strokeWidth }),
    ...geometry.heads.map(head => head.filled
      ? new Path(head.d, { ...join, fill: stroke, stroke: null, strokeWidth: 0 })
      : new Path(head.d, { ...join, fill: null, stroke, strokeWidth })),
  ];
}

// How far the parts of a line with ends reach from the object's centre along each axis, strokes included.
function partExtent(parts: Path[]): { x: number; y: number } {
  let x = 0.05, y = 0.05;
  for (const part of parts) {
    const stroke = part.stroke ? part.strokeWidth / 2 : 0;
    x = Math.max(x, Math.abs(part.pathOffset.x) + part.width / 2 + stroke);
    y = Math.max(y, Math.abs(part.pathOffset.y) + part.height / 2 + stroke);
  }
  return { x, y };
}

// Places each part at its own local coordinates (a group's fit layout would recentre them) and sizes
// the group to the parts, symmetrically about the object's centre.
function placeParts(group: Group, parts: Path[]) {
  for (const part of parts) {
    part.set({ left: part.pathOffset.x, top: part.pathOffset.y });
    part.setCoords();
  }
  const extent = partExtent(parts);
  group.set({ width: extent.x * 2, height: extent.y * 2 });
}

function makeLineAssembly(value: Extract<ProjectObject, { kind: "line" | "connector" }>, points = value.points): Group & ManagedObject {
  const routing = value.kind === "connector" ? value.routing ?? "straight" : "straight";
  const parts = lineParts(points, routing, value.stroke ?? "#263238", value.strokeWidth, value.strokeStyle, value.ends!);
  const group = new Group(parts, { originX: "center", originY: "center" }) as Group & ManagedObject;
  placeParts(group, parts);
  group.obfLinePoints = [...points];
  return group;
}

// The parts a line with ends draws for `points`, with its current weight, paint, stroke style and ends.
function assemblyParts(group: Group & ManagedObject, points: [number, number, number, number]): Path[] {
  const extras = group.obfExtras ?? {};
  const routing = group.obfKind === "connector" ? group.obfConnectorRouting ?? "straight" : "straight";
  return lineParts(points, routing, colorValue(group.stroke) ?? "#263238", group.strokeWidth, extras.strokeStyle,
    extras.ends ?? { start: "none", end: "none", scale: 1 });
}

// Redraws a line with ends in place after its points or its paint changed; the end kinds are unchanged.
function redrawLineAssembly(group: Group & ManagedObject, points: [number, number, number, number]) {
  const fresh = assemblyParts(group, points);
  const parts = group.getObjects() as Path[];
  fresh.forEach((part, index) => {
    const current = parts[index];
    if (!current) return;
    current.set({ path: part.path, pathOffset: part.pathOffset, width: part.width, height: part.height,
      fill: part.fill, stroke: part.stroke, strokeWidth: part.strokeWidth });
    current.dirty = true;
  });
  placeParts(group, parts);
  group.obfLinePoints = [...points];
  group.dirty = true;
  group.setCoords();
}

// Inspector fields that rebuild a selected line or connector.
const LINE_EDITS = ["stroke", "strokeWidth", "strokeStyle", "ends", "swapEnds", "strokeRef", "lineStyleRef"] as const;

// The box of a line with ends: its shaft and end outlines about its centre.
function lineSize(value: Extract<ProjectObject, { kind: "line" | "connector" }>) {
  const probe = makeLineAssembly(value);
  return { width: probe.width, height: probe.height };
}

// Folds a resize of a line with ends into its end points, so its ends keep their shape; the line
// weight is multiplied by `weight`.
function bakeLine(group: Group & ManagedObject, weight: number) {
  const sx = group.scaleX, sy = group.scaleY, points = group.obfLinePoints!;
  group.set({ strokeWidth: group.strokeWidth * weight, scaleX: 1, scaleY: 1 });
  redrawLineAssembly(group, [points[0] * sx, points[1] * sy, points[2] * sx, points[3] * sy]);
  recache(group);
}

// Stretches the points of a baked line with ends (along x, y or both) until its finished box measures
// `target` along `axis`: its stroke and end sizes stay constant, so scaling the whole box does not give
// the size asked for, and as the line shortens or turns its ends can make the box shrink and grow again.
// fitStretch searches the whole range of stretches the line can take (at least 0.1 px long, its points
// within the coordinate limit), parameterised by lineStretch so that a line of tiny coordinates needs no
// unrepresentable factor, and takes the most stretched solution; a request below or above every size
// gets the smallest or the largest, and a stretch along an axis the points do not span changes nothing.
// A line that already measures the request is redrawn only when its stored box (an imported one) shows
// another size, so it takes the box it draws. The finished size is measured again and must meet the
// request (or be the extreme) before the line is redrawn, with finite points within the limits. False
// when the line is left as it is.
function fitLine(group: Group & ManagedObject, axis: "x" | "y", stretch: { x: boolean; y: boolean }, target: number): boolean {
  const current = group.obfLinePoints!;
  const measure = (points: [number, number, number, number]) => partExtent(assemblyParts(group, points))[axis] * 2;
  const limit = INPUT_LIMITS.coordinate / 2;
  if (!(Number.isFinite(target) && target > 0)) return false;
  if (!(Math.abs(measure(current) - target) > 1e-7)) {
    if (!(Math.abs((axis === "x" ? group.width : group.height) - target) > 1e-7)) return false;
    redrawLineAssembly(group, current);
    recache(group);
    return true;
  }
  const straight = group.obfKind !== "connector" || (group.obfConnectorRouting ?? "straight") === "straight";
  const domain = lineStretch(current, stretch, axis, limit, straight);
  if (!domain) return false;
  const size = (span: number) => measure(domain.at(span));
  const style = group.obfExtras?.ends;
  const outline = (kind: LineEnds["start"] | undefined) => {
    const shape = endShape(kind ?? "none", { x: 0, y: 0 }, { x: 1, y: 0 }, group.strokeWidth, style?.scale ?? 1);
    return shape ? Math.max(shape.reach, shape.retreat) : 0;
  };
  const fit = fitStretch({ size, target, lowest: domain.lowest, highest: domain.highest, reach: domain.reach, turning: domain.turning,
    ends: Math.max(outline(style?.start), outline(style?.end)) });
  if (!fit) return false;
  const points = domain.at(fit.stretch), finished = measure(points);
  if (!points.every(value => Number.isFinite(value) && Math.abs(value) <= limit) || !Number.isFinite(finished)) return false;
  if (fit.status === "exact" ? Math.abs(finished - target) > 1e-6 : Math.abs(finished - fit.size) > 1e-6) return false;
  redrawLineAssembly(group, points);
  recache(group);
  return true;
}

// A line or connector as Fabric draws it: a plain line, a routed or attached path, or a shaft with ends.
function makeLineObject(value: Extract<ProjectObject, { kind: "line" | "connector" }>): ManagedObject {
  if (hasLineEnds(value)) {
    if (value.kind === "connector" && isPathConnector(value)) {
      // Attached and routed connectors are positioned by their absolute end points.
      const absolute: [number, number, number, number] = [value.x + value.points[0], value.y + value.points[1], value.x + value.points[2], value.y + value.points[3]];
      const group = makeLineAssembly(value);
      const managed = applyCommon(group, { ...value, scaleX: 1, scaleY: 1, angle: 0 });
      managed.set({ lockMovementX: true, lockMovementY: true, hasControls: false });
      managed.obfConnectorStart = value.start ?? null;
      managed.obfConnectorEnd = value.end ?? null;
      managed.obfConnectorRouting = value.routing ?? "straight";
      managed.obfConnectorPoints = absolute;
      return managed;
    }
    return applyCommon(makeLineAssembly(value), value);
  }
  if (value.kind === "connector" && isPathConnector(value)) {
    const managed = makeAttachedConnector(value);
    managed.obfExtras = extrasOf(value);
    managed.set(strokeStyleProps(value.strokeStyle));
    if (drawsDirectly(value.kind, managed.obfExtras)) managed.objectCaching = false;
    return managed;
  }
  return applyCommon(new Line(value.points, { stroke: value.stroke ?? "#263238", strokeWidth: value.strokeWidth, originX: "center", originY: "center" }), value);
}

function makeShape(value: Extract<ProjectObject, { kind: "shape" }>): ManagedObject {
  const shape = createNativeShape(value) as ManagedObject;
  shape.obfShapeId = value.shapeId;
  shape.obfAdjustment = value.adjustment;
  shape.obfLabel = value.label;
  return shape;
}

function applySvgPaint(object: FabricObject, values: {fill?: string | null; stroke?: string | null}) {
  if (object instanceof Group) object.getObjects().forEach(child => applySvgPaint(child, values));
  else {
    if (values.fill !== undefined && object.fill && object.fill !== "none") object.set("fill", values.fill);
    if (values.stroke !== undefined && object.stroke && object.stroke !== "none") object.set("stroke", values.stroke);
  }
}

// The paints each part of a drawing was parsed with, which a recolour paints over (see newDrawing).
const parsedPaints = new WeakMap<FabricObject, Pick<FabricObject, "fill" | "stroke">>();

// A paint as #rrggbb, or null for none, gradients and patterns.
function paintHex(paint: unknown): string | null {
  if (typeof paint !== "string" || paint === "none" || paint === "transparent") return null;
  try { const color = new Color(paint); return color.getAlpha() === 0 ? null : "#" + color.toHex().toLowerCase(); } catch { return null; }
}

// Paints each part of a drawing whose parsed colour has a replacement in `map`.
function applyColorMap(drawing: FabricObject, map: Record<string, string> | undefined) {
  if (!map) return;
  const visit = (object: FabricObject) => {
    if (object instanceof Group) return object.getObjects().forEach(visit);
    const parsed = parsedPaints.get(object) ?? { fill: object.fill, stroke: object.stroke };
    const fill = paintHex(parsed.fill), stroke = paintHex(parsed.stroke);
    if (fill && map[fill]) object.set("fill", map[fill]);
    if (stroke && map[stroke]) object.set("stroke", map[stroke]);
  };
  visit(drawing);
}

// The colours a drawing was parsed with, weighted by how much of it they paint.
function drawingColorUses(drawing: FabricObject): ColorUse[] {
  const uses: ColorUse[] = [];
  const visit = (object: FabricObject) => {
    if (object instanceof Group) return object.getObjects().forEach(visit);
    const parsed = parsedPaints.get(object) ?? { fill: object.fill, stroke: object.stroke };
    const area = Math.max(1, object.width * object.height), fill = paintHex(parsed.fill), stroke = paintHex(parsed.stroke);
    if (fill) uses.push({ hex: fill, weight: area });
    if (stroke) uses.push({ hex: stroke, weight: Math.sqrt(area) * Math.max(0.5, object.strokeWidth ?? 1) });
  };
  visit(drawing);
  return uses;
}

// A drawing of parsed parts, each part's parsed paints recorded.
// A structure drawing scales only as a whole: no edge handles, which would stretch it along one axis.
function markStructure(object: ManagedObject, spec: StructureSpec) {
  object.obfStructure = structuredClone(spec);
  object.setControlsVisibility({ ml: false, mr: false, mt: false, mb: false });
}

function newDrawing(parts: FabricObject[]): Group {
  const record = (object: FabricObject) => {
    if (object instanceof Group) object.getObjects().forEach(record);
    else parsedPaints.set(object, { fill: object.fill, stroke: object.stroke });
  };
  parts.forEach(record);
  return drawingGroup(parts);
}

// Paints a drawing's parts as loading `value` paints them: their parsed paints, then its override. False when a
// part's parsed paints are not known.
function restorePaints(drawing: FabricObject, value: Extract<ProjectObject, { kind: "svg" }>): boolean {
  const reset = (object: FabricObject): boolean => {
    if (object instanceof Group) return object.getObjects().every(reset);
    const paint = parsedPaints.get(object);
    if (paint) object.set(paint);
    return Boolean(paint);
  };
  if (!reset(drawing)) return false;
  applyColorMap(drawing, value.colorMap);
  if (value.fill !== null) applySvgPaint(drawing, { fill: value.fill });
  if (value.stroke !== null) applySvgPaint(drawing, { stroke: value.stroke });
  return true;
}

// What loading builds without waiting for anything, as objectFromProject builds it: a rectangle, ellipse,
// text, line, connector or shape. Null for any other kind.
function plainObject(value: ProjectObject, parentTransform: LinearTransform = identityTransform): ManagedObject | null {
  let object: FabricObject;
  if (value.kind === "rect")
    object = new Rect({
      ...defaults,
      width: value.width,
      height: value.height,
    });
  else if (value.kind === "ellipse") {
    object = new Ellipse({
      ...defaults,
      rx: value.width / 2,
      ry: value.height / 2,
    });
  } else if (value.kind === "text") {
    object = new IText(value.text, {
      fill: value.fill ?? "#263238",
      fontFamily: value.fontFamily,
      fontSize: value.fontSize,
      fontWeight: value.fontWeight,
      textAlign: value.textAlign,
      originX: "center",
      originY: "center",
    });
  } else if (value.kind === "line" || value.kind === "connector") {
    const managed = makeLineObject(value);
    if (rigid(parentTransform) && strokeEligible(managed) && value.scaleX === 1 && value.scaleY === 1)
      managed.strokeUniform = true;
    return managed;
  } else if (value.kind === "shape") object = makeShape(value);
  else return null;
  return finishObject(object, value, parentTransform);
}

function finishObject(object: FabricObject, value: ProjectObject, parentTransform: LinearTransform): ManagedObject {
  const managed = applyCommon(object, value);
  // Only a primitive at identity scale under identity-scaled ancestors renders identically with a constant stroke.
  if (rigid(parentTransform) && strokeEligible(managed) && value.scaleX === 1 && value.scaleY === 1)
    managed.strokeUniform = true;
  return managed;
}

async function objectFromProject(
  value: ProjectObject,
  assets: ProjectAsset[],
  media: ProjectImage[],
  sources: DataSource[] = [],
  datasets: Dataset[] = [],
  parentTransform: LinearTransform = identityTransform,
  components: readonly ComponentDefinition[] = [],
): Promise<ManagedObject> {
  const plain = plainObject(value, parentTransform);
  if (plain) return plain;
  const world = plotTransform(parentTransform, value);
  let object: FabricObject;
  if (value.kind === 'plot') {
    const created = createPlotObject(value, sources, datasets, world.scaleX, world.scaleY, world.skewX);
    object = created.group;
    if (!created.scene.error) value.plot.result = created.scene.result;
    (object as ManagedObject).obfPlot = structuredClone(value.plot);
    (object as ManagedObject).obfPlotNotices = created.scene.notices;
    (object as ManagedObject).obfPlotError = created.scene.error;
  }
  else if (value.kind === "image") {
    const source = media.find(candidate => candidate.id === value.mediaId);
    if (!source) throw new InputError("missing_image", "This project image is missing.");
    const element = new Image();
    element.src = imageDataUrl(source);
    try { await element.decode(); }
    catch { throw new InputError("invalid_image", "The project image could not be decoded."); }
    if (element.naturalWidth !== source.width || element.naturalHeight !== source.height)
      throw new InputError("invalid_image", "The project image dimensions changed.");
    object = new FabricImage(element, { cropX: value.cropX, cropY: value.cropY,
      width: value.cropWidth, height: value.cropHeight, flipX: value.flipX, flipY: value.flipY });
    (object as ManagedObject).obfMediaId = value.mediaId;
    if (value.round) {
      (object as ManagedObject).obfRound = true;
      object.clipPath = new Circle({ radius: 0.5, originX: "center", originY: "center", scaleX: value.cropWidth, scaleY: value.cropHeight });
    }
  }
  else if (value.kind === "svg") {
    const asset = assets.find((candidate) => candidate.id === value.assetId);
    if (!asset) throw new Error(`Missing project asset ${value.assetId}.`);
    object = newDrawing(await loadDrawingParts(sanitizeSvg(asset.svg).svg));
    (object as ManagedObject).obfAssetId = value.assetId;
    if (value.colorMap) { (object as ManagedObject).obfColorMap = { ...value.colorMap }; applyColorMap(object, value.colorMap); }
    if (value.structure) markStructure(object as ManagedObject, value.structure);
    if (value.fill !== null) applySvgPaint(object, {fill: value.fill});
    if (value.stroke !== null) applySvgPaint(object, {stroke: value.stroke});
  } else if (value.kind === "group") {
    const children = await Promise.all(
      value.children.map((child: ProjectObject) =>
        objectFromProject(child, assets, media, sources, datasets, world.matrix, components),
      ),
    );
    object = new Group(children, { originX: "center", originY: "center" });
    if (value.generator) (object as ManagedObject).obfGenerator = structuredClone(value.generator);
    // Stored children already use the group's local coordinates. Fabric's
    // initial fit layout recenters them; restore those coordinates explicitly.
    children.forEach((child, index) => {
      child.set({left: value.children[index]!.x, top: value.children[index]!.y});
      child.setCoords();
    });
  } else if (value.kind === "component" || value.kind === "repeat") {
    // An instance draws its definition and a repeat its copies, as one group that is never a member
    // tree of the figure: its parts are not layers, and only the instance or repeat itself is saved.
    let parts: ProjectObject[];
    if (value.kind === "component") {
      const definition = components.find(item => item.id === value.componentId);
      if (!definition) throw new InputError("missing_component", "A component instance refers to a component that does not exist.");
      const content = structuredClone(definition.object);
      if (value.tint) tintTree(content, value.tint.color);
      parts = [content];
    } else parts = repeatPlacements(value.arrangement).map(placement =>
      ({ ...structuredClone(value.source), x: value.source.x + placement.dx, y: value.source.y + placement.dy, angle: value.source.angle + placement.angle }));
    const children = await Promise.all(parts.map(part => objectFromProject(part, assets, media, sources, datasets, world.matrix, components)));
    object = new Group(children, { originX: "center", originY: "center", subTargetCheck: false, interactive: false });
    children.forEach((child, index) => { child.set({ left: parts[index]!.x, top: parts[index]!.y }); child.setCoords(); });
    const managed = object as ManagedObject;
    if (value.kind === "component") { managed.obfComponentId = value.componentId; managed.obfTint = value.tint ? { ...value.tint } : null; }
    else managed.obfRepeat = { source: structuredClone(value.source), arrangement: structuredClone(value.arrangement) };
  } else {
    throw new Error(
      `Unsupported object kind: ${String((value as { kind?: unknown }).kind)}`,
    );
  }
  return finishObject(object, value, parentTransform);
}

// Updates an existing canvas object to `value` exactly as a full load would build it, for the fields
// that planProjectPatch allows to differ.
function patchObject(object: ManagedObject, value: ProjectObject) {
  if (value.kind === "connector" && isManagedPath(object) && object.obfConnectorPoints) {
    object.set(strokeStyleProps(value.strokeStyle));
    object.obfExtras = extrasOf(value);
    object.set({ stroke: value.stroke ?? "#263238", strokeWidth: value.strokeWidth, opacity: value.opacity,
      visible: value.visible, selectable: !value.locked, evented: !value.locked });
    object.obfName = value.name;
    object.obfConnectorStart = value.start ?? null;
    object.obfConnectorEnd = value.end ?? null;
    object.obfConnectorRouting = value.routing ?? "straight";
    object.obfConnectorPoints = [value.x + value.points[0], value.y + value.points[1], value.x + value.points[2], value.y + value.points[3]];
    return;
  }
  applyCommon(object, value);
  if (strokeEligible(object)) object.strokeUniform = identityScale(object);
  object.setCoords();
}

// Constant line weights (Scale Strokes off) use Fabric's strokeUniform only where it renders exactly
// as the saved figure renders on reopen: plain rectangles, ellipses and lines whose own scale and
// every ancestor group's scale are identity (rotated ancestors are fine). Objects with a legacy
// scale, an anisotropic scale or a scaled ancestor keep strokes that scale with the object, as before.
function strokeEligible(object: FabricObject): boolean {
  const kind = (object as ManagedObject).obfKind;
  return (object instanceof Rect || object instanceof Ellipse || object instanceof Line) &&
    (kind === "rect" || kind === "ellipse" || kind === "line" || kind === "connector") && identityAncestors(object);
}
const identityScale = (object: FabricObject) => object.scaleX === 1 && object.scaleY === 1;
const identityAncestors = (object: FabricObject) => ancestorsOf(object).every(identityScale);
// Whether a parent transform only rotates: every ancestor's scale is identity.
const rigid = (matrix: LinearTransform) => Math.abs(Math.hypot(matrix[0], matrix[1]) - 1) < 1e-9 &&
  Math.abs(Math.hypot(matrix[2], matrix[3]) - 1) < 1e-9 && Math.abs(matrix[0] * matrix[2] + matrix[1] * matrix[3]) < 1e-9;

// Fabric keeps a cache canvas's sub-pixel placement while the canvas size and zoom stay the same (small
// objects share the 256 px minimum), so after a bake an object would keep the placement of its earlier
// size. A fresh cache places it exactly as the reopened figure does.
const recache = (object: FabricObject) => { object._removeCacheCanvas(); object.dirty = true; };

// Folds the scale of a constant-stroke object into its geometry, so the saved scale stays identity.
// Rounding to 1e-9 px drops the float noise of repeated scaling (40 × 1.9999999999999998), so a bake
// that leaves the size unchanged saves and draws exactly the geometry it started from.
function bakeScale(object: FabricObject) {
  const sx = object.scaleX, sy = object.scaleY, exact = (value: number) => Math.round(value * 1e9) / 1e9;
  if (object instanceof Line) {
    const { left, top } = object;
    object.set({ x1: exact(object.x1 * sx), y1: exact(object.y1 * sy), x2: exact(object.x2 * sx), y2: exact(object.y2 * sy) });
    object.set({ scaleX: 1, scaleY: 1, left, top });
  } else if (object instanceof Ellipse) object.set({ rx: exact(object.rx * sx), ry: exact(object.ry * sy), scaleX: 1, scaleY: 1 });
  else object.set({ width: exact(object.width * sx), height: exact(object.height * sy), scaleX: 1, scaleY: 1 });
  object.set({ strokeUniform: true });
  object.setCoords();
  recache(object);
}

type StrokeState = { object: FabricObject; strokeWidth: number; strokeUniform: boolean };

const REFERENCE_OFFSETS: Record<ReferencePoint, [number, number]> = {
  tl: [-1, -1], t: [0, -1], tr: [1, -1], l: [-1, 0], c: [0, 0], r: [1, 0], bl: [-1, 1], b: [0, 1], br: [1, 1],
};

type Transform = NonNullable<Canvas["_currentTransform"]>;

const gestureLabel = (action: string | undefined): HistoryLabel =>
  action === "drag" ? "Move" : action === "rotate" ? "Rotate" : "Resize";

// Export panels are top-level groups: a panel deleted, ungrouped or nested leaves the export settings
// in the same step, so no stale panel is ever saved.
function pruneRegions(project: OpenBioFigureProject): OpenBioFigureProject {
  const panels = new Set(project.objects.filter(object => object.kind === "group").map(object => object.id));
  const settings = project.document.export;
  if (settings.regions.some(id => !panels.has(id)))
    project.document.export = { ...settings, regions: settings.regions.filter(id => panels.has(id)) };
  return project;
}

// Whether two projects differ in content, whatever their field order. Timestamps are ignored; asset,
// image and data payloads are identified by their immutable IDs.
function contentKey(project: OpenBioFigureProject) {
  const { metadata, assets, media, dataSources, ...rest } = project;
  return canonical([{ ...metadata, updatedAt: null }, assets.map(asset => ({ ...asset, svg: asset.svg.length })),
    media.map(image => image.id), dataSources.map(source => source.id), rest]);
}

export class FabricEditor {
  readonly canvas: Canvas;
  readonly ready: Promise<void>;
  #project: OpenBioFigureProject;
  #onChange: (snapshot: EditorSnapshot) => void;
  #onError: (error: unknown) => void;
  #onBusy: (busy: boolean) => void;
  #suspend = false;
  #busy = false;
  #documentGeneration = 0;
  #preparation: AbortController | null = null;
  // The copied objects in page placement, and the figure they were copied from reduced to what they
  // use: pasted into another figure, they bring their artwork, images, data, styles and components.
  #clipboard: { figureId: string; objects: ProjectObject[]; fragment: OpenBioFigureProject } | null = null;
  // The content of the last published project; a commit that leaves it unchanged keeps `updatedAt`.
  #publishedKey = "";
  // Set by the shell: whether user mutations may run now (no load or document switch in progress).
  #gate: () => boolean = () => true;
  // The pointer transform in progress, from Fabric's `before:transform` until its release or Escape.
  #gesture: { transform: Transform; label: HistoryLabel; original: Partial<FabricObject>;
    connectors: Map<ManagedObject, [number, number, number, number]>; strokes: StrokeState[]; started: boolean } | null = null;
  #options: EditorOptions = { smartGuides: true, spacingGuides: true, measurementLabels: true, snapTolerancePx: 4, zoom: 1,
    referencePoint: "c", constrainProportions: true, scaleStrokes: false,
    guideLabels: { align: "Align", center: "Center", page: "Page", gap: "Gap", guide: "Guide" }, onReadout: () => undefined, onGesture: () => undefined };
  // Snap targets, gathered once per gesture after the pointer has moved 3 screen pixels.
  #targets: SnapTargets | null = null;
  #guides: Guide[] = [];
  #readout: Readout | null = null;
  #overlay = false;
  // While a thumbnail is drawn, Fabric renders into another context and has no top layer to draw on.
  #capturing = false;
  // The transient key object of a multiple selection; never saved.
  #keyId: string | null = null;
  #pressChangedSelection = false;
  // A copied appearance, local to this editor and cleared when another figure opens.
  #styleClipboard: Appearance | null = null;
  // Lines with ends being resized, with their uniform scale when the resize began.
  #pendingLines = new Map<FabricObject, number>();
  // Another page writes this figure: the canvas takes no input until ownership is granted.
  #readOnly = false;
  // Transforms cancelled with Escape: anything still arriving for them is stale and ignored.
  #cancelled = new WeakSet<object>();
  // The one `object:modified` that Fabric fires after a text-editing session, which the session already owns.
  #skipModified = new WeakSet<FabricObject>();
  #text: { target: IText & ManagedObject; text: string; cancel: boolean } | null = null;
  // An open undo group: its commits are previews until it ends as one labelled step, or is cancelled.
  #group: { label: HistoryLabel; previous: OpenBioFigureProject; dirty: boolean; closing: boolean } | null = null;
  #modification: Promise<void> | null = null;
  #updating = false;
  #keyTarget: Document;
  /** Point editing of a path repeat (a drawn membrane): its id, the current bend point and a drag in progress. */
  #pointEdit: { id: string; index: number | null; drag: { index: number; from: Point; at: Point } | null } | null = null;
  #pointEditApplying = false;
  // Capture phase: runs before Fabric's own key handling on the text-editing textarea.
  #onKeyDown = (event: KeyboardEvent) => {
    if (this.#pointEdit && !(event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable=true]"))) {
      if (event.key === "Escape") { this.stopPointEditing(); event.preventDefault(); event.stopPropagation(); return; }
      if ((event.key === "Delete" || event.key === "Backspace") && this.#pointEdit.index !== null) {
        event.preventDefault(); event.stopPropagation();
        this.#applyPointEdit({ remove: this.#pointEdit.index }, "Delete point");
        return;
      }
    }
    if (event.key !== "Escape") return;
    if (this.canvas.isDrawingMode) { this.canvas.isDrawingMode = false; event.preventDefault(); return; }
    const session = this.#text;
    if (session && event.target === session.target.hiddenTextarea) { session.cancel = true; return; }
    if (this.cancelGesture()) event.preventDefault();
    // Otherwise Escape leaves the innermost open group, unless a field, a dialog or an open menu (or the
    // button showing it) has the key: there Escape closes the menu only.
    else if (this.#isolation.length && !(event.target instanceof HTMLElement &&
        event.target.closest("input, textarea, select, [role=dialog], [role=menu], [aria-haspopup][aria-expanded=true]"))) {
      this.exitGroup();
      event.preventDefault();
    }
  };

  constructor(
    element: HTMLCanvasElement,
    project: OpenBioFigureProject,
    onChange: (snapshot: EditorSnapshot) => void,
    onError: (error: unknown) => void = error => { throw error; },
    onBusy: (busy: boolean) => void = () => undefined,
  ) {
    project = parseProject(project);
    this.#project = structuredClone(project);
    this.#onChange = onChange;
    this.#onError = onError;
    this.#onBusy = onBusy;
    this.canvas = new EditorCanvas(element, {
      width: project.document.width,
      height: project.document.height,
      backgroundColor: project.document.background,
      enableRetinaScaling: false,
      preserveObjectStacking: true,
      selectionColor: "rgba(43, 135, 204, 0.10)",
      selectionBorderColor: "#2B87CC",
      selectionLineWidth: 1,
    });
    Object.assign(FabricObject.ownDefaults, {
      borderColor: "#2B87CC",
      cornerColor: "#FFFFFF",
      cornerStrokeColor: "#2B87CC",
      cornerStyle: "rect",
      cornerSize: 9,
      transparentCorners: false,
      padding: 2,
    });
    this.canvas.on("before:transform", ({ transform }) => this.#beginGesture(transform));
    this.canvas.on("object:modified", ({ target, transform }) => {
      if (target && this.#skipModified.has(target)) { this.#skipModified.delete(target); return; }
      if (transform && this.#cancelled.has(transform)) return;
      const gesture = this.#gesture && (!transform || this.#gesture.transform === transform) ? this.#gesture : null;
      this.#gesture = null;
      let label: HistoryLabel = "Edit";
      if (gesture) label = gesture.label;
      this.finishModification(undefined, label);
    });
    this.canvas.on("mouse:down:before", () => { this.#pressChangedSelection = false; });
    // Double-clicking a group opens it for editing its members; double-clicking outside the open group
    // closes every open group.
    this.canvas.on("mouse:dblclick", ({ target }) => {
      if (this.#readOnly || this.#text) return;
      const open = this.#isolatedGroup();
      const managed = target as ManagedObject | undefined;
      if (!managed || (open && managed !== open && !ancestorsOf(managed).includes(open))) { if (open) this.exitGroup(true); return; }
      if (isOpenable(managed) && parentOf(managed) === open) this.#enter(managed);
    });
    this.canvas.on("mouse:up", ({ e }) => {
      const gesture = this.#gesture;
      this.#gesture = null;
      this.#endGestureFeedback();
      if (!gesture || gesture.transform.actionPerformed) return;
      // A press that changed nothing: restore stroke modes prepared for a resize, and a click on a member
      // of the existing multiple selection makes it the key object.
      this.#restoreStrokes(gesture.strokes);
      const selection = gesture.transform.target;
      if (selection instanceof ActiveSelection && !this.#pressChangedSelection && !e.shiftKey && selection === this.canvas.getActiveObject()) {
        const point = this.canvas.getScenePoint(e);
        // Members' cached corners may predate the selection's own transform; measure them where they are.
        const member = [...selection.getObjects()].reverse().find(object => { object.setCoords(); return object.containsPoint(point); }) as ManagedObject | undefined;
        if (member?.obfId) this.setKeyObject(member.obfId);
      }
    });
    this.canvas.on("object:moving", ({ target, e }) => {
      if (!target) return;
      if (this.#project.settings.grid.snap) {
        // The grid wins over smart guides. It is the page's grid, also for a member of a moved, turned
        // or scaled group: the member's position is rounded on the page, then taken back into its group.
        const size = this.#project.settings.grid.size, parent = parentOf(target);
        const page = parent ? new Point(target.left, target.top).transform(parent.calcTransformMatrix()) : new Point(target.left, target.top);
        const snapped = new Point(Math.round(page.x / size) * size, Math.round(page.y / size) * size);
        const local = parent ? snapped.transform(util.invertTransform(parent.calcTransformMatrix())) : snapped;
        target.set({ left: local.x, top: local.y });
        this.#setFeedback([], this.#moveReadout(target));
      } else this.#snapMove(target, e.ctrlKey || e.metaKey);
      this.refreshConnectors();
    });
    this.canvas.on("object:scaling", ({ target, e, transform }) => {
      if (target && transform) this.#snapScale(target, transform, e.ctrlKey || e.metaKey);
      this.refreshConnectors();
    });
    this.canvas.on("object:rotating", () => { this.#markGestureStarted(); this.refreshConnectors(); });
    this.canvas.on("before:render", () => {
      if (this.#overlay && !this.#capturing) { this.canvas.clearContext(this.canvas.contextTop); this.#overlay = false; }
    });
    this.canvas.on("after:render", () => { if (!this.#capturing) this.#drawOverlay(); });
    const selectionChanged = () => {
      this.#pressChangedSelection = true;
      if (this.#pointEdit && !this.#pointEditApplying && (this.canvas.getActiveObject() as ManagedObject | undefined)?.obfId !== this.#pointEdit.id) this.stopPointEditing();
      const active = new Set(this.canvas.getActiveObjects().map(object => (object as ManagedObject).obfId));
      if (this.#keyId && (!active.has(this.#keyId) || active.size < 2)) this.#keyId = null;
      // A new selection ends an open undo group; the editor's own reselections inside an edit do not.
      if (!this.#suspend && !this.#updating) this.#closeGroup();
      this.emit();
    };
    this.canvas.on("selection:created", selectionChanged);
    this.canvas.on("selection:updated", selectionChanged);
    this.canvas.on("selection:cleared", selectionChanged);
    // Typing only changes the draft; the session commits once, when editing ends.
    this.canvas.on("text:editing:entered", ({ target }) => this.#openTextSession(target));
    this.canvas.on("text:editing:exited", ({ target }) => this.#closeTextSession(target));
    this.#keyTarget = element.ownerDocument;
    this.#keyTarget.addEventListener("keydown", this.#onKeyDown, true);
    // Point editing takes the pointer before Fabric does (capture on the wrapper), so Fabric neither moves nor reselects.
    for (const type of ["pointerdown", "mousedown"] as const) this.canvas.wrapperEl.addEventListener(type, this.#onPointPress, true);
    this.ready = this.load(project);
  }

  /** Called by the shell with whether user mutations may run (false during a load or a document switch). */
  setMutationGate(gate: () => boolean) {
    this.#gate = gate;
  }

  // Every user mutation starts here: refused while the gate is closed, and an open text session or
  // undo group is finished first so that it stays its own step.
  #begin(): boolean {
    if (!this.#gate() || this.#readOnly) return false;
    this.finishTextEditing();
    this.#closeGroup();
    this.#selectionAtBegin = { key: this.#publishedKey,
      ids: this.canvas.getActiveObjects().map(object => (object as ManagedObject).obfId ?? "").filter(Boolean) };
    return true;
  }

  // The selection when the current edit began, for the state it started from.
  #selectionAtBegin: { key: string; ids: string[] } | null = null;

  #setBusy(busy: boolean) {
    this.#busy = busy;
    this.#onBusy(busy);
  }

  dispose() {
    // Finish an open session first so its draft reaches the shell before the canvas goes away.
    this.finishTextEditing();
    this.#closeGroup();
    this.#keyTarget.removeEventListener("keydown", this.#onKeyDown, true);
    for (const type of ["pointerdown", "mousedown"] as const) this.canvas.wrapperEl.removeEventListener(type, this.#onPointPress, true);
    this.#documentGeneration++;
    this.#preparation?.abort();
    void this.canvas.dispose();
  }

  // `history`: the figure is shown again by undo or redo, so the selection it had is restored. Any other
  // load (opening a file, a switch, a reload) starts with nothing selected, whatever its content.
  async load(project: OpenBioFigureProject, label: HistoryLabel | null = null, history = false) {
    // Another figure never replaces this one while an edit made inside one of its instances or
    // repeats is still waiting to be published.
    if (this.#drafts.length && project.metadata.id !== this.#project.metadata.id)
      throw new InputError("draft_failed", "An edit inside a component or repeat has not been applied yet. Try again, or undo it, before opening another figure.");
    const generation = ++this.#documentGeneration;
    this.#preparation?.abort();
    const preparation = this.#preparation = new AbortController();
    this.#setBusy(true);
    try {
      // The bundled faces first: plot preparation measures text with them, and so does Fabric.
      await loadFigureFonts();
      await prepareProjectPlots(project, preparation.signal);
      const accepted = parseProject(project), objects: ManagedObject[] = [];
      // Stage every object before changing the last valid canvas/document.
      for (const value of accepted.objects)
        objects.push(await objectFromProject(value, accepted.assets, accepted.media, accepted.dataSources, accepted.datasets, identityTransform, accepted.components));
      if (generation !== this.#documentGeneration) throw new InputError('plot_cancelled', 'The figure changed while preparing the plot.');
      // Open groups are reopened after an undo or redo of the same figure, when they still exist. The
      // object clipboard outlives a switch: pasting it into another figure copies what it uses.
      const same = accepted.metadata.id === this.#project.metadata.id;
      const reopen = same ? this.getIsolation().map(level => level.id) : [], path = same ? this.#isolationPath() : [];
      this.#suspend = true;
      try {
        this.#gesture = null;
        this.#group = null;
        this.#keyId = null;
        this.#isolation = [];
        this.canvas.clear();
        this.#text = null;
        this.canvas.setDimensions({ width: accepted.document.width, height: accepted.document.height });
        this.canvas.backgroundColor = accepted.document.background;
        this.canvas.add(...objects);
        this.#project = accepted;
        this.#publishedKey = contentKey(accepted);
        this.refreshConnectors();
        // The same physical groups when they are still there (inside the same instance or copy), else
        // the groups with the same IDs, when they still form the chain.
        const byId = reopen.map(id => this.#find(id));
        const chain = this.#resolvePath(path) ?? (byId.every((group, index) => group !== undefined && isOpenable(group) &&
          parentOf(group) === (index ? byId[index - 1] : null)) ? byId as (Group & ManagedObject)[] : null);
        if (chain?.length) this.#isolateChain(chain);
        if (reopen.length || (history && this.#selections.has(this.#publishedKey))) this.#restoreSelection(this.#publishedKey);
        this.canvas.requestRenderAll();
      } finally { this.#suspend = false; }
      this.emit(label);
    } finally { if (generation === this.#documentGeneration) this.#setBusy(false); }
  }

  /**
   * Shows `project`, updating the existing canvas objects in place when only their common fields
   * differ (undo and redo of moves, resizes, rotations, opacity and similar edits), so drawings are
   * neither re-parsed nor rebuilt. Any other difference falls back to a full load.
   */
  async apply(project: OpenBioFigureProject): Promise<void> {
    const accepted = parseProject(project);
    const plan = planProjectPatch(this.#project, accepted);
    const objects = this.canvas.getObjects() as ManagedObject[];
    if (!plan || this.#text || objects.length !== accepted.objects.length ||
        objects.some((object, index) => object.obfId !== accepted.objects[index]!.id)) return this.load(accepted, null, true);
    this.#documentGeneration++;
    this.#preparation?.abort();
    this.#suspend = true;
    try {
      this.#gesture = null;
      this.#group = null;
      // Members of a multiple selection are positioned relative to it, so it is dissolved first; open
      // groups are closed while their saved flags could be overwritten and reopened afterwards.
      if (this.canvas.getActiveObject() instanceof ActiveSelection) this.canvas.discardActiveObject();
      const reopen = [...this.#isolation.map(level => level.group)];
      while (this.#isolation.length) this.#popIsolation(false);
      for (const index of plan) patchObject(objects[index]!, accepted.objects[index]!);
      if (reopen.length && reopen.every(group => effectivelyVisible(group) && !effectivelyLocked(group))) this.#isolateChain(reopen);
      this.#restoreSelection(contentKey(accepted));
      const active = this.canvas.getActiveObject();
      if (active && (!active.visible || !active.selectable)) this.canvas.discardActiveObject();
      else active?.setCoords();
      this.canvas.backgroundColor = accepted.document.background;
      this.#project = accepted;
      this.#publishedKey = contentKey(accepted);
      this.refreshShapes();
      this.refreshConnectors();
      this.canvas.requestRenderAll();
    } finally { this.#suspend = false; }
    if (this.#busy) this.#setBusy(false);
    this.emit();
  }

  /** Whether an open text session or undo group holds an edit that is not yet in the project. */
  hasUnsavedDraft(): boolean {
    return Boolean(this.#text && this.#text.target.text !== this.#text.text) || Boolean(this.#group?.dirty) ||
      this.#drafts.length > 0 || this.#isolation.some(level => level.group.obfKind !== "group" && this.#definitionChange(level.group) !== null);
  }

  // ---- Semantic drafts ----
  // Edits made inside an open component instance or repeat change what every instance or copy draws.
  // They are captured when the instance or repeat closes (or the figure is settled, read-only for a
  // handover included) and published one at a time, each as one labelled step. A draft that cannot
  // be published stays captured and visible, and is retried by the next settle; it is never dropped
  // except by the user's Undo (discardDrafts) or by a newer capture of the same instance or repeat,
  // which was taken from the same visible drawing and so includes it.
  #drafts: Draft[] = [];
  #draftChain: Promise<void> = Promise.resolve();
  #publishing: Draft | null = null;

  #queueDraft(draft: Draft) {
    this.#drafts = this.#drafts.filter(item => item === this.#publishing || item.target !== draft.target || item.documentId !== draft.documentId);
    this.#drafts.push(draft);
    this.#draftChain = this.#draftChain.then(() => this.#publishDrafts());
  }

  // Publishes the captured drafts in order. It does not go through #begin: these edits were made
  // before the figure became read-only, under the ownership the drain still holds. A draft is removed
  // only once its figure has been validated, prepared and shown; a failure leaves it first in line.
  async #publishDrafts() {
    while (this.#drafts.length) {
      const draft = this.#drafts[0]!;
      this.#publishing = draft;
      try {
        while (this.#modification) await this.#modification;
        // A draft belongs to the figure it was made in and is never applied to another one.
        if (draft.documentId !== this.#project.metadata.id)
          throw new InputError("draft_failed", "An edit inside a component or repeat belongs to another figure and was not applied.");
        const result = draft.change(this.getProject());
        if (result && contentKey(result.project) !== this.#publishedKey) {
          const ids = new Set(result.select ?? []);
          const next = parseProject({ ...result.project, metadata: { ...result.project.metadata, updatedAt: new Date().toISOString() } });
          await this.load(next, result.label);
          const reselected = this.#readOnly ? [] : this.canvas.getObjects().filter(object => ids.has((object as ManagedObject).obfId ?? "") && object.visible && object.selectable);
          if (reselected[0]) this.canvas.setActiveObject(reselected[0]);
          this.emit();
        }
        this.#drafts = this.#drafts.filter(item => item !== draft);
      } catch (error) {
        // A newer capture of the same instance or repeat already holds this edit; it is tried next.
        if (this.#drafts.some(item => item !== draft && item.target === draft.target && item.documentId === draft.documentId)) {
          this.#drafts = this.#drafts.filter(item => item !== draft);
          continue;
        }
        this.#onError(error);
        return;
      } finally { this.#publishing = null; }
    }
  }

  /**
   * Drops the captured component and repeat edits that could not be published and shows the figure as
   * last published: the user's Undo of edits that never became a step. False when there were none.
   */
  async discardDrafts(): Promise<boolean> {
    if (!this.#gate() || this.#readOnly || !this.#drafts.length) return false;
    await this.#draftChain;
    if (!this.#drafts.length) return false;
    this.#drafts = [];
    await this.load(this.#project);
    return true;
  }

  /** Closes open instances and repeats with edits and publishes every captured draft; rejects when one cannot be. */
  async #finishDrafts() {
    if (this.#isolation.some(level => level.group.obfKind !== "group" && this.#definitionChange(level.group) !== null)) this.#exitAllIsolation();
    if (this.#drafts.length) this.#draftChain = this.#draftChain.then(() => this.#publishDrafts());
    await this.#draftChain;
    if (this.#drafts.length)
      throw new InputError("draft_failed", "An edit inside a component or repeat could not be applied. It is still shown; correct it and try again.");
  }

  /** Ends an open text-editing session through its single owner, committing a changed text as one step. */
  finishTextEditing() {
    this.#text?.target.exitEditing();
  }

  /**
   * Finishes everything in progress before the project is read or replaced: a text session, an undo
   * group, a pointer transform that has moved something, the preparation of the last edit, and edits
   * inside an open component instance or repeat (published as their own steps). Rejects, with every
   * captured edit kept, when one of those cannot be published.
   */
  async settle(): Promise<void> {
    this.finishTextEditing();
    const transform = this.canvas._currentTransform;
    if (transform?.actionPerformed && !this.#cancelled.has(transform)) this.canvas.endCurrentTransform();
    this.#closeGroup();
    while (this.#modification) await this.#modification;
    await this.#finishDrafts();
  }

  // A press inside the text being edited also starts a (locked) transform, so the text session is left
  // to Fabric, which ends it when another object is selected.
  #heldScaling: { target: FabricObject; lockX: boolean; lockY: boolean } | null = null;

  #beginGesture(transform: Transform) {
    this.#closeGroup();
    this.#selectionAtBegin = null;
    const target = transform.target;
    const { left, top, scaleX, scaleY, skewX, skewY, angle, flipX, flipY } = transform.original;
    const label = gestureLabel(transform.action);
    this.#targets = null;
    // A molecular structure keeps its proportions: corners scale it as a whole, whatever the preference.
    if (label === "Resize" && allManagedObjects(target instanceof ActiveSelection ? target.getObjects() : [target]).some(object => object.obfStructure)) {
      this.#heldScaling = { target, lockX: target.lockScalingX, lockY: target.lockScalingY };
      this.canvas.uniformScaling = true;
      this.canvas.uniScaleKey = null;
      if (transform.action === "scaleX" || transform.action === "scaleY") target.set({ lockScalingX: true, lockScalingY: true });
    }
    this.#gesture = {
      transform, label, started: false,
      original: { left, top, scaleX, scaleY, skewX, skewY, angle, flipX, flipY, originX: target.originX, originY: target.originY },
      connectors: new Map(allManagedObjects(this.canvas.getObjects()).flatMap(object =>
        object.obfConnectorPoints ? [[object, [...object.obfConnectorPoints] as [number, number, number, number]] as const] : [])),
      strokes: label === "Resize" ? this.#prepareResize(target instanceof ActiveSelection ? target.getObjects() : [target]) : [],
    };
  }

  /** Applies the shell's editor preferences, the zoom and the feedback callbacks. */
  setEditorOptions(options: Partial<EditorOptions>) {
    const reference = this.#options.referencePoint;
    this.#options = { ...this.#options, ...options };
    this.canvas.uniformScaling = this.#options.constrainProportions;
    this.canvas.requestRenderAll();
    // X and Y show where the reference point is: a new point is shown at once, like a selection change,
    // without a step, a save or a new timestamp.
    if (this.#options.referencePoint !== reference && this.canvas.getActiveObject()) this.emit();
  }

  // Before a resize: with Scale Strokes on, a constant-stroke object goes back to scaling strokes; with
  // it off, a top-level primitive with an exact uniform legacy scale keeps its rendered weight as a
  // constant stroke (identical at this moment) and is baked when the resize ends. Anisotropic or
  // grouped legacy objects keep scaling their strokes. Returns what to restore if nothing changes.
  #prepareResize(objects: FabricObject[]): StrokeState[] {
    const saved: StrokeState[] = [];
    for (const object of objects) {
      // A free line with ends is resized by its geometry; one with an anisotropic legacy scale keeps scaling.
      if (isLineAssembly(object) && !object.obfConnectorPoints && identityAncestors(object)) {
        if (object.scaleX === object.scaleY) this.#pendingLines.set(object, object.scaleX);
        continue;
      }
      // A resized group takes a scale, so its members scale their strokes from now on, exactly as the
      // saved figure renders them on reopen.
      if (object instanceof Group && (object as ManagedObject).obfKind === "group") {
        for (const member of allManagedObjects(object.getObjects()))
          if (member.strokeUniform) { saved.push({ object: member, strokeWidth: member.strokeWidth, strokeUniform: true }); member.strokeUniform = false; }
        continue;
      }
      if (!strokeEligible(object)) continue;
      const state = { object, strokeWidth: object.strokeWidth, strokeUniform: object.strokeUniform };
      if (this.#options.scaleStrokes) {
        if (object.strokeUniform) { saved.push(state); object.strokeUniform = false; }
      } else if (!object.strokeUniform && !(object.group instanceof ActiveSelection) && object.scaleX === object.scaleY && object.scaleX > 0) {
        saved.push(state);
        object.set({ strokeWidth: object.strokeWidth * object.scaleX, strokeUniform: true });
      }
    }
    return saved;
  }

  #restoreStrokes(states: StrokeState[]) {
    this.#pendingLines.clear();
    for (const { object, strokeWidth, strokeUniform } of states) object.set({ strokeWidth, strokeUniform });
    if (states.length) this.canvas.requestRenderAll();
  }

  // After an edit with Scale Strokes off, every constant-stroke object at a non-identity scale is baked,
  // including members of a resized multiple selection, which is dissolved and rebuilt for it. A resized
  // line with ends is always baked into its geometry; its weight keeps its rendered value unless Scale
  // Strokes is on and the resize was uniform.
  #normalizeStrokes() {
    const constant = !this.#options.scaleStrokes;
    const active = this.canvas.getActiveObject();
    const members = active instanceof ActiveSelection ? active.getObjects() : [];
    const scaledMembers = members.length > 0 && !identityScale(active!) &&
      members.some(object => this.#pendingLines.has(object) || (constant && object.strokeUniform && strokeEligible(object)));
    // Members of groups count too: a primitive resized inside an isolated group is baked in its group's plane.
    const everything = () => allManagedObjects(this.canvas.getObjects());
    const pending = [...this.#pendingLines.keys()].some(object => !identityScale(object)) ||
      (constant && everything().some(object => object.strokeUniform && strokeEligible(object) && !identityScale(object)));
    if (!scaledMembers && !pending) { this.#pendingLines.clear(); return; }
    const wasSuspended = this.#suspend;
    this.#suspend = true;
    try {
      if (scaledMembers) this.canvas.discardActiveObject();
      for (const object of everything()) {
        if (constant && object.strokeUniform && strokeEligible(object) && !identityScale(object)) bakeScale(object);
        const base = this.#pendingLines.get(object);
        if (base !== undefined && isLineAssembly(object) && !identityScale(object))
          bakeLine(object, !constant && Math.abs(object.scaleX - object.scaleY) < 1e-9 ? object.scaleX : base);
      }
      if (scaledMembers) this.canvas.setActiveObject(new ActiveSelection(members, { canvas: this.canvas }));
    } finally { this.#suspend = wasSuspended; this.#pendingLines.clear(); }
  }

  #markGestureStarted() {
    if (!this.#gesture || this.#gesture.started) return;
    this.#gesture.started = true;
    this.#options.onGesture(true);
  }

  #setFeedback(guides: Guide[], readout: Readout | null) {
    this.#guides = guides;
    this.#readout = readout;
    this.#options.onReadout(readout);
  }

  #endGestureFeedback() {
    this.#targets = null;
    if (this.#heldScaling) {
      const { target, lockX, lockY } = this.#heldScaling;
      target.set({ lockScalingX: lockX, lockScalingY: lockY });
      this.canvas.uniformScaling = this.#options.constrainProportions;
      this.canvas.uniScaleKey = "shiftKey";
      this.#heldScaling = null;
    }
    const had = this.#guides.length > 0 || this.#readout !== null;
    this.#guides = [];
    this.#readout = null;
    if (had) { this.#options.onReadout(null); this.canvas.requestRenderAll(); }
    this.#options.onGesture(false);
  }

  // How far the gesture has moved `target`, on the page: a group member moves in its group's plane.
  #pageOffset(target: FabricObject): Point {
    const original = this.#gesture?.original;
    const moved = new Point(target.left - (original?.left ?? target.left), target.top - (original?.top ?? target.top));
    const parent = parentOf(target);
    return parent ? moved.transform(parent.calcTransformMatrix(), true) : moved;
  }

  #moveReadout(target: FabricObject): Readout {
    const offset = this.#pageOffset(target);
    return { kind: "move", dx: offset.x, dy: offset.y };
  }

  // Snap targets: the page and every visible object outside the moving selection; locked objects count.
  // Edges and centres: top-level objects, and the members of the open group beside the moving ones. Equal
  // spacing also considers every effectively visible group member, in page coordinates. The moving
  // objects, their descendants and the groups containing them (whose bounds follow them) are excluded;
  // locked but visible objects stay targets.
  #gatherTargets(): SnapTargets {
    const active = this.canvas.getActiveObjects();
    const moving = new Set([...allManagedObjects(active), ...active.flatMap(object => ancestorsOf(object))].map(object => object.obfId ?? ""));
    const open = this.#isolatedGroup();
    const edges = [...this.canvas.getObjects(), ...(open ? open.getObjects() : [])] as ManagedObject[];
    const candidates = edges.map(object => ({ id: object.obfId ?? "", box: object.getBoundingRect(), visible: effectivelyVisible(object) }));
    const listed = new Set(edges);
    const spacing = allManagedObjects(this.canvas.getObjects())
      .filter(object => parentOf(object) && !listed.has(object) && !moving.has(object.obfId ?? "") && effectivelyVisible(object))
      .map(object => object.getBoundingRect());
    return gatherTargets(candidates, this.#project.document, moving, this.#project.guides, spacing);
  }

  #tolerance() { return this.#options.snapTolerancePx / Math.max(0.05, this.#options.zoom); }

  #snapMove(target: FabricObject, bypass: boolean) {
    const gesture = this.#gesture;
    if (!gesture) return;
    const offset = this.#pageOffset(target), distance = Math.hypot(offset.x, offset.y) * this.#options.zoom;
    if (!this.#targets) {
      // Movement under 3 screen pixels is a click, not a drag; targets are gathered once it is passed.
      if (distance < 3) return;
      this.#targets = this.#gatherTargets();
    }
    this.#markGestureStarted();
    if (!this.#options.smartGuides || bypass) { this.#setFeedback([], this.#moveReadout(target)); return; }
    // Fabric moves the object without refreshing its cached corners; the box is measured where it is now.
    target.setCoords();
    const result = snapMove(this.#targets, target.getBoundingRect(), this.#tolerance(), { spacing: this.#options.spacingGuides });
    if (result.dx || result.dy) this.#shiftOnPage(target, result.dx, result.dy);
    this.#setFeedback(result.guides, this.#moveReadout(target));
  }

  // Snapping measures on the page; a member of a group moves in its group's plane, whatever the
  // translation, rotation and scale of the groups around it.
  #shiftOnPage(target: FabricObject, dx: number, dy: number) {
    const parent = parentOf(target);
    const delta = parent ? new Point(dx, dy).transform(util.invertTransform(parent.calcTransformMatrix()), true) : new Point(dx, dy);
    target.set({ left: target.left + delta.x, top: target.top + delta.y });
    target.setCoords();
  }

  #snapScale(target: FabricObject, transform: Transform, bypass: boolean) {
    this.#markGestureStarted();
    const corner = transform.corner;
    const edges = {
      x: (corner.includes("l") ? -1 : corner.includes("r") ? 1 : 0) as -1 | 0 | 1,
      y: (corner.startsWith("t") || corner === "mt" ? -1 : corner.startsWith("b") || corner === "mb" ? 1 : 0) as -1 | 0 | 1,
    };
    const size = (): Readout => ({ kind: "size", width: target.getScaledWidth(), height: target.getScaledHeight() });
    // A turned group turns its members too: their page box does not scale edge by edge.
    const rotated = Math.abs(util.qrDecompose(target.calcTransformMatrix()).angle % 90) > 1e-9 || transform.originX === "center" || transform.originY === "center";
    if (this.#project.settings.grid.snap || !this.#options.smartGuides || bypass || rotated || (!edges.x && !edges.y)) {
      this.#setFeedback([], size());
      return;
    }
    this.#targets ??= this.#gatherTargets();
    target.setCoords();
    const box = target.getBoundingRect();
    const proportional = Boolean(edges.x && edges.y) && this.canvas.uniformScaling !== Boolean(transform.shiftKey);
    const result = snapScale(this.#targets, box, edges, proportional, this.#tolerance());
    if (result.guides.length && box.width > 0 && box.height > 0) {
      const anchorX = edges.x < 0 ? box.left + box.width : edges.x > 0 ? box.left : box.left + box.width / 2;
      const anchorY = edges.y < 0 ? box.top + box.height : edges.y > 0 ? box.top : box.top + box.height / 2;
      target.set({ scaleX: target.scaleX * result.box.width / box.width, scaleY: target.scaleY * result.box.height / box.height });
      target.setCoords();
      const next = target.getBoundingRect();
      const nextX = edges.x < 0 ? next.left + next.width : edges.x > 0 ? next.left : next.left + next.width / 2;
      const nextY = edges.y < 0 ? next.top + next.height : edges.y > 0 ? next.top : next.top + next.height / 2;
      this.#shiftOnPage(target, anchorX - nextX, anchorY - nextY);
    }
    this.#setFeedback(result.guides, size());
  }

  // Guides, gap ticks, the readout and the key object's outline, drawn on Fabric's top layer, which is
  // never part of SVG, PNG or PDF output.
  #drawOverlay() {
    const key = this.#keyId ? this.canvas.getActiveObjects().find(object => (object as ManagedObject).obfId === this.#keyId) : undefined;
    const open = this.#isolatedGroup();
    if (this.#pointEdit) this.#drawPointEditor();
    if (!this.#guides.length && !key && !open && !(this.#readout && this.#options.measurementLabels)) return;
    const context = this.canvas.contextTop;
    const zoom = Math.max(0.05, this.#options.zoom);
    const styles = getComputedStyle(this.canvas.upperCanvasEl);
    const guide = styles.getPropertyValue("--color-guide").trim() || "#2b87cc";
    const ink = styles.getPropertyValue("--color-ink").trim() || "#18233a";
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    if (open) {
      // Everything outside the open group is dimmed on the overlay only; exports never see it.
      const box = open.getBoundingRect(), { width, height } = this.canvas;
      context.fillStyle = "rgba(255, 255, 255, 0.62)";
      context.beginPath();
      context.rect(0, 0, width, height);
      context.rect(box.left + box.width, box.top, -box.width, box.height);
      context.fill("evenodd");
      context.lineWidth = 1 / zoom;
      context.setLineDash([4 / zoom, 3 / zoom]);
      context.strokeStyle = guide;
      context.strokeRect(box.left, box.top, box.width, box.height);
      context.setLineDash([]);
    }
    context.lineWidth = 1 / zoom;
    context.strokeStyle = guide;
    context.fillStyle = guide;
    context.font = `600 ${11 / zoom}px "Barlow Semi Condensed", "Barlow", sans-serif`;
    const tick = 4 / zoom;
    for (const line of this.#guides) {
      context.beginPath();
      if (line.axis === "x") { context.moveTo(line.position, line.from); context.lineTo(line.position, line.to); }
      else { context.moveTo(line.from, line.position); context.lineTo(line.to, line.position); }
      if (line.kind === "gap") {
        for (const end of [line.from, line.to]) {
          if (line.axis === "y") { context.moveTo(end, line.position - tick); context.lineTo(end, line.position + tick); }
          else { context.moveTo(line.position - tick, end); context.lineTo(line.position + tick, end); }
        }
      }
      context.stroke();
      if (this.#options.measurementLabels) {
        const text = line.kind === "gap" ? `${this.#options.guideLabels.gap} ${Math.round(Math.abs(line.to - line.from) * 100) / 100}` : this.#options.guideLabels[line.kind];
        const [x, y] = line.axis === "x" ? [line.position + 3 / zoom, line.from + 12 / zoom] : [(line.from + line.to) / 2, line.position - 4 / zoom];
        context.fillText(text, x, y);
      }
    }
    if (this.#readout && this.#options.measurementLabels) {
      const active = this.canvas.getActiveObject();
      if (active) {
        const box = active.getBoundingRect();
        const text = this.#readout.kind === "move"
          ? `Δx ${Math.round(this.#readout.dx * 100) / 100}  Δy ${Math.round(this.#readout.dy * 100) / 100}`
          : `${Math.round(this.#readout.width * 100) / 100} × ${Math.round(this.#readout.height * 100) / 100}`;
        const width = context.measureText(text).width + 8 / zoom, height = 16 / zoom;
        const x = box.left + box.width + 6 / zoom, y = box.top + box.height + 6 / zoom;
        context.fillRect(x, y, width, height);
        context.fillStyle = "#ffffff";
        context.fillText(text, x + 4 / zoom, y + 12 / zoom);
      }
    }
    if (key) {
      const box = key.getBoundingRect();
      context.lineWidth = 2 / zoom;
      context.strokeStyle = ink;
      context.strokeRect(box.left - 2 / zoom, box.top - 2 / zoom, box.width + 4 / zoom, box.height + 4 / zoom);
    }
    context.restore();
    this.#overlay = true;
  }

  /** Makes a member of the multiple selection the key object of align and distribute, or clears it. */
  setKeyObject(id: string | null) {
    const ids = this.canvas.getActiveObjects().map(object => (object as ManagedObject).obfId);
    this.#keyId = id && ids.length > 1 && ids.includes(id) ? id : null;
    this.canvas.requestRenderAll();
    this.emit();
  }

  /**
   * Escape during a drag, resize or rotation: restores the original geometry and connectors and ends
   * Fabric's transform without `object:modified`, so the rest of the same press does nothing and no
   * step, commit or save follows. Returns whether a transform was cancelled.
   */
  cancelGesture(): boolean {
    const gesture = this.#gesture, transform = this.canvas._currentTransform;
    if (!gesture || !transform || transform !== gesture.transform) return false;
    this.#gesture = null;
    this.#cancelled.add(transform);
    const target = transform.target;
    target.set(gesture.original);
    this.#restoreStrokes(gesture.strokes);
    for (const [connector, points] of gesture.connectors) connector.obfConnectorPoints = points;
    transform.actionPerformed = false;
    this.canvas.endCurrentTransform();
    this.#endGestureFeedback();
    target.setCoords();
    if (target instanceof ActiveSelection) target.getObjects().forEach(object => object.setCoords());
    this.refreshConnectors();
    this.canvas.requestRenderAll();
    this.emit();
    return true;
  }

  #openTextSession(target: IText) {
    this.#closeGroup();
    const text = target as IText & ManagedObject;
    this.#text = { target: text, text: text.text, cancel: false };
  }

  // The single owner of a text session. Fabric fires `object:modified` right after this event when the
  // text differs from the text at entry; that one event is skipped, so a session is at most one step.
  #closeTextSession(target: IText) {
    const session = this.#text;
    if (!session || session.target !== target) return;
    this.#text = null;
    const changed = session.target.text !== session.text;
    if (changed) {
      this.#skipModified.add(session.target);
      queueMicrotask(() => this.#skipModified.delete(session.target));
    }
    if (session.cancel) {
      if (changed) {
        session.target.set({ text: session.text });
        session.target.initDimensions();
        session.target.setCoords();
        this.canvas.requestRenderAll();
      }
      this.emit();
      return;
    }
    if (changed) this.commit("Edit text");
  }

  /** Opens an undo group: edits until `endUndoGroup` are previews and become one step labelled `label`. */
  beginUndoGroup(label: HistoryLabel) {
    this.finishTextEditing();
    this.#closeGroup();
    this.#group = { label, previous: this.getProject(), dirty: false, closing: false };
  }

  /** Ends the open undo group as one step, or with `cancel` restores the state from before it without a step. */
  endUndoGroup(cancel = false) {
    const group = this.#group;
    if (!group) return;
    if (!cancel) {
      // An edit still preparing publishes the group when it finishes.
      if (this.#modification) { group.closing = true; return; }
      this.#group = null;
      if (group.dirty) this.emit(group.label);
      return;
    }
    this.#group = null;
    if (!group.dirty) return;
    if (this.#modification) {
      this.#documentGeneration++;
      this.#preparation?.abort();
      this.#suspend = false;
      this.#setBusy(false);
    }
    void this.apply(group.previous).catch(error => this.#onError(error));
  }

  #closeGroup() {
    if (this.#group && !this.#group.closing) this.endUndoGroup(false);
  }

  getProject(): OpenBioFigureProject {
    return structuredClone(this.#project);
  }

  async updateData(datasets: Dataset[], sources: DataSource[], objects?: ProjectObject[], components?: ComponentDefinition[]) {
    if (this.#readOnly) throw new InputError("read_only", "This figure is being edited in another tab. Choose Edit here to take over.");
    // Edits inside an open instance or repeat are published first, so the rebuilt figure keeps them.
    await this.settle();
    const used = new Set(datasets.map(dataset => dataset.sourceId)), current = this.getProject();
    const next = { ...current, objects: objects ?? current.objects, components: components ?? current.components, datasets, dataSources: sources.filter(source => used.has(source.id)) };
    next.metadata.updatedAt = new Date().toISOString();
    await this.load(next, "Edit");
  }

  async applyPlot(plot: PlotSpec, targetId?: string, draftData?: { source: DataSource; dataset: Dataset }) {
    if (this.#readOnly) throw new InputError("read_only", "This figure is being edited in another tab. Choose Edit here to take over.");
    // A text session still open behind the plot dialog, and edits inside an open instance or repeat,
    // are committed before the figure is rebuilt.
    await this.settle();
    const next = this.getProject();
    // Commit draft data and the plot in the same validated load/undo boundary.
    if (draftData) {
      if (draftData.dataset.id !== plot.datasetId || next.datasets.some(dataset => dataset.id === draftData.dataset.id)) throw new InputError('plot_stale', 'The plot data changed. Reopen Insert plot.');
      next.datasets.push(draftData.dataset);
      if (!next.dataSources.some(source => source.id === draftData.source.id)) next.dataSources.push(draftData.source);
    }
    // The plot may be stored in a group, a repeat source or a component definition; editing it there
    // updates every instance and copy that draws it, each keeping its own placement.
    let updated = false;
    const visit = (objects: ProjectObject[]) => objects.forEach(object => {
      if (object.kind === 'plot' && object.id === targetId) { object.plot = plot; object.name = plot.appearance.title || plot.type; updated = true; }
      if (object.kind === 'group') visit(object.children);
      if (object.kind === 'repeat') visit([object.source]);
    });
    visit(next.objects);
    visit(next.components.map(definition => definition.object));
    if (targetId && !updated) throw new InputError('plot_stale', 'The plot changed or was removed. Reopen Edit plot.');
    const id = targetId ?? newId();
    if (!targetId) next.objects.push({ id, kind: 'plot', name: plot.appearance.title || plot.type, ...this.center(), width: 520, height: 380, scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: '#FFFFFF', stroke: null, strokeWidth: 0, plot });
    next.metadata.updatedAt = new Date().toISOString();
    await this.load(next, targetId ? "data:editPlot" : "data:createPlot"); this.select(id);
  }

  private syncProject() {
    this.#project.objects = this.canvas
      .getObjects()
      .map((object) => serializeObject(object as ManagedObject));
    const usedImages = new Set<string>();
    // Images drawn anywhere stay: in groups, in repeat sources and in component definitions.
    const collectImages = (objects: ProjectObject[]) => objects.forEach(object => {
      if (object.kind === "image") usedImages.add(object.mediaId);
      if (object.kind === "group") collectImages(object.children);
      if (object.kind === "repeat") collectImages([object.source]);
    });
    collectImages(this.#project.objects);
    collectImages(this.#project.components.map(definition => definition.object));
    this.#project.media = this.#project.media.filter(image => usedImages.has(image.id));
    const usedSources = new Set(this.#project.datasets.map(dataset => dataset.sourceId));
    this.#project.dataSources = this.#project.dataSources.filter(source => usedSources.has(source.id));
    this.#project.document.background =
      typeof this.canvas.backgroundColor === "string"
        ? this.canvas.backgroundColor
        : "#ffffff";
    pruneRegions(this.#project);
  }

  private refreshConnectors() {
    const objects = allManagedObjects(this.canvas.getObjects());
    const byId = new Map(objects.map(object => [object.obfId, object]));
    for (const connector of objects) {
      if (connector.obfKind !== "connector" || !(isManagedPath(connector) || isLineAssembly(connector)) || !connector.obfConnectorPoints) continue;
      const pathConnector = connector as ManagedObject & Path;
      const points = [...pathConnector.obfConnectorPoints!] as [number, number, number, number];
      for (const [attachment, offset] of [[pathConnector.obfConnectorStart, 0], [pathConnector.obfConnectorEnd, 2]] as const) {
        if (!attachment) continue;
        const target = byId.get(attachment.objectId);
        if (!target || target === connector) {
          if (offset === 0) pathConnector.obfConnectorStart = null;
          else pathConnector.obfConnectorEnd = null;
          continue;
        }
        // Attachment points are on the page; a connector inside a group keeps its points in that group's plane.
        // A resize may have changed the target's size and scale without refreshing its cached corners.
        target.setCoords();
        const page = attachmentPoint(target, attachment.site);
        const parent = parentOf(connector);
        const point = parent ? new Point(page.x, page.y).transform(util.invertTransform(parent.calcTransformMatrix())) : page;
        points[offset] = point.x;
        points[offset + 1] = point.y;
      }
      if (isLineAssembly(connector)) {
        // Centred between its end points; the shaft and ends are redrawn about that centre.
        const center = { x: (points[0] + points[2]) / 2, y: (points[1] + points[3]) / 2 };
        connector.set({ left: center.x, top: center.y });
        redrawLineAssembly(connector, [points[0] - center.x, points[1] - center.y, points[2] - center.x, points[3] - center.y]);
        connector.obfConnectorPoints = points;
        continue;
      }
      const geometry = new Path(connectorPath(points, pathConnector.obfConnectorRouting ?? "straight"));
      pathConnector.set({ path: geometry.path, pathOffset: geometry.pathOffset,
        width: Math.max(0.1, geometry.width), height: Math.max(0.1, geometry.height),
        left: geometry.left, top: geometry.top });
      pathConnector.obfConnectorPoints = points;
      pathConnector.dirty = true;
      pathConnector.setCoords();
    }
    this.canvas.requestRenderAll();
  }

  // Publishes the canvas as one labelled step. `updatedAt` changes only with the content, so a no-op
  // edit records no step and no save. Inside an open undo group the commit is a preview.
  private commit(label: HistoryLabel = "Edit") {
    if (this.#suspend) return;
    // The selection of the state being left, so undoing back to it selects what was selected then: as
    // it was when the edit began (grouping, for one, selects the new group before it commits).
    const began = this.#selectionAtBegin?.key === this.#publishedKey ? this.#selectionAtBegin : null;
    this.#selectionAtBegin = null;
    if (began) { this.#selections.delete(began.key); this.#selections.set(began.key, began.ids); }
    else this.#rememberSelection(this.#publishedKey);
    const { objects, media, dataSources } = this.#project, background = this.#project.document.background;
    this.syncProject();
    const key = contentKey(this.#project);
    if (key !== this.#publishedKey) {
      this.#project.metadata.updatedAt = new Date().toISOString();
      this.#publishedKey = key;
      // And the new state's, so a redo back to it selects the result.
      this.#rememberSelection(key);
    } else {
      // A no-op keeps the published project as it was, field order included, so nothing is recorded.
      Object.assign(this.#project, { objects, media, dataSources });
      this.#project.document.background = background;
    }
    if (this.#group) this.#group.dirty = true;
    this.emit(label);
  }

  private emit(label: HistoryLabel | null = null) {
    if (this.#suspend) return;
    this.#onChange({
      project: this.getProject(),
      selection: this.getSelection(),
      layers: this.getLayers(),
      label,
      transient: this.#group !== null,
      isolation: this.getIsolation(),
    });
  }

  private center() {
    return {
      x: this.#project.document.width / 2,
      y: this.#project.document.height / 2,
    };
  }

  addRect() {
    if (!this.#begin()) return;
    const { x, y } = this.center();
    const object = tag(
      new Rect({ ...defaults, width: 180, height: 110, left: x, top: y }),
      "rect",
      "Rectangle",
    );
    this.addAndSelect(object);
  }

  addEllipse() {
    if (!this.#begin()) return;
    const { x, y } = this.center();
    const object = tag(
      new Ellipse({ ...defaults, rx: 75, ry: 55, left: x, top: y }),
      "ellipse",
      "Ellipse",
    );
    this.addAndSelect(object);
  }

  addText() {
    if (!this.#begin()) return;
    const { x, y } = this.center();
    const object = tag(
      new IText("Scientific label", {
        left: x,
        top: y,
        fill: "#263238",
        fontFamily: "IBM Plex Sans",
        fontSize: 30,
        originX: "center",
        originY: "center",
      }),
      "text",
      "Text",
    );
    this.addAndSelect(object);
  }

  addLine(kind: "line" | "connector" = "line") {
    if (!this.#begin()) return;
    const { x, y } = this.center();
    const object = tag(
      new Line([-90, 0, 90, 0], {
        left: x,
        top: y,
        stroke: "#263238",
        strokeWidth: 3,
        originX: "center",
        originY: "center",
      }),
      kind,
      kind === "line" ? "Line" : "Connector",
    );
    this.addAndSelect(object);
  }

  /** Adds a line with an arrow end, drawn as a shaft and a head that keep their shape when resized. */
  addArrow() {
    if (!this.#begin()) return;
    const { x, y } = this.center();
    const value: Extract<ProjectObject, { kind: "line" }> = { id: newId(), name: "Arrow", kind: "line", x, y, width: 180, height: 14,
      scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: "#263238", strokeWidth: 3,
      points: [-90, 0, 90, 0], ends: { start: "none", end: "arrow", scale: 1 } };
    this.addAndSelect(makeLineObject({ ...value, ...lineSize(value) }));
  }

  async addShape(shapeId: ShapeId) {
    const definition = findShape(shapeId);
    if (!definition) throw new InputError("unknown_shape", "This shape is unavailable.");
    const { x, y } = this.center();
    await this.addProjectObject({
      id: newId(), name: definition.name, kind: "shape", shapeId,
      adjustment: 0.4, label: "", x, y, width: definition.width, height: definition.height,
      scaleX: 1, scaleY: 1,
      angle: 0, opacity: 1, visible: true, locked: false,
      ...SHAPE_STYLE,
    });
  }

  async addScientificElement(kind: ScientificElementKind) {
    // A cell is placed as an instance of the figure's cell component, created the first time.
    const definition = scientificComponent(kind);
    if (definition) {
      const point = this.center();
      await this.changeDocument(project => {
        // Reuse the cell made earlier; a different component that happens to use the ID keeps it.
        const existing = project.components.find(item => item.id === definition.id && item.name === definition.name);
        let id = definition.id;
        for (let index = 2; !existing && project.components.some(item => item.id === id); index++) id = `${definition.id}-${index}`;
        const withDefinition = existing ? project : { ...project, components: [...project.components, { ...definition, id }] };
        const change = insertInstance(withDefinition, id, point);
        return { project: change.project, label: "Add object", select: [change.id] };
      });
      return;
    }
    if (!this.#begin()) return;
    const generation = this.#documentGeneration;
    const { x, y } = this.center();
    const object = await objectFromProject(
      createScientificElement(kind, x, y, this.#project.styles.lines),
      this.#project.assets,
      this.#project.media,
      this.#project.dataSources,
      this.#project.datasets,
      identityTransform,
      this.#project.components,
    );
    if (generation !== this.#documentGeneration) return;
    this.addAndSelect(object);
  }

  // One freehand stroke on the page, in page coordinates, handed to `done`; Escape cancels it.
  #freehand(color: string, width: number, done: (points: [number, number][]) => void) {
    const editor = this;
    class StrokeBrush extends PencilBrush {
      override _finalizeAndAddPath() {
        const points = this.decimatePoints(this._points, 3).map(point => [point.x, point.y] as [number, number]);
        this._resetShadow();
        editor.canvas.clearContext(editor.canvas.contextTop);
        editor.canvas.isDrawingMode = false;
        editor.canvas.requestRenderAll();
        done(points);
      }
    }
    const brush = new StrokeBrush(this.canvas);
    brush.width = width;
    brush.color = color;
    this.canvas.freeDrawingBrush = brush;
    this.canvas.isDrawingMode = true;
    this.canvas.requestRenderAll();
  }

  /** One freehand stroke on the page becomes the brush's drawing repeated along it; Escape cancels. */
  drawBrush(kind: PathBrushKind = "membrane") {
    if (!this.#begin()) return;
    this.canvas.discardActiveObject();
    this.#freehand("#0F3D4C", 2, points => {
      // A stroke that ends near where it began closes into a ring (a cell outline).
      const [start, end] = [points[0], points.at(-1)];
      const closed = !!start && !!end && points.length > 8 && Math.hypot(end[0] - start[0], end[1] - start[1]) < 24;
      const drawing = brushAlongPath(kind, closed ? points.slice(0, -1) : points, closed);
      if (drawing) this.addProjectObject(drawing).catch(error => this.#onError(error));
    });
  }

  /** The selected path repeat (a drawn membrane) grows along a stroke from either end, or loses the copies a stroke crosses. */
  editPathRepeat(mode: "extend" | "erase") {
    const active = this.canvas.getActiveObject() as ManagedObject | undefined;
    if (!active?.obfId || active.obfKind !== "repeat" || active.obfRepeat?.arrangement.kind !== "path" || effectivelyLocked(active) || !this.#begin()) return;
    const id = active.obfId, toLocal = util.invertTransform(active.calcTransformMatrix());
    const scale = Math.abs(active.getObjectScaling().x) || 1, spacing = active.obfRepeat.arrangement.spacing;
    this.#freehand(mode === "erase" ? "rgba(213, 94, 0, 0.45)" : "#0F3D4C", mode === "erase" ? Math.max(6, spacing * scale) : 2, points => {
      if (points.length < 2) return;
      const local = points.map(([x, y]) => { const point = new Point(x, y).transform(toLocal); return [point.x, point.y] as [number, number]; });
      this.changeDocument(project => {
        const change = editPathRepeat(project, id, mode, local);
        return { project: change.project, label: mode === "erase" ? "Erase parts" : "Extend", select: change.removed ? [] : [id] };
      }).catch(error => this.#onError(error));
    });
  }

  /** Redraws the selected gel from new settings; it keeps its place, turn and scale. */
  setGenerator(spec: GelSpec) {
    const active = this.#selectedTop();
    if (!active?.obfId || !active.obfGenerator) return Promise.resolve(false);
    const id = active.obfId;
    return this.changeDocument(project => {
      const next = structuredClone(project);
      const index = next.objects.findIndex(object => object.id === id);
      const object = next.objects[index];
      if (!object || object.kind !== "group") return null;
      const { width, height, children } = gelParts(spec);
      next.objects[index] = { ...object, width, height, children, generator: structuredClone(spec) };
      return { project: next, label: "Change gel", select: [id] };
    });
  }

  /** Redraws a structure drawing with new artwork and settings: same centre, turn and ångström scale. */
  async updateStructure(id: string, asset: ProjectAsset, spec: StructureSpec): Promise<boolean> {
    const parts = await loadDrawingParts(sanitizeSvg(asset.svg).svg);
    if (!parts.length) throw new InputError("empty_asset", "This structure has no visible shapes.");
    const drawing = newDrawing(parts);
    return this.changeDocument(project => {
      const next = structuredClone(project);
      let previous: string | null = null;
      const visit = (objects: ProjectObject[]) => objects.forEach(object => {
        if (object.id === id && object.kind === "svg" && object.structure) {
          previous = object.assetId;
          Object.assign(object, { assetId: asset.id, width: drawing.width, height: drawing.height, structure: structuredClone(spec), fill: null, stroke: null });
          // Turned to scale, it takes the other to-scale structures' scale (keeping its flip).
          const shared = spec.toScale ? structureScale(project.objects, id) : null;
          if (shared) Object.assign(object, { scaleX: Math.sign(object.scaleX || 1) * shared, scaleY: Math.sign(object.scaleY || 1) * shared });
          delete object.colorMap;
        }
        if (object.kind === "group") visit(object.children);
      });
      visit(next.objects);
      if (previous === null) return null;
      next.assets.push(asset);
      // The old drawing goes when nothing else draws it, so the credits list only what the figure shows.
      const used = JSON.stringify([next.objects, next.components]);
      next.assets = next.assets.filter(item => item.id !== previous || used.includes(`"assetId":"${previous}"`));
      return { project: next, label: "Edit structure", select: [id] };
    });
  }

  // ---- Colour families of a drawing ----

  #drawingFamilies(drawing: ManagedObject) {
    return colorFamilies(drawingColorUses(drawing)).map(family => ({ id: family.id, label: family.label, base: family.base,
      current: drawing.obfColorMap?.[family.base] ?? family.base }));
  }

  /** Recolours one colour family of the selected drawing, keeping its shades; null puts the family's own colours back. */
  setColorFamily(familyId: string, color: string | null) {
    const active = this.#selectedTop() ?? (this.canvas.getActiveObject() as ManagedObject | undefined);
    if (!active?.obfId || active.obfKind !== "svg" || effectivelyLocked(active)) return Promise.resolve(false);
    const family = colorFamilies(drawingColorUses(active)).find(item => item.id === familyId);
    if (!family) return Promise.resolve(false);
    const id = active.obfId, assetId = active.obfAssetId;
    const map = { ...active.obfColorMap };
    if (color === null) for (const member of family.members) delete map[member.hex];
    else Object.assign(map, recolorFamily(family, color));
    return this.changeDocument(project => {
      const next = structuredClone(project);
      let found = false;
      const visit = (objects: ProjectObject[]) => objects.forEach(object => {
        if (object.id === id && object.kind === "svg") {
          found = true;
          if (Object.keys(map).length) object.colorMap = map; else delete object.colorMap;
          // The colour families replace a whole-drawing colour.
          object.fill = null;
        }
        if (object.kind === "group") visit(object.children);
      });
      visit(next.objects);
      if (!found) return null;
      const asset = next.assets.find(candidate => candidate.id === assetId);
      if (asset && color !== null) {
        const note = `Visual style adjusted in ${product.displayName}.`, prior = asset.attribution.modificationNotes ?? "";
        asset.attribution.modified = true;
        asset.attribution.modificationNotes = prior.includes(note) ? prior : [prior, note].filter(Boolean).join(" ");
      }
      return { project: next, label: "Recolour part", select: [id] };
    });
  }

  // ---- Point editing of a path repeat ----

  /** Shows the selected path repeat's bend points: drag one to bend, click the curve to add one, Delete removes the current one. */
  editPathPoints() {
    const active = this.#selectedTop();
    if (!active?.obfId || active.obfKind !== "repeat" || active.obfRepeat?.arrangement.kind !== "path") return;
    if (this.#pointEdit?.id === active.obfId) return this.stopPointEditing();
    this.#pointEdit = { id: active.obfId, index: null, drag: null };
    this.#pointEditLook();
    this.canvas.requestRenderAll();
    this.emit();
  }

  stopPointEditing() {
    if (!this.#pointEdit) return;
    const object = this.#find(this.#pointEdit.id);
    this.#pointEdit = null;
    if (object) object.set({ hasControls: true, lockMovementX: false, lockMovementY: false });
    this.canvas.requestRenderAll();
    this.emit();
  }

  /** Turns the selected path repeat's smooth curve on or off (a long freehand path is reduced to bend points first). */
  setPathSmooth(smooth: boolean) {
    const active = this.#selectedTop();
    if (!active?.obfId || active.obfRepeat?.arrangement.kind !== "path") return Promise.resolve(false);
    const id = active.obfId;
    return this.changeDocument(project => ({ project: editPathPoints(project, id, { smooth }).project, label: "Smooth curve", select: [id] }));
  }

  // While editing, the object keeps its selection box but not its resize handles, and cannot be dragged.
  #pointEditLook() {
    const object = this.#pointEdit && this.#find(this.#pointEdit.id);
    if (object) object.set({ hasControls: false, lockMovementX: true, lockMovementY: true });
  }

  // The bend points on the page, and the matrices between the repeat's own coordinates and the page.
  #pointGeometry() {
    const edit = this.#pointEdit, object = edit && this.#find(edit.id);
    const repeat = object?.obfRepeat;
    if (!edit || !object || repeat?.arrangement.kind !== "path") return null;
    const matrix = object.calcTransformMatrix(), { source, arrangement } = repeat;
    const toPage = ([x, y]: [number, number]) => new Point(source.x + x, source.y + y).transform(matrix);
    return { object, matrix, arrangement, points: arrangement.points.map(toPage), curve: drawnPath(arrangement).map(toPage) };
  }

  #drawPointEditor() {
    const geometry = this.#pointGeometry(), edit = this.#pointEdit;
    if (!geometry || !edit) return;
    const context = this.canvas.contextTop, zoom = Math.max(0.05, this.#options.zoom), size = 7 / zoom;
    const points = geometry.points.map((point, index) => edit.drag?.index === index ? edit.drag.at : point);
    context.save();
    context.setTransform(...(this.canvas.viewportTransform as [number, number, number, number, number, number]));
    context.lineWidth = 1 / zoom;
    context.strokeStyle = "#2B87CC";
    // The control outline joins the points; the curve the copies follow is drawn over it.
    context.setLineDash([4 / zoom, 3 / zoom]);
    context.beginPath();
    points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
    if (geometry.arrangement.closed) context.closePath();
    context.stroke();
    context.setLineDash([]);
    if (!edit.drag) {
      context.lineWidth = 2 / zoom;
      context.strokeStyle = "rgba(43, 135, 204, 0.55)";
      context.beginPath();
      geometry.curve.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
      context.stroke();
    }
    context.lineWidth = 1.5 / zoom;
    points.forEach((point, index) => {
      context.fillStyle = index === edit.index ? "#2B87CC" : "#FFFFFF";
      context.strokeStyle = "#2B87CC";
      context.fillRect(point.x - size / 2, point.y - size / 2, size, size);
      context.strokeRect(point.x - size / 2, point.y - size / 2, size, size);
    });
    context.restore();
    this.#overlay = true;
  }

  #onPointPress = (event: PointerEvent | MouseEvent) => {
    const edit = this.#pointEdit;
    if (!edit || event.button !== 0) return;
    // pointerdown is handled; the mousedown that follows is only kept from Fabric.
    const handled = event.type === "mousedown";
    const geometry = this.#pointGeometry();
    if (!geometry) { this.stopPointEditing(); return; }
    const at = this.canvas.getScenePoint(event), zoom = Math.max(0.05, this.#options.zoom), reach = 9 / zoom;
    const hit = geometry.points.findIndex(point => Math.hypot(point.x - at.x, point.y - at.y) <= reach);
    const nearCurve = geometry.curve.some((point, index) => {
      const next = geometry.curve[index + 1];
      if (!next) return false;
      const dx = next.x - point.x, dy = next.y - point.y, size = dx * dx + dy * dy;
      const t = size ? Math.min(1, Math.max(0, ((at.x - point.x) * dx + (at.y - point.y) * dy) / size)) : 0;
      return Math.hypot(at.x - point.x - t * dx, at.y - point.y - t * dy) <= reach;
    });
    geometry.object.setCoords();
    if (hit < 0 && !nearCurve && !geometry.object.containsPoint(at)) {
      // A press elsewhere ends point editing and does what it would have done.
      if (!handled) this.stopPointEditing();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (handled) return;
    const local = (point: Point) => { const p = point.transform(util.invertTransform(geometry.matrix)); return [p.x, p.y] as [number, number]; };
    if (hit < 0) {
      if (nearCurve) this.#applyPointEdit({ insert: local(at) }, "Add point");
      return;
    }
    edit.index = hit;
    edit.drag = { index: hit, from: at, at: geometry.points[hit]! };
    const start = geometry.points[hit]!;
    const move = (moveEvent: PointerEvent) => {
      if (!this.#pointEdit?.drag) return;
      const now = this.canvas.getScenePoint(moveEvent);
      this.#pointEdit.drag.at = new Point(start.x + now.x - at.x, start.y + now.y - at.y);
      this.canvas.requestRenderAll();
    };
    const up = () => {
      this.#keyTarget.removeEventListener("pointermove", move, true);
      this.#keyTarget.removeEventListener("pointerup", up, true);
      const drag = this.#pointEdit?.drag;
      if (!this.#pointEdit || !drag) return;
      this.#pointEdit.drag = null;
      if (Math.hypot(drag.at.x - start.x, drag.at.y - start.y) < 0.5) { this.canvas.requestRenderAll(); return; }
      this.#applyPointEdit({ move: drag.index, to: local(drag.at) }, "Move point");
    };
    this.#keyTarget.addEventListener("pointermove", move, true);
    this.#keyTarget.addEventListener("pointerup", up, true);
    this.canvas.requestRenderAll();
  };

  #applyPointEdit(edit: PathPointEdit, label: HistoryLabel) {
    const current = this.#pointEdit;
    if (!current) return;
    const id = current.id;
    let index: number | null = null;
    this.#pointEditApplying = true;
    this.changeDocument(project => {
      const change = editPathPoints(project, id, edit);
      index = change.index;
      return { project: change.project, label, select: [id] };
    }).then(() => {
      if (this.#pointEdit?.id === id) { this.#pointEdit.index = index; this.#pointEditLook(); }
      this.canvas.requestRenderAll();
      this.emit();
    }).catch(error => this.#onError(error)).finally(() => { this.#pointEditApplying = false; });
  }

  async addProjectObject(value: ProjectObject) {
    if (!this.#begin()) return;
    const generation = this.#documentGeneration;
    value = parseProject({ ...this.#project, objects: [...this.#project.objects, value] }).objects.at(-1)!;
    const object = await objectFromProject(value, this.#project.assets, this.#project.media, this.#project.dataSources, this.#project.datasets,
      identityTransform, this.#project.components);
    if (generation !== this.#documentGeneration) return;
    this.addAndSelect(object);
  }

  async addAsset(asset: ProjectAsset, point?: { x: number; y: number }, structure?: StructureSpec) {
    if (!this.#begin()) return false;
    const generation = this.#documentGeneration;
    const probe: ProjectObject = {
      id: newId(), name: asset.title, kind: "svg", assetId: asset.id,
      x: point?.x ?? 0, y: point?.y ?? 0, width: 1, height: 1,
      scaleX: 1, scaleY: 1, angle: 0, opacity: 1,
      visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0,
    };
    const validateInsertion = () => {
      const accepted = parseProject({ ...this.#project, assets: [
        ...this.#project.assets.filter(candidate => candidate.id !== asset.id), asset,
      ], objects: [...this.#project.objects, probe] }).assets.find(candidate => candidate.id === asset.id)!;
      const existing = this.#project.assets.find(candidate => candidate.id === asset.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(accepted))
        throw new InputError("asset_collision", "An asset with this ID already has different artwork or provenance. Import it with a new ID.");
      return accepted;
    };
    asset = validateInsertion();
    const parts = await loadDrawingParts(sanitizeSvg(asset.svg).svg);
    if (generation !== this.#documentGeneration) return false;
    asset = validateInsertion(); // Concurrent edits must still fit the document budget.
    if (!parts.length) throw new InputError("empty_asset", "This SVG has no supported visible geometry.");
    const object = newDrawing(parts);
    const max = 220;
    // A to-scale structure takes the scale of the figure's other to-scale structures; the first one fits.
    const scale = (structure?.toScale ? structureScale(this.#project.objects) : null) ?? Math.min(max / Math.max(object.width, object.height), 1);
    const target = point ?? this.center();
    const managed = tag(object, "svg", asset.title);
    managed.obfAssetId = asset.id;
    if (structure) markStructure(managed, structure);
    managed.set({
      left: target.x,
      top: target.y,
      fill: null,
      stroke: null,
      scaleX: scale,
      scaleY: scale,
    });
    if (!this.#project.assets.some((candidate) => candidate.id === asset.id))
      this.#project.assets.push(asset);
    this.addAndSelect(managed);
    return true;
  }

  async addImage(media: ProjectImage, point?: { x: number; y: number }) {
    if (!this.#begin()) return false;
    const generation = this.#documentGeneration;
    const existing = this.#project.media.find(candidate => candidate.id === media.id);
    if (existing && existing.data !== media.data)
      throw new InputError("image_collision", "An image with this ID has different bytes.");
    const { x, y } = point ?? this.center();
    const scale = Math.min(220 / Math.max(media.width, media.height), 1);
    const value: Extract<ProjectObject, { kind: "image" }> = {
      id: newId(), name: media.name, kind: "image", mediaId: media.id,
      x, y, width: media.width, height: media.height,
      cropX: 0, cropY: 0, cropWidth: media.width, cropHeight: media.height,
      flipX: false, flipY: false, scaleX: scale, scaleY: scale,
      angle: 0, opacity: 1, visible: true, locked: false,
      fill: null, stroke: null, strokeWidth: 0,
    };
    parseProject({ ...this.#project, media: existing ? this.#project.media : [...this.#project.media, media],
      objects: [...this.#project.objects, value] });
    const object = await objectFromProject(value, this.#project.assets, [...this.#project.media, media]);
    if (generation !== this.#documentGeneration) return false;
    if (!existing) this.#project.media.push(media);
    this.addAndSelect(object);
    return true;
  }

  async replaceSelectedImage(media: ProjectImage) {
    if (!this.#begin()) return false;
    const current = this.canvas.getActiveObject() as ManagedObject | undefined;
    if (!(current instanceof FabricImage) || (current as ManagedObject).obfKind !== "image" || !current.selectable) return false;
    const generation = this.#documentGeneration;
    const existing = this.#project.media.find(candidate => candidate.id === media.id);
    if (existing && existing.data !== media.data) throw new InputError("image_collision", "An image with this ID has different bytes.");
    const prior = serializeObject(current);
    if (prior.kind !== "image") return false;
    const frameRatio = current.getScaledWidth() / current.getScaledHeight();
    const sourceRatio = media.width / media.height;
    const cropWidth = sourceRatio > frameRatio ? Math.max(1, Math.round(media.height * frameRatio)) : media.width;
    const cropHeight = sourceRatio > frameRatio ? media.height : Math.max(1, Math.round(media.width / frameRatio));
    const next: Extract<ProjectObject, {kind: "image"}> = {
      ...prior, mediaId: media.id, width: cropWidth, height: cropHeight,
      cropX: Math.floor((media.width - cropWidth) / 2), cropY: Math.floor((media.height - cropHeight) / 2),
      cropWidth, cropHeight,
      scaleX: current.getScaledWidth() / cropWidth, scaleY: current.getScaledHeight() / cropHeight,
    };
    parseProject({ ...this.#project, media: existing ? this.#project.media : [...this.#project.media, media],
      objects: replaceObject(this.#project.objects, prior.id, next) });
    const replacement = await objectFromProject(next, this.#project.assets, [...this.#project.media, media]);
    if (generation !== this.#documentGeneration || this.canvas.getActiveObject() !== current) return false;
    this.#suspend = true;
    try {
      if (!existing) this.#project.media.push(media);
      this.canvas.discardActiveObject();
      if (!this.#swap(current, replacement, next)) return false;
      this.canvas.setActiveObject(replacement);
      this.canvas.requestRenderAll();
    } finally { this.#suspend = false; }
    this.commit("Replace image");
    return true;
  }

  /**
   * Puts `replacement` where `original` is, at any depth: the same index in the same parent, with
   * the stored local placement of `value`. A parent group's layout is frozen during the swap, so its
   * bounds and the other members stay exactly where they were.
   */
  #swap(original: FabricObject, replacement: ManagedObject, value: ProjectObject): boolean {
    const parent = parentOf(original);
    const siblings = parent ? parent.getObjects() : this.canvas.getObjects();
    const index = siblings.indexOf(original);
    if (index < 0) return false;
    if (!parent) {
      this.canvas.remove(original);
      this.canvas.insertAt(index, replacement);
      replacement.setCoords();
      return true;
    }
    // The stored box of the parent and of every ancestor, and each sibling's place in its plane: a layout
    // pass during the swap (which would refit a group to its content) must not move or resize any of them.
    const boxes = [parent, ...ancestorsOf(parent)].map(group => ({ group, left: group.left, top: group.top, width: group.width, height: group.height }));
    const places = siblings.filter(object => object !== original).map(object => ({ object, left: object.left, top: object.top }));
    const strategy = parent.layoutManager.strategy;
    parent.layoutManager.strategy = new HeldLayout();
    try {
      parent.remove(original);
      parent.insertAt(index, replacement);
    } finally { parent.layoutManager.strategy = strategy; }
    for (const { group, left, top, width, height } of boxes) group.set({ left, top, width, height });
    for (const { object, left, top } of places) { object.set({ left, top }); object.setCoords(); }
    // Group insertion converts from the page plane; the stored placement is already in the group's plane.
    replacement.set({ left: value.x, top: value.y, scaleX: value.scaleX, scaleY: value.scaleY, angle: value.angle });
    replacement.setCoords();
    for (const { group } of boxes) group.setCoords();
    return true;
  }

  private addAndSelect(object: FabricObject) {
    // Inside an isolated group a new object enters the group, converted from the page plane (where
    // it was placed, at the centre or under the pointer) to the group's own plane.
    const container = this.#isolatedGroup();
    if (container && (!effectivelyVisible(container) || effectivelyLocked(container))) return;
    const wasSuspended = this.#suspend;
    this.#suspend = true;
    try {
      if (container) container.add(object); else this.canvas.add(object);
      // New rectangles, ellipses and lines keep their line weight when resized (Scale Strokes off).
      if (strokeEligible(object) && identityScale(object)) object.strokeUniform = true;
      object.setCoords();
      this.canvas.setActiveObject(object);
      this.canvas.requestRenderAll();
    } finally { this.#suspend = wasSuspended; }
    this.commit("Add object");
  }

  getSelection(): SelectionSnapshot | null {
    const active = this.canvas.getActiveObject();
    if (!active) return null;
    const selected =
      active instanceof ActiveSelection ? active.getObjects() : [active];
    // While a group is open, anything outside it is not the selection the inspector edits.
    const open = this.#isolatedGroup();
    if (open && selected.some(object => !ancestorsOf(object).includes(open))) return null;
    const kinds = new Set(
      selected.map((item) => (item as ManagedObject).obfKind),
    );
    // Style values come from the first selected object; fields that differ are reported as mixed.
    const base = selected[0] as ManagedObject;
    const text = base as IText & ManagedObject;
    // Fields show values in the figure's unit (89 mm is 336.377953 px), so geometry is read back at
    // micro-pixel precision; only floating-point noise is removed.
    const round = (value: number) => Math.round(value * 1e6) / 1e6;
    // Geometry is compared per object in page coordinates, so a multiple selection never shows its
    // combined box as if every member had it.
    const placed = (object: FabricObject) => util.qrDecompose(object.calcTransformMatrix());
    const fields: Record<string, (object: FabricObject) => unknown> = {
      x: object => round(this.#referenceOf(object).x), y: object => round(this.#referenceOf(object).y),
      width: object => round(object.width * Math.abs(placed(object).scaleX)), height: object => round(object.height * Math.abs(placed(object).scaleY)),
      angle: object => round(placed(object).angle), opacity: object => object.opacity, fill: object => colorValue(object.fill),
      stroke: object => colorValue(object.stroke), strokeWidth: object => object.strokeWidth,
      fontFamily: object => (object as IText).fontFamily, fontSize: object => (object as IText).fontSize, textAlign: object => (object as IText).textAlign,
      strokeStyle: object => (object as ManagedObject).obfExtras?.strokeStyle, ends: object => (object as ManagedObject).obfExtras?.ends,
      cornerRadius: object => (object as ManagedObject).obfExtras?.cornerRadius ?? 0,
    };
    const extras = base.obfExtras ?? {};
    const mixed = selected.length < 2 ? [] : Object.keys(fields).filter(field =>
      new Set(selected.map(object => JSON.stringify(fields[field]!(object) ?? null))).size > 1);
    const reference = this.#referenceOf(active);
    return {
      count: selected.length,
      id: selected.length === 1 ? (base.obfId ?? null) : null,
      kind: kinds.size === 1 ? ([...kinds][0] ?? null) : "mixed",
      name:
        selected.length === 1
          ? (base.obfName ?? "Object")
          : `${selected.length} objects`,
      x: round(reference.x),
      y: round(reference.y),
      width: round(this.#boxOf(active).width),
      height: round(this.#boxOf(active).height),
      angle: round(selected.length === 1 ? active.angle : base.angle),
      opacity: base.opacity,
      mixed,
      bounds: active.getBoundingRect(),
      members: selected.length < 2 ? [] : selected.map(object => ({ id: (object as ManagedObject).obfId ?? "", name: (object as ManagedObject).obfName ?? "Object" })),
      keyObjectId: this.#keyId,
      fill: colorValue(base.fill),
      stroke: colorValue(base.stroke),
      strokeWidth: base.strokeWidth,
      fontFamily: text.fontFamily,
      fontSize: text.fontSize,
      textAlign: text.textAlign as SelectionSnapshot["textAlign"],
      shapeId: base.obfShapeId,
      adjustment: base.obfAdjustment,
      label: base.obfLabel,
      plot: base.obfPlot ? structuredClone(base.obfPlot) : undefined,
      plotNotices: base.obfPlotNotices,
      plotError: base.obfPlotError,
      mediaId: base.obfMediaId,
      cropX: base instanceof FabricImage ? base.cropX : undefined,
      cropY: base instanceof FabricImage ? base.cropY : undefined,
      cropWidth: base instanceof FabricImage ? base.width : undefined,
      cropHeight: base instanceof FabricImage ? base.height : undefined,
      imageWidth: base.obfMediaId ? this.#project.media.find(image => image.id === base.obfMediaId)?.width : undefined,
      imageHeight: base.obfMediaId ? this.#project.media.find(image => image.id === base.obfMediaId)?.height : undefined,
      flipX: base instanceof FabricImage ? base.flipX : undefined,
      round: base instanceof FabricImage ? !!(base as ManagedObject).obfRound : undefined,
      flipY: base instanceof FabricImage ? base.flipY : undefined,
      connectorStart: base.obfKind === "connector" ? base.obfConnectorStart ?? null : undefined,
      connectorEnd: base.obfKind === "connector" ? base.obfConnectorEnd ?? null : undefined,
      connectorRouting: base.obfKind === "connector" ? base.obfConnectorRouting ?? "straight" : undefined,
      componentId: base.obfComponentId,
      componentName: base.obfComponentId ? this.#project.components.find(item => item.id === base.obfComponentId)?.name : undefined,
      instances: base.obfComponentId ? instanceCount(this.#project, base.obfComponentId) : undefined,
      tint: base.obfComponentId ? (base.obfTint ? { ...base.obfTint } : null) : undefined,
      repeat: base.obfRepeat ? structuredClone(base.obfRepeat.arrangement) : undefined,
      colorFamilies: base.obfKind === "svg" && !base.obfStructure ? this.#drawingFamilies(base) : undefined,
      structure: base.obfStructure ? structuredClone(base.obfStructure) : undefined,
      generator: base.obfGenerator ? structuredClone(base.obfGenerator) : undefined,
      editingPoints: base.obfId !== undefined && this.#pointEdit?.id === base.obfId ? true : undefined,
      strokeStyle: extras.strokeStyle ? structuredClone(extras.strokeStyle) : null,
      ends: extras.ends ? structuredClone(extras.ends) : null,
      cornerRadius: extras.cornerRadius ?? 0,
      fillRef: extras.fillRef ?? null,
      strokeRef: extras.strokeRef ?? null,
      textStyleRef: extras.textStyleRef ?? null,
      lineStyleRef: extras.lineStyleRef ?? null,
      // Inherited from ancestors: a member of a locked or hidden group is locked or hidden too.
      locked: selected.every((item) => effectivelyLocked(item)),
      visible: selected.every((item) => effectivelyVisible(item)),
    };
  }

  getArtworkTarget(): ArtworkTarget | null {
    const active = this.canvas.getActiveObject() as ManagedObject | undefined;
    if (!active || active.obfKind !== "svg" || active.obfStructure || effectivelyLocked(active) || !effectivelyVisible(active)) return null;
    const object = serializeObject(active);
    if (object.kind !== "svg") return null;
    const asset = this.#project.assets.find(item => item.id === object.assetId);
    if (!asset) return null;
    return {object, asset: structuredClone(asset), documentId: this.#project.metadata.id,
      svg: bakeArtworkPaint(asset.svg, object.fill, object.stroke)};
  }

  async applyArtworkEdit(target: ArtworkTarget, svg: string): Promise<void> {
    const generation = this.#documentGeneration;
    // Artwork may sit at any depth: it is found by its stable ID and replaced in its own group.
    const original = this.#find(target.object.id);
    const assertCurrent = () => {
      if (generation !== this.#documentGeneration || target.documentId !== this.#project.metadata.id || !original ||
          this.#find(target.object.id) !== original || JSON.stringify(serializeObject(original)) !== JSON.stringify(target.object))
        throw new InputError("artwork_stale", "The figure changed while this artwork was open. Reopen Edit artwork and try again.");
    };
    assertCurrent();
    const variant = createArtworkVariant(target.asset, svg);
    const parts = await loadDrawingParts(variant.svg);
    assertCurrent();
    if (!parts.length) throw new InputError("empty_asset", "Keep at least one drawable part in the artwork.");
    const replacement = newDrawing(parts);
    if (replacement.width <= 0 || replacement.height <= 0) throw new InputError("empty_asset", "The artwork must have a nonzero width and height.");
    // Fit the edited artwork to the existing placed size. Store the new native
    // bounds so reloading cannot stretch the group's box independently of its parts.
    const next: Extract<ProjectObject, {kind: "svg"}> = {...target.object, assetId: variant.id,
      width: replacement.width, height: replacement.height,
      scaleX: target.object.width * target.object.scaleX / replacement.width,
      scaleY: target.object.height * target.object.scaleY / replacement.height,
      fill: null, stroke: null};
    const accepted = parseProject({...this.#project, assets: [...this.#project.assets, variant],
      objects: replaceObject(this.#project.objects, next.id, next)});
    const managed = applyCommon(replacement, next);
    managed.obfAssetId = variant.id;
    this.#suspend = true;
    try {
      this.canvas.discardActiveObject();
      if (!this.#swap(original!, managed, next)) throw new InputError("artwork_stale", "The figure changed while this artwork was open. Reopen Edit artwork and try again.");
      this.canvas.setActiveObject(managed);
      this.#project = accepted;
    } finally { this.#suspend = false; }
    managed.setCoords();
    this.canvas.requestRenderAll();
    this.commit("Edit artwork");
  }

  /** The layer tree, front to back and depth first: each row knows its parent, children and inherited state. */
  getLayers(): LayerSnapshot[] {
    const selected = new Set(this.canvas.getActiveObjects());
    const rows: LayerSnapshot[] = [];
    const visit = (objects: FabricObject[], parent: ManagedObject | null, depth: number, visible: boolean, locked: boolean) => {
      [...objects].reverse().forEach((object, position) => {
        const managed = object as ManagedObject;
        const children = managed.obfKind === "group" && object instanceof Group ? object.getObjects() : [];
        const row = this.#layerRow(managed, selected.has(object));
        rows.push({ ...row, depth, parentId: parent?.obfId ?? null, childIds: [...children].reverse().map(child => (child as ManagedObject).obfId ?? ""),
          position, siblings: objects.length, effectiveVisible: visible && object.visible, effectiveLocked: locked || !object.selectable });
        if (children.length) visit(children, managed, depth + 1, visible && object.visible, locked || !object.selectable);
      });
    };
    visit(this.canvas.getObjects(), null, 0, true, false);
    return rows;
  }

  #layerRow(managed: ManagedObject, selected: boolean) {
    return {
      id: managed.obfId ?? "",
      name: managed.obfName ?? "Object",
      kind: managed.obfKind ?? "rect",
      description: managed.obfKind === 'plot' ? managed.obfPlotError ?? `${managed.obfPlot?.type}; ${managed.obfPlot?.result?.groups.map(group => `${group.label}: n=${group.descriptive.n}`).join('; ') ?? ''}${managed.obfPlot?.result ? `; ${managed.obfPlot.result.comparisons.map(comparison => `${comparison.result.test}: p=${comparison.selectedP ?? '—'}`).join('; ')}` : ''}` : undefined,
      locked: !managed.selectable,
      visible: managed.visible,
      selected,
    };
  }

  /** Any managed object by its stable ID, at any depth. */
  #find(id: string): ManagedObject | undefined {
    return allManagedObjects(this.canvas.getObjects()).find(object => object.obfId === id);
  }

  /**
   * Selects an object at any depth. A nested object is reached by isolating its parent chain; an
   * object hidden or locked through itself or an ancestor cannot be selected.
   */
  select(id: string) {
    const object = this.#find(id);
    if (!object || !effectivelyVisible(object) || effectivelyLocked(object)) return;
    const parent = parentOf(object);
    if (parent ? !this.#isolateChain([...ancestorsOf(object)].reverse()) : this.#isolation.length && !this.#exitAllIsolation()) return;
    this.canvas.setActiveObject(object);
    this.canvas.requestRenderAll();
    this.emit();
  }

  // ---- Isolation: editing inside a group without ungrouping it. Transient, never saved or exported. ----

  #isolation: { group: Group & ManagedObject; interactive: boolean; subTargetCheck: boolean; strategy: LayoutStrategy;
    saved: { object: FabricObject; evented: boolean; selectable: boolean }[] }[] = [];

  // Transient: the selection of each recent state, keyed by its content, never saved or exported.
  #selections = new Map<string, string[]>();

  #rememberSelection(key: string) {
    const ids = this.canvas.getActiveObjects().map(object => (object as ManagedObject).obfId ?? "").filter(Boolean);
    this.#selections.delete(key);
    this.#selections.set(key, ids);
    if (this.#selections.size > 200) this.#selections.delete(this.#selections.keys().next().value!);
  }

  // Selects what was selected in this state, when those objects still exist and are visible and
  // unlocked through every ancestor; nested members reopen their group first.
  #restoreSelection(key: string) {
    const ids = this.#selections.get(key);
    if (!ids?.length) return;
    const found = ids.map(id => this.#findDrawn(id)).filter((object): object is ManagedObject =>
      object !== undefined && effectivelyVisible(object) && !effectivelyLocked(object));
    if (!found.length) return;
    const parent = parentOf(found[0]!), members = found.filter(object => parentOf(object) === parent);
    if (parent) { if (!this.#isolateChain([...ancestorsOf(members[0]!)].reverse())) return; }
    else while (this.#isolation.length) this.#popIsolation(false);
    this.canvas.setActiveObject(members.length > 1 ? new ActiveSelection(members, { canvas: this.canvas }) : members[0]!);
  }

  #isolatedGroup(): (Group & ManagedObject) | null {
    return this.#isolation.at(-1)?.group ?? null;
  }

  /** The open groups from the outermost in, for the breadcrumb. */
  getIsolation(): { id: string; name: string }[] {
    return this.#isolation.map(level => ({ id: level.group.obfId ?? "", name: level.group.obfName ?? "Group" }));
  }

  /** Opens a group for editing its members; a nested group opens its whole parent chain. */
  enterGroup(id: string): boolean {
    const group = this.#find(id);
    return Boolean(group && isOpenable(group) && this.#enter(group));
  }

  // Opens this very group (a double-click or the selection), wherever it is drawn: also a group inside an
  // open instance or repeat, whose ID its other instances and copies share.
  #enter(group: Group & ManagedObject): boolean {
    if (!this.#gate() || this.#readOnly) return false;
    // A tinted instance shows the tint, not its definition's colours, so it is edited untinted.
    if (group.obfKind === "component" && group.obfTint) {
      this.#onError(new InputError("component_tinted", "Remove the instance tint before editing its component."));
      return false;
    }
    return this.#isolateChain([...ancestorsOf(group)].reverse().concat(group));
  }

  /** Opens the selected group, instance or repeat, as a double-click on it does. */
  enterSelectedGroup(): boolean {
    const active = this.canvas.getActiveObject() as ManagedObject | undefined;
    return Boolean(active && !(active instanceof ActiveSelection) && isOpenable(active) && this.#enter(active));
  }

  // The open groups as positions from the page down, to reopen the same physical groups after the
  // figure is rebuilt (an instance's content has the same IDs in every instance).
  #isolationPath(): { index: number; id: string | undefined }[] {
    return this.#isolation.map(level => {
      const parent = parentOf(level.group);
      return { index: (parent ? parent.getObjects() : this.canvas.getObjects()).indexOf(level.group), id: level.group.obfId };
    });
  }

  #resolvePath(path: { index: number; id: string | undefined }[]): (Group & ManagedObject)[] | null {
    const chain: (Group & ManagedObject)[] = [];
    let siblings = this.canvas.getObjects();
    for (const step of path) {
      const object = siblings[step.index];
      if (!object || !isOpenable(object) || object.obfId !== step.id) return null;
      chain.push(object);
      siblings = object.getObjects();
    }
    return chain;
  }

  // An object by ID as drawn, looked for from the innermost open group outwards: a member that several
  // instances or copies share is the one in the instance or repeat being edited.
  #findDrawn(id: string): ManagedObject | undefined {
    for (const level of [...this.#isolation].reverse()) {
      const found = drawnObjects(level.group.getObjects()).find(object => object.obfId === id);
      if (found) return found;
    }
    return this.#find(id);
  }

  /** Leaves the innermost open group, or every open group with `all`. */
  exitGroup(all = false): boolean {
    if (!this.#isolation.length) return false;
    if (all) return this.#exitAllIsolation();
    this.#popIsolation();
    this.canvas.requestRenderAll();
    this.emit();
    return true;
  }

  #isolateChain(chain: (Group & ManagedObject)[]): boolean {
    if (chain.some(group => !group.visible || !group.selectable)) return false;
    let shared = 0;
    while (shared < chain.length && shared < this.#isolation.length && this.#isolation[shared]!.group === chain[shared]) shared++;
    while (this.#isolation.length > shared) this.#popIsolation();
    for (const group of chain.slice(shared)) this.#pushIsolation(group);
    this.canvas.requestRenderAll();
    this.emit();
    return true;
  }

  // The open group and its ancestors let the pointer reach their members; everything beside it at its
  // own level stops taking pointer events. Each flag changed is saved for an exact restore.
  #pushIsolation(group: Group & ManagedObject) {
    this.finishTextEditing();
    this.canvas.discardActiveObject();
    const parent = parentOf(group);
    const level = { group, interactive: group.interactive, subTargetCheck: group.subTargetCheck, strategy: group.layoutManager.strategy,
      saved: [] as { object: FabricObject; evented: boolean; selectable: boolean }[] };
    // An open group holds its box and place: editing a member never refits it around its content, so
    // each member keeps its saved place in the group's plane and every other member stays exact.
    group.layoutManager.strategy = new HeldLayout();
    for (const object of parent ? parent.getObjects() : this.canvas.getObjects()) {
      if (object === group) continue;
      level.saved.push({ object, evented: object.evented, selectable: object.selectable });
      object.evented = false;
    }
    // Inside a repeat only the first copy, the source, is edited; the other copies follow when it closes.
    if (group.obfKind === "repeat") for (const copy of group.getObjects().slice(1)) {
      level.saved.push({ object: copy, evented: copy.evented, selectable: copy.selectable });
      copy.evented = false;
    }
    group.set({ interactive: true, subTargetCheck: true });
    group.setCoords();
    this.#isolation.push(level);
  }

  // Closing an open instance or repeat applies what was edited inside it to its definition or source,
  // as one step, unless `commit` is false (an undo or redo reopening the same groups).
  #popIsolation(commit = true) {
    const level = this.#isolation.at(-1);
    if (!level) return;
    this.finishTextEditing();
    const change = commit && level.group.obfKind !== "group" ? this.#definitionChange(level.group) : null;
    this.#isolation.pop();
    if (change) this.#queueDraft({ documentId: this.#project.metadata.id, target: level.group.obfId!, change });
    // Edited back to what is published: an earlier capture of it that could not be published is void.
    else if (commit && level.group.obfKind !== "group")
      this.#drafts = this.#drafts.filter(item => item === this.#publishing || item.target !== level.group.obfId);
    this.canvas.discardActiveObject();
    level.group.layoutManager.strategy = level.strategy;
    level.group.set({ interactive: level.interactive, subTargetCheck: level.subTargetCheck });
    // A lock changed meanwhile wins over the saved pointer flag.
    for (const { object, evented, selectable } of level.saved)
      object.evented = object.selectable === selectable ? evented : object.selectable;
    level.group.setCoords();
  }

  #exitAllIsolation(): boolean {
    if (!this.#isolation.length) return true;
    while (this.#isolation.length) this.#popIsolation();
    this.canvas.requestRenderAll();
    this.emit();
    return true;
  }

  // ---- Layer tree edits ----

  #siblingsOf(object: FabricObject): FabricObject[] {
    const parent = parentOf(object);
    return parent ? parent.getObjects() : this.canvas.getObjects();
  }

  /**
   * Hides, shows, locks or unlocks objects at any depth in one step. Hiding or locking a group also
   * deselects everything inside it and closes it if it is open.
   */
  setLayerState(ids: readonly string[], field: "visible" | "locked", value: boolean) {
    if (!this.#begin()) return;
    const objects = ids.map(id => this.#find(id)).filter((object): object is ManagedObject => Boolean(object));
    if (!objects.length) return;
    for (const object of objects) {
      if (field === "visible") object.visible = value;
      else object.set({ selectable: !value, evented: !value, lockMovementX: value, lockMovementY: value });
    }
    const blocked = (object: FabricObject) => !effectivelyVisible(object) || effectivelyLocked(object);
    if (this.canvas.getActiveObjects().some(blocked)) this.canvas.discardActiveObject();
    while (this.#isolation.length && blocked(this.#isolatedGroup()!)) this.#popIsolation();
    this.canvas.requestRenderAll();
    this.commit("Change layer");
  }

  /**
   * Moves a layer one place forward ("up") or back ("down") among its siblings, or out of its group
   * ("out", just in front of the group) or into the group just behind it in the list ("in").
   */
  moveLayerBy(id: string, direction: "up" | "down" | "out" | "in") {
    const object = this.#find(id);
    if (!object) return;
    const parent = parentOf(object);
    const siblings = this.#siblingsOf(object);
    const index = siblings.indexOf(object);
    if (direction === "up" || direction === "down") {
      const next = index + (direction === "up" ? 1 : -1);
      if (next < 0 || next >= siblings.length) return;
      this.reparentLayer(id, parent?.obfId ?? null, next);
    } else if (direction === "out") {
      if (!parent) return;
      const grand = parentOf(parent);
      this.reparentLayer(id, grand?.obfId ?? null, this.#siblingsOf(parent).indexOf(parent) + 1);
    } else {
      const target = siblings.slice(0, index).reverse().find(item => (item as ManagedObject).obfKind === "group" && item instanceof Group) as (Group & ManagedObject) | undefined;
      if (target) this.reparentLayer(id, target.obfId ?? null, target.getObjects().length);
    }
  }

  /** Drops a layer above (in front of), below or inside another, as the tree's drop zones do. */
  dropLayer(id: string, targetId: string, zone: "above" | "below" | "inside") {
    const target = this.#find(targetId);
    const object = this.#find(id);
    if (!target || !object || target === object) return;
    if (zone === "inside") {
      if (target.obfKind !== "group" || !(target instanceof Group)) return;
      this.reparentLayer(id, targetId, target.getObjects().filter(item => item !== object).length);
      return;
    }
    const parent = parentOf(target);
    const siblings = this.#siblingsOf(target).filter(item => item !== object);
    const index = siblings.indexOf(target) + (zone === "above" ? 1 : 0);
    this.reparentLayer(id, parent?.obfId ?? null, index);
  }

  /**
   * Moves `id` into `targetId` (null for the page) at `index` (back to front) as one step, keeping
   * where it appears. Cycles, missing objects and out-of-range indices are refused before anything
   * changes; hidden or locked parents cannot receive objects. Export panels that stop being
   * top-level groups leave the export settings in the same step.
   */
  reparentLayer(id: string, targetId: string | null, index: number) {
    if (!this.#begin()) return;
    const project = this.getProject();
    try { checkReparent(project.objects, id, targetId, index); }
    catch (error) { this.#onError(error); return; }
    const object = this.#find(id)!, oldParent = parentOf(object);
    const target = targetId === null ? null : this.#find(targetId) as (Group & ManagedObject) | undefined;
    if (effectivelyLocked(object) || (target && (!effectivelyVisible(target) || effectivelyLocked(target)))) return;
    const oldSiblings = this.#siblingsOf(object);
    if (oldParent === (target ?? null) && oldSiblings.indexOf(object) === index) return;
    this.canvas.discardActiveObject();
    if (this.#isolation.some(level => level.group === object)) this.#exitAllIsolation();
    if (oldParent === (target ?? null)) (target ?? this.canvas).moveObjectTo(object, index);
    else {
      // Leaving a group gives the object its page placement; entering one converts it to that group's plane.
      if (oldParent) oldParent.remove(object); else this.canvas.remove(object);
      if (target) target.insertAt(index, object); else this.canvas.insertAt(index, object);
    }
    object.setCoords();
    if (strokeEligible(object)) object.strokeUniform = identityScale(object);
    else if (object.strokeUniform && !identityAncestors(object)) object.strokeUniform = false;
    this.refreshConnectors();
    this.canvas.requestRenderAll();
    this.commit(targetId === (oldParent?.obfId ?? null) ? "Change stacking order" : "Move to group");
  }

  updateSelection(values: Partial<SelectionSnapshot>) {
    // Inspector edits extend an open undo group instead of ending it.
    if (!this.#gate() || this.#readOnly) return;
    this.finishTextEditing();
    const label: HistoryLabel = values.opacity !== undefined ? "Change opacity"
      : values.name !== undefined ? "Rename"
      : values.angle !== undefined ? "Rotate"
      : values.width !== undefined || values.height !== undefined ? "Resize"
      : values.x !== undefined || values.y !== undefined ? "Move"
      : [values.cropX, values.cropY, values.cropWidth, values.cropHeight].some(value => value !== undefined) ? "Crop image"
      : values.connectorStart !== undefined || values.connectorEnd !== undefined || values.connectorRouting !== undefined ? "Change connector"
      : values.label !== undefined ? "Edit text"
      : "Change style";
    this.#updating = true;
    try { this.#updateSelection(values, label); }
    finally { this.#updating = false; }
  }

  #updateSelection(values: Partial<SelectionSnapshot>, label: HistoryLabel) {
    const previous = this.getProject();
    const numeric =["x", "y", "width", "height", "angle", "opacity", "strokeWidth", "fontSize", "cropX", "cropY", "cropWidth", "cropHeight"] as const;
    if (numeric.some(key => values[key] !== undefined && !Number.isFinite(values[key]))) return;
    if (values.opacity !== undefined && (values.opacity < 0 || values.opacity > 1)) return;
    if (values.name !== undefined && (!values.name.trim() || values.name.length > 10_000)) return;
    if (values.fill != null && !isSafePaint(values.fill)) return;
    if (values.stroke != null && !isSafePaint(values.stroke)) return;
    if (numeric.some(key => values[key] !== undefined && Math.abs(values[key]!) > 1_000_000)) return;
    if (values.fontSize !== undefined && (values.fontSize <= 0 || values.fontSize > 10_000)) return;
    if (values.strokeWidth !== undefined && (values.strokeWidth < 0 || values.strokeWidth > 10_000)) return;
    if (values.adjustment !== undefined && (!Number.isFinite(values.adjustment) || values.adjustment < 0.15 || values.adjustment > 0.85)) return;
    if (values.label !== undefined && values.label.length > 10_000) return;
    if (values.connectorStart !== undefined || values.connectorEnd !== undefined || values.connectorRouting !== undefined) {
      const active = this.canvas.getActiveObject() as ManagedObject | undefined;
      if (!active || active.obfKind !== "connector") return;
      const prior = serializeObject(active);
      if (prior.kind !== "connector") return;
      const next: ConnectorObject = { ...prior,
        start: values.connectorStart !== undefined ? values.connectorStart : prior.start ?? null,
        end: values.connectorEnd !== undefined ? values.connectorEnd : prior.end ?? null,
        routing: values.connectorRouting ?? prior.routing ?? "straight" };
      parseProject({ ...this.#project, objects: this.#project.objects.map(object => object.id === next.id ? next : object) });
      const replacement = makeLineObject(hasLineEnds(next) ? { ...next, ...lineSize(next) } : next);
      const index = this.canvas.getObjects().indexOf(active);
      if (index < 0) return;
      this.canvas.discardActiveObject();
      this.canvas.remove(active);
      this.canvas.insertAt(index, replacement);
      this.canvas.setActiveObject(replacement);
      this.refreshConnectors();
      this.commit(label);
      return;
    }
    if (values.strokeStyle && (values.strokeStyle.dash.length > 6 || values.strokeStyle.dash.some(item => !Number.isFinite(item) || item < 0 || item > 1000) ||
        !Number.isFinite(values.strokeStyle.dashOffset) || values.strokeStyle.dashOffset < 0 || values.strokeStyle.dashOffset > 1000)) return;
    if (values.ends && (!Number.isFinite(values.ends.scale) || values.ends.scale < 0.25 || values.ends.scale > 4)) return;
    if (values.cornerRadius !== undefined && !(Number.isFinite(values.cornerRadius) && values.cornerRadius >= 0 && values.cornerRadius <= 10_000)) return;
    let objects = this.canvas.getActiveObjects();
    if (!objects.length) return;
    const lines = LINE_EDITS.some(key => values[key] !== undefined) ? this.#replaceLines(objects, () => values) : null;
    if (lines) objects = lines.objects;
    if (["cropX", "cropY", "cropWidth", "cropHeight"].some(key => values[key as keyof SelectionSnapshot] !== undefined)) {
      if (objects.length !== 1 || !(objects[0] instanceof FabricImage)) return;
      const image = objects[0];
      const source = this.#project.media.find(candidate => candidate.id === (image as ManagedObject).obfMediaId);
      if (!source) return;
      const cropX = values.cropX ?? image.cropX;
      const cropY = values.cropY ?? image.cropY;
      const cropWidth = values.cropWidth ?? Math.min(image.width, source.width - cropX);
      const cropHeight = values.cropHeight ?? Math.min(image.height, source.height - cropY);
      if (![cropX, cropY, cropWidth, cropHeight].every(Number.isInteger) ||
        cropX < 0 || cropY < 0 || cropWidth < 1 || cropHeight < 1 ||
        cropX + cropWidth > source.width || cropY + cropHeight > source.height) return;
      // Keep the shown width and the pixel aspect, so a new crop is never stretched to the old box.
      const scaleX = image.getScaledWidth() / cropWidth, scaleY = scaleX * image.scaleY / image.scaleX;
      image.set({ cropX, cropY, width: cropWidth, height: cropHeight, scaleX, scaleY });
      // A circle crop follows the new crop size.
      image.clipPath?.set({ scaleX: cropWidth, scaleY: cropHeight });
      image.setCoords();
    }
    for (const object of objects) if (!lines?.replaced.has(object)) this.#applyStyle(object, values);
    let active = this.canvas.getActiveObject();
    if (active) {
      // Each object of a multiple selection turns about its own centre.
      if (values.angle !== undefined) {
        if (objects.length > 1) for (const object of objects) { object.set("angle", values.angle); object.setCoords(); }
        else active.set("angle", values.angle);
      }
      // W and H keep the reference point fixed; a multiple selection scales as a whole, proportionally
      // when proportions are linked.
      if ((values.width ?? 0) > 0 || (values.height ?? 0) > 0) {
        const fixed = this.#referenceOf(active);
        this.#prepareResize(active instanceof ActiveSelection ? active.getObjects() : [active]);
        // A line with ends is rebuilt from its points when the resize ends.
        const line = isLineAssembly(active) && this.#pendingLines.has(active) ? active : null;
        const linked = this.#options.constrainProportions || allManagedObjects(objects).some(object => object.obfStructure);
        const box = this.#boxOf(active);
        let factorX = values.width ? values.width / box.width : 1;
        let factorY = values.height ? values.height / box.height : 1;
        if (linked) { if (values.width) factorY = factorX; else factorX = factorY; }
        if (Number.isFinite(factorX) && Number.isFinite(factorY) && factorX > 0 && factorY > 0) {
          // A line with ends scales as a whole only when its strokes scale with a linked resize; otherwise
          // its stroke and end size stay, and it is stretched below instead.
          if (!line || (linked && this.#options.scaleStrokes)) active.set({ scaleX: active.scaleX * factorX, scaleY: active.scaleY * factorY });
          active.setCoords();
          // The resize is finished here (strokes baked, lines with ends rebuilt, a multiple selection
          // rebuilt around its members), so W, H and the reference point are those of what is saved.
          this.#normalizeStrokes();
          active = this.canvas.getActiveObject() ?? active;
          if (line) {
            // Stretched along the edited axis (both, linked) until its finished box measures the request.
            const page = util.qrDecompose(line.calcTransformMatrix());
            if (values.width) fitLine(line, "x", { x: true, y: linked }, values.width / Math.abs(page.scaleX));
            if (values.height && !(linked && values.width)) fitLine(line, "y", { x: linked, y: true }, values.height / Math.abs(page.scaleY));
          } else if (active instanceof ActiveSelection) {
            this.#fitSelection(fixed, values, linked);
            active = this.canvas.getActiveObject() ?? active;
          }
          active.setCoords();
          this.#placeReference(active, fixed);
        }
      }
      if (values.x !== undefined || values.y !== undefined) {
        const point = this.#referenceOf(active);
        this.#placeReference(active, { x: values.x ?? point.x, y: values.y ?? point.y });
      }
      active.setCoords();
    }
    this.finishModification(previous, label);
  }

  /**
   * Rebuilds the selected lines and connectors with the edited stroke, stroke style or ends, as one
   * line each; other selected objects are returned unchanged. The selection is restored around the
   * rebuilt objects. Returns the selected objects after the change and the rebuilt ones.
   */
  #replaceLines(objects: FabricObject[], valuesFor: (object: ManagedObject) => Partial<SelectionSnapshot>) {
    const lineKind = (object: FabricObject) => ["line", "connector"].includes((object as ManagedObject).obfKind ?? "");
    const replaced = new Set<FabricObject>();
    if (!objects.some(lineKind)) return { objects, replaced };
    const multiple = this.canvas.getActiveObject() instanceof ActiveSelection;
    // Dissolving the selection gives its members their own document coordinates again.
    this.canvas.discardActiveObject();
    const next = objects.map(object => {
      if (!lineKind(object) || !this.canvas.getObjects().includes(object)) return object;
      const values = valuesFor(object as ManagedObject);
      const value = serializeObject(object as ManagedObject) as Extract<ProjectObject, { kind: "line" | "connector" }>;
      if (values.stroke !== undefined) { value.stroke = values.stroke; delete value.strokeRef; }
      if (typeof values.strokeRef === "string") value.strokeRef = values.strokeRef;
      if (values.strokeWidth !== undefined) value.strokeWidth = values.strokeWidth;
      if (values.opacity !== undefined) value.opacity = values.opacity;
      if (values.strokeStyle !== undefined) { if (values.strokeStyle) value.strokeStyle = structuredClone(values.strokeStyle); else delete value.strokeStyle; }
      if (values.ends !== undefined) { if (values.ends) value.ends = structuredClone(values.ends); else delete value.ends; }
      if (values.swapEnds && value.ends) value.ends = { ...value.ends, start: value.ends.end, end: value.ends.start };
      if (typeof values.lineStyleRef === "string") value.lineStyleRef = values.lineStyleRef;
      const replacement = makeLineObject(hasLineEnds(value) ? { ...value, ...lineSize(value) } : value);
      if (strokeEligible(replacement) && identityScale(replacement)) replacement.strokeUniform = true;
      const index = this.canvas.getObjects().indexOf(object);
      this.canvas.remove(object);
      this.canvas.insertAt(index, replacement);
      replaced.add(replacement);
      return replacement;
    });
    if (multiple) this.canvas.setActiveObject(new ActiveSelection(next, { canvas: this.canvas }));
    else if (next[0]) this.canvas.setActiveObject(next[0]);
    this.refreshConnectors();
    return { objects: next, replaced };
  }

  // A multiple selection's box spans its members with their strokes and their lines' ends, which stay
  // constant when strokes do, so scaling the selection does not give the size asked for once its members
  // are finished. The finished resize (scale about the reference point, then finish the members) is
  // repeated with a corrected factor, by the secant method on the total factor, until the finished box
  // measures the request along each edited axis (both, linked). Each factor is checked to be finite and
  // positive before it is applied; a size the members cannot change stops the correction.
  #fitSelection(fixed: { x: number; y: number }, values: Partial<SelectionSnapshot>, linked: boolean) {
    const fits: ["width" | "height", boolean, boolean][] = [];
    if (linked) fits.push([values.width ? "width" : "height", true, true]);
    else {
      if (values.width) fits.push(["width", true, false]);
      if (values.height) fits.push(["height", false, true]);
    }
    for (const [axis, stretchX, stretchY] of fits) {
      const target = (axis === "width" ? values.width : values.height) ?? NaN;
      const measure = () => {
        const selection = this.canvas.getActiveObject();
        return selection instanceof ActiveSelection ? this.#boxOf(selection)[axis] : NaN;
      };
      let total = 1, size = measure(), previous: { total: number; size: number } | null = null;
      for (let step = 0; step < 8 && Number.isFinite(size) && Math.abs(size - target) > 1e-7; step++) {
        if (previous && Math.abs(size - previous.size) <= 1e-9) break;
        const next = previous ? total + (target - size) * (total - previous.total) / (size - previous.size) : total * target / size;
        const factor = next / total, selection = this.canvas.getActiveObject();
        if (!(Number.isFinite(factor) && factor > 0) || !(selection instanceof ActiveSelection)) break;
        this.#prepareResize(selection.getObjects());
        selection.set({ scaleX: selection.scaleX * (stretchX ? factor : 1), scaleY: selection.scaleY * (stretchY ? factor : 1) });
        selection.setCoords();
        this.#placeReference(selection, fixed);
        this.#normalizeStrokes();
        previous = { total, size };
        total = next;
        size = measure();
      }
    }
  }

  // The box that W and H show and set: the object's own geometry at its page scale, without its stroke,
  // exactly as it is saved (a stroke never changes W or H).
  #boxOf(object: FabricObject): { width: number; height: number } {
    const { scaleX, scaleY } = util.qrDecompose(object.calcTransformMatrix());
    return { width: object.width * Math.abs(scaleX), height: object.height * Math.abs(scaleY) };
  }

  // The reference point (preference, default the centre) in document coordinates: that point of the
  // object's own box, without its stroke, carried by its complete transform, so a turned member of an
  // unevenly scaled group keeps the corner it is drawn with. A flip mirrors the content inside the same
  // box, so the points keep naming the box's own sides rather than the mirrored content's.
  #referenceOf(object: FabricObject): { x: number; y: number } {
    const [rx, ry] = REFERENCE_OFFSETS[this.#options.referencePoint];
    const local = new Point(rx * object.width / 2 * (object.flipX ? -1 : 1), ry * object.height / 2 * (object.flipY ? -1 : 1));
    return local.transform(object.calcTransformMatrix());
  }

  #placeReference(object: FabricObject, point: { x: number; y: number }) {
    const current = this.#referenceOf(object);
    this.#shiftOnPage(object, point.x - current.x, point.y - current.y);
  }

  // Applies style fields to one object; recolouring a drawing records the modification in its provenance.
  #applyStyle(object: FabricObject, values: Partial<SelectionSnapshot>) {
    {
      const next: Record<string, unknown> = {};
      if (values.fill !== undefined) next.fill = values.fill;
      if (values.stroke !== undefined) next.stroke = values.stroke;
      if (values.strokeWidth !== undefined)
        next.strokeWidth = values.strokeWidth;
      if (values.opacity !== undefined) next.opacity = values.opacity;
      if (object instanceof FabricImage) {
        if (values.flipX !== undefined) next.flipX = values.flipX;
        if (values.flipY !== undefined) next.flipY = values.flipY;
      }
      if (values.fontFamily !== undefined && object instanceof IText)
        next.fontFamily = values.fontFamily;
      if (values.fontSize !== undefined && object instanceof IText)
        next.fontSize = values.fontSize;
      if (values.textAlign !== undefined && object instanceof IText)
        next.textAlign = values.textAlign;
      object.set(next);
      if (values.name !== undefined)
        (object as ManagedObject).obfName = values.name;
      const managed = object as ManagedObject;
      if (managed.obfKind === "shape" && object instanceof Group && managed.obfShapeId) {
        if (values.label !== undefined) managed.obfLabel = values.label;
        if (values.adjustment !== undefined) managed.obfAdjustment = values.adjustment;
      }
      // A colour edited directly leaves its swatch; a link given with the values (pasted) is kept.
      const extras = managed.obfExtras ??= {};
      if (values.fill !== undefined) delete extras.fillRef;
      if (values.stroke !== undefined) delete extras.strokeRef;
      if (typeof values.fillRef === "string") extras.fillRef = values.fillRef;
      if (typeof values.strokeRef === "string") extras.strokeRef = values.strokeRef;
      if (typeof values.textStyleRef === "string" && managed.obfKind === "text") extras.textStyleRef = values.textStyleRef;
      if (values.strokeStyle !== undefined && (object instanceof Rect || object instanceof Ellipse)) {
        if (values.strokeStyle) extras.strokeStyle = structuredClone(values.strokeStyle); else delete extras.strokeStyle;
        object.set(strokeStyleProps(extras.strokeStyle));
      }
      if (values.cornerRadius !== undefined && object instanceof Rect && managed.obfKind === "rect") {
        if (values.cornerRadius > 0) extras.cornerRadius = values.cornerRadius; else delete extras.cornerRadius;
        object.set({ rx: extras.cornerRadius ?? 0, ry: extras.cornerRadius ?? 0 });
      }
      if ((values.strokeStyle !== undefined || values.cornerRadius !== undefined) && (object instanceof Rect || object instanceof Ellipse) && managed.obfKind)
        object.objectCaching = !drawsDirectly(managed.obfKind, extras);
      if (values.fill !== undefined || values.stroke !== undefined) {
        for (const drawing of allManagedObjects([object]).filter(child => child.obfKind === "svg" && child.obfAssetId)) {
          // Persist each drawing's override when its enclosing figure group is
          // recolored; the group itself does not paint its SVG children.
          if (values.fill !== undefined) { drawing.set("fill", values.fill); delete drawing.obfExtras?.fillRef; }
          if (values.stroke !== undefined) { drawing.set("stroke", values.stroke); delete drawing.obfExtras?.strokeRef; }
          if (typeof values.fillRef === "string") (drawing.obfExtras ??= {}).fillRef = values.fillRef;
          if (typeof values.strokeRef === "string") (drawing.obfExtras ??= {}).strokeRef = values.strokeRef;
          applySvgPaint(drawing, values);
          const asset = this.#project.assets.find(candidate => candidate.id === drawing.obfAssetId);
          if (asset) {
            const note = `Visual style adjusted in ${product.displayName}.`;
            const prior = asset.attribution.modificationNotes ?? "";
            asset.attribution.modified = true;
            asset.attribution.modificationNotes = prior.includes(note) ? prior : [prior, note].filter(Boolean).join(" ");
          }
        }
      }
    }
  }

  // Commits one finished edit (a transform or an inspector change) as the step `label` once plots are
  // prepared; a failed preparation rolls back to `previous`. An undo group ended while this edit was
  // preparing is published when it finishes.
  private finishModification(previous = this.getProject(), label: HistoryLabel = "Edit") {
    this.#normalizeStrokes();
    const generation = ++this.#documentGeneration;
    this.#preparation?.abort();
    const preparation = this.#preparation = new AbortController();
    const staged = this.getProject();
    staged.objects = this.canvas.getObjects().map(object => serializeObject(object as ManagedObject));
    // A preview inside an open undo group keeps the shell interactive: marking it busy would make the
    // inspector inert and take focus from the field being scrubbed. The latest preview supersedes earlier ones.
    this.#suspend = true;
    if (!this.#group) this.#setBusy(true);
    let settled!: () => void;
    const modification = this.#modification = new Promise<void>(resolve => { settled = resolve; });
    void (async () => {
      try {
        await prepareProjectPlots(staged, preparation.signal);
        if (generation !== this.#documentGeneration) return;
        this.refreshShapes(); this.refreshConnectors(); this.#suspend = false; this.commit(label);
      } catch (error) {
        if (generation !== this.#documentGeneration) return;
        // The edit is rejected: `previous`, the accepted figure, is the only authority for what returns.
        this.#project = previous;
        this.#publishedKey = contentKey(previous);
        const selected = this.canvas.getActiveObjects();
        const ids = selected.map(object => (object as ManagedObject).obfId ?? "");
        // A pointer transform or a text session still holds the objects it began on: they are restored in place.
        const held = Boolean(this.#gesture || this.canvas._currentTransform || this.#text);
        this.canvas.discardActiveObject();
        const unrestored = this.#restoreObjects(previous);
        const restored = held ? selected : this.#rebuildSelected(selected, previous);
        // Each object that could not be restored in place must have been built again.
        let valid = unrestored.every(object => selected.includes(object) && !restored.includes(object));
        this.#holdIsolation();
        // The selection the edit was made on is selected again.
        if (restored.length === 1) this.canvas.setActiveObject(restored[0]!);
        else if (restored.length > 1) this.canvas.setActiveObject(new ActiveSelection(restored, { canvas: this.canvas }));
        // The restored canvas is checked before anything is published; one that still does not validate, or
        // could not be restored in place, is rebuilt from the accepted figure by the loader itself.
        if (valid) try { this.refreshShapes(); this.refreshConnectors(); } catch { valid = false; }
        if (valid) { this.#suspend = false; this.emit(); }
        else {
          try { await this.load(previous, null, true); this.#selectIds(ids); }
          catch (failure) { this.#onError(failure); }
        }
        this.#onError(error);
      } finally {
        if (generation === this.#documentGeneration) { this.#suspend = false; if (this.#busy) this.#setBusy(false); }
        if (this.#modification === modification) {
          this.#modification = null;
          const group = this.#group;
          if (group?.closing) {
            this.#group = null;
            if (group.dirty) this.emit(group.label);
          }
        }
        settled();
      }
    })();
  }

  // Puts every object back exactly as the accepted figure holds it, the way loading it builds it, including
  // the geometry a bake folds a scale into (bakeScale, bakeLine): a plain line's end points, an ellipse's
  // radii (which draw it, and which its width and height do not set) and a line's parts are drawn from the
  // accepted values first, and its accepted pose and stored box (which may differ from the box a line's
  // parts measure) are applied after; every cache is then rebuilt. Each object is unsheared and flipped as
  // loading builds it, an image cropped, a text set in its font and a drawing's parts painted as loading paints
  // them. Returns the objects whose line parts or drawing paints cannot be put back so.
  #restoreObjects(accepted: OpenBioFigureProject): FabricObject[] {
    const byId = new Map<string, ProjectObject>();
    const collect = (objects: ProjectObject[]) => objects.forEach(object => { byId.set(object.id, object); if (object.kind === "group") collect(object.children); });
    collect(accepted.objects);
    const unrestored: FabricObject[] = [];
    for (const object of allManagedObjects(this.canvas.getObjects())) {
      const value = byId.get(object.obfId!); if (!value) continue;
      const points = (value.kind === "line" || value.kind === "connector") && !object.obfConnectorPoints ? value.points : null;
      const drawn: FabricObject = object;
      if (points && drawn instanceof Line) drawn.set({ x1: points[0], y1: points[1], x2: points[2], y2: points[3] });
      if (value.kind === "ellipse" && drawn instanceof Ellipse) drawn.set({ rx: value.width / 2, ry: value.height / 2 });
      if (value.kind === "text" && drawn instanceof IText)
        drawn.set({ fontFamily: value.fontFamily, fontSize: value.fontSize, fontWeight: value.fontWeight, textAlign: value.textAlign });
      if (points && isLineAssembly(object)) {
        applyCommon(object, value);
        if (object.getObjects().length !== assemblyParts(object, points).length) unrestored.push(object);
        redrawLineAssembly(object, points);
      }
      applyCommon(object, value);
      object.set({ skewX: 0, skewY: 0, flipX: value.kind === "image" && value.flipX, flipY: value.kind === "image" && value.flipY });
      if (value.kind === "image" && drawn instanceof FabricImage) { drawn.set({ cropX: value.cropX, cropY: value.cropY }); drawn.clipPath?.set({ scaleX: drawn.width, scaleY: drawn.height }); }
      if (drawn instanceof Rect || drawn instanceof Ellipse) drawn.objectCaching = !drawsDirectly(value.kind, extrasOf(value));
      if (value.kind === "svg" && !restorePaints(object, value)) unrestored.push(object);
      if (strokeEligible(object)) object.strokeUniform = identityScale(object);
      if (value.kind === "plot") object.obfPlot = value.plot;
      recache(object);
      object.setCoords();
    }
    return unrestored;
  }

  // Builds each selected rectangle, ellipse, text, line, connector and shape again from the accepted figure, as
  // loading builds it under its accepted ancestors, in the original's place (same ID, parent and index), and
  // returns the selection with the replacements. An object the accepted figure does not hold, one inside a
  // component instance or repeat, and one an open group keeps from the pointer keep their in-place restore.
  #rebuildSelected(selected: FabricObject[], accepted: OpenBioFigureProject): FabricObject[] {
    const values = new Map<string, { value: ProjectObject; parent: LinearTransform }>();
    const collect = (objects: ProjectObject[], parent: LinearTransform) => objects.forEach(value => {
      values.set(value.id, { value, parent });
      if (value.kind === "group") collect(value.children, plotTransform(parent, value).matrix);
    });
    collect(accepted.objects, identityTransform);
    const aside = new Set(this.#isolation.flatMap(level => level.saved.map(item => item.object)));
    return selected.map(object => {
      const found = values.get((object as ManagedObject).obfId ?? "");
      if (!found || aside.has(object) || ancestorsOf(object).some(group => group.obfKind !== "group")) return object;
      const replacement = plainObject(found.value, found.parent);
      if (!replacement || !this.#swap(object, replacement, found.value)) return object;
      // Entering its group may shear or flip it; it takes its stored pose alone, as loading builds it.
      replacement.set({ skewX: 0, skewY: 0, flipX: false, flipY: false });
      replacement.setCoords();
      return replacement;
    });
  }

  // Restoring sets every object's pointer flags from its lock: each open group again keeps everything beside it
  // from the pointer, as #pushIsolation does, its saved flags left as they are for leaving it.
  #holdIsolation() {
    for (const level of this.#isolation) for (const { object } of level.saved) object.evented = false;
  }

  // Selects the objects with these ids, as one object or a multiple selection; ids no longer drawn are skipped.
  #selectIds(ids: string[]) {
    const wanted = new Set(ids);
    const found = allManagedObjects(this.canvas.getObjects()).filter(object => wanted.has(object.obfId ?? ""));
    if (found.length === 1) this.canvas.setActiveObject(found[0]!);
    else if (found.length > 1) this.canvas.setActiveObject(new ActiveSelection(found, { canvas: this.canvas }));
    this.emit();
  }

  private refreshShapes() {
    const staged = this.getProject();
    staged.objects = this.canvas.getObjects().map(object => serializeObject(object as ManagedObject));
    parseProject(pruneRegions(staged));
    for (const object of allManagedObjects(this.canvas.getObjects())) {
      if (object.obfKind === 'plot' && object instanceof Group) {
        const value = serializeObject(object);
        if (value.kind === 'plot') {
          const transform = util.qrDecompose(object.calcTransformMatrix());
          const scene = updatePlotObject(object, value, this.#project.dataSources, this.#project.datasets, Math.abs(transform.scaleX), Math.abs(transform.scaleY), transform.skewX);
          if (!scene.error) value.plot.result = scene.result;
          (object as ManagedObject).obfPlot = value.plot; (object as ManagedObject).obfPlotNotices = scene.notices; (object as ManagedObject).obfPlotError = scene.error;
        }
      }
      if ((object as ManagedObject).obfKind !== "shape" || !(object instanceof Group)) continue;
      const value = serializeObject(object);
      if (value.kind === "shape") updateNativeShape(object, {
        ...value, scaleX:object.scaleX, scaleY:object.scaleY,
      });
    }
  }

  nudgeSelection(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !this.#begin()) return;
    const active = this.canvas.getActiveObject();
    if (!active) return;
    // A member of an isolated group moves along the page axes, whatever the group's rotation or scale.
    const parent = parentOf(active);
    const delta = parent ? new Point(x, y).transform(util.invertTransform(parent.calcTransformMatrix()), true) : new Point(x, y);
    active.set({ left: active.left + delta.x, top: active.top + delta.y });
    active.setCoords();
    this.refreshConnectors();
    this.commit("Move");
  }

  setBackground(color: string) {
    if (!isSafePaint(color)) throw new InputError("invalid_paint", "Choose a supported background color.");
    if (!this.#begin()) return;
    this.canvas.backgroundColor = color;
    this.canvas.requestRenderAll();
    this.commit("Change background");
  }

  // Every visible, unlocked object at the current level: the page, or the open group's members.
  selectAll() {
    this.finishTextEditing();
    const level = this.#isolation.at(-1);
    const objects = (level ? level.group.getObjects() : this.canvas.getObjects())
      .filter(object => (object as ManagedObject).obfId && object.visible && object.evented && !effectivelyLocked(object));
    this.canvas.discardActiveObject();
    if (objects.length === 1) this.canvas.setActiveObject(objects[0]!);
    else if (objects.length > 1) this.canvas.setActiveObject(new ActiveSelection(objects, { canvas: this.canvas }));
    this.canvas.requestRenderAll();
    this.emit();
  }

  deleteSelection() {
    if (!this.#begin()) return;
    const objects = this.canvas.getActiveObjects();
    if (objects.some(object => effectivelyLocked(object))) return;
    this.canvas.discardActiveObject();
    for (const object of objects) {
      const parent = parentOf(object);
      if (parent) parent.remove(object); else this.canvas.remove(object);
    }
    this.refreshConnectors();
    this.commit("Delete");
  }

  setTitle(title: string) {
    if (title.length > 10_000) throw new InputError("text_limit", "The title exceeds the supported text limit.");
    if (!this.#begin()) return;
    this.#project.metadata.title = title || "Untitled figure";
    this.commit("Change title");
  }

  // Copies keep their document placement, so a member of a group pastes where it was seen.
  copy() {
    const objects = this.canvas
      .getActiveObjects()
      .map((item) => serializeObject(item as ManagedObject, true));
    this.#clipboard = objects.length
      ? { figureId: this.#project.metadata.id, objects, fragment: fragmentOf(this.#project, objects) }
      : null;
  }

  async paste() {
    await this.#paste("Paste");
  }

  /** Pastes at the copied place: in front of the whole stack, or just in front of or behind the selection. */
  async pasteInPlace(position: "in-place" | "front" | "behind") {
    await this.#paste(position === "behind" ? "Paste behind" : position === "front" ? "Paste in front" : "Paste in place", position);
  }

  // Copies go into the isolated group when one is open (never into a hidden or locked one), at an
  // offset, or in place in front of everything, in front of the selection or behind it.
  async #paste(label: HistoryLabel, position: "offset" | "in-place" | "front" | "behind" = "offset") {
    const clipboard = this.#clipboard;
    if (!clipboard || !this.#begin()) return;
    const container = this.#isolatedGroup();
    if (container && (!effectivelyVisible(container) || effectivelyLocked(container))) {
      this.#onError(new InputError("target_locked", "Unlock and show the open group before pasting into it."));
      return;
    }
    const anchors = this.canvas.getActiveObjects().filter(object => parentOf(object) === container);
    const generation = this.#documentGeneration;
    // From another figure, what the copies use is merged into this one first, renamed where needed.
    const merged = clipboard.figureId === this.#project.metadata.id ? null : mergeFragment(this.#project, clipboard.fragment);
    const target = merged?.project ?? this.#project;
    const ids = new Map<string, string>();
    const renew = (item: ProjectObject) => {
      const oldId = item.id;
      item.id = newId();
      ids.set(oldId, item.id);
      if (item.kind === "group") item.children.forEach(renew);
      if (item.kind === "repeat") renew(item.source);
    };
    const copies = (merged?.objects ?? clipboard.objects).map(item => {
      const copy = structuredClone(item);
      if (position === "offset") { copy.x += 18; copy.y += 18; }
      renew(copy);
      return copy;
    });
    const remap = (item: ProjectObject) => {
      if (item.kind === "connector") {
        if (item.start && ids.has(item.start.objectId)) item.start.objectId = ids.get(item.start.objectId)!;
        if (item.end && ids.has(item.end.objectId)) item.end.objectId = ids.get(item.end.objectId)!;
      }
      if (item.kind === "group") item.children.forEach(remap);
      if (item.kind === "repeat") remap(item.source);
    };
    copies.forEach(remap);
    const checked = parseProject({...target, objects: [...target.objects, ...copies]});
    const created = await Promise.all(
      copies.map((item) =>
        objectFromProject(item, target.assets, target.media, target.dataSources, target.datasets, identityTransform, target.components),
      ),
    );
    if (generation !== this.#documentGeneration || container !== this.#isolatedGroup()) return;
    if (merged) {
      // The validated copies: artwork as sanitized, with its review status decided for this figure.
      const { assets, media, dataSources, datasets, styles, components } = checked;
      Object.assign(this.#project, { assets, media, dataSources, datasets, styles, components });
    }
    // Copies hold document placement; a group converts them into its own plane as they enter it.
    const siblings = container ? container.getObjects() : this.canvas.getObjects();
    const indices = anchors.map(object => siblings.indexOf(object)).filter(index => index >= 0);
    const index = position === "front" && indices.length ? Math.max(...indices) + 1
      : position === "behind" && indices.length ? Math.min(...indices) : siblings.length;
    this.canvas.discardActiveObject();
    if (container) container.insertAt(index, ...created); else this.canvas.insertAt(index, ...created);
    for (const object of created) object.setCoords();
    this.refreshConnectors();
    const active =
      created.length === 1
        ? created[0]
        : new ActiveSelection(created, { canvas: this.canvas });
    if (active) this.canvas.setActiveObject(active);
    this.canvas.requestRenderAll();
    this.commit(label);
  }

  async duplicate() {
    this.copy();
    await this.#paste("Duplicate");
  }

  group() {
    if (!this.#begin()) return;
    const active = this.canvas.getActiveObject();
    if (!(active instanceof ActiveSelection)) return;
    const objects = active.getObjects();
    // Members of one isolated group are grouped inside it; a new group has identity scale, so constant
    // strokes stay constant, as they render on reopen.
    const container = parentOf(objects[0]!);
    if (objects.some(object => parentOf(object) !== container)) return;
    this.canvas.discardActiveObject();
    if (container) container.remove(...objects); else this.canvas.remove(...objects);
    const group = tag(
      new Group(objects, { originX: "center", originY: "center" }),
      "group",
      "Group",
    );
    if (container) container.add(group); else this.canvas.add(group);
    this.refreshConnectors();
    this.canvas.setActiveObject(group);
    this.canvas.requestRenderAll();
    this.commit("Group");
  }

  ungroup() {
    if (!this.#begin()) return;
    const active = this.canvas.getActiveObject();
    if (
      !(active instanceof Group) ||
      (active as ManagedObject).obfKind !== "group"
    )
      return;
    const children = active.getObjects();
    const container = parentOf(active);
    this.canvas.discardActiveObject();
    if (this.#isolatedGroup() === active) this.#popIsolation();
    active.remove(...children);
    if (container) { const index = container.getObjects().indexOf(active); container.remove(active); container.insertAt(Math.max(0, index), ...children); }
    else { const index = this.canvas.getObjects().indexOf(active); this.canvas.remove(active); this.canvas.insertAt(Math.max(0, index), ...children); }
    for (const child of children) if (strokeEligible(child)) child.strokeUniform = identityScale(child);
    this.refreshConnectors();
    this.canvas.setActiveObject(
      new ActiveSelection(children, { canvas: this.canvas }),
    );
    this.canvas.requestRenderAll();
    this.commit("Ungroup");
  }

  arrange(action: "forward" | "backward" | "front" | "back") {
    if (!this.#begin()) return;
    const object = this.canvas.getActiveObject();
    if (!object) return;
    // A member of an open group is arranged among its own siblings.
    const container = parentOf(object) ?? this.canvas;
    if (action === "forward") container.bringObjectForward(object);
    if (action === "backward") container.sendObjectBackwards(object);
    if (action === "front") container.bringObjectToFront(object);
    if (action === "back") container.sendObjectToBack(object);
    this.canvas.requestRenderAll();
    this.commit("Change stacking order");
  }

  /** Moves a layer one place forward or back among its own siblings, at any depth. */
  moveLayer(id: string, direction: "up" | "down") {
    this.moveLayerBy(id, direction);
  }

  /** Hides or shows, locks or unlocks one layer at any depth. */
  toggleLayer(id: string, field: "visible" | "locked") {
    const object = this.#find(id);
    if (!object) return;
    this.setLayerState([id], field, field === "visible" ? !object.visible : object.selectable);
  }

  // A box for alignment: visual bounds include the stroke; geometric bounds are the transformed shape.
  #box(object: FabricObject, bounds: "visual" | "geometric"): Box {
    if (bounds === "visual") return object.getBoundingRect();
    const { translateX, translateY, scaleX, scaleY, angle } = util.qrDecompose(object.calcTransformMatrix());
    const width = object.width * Math.abs(scaleX), height = object.height * Math.abs(scaleY);
    const radians = util.degreesToRadians(angle);
    const boxWidth = Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians));
    const boxHeight = Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));
    return { left: translateX - boxWidth / 2, top: translateY - boxHeight / 2, width: boxWidth, height: boxHeight };
  }

  // Moves the objects by the offsets; a change below 1e-6 px makes no step.
  #applyOffsets(objects: FabricObject[], offsets: { dx: number; dy: number }[], label: HistoryLabel) {
    if (isNoop(offsets)) return;
    objects.forEach((object, index) => {
      const { dx, dy } = offsets[index]!;
      object.set({ left: object.left + dx, top: object.top + dy });
      object.setCoords();
    });
    this.refreshConnectors();
    this.canvas.requestRenderAll();
    this.commit(label);
  }

  /** Aligns the selection to itself, the page or the key object, which never moves. */
  align(mode: AlignMode, options: { to?: AlignTarget; bounds?: "visual" | "geometric" } = {}) {
    if (!this.#begin()) return;
    const to = options.to ?? "selection", bounds = options.bounds ?? "visual";
    const objects = this.canvas.getActiveObjects();
    if (!objects.length || (to !== "page" && objects.length < 2)) return;
    const boxes = objects.map(object => this.#box(object, bounds));
    const keyIndex = objects.findIndex(object => (object as ManagedObject).obfId === this.#keyId);
    if (to === "key" && keyIndex < 0) return;
    const reference = to === "page" ? { left: 0, top: 0, width: this.#project.document.width, height: this.#project.document.height }
      : to === "key" ? boxes[keyIndex]! : unionBox(boxes);
    this.#applyOffsets(objects, alignOffsets(boxes, mode, reference), "Align");
  }

  /**
   * Distributes centres or gaps equally (three or more objects), or sets a fixed gap between two or
   * more objects, keeping the key object (otherwise the first by position) in place.
   */
  distribute(axis: "horizontal" | "vertical", options: { mode?: DistributeMode; gap?: number } = {}) {
    if (!this.#begin()) return;
    const mode = options.mode ?? "centers";
    const objects = this.canvas.getActiveObjects();
    if (objects.length < (mode === "gap" ? 2 : 3) || (mode === "gap" && !(Number.isFinite(options.gap) && options.gap! >= 0))) return;
    const boxes = objects.map(object => this.#box(object, "visual"));
    const anchor = objects.findIndex(object => (object as ManagedObject).obfId === this.#keyId);
    this.#applyOffsets(objects, distributeOffsets(boxes, axis, mode, { gap: options.gap, anchor: anchor >= 0 ? anchor : undefined }), "Distribute");
  }

  /** Copies the appearance of the first selected object into this editor's style clipboard. */
  copyStyle() {
    const object = this.canvas.getActiveObjects()[0] as ManagedObject | undefined;
    if (object) this.#styleClipboard = appearanceOf(serializeObject(object));
  }

  hasStyle() { return this.#styleClipboard !== null; }

  /** Forgets the copied appearance; called when another figure opens. */
  clearStyleClipboard() { this.#styleClipboard = null; }

  /** Applies the copied appearance's compatible fields to every selected object, in one step. */
  pasteStyle() {
    const copied = this.#styleClipboard;
    if (!copied || !this.#begin()) return;
    const selected = this.canvas.getActiveObjects();
    if (!selected.length || selected.some(object => !object.selectable)) return;
    const previous = this.getProject();
    // A copied link whose style was deleted meanwhile falls back to the copied resolved value.
    const style = resolveAppearance(copied, this.#project.styles);
    const valuesFor = (object: ManagedObject) => compatibleAppearance(style, object.obfKind ?? "rect");
    const { objects, replaced } = this.#replaceLines(selected, valuesFor);
    for (const object of objects) if (!replaced.has(object)) this.#applyStyle(object, valuesFor(object as ManagedObject));
    this.canvas.requestRenderAll();
    this.finishModification(previous, "Paste style");
  }

  resetCrop() {
    const image = this.canvas.getActiveObject() as ManagedObject | undefined;
    const source = this.#project.media.find(candidate => candidate.id === image?.obfMediaId);
    if (image instanceof FabricImage && source) this.updateSelection({ cropX: 0, cropY: 0, cropWidth: source.width, cropHeight: source.height });
  }

  /** Shows the selected image through a circle, or back through its rectangle. */
  toggleRoundCrop(): Promise<boolean> {
    const image = this.canvas.getActiveObject() as (FabricImage & ManagedObject) | undefined;
    if (!(image instanceof FabricImage) || !image?.obfId || effectivelyLocked(image)) return Promise.resolve(false);
    const id = image.obfId!;
    return this.changeDocument(project => {
      const current = objectPath(project.objects, id)?.at(-1);
      if (current?.kind !== "image") return null;
      const { round, ...rest } = current;
      return { project: { ...project, objects: replaceObject(project.objects, id, round ? rest : { ...rest, round: true }) }, label: "Crop image", select: [id] };
    });
  }

  /** A zoom inset of the selected image: a frame on its middle, a magnified copy beside it, and lines joining them. */
  addZoomInset(): Promise<boolean> {
    const image = this.canvas.getActiveObject() as (FabricImage & ManagedObject) | undefined;
    if (!(image instanceof FabricImage) || !image?.obfId) return Promise.resolve(false);
    const id = image.obfId!;
    return this.changeDocument(project => { const change = makeZoomInset(project, id); return { project: change.project, label: "Add object", select: change.ids }; });
  }

  flip(axis: "x" | "y") {
    const image = this.canvas.getActiveObject();
    if (image instanceof FabricImage) this.updateSelection(axis === "x" ? { flipX: !image.flipX } : { flipY: !image.flipY });
  }

  stepFontSize(delta: number) {
    const text = this.canvas.getActiveObjects().find(object => object instanceof IText) as IText | undefined;
    if (text) this.updateSelection({ fontSize: Math.min(240, Math.max(6, text.fontSize + delta)) });
  }

  /** Locks every selected object, or unlocks them when all are locked; locking ends the selection. */
  toggleLock() {
    if (!this.#begin()) return;
    const objects = this.canvas.getActiveObjects();
    if (!objects.length) return;
    const lock = objects.some(object => object.selectable);
    for (const object of objects) object.set({ selectable: !lock, evented: !lock, lockMovementX: lock, lockMovementY: lock });
    if (lock) this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
    this.commit("Change layer");
  }

  /**
   * Replaces the figure with the result of `change` (a style, palette or other document-wide edit
   * computed from the settled project) as one labelled step, keeping the selection. Returns false
   * when the edit was refused or changed nothing.
   */
  async changeDocument(change: (project: OpenBioFigureProject) => { project: OpenBioFigureProject; label: HistoryLabel; select?: string[] } | null): Promise<boolean> {
    if (!this.#begin()) return false;
    await this.settle();
    const result = change(this.getProject());
    if (!result || contentKey(result.project) === this.#publishedKey) return false;
    const ids = new Set(result.select ?? this.canvas.getActiveObjects().map(object => (object as ManagedObject).obfId));
    const next = parseProject({ ...result.project, metadata: { ...result.project.metadata, updatedAt: new Date().toISOString() } });
    await this.load(next, result.label);
    const reselected = this.canvas.getObjects().filter(object => ids.has((object as ManagedObject).obfId) && object.visible && object.selectable);
    if (reselected.length > 1) this.canvas.setActiveObject(new ActiveSelection(reselected, { canvas: this.canvas }));
    else if (reselected[0]) this.canvas.setActiveObject(reselected[0]);
    this.canvas.requestRenderAll();
    this.emit();
    return true;
  }

  // ---- Components and repeats ----

  #selectedTop(): ManagedObject | null {
    const active = this.canvas.getActiveObject() as ManagedObject | undefined;
    return active && !(active instanceof ActiveSelection) && !parentOf(active) && active.obfId && !effectivelyLocked(active) ? active : null;
  }

  /** The selected top-level object becomes a component; an instance takes its place, as one step. */
  makeComponentFromSelection(): Promise<boolean> {
    const active = this.#selectedTop();
    if (!active) return Promise.resolve(false);
    const id = active.obfId!, name = active.obfName ?? "Component";
    return this.changeDocument(project => { const change = makeComponent(project, id, name); return { project: change.project, label: "Make component", select: [change.id] }; });
  }

  /** An instance becomes a plain group, or a repeat its plain copies, with fresh IDs; attachments follow. */
  expandSelection(): Promise<boolean> {
    const active = this.canvas.getActiveObject() as ManagedObject | undefined;
    if (!active || (active.obfKind !== "component" && active.obfKind !== "repeat") || !active.obfId || effectivelyLocked(active)) return Promise.resolve(false);
    const id = active.obfId, label: HistoryLabel = active.obfKind === "component" ? "Detach instance" : "Split into separate objects";
    return this.changeDocument(project => { const change = expandInPlace(project, id); return { project: change.project, label, select: [change.id] }; });
  }

  /** Places an instance of a component in the middle of the page. */
  insertComponent(componentId: string): Promise<boolean> {
    const point = this.center();
    return this.changeDocument(project => { const change = insertInstance(project, componentId, point); return { project: change.project, label: "Insert component", select: [change.id] }; });
  }

  /** Adds a copy of another figure as one group, framed by its page, in the middle of this page. */
  insertFigure(source: OpenBioFigureProject): Promise<boolean> {
    const point = this.center();
    return this.changeDocument(project => { const change = insertFigure(project, source, point); return { project: change.project, label: "Insert figure", select: [change.id] }; });
  }

  /**
   * The selection as a new figure on a page fitted to it, holding copies and only what they use, with
   * a thumbnail of that page drawn from the selection alone. Null when nothing is selected.
   */
  selectionAsFigure(title: string): { project: OpenBioFigureProject; thumbnail: string | null } | null {
    const active = this.canvas.getActiveObject();
    if (!active) return null;
    const selected = this.canvas.getActiveObjects();
    const objects = selected.map(item => serializeObject(item as ManagedObject, true));
    const bounds = active.getBoundingRect();
    const project = figureFromObjects(this.#project, objects, bounds, title);
    const { width, height } = project.document;
    const page = { left: bounds.left + bounds.width / 2 - width / 2, top: bounds.top + bounds.height / 2 - height / 2, width, height };
    return { project, thumbnail: this.#thumbnail(page, selected) };
  }

  /** A small PNG of the page as exported, or null when it does not fit the thumbnail budget. */
  getThumbnail(): string | null {
    const { width, height } = this.#project.document;
    return this.#thumbnail({ left: 0, top: 0, width, height }, null);
  }

  // Draws `box` (document pixels) at most THUMBNAIL_LIMITS.side pixels on its longer edge. With `only`,
  // everything but those objects, what they contain and the groups holding them is hidden meanwhile.
  // Caching is off for this one small render, so no cached drawing is rebuilt at its scale and again
  // at full size afterwards.
  #thumbnail(box: { left: number; top: number; width: number; height: number }, only: FabricObject[] | null): string | null {
    const scale = Math.min(1, THUMBNAIL_LIMITS.side / Math.max(box.width, box.height));
    const hidden: FabricObject[] = [], cached: FabricObject[] = [];
    // A group caches its drawing, so every group around a member shown or hidden draws afresh.
    const show = (object: FabricObject, visible: boolean) => {
      object.set({ visible });
      for (const ancestor of ancestorsOf(object)) ancestor.set({ dirty: true });
    };
    const uncache = (object: FabricObject) => {
      if (object.objectCaching) { object.objectCaching = false; cached.push(object); }
      if (object instanceof Group) object.getObjects().forEach(uncache);
    };
    const wasSuspended = this.#suspend;
    this.#suspend = true;
    this.#capturing = true;
    try {
      this.canvas.getObjects().forEach(uncache);
      if (only) {
        const shown = new Set<FabricObject>();
        const within = (object: FabricObject) => {
          shown.add(object);
          if (object instanceof Group) object.getObjects().forEach(within);
        };
        for (const object of only) { within(object); ancestorsOf(object).forEach(ancestor => shown.add(ancestor)); }
        for (const object of allManagedObjects(this.canvas.getObjects()))
          if (!shown.has(object) && object.visible) { show(object, false); hidden.push(object); }
      }
      const url = this.canvas.toCanvasElement(scale, box).toDataURL("image/png");
      return url.length <= THUMBNAIL_LIMITS.bytes ? url : null;
    } catch {
      return null;
    } finally {
      for (const object of cached) object.objectCaching = true;
      for (const object of hidden) show(object, true);
      this.#capturing = false;
      this.#suspend = wasSuspended;
      if (hidden.length) this.canvas.requestRenderAll();
    }
  }

  /** The selected top-level object becomes the source of a repeat. */
  makeRepeatFromSelection(kind: "linear" | "grid" | "radial"): Promise<boolean> {
    const active = this.#selectedTop();
    if (!active || active.obfKind === "repeat") return Promise.resolve(false);
    const step = Math.max(active.getScaledWidth(), active.getScaledHeight()) + 12;
    const arrangement: RepeatArrangement = kind === "linear" ? { kind, count: 5, spacingX: Math.round(active.getScaledWidth() + 12), spacingY: 0 }
      : kind === "grid" ? { kind, rows: 3, columns: 3, spacingX: Math.round(active.getScaledWidth() + 12), spacingY: Math.round(active.getScaledHeight() + 12) }
      : { kind, count: 8, radius: Math.round(step * 1.5), startAngle: 0, endAngle: 360 };
    const id = active.obfId!;
    return this.changeDocument(project => { const change = makeRepeat(project, id, arrangement); return { project: change.project, label: "Make repeat", select: [change.id] }; });
  }

  /**
   * Sets a literal tint on the selected instance, links it to a palette color, or clears it (null), as
   * one validated step. An unchanged tint records nothing.
   */
  setInstanceTint(tint: { color: string; ref?: string } | null): Promise<boolean> {
    const active = this.canvas.getActiveObject() as ManagedObject | undefined;
    if (!active || active.obfKind !== "component" || !active.obfId || effectivelyLocked(active) || !effectivelyVisible(active)) return Promise.resolve(false);
    const id = active.obfId;
    const label: HistoryLabel = tint === null ? "Clear tint" : tint.ref !== undefined ? "Link tint" : "Change tint";
    return this.changeDocument(project => ({ project: setInstanceTint(project, id, tint).project, label, select: [id] }));
  }

  /**
   * Changes the selected repeat's arrangement. The whole figure is validated first, so a change that
   * would exceed a budget is refused and the previous arrangement, copies and history stay as they were.
   */
  setRepeatArrangement(arrangement: RepeatArrangement): Promise<boolean> {
    const active = this.canvas.getActiveObject() as ManagedObject | undefined;
    if (!active || active.obfKind !== "repeat" || !active.obfId || effectivelyLocked(active)) return Promise.resolve(false);
    const id = active.obfId;
    return this.changeDocument(project => ({ project: updateRepeat(project, id, { arrangement }).project, label: "Change repeat", select: [id] }));
  }

  // What leaving an open instance or repeat changes: the definition every instance draws, or the
  // source every copy draws, taken from the member edited in place. Null when nothing changed.
  #definitionChange(group: Group & ManagedObject): DraftChange | null {
    const first = group.getObjects()[0] as ManagedObject | undefined;
    if (!first || !group.obfId) return null;
    const edited = serializeObject(first), placed = serializeObject(group), id = group.obfId;
    if (group.obfKind === "component" && group.obfComponentId) {
      const componentId = group.obfComponentId, before = this.#project.components.find(item => item.id === componentId);
      if (!before || canonical(before.object) === canonical(edited)) return null;
      const size = { width: group.width, height: group.height };
      return project => {
        const moved = { ...project, objects: replaceObject(project.objects, id, { ...placed, width: size.width, height: size.height }) };
        const change = redefineComponent(moved, componentId, edited, size);
        return { project: change.project, label: `Edit component ({{count}} instances)|${change.affected}` as HistoryLabel, select: [id] };
      };
    }
    if (group.obfKind === "repeat" && group.obfRepeat && canonical(group.obfRepeat.source) !== canonical(edited))
      return project => {
        const moved = { ...project, objects: replaceObject(project.objects, id, { ...placed }) };
        return { project: updateRepeat(moved, id, { source: edited }).project, label: "Edit repeat", select: [id] };
      };
    return null;
  }

  /** Replaces the ruler guides as one step; they snap like object edges and are never exported. */
  setGuides(guides: RulerGuide[], label: HistoryLabel) {
    if (guides.length > 200 || new Set(guides.map(guide => guide.id)).size !== guides.length ||
        guides.some(guide => !/^[a-z0-9][a-z0-9-]{0,63}$/.test(guide.id) || (guide.axis !== "x" && guide.axis !== "y") ||
          !Number.isFinite(guide.position) || Math.abs(guide.position) > 1_000_000)) return;
    if (!this.#begin()) return;
    this.#project.guides = guides.map(guide => ({ id: guide.id, axis: guide.axis, position: Math.round(guide.position * 100) / 100 }));
    this.commit(label);
  }

  setGuidesLocked(locked: boolean) {
    if (!this.#begin()) return;
    this.#project.settings.guidesLocked = locked;
    this.commit(locked ? "Lock guides" : "Unlock guides");
  }

  setDisplayUnit(unit: OpenBioFigureProject["document"]["displayUnit"]) {
    if (!["px", "mm", "cm", "in", "pt"].includes(unit) || !this.#begin()) return;
    this.#project.document.displayUnit = unit;
    this.commit("Change units");
  }

  /** Saves the export rows, scope and panels with the figure; a panel must be a top-level group. */
  setExportSettings(settings: ExportSettings) {
    const panels = new Set(this.#project.objects.filter(object => object.kind === "group").map(object => object.id));
    if (settings.regions.some(id => !panels.has(id))) throw new InputError("missing_region", "An export panel no longer exists as a top-level group.");
    if (!this.#begin()) return;
    const previous = this.#project.document.export;
    this.#project.document.export = structuredClone(settings);
    try { parseProject(this.#project); }
    catch (error) { this.#project.document.export = previous; throw error; }
    this.commit("Change export settings");
  }

  /** While another page writes this figure, the canvas takes no input and nothing is committed. */
  setReadOnly(readOnly: boolean) {
    if (this.#readOnly === readOnly) return;
    if (readOnly) {
      // Open drafts become ordinary edits now, so a handover drain saves them; nothing new can start.
      this.finishTextEditing();
      const transform = this.canvas._currentTransform;
      if (transform?.actionPerformed && !this.#cancelled.has(transform)) this.canvas.endCurrentTransform();
      this.#closeGroup();
      this.#exitAllIsolation();
      this.canvas.discardActiveObject();
    }
    this.#readOnly = readOnly;
    this.canvas.selection = !readOnly;
    this.canvas.skipTargetFind = readOnly;
    this.canvas.requestRenderAll();
    this.emit();
  }

  /** The page, or a top-level group's box in whole document pixels. */
  exportRegion(id: string | null): ExportRegion {
    const { width, height } = this.#project.document;
    if (!id) return { id: null, name: this.#project.metadata.title, left: 0, top: 0, width, height };
    const object = this.canvas.getObjects().find(item => (item as ManagedObject).obfId === id && (item as ManagedObject).obfKind === "group") as ManagedObject | undefined;
    if (!object) throw new InputError("missing_region", "An export panel no longer exists as a top-level group.");
    const box = object.getBoundingRect();
    const left = Math.floor(box.left), top = Math.floor(box.top);
    return { id, name: object.obfName ?? "Panel", left, top,
      width: Math.max(1, Math.ceil(box.left + box.width) - left), height: Math.max(1, Math.ceil(box.top + box.height) - top) };
  }

  /** The figure reduced to a region's own objects and the artwork, images and data they use. */
  regionProject(region: ExportRegion): OpenBioFigureProject {
    return region.id ? regionProject(this.getProject(), region.id) : this.getProject();
  }

  // Renders with only the region's own object tree visible and exported; neighbours that overlap its
  // box are left out. Visibility, export flags and the background are restored whatever happens.
  #renderRegion<T>(region: ExportRegion, transparent: boolean, render: () => T): T {
    const objects = this.canvas.getObjects();
    const saved = objects.map(object => ({ object, visible: object.visible, exclude: object.excludeFromExport }));
    const background = this.canvas.backgroundColor;
    const wasSuspended = this.#suspend;
    this.#suspend = true;
    try {
      if (region.id) for (const object of objects)
        if ((object as ManagedObject).obfId !== region.id) object.set({ visible: false, excludeFromExport: true });
      if (transparent) this.canvas.backgroundColor = "";
      return render();
    } finally {
      for (const { object, visible, exclude } of saved) object.set({ visible, excludeFromExport: exclude });
      this.canvas.backgroundColor = background;
      this.#suspend = wasSuspended;
      this.canvas.requestRenderAll();
    }
  }

  /** SVG of a region in document pixels; the shell gives it its physical size. */
  getRegionSvg(region: ExportRegion, transparent = false): string {
    return this.#renderRegion(region, transparent, () => this.canvas.toSVG({
      viewBox: { x: region.left, y: region.top, width: region.width, height: region.height },
      width: String(region.width), height: String(region.height),
    }));
  }

  /** A raster of a region at `dpi`, exactly `rasterSize` pixels; refused before any canvas is allocated. */
  getRegionRaster(region: ExportRegion, dpi: number, transparent = false): HTMLCanvasElement {
    const size = rasterSize(region.width, region.height, dpi);
    return this.#renderRegion(region, transparent, () => {
      const rendered = this.#capture(() => this.canvas.toCanvasElement(dpi / 96, { left: region.left, top: region.top, width: region.width, height: region.height }));
      if (rendered.width === size.width && rendered.height === size.height) return rendered;
      const exact = rendered.ownerDocument.createElement("canvas");
      exact.width = size.width;
      exact.height = size.height;
      exact.getContext("2d")?.drawImage(rendered, 0, 0, size.width, size.height);
      return exact;
    });
  }

  getSvg() {
    return this.canvas.toSVG();
  }

  getPng(scale: number) {
    assertPngDimensions(this.#project.document.width, this.#project.document.height, scale);
    try {
      return this.#capture(() => this.canvas.toDataURL({ format: "png", multiplier: scale }));
    } finally {
      this.canvas.requestRenderAll();
    }
  }

  // Fabric draws an export through toCanvasElement with the top context removed, and fires the render
  // events meanwhile: the overlay handlers stay out of that render, and the overlay on the top layer is
  // left as drawn until the next render of the canvas redraws it.
  #capture<T>(render: () => T): T {
    const wasCapturing = this.#capturing;
    this.#capturing = true;
    try {
      return render();
    } finally {
      this.#capturing = wasCapturing;
    }
  }
}
