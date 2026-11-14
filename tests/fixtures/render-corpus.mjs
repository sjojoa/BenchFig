// The named render corpus: figures whose canvas must match their exported SVG. Each entry builds a
// project from the blank figure the app just created (`template`), so IDs and metadata stay valid.
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';

export function png(width, height, pixel) {
  const crc = bytes => { let value = 0xffffffff; for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1; } return (value ^ 0xffffffff) >>> 0; };
  const chunk = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const asset = (id, svg) => ({ id, title: id, description: 'Corpus drawing', keywords: ['corpus'], category: 'Corpus',
  source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-14' }, creator: { name: 'Researcher', url: null },
  license: { id: 'CC0-1.0', name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false },
  attribution: { text: 'Corpus drawing', modified: false, modificationNotes: null }, svg, verified: false });
const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const placed = (id, extra) => ({ id, name: id, x: 300, y: 300, width: 100, height: 100, ...common, scaleX: 2, scaleY: 2,
  fill: null, stroke: null, strokeWidth: 0, ...extra });
const gradientClip = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g"><stop offset="0" stop-color="#087f8c"/>' +
  '<stop offset="1" stop-color="#f2c14e"/></linearGradient><clipPath id="c"><circle cx="50" cy="50" r="40"/></clipPath></defs>' +
  '<rect width="100" height="100" fill="url(#g)" clip-path="url(#c)"/></svg>';

const line = (id, x, y, extra) => ({ ...common, id, name: id, kind: 'line', x, y, width: 200, height: 20, fill: null, stroke: '#263238', strokeWidth: 3,
  points: [-100, 0, 100, 0], ...extra });
const style = (cap, join, dash, dashOffset = 0) => ({ cap, join, dash, dashOffset });
const box = (id, x, y, extra = {}) => ({ ...common, id, name: id, kind: 'rect', x, y, width: 120, height: 70, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra });

export const corpus = [
  ['nested-organelles', async () => JSON.parse(await readFile('examples/cell-schematic.obf.json', 'utf8'))],
  ['dense-plot', async () => JSON.parse(await readFile('examples/schematic-with-plot.obf.json', 'utf8'))],
  ['gradient-clipped-artwork', async template => ({ ...template, assets: [asset('corpus-gradient', gradientClip)],
    objects: [placed('artwork', { kind: 'svg', assetId: 'corpus-gradient' })] })],
  ['microscopy-image', async template => {
    const bytes = png(64, 48, (x, y) => [x * 4, y * 5, 128 + ((x ^ y) & 63), 255]);
    const id = 'image-' + createHash('sha256').update(bytes).digest('hex');
    return { ...template, media: [{ id, name: 'micrograph.png', mimeType: 'image/png', data: bytes.toString('base64'), width: 64, height: 48 }],
      objects: [placed('micrograph', { kind: 'image', mediaId: id, width: 64, height: 48, scaleX: 4, scaleY: 4, cropX: 0, cropY: 0,
        cropWidth: 64, cropHeight: 48, flipX: false, flipY: false })] };
  }],
  // Created through New figure → Use a template, as a user starts it.
  ['microscopy-template', { template: 'Microscopy grid' }],
  // Every end kind, dashed shafts with each cap and join and a dash offset, connectors routed between
  // rounded rectangles, and a scaled, rotated line with ends.
  ['dashed-connectors-with-heads', async template => ({ ...template, objects: [
    box('source', 180, 520, { cornerRadius: 12 }), box('target', 760, 640, { cornerRadius: 30, strokeStyle: style('round', 'round', [8, 4]) }),
    line('arrow', 300, 100, { ends: { start: 'none', end: 'arrow', scale: 1 }, strokeStyle: style('butt', 'miter', [10, 6]) }),
    line('open-arrow', 300, 160, { ends: { start: 'open-arrow', end: 'open-arrow', scale: 1.5 }, strokeStyle: style('round', 'round', [2, 6], 3) }),
    line('bar', 300, 220, { ends: { start: 'none', end: 'bar', scale: 1 }, strokeStyle: style('square', 'bevel', [12, 4, 2, 4]) }),
    line('circle', 300, 280, { ends: { start: 'circle', end: 'diamond', scale: 2 }, strokeWidth: 2 }),
    line('rotated', 700, 200, { angle: 35, scaleX: 1.5, scaleY: 1.5, ends: { start: 'none', end: 'arrow', scale: 1 }, strokeStyle: style('butt', 'miter', [6, 4], 5) }),
    { ...common, id: 'elbow', name: 'Elbow', kind: 'connector', x: 470, y: 580, width: 460, height: 120, fill: null, stroke: '#7a3e9d', strokeWidth: 2,
      points: [-230, -60, 230, 60], start: { objectId: 'source', site: 'right' }, end: { objectId: 'target', site: 'left' }, routing: 'elbow',
      ends: { start: 'bar', end: 'open-arrow', scale: 1 }, strokeStyle: style('round', 'round', [6, 4]) },
    { ...common, id: 'curved', name: 'Curved', kind: 'connector', x: 470, y: 700, width: 460, height: 120, fill: null, stroke: '#263238', strokeWidth: 3,
      points: [-230, -60, 230, 60], routing: 'curved', ends: { start: 'none', end: 'arrow', scale: 1 } },
  ] })],
  // Component instances (one tinted, one scaled and rotated) and linear, grid and radial repeats, all
  // drawn as plain expanded vectors in the export.
  ['components-and-repeats', async template => {
    const badge = { ...common, id: 'badge', name: 'Badge', kind: 'group', x: 0, y: 0, width: 80, height: 40, fill: null, stroke: null, strokeWidth: 0,
      children: [box('badge-frame', 0, 0, { width: 80, height: 40, cornerRadius: 10 }), { ...common, id: 'badge-dot', name: 'dot', kind: 'ellipse', x: -20, y: 0, width: 16, height: 16, fill: '#d55e00', stroke: null, strokeWidth: 0 }] };
    const instance = (id, x, y, extra) => ({ ...common, id, name: id, kind: 'component', x, y, width: 80, height: 40, fill: null, stroke: null, strokeWidth: 0, componentId: 'badge', tint: null, ...extra });
    const dot = { ...common, id: 'dot', name: 'dot', kind: 'ellipse', x: 0, y: 0, width: 14, height: 14, fill: '#087f8c', stroke: '#263238', strokeWidth: 1 };
    // Each repeat has its own source with its own ID: object IDs are unique across the figure, repeat
    // sources included, so three sources all called 'dot' are refused as duplicates.
    const repeat = (id, x, y, arrangement) => ({ ...common, id, name: id, kind: 'repeat', x, y, width: 200, height: 100, fill: null, stroke: null, strokeWidth: 0,
      source: { ...structuredClone(dot), id: id + '-dot' }, arrangement });
    return { ...template, components: [{ id: 'badge', name: 'Badge', naturalSize: { width: 80, height: 40 }, object: badge }], objects: [
      instance('plain', 150, 120), instance('tinted', 300, 120, { tint: { color: '#56b4e9' } }), instance('turned', 470, 140, { scaleX: 1.5, scaleY: 1.5, angle: 20 }),
      repeat('row', 200, 300, { kind: 'linear', count: 8, spacingX: 22, spacingY: 0 }),
      repeat('plate', 500, 320, { kind: 'grid', rows: 4, columns: 6, spacingX: 18, spacingY: 18 }),
      repeat('ring', 760, 320, { kind: 'radial', count: 10, radius: 60, startAngle: 0, endAngle: 360 }),
    ] };
  }],
  // Format 4 arrows, plain, scaled and rotated, as saved before line ends existed; they migrate on open.
  ['legacy-arrows', async template => {
    const { displayUnit, export: exported, ...document } = template.document;
    void displayUnit; void exported;
    const arrow = (id, x, y, extra) => ({ ...common, id, name: id, kind: 'arrow', x, y, width: 185, height: 15, fill: '#35545a', stroke: '#35545a',
      strokeWidth: 3, points: [0, 1.5, 185, 1.5], ...extra });
    return { formatVersion: '4.0.0', metadata: template.metadata, document, assets: [], media: [], dataSources: [], datasets: [],
      settings: { grid: template.settings.grid, locale: template.settings.locale },
      objects: [arrow('plain', 300, 150), arrow('scaled', 300, 300, { scaleX: 2, scaleY: 2 }), arrow('rotated', 700, 300, { angle: -40, scaleX: 1.5, scaleY: 1 }),
        { ...common, id: 'group', name: 'Group', kind: 'group', x: 600, y: 600, width: 200, height: 40, scaleX: 1.2, scaleY: 1.2, fill: null, stroke: null, strokeWidth: 0,
          children: [arrow('inner', 0, 0)] }] };
  }],
];
