import { createProject, DEFAULT_EXPORT_SETTINGS, defaultStyles } from "./factory";
import { z } from "zod";
import { InputError, preflightValue } from "../security/input";
import { legacyArrowToLine } from "../geometry/lineGeometry";
import {
  FORMAT_VERSION,
  parseProject,
  version3ProjectSchema,
  version4ProjectSchema,
  version5ProjectSchema,
  type OpenBioFigureProject,
  type ProjectObject,
  type Version4Project,
  type Version5Project,
} from "./schema";

const legacySchema = z.object({
  formatVersion: z.union([z.literal(0), z.literal("0.1.0")]),
  title: z.string().min(1).max(10_000).optional(),
  metadata: z.object({ title: z.string().min(1).max(10_000) }).strict().optional(),
  document: z.object({
    width: z.number().int().min(100).max(10_000).optional(),
    height: z.number().int().min(100).max(10_000).optional(),
    background: z.string().max(128).optional(),
  }).strict().optional(),
  objects: z.array(z.unknown()).max(5_000).optional(),
  assets: z.array(z.unknown()).max(1_000).optional(),
}).strict();

const unsupported = () => new InputError("invalid_project", "Project structure or values are unsupported.");

// A semantic version above the current format came from a newer release of the application.
function isNewer(version: unknown): boolean {
  if (typeof version !== "string") return false;
  const match = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(version);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number) as [number, number, number];
  const [currentMajor, currentMinor, currentPatch] = FORMAT_VERSION.split(".").map(Number) as [number, number, number];
  return major !== currentMajor ? major > currentMajor : minor !== currentMinor ? minor > currentMinor : patch > currentPatch;
}

// Format 4 shares the plot schema with format 5; a plot colour link is a format 5 field.
function containsVersion5Fields(objects: unknown): boolean {
  if (!Array.isArray(objects)) return false;
  return objects.some(object => {
    if (!object || typeof object !== "object") return false;
    const candidate = object as { plot?: { appearance?: { groupColors?: unknown } }; children?: unknown };
    const colors = candidate.plot?.appearance?.groupColors;
    return (Array.isArray(colors) && colors.some(entry => entry && typeof entry === "object" && "ref" in entry)) || containsVersion5Fields(candidate.children);
  });
}

function version4(value: unknown): Version4Project {
  if (value && typeof value === "object" && containsVersion5Fields((value as { objects?: unknown }).objects)) throw unsupported();
  const parsed = version4ProjectSchema.safeParse(value);
  if (!parsed.success) throw unsupported();
  return parsed.data;
}

// Legacy arrows become lines with an arrow end that draws exactly what the fixed arrow group drew.
function upgradeObject(object: Version4Project["objects"][number]): ProjectObject {
  if (object.kind === "arrow") return legacyArrowToLine(object as Parameters<typeof legacyArrowToLine>[0]);
  if (object.kind === "group") return { ...object, children: (object.children ?? []).map(upgradeObject) } as ProjectObject;
  return object as unknown as ProjectObject;
}

/** The one 4.0.0 → 5.0.0 step: every format 5 default is filled; nothing else changes. */
export function upgradeToVersion5(project: Version4Project): Version5Project {
  return {
    ...project,
    formatVersion: "5.0.0",
    document: { ...project.document, displayUnit: "px", export: structuredClone(DEFAULT_EXPORT_SETTINGS) },
    objects: project.objects.map(upgradeObject) as Version5Project["objects"],
    styles: defaultStyles(),
    guides: [],
    settings: { ...project.settings, guidesLocked: false },
  };
}

/** The one 5.0.0 → 6.0.0 step: a figure starts with no components; nothing else changes. */
export function upgradeToVersion6(project: Version5Project): OpenBioFigureProject {
  return { ...project, formatVersion: FORMAT_VERSION, components: [] };
}

// A format 5 file is validated against exactly what format 5 allowed: no components, instances or repeats.
function version5(value: unknown): Version5Project {
  const parsed = version5ProjectSchema.safeParse(value);
  if (!parsed.success) throw unsupported();
  return parsed.data;
}

function toVersion4(input: object): Version4Project {
  const version = "formatVersion" in input ? input.formatVersion : undefined;
  if (version === "4.0.0") return version4(input);
  if (version === "3.0.0") {
    const prior = version3ProjectSchema.safeParse(input);
    if (!prior.success) throw new InputError("invalid_project", "Version 3 project structure or values are unsupported.");
    return version4({ ...prior.data, formatVersion: "4.0.0" });
  }
  if (version === "1.0.0" || version === "2.0.0") {
    const candidate = input as { assets?: unknown };
    if (Array.isArray(candidate.assets) && candidate.assets.some(asset => asset && typeof asset === "object" && "licenseNotices" in asset))
      throw new InputError("invalid_project", "Older project formats cannot contain license notices.");
    if ("dataSources" in input || "datasets" in input)
      throw new InputError("invalid_project", "Older project formats cannot contain datasets or data sources.");
  }
  if (version === "2.0.0") return version4({ ...input, formatVersion: "4.0.0", dataSources: [], datasets: [] });
  if (version === "1.0.0") {
    // The 1.0 document is otherwise unchanged. Reject new object kinds dressed
    // as an old file before applying the format 4 schema.
    const old = input as { objects?: unknown };
    const isOldObject = (value: unknown): boolean => {
      if (!value || typeof value !== "object" || !("kind" in value)) return false;
      const object = value as { kind: unknown; children?: unknown };
      if (!["rect", "ellipse", "text", "line", "arrow", "connector", "svg", "group"].includes(String(object.kind))) return false;
      return object.kind !== "group" || (Array.isArray(object.children) && object.children.every(isOldObject));
    };
    if (!Array.isArray(old.objects) || !old.objects.every(isOldObject)) throw unsupported();
    return version4({ ...input, formatVersion: "4.0.0", media: [], dataSources: [], datasets: [] });
  }
  const legacy = legacySchema.safeParse(input);
  if (legacy.success) {
    const candidate = legacy.data;
    const created = createProject("custom", { width: candidate.document?.width ?? 1200, height: candidate.document?.height ?? 800 });
    const { displayUnit, export: exportSettings, ...document } = created.document;
    void displayUnit; void exportSettings;
    return version4({
      formatVersion: "4.0.0",
      metadata: { ...created.metadata, title: candidate.title ?? candidate.metadata?.title ?? "Imported figure" },
      document: { ...document, background: candidate.document?.background ?? "#ffffff" },
      objects: candidate.objects ?? [], assets: candidate.assets ?? [], media: [], dataSources: [], datasets: [],
      settings: { grid: created.settings.grid, locale: created.settings.locale },
    });
  }
  throw new InputError("unsupported_version", "Project format or migration data is unsupported.");
}

/**
 * Accepts the current format or migrates an older one through format 4 and the single 4 → 5 step.
 * Anything malformed is rejected with an InputError; a newer format says so explicitly.
 */
export function migrateProject(input: unknown): OpenBioFigureProject {
  preflightValue(input);
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new InputError("invalid_project", "Project data must be an object.");
  const version = "formatVersion" in input ? input.formatVersion : undefined;
  if (version === FORMAT_VERSION) return parseProject(input);
  if (isNewer(version))
    throw new InputError("unsupported_version", "This project was created by a newer version of the application and is unsupported here. Open it with that version.");
  if (version === "5.0.0") return parseProject(upgradeToVersion6(version5(input)));
  return parseProject(upgradeToVersion6(version5(upgradeToVersion5(toVersion4(input)))));
}
