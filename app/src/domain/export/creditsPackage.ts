import { parseProject, type OpenBioFigureProject } from "../project/schema";
import { generateAttributions } from "../licensing/attribution";
import { buildProjectJson, buildSvgExport } from "./exporters";
import { InputError } from "../security/input";

const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n >>> 0;
});
const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
};

/** Stored ZIP: deterministic bytes, no executable content or compression work. */
export function buildStoredZip(files: readonly { name: string; bytes: Uint8Array }[]): Uint8Array {
  if (files.length > 1000 || new Set(files.map(file => file.name.toLowerCase())).size !== files.length ||
      files.some(file => !/^[a-z0-9][a-z0-9._/-]{0,200}$/.test(file.name) || file.name.split('/').some(part => !part || part === '.' || part === '..')))
    throw new InputError("export_package", "Export package member names are unsupported.");
  const locals: Uint8Array[] = [], directory: Uint8Array[] = []; let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name), crc = crc32(file.bytes);
    const header = new Uint8Array(30 + name.length), view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true);
    view.setUint16(12, 33, true); view.setUint32(14, crc, true); view.setUint32(18, file.bytes.length, true); view.setUint32(22, file.bytes.length, true);
    view.setUint16(26, name.length, true); header.set(name, 30);
    const central = new Uint8Array(46 + name.length), entry = new DataView(central.buffer);
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x800, true);
    entry.setUint16(14, 33, true); entry.setUint32(16, crc, true); entry.setUint32(20, file.bytes.length, true); entry.setUint32(24, file.bytes.length, true);
    entry.setUint16(28, name.length, true); entry.setUint32(42, offset, true); central.set(name, 46);
    locals.push(header, file.bytes); directory.push(central); offset += header.length + file.bytes.length;
    // Every member is already bounded (the SVG by the export limits, the PNG by the raster limits, the project by
    // its byte limit, credits and notices by the project's text budgets); only the stored ZIP's 32-bit sizes and
    // offsets bound the archive.
    if (offset > 0xffffffff) throw new InputError("export_package", "The credits package exceeds the ZIP size limit. Export a smaller PNG or individual files.");
  }
  const directoryBytes = directory.reduce((sum, bytes) => sum + bytes.length, 0), end = new Uint8Array(22), view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true); view.setUint16(8, files.length, true); view.setUint16(10, files.length, true);
  view.setUint32(12, directoryBytes, true); view.setUint32(16, offset, true);
  const output = new Uint8Array(offset + directoryBytes + end.length); let cursor = 0;
  for (const bytes of [...locals, ...directory, end]) { output.set(bytes, cursor); cursor += bytes.length; }
  return output;
}

/**
 * The figure, its credits and notices. A panel package (`editable` false) is built from the panel's
 * own reduced project: it credits only that panel's artwork and carries no editable project.
 */
export function buildCreditsPackage(canvasSvg: string, png: Uint8Array, project: OpenBioFigureProject, editable = true): Uint8Array {
  project = parseProject(project);
  if (png.length < 8 || [137,80,78,71,13,10,26,10].some((byte, index) => png[index] !== byte))
    throw new InputError("export_package", "The package requires the rendered PNG.");
  const credits = generateAttributions(project);
  const files = [
    { name: "figure.svg", bytes: encoder.encode(buildSvgExport(canvasSvg, project)) },
    { name: "figure.png", bytes: png },
    ...(editable ? [{ name: "figure.obf.json", bytes: encoder.encode(buildProjectJson(project)) }] : []),
    { name: "figure-credits.txt", bytes: encoder.encode(credits.text) },
    { name: "figure-credits.md", bytes: encoder.encode(credits.markdown) },
    { name: "readme.txt", bytes: encoder.encode(editable
      ? "Keep figure-credits.txt with distributed PNGs and PDFs. Print figure.svg using the app's PDF export. Review unresolved publication obligations before distribution. The editable project uses format 5; older releases may reject it.\n"
      : "Keep figure-credits.txt with distributed PNGs and PDFs of this panel. It credits only the artwork this panel shows. Review unresolved publication obligations before distribution.\n") },
  ];
  const notices = new Map(credits.check.assets.flatMap(asset => asset.licenseNotices.map(notice => [notice.sha256, notice] as const)));
  for (const notice of notices.values()) files.push({ name: "notices/" + notice.sha256 + ".txt", bytes: encoder.encode(notice.text) });
  return buildStoredZip(files);
}
