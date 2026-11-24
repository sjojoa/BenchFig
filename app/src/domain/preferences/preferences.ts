import type { DocumentPreset } from "../project/factory";

export const PREFERENCES_KEY = "openbiofigure:preferences:v2";

export type ThemePreference = "light" | "dark" | "system";
export type DensityPreference = "comfortable" | "compact";
export type StartupPreference = "home" | "reopen";
export type ReferencePoint = "tl" | "t" | "tr" | "l" | "c" | "r" | "bl" | "b" | "br";
export type ProofView = "none" | "deuteranopia" | "protanopia" | "tritanopia";
export type ContextBarMode = "auto" | "pinned" | "hidden";
export const REFERENCE_POINTS: readonly ReferencePoint[] = ["tl", "t", "tr", "l", "c", "r", "bl", "b", "br"];
export const PROOF_VIEWS: readonly ProofView[] = ["none", "deuteranopia", "protanopia", "tritanopia"];

export interface AppPreferences {
  theme: ThemePreference;
  density: DensityPreference;
  reduceMotion: boolean;
  startup: StartupPreference;
  recentProjectCount: number;
  defaultPreset: Exclude<DocumentPreset, "custom">;
  gridSize: number;
  snapToGrid: boolean;
  pngExportScale: 1 | 2 | 3 | 4;
  /** Editor-only settings; none of them is stored in a figure. */
  smartGuides: boolean;
  /** Rulers along the page, from which guides are dragged; the guides themselves belong to the figure. */
  rulers: boolean;
  spacingGuides: boolean;
  measurementLabels: boolean;
  /** Snap distance in screen pixels, 2–12, divided by the zoom on the canvas. */
  snapTolerancePx: number;
  /** Arrow-key nudge in document pixels; Shift multiplies it by ten. */
  nudgeIncrement: number;
  referencePoint: ReferencePoint;
  constrainProportions: boolean;
  scaleStrokes: boolean;
  proofView: ProofView;
  contextBar: ContextBarMode;
  /** Ask before splitting a repeat or brush drawing into separate objects. */
  confirmSplitRepeat: boolean;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: "system",
  density: "comfortable",
  reduceMotion: false,
  startup: "home",
  recentProjectCount: 6,
  defaultPreset: "journal",
  gridSize: 20,
  snapToGrid: false,
  pngExportScale: 2,
  smartGuides: true,
  rulers: false,
  spacingGuides: true,
  measurementLabels: true,
  snapTolerancePx: 4,
  nudgeIncrement: 1,
  referencePoint: "c",
  constrainProportions: true,
  scaleStrokes: false,
  proofView: "none",
  contextBar: "auto",
  confirmSplitRepeat: true,
};

const flag = (value: unknown, fallback: boolean) => typeof value === "boolean" ? value : fallback;
const member = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? value as T : fallback;

const themes = new Set<ThemePreference>(["light", "dark", "system"]);
const densities = new Set<DensityPreference>(["comfortable", "compact"]);
const startupOptions = new Set<StartupPreference>(["home", "reopen"]);
const presets = new Set<AppPreferences["defaultPreset"]>([
  "square",
  "widescreen",
  "a4-portrait",
  "a4-landscape",
  "journal",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function normalizePreferences(value: unknown): AppPreferences {
  if (!isRecord(value)) return { ...DEFAULT_PREFERENCES };
  const theme = themes.has(value.theme as ThemePreference)
    ? (value.theme as ThemePreference)
    : DEFAULT_PREFERENCES.theme;
  const density = densities.has(value.density as DensityPreference)
    ? (value.density as DensityPreference)
    : DEFAULT_PREFERENCES.density;
  const startup = startupOptions.has(value.startup as StartupPreference)
    ? (value.startup as StartupPreference)
    : DEFAULT_PREFERENCES.startup;
  const defaultPreset = presets.has(
    value.defaultPreset as AppPreferences["defaultPreset"],
  )
    ? (value.defaultPreset as AppPreferences["defaultPreset"])
    : DEFAULT_PREFERENCES.defaultPreset;
  const gridSize = Number(value.gridSize);
  const recentProjectCount = Number(value.recentProjectCount);
  const pngExportScale = Number(value.pngExportScale);
  const snapTolerancePx = Number(value.snapTolerancePx);
  const nudgeIncrement = Number(value.nudgeIncrement);

  return {
    theme,
    density,
    reduceMotion: value.reduceMotion === true,
    startup,
    recentProjectCount:
      Number.isInteger(recentProjectCount) &&
      recentProjectCount >= 3 &&
      recentProjectCount <= 8
        ? recentProjectCount
        : DEFAULT_PREFERENCES.recentProjectCount,
    defaultPreset,
    gridSize:
      Number.isInteger(gridSize) && gridSize >= 2 && gridSize <= 200
        ? gridSize
        : DEFAULT_PREFERENCES.gridSize,
    snapToGrid: value.snapToGrid === true,
    pngExportScale: [1, 2, 3, 4].includes(pngExportScale)
      ? (pngExportScale as AppPreferences["pngExportScale"])
      : DEFAULT_PREFERENCES.pngExportScale,
    smartGuides: flag(value.smartGuides, DEFAULT_PREFERENCES.smartGuides),
    rulers: flag(value.rulers, DEFAULT_PREFERENCES.rulers),
    spacingGuides: flag(value.spacingGuides, DEFAULT_PREFERENCES.spacingGuides),
    measurementLabels: flag(value.measurementLabels, DEFAULT_PREFERENCES.measurementLabels),
    snapTolerancePx: Number.isInteger(snapTolerancePx) && snapTolerancePx >= 2 && snapTolerancePx <= 12
      ? snapTolerancePx : DEFAULT_PREFERENCES.snapTolerancePx,
    nudgeIncrement: Number.isFinite(nudgeIncrement) && nudgeIncrement >= 0.1 && nudgeIncrement <= 100
      ? Math.round(nudgeIncrement * 100) / 100 : DEFAULT_PREFERENCES.nudgeIncrement,
    referencePoint: member(value.referencePoint, REFERENCE_POINTS, DEFAULT_PREFERENCES.referencePoint),
    constrainProportions: flag(value.constrainProportions, DEFAULT_PREFERENCES.constrainProportions),
    scaleStrokes: flag(value.scaleStrokes, DEFAULT_PREFERENCES.scaleStrokes),
    proofView: member(value.proofView, PROOF_VIEWS, DEFAULT_PREFERENCES.proofView),
    contextBar: member(value.contextBar, ["auto", "pinned", "hidden"] as const, DEFAULT_PREFERENCES.contextBar),
    confirmSplitRepeat: flag(value.confirmSplitRepeat, DEFAULT_PREFERENCES.confirmSplitRepeat),
  };
}

export function loadPreferences(storage: Storage): AppPreferences {
  try {
    const current = storage.getItem(PREFERENCES_KEY);
    if (current) return normalizePreferences(JSON.parse(current));

    const legacy = storage.getItem("openbiofigure:preferences:v1");
    return legacy
      ? normalizePreferences(JSON.parse(legacy))
      : { ...DEFAULT_PREFERENCES };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(storage: Storage, preferences: AppPreferences) {
  storage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
}

export function applyAppearancePreferences(
  preferences: Pick<AppPreferences, "theme" | "density" | "reduceMotion">,
  root: HTMLElement = document.documentElement,
) {
  if (preferences.theme === "system") delete root.dataset.theme;
  else root.dataset.theme = preferences.theme;
  root.dataset.density = preferences.density;
  root.dataset.reduceMotion = String(preferences.reduceMotion);
}
