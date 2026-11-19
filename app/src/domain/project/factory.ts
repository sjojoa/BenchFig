import { FORMAT_VERSION, type ExportSettings, type OpenBioFigureProject, type ProjectStyles } from "./schema";
import { product } from "../../product";

export const DOCUMENT_PRESETS = {
  square: { label: "Square", width: 1080, height: 1080 },
  widescreen: { label: "16:9", width: 1600, height: 900 },
  "a4-portrait": { label: "A4 portrait", width: 794, height: 1123 },
  "a4-landscape": { label: "A4 landscape", width: 1123, height: 794 },
  journal: { label: "Journal figure", width: 1200, height: 800 },
} as const;

/**
 * Journal column widths in millimetres; pages are created at the nearest whole CSS pixel (96 per inch).
 * Nature: 89 / 120–136 / 183 mm, page depth 247 mm (nature.com final-submission guide, checked 2026-11-18).
 * Cell Press: 85 / 114 / 174 mm (cell.com figure guidelines). Science is omitted: its own guides disagree.
 */
export const PHYSICAL_PRESETS = {
  "single-column": { label: "Nature single column (89 mm)", widthMm: 89, heightMm: 89 },
  "one-and-half-column": { label: "Nature 1.5 column (120 mm)", widthMm: 120, heightMm: 90 },
  "double-column": { label: "Nature double column (183 mm)", widthMm: 183, heightMm: 120 },
  "cell-single-column": { label: "Cell single column (85 mm)", widthMm: 85, heightMm: 85 },
  "cell-one-and-half-column": { label: "Cell 1.5 column (114 mm)", widthMm: 114, heightMm: 85 },
  "cell-full-width": { label: "Cell full width (174 mm)", widthMm: 174, heightMm: 120 },
} as const;
export type PhysicalPreset = keyof typeof PHYSICAL_PRESETS;
export const millimetresToPixels = (mm: number) => Math.round(mm * 96 / 25.4);

export type DocumentPreset = keyof typeof DOCUMENT_PRESETS | "custom";

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  rows: [{ format: "png", dpi: 300, suffix: "", background: "page" }],
  scope: "figure",
  regions: [],
};

/** The default pathway line styles every figure starts with. */
export function defaultStyles(): ProjectStyles {
  return {
    colors: [],
    text: [],
    lines: [
      { id: "activation", name: "Activation", stroke: "#263238", strokeWidth: 2, ends: { start: "none", end: "arrow", scale: 1 } },
      { id: "inhibition", name: "Inhibition", stroke: "#263238", strokeWidth: 2, ends: { start: "none", end: "bar", scale: 1 } },
      { id: "dashed-interaction", name: "Dashed interaction", stroke: "#263238", strokeWidth: 2,
        strokeStyle: { cap: "butt", join: "miter", dash: [6, 4], dashOffset: 0 }, ends: { start: "none", end: "none", scale: 1 } },
    ],
  };
}

const makeId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `obf-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function createProject(
  preset: DocumentPreset = "journal",
  custom?: { width: number; height: number },
): OpenBioFigureProject {
  const dimensions = preset === "custom" ? custom : DOCUMENT_PRESETS[preset];
  if (!dimensions) throw new Error("Custom document dimensions are required.");
  const now = new Date().toISOString();
  return {
    formatVersion: FORMAT_VERSION,
    metadata: {
      id: makeId(),
      title: "Untitled figure",
      createdAt: now,
      updatedAt: now,
      applicationVersion: product.displayName + " " + product.version,
    },
    document: {
      width: Math.round(dimensions.width),
      height: Math.round(dimensions.height),
      unit: "px",
      background: "#ffffff",
      preset,
      displayUnit: "px",
      export: structuredClone(DEFAULT_EXPORT_SETTINGS),
    },
    objects: [],
    assets: [],
    media: [],
    dataSources: [],
    datasets: [],
    styles: defaultStyles(),
    guides: [],
    settings: { grid: { enabled: false, size: 20, snap: false }, locale: "en", guidesLocked: false },
    components: [],
  };
}
