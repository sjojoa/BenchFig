import { INPUT_LIMITS, InputError } from "../security/input";
import type { ExportSettings, OpenBioFigureProject, ProjectObject } from "../project/schema";

/** Document pixels are CSS pixels: 96 per inch, 25.4 mm per inch. */
export const PX_PER_INCH = 96;
export const pxToMm = (px: number) => px * 25.4 / PX_PER_INCH;
export const pixelsAtDpi = (px: number, dpi: number) => Math.round(px * dpi / PX_PER_INCH);
export const dotsPerMetre = (dpi: number) => Math.round(dpi / 0.0254);
export const formatMm = (px: number) => (Math.round(pxToMm(px) * 10_000) / 10_000).toFixed(4).replace(/\.?0+$/, "");

/** Pixel dimensions of a raster at `dpi`, refused before any canvas is allocated when they exceed the limits. */
export function rasterSize(width: number, height: number, dpi: number): { width: number; height: number } {
  const size = { width: pixelsAtDpi(width, dpi), height: pixelsAtDpi(height, dpi) };
  if (!Number.isFinite(dpi) || size.width < 1 || size.height < 1 || size.width > INPUT_LIMITS.pngSide || size.height > INPUT_LIMITS.pngSide ||
      size.width * size.height > INPUT_LIMITS.pngPixels)
    throw new InputError("export_too_large", "PNG dimensions exceed the export budget. Reduce the size or resolution.");
  return size;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value >>> 0;
});
export function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Writes (or replaces) the pHYs chunk so the PNG declares its resolution in dots per metre. */
export function setPngResolution(png: Uint8Array, dpi: number): Uint8Array {
  if (png.length < 33 || SIGNATURE.some((byte, index) => png[index] !== byte)) throw new InputError("invalid_png", "The exported PNG is invalid.");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: Uint8Array[] = [png.subarray(0, 8)];
  let offset = 8, inserted = false;
  while (offset + 12 <= png.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    const end = offset + 12 + length;
    if (end > png.length) throw new InputError("invalid_png", "The exported PNG is invalid.");
    if (type !== "pHYs") chunks.push(png.subarray(offset, end));
    if (type === "IHDR" && !inserted) {
      const body = new Uint8Array(13), data = new DataView(body.buffer);
      body.set([112, 72, 89, 115], 0);
      data.setUint32(4, dotsPerMetre(dpi)); data.setUint32(8, dotsPerMetre(dpi)); body[12] = 1;
      const chunk = new Uint8Array(21), chunkView = new DataView(chunk.buffer);
      chunkView.setUint32(0, 9); chunk.set(body, 4); chunkView.setUint32(17, crc32(body));
      chunks.push(chunk);
      inserted = true;
    }
    offset = end;
    if (type === "IEND") break;
  }
  const output = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let cursor = 0;
  for (const chunk of chunks) { output.set(chunk, cursor); cursor += chunk.length; }
  return output;
}

/** Gives an exported SVG its physical size in millimetres while keeping the pixel viewBox. */
export function withPhysicalSize(svg: string, width: number, height: number, left = 0, top = 0): string {
  return svg.replace(/<svg\b[^>]*>/, root => root
    .replace(/\swidth="[^"]*"/, "").replace(/\sheight="[^"]*"/, "").replace(/\sviewBox="[^"]*"/, "")
    .replace(/^<svg/, `<svg width="${formatMm(width)}mm" height="${formatMm(height)}mm" viewBox="${left} ${top} ${width} ${height}"`));
}

/** The page, or one top-level group's box in whole document pixels. */
export interface ExportRegion { id: string | null; name: string; left: number; top: number; width: number; height: number }

// What a panel draws, through groups, repeat sources and the definitions its instances draw.
const usedBy = (objects: ProjectObject[], components: OpenBioFigureProject["components"]) => {
  const assets = new Set<string>(), media = new Set<string>(), datasets = new Set<string>(), ids = new Set<string>(), definitions = new Set<string>();
  const visit = (items: ProjectObject[], own: boolean) => items.forEach(object => {
    if (own) ids.add(object.id);
    if (object.kind === "svg") assets.add(object.assetId);
    if (object.kind === "image") media.add(object.mediaId);
    if (object.kind === "plot") datasets.add(object.plot.datasetId);
    if (object.kind === "group") visit(object.children, own);
    if (object.kind === "repeat") visit([object.source], own);
    if (object.kind === "component" && !definitions.has(object.componentId)) {
      definitions.add(object.componentId);
      const definition = components.find(item => item.id === object.componentId);
      if (definition) visit([definition.object], false);
    }
  });
  visit(objects, true);
  return { assets, media, datasets, ids, definitions };
};

/**
 * The figure reduced to one panel: its object tree and only the artwork, images and data it uses,
 * so a panel's credits and metadata name exactly what it shows. Attachments to objects outside the
 * panel are dropped; the connector keeps its drawn ends.
 */
export function regionProject(project: OpenBioFigureProject, regionId: string): OpenBioFigureProject {
  const panel = project.objects.find(object => object.id === regionId && object.kind === "group");
  if (!panel) throw new InputError("missing_region", "An export panel no longer exists as a top-level group.");
  const objects = [structuredClone(panel)];
  const used = usedBy(objects, project.components);
  const detach = (items: ProjectObject[]) => items.forEach(object => {
    if (object.kind === "connector") {
      if (object.start && !used.ids.has(object.start.objectId)) object.start = null;
      if (object.end && !used.ids.has(object.end.objectId)) object.end = null;
    }
    if (object.kind === "group") detach(object.children);
  });
  detach(objects);
  const datasets = project.datasets.filter(dataset => used.datasets.has(dataset.id));
  const sources = new Set(datasets.map(dataset => dataset.sourceId));
  return {
    ...structuredClone(project),
    document: { ...structuredClone(project.document), export: { ...structuredClone(project.document.export), regions: [] } },
    objects,
    assets: structuredClone(project.assets.filter(asset => used.assets.has(asset.id))),
    media: structuredClone(project.media.filter(image => used.media.has(image.id))),
    components: structuredClone(project.components.filter(definition => used.definitions.has(definition.id))),
    datasets: structuredClone(datasets),
    dataSources: structuredClone(project.dataSources.filter(source => sources.has(source.id))),
  };
}

const safeName = (value: string) => value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");

/** A file name per region and row: the figure stem, a safe panel name and the row's suffix. */
export function exportFileName(stem: string, region: ExportRegion, row: ExportSettings["rows"][number]): string {
  const parts = [stem, region.id ? safeName(region.name) || "panel" : "", row.suffix].filter(Boolean);
  return parts.join("-") + "." + row.format;
}

/** Live dimensions for every file an export will write. */
export function exportPlan(project: OpenBioFigureProject, regions: ExportRegion[], rows: ExportSettings["rows"]) {
  return regions.flatMap(region => rows.map(row => ({
    region, row,
    widthMm: pxToMm(region.width), heightMm: pxToMm(region.height),
    pixels: row.format === "png" ? { width: pixelsAtDpi(region.width, row.dpi), height: pixelsAtDpi(region.height, row.dpi) } : null,
    document: project.document.width === region.width && project.document.height === region.height,
  })));
}
