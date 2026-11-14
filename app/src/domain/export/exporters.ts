import { generateAttributions } from "../licensing/attribution";
import { parseProject, type OpenBioFigureProject } from "../project/schema";
import { product } from "../../product";
import { sanitizeSvg } from "../assets/sanitize";
import { assertByteLimit, INPUT_LIMITS } from "../security/input";
import { normalizeFabricSvgIdentifiers } from "./fabricSvgIdentifiers";
import { imageDataUrl } from "../media/images";
import { InputError } from "../security/input";

// The app's own figure, already accepted under the project and plot budgets, is exported locally: it is
// sanitized by the same allow-list and content rules as imported SVG, with size limits that are only a backstop
// far above any accepted figure and well below browser string limits.
const EXPORT_SVG_LIMITS = Object.freeze({
  bytes: INPUT_LIMITS.exportSvgBytes, elements: INPUT_LIMITS.exportSvgElements, pathCommands: INPUT_LIMITS.exportPathCommands,
  // Fabric writes 3 levels plus 2 per group level (measured); a figure nests up to jsonDepth levels and its
  // artwork up to svgDepth levels, which Fabric rebuilds as groups.
  depth: 2 * (INPUT_LIMITS.jsonDepth + INPUT_LIMITS.svgDepth) + 8,
  // Text, attribute values and path data are all part of the document, so its byte limit bounds them.
  text: INPUT_LIMITS.exportSvgBytes, attributeLength: INPUT_LIMITS.exportSvgBytes, pathLength: INPUT_LIMITS.exportSvgBytes,
  // Fabric turns each arc into as many as four curves.
  pathCommandsPerPath: INPUT_LIMITS.exportPathCommands,
  // Fabric writes relative path steps (each up to the coordinate limit) as absolute coordinates, and transforms
  // carry scales up to the scale limit.
  coordinate: INPUT_LIMITS.coordinate * INPUT_LIMITS.pathCommands * INPUT_LIMITS.scale,
  transform: INPUT_LIMITS.coordinate * INPUT_LIMITS.pathCommands * INPUT_LIMITS.scale,
  // The project's font family maximum (project/schema.ts); Fabric writes the family as is.
  fontFamily: 128,
});

const escapeXml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export function safeFileStem(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "").slice(0, 80).replace(/-$/, "") || "openbiofigure"
  );
}

export function buildProjectJson(project: OpenBioFigureProject): string {
  const output = JSON.stringify(parseProject(project), null, 2) + "\n";
  assertByteLimit(output, INPUT_LIMITS.projectBytes);
  return output;
}

export function buildSvgExport(
  canvasSvg: string,
  project: OpenBioFigureProject,
): string {
  project = parseProject(project);
  // Remove only Fabric's fixed XML declaration, which includes an unnecessary standalone field.
  canvasSvg = canvasSvg.replace(/^<\?xml version="1.0" encoding="UTF-8" standalone="no" \?>\s*/, "");
  // Fabric emits this fixed external DTD. Local imports never receive this exception.
  canvasSvg = canvasSvg.replace(/<!DOCTYPE svg PUBLIC "-\/\/W3C\/\/DTD SVG 1\.1\/\/EN" "http:\/\/www\.w3\.org\/Graphics\/SVG\/1\.1\/DTD\/svg11\.dtd">\s*/, "");
  // Imported SVG never accepts raster references. The renderer's own image
  // elements are replaced by inert rectangles while the vector scene is
  // sanitized, then rebuilt only from matching validated project media.
  const images: { id: string; href: string }[] = [];
  if (project.media.length) {
    assertByteLimit(canvasSvg, INPUT_LIMITS.exportSvgBytes);
    const doc = new DOMParser().parseFromString(canvasSvg, "image/svg+xml");
    if (doc.querySelector("parsererror")) throw new InputError("invalid_svg", "The exported SVG is invalid.");
    for (const element of Array.from(doc.querySelectorAll("image"))) {
      const href = element.getAttribute("xlink:href") ?? element.getAttribute("href") ?? "";
      if (!project.media.some(media => imageDataUrl(media) === href))
        throw new InputError("invalid_image", "The exported image is not present in this project.");
      const id = `openrender_raster_slot_${images.length}`;
      const placeholder = doc.createElementNS("http://www.w3.org/2000/svg", "rect");
      for (const attribute of Array.from(element.attributes)) {
        if (attribute.localName === "href" || attribute.name === "image-rendering") continue;
        placeholder.setAttribute(attribute.name, attribute.value);
      }
      placeholder.setAttribute("id", id);
      element.replaceWith(placeholder);
      images.push({id, href});
    }
    canvasSvg = new XMLSerializer().serializeToString(doc.documentElement);
  }
  canvasSvg = sanitizeSvg(normalizeFabricSvgIdentifiers(canvasSvg, EXPORT_SVG_LIMITS), globalThis, EXPORT_SVG_LIMITS).svg;
  const attribution = generateAttributions(project);
  const metadata = escapeXml(
    JSON.stringify({
      generator: product.generator,
      projectFormat: project.formatVersion,
      title: project.metadata.title,
      requiresLicenseReview: attribution.check.requiresLicenseReview,
      obligations: attribution.check.obligations,
      attributions: attribution.check.assets.map((asset) => ({
        id: asset.id,
        creator: asset.creator.name,
        license: asset.license.id,
        licenseUrl: asset.license.url,
        source: asset.source.sourceUrl,
        attribution: asset.attribution.text,
        modified: asset.attribution.modified,
        modificationNotes: asset.attribution.modificationNotes,
        licenseNotices: asset.licenseNotices,
      })),
    }),
  );
  const output = canvasSvg.replace(
    /(<svg\b[^>]*>)/,
    (_match, root: string) => root + '<metadata id="openbiofigure-metadata">' + metadata + "</metadata>",
  );
  const safe = sanitizeSvg(output, globalThis, EXPORT_SVG_LIMITS).svg;
  if (!images.length) return safe;
  const doc = new DOMParser().parseFromString(safe, "image/svg+xml");
  for (const { id, href } of images) {
    const placeholder = doc.getElementById(id);
    if (!placeholder || placeholder.localName !== "rect") throw new InputError("invalid_svg", "An exported image slot is missing.");
    const image = doc.createElementNS("http://www.w3.org/2000/svg", "image");
    for (const attribute of Array.from(placeholder.attributes)) {
      if (attribute.name !== "id") image.setAttribute(attribute.name, attribute.value);
    }
    image.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", href);
    placeholder.replaceWith(image);
  }
  const result = new XMLSerializer().serializeToString(doc.documentElement);
  assertByteLimit(result, INPUT_LIMITS.exportSvgBytes);
  return result;
}

export function makeDownload(
  content: BlobPart,
  type: string,
  filename: string,
): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
