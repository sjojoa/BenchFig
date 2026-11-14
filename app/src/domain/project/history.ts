import type { ProjectImage } from "../media/images";
import type { DataSource } from "../data/schema";
import type { OpenBioFigureProject } from "./schema";

type Body = Omit<OpenBioFigureProject, "media" | "dataSources">;

interface Snapshot {
  // The body, with each asset's `svg` replaced by an empty string in place. Every other asset field
  // (attribution, modification notes, licence, reviewed status) stays in the step, so undo and redo
  // restore each step's provenance exactly.
  body: Body;
  // The JSON of the body and its shared input IDs: the step's identity and, by length, its cost.
  key: string;
  assetIds: string[];
  mediaIds: string[];
  dataSourceIds: string[];
  label: string | null;
}

/** Steps are dropped from the oldest end once their bodies exceed this many JSON characters. */
export const HISTORY_BYTE_BUDGET = 64 * 1024 * 1024;
/** The byte budget never leaves fewer undo steps than this (the step limit still applies). */
export const HISTORY_MIN_STEPS = 8;

const identities = new Map<string, { svg: string; identity: string }>();

/**
 * A stable identity of an asset's SVG content: its length and a 32-bit FNV-1a digest. Snapshot
 * comparisons use it instead of the payload, so a changed drawing under the same asset ID is still
 * a content change. The last identity per asset ID is cached.
 */
export function assetContentIdentity(id: string, svg: string): string {
  const cached = identities.get(id);
  if (cached && cached.svg === svg) return cached.identity;
  let hash = 0x811c9dc5;
  for (let index = 0; index < svg.length; index++) {
    hash ^= svg.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  const identity = svg.length.toString(36) + ":" + (hash >>> 0).toString(36);
  if (identities.size >= 512) identities.clear();
  identities.set(id, { svg, identity });
  return identity;
}

export class ProjectHistory {
  readonly limit: number;
  readonly byteBudget: number;
  #past: Snapshot[] = [];
  #present: Snapshot;
  #future: Snapshot[] = [];
  #media = new Map<string, ProjectImage>();
  #dataSources = new Map<string, DataSource>();
  // Asset IDs are immutable: an edited drawing becomes a new asset, so one SVG payload per ID is shared by every step.
  #svg = new Map<string, string>();

  constructor(initial: OpenBioFigureProject, limit = 80, byteBudget = HISTORY_BYTE_BUDGET) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error("History limit must be a positive integer.");
    if (!Number.isFinite(byteBudget) || byteBudget <= 0) throw new Error("History byte budget must be positive.");
    this.limit = limit;
    this.byteBudget = byteBudget;
    this.#present = this.capture(initial, null);
  }

  private capture(project: OpenBioFigureProject, label: string | null): Snapshot {
    for (const asset of project.assets) {
      const existing = this.#svg.get(asset.id);
      if (existing !== undefined && existing !== asset.svg) throw new Error("Asset identity changed in history.");
    }
    for (const image of project.media) {
      const existing = this.#media.get(image.id);
      if (existing && existing.data !== image.data) throw new Error("Image identity changed in history.");
    }
    for (const source of project.dataSources) {
      const existing = this.#dataSources.get(source.id);
      if (existing && existing.content !== source.content) throw new Error("Data source identity changed in history.");
    }
    for (const asset of project.assets) if (!this.#svg.has(asset.id)) this.#svg.set(asset.id, asset.svg);
    for (const image of project.media) if (!this.#media.has(image.id)) this.#media.set(image.id, structuredClone(image));
    for (const source of project.dataSources) if (!this.#dataSources.has(source.id)) this.#dataSources.set(source.id, structuredClone(source));
    const { media, dataSources, ...rest } = project;
    const body: Body = structuredClone({ ...rest, assets: rest.assets.map(asset => ({ ...asset, svg: "" })) });
    const mediaIds = media.map(image => image.id), dataSourceIds = dataSources.map(source => source.id);
    return {
      body,
      key: JSON.stringify(body) + JSON.stringify([mediaIds, dataSourceIds]),
      assetIds: body.assets.map(asset => asset.id),
      mediaIds,
      dataSourceIds,
      label,
    };
  }

  private restore(snapshot: Snapshot): OpenBioFigureProject {
    const body = structuredClone(snapshot.body);
    for (const asset of body.assets) asset.svg = this.#svg.get(asset.id)!;
    return { ...body, media: snapshot.mediaIds.map(id => structuredClone(this.#media.get(id)!)),
      dataSources: snapshot.dataSourceIds.map(id => structuredClone(this.#dataSources.get(id)!)) };
  }

  private collectUnusedInputs() {
    const snapshots = [...this.#past, this.#present, ...this.#future];
    const retained = new Set(snapshots.flatMap(snapshot => snapshot.mediaIds));
    for (const id of this.#media.keys()) if (!retained.has(id)) this.#media.delete(id);
    const retainedSources = new Set(snapshots.flatMap(snapshot => snapshot.dataSourceIds));
    for (const id of this.#dataSources.keys()) if (!retainedSources.has(id)) this.#dataSources.delete(id);
    const retainedAssets = new Set(snapshots.flatMap(snapshot => snapshot.assetIds));
    for (const id of this.#svg.keys()) if (!retainedAssets.has(id)) this.#svg.delete(id);
  }

  // The 80-step ceiling first, then the byte budget, which always keeps the newest steps.
  private trim() {
    while (this.#past.length > this.limit) this.#past.shift();
    const floor = Math.min(HISTORY_MIN_STEPS, this.limit);
    let total = this.bodyBytes;
    while (total > this.byteBudget && this.#past.length > floor) total -= this.#past.shift()!.key.length;
  }

  get current() { return this.restore(this.#present); }
  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }
  get undoDepth() { return this.#past.length; }
  get redoDepth() { return this.#future.length; }
  /** The label of the step that Undo reverts, if it has one. */
  get undoLabel() { return this.#past.length ? this.#present.label : null; }
  /** The label of the step that Redo restores, if it has one. */
  get redoLabel() { return this.#future.at(-1)?.label ?? null; }
  /** The summed JSON length of every retained step body (shared payloads excluded). */
  get bodyBytes() {
    return [...this.#past, this.#present, ...this.#future].reduce((total, snapshot) => total + snapshot.key.length, 0);
  }
  /** The number of distinct SVG payloads held for all retained steps. */
  get sharedAssetCount() { return this.#svg.size; }

  push(next: OpenBioFigureProject, label: string | null = null) {
    const snapshot = this.capture(next, label);
    if (snapshot.key === this.#present.key) return;
    this.#past.push(this.#present);
    this.#present = snapshot;
    this.#future = [];
    this.trim();
    this.collectUnusedInputs();
  }

  replace(next: OpenBioFigureProject) {
    this.#present = this.capture(next, this.#present.label);
    this.trim();
    this.collectUnusedInputs();
  }

  undo(): OpenBioFigureProject | null {
    const previous = this.#past.pop();
    if (!previous) return null;
    this.#future.push(this.#present);
    this.#present = previous;
    return this.current;
  }

  redo(): OpenBioFigureProject | null {
    const next = this.#future.pop();
    if (!next) return null;
    this.#past.push(this.#present);
    this.#present = next;
    return this.current;
  }
}
