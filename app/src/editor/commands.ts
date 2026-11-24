import { z } from "zod";
import type { UiKey } from "../i18n/runtime";
import type { FabricEditor, SelectionSnapshot } from "./FabricEditor";
import { SHAPE_IDS } from "../domain/shapes/registry";
import type { ShapeId } from "../domain/shapes/registry";
import { PATH_BRUSH_KINDS, type PathBrushKind, type ScientificElementKind } from "../domain/scientific/elements";
import type { ContextBarMode, ProofView } from "../domain/preferences/preferences";
import { gelSpecSchema, lineEndsSchema, repeatArrangementSchema, strokeStyleSchema, type GelSpec, type RepeatArrangement } from "../domain/project/schema";

/**
 * A user-visible string: a common.json key, `data:` followed by a data-namespace key, or a key with a
 * `{{count}}` placeholder followed by `|` and the count (a shared style edit and the objects it changed).
 */
export type CommandText = UiKey | `data:${string}` | `${UiKey}|${number}`;

export type CommandGroup = "document" | "edit" | "arrange" | "view" | "create" | "export" | "application";

export const COMMAND_GROUP_LABELS: Record<CommandGroup, UiKey> = {
  document: "Document", edit: "Edit", arrange: "Arrange", view: "View",
  create: "Create", export: "Export", application: "Application",
};

export const COMMAND_REASONS = {
  busy: "Not available while the figure is busy.",
  noSelection: "Select an object first.",
  needsTwo: "Select at least two objects.",
  needsGroup: "Select a group first.",
  needsPlot: "Select a plot first.",
  locked: "Unlock the selection first.",
  nothingToUndo: "Nothing to undo.",
  nothingToRedo: "Nothing to redo.",
  noFigure: "Open a figure first.",
  unknown: "This command is not available.",
  invalid: "The command parameters are invalid.",
  failed: "The command could not be completed.",
  needsThree: "Select at least three objects.",
  needsKey: "Choose a key object first.",
  needsStyle: "Copy a style first.",
  needsImage: "Select an image first.",
  needsText: "Select text first.",
  needsArtwork: "Select artwork first.",
  readOnly: "This figure is being edited in another tab. Choose Edit here to take over.",
  notReadOnly: "This tab already saves this figure.",
  guidesLocked: "Unlock guides first.",
  noGuides: "There are no guides.",
  notIsolated: "No group is open.",
  needsOne: "Select exactly one object.",
  notRepeat: "Expand the repeat first.",
  needsInstance: "Select a component instance first.",
  needsDrawing: "Select one drawing first.",
  needsRepeat: "Select a repeat first.",
} as const satisfies Record<string, UiKey>;

/**
 * A key binding. `mod` is Ctrl, or ⌘ on Apple platforms. `via` names who receives the key: the
 * application keydown handler (default), a press-and-hold handler, the browser paste event, the asset
 * panel's own `/` listener, or the canvas editor (Escape during a drag or a text edit).
 */
export interface Shortcut {
  key: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  params?: Record<string, unknown>;
  via?: "keydown" | "hold" | "paste" | "panel" | "editor";
  whileTyping?: boolean;
}

export interface CommandState {
  view: "home" | "editor" | "settings";
  /** A load, a document switch, editor processing, or a blocking dialog other than the palette and the shortcuts dialog. */
  busy: boolean;
  /** A blocking dialog other than the palette and the shortcuts dialog is open. */
  blockingDialog: boolean;
  selection: Pick<SelectionSnapshot, "count" | "kind" | "locked"> | null;
  canUndo: boolean;
  canRedo: boolean;
  /** A copied appearance is available to paste. */
  hasStyle: boolean;
  /** A key object is set in the current multiple selection. */
  keyObject: boolean;
  /** The figure has ruler guides, and whether they are locked. */
  guides?: boolean;
  guidesLocked?: boolean;
  /** Another tab writes this figure: nothing that changes it may run. */
  readOnly?: boolean;
  /** A group is open for editing its members. */
  isolated?: boolean;
}

/** The shell's own state, from which both the rendered surfaces and every dispatch derive enablement. */
export interface ShellState {
  view: CommandState["view"];
  switching: boolean;
  editorReady: boolean;
  processing: boolean;
  /** Any dialog other than the command palette and the keyboard shortcuts list. */
  blockingDialog: boolean;
}

/**
 * The one definition of busy: a document switch, a blocking dialog, or, in the editor, a load or
 * processing. Menus, toolbar, palette and context bar render from it, and dispatch re-evaluates it
 * from live values.
 */
export function commandStateFrom(shell: ShellState, figure: Omit<CommandState, "view" | "busy" | "blockingDialog">): CommandState {
  return {
    view: shell.view,
    busy: shell.switching || shell.blockingDialog || (shell.view === "editor" && (!shell.editorReady || shell.processing)),
    blockingDialog: shell.blockingDialog,
    ...figure,
  };
}

export type ArrangeAction = Parameters<FabricEditor["arrange"]>[0];
export type PngScale = 1 | 2 | 3 | 4;
export type AlignParams = Parameters<FabricEditor["align"]>;
export type DistributeParams = Parameters<FabricEditor["distribute"]>;
export type SelectionValues = Parameters<FabricEditor["updateSelection"]>[0];

/** The editor operations commands may call; FabricEditor implements them. */
export interface CommandEditor {
  addText(): void;
  addRect(): void;
  addEllipse(): void;
  addArrow(): void;
  addLine(kind?: "line" | "connector"): void;
  addShape(shapeId: ShapeId): Promise<void>;
  addScientificElement(kind: ScientificElementKind): Promise<void>;
  drawBrush(kind: PathBrushKind): void;
  editPathRepeat(mode: "extend" | "erase"): void;
  editPathPoints(): void;
  setPathSmooth(smooth: boolean): Promise<boolean>;
  copy(): void;
  paste(): Promise<void>;
  duplicate(): Promise<void>;
  deleteSelection(): void;
  selectAll(): void;
  group(): void;
  ungroup(): void;
  arrange(action: ArrangeAction): void;
  nudgeSelection(x: number, y: number): void;
  setTitle(title: string): void;
  setBackground(color: string): void;
  cancelGesture(): boolean;
  align(...params: AlignParams): void;
  distribute(...params: DistributeParams): void;
  setKeyObject(id: string | null): void;
  copyStyle(): void;
  pasteStyle(): void;
  pasteInPlace(position: "in-place" | "front" | "behind"): Promise<void>;
  enterSelectedGroup(): boolean;
  exitGroup(all?: boolean): boolean;
  makeComponentFromSelection(): Promise<boolean>;
  expandSelection(): Promise<boolean>;
  insertComponent(id: string): Promise<boolean>;
  makeRepeatFromSelection(kind: "linear" | "grid" | "radial"): Promise<boolean>;
  setRepeatArrangement(arrangement: RepeatArrangement): Promise<boolean>;
  setInstanceTint(tint: { color: string; ref?: string } | null): Promise<boolean>;
  setColorFamily(family: string, color: string | null): Promise<boolean>;
  setGenerator(spec: GelSpec): Promise<boolean>;
  resetCrop(): void;
  toggleRoundCrop(): void;
  addZoomInset(): void;
  flip(axis: "x" | "y"): void;
  stepFontSize(delta: number): void;
  toggleLock(): void;
  updateSelection(values: SelectionValues): void;
}

/** Application operations, supplied by the shell. */
export interface CommandContext {
  editor(): CommandEditor | null;
  newFigure(): unknown;
  openProject(): unknown;
  saveProject(): unknown;
  exportSvg(): unknown;
  exportPng(): unknown;
  copyPng(): unknown;
  exportPdf(): unknown;
  exportCredits(): unknown;
  undo(): unknown;
  redo(): unknown;
  goHome(): unknown;
  openSettings(): unknown;
  fit(): unknown;
  zoomBy(step: number): unknown;
  toggleGrid(): unknown;
  setPngScale(scale: PngScale): unknown;
  setPanning(active: boolean): unknown;
  showAssets(): unknown;
  showLayers(): unknown;
  showLicensing(): unknown;
  openPalette(): unknown;
  openShortcuts(): unknown;
  insertPlot(): unknown;
  importData(): unknown;
  editPlot(): unknown;
  insertImage(): unknown;
  editArtwork(): unknown;
  /** Opens the structure dialog: to edit the selected structure drawing, or to insert a new one. */
  openStructure(): unknown;
  /** Splits the selected repeat into separate objects, asking first unless the user turned that off. */
  splitRepeat(): unknown;
  replaceImage(): unknown;
  openInspector(): unknown;
  /** The nudge distance preference, in document pixels. */
  nudgeStep(): number;
  toggleSmartGuides(): unknown;
  setProofView(mode: ProofView): unknown;
  setContextBar(mode: ContextBarMode): unknown;
  focusContextBar(): unknown;
  openExport(): unknown;
  showStyles(): unknown;
  toggleRulers(): unknown;
  addGuide(axis: "x" | "y"): unknown;
  clearGuides(): unknown;
  toggleGuidesLock(): unknown;
  takeOver(): unknown;
  /** Adds a copy of the saved figure `id` to the open figure. */
  insertFigure(id: string): unknown;
  /** Saves a copy of the selection as a new figure in the Library folder. */
  saveSelectionToLibrary(): unknown;
  /** Saves a copy of the open figure under a new identity, filed in its folder. */
  duplicateFigure(): unknown;
  notify(message: CommandText): unknown;
  onError(error: unknown): unknown;
}

interface CommandSpec<S extends z.ZodType> {
  id: string;
  label: CommandText;
  description?: CommandText;
  group: CommandGroup;
  /** Editor commands need an open figure; application commands also run on Home and in Settings. */
  scope: "app" | "editor";
  keywords?: readonly string[];
  shortcuts?: readonly Shortcut[];
  palette?: boolean;
  params: S;
  /** Also runs during a load, a switch or a blocking dialog (the portable project download). */
  whileBusy?: boolean;
  /** Whether a successful run records one undo step. */
  history: "step" | "none";
  /** Receives the parameters when they are known (at dispatch, or for a surface that names them). */
  enabled?: (state: CommandState, params?: z.infer<S>) => UiKey | null;
  run: (context: CommandContext, params: z.infer<S>) => unknown;
}

export interface EditorCommand {
  readonly id: string;
  readonly label: CommandText;
  readonly description?: CommandText;
  readonly group: CommandGroup;
  readonly scope: "app" | "editor";
  readonly keywords?: readonly string[];
  readonly shortcuts?: readonly Shortcut[];
  readonly palette?: boolean;
  readonly params: z.ZodType;
  readonly whileBusy?: boolean;
  readonly history: "step" | "none";
  readonly enabled?: (state: CommandState, params?: unknown) => UiKey | null;
  readonly run: (context: CommandContext, params: unknown) => unknown;
}

const define = <S extends z.ZodType>(spec: CommandSpec<S>): EditorCommand => spec as unknown as EditorCommand;

const none = z.object({}).strict();
const coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const size = z.number().finite().positive().max(1_000_000);
const paint = z.string().min(1).max(64).nullable();
const attachment = z.object({ objectId: z.string().min(1).max(200), site: z.enum(["center", "top", "right", "bottom", "left"]) }).strict().nullable();
/** Every inspector edit, bounded like the project schema before it reaches the editor. */
export const selectionValues = z.object({
  name: z.string().min(1).max(10_000).optional(),
  x: coordinate.optional(), y: coordinate.optional(), width: size.optional(), height: size.optional(), angle: coordinate.optional(),
  opacity: z.number().min(0).max(1).optional(),
  fill: paint.optional(), stroke: paint.optional(),
  strokeWidth: z.number().finite().min(0).max(10_000).optional(),
  fontFamily: z.enum(["IBM Plex Sans", "STIX Two Text", "IBM Plex Mono"]).optional(),
  fontSize: z.number().finite().positive().max(10_000).optional(),
  textAlign: z.enum(["left", "center", "right", "justify"]).optional(),
  label: z.string().max(10_000).optional(),
  adjustment: z.number().min(0.15).max(0.85).optional(),
  cropX: z.number().int().min(0).max(1_000_000).optional(), cropY: z.number().int().min(0).max(1_000_000).optional(),
  cropWidth: z.number().int().min(1).max(1_000_000).optional(), cropHeight: z.number().int().min(1).max(1_000_000).optional(),
  flipX: z.boolean().optional(), flipY: z.boolean().optional(),
  connectorStart: attachment.optional(), connectorEnd: attachment.optional(),
  connectorRouting: z.enum(["straight", "elbow", "curved"]).optional(),
  strokeStyle: strokeStyleSchema.nullable().optional(),
  ends: lineEndsSchema.nullable().optional(),
  swapEnds: z.literal(true).optional(),
  cornerRadius: z.number().finite().min(0).max(10_000).optional(),
}).strict();
const direction = z.object({ direction: z.enum(["left", "right", "up", "down"]) }).strict();
const scientificKinds = ["cell", "membrane", "dna", "panel", "scale-bar", "activation", "inhibition", "dashed-interaction", "well-plate", "gel"] as const satisfies readonly ScientificElementKind[];

const selected = (state: CommandState): UiKey | null => state.selection ? null : COMMAND_REASONS.noSelection;
const unlocked = (state: CommandState): UiKey | null =>
  !state.selection ? COMMAND_REASONS.noSelection : state.selection.locked ? COMMAND_REASONS.locked : null;

const NUDGE: Record<"left" | "right" | "up" | "down", [number, number]> = {
  left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1],
};
const arrows = (shift: boolean): Shortcut[] => (["left", "right", "up", "down"] as const).map(name => ({
  key: "Arrow" + name[0]!.toUpperCase() + name.slice(1), shift, params: { direction: name },
}));

export const COMMANDS: readonly EditorCommand[] = [
  define({ id: "command-new-figure", label: "New figure", description: "Choose a blank document or scientific template",
    group: "document", scope: "app", keywords: ["document", "template"], palette: true, params: none, history: "none",
    shortcuts: [{ key: "n", mod: true }], run: context => context.newFigure() }),
  define({ id: "command-open-project", label: "Open project", description: "Open a {{product}} project from this device",
    group: "document", scope: "app", keywords: ["file", "load"], palette: true, params: none, history: "none",
    shortcuts: [{ key: "o", mod: true }], run: context => context.openProject() }),
  define({ id: "command-save-project", label: "Save project", group: "document", scope: "editor", params: none,
    history: "none", whileBusy: true, shortcuts: [{ key: "s", mod: true }], run: context => context.saveProject() }),
  define({ id: "command-set-title", label: "Change title", group: "document", scope: "editor", history: "step",
    params: z.object({ title: z.string().max(10_000) }).strict(),
    run: (context, { title }) => context.editor()?.setTitle(title) }),
  define({ id: "command-set-background", label: "Document background", group: "document", scope: "editor", history: "step",
    params: z.object({ color: z.string().regex(/^#[0-9a-fA-F]{6}$/) }).strict(),
    run: (context, { color }) => context.editor()?.setBackground(color) }),
  define({ id: "command-home", label: "Home", group: "document", scope: "editor", params: none, history: "none",
    run: context => context.goHome() }),
  define({ id: "command-duplicate-figure", label: "Duplicate figure", description: "Save an independent copy of this figure in its folder",
    group: "document", scope: "editor", palette: true, keywords: ["copy", "template", "reuse"], params: none, history: "none",
    run: context => context.duplicateFigure() }),
  define({ id: "command-save-to-library", label: "Save selection to Library", description: "Keep a copy of the selection to reuse in other figures",
    group: "document", scope: "editor", palette: true, keywords: ["reuse", "snippet", "part", "figures"], params: none, history: "none",
    enabled: selected, run: context => context.saveSelectionToLibrary() }),
  define({ id: "command-insert-figure", label: "Insert figure", group: "create", scope: "editor", history: "step",
    params: z.object({ id: z.string().min(1).max(128) }).strict(), run: (context, { id }) => context.insertFigure(id) }),

  define({ id: "command-undo", label: "Undo", group: "edit", scope: "editor", palette: true, keywords: ["history", "revert"],
    params: none, history: "none", shortcuts: [{ key: "z", mod: true }],
    enabled: state => state.canUndo ? null : COMMAND_REASONS.nothingToUndo, run: context => context.undo() }),
  define({ id: "command-redo", label: "Redo", group: "edit", scope: "editor", palette: true, keywords: ["history", "repeat"],
    params: none, history: "none", shortcuts: [{ key: "y", mod: true }, { key: "z", mod: true, shift: true }],
    enabled: state => state.canRedo ? null : COMMAND_REASONS.nothingToRedo, run: context => context.redo() }),
  define({ id: "command-cut", label: "Cut", group: "edit", scope: "editor", params: none, history: "step",
    shortcuts: [{ key: "x", mod: true }], enabled: unlocked,
    run: context => { const editor = context.editor(); editor?.copy(); editor?.deleteSelection(); } }),
  define({ id: "command-copy", label: "Copy", group: "edit", scope: "editor", params: none, history: "none",
    shortcuts: [{ key: "c", mod: true }], enabled: selected,
    run: context => { const editor = context.editor(); if (!editor) return; editor.copy(); context.notify("Copied"); } }),
  define({ id: "command-paste", label: "Paste", group: "edit", scope: "editor", params: none, history: "step",
    shortcuts: [{ key: "v", mod: true, via: "paste" }], run: context => context.editor()?.paste() }),
  define({ id: "command-paste-in-place", label: "Paste in place", group: "edit", scope: "editor", palette: true,
    keywords: ["clipboard", "same position"], params: none, history: "step", run: context => context.editor()?.pasteInPlace("in-place") }),
  define({ id: "command-paste-front", label: "Paste in front", description: "Paste in place, just in front of the selection",
    group: "edit", scope: "editor", palette: true, keywords: ["clipboard", "above"], params: none, history: "step",
    run: context => context.editor()?.pasteInPlace("front") }),
  define({ id: "command-paste-behind", label: "Paste behind", description: "Paste in place, just behind the selection",
    group: "edit", scope: "editor", palette: true, keywords: ["clipboard", "below"], params: none, history: "step",
    run: context => context.editor()?.pasteInPlace("behind") }),
  define({ id: "command-duplicate", label: "Duplicate selection", group: "edit", scope: "editor", palette: true,
    keywords: ["copy", "clone"], params: none, history: "step", shortcuts: [{ key: "d", mod: true }], enabled: selected,
    run: context => context.editor()?.duplicate() }),
  define({ id: "command-select-all", label: "Select all", group: "edit", scope: "editor", palette: true,
    keywords: ["everything"], params: none, history: "none", shortcuts: [{ key: "a", mod: true }],
    run: context => context.editor()?.selectAll() }),
  define({ id: "command-delete", label: "Delete selection", group: "edit", scope: "editor", palette: true,
    keywords: ["remove"], params: none, history: "step", shortcuts: [{ key: "Delete" }, { key: "Backspace" }], enabled: unlocked,
    run: context => context.editor()?.deleteSelection() }),
  define({ id: "command-nudge", label: "Nudge selection", group: "edit", scope: "editor", params: direction, history: "step",
    shortcuts: arrows(false), enabled: unlocked,
    run: (context, { direction }) => { const [x, y] = NUDGE[direction], step = context.nudgeStep(); context.editor()?.nudgeSelection(x * step, y * step); } }),
  define({ id: "command-nudge-large", label: "Nudge selection 10 px", group: "edit", scope: "editor", params: direction,
    history: "step", shortcuts: arrows(true), enabled: unlocked,
    run: (context, { direction }) => { const [x, y] = NUDGE[direction], step = context.nudgeStep() * 10; context.editor()?.nudgeSelection(x * step, y * step); } }),
  define({ id: "command-copy-style", label: "Copy style", group: "edit", scope: "editor", palette: true,
    keywords: ["appearance", "format"], params: none, history: "none", enabled: selected,
    run: context => { const editor = context.editor(); if (!editor) return; editor.copyStyle(); context.notify("Style copied"); } }),
  define({ id: "command-paste-style", label: "Paste style", group: "edit", scope: "editor", palette: true,
    keywords: ["appearance", "format"], params: none, history: "step",
    enabled: state => unlocked(state) ?? (state.hasStyle ? null : COMMAND_REASONS.needsStyle),
    run: context => context.editor()?.pasteStyle() }),
  define({ id: "command-update-selection", label: "Edit selection", group: "edit", scope: "editor", history: "step",
    params: selectionValues, enabled: selected, run: (context, values) => context.editor()?.updateSelection(values) }),
  define({ id: "command-toggle-lock", label: "Lock or unlock selection", group: "edit", scope: "editor", params: none,
    history: "step", enabled: selected, run: context => context.editor()?.toggleLock() }),
  define({ id: "command-reset-crop", label: "Reset crop", group: "edit", scope: "editor", params: none, history: "step",
    enabled: state => unlocked(state) ?? (state.selection?.kind === "image" && state.selection.count === 1 ? null : COMMAND_REASONS.needsImage),
    run: context => context.editor()?.resetCrop() }),
  define({ id: "command-round-crop", label: "Circle crop", description: "Show the selected image through a circle, or back through its rectangle",
    group: "edit", scope: "editor", params: none, history: "step", palette: true, keywords: ["crop", "circle", "round", "image"],
    enabled: state => unlocked(state) ?? (state.selection?.kind === "image" && state.selection.count === 1 ? null : COMMAND_REASONS.needsImage),
    run: context => context.editor()?.toggleRoundCrop() }),
  define({ id: "command-zoom-inset", label: "Add zoom inset", description: "Magnify part of the selected image beside it, with lines joining the two",
    group: "create", scope: "editor", params: none, history: "step", palette: true, keywords: ["callout", "inset", "magnify", "zoom", "microscopy"],
    enabled: state => state.selection?.kind === "image" && state.selection.count === 1 ? null : COMMAND_REASONS.needsImage,
    run: context => context.editor()?.addZoomInset() }),
  define({ id: "command-flip", label: "Flip image", group: "edit", scope: "editor", history: "step",
    params: z.object({ axis: z.enum(["x", "y"]) }).strict(),
    enabled: state => unlocked(state) ?? (state.selection?.kind === "image" ? null : COMMAND_REASONS.needsImage),
    run: (context, { axis }) => context.editor()?.flip(axis) }),
  define({ id: "command-replace-image", label: "Replace image", group: "edit", scope: "editor", params: none, history: "none",
    enabled: state => unlocked(state) ?? (state.selection?.kind === "image" && state.selection.count === 1 ? null : COMMAND_REASONS.needsImage),
    run: context => context.replaceImage() }),
  define({ id: "command-edit-artwork", label: "Edit artwork", group: "edit", scope: "editor", params: none, history: "none",
    enabled: state => unlocked(state) ?? (state.selection?.kind === "svg" && state.selection.count === 1 ? null : COMMAND_REASONS.needsArtwork),
    run: context => context.editArtwork() }),
  define({ id: "command-font-size", label: "Change font size", group: "edit", scope: "editor", history: "step",
    params: z.object({ delta: z.number().int().min(-100).max(100).refine(delta => delta !== 0) }).strict(),
    enabled: state => unlocked(state) ?? (state.selection?.kind === "text" ? null : COMMAND_REASONS.needsText),
    run: (context, { delta }) => context.editor()?.stepFontSize(delta) }),
  define({ id: "command-cancel-gesture", label: "Cancel drag or text editing", group: "edit", scope: "editor", params: none,
    history: "none", whileBusy: true, shortcuts: [{ key: "Escape", via: "editor" }],
    run: context => context.editor()?.cancelGesture() }),

  define({ id: "command-group", label: "Group selection", group: "arrange", scope: "editor", palette: true, params: none,
    history: "step", shortcuts: [{ key: "g", mod: true }],
    enabled: state => state.selection && state.selection.count >= 2 ? null : COMMAND_REASONS.needsTwo,
    run: context => context.editor()?.group() }),
  define({ id: "command-enter-group", label: "Edit inside group", description: "Select and edit the members of the selected group",
    group: "arrange", scope: "editor", palette: true, keywords: ["isolate", "nested", "open group"], params: none, history: "none",
    enabled: state => ["group", "component", "repeat"].includes(String(state.selection?.kind)) && state.selection?.count === 1 ? unlocked(state) : COMMAND_REASONS.needsGroup,
    run: context => context.editor()?.enterSelectedGroup() }),
  define({ id: "command-exit-group", label: "Leave group", description: "Return to the enclosing group or the page",
    group: "arrange", scope: "editor", palette: true, keywords: ["isolate", "breadcrumb", "escape"], params: none, history: "none",
    enabled: state => state.isolated ? null : COMMAND_REASONS.notIsolated, run: context => context.editor()?.exitGroup() }),
  define({ id: "command-make-component", label: "Make component", description: "Reuse the selected object as linked instances",
    group: "arrange", scope: "editor", palette: true, keywords: ["symbol", "reuse", "instance", "master"], params: none, history: "step",
    enabled: state => !state.selection ? COMMAND_REASONS.noSelection : state.selection.count !== 1 ? COMMAND_REASONS.needsOne
      : state.selection.kind === "repeat" ? COMMAND_REASONS.notRepeat : unlocked(state),
    run: context => context.editor()?.makeComponentFromSelection() }),
  define({ id: "command-detach-instance", label: "Detach instance", description: "Turn the instance into an independent group",
    group: "arrange", scope: "editor", palette: true, keywords: ["component", "unlink"], params: none, history: "step",
    enabled: state => state.selection?.kind === "component" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsInstance,
    run: context => context.editor()?.expandSelection() }),
  define({ id: "command-set-tint", label: "Change tint", group: "arrange", scope: "editor", history: "step",
    params: z.object({ tint: z.object({ color: z.string().min(1).max(128), ref: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).optional() }).strict().nullable() }).strict(),
    enabled: state => state.selection?.kind === "component" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsInstance,
    run: (context, { tint }) => context.editor()?.setInstanceTint(tint) }),
  define({ id: "command-set-color-family", label: "Recolour part", group: "arrange", scope: "editor", history: "step",
    params: z.object({ family: z.string().regex(/^#[0-9a-f]{6}$/), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable() }).strict(),
    enabled: state => state.selection?.kind === "svg" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsDrawing,
    run: (context, { family, color }) => context.editor()?.setColorFamily(family, color) }),
  define({ id: "command-set-gel", label: "Change gel", group: "arrange", scope: "editor", history: "step",
    params: z.object({ spec: gelSpecSchema }).strict(),
    enabled: state => state.selection?.count === 1 ? unlocked(state) : COMMAND_REASONS.needsDrawing,
    run: (context, { spec }) => context.editor()?.setGenerator(spec) }),
  define({ id: "command-insert-component", label: "Insert component", group: "create", scope: "editor", history: "step",
    params: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/) }).strict(), run: (context, { id }) => context.editor()?.insertComponent(id) }),
  define({ id: "command-make-repeat", label: "Make repeat", description: "Repeat the selected object in a row, a grid or a circle",
    group: "arrange", scope: "editor", keywords: ["array", "copies", "grid", "radial", "linear"], history: "step",
    params: z.object({ kind: z.enum(["linear", "grid", "radial"]) }).strict(),
    enabled: state => !state.selection ? COMMAND_REASONS.noSelection : state.selection.count !== 1 ? COMMAND_REASONS.needsOne
      : state.selection.kind === "repeat" ? COMMAND_REASONS.notRepeat : unlocked(state),
    run: (context, { kind }) => context.editor()?.makeRepeatFromSelection(kind) }),
  define({ id: "command-set-repeat", label: "Change repeat", group: "arrange", scope: "editor", history: "step", params: repeatArrangementSchema,
    enabled: state => state.selection?.kind === "repeat" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsRepeat,
    run: (context, arrangement) => context.editor()?.setRepeatArrangement(arrangement) }),
  define({ id: "command-expand-repeat", label: "Split into separate objects", description: "Turn the copies into independent objects",
    group: "arrange", scope: "editor", palette: true, keywords: ["array", "copies", "expand", "explode"], params: none, history: "step",
    enabled: state => state.selection?.kind === "repeat" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsRepeat,
    run: context => context.splitRepeat() }),
  define({ id: "command-ungroup", label: "Ungroup selection", group: "arrange", scope: "editor", palette: true, params: none,
    history: "step", shortcuts: [{ key: "g", mod: true, shift: true }],
    enabled: state => state.selection?.kind === "group" ? null : COMMAND_REASONS.needsGroup,
    run: context => context.editor()?.ungroup() }),
  define({ id: "command-arrange", label: "Arrange", group: "arrange", scope: "editor", history: "step", enabled: unlocked,
    params: z.object({ action: z.enum(["front", "forward", "backward", "back"]) }).strict(),
    run: (context, { action }) => context.editor()?.arrange(action) }),
  define({ id: "command-align", label: "Align objects", group: "arrange", scope: "editor", history: "step",
    params: z.object({ mode: z.enum(["left", "center", "right", "top", "middle", "bottom"]),
      to: z.enum(["selection", "page", "key"]).default("selection"), bounds: z.enum(["visual", "geometric"]).default("visual") }).strict(),
    enabled: (state, params) => !state.selection ? COMMAND_REASONS.noSelection
      : (params?.to ?? "selection") === "selection" && state.selection.count < 2 ? COMMAND_REASONS.needsTwo
      : params?.to === "key" && !state.keyObject ? COMMAND_REASONS.needsKey : null,
    run: (context, { mode, to, bounds }) => context.editor()?.align(mode, { to, bounds }) }),
  define({ id: "command-distribute", label: "Distribute objects", group: "arrange", scope: "editor", history: "step",
    params: z.object({ axis: z.enum(["horizontal", "vertical"]), mode: z.enum(["centers", "edges", "gap"]).default("centers"),
      gap: z.number().finite().min(0).max(100_000).optional() }).strict().refine(params => params.mode !== "gap" || params.gap !== undefined),
    enabled: (state, params) => !state.selection ? COMMAND_REASONS.noSelection
      : params?.mode === "gap" ? (state.selection.count < 2 ? COMMAND_REASONS.needsTwo : null)
      : state.selection.count < 3 ? COMMAND_REASONS.needsThree : null,
    run: (context, { axis, mode, gap }) => context.editor()?.distribute(axis, { mode, gap }) }),
  define({ id: "command-set-key-object", label: "Set key object", group: "arrange", scope: "editor", history: "none",
    params: z.object({ id: z.string().min(1).max(200).nullable() }).strict(),
    enabled: (state, params) => params?.id === null ? null : state.selection && state.selection.count >= 2 ? null : COMMAND_REASONS.needsTwo,
    run: (context, { id }) => context.editor()?.setKeyObject(id) }),

  define({ id: "command-add-text", label: "Add text", description: "Place an editable text label on the figure",
    group: "create", scope: "editor", keywords: ["label", "caption", "type"], palette: true, params: none, history: "step",
    run: context => context.editor()?.addText() }),
  define({ id: "command-add-rectangle", label: "Add rectangle", group: "create", scope: "editor", params: none, palette: true,
    keywords: ["shape", "box", "square"], history: "step", run: context => context.editor()?.addRect() }),
  define({ id: "command-add-ellipse", label: "Add ellipse", group: "create", scope: "editor", params: none, palette: true,
    keywords: ["shape", "circle", "oval"], history: "step", run: context => context.editor()?.addEllipse() }),
  define({ id: "command-add-arrow", label: "Add arrow", description: "Place a directional arrow on the figure",
    group: "create", scope: "editor", keywords: ["connector", "direction", "flow"], palette: true, params: none,
    history: "step", run: context => context.editor()?.addArrow() }),
  define({ id: "command-add-line", label: "Add line", group: "create", scope: "editor", params: none, history: "step", palette: true,
    keywords: ["stroke", "rule"], run: context => context.editor()?.addLine() }),
  define({ id: "command-add-connector", label: "Add connector", group: "create", scope: "editor", params: none, palette: true,
    keywords: ["link", "attach"], history: "step", run: context => context.editor()?.addLine("connector") }),
  define({ id: "command-add-shape", label: "Insert shape", group: "create", scope: "editor", history: "step",
    params: z.object({ shapeId: z.enum(SHAPE_IDS) }).strict(),
    run: (context, { shapeId }) => context.editor()?.addShape(shapeId) }),
  define({ id: "command-add-panel", label: "Add figure panel", description: "Insert an editable labelled publication panel",
    group: "create", scope: "editor", keywords: ["layout", "scientific", "letter"], palette: true, params: none,
    history: "step", run: context => context.editor()?.addScientificElement("panel") }),
  define({ id: "command-add-scientific", label: "Add scientific element", group: "create", scope: "editor", history: "step",
    params: z.object({ kind: z.enum(scientificKinds) }).strict(),
    run: (context, { kind }) => context.editor()?.addScientificElement(kind) }),
  define({ id: "command-structure", label: "Protein structure", description: "Draw a protein or DNA structure from the PDB or a local file",
    group: "create", scope: "editor", keywords: ["pdb", "protein", "structure", "rcsb", "molecule", "cartoon", "ribbon", "cif", "scientific"], palette: true,
    params: none, history: "none", run: context => context.openStructure() }),
  define({ id: "command-draw-brush", label: "Draw with brush", description: "Draw a membrane, DNA, filament or cell layer along a freehand stroke",
    group: "create", scope: "editor", keywords: ["brush", "bilayer", "lipid", "membrane", "dna", "actin", "microtubule", "epithelium", "freehand", "scientific"], palette: true,
    params: z.object({ brush: z.enum(PATH_BRUSH_KINDS as [PathBrushKind, ...PathBrushKind[]]).default("membrane") }).strict(),
    history: "none", run: (context, { brush }) => context.editor()?.drawBrush(brush) }),
  define({ id: "command-extend-path", label: "Extend", description: "Draw from either end of the selected brush drawing to lengthen it",
    group: "arrange", scope: "editor", keywords: ["brush", "lengthen", "membrane"], palette: true, params: none, history: "none",
    enabled: state => state.selection?.kind === "repeat" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsRepeat,
    run: context => context.editor()?.editPathRepeat("extend") }),
  define({ id: "command-erase-path", label: "Erase parts", description: "Drag over the selected brush drawing to remove parts of it",
    group: "arrange", scope: "editor", keywords: ["brush", "shorten", "gap", "membrane", "delete"], palette: true, params: none, history: "none",
    enabled: state => state.selection?.kind === "repeat" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsRepeat,
    run: context => context.editor()?.editPathRepeat("erase") }),
  define({ id: "command-edit-path-points", label: "Edit points", description: "Drag a bend point to reshape the selected brush drawing; click its curve to add a point; Delete removes the selected point",
    group: "arrange", scope: "editor", keywords: ["brush", "bend", "node", "membrane", "reshape", "curve"], palette: true, params: none, history: "none",
    enabled: state => state.selection?.kind === "repeat" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsRepeat,
    run: context => context.editor()?.editPathPoints() }),
  define({ id: "command-path-smooth", label: "Smooth curve", description: "Bend the drawing through its points instead of joining them with straight lines",
    group: "arrange", scope: "editor", keywords: ["brush", "curve", "membrane", "corner"], params: z.object({ smooth: z.boolean() }).strict(), history: "none",
    enabled: state => state.selection?.kind === "repeat" && state.selection.count === 1 ? unlocked(state) : COMMAND_REASONS.needsRepeat,
    run: (context, { smooth }) => context.editor()?.setPathSmooth(smooth) }),
  define({ id: "command-insert-image", label: "Insert image", group: "create", scope: "editor", params: none,
    history: "none", run: context => context.insertImage() }),
  define({ id: "command-create-chart", label: "data:createPlot", description: "data:dataNote", group: "create",
    scope: "editor", keywords: ["graph", "data", "bar", "line"], palette: true, params: none, history: "none",
    run: context => context.insertPlot() }),
  define({ id: "command-import-data", label: "data:importData", description: "data:dataNote", group: "create",
    scope: "editor", keywords: ["csv", "tsv", "spreadsheet"], palette: true, params: none, history: "none",
    run: context => context.importData() }),
  define({ id: "command-edit-plot", label: "data:editPlot", description: "data:plotSettings", group: "create",
    scope: "editor", keywords: ["statistics", "graph"], palette: true, params: none, history: "none",
    enabled: state => state.selection?.kind === "plot" ? null : COMMAND_REASONS.needsPlot,
    run: context => context.editPlot() }),

  define({ id: "command-search-assets", label: "Search scientific assets", description: "Move focus to the scientific asset panel",
    group: "view", scope: "editor", keywords: ["library", "cell", "icon", "bioicons"], palette: true, params: none,
    history: "none", shortcuts: [{ key: "/", via: "panel" }], run: context => context.showAssets() }),
  define({ id: "command-open-layers", label: "Open layers", description: "Inspect and reorder figure objects",
    group: "view", scope: "editor", keywords: ["objects", "stack", "groups"], palette: true, params: none,
    history: "none", run: context => context.showLayers() }),
  define({ id: "command-publication-check", label: "Open license and credits",
    description: "See each drawing's license and any credit it requires", group: "view", scope: "editor",
    keywords: ["license", "provenance", "attribution", "credit"], palette: true, params: none, history: "none",
    run: context => context.showLicensing() }),
  define({ id: "command-fit", label: "Fit figure to screen", description: "Center the complete page in the workspace",
    group: "view", scope: "editor", keywords: ["zoom", "canvas", "page"], palette: true, params: none, history: "none",
    shortcuts: [{ key: "0" }], run: context => context.fit() }),
  define({ id: "command-zoom-in", label: "Zoom in", group: "view", scope: "editor", params: none, history: "none",
    run: context => context.zoomBy(0.1) }),
  define({ id: "command-zoom-out", label: "Zoom out", group: "view", scope: "editor", params: none, history: "none",
    run: context => context.zoomBy(-0.1) }),
  define({ id: "command-toggle-grid", label: "Show grid", group: "view", scope: "editor", params: none, history: "none",
    run: context => context.toggleGrid() }),
  define({ id: "command-toggle-smart-guides", label: "Smart guides", group: "view", scope: "editor", palette: true,
    keywords: ["snap", "align", "spacing"], params: none, history: "none", run: context => context.toggleSmartGuides() }),
  define({ id: "command-proof-view", label: "Color vision proof", group: "view", scope: "editor", history: "none",
    params: z.object({ mode: z.enum(["none", "deuteranopia", "protanopia", "tritanopia"]) }).strict(),
    run: (context, { mode }) => context.setProofView(mode) }),
  define({ id: "command-context-bar", label: "Context bar", group: "view", scope: "editor", history: "none",
    params: z.object({ mode: z.enum(["auto", "pinned", "hidden"]) }).strict(), run: (context, { mode }) => context.setContextBar(mode) }),
  define({ id: "command-focus-context-bar", label: "Focus selection actions", group: "view", scope: "editor", params: none,
    history: "none", shortcuts: [{ key: ".", mod: true }], enabled: selected, run: context => context.focusContextBar() }),
  define({ id: "command-open-inspector", label: "Open inspector", group: "view", scope: "editor", params: none,
    history: "none", run: context => context.openInspector() }),
  define({ id: "command-open-styles", label: "Open styles", description: "Shared colors, text styles and line styles",
    group: "view", scope: "editor", keywords: ["palette", "swatch", "color", "activation", "inhibition"], palette: true,
    params: none, history: "none", run: context => context.showStyles() }),
  define({ id: "command-add-interaction", label: "Add pathway interaction", group: "create", scope: "editor",
    keywords: ["activation", "inhibition", "dashed", "arrow", "pathway"], history: "step",
    params: z.object({ kind: z.enum(["activation", "inhibition", "dashed-interaction"]) }).strict(),
    run: (context, { kind }) => context.editor()?.addScientificElement(kind) }),
  define({ id: "command-toggle-rulers", label: "Show rulers", group: "view", scope: "editor", palette: true,
    keywords: ["guides", "measure", "units"], params: none, history: "none", run: context => context.toggleRulers() }),
  define({ id: "command-add-guide", label: "Add guide", group: "view", scope: "editor", keywords: ["ruler", "snap"],
    params: z.object({ axis: z.enum(["x", "y"]) }).strict(), history: "step",
    enabled: state => state.guidesLocked ? COMMAND_REASONS.guidesLocked : null, run: (context, { axis }) => context.addGuide(axis) }),
  define({ id: "command-lock-guides", label: "Lock guides", group: "view", scope: "editor", palette: true, keywords: ["ruler"],
    params: none, history: "step", run: context => context.toggleGuidesLock() }),
  define({ id: "command-clear-guides", label: "Clear guides", group: "view", scope: "editor", palette: true, keywords: ["ruler", "remove"],
    params: none, history: "step",
    enabled: state => state.guidesLocked ? COMMAND_REASONS.guidesLocked : state.guides ? null : COMMAND_REASONS.noGuides,
    run: context => context.clearGuides() }),
  define({ id: "command-take-over", label: "Edit here", description: "Make this tab the one that saves this figure",
    group: "application", scope: "editor", keywords: ["read-only", "tab", "lock"], palette: true, params: none, history: "none",
    enabled: state => state.readOnly ? null : COMMAND_REASONS.notReadOnly, run: context => context.takeOver() }),
  // A view mode only, so releasing the key always ends it.
  define({ id: "command-pan", label: "Pan canvas", group: "view", scope: "editor", history: "none", whileBusy: true,
    params: z.object({ active: z.boolean() }).strict(), shortcuts: [{ key: " ", via: "hold", params: { active: true } }],
    run: (context, { active }) => context.setPanning(active) }),

  define({ id: "command-export-svg", label: "Export SVG", description: "Download an editable vector figure",
    group: "export", scope: "editor", keywords: ["vector", "publication", "download"], palette: true, params: none,
    history: "none", run: context => context.exportSvg() }),
  define({ id: "command-export-png", label: "Export PNG", description: "Download a {{scale}}× raster figure",
    group: "export", scope: "editor", keywords: ["image", "raster", "download"], palette: true, params: none,
    history: "none", run: context => context.exportPng() }),
  define({ id: "command-copy-png", label: "Copy as PNG", description: "Copy the figure to the clipboard as a {{scale}}× image",
    group: "export", scope: "editor", keywords: ["clipboard", "image", "screenshot", "paste"], palette: true, params: none,
    history: "none", run: context => context.copyPng() }),
  define({ id: "command-export-pdf", label: "Export PDF…", group: "export", scope: "editor", params: none,
    history: "none", run: context => context.exportPdf() }),
  define({ id: "command-export-credits", label: "Export figure with credits…", group: "export", scope: "editor",
    params: none, history: "none", run: context => context.exportCredits() }),
  define({ id: "command-export-dialog", label: "Export…", description: "Physical size, resolution, panels and preflight",
    group: "export", scope: "editor", keywords: ["dpi", "millimetre", "panel", "journal", "preflight"], palette: true,
    shortcuts: [{ key: "e", mod: true, shift: true }], params: none, history: "none", run: context => context.openExport() }),
  define({ id: "command-set-png-scale", label: "PNG export scale", group: "export", scope: "editor", history: "none",
    params: z.object({ scale: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }).strict(),
    run: (context, { scale }) => context.setPngScale(scale) }),

  define({ id: "command-quick-actions", label: "Quick actions", group: "application", scope: "app", params: none,
    history: "none", shortcuts: [{ key: "k", mod: true, whileTyping: true }], run: context => context.openPalette() }),
  define({ id: "command-shortcuts", label: "Keyboard shortcuts", group: "application", scope: "app", params: none,
    history: "none", whileBusy: true, shortcuts: [{ key: "?" }],
    enabled: state => state.blockingDialog ? COMMAND_REASONS.busy : null, run: context => context.openShortcuts() }),
  define({ id: "command-settings", label: "Open Settings", description: "Adjust appearance, editor, files, and privacy",
    group: "application", scope: "app", keywords: ["preferences", "theme", "grid", "offline"], palette: true,
    params: none, history: "none", run: context => context.openSettings() }),
];

const commandsById = new Map(COMMANDS.map(command => [command.id, command]));

export function findCommand(id: string): EditorCommand | undefined {
  return commandsById.get(id);
}

/**
 * Why `command` cannot run in `state`, or null when it can. Every surface shows this same reason;
 * `params` are validated first and ignored when they do not fit the command's schema.
 */
// Commands without their own undo step that still change the figure, through a dialog or a file.
const READ_ONLY_REFUSED = new Set(["command-insert-image", "command-create-chart", "command-import-data", "command-edit-plot",
  "command-replace-image", "command-edit-artwork", "command-structure", "command-set-title", "command-enter-group"]);

export function commandReason(command: EditorCommand, state: CommandState, params?: unknown): UiKey | null {
  if (command.scope === "editor" && state.view !== "editor") return COMMAND_REASONS.noFigure;
  if (state.busy && !command.whileBusy) return COMMAND_REASONS.busy;
  if (state.readOnly && command.scope === "editor" && (command.history === "step" || READ_ONLY_REFUSED.has(command.id))) return COMMAND_REASONS.readOnly;
  const parsed = params === undefined ? undefined : command.params.safeParse(params);
  return command.enabled?.(state, parsed?.success ? parsed.data : undefined) ?? null;
}

export type CommandOutcome = { ok: true } | { ok: false; reason: UiKey };

/** What menus and toolbars need from the registry: the live translated reason, the shortcut text, and dispatch. */
export interface CommandSurface {
  reason(id: string, params?: Record<string, unknown>): string | null;
  shortcut(id: string): string | undefined;
  run(id: string, params?: Record<string, unknown>): void;
}

function report(context: CommandContext, error: unknown) {
  try { context.onError(error); } catch { /* A failing error reporter must not throw out of the command layer. */ }
}

/**
 * The single entry point for every command. Unknown IDs and parameters that fail the command's strict
 * schema are refused before anything runs; enablement is evaluated against `state` at dispatch time;
 * synchronous throws and asynchronous rejections are reported to the context, never rethrown.
 */
export function executeCommand(id: unknown, params: unknown, state: CommandState, context: CommandContext): CommandOutcome {
  try {
    const command = typeof id === "string" ? commandsById.get(id) : undefined;
    if (!command) return { ok: false, reason: COMMAND_REASONS.unknown };
    const parsed = command.params.safeParse(params === undefined ? {} : params);
    if (!parsed.success) return { ok: false, reason: COMMAND_REASONS.invalid };
    const reason = commandReason(command, state, parsed.data);
    if (reason) return { ok: false, reason };
    const result = command.run(context, parsed.data);
    if (result && typeof (result as PromiseLike<unknown>).then === "function")
      (result as PromiseLike<unknown>).then(undefined, (error: unknown) => report(context, error));
    return { ok: true };
  } catch (error) {
    report(context, error);
    return { ok: false, reason: COMMAND_REASONS.failed };
  }
}

const SYMBOL_KEYS = new Set(["?", "/"]);

type KeyInput = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

export function matchesShortcut(shortcut: Shortcut, event: KeyInput): boolean {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key !== shortcut.key) return false;
  if (Boolean(shortcut.mod) !== (event.ctrlKey || event.metaKey) || Boolean(shortcut.alt) !== event.altKey) return false;
  // Symbols such as `?` already imply Shift on the layouts that need it.
  return SYMBOL_KEYS.has(shortcut.key) || Boolean(shortcut.shift) === event.shiftKey;
}

/** The command bound to a key press handled by the application keydown handler, if any. */
export function findShortcut(event: KeyInput, typing: boolean): { command: EditorCommand; shortcut: Shortcut } | null {
  for (const command of COMMANDS)
    for (const shortcut of command.shortcuts ?? []) {
      const via = shortcut.via ?? "keydown";
      if ((via !== "keydown" && via !== "hold") || (typing && !shortcut.whileTyping)) continue;
      if (matchesShortcut(shortcut, event)) return { command, shortcut };
    }
  return null;
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
  " ": "Space", Delete: "Delete", Backspace: "Backspace", Escape: "Esc",
};

export function isApplePlatform(): boolean {
  const navigatorValue = (globalThis as { navigator?: { platform?: string; userAgent?: string } }).navigator;
  return /Mac|iPhone|iPad|iPod/.test(navigatorValue?.platform || navigatorValue?.userAgent || "");
}

/** The key caps of a binding, for the platform: Ctrl/Shift/Alt elsewhere, ⌘/⇧/⌥ on Apple platforms. */
export function shortcutKeys(shortcut: Shortcut, apple = isApplePlatform()): string[] {
  const keys: string[] = [];
  if (shortcut.mod) keys.push(apple ? "⌘" : "Ctrl");
  if (shortcut.shift) keys.push(apple ? "⇧" : "Shift");
  if (shortcut.alt) keys.push(apple ? "⌥" : "Alt");
  keys.push(KEY_NAMES[shortcut.key] ?? shortcut.key.toUpperCase());
  return keys;
}

export function formatShortcut(shortcut: Shortcut, apple = isApplePlatform()): string {
  return shortcutKeys(shortcut, apple).join(apple ? "" : "+");
}
