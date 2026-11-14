// Nested structure against the built app (`npm start`): two-level isolation, the layer tree's keyboard
// moves, nested image replacement under a transformed group, nested connector targets, constant
// strokes under identity groups and mixed inspector geometry.
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { png } from './fixtures/render-corpus.mjs';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/layers';
await mkdir(reportDirectory, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? { executablePath: process.env.OPENRENDER_BROWSER_EXECUTABLE } : {}) });
const results = [];

async function scenario(name, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(base);
    await run(page);
    assert.deepEqual(errors, []);
    results.push({ name, pass: true });
    console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, pass: false, error: error.stack ?? String(error) });
    console.error('FAIL ' + name + ' ' + error.message);
    await page.screenshot({ path: reportDirectory + '/failure-' + results.length + '.png', fullPage: true }).catch(() => undefined);
  } finally { await context.close(); }
}

// Quiescent: nothing saving or failed (a restored figure shows Saved locally as idle), shell usable.
const settled = async page => { await page.waitForTimeout(700); await page.locator('.save-status.status-saved, .save-status.status-idle').waitFor(); await page.locator('.app-shell:not([inert])').waitFor(); };
const project = async page => {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const path = reportDirectory + '/current.obf.json';
  await (await waiting).saveAs(path);
  return JSON.parse(await readFile(path, 'utf8'));
};
const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const rect = (id, x, y, extra = {}) => ({ ...common, id, name: id, kind: 'rect', x, y, width: 60, height: 40, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra });
const group = (id, x, y, width, height, children, extra = {}) => ({ ...common, id, name: id, kind: 'group', x, y, width, height, fill: null, stroke: null, strokeWidth: 0, children, ...extra });
async function open(page, change) {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
  const file = await project(page);
  change(file);
  await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'fixture.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
  return file;
}
async function at(page, file) {
  const box = await page.locator('canvas.upper-canvas').boundingBox();
  const zoom = box.width / file.document.width;
  return (x, y) => ({ x: box.x + x * zoom, y: box.y + y * zoom });
}
const selectedName = page => page.getByLabel('Layer name').inputValue();
const breadcrumb = page => page.locator('.isolation-breadcrumb li').allInnerTexts();
// Document transform of an object at any depth: translate, rotate, then scale, through every ancestor.
function world(objects, id, parent = [1, 0, 0, 1, 0, 0]) {
  for (const object of objects) {
    const r = object.angle * Math.PI / 180, [a, b, c, d, e, f] = parent;
    const own = [Math.cos(r) * object.scaleX, Math.sin(r) * object.scaleX, -Math.sin(r) * object.scaleY, Math.cos(r) * object.scaleY, object.x, object.y];
    const matrix = [a * own[0] + c * own[1], b * own[0] + d * own[1], a * own[2] + c * own[3], b * own[2] + d * own[3], a * own[4] + c * own[5] + e, b * own[4] + d * own[5] + f];
    if (object.id === id) return matrix;
    if (object.children) { const found = world(object.children, id, matrix); if (found) return found; }
  }
  return null;
}
const corners = (objects, id, size) => { const m = world(objects, id); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) =>
  [m[0] * sx * size.width / 2 + m[2] * sy * size.height / 2 + m[4], m[1] * sx * size.width / 2 + m[3] * sy * size.height / 2 + m[5]]); };
const find = (objects, id) => { for (const object of objects) { if (object.id === id) return object; const below = object.children && find(object.children, id); if (below) return below; } return null; };

await scenario('double-click opens two nested levels; members are pointer-selectable, others are not; Escape restores every flag', async page => {
  const file = await open(page, figure => {
    figure.objects = [rect('outside', 200, 200),
      group('outer', 600, 450, 320, 220, [rect('member', -100, -60), group('inner', 60, 40, 160, 100, [rect('leaf', 30, 20), rect('leaf-two', -40, -20)])], { angle: 20 })];
  });
  const point = await at(page, file);
  const leaf = world(file.objects, 'leaf'), inner = world(file.objects, 'inner');
  await page.mouse.dblclick(point(inner[4], inner[5]).x, point(inner[4], inner[5]).y);
  assert.deepEqual(await breadcrumb(page), ['Page', 'outer']);
  await page.mouse.dblclick(point(leaf[4], leaf[5]).x, point(leaf[4], leaf[5]).y);
  assert.deepEqual(await breadcrumb(page), ['Page', 'outer', 'inner']);
  await page.mouse.click(point(leaf[4], leaf[5]).x, point(leaf[4], leaf[5]).y);
  assert.equal(await selectedName(page), 'leaf');
  // The unrelated object takes no pointer events while a group is open.
  await page.mouse.click(point(200, 200).x, point(200, 200).y);
  assert.notEqual(await page.getByLabel('Layer name').count() ? await selectedName(page) : '', 'outside');
  await page.keyboard.press('Escape');
  assert.deepEqual(await breadcrumb(page), ['Page', 'outer']);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.isolation-breadcrumb').count(), 0);
  await page.mouse.click(point(200, 200).x, point(200, 200).y);
  assert.equal(await selectedName(page), 'outside');
  // The dimming overlay is never part of an export: the saved figure is unchanged by isolation.
  const saved = await project(page);
  assert.deepEqual(saved.objects.map(object => object.id), ['outside', 'outer']);
  assert.deepEqual(find(saved.objects, 'leaf').x, 30);
});

await scenario('the tree reorders with Alt+Up and reparents with Alt+Left and Alt+Right, keeping document placement', async page => {
  const file = await open(page, figure => {
    figure.objects = [group('holder', 200, 600, 120, 80, [rect('held', 0, 0)]),
      group('panel', 700, 420, 300, 200, [rect('a', -60, 0), rect('b', 60, 0)], { angle: 30, scaleX: 1.5, scaleY: 1.5 }), rect('loose', 300, 300, { angle: 15 })];
    figure.document.export = { ...figure.document.export, scope: 'panels', regions: ['panel'] };
  });
  const before = corners(file.objects, 'loose', { width: 60, height: 40 });
  await page.getByRole('tab', { name: /^Layers/ }).click();
  const row = name => page.getByRole('treeitem', { name, exact: true });
  await row('loose').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await settled(page);
  let saved = await project(page);
  assert.equal(find(saved.objects, 'panel').children.at(-1).id, 'loose');
  corners(saved.objects, 'loose', { width: 60, height: 40 }).forEach(([x, y], index) =>
    assert.ok(Math.abs(x - before[index][0]) <= 0.01 && Math.abs(y - before[index][1]) <= 0.01, 'corner ' + index));
  await page.getByRole('button', { name: 'Expand panel' }).click();
  await row('loose').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await settled(page);
  saved = await project(page);
  assert.deepEqual(find(saved.objects, 'panel').children.map(child => child.id), ['a', 'loose', 'b']);
  await row('loose').focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await settled(page);
  saved = await project(page);
  assert.deepEqual(saved.objects.map(object => object.id), ['holder', 'panel', 'loose']);
  // Nesting the export panel into the group behind it removes it from the export settings in the same step.
  await row('panel').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await settled(page);
  saved = await project(page);
  assert.deepEqual(saved.objects.map(object => object.id), ['holder', 'loose']);
  assert.deepEqual(find(saved.objects, 'holder').children.map(child => child.id), ['held', 'panel']);
  assert.deepEqual(saved.document.export.regions, []);
  await page.getByTestId('undo').click();
  await settled(page);
  saved = await project(page);
  assert.deepEqual(saved.objects.map(object => object.id), ['holder', 'panel', 'loose']);
  assert.deepEqual(saved.document.export.regions, ['panel']);
});

await scenario('a nested image is replaced in place under a translated, rotated and scaled parent, twice', async page => {
  const first = png(40, 30, (x, y) => [x * 6, y * 8, 90, 255]);
  const firstId = 'image-' + createHash('sha256').update(first).digest('hex');
  const file = await open(page, figure => {
    figure.media = [{ id: firstId, name: 'first.png', mimeType: 'image/png', data: first.toString('base64'), width: 40, height: 30 }];
    figure.objects = [group('frame', 600, 400, 360, 240, [rect('sibling', -120, -60),
      { ...common, id: 'photo', name: 'photo', kind: 'image', mediaId: firstId, x: 60, y: 30, width: 40, height: 30, scaleX: 3, scaleY: 3, angle: 10,
        fill: null, stroke: null, strokeWidth: 0, cropX: 0, cropY: 0, cropWidth: 40, cropHeight: 30, flipX: false, flipY: false }],
      { angle: -25, scaleX: 1.25, scaleY: 1.25 })];
  });
  const before = corners(file.objects, 'photo', { width: 40, height: 30 });
  await page.getByRole('tab', { name: /^Layers/ }).click();
  await page.getByRole('button', { name: 'Expand frame' }).click();
  for (const [index, color] of [[0, 30], [1, 200]]) {
    // The tree may have been rebuilt collapsed by the previous replacement.
    const expand = page.getByRole('button', { name: 'Expand frame' });
    if (await expand.count()) await expand.click();
    await page.getByRole('treeitem', { name: 'photo', exact: true }).locator('.layer-main').click();
    const next = png(80, 60, (x, y) => [color, x * 3, y * 4, 255]);
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await page.getByRole('complementary', { name: 'Figure inspector' }).getByRole('button', { name: 'Replace image', exact: true }).click().catch(() => undefined);
    await page.locator('input[type=file][accept*="image/png"]').setInputFiles({ name: `next-${index}.png`, mimeType: 'image/png', buffer: next });
    await settled(page);
    const saved = await project(page);
    const frame = find(saved.objects, 'frame'), photo = find(saved.objects, 'photo') ?? frame.children[1];
    assert.equal(frame.children.indexOf(photo), 1);
    assert.deepEqual([frame.x, frame.y, frame.width, frame.height], [file.objects[0].x, file.objects[0].y, file.objects[0].width, file.objects[0].height]);
    assert.deepEqual([frame.children[0].x, frame.children[0].y], [-120, -60]);
    corners(saved.objects, photo.id, { width: photo.width, height: photo.height })
      .forEach(([x, y], corner) => {
        const [x0, y0] = before[corner];
        assert.ok(Math.abs(x - x0) <= 0.01 && Math.abs(y - y0) <= 0.01, `replacement ${index} corner ${corner}`);
      });
    await page.getByRole('tab', { name: /^Layers/ }).click();
  }
});

await scenario('connectors follow nested targets, constant strokes hold under identity groups and legacy scaled children keep 4 px', async page => {
  const file = await open(page, figure => {
    figure.objects = [
      group('plain', 300, 300, 200, 120, [rect('constant', 0, 0, { strokeWidth: 2 })]),
      group('doubled', 750, 300, 200, 120, [rect('legacy', 0, 0, { strokeWidth: 2 })], { scaleX: 2, scaleY: 2 }),
      { ...common, id: 'link', name: 'link', kind: 'connector', x: 525, y: 300, width: 450, height: 10, fill: null, stroke: '#263238', strokeWidth: 2,
        points: [-225, 0, 225, 0], start: { objectId: 'constant', site: 'right' }, end: { objectId: 'legacy', site: 'left' }, routing: 'straight' },
    ];
  });
  const point = await at(page, file);
  await page.mouse.dblclick(point(300, 300).x, point(300, 300).y);
  await page.mouse.click(point(300, 300).x, point(300, 300).y);
  assert.equal(await selectedName(page), 'constant');
  await page.getByLabel('W', { exact: true }).fill('120');
  await page.keyboard.press('Enter');
  await settled(page);
  let saved = await project(page);
  const constant = find(saved.objects, 'constant');
  assert.deepEqual([constant.strokeWidth, constant.scaleX, constant.width], [2, 1, 120], 'a resize under identity groups keeps the 2 px stroke');
  const legacy = find(saved.objects, 'legacy');
  assert.deepEqual([legacy.strokeWidth, find(saved.objects, 'doubled').scaleX], [2, 2], 'the legacy child still renders 4 px under its scale-2 parent');
  const link = find(saved.objects, 'link');
  const right = world(saved.objects, 'constant');
  // W is the geometric width (120 px, stroke excluded); the right site is the outer edge of the drawn box,
  // half the constant 2 px stroke beyond it.
  assert.ok(Math.abs(link.x + link.points[0] - (right[4] + 60 + constant.strokeWidth / 2)) < 0.5, 'the connector start follows the resized nested target');
  await page.keyboard.press('Escape');
  await page.keyboard.down('Shift');
  await page.mouse.click(point(300, 300).x, point(300, 300).y);
  await page.mouse.click(point(750, 300).x, point(750, 300).y);
  await page.keyboard.up('Shift');
  assert.equal(await page.getByLabel('X', { exact: true }).inputValue(), '');
  assert.equal(await page.getByLabel('W', { exact: true }).inputValue(), '');
  saved = await project(page);
  assert.deepEqual(find(saved.objects, 'link').start, { objectId: 'constant', site: 'right' });
});

await writeFile(reportDirectory + '/results.json', JSON.stringify(results, null, 2) + '\n');
await browser.close();
if (results.some(result => !result.pass)) process.exit(1);
