import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, millimetresToPixels, PHYSICAL_PRESETS } from '../app/src/domain/project/factory.ts';
import { crc32, dotsPerMetre, exportFileName, formatMm, pixelsAtDpi, rasterSize, regionProject, setPngResolution, withPhysicalSize } from '../app/src/domain/export/physical.ts';
import { JOURNAL_CHECKS, preflight } from '../app/src/domain/export/preflight.ts';
import { InputError } from '../app/src/domain/security/input.ts';

const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0 };
const ascii = text => new TextEncoder().encode(text);

function chunk(type, body) {
  const bytes = new Uint8Array(12 + body.length), view = new DataView(bytes.buffer);
  view.setUint32(0, body.length);
  bytes.set(ascii(type), 4);
  bytes.set(body, 8);
  view.setUint32(8 + body.length, crc32(bytes.subarray(4, 8 + body.length)));
  return bytes;
}
function png(...chunks) {
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks];
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { output.set(part, at); at += part.length; }
  return output;
}
function chunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), found = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    found.push({ type, body: bytes.subarray(at + 8, at + 8 + length), crc: view.getUint32(at + 8 + length), crcInput: bytes.subarray(at + 4, at + 8 + length) });
    at += 12 + length;
  }
  return found;
}
const ihdr = chunk('IHDR', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]));

test('a 183 mm column quantizes to 692 px, 183.0917 mm, and 600 dpi PNG is 4325 px wide with pHYs 23622', () => {
  assert.equal(millimetresToPixels(183), 692);
  assert.equal(formatMm(692), '183.0917');
  assert.equal((Math.round(692 * 25.4 / 96 * 100) / 100).toFixed(2), '183.09');
  assert.equal(millimetresToPixels(PHYSICAL_PRESETS['double-column'].widthMm), 692);
  assert.equal(pixelsAtDpi(692, 600), 4325);
  assert.equal(pixelsAtDpi(692, 300), 2163);
  assert.equal(dotsPerMetre(600), 23622);
  assert.equal(dotsPerMetre(300), 11811);
});

test('pHYs is inserted after IHDR with correct CRCs and replaces an existing one', () => {
  assert.equal(crc32(ascii('IEND')), 0xae426082);
  const source = png(ihdr, chunk('IDAT', new Uint8Array([1, 2, 3])), chunk('IEND', new Uint8Array()));
  const out = setPngResolution(source, 600);
  const list = chunks(out);
  assert.deepEqual(list.map(item => item.type), ['IHDR', 'pHYs', 'IDAT', 'IEND']);
  for (const item of list) assert.equal(item.crc, crc32(item.crcInput), item.type);
  const phys = new DataView(list[1].body.buffer, list[1].body.byteOffset, 9);
  assert.equal(phys.getUint32(0), 23622);
  assert.equal(phys.getUint32(4), 23622);
  assert.equal(list[1].body[8], 1);
  const again = chunks(setPngResolution(out, 300));
  assert.equal(again.filter(item => item.type === 'pHYs').length, 1);
  assert.equal(new DataView(again[1].body.buffer, again[1].body.byteOffset, 9).getUint32(0), 11811);
  assert.throws(() => setPngResolution(new Uint8Array(40), 300), InputError);
  const truncated = png(ihdr).subarray(0, 30);
  assert.throws(() => setPngResolution(png(chunk('IHDR', new Uint8Array(13)), truncated.subarray(8)), 300), InputError);
});

test('raster limits are checked from the requested size before any canvas exists', () => {
  assert.deepEqual(rasterSize(692, 454, 600), { width: 4325, height: 2838 });
  assert.throws(() => rasterSize(10_000, 10_000, 600), error => error instanceof InputError && error.code === 'export_too_large');
  assert.throws(() => rasterSize(5000, 5000, 400), InputError);
});

test('SVG output has a physical millimetre size and the pixel viewBox of its region', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="692" height="454" viewBox="0 0 692 454"><rect/></svg>';
  assert.match(withPhysicalSize(svg, 692, 454), /^<svg width="183\.0917mm" height="120\.1208mm" viewBox="0 0 692 454" xmlns=/);
  assert.match(withPhysicalSize(svg, 200, 100, 40, 60), /viewBox="40 60 200 100"/);
  assert.equal(withPhysicalSize(svg, 692, 454).match(/viewBox=/g).length, 1);
});

test('export file names are safe and distinct per panel and row', () => {
  const row = { format: 'png', dpi: 600, suffix: 'print', background: 'page' };
  assert.equal(exportFileName('figure', { id: null, name: 'Figure', left: 0, top: 0, width: 1, height: 1 }, row), 'figure-print.png');
  assert.equal(exportFileName('figure', { id: 'p', name: 'Panel A: <Cells>/../', left: 0, top: 0, width: 1, height: 1 }, { ...row, format: 'svg', suffix: '' }), 'figure-panel-a-cells.svg');
  assert.equal(exportFileName('figure', { id: 'p', name: '***', left: 0, top: 0, width: 1, height: 1 }, row), 'figure-panel-print.png');
});

test('a panel project keeps only its own tree and the artwork it uses, with outside attachments dropped', () => {
  const project = createProject();
  const asset = id => ({ id, title: id, description: '', keywords: [], category: 'Cells',
    source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-07' }, creator: { name: 'R', url: null },
    license: { id: 'CC0-1.0', name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false },
    attribution: { text: id, modified: false, modificationNotes: null }, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', verified: false, licenseNotices: [] });
  project.assets = [asset('inside'), asset('outside')];
  project.objects = [
    { ...base, id: 'a', name: 'A', kind: 'group', x: 100, y: 100, width: 50, height: 50, children: [
      { ...base, id: 'svg-in', name: 'In', kind: 'svg', assetId: 'inside', x: 0, y: 0, width: 20, height: 20 },
      { ...base, id: 'link', name: 'Link', kind: 'connector', x: 0, y: 0, width: 10, height: 10, stroke: '#000000', strokeWidth: 1,
        points: [0, 0, 10, 10], start: { objectId: 'svg-in', site: 'center' }, end: { objectId: 'svg-out', site: 'center' }, routing: 'straight' }] },
    { ...base, id: 'svg-out', name: 'Out', kind: 'svg', assetId: 'outside', x: 120, y: 110, width: 20, height: 20 },
  ];
  project.document.export = { rows: project.document.export.rows, scope: 'panels', regions: ['a'] };
  const panel = regionProject(project, 'a');
  assert.deepEqual(panel.objects.map(object => object.id), ['a']);
  assert.deepEqual(panel.assets.map(item => item.id), ['inside']);
  assert.equal(panel.objects[0].children[1].start.objectId, 'svg-in');
  assert.equal(panel.objects[0].children[1].end, null);
  assert.deepEqual(panel.document.export.regions, []);
  assert.throws(() => regionProject(project, 'svg-out'), InputError);
});

test('preflight measures printed text and image resolution through every ancestor scale', () => {
  const project = createProject();
  const text = (id, fontSize, extra = {}) => ({ ...base, id, name: id, kind: 'text', x: 300, y: 300, width: 80, height: 20, fill: '#000000',
    text: 'Label', fontFamily: 'IBM Plex Sans', fontSize, fontWeight: 'normal', textAlign: 'left', ...extra });
  const image = (id, extra = {}) => ({ ...base, id, name: id, kind: 'image', mediaId: 'image-' + 'a'.repeat(64), x: 0, y: 0, width: 300, height: 300,
    cropX: 0, cropY: 0, cropWidth: 300, cropHeight: 300, flipX: false, flipY: false, ...extra });
  project.objects = [
    text('five-point', 20 / 3),
    text('six-point', 8),
    { ...base, id: 'shrunk', name: 'shrunk', kind: 'group', x: 300, y: 400, width: 100, height: 40, scaleX: 1, scaleY: 0.5, children: [text('nested-small', 12, { x: 0, y: 0 })] },
    { ...base, id: 'doubled', name: 'doubled', kind: 'group', x: 400, y: 400, width: 600, height: 600, scaleX: 2, scaleY: 2, children: [
      image('at-300', { width: 300, height: 300, cropWidth: 1875, cropHeight: 1875 }),
      image('at-150', { width: 300, height: 300, cropWidth: 937, cropHeight: 937 }),
    ] },
    image('flat-300', { x: 700, y: 300, width: 96, height: 96, cropWidth: 300, cropHeight: 300 }),
    { ...base, id: 'off', name: 'off', kind: 'rect', x: -20, y: 100, width: 100, height: 50 },
  ];
  const findings = preflight(project);
  const byId = Object.fromEntries(findings.map(item => [item.objectId + ':' + item.kind, item.value]));
  assert.equal(byId['five-point:small-text'], 5);
  assert.equal(byId['six-point:small-text'], undefined);
  assert.equal(byId['nested-small:small-text'], 4.5);
  assert.equal(byId['at-300:low-resolution'], undefined);
  assert.equal(byId['at-150:low-resolution'], 150);
  assert.equal(byId['flat-300:low-resolution'], undefined);
  assert.equal(byId['off:off-page'], 0);
  assert.equal(byId['doubled:off-page'], 0);
  assert.deepEqual(preflight(project, { regionId: 'doubled' }).map(item => item.objectId), ['at-150']);
  // Nature allows 5 pt text, so the 5 pt label passes there but 4.5 pt still fails.
  const nature = preflight(project, JOURNAL_CHECKS.nature).filter(item => item.kind === 'small-text').map(item => item.objectId);
  assert.deepEqual(nature, ['nested-small']);
});
