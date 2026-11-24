// Authoring against the built app (`npm start`): physical display units in numeric fields, components
// edited through an instance, repeats with a stationary first copy, smart guides inside a scaled nested
// group and through a moved, turned and scaled group chain at two zoom levels, grid priority, template
// components, instance tints, and the selection restored by undo of a nested group.
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/authoring';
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
    results.push({ name, pass: true }); console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, pass: false, error: error.stack ?? String(error) }); console.error('FAIL ' + name + ' ' + error.message);
    await page.screenshot({ path: reportDirectory + '/failure-' + results.length + '.png', fullPage: true }).catch(() => undefined);
  } finally { await context.close(); }
}

// Quiescent: nothing saving or failed (a restored figure shows Saved locally as idle), shell usable.
const settled = async page => { await page.waitForTimeout(700); await page.locator('.save-status.status-saved, .save-status.status-idle').waitFor(); await page.locator('.app-shell:not([inert])').waitFor(); };
const save = async (page, name = 'current.obf.json') => {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const path = reportDirectory + '/' + name;
  await (await waiting).saveAs(path);
  return path;
};
const project = async page => JSON.parse(await readFile(await save(page), 'utf8'));
const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const rect = (id, x, y, extra = {}) => ({ ...common, id, name: id, kind: 'rect', x, y, width: 40, height: 40, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra });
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
// The palette focuses its field on the next frame: the command is typed once the field has the focus,
// and run once the field shows it; the palette closes when it runs.
const palette = async (page, command) => {
  await page.keyboard.press('Control+k');
  const field = page.getByRole('combobox', { name: 'Search commands' });
  await field.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'command-query');
  await page.keyboard.type(command);
  assert.equal(await field.inputValue(), command);
  await page.keyboard.press('Enter');
  await field.waitFor({ state: 'hidden' });
};
const screen = async (page, file) => {
  const box = await page.locator('canvas.upper-canvas').boundingBox(), zoom = box.width / file.document.width;
  const shown = Number((await page.locator('.zoom-value').innerText()).replace('%', '')) / 100;
  // The label rounds to whole percents; a zoom reached by zoomTo is exact.
  assert.ok(Math.abs(zoom - shown) <= 0.005 + 1e-9, `the canvas is drawn at the shown zoom (${zoom} for ${shown})`);
  return (x, y) => ({ x: box.x + x * zoom, y: box.y + y * zoom });
};
// Exactly `percent`: down to the 10 % floor, then up in whole 10 % steps. Callers check the drawn scale
// against the document width (screen()).
const zoomTo = async (page, percent) => {
  const now = async () => Number((await page.locator('.zoom-value').innerText()).replace('%', ''));
  const controls = page.locator('.zoom-controls');
  for (let guard = 0; guard < 40 && await now() > 10; guard++) await controls.getByRole('button', { name: 'Zoom out', exact: true }).click();
  for (let guard = 0; guard < 40 && await now() < percent; guard++) await controls.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.equal(await now(), percent, 'zoom reached ' + percent);
};
// Scrolls the workspace so that page point (x, y) is in the middle of the view.
const focusOn = (page, x, y, percent) => page.getByTestId('workspace').evaluate((element, [x, y, zoom]) => {
  const canvas = element.querySelector('canvas.upper-canvas').getBoundingClientRect(), view = element.getBoundingClientRect();
  element.scrollLeft += canvas.left + x * zoom - (view.left + view.width / 2);
  element.scrollTop += canvas.top + y * zoom - (view.top + view.height / 2);
}, [x, y, percent / 100]);

await scenario('a millimetre figure shows and accepts millimetres; 0.5 pt is two thirds of a pixel; values survive reopening', async page => {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create at this size', exact: true }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
  await page.getByTestId('add-rectangle').click(); await settled(page);
  await page.getByLabel('W', { exact: true }).fill('89'); await page.keyboard.press('Enter'); await settled(page);
  await page.getByLabel('Stroke width', { exact: true }).fill('0.5pt'); await page.keyboard.press('Enter'); await settled(page);
  const check = async () => {
    const saved = await project(page), shape = saved.objects.at(-1);
    assert.equal(saved.document.displayUnit, 'mm');
    assert.ok(Math.abs(shape.width * shape.scaleX - 336.37795) < 0.01, String(shape.width));
    assert.ok(Math.abs(shape.strokeWidth - 2 / 3) < 1e-3, String(shape.strokeWidth));
  };
  await check();
  assert.equal(await page.getByLabel('W', { exact: true }).inputValue(), '89');
  await page.reload(); await page.getByTestId('workspace').waitFor().catch(async () => {
    await page.locator('.recent-list button').first().click(); await page.getByTestId('workspace').waitFor();
  });
  await settled(page);
  await check();
});

await scenario('a component is edited through one instance and every instance follows; detach gives an independent group', async page => {
  await open(page, file => {
    file.objects = [{ ...common, id: 'cell', name: 'Cell', kind: 'group', x: 300, y: 300, width: 100, height: 60, fill: null, stroke: null, strokeWidth: 0,
      children: [rect('membrane', 0, 0, { width: 100, height: 60 }), rect('nucleus', 10, 0, { width: 20, height: 20 })] }];
  });
  const point = await screen(page, await project(page));
  await page.mouse.click(point(300, 300).x, point(300, 300).y);
  await palette(page, 'Make component'); await settled(page);
  await page.getByRole('tab', { name: /^Styles/ }).click();
  await page.getByRole('listbox', { name: 'Components' }).focus();
  await page.keyboard.press('Enter'); await settled(page);
  let saved = await project(page);
  assert.equal(saved.components.length, 1);
  assert.equal(saved.objects.filter(object => object.kind === 'component').length, 2);
  await page.mouse.dblclick(point(300, 300).x, point(300, 300).y);
  await page.locator('.isolation-breadcrumb').waitFor();
  await page.mouse.dblclick(point(300, 300).x, point(300, 300).y);
  await page.mouse.click(point(310, 300).x, point(310, 300).y);
  for (let step = 0; step < 10; step++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await settled(page);
  saved = await project(page);
  const nucleus = saved.components[0].object.children.find(child => child.name === 'nucleus');
  assert.equal(Math.round(nucleus.x), 20, 'the definition changed');
  assert.equal(saved.objects.filter(object => object.kind === 'component').length, 2, 'both instances stay instances');
  await page.mouse.click(point(300, 300).x, point(300, 300).y);
  await palette(page, 'Detach instance'); await settled(page);
  saved = await project(page);
  assert.ok(saved.objects.some(object => object.kind === 'group' && object.children[0]?.children?.some(child => child.name === 'nucleus' && child.id !== 'nucleus')));
});

await scenario('a repeat keeps its first copy in place when its count changes, refuses an out-of-range count, and expands', async page => {
  const file = await open(page, figure => { figure.objects = [rect('dot', 200, 150)]; });
  const point = await screen(page, file);
  await page.mouse.click(point(200, 150).x, point(200, 150).y);
  await page.locator('.application-menu-bar details').filter({ has: page.locator('summary', { hasText: 'Edit' }) }).locator('summary').click();
  await page.getByRole('menuitem', { name: 'Repeat in a row', exact: true }).click(); await settled(page);
  await page.getByLabel('Copies', { exact: true }).fill('12'); await page.keyboard.press('Enter'); await settled(page);
  let saved = await project(page);
  const repeat = saved.objects[0];
  assert.equal(repeat.arrangement.count, 12);
  assert.ok(Math.abs(repeat.x + repeat.source.x - 200) < 0.5 && Math.abs(repeat.y + repeat.source.y - 150) < 0.5, 'the first copy did not move');
  await page.getByLabel('Copies', { exact: true }).fill('201'); await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  saved = await project(page);
  assert.equal(saved.objects[0].arrangement.count, 12, 'the refused count left the repeat as it was');
  await palette(page, 'Split into separate objects');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Split', exact: true }).click(); await settled(page);
  saved = await project(page);
  assert.equal(saved.objects[0].kind, 'group');
  assert.equal(saved.objects[0].children.length, 12);
});

await scenario('smart guides inside a scaled nested group (with hidden and locked members present) snap to a member edge at 50 % and 200 %, and nothing reaches the export', async page => {
  const file = await open(page, figure => {
    figure.objects = [{ ...common, id: 'frame', name: 'frame', kind: 'group', x: 500, y: 400, width: 200, height: 160, scaleX: 2, scaleY: 2, fill: null, stroke: null, strokeWidth: 0,
      children: [rect('moving', -60, 50), rect('target', 40, 0), rect('hidden', -10, -60, { visible: false }), rect('fixed', 60, -60, { locked: true })] }];
  });
  for (const percent of [50, 200]) {
    await zoomTo(page, percent);
    await focusOn(page, 500, 400, percent);
    const point = await screen(page, file);
    const page2 = (x, y) => point(500 + 2 * x, 400 + 2 * y);
    await page.mouse.dblclick(page2(-60, 50).x, page2(-60, 50).y);
    await page.locator('.isolation-breadcrumb').waitFor();
    const before = (await project(page)).objects[0].children.find(child => child.id === 'moving');
    // Drag so the moving member's left edge lands one screen pixel from the target's left edge.
    const start = page2(before.x, before.y), dx = (40 - before.x) * 2 * (percent / 100) + 1;
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 5, start.y, { steps: 2 });
    await page.mouse.move(start.x + dx, start.y, { steps: 6 });
    await page.mouse.up(); await settled(page);
    const moved = (await project(page)).objects[0].children.find(child => child.id === 'moving');
    assert.ok(Math.abs(moved.x - 40) < 1e-6, `${percent}%: snapped to the target's edge (${moved.x})`);
    await page.getByTestId('undo').click(); await settled(page);
    await page.keyboard.press('Escape');
  }
  const svg = await readFile(await (async () => {
    const waiting = page.waitForEvent('download'); await page.getByTestId('export-svg').click();
    const path = reportDirectory + '/guides.svg'; await (await waiting).saveAs(path); return path;
  })(), 'utf8');
  assert.ok(!svg.includes('0.62)') && !/2b87cc/i.test(svg), 'no overlay or guide in the export');
});

// A moved, turned and scaled chain: `outer` (90°, ×1.5) holds `inner` (moved, ×1.2) whose members are
// dragged. Positions are checked in the members' own coordinates, from page points computed through
// both groups' transforms.
const outerSpec = { x: 700, y: 250, angle: 90, scaleX: 1.5, scaleY: 1.5 };
const innerSpec = { x: 10, y: -20, angle: 0, scaleX: 1.2, scaleY: 1.2 };
const chain = [outerSpec, innerSpec];
// The page point of (x, y) given in the innermost group's coordinates.
const world = (x, y) => chain.reduceRight((point, group) => {
  const radians = group.angle * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  const sx = point.x * group.scaleX, sy = point.y * group.scaleY;
  return { x: group.x + sx * cos - sy * sin, y: group.y + sx * sin + sy * cos };
}, { x, y });
const SCALE = outerSpec.scaleX * innerSpec.scaleX;
const nestedFigure = () => [
  { ...common, id: 'outer', name: 'outer', kind: 'group', ...outerSpec, width: 400, height: 400, fill: null, stroke: null, strokeWidth: 0, children: [
    { ...common, id: 'inner', name: 'inner', kind: 'group', ...innerSpec, width: 300, height: 300, fill: null, stroke: null, strokeWidth: 0, children: [
      rect('moving', -80, 60), rect('target', 40, -60), rect('pinned', -20, -60, { locked: true }), rect('ghost', -50, -120, { visible: false }),
      { ...common, id: 'veil', name: 'veil', kind: 'group', x: 10, y: 100, width: 40, height: 40, visible: false, fill: null, stroke: null, strokeWidth: 0, children: [rect('veiled', 0, 0)] },
      { ...common, id: 'cluster', name: 'cluster', kind: 'group', x: 100, y: 20, width: 40, height: 20, fill: null, stroke: null, strokeWidth: 0,
        children: [rect('left', -10, 0, { width: 20, height: 20 }), rect('right', 10, 0, { width: 20, height: 20 })] },
    ] },
  ] },
  rect('anchor', 1100, 60),
  { ...common, id: 'link', name: 'link', kind: 'connector', x: 861, y: 90, width: 478, height: 61, fill: null, stroke: '#263238', strokeWidth: 2,
    points: [622, 121, 1100, 60], start: { objectId: 'moving', site: 'center' }, end: { objectId: 'anchor', site: 'center' }, routing: 'straight' },
];
const member = (file, id) => {
  let found = null;
  const visit = objects => objects.forEach(object => { if (object.id === id) found = object; if (object.kind === 'group') visit(object.children); });
  visit(file.objects);
  return found;
};
// Opens `outer`, then `inner`, at the moving member, unless they are open already.
async function enterInner(page, file) {
  if (await page.locator('.isolation-breadcrumb li').count() === 3) return;
  for (let guard = 0; guard < 3 && await page.locator('.isolation-breadcrumb').count(); guard++) await page.keyboard.press('Escape');
  // At the target member: the connector starts at the moving member's centre and is drawn above both groups.
  const at = (await screen(page, file))(world(40, -60).x, world(40, -60).y);
  await page.mouse.dblclick(at.x, at.y);
  await page.locator('.isolation-breadcrumb li').nth(1).waitFor();
  await page.mouse.dblclick(at.x, at.y);
  await page.locator('.isolation-breadcrumb li').nth(2).waitFor();
}
// Drags member `id` (at local `from`) along its local x axis to `toX`, `offset` screen pixels further,
// and returns the saved figure; the drag is then undone.
async function dragMember(page, file, id, from, toX, offset, percent, { bypass = false } = {}) {
  await enterInner(page, file);
  const point = await screen(page, file), unit = 1 / (SCALE * percent / 100);
  const start = point(world(from.x, from.y).x, world(from.x, from.y).y);
  const end = point(world(toX + offset * unit, from.y).x, world(toX + offset * unit, from.y).y);
  if (bypass) await page.keyboard.down('Control');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + (end.x - start.x) * 0.1, start.y + (end.y - start.y) * 0.1, { steps: 2 });
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  if (bypass) await page.keyboard.up('Control');
  await settled(page);
  const saved = await project(page);
  await page.getByTestId('undo').click(); await settled(page);
  return saved;
}

await scenario('nested smart guides through a moved, turned and scaled chain at 50 % and 200 %: siblings and locked members snap, hidden ones and the moving object do not, the tolerance is in screen pixels, Ctrl bypasses, connectors follow and nothing reaches the export', async page => {
  const file = await open(page, figure => { figure.document.width = 1200; figure.document.height = 800; figure.objects = nestedFigure(); });
  for (const percent of [50, 200]) {
    await zoomTo(page, percent);
    await focusOn(page, 700, 280, percent);
    const unit = 1 / (SCALE * percent / 100), close = (value, expected, slack, message) => assert.ok(Math.abs(value - expected) <= slack, `${percent}%: ${message} (${value}, expected ${expected})`);
    const moving = { x: -80, y: 60 };
    // A visible sibling: one and three screen pixels away both snap exactly; six do not.
    for (const offset of [1, 3]) close(member(await dragMember(page, file, 'moving', moving, 40, offset, percent), 'moving').x, 40, 1e-6, `snapped to the target from ${offset} px`);
    const far = member(await dragMember(page, file, 'moving', moving, 40, 6, percent), 'moving').x;
    close(far, 40 + 6 * unit, 0.75 * unit, 'six screen pixels is beyond the tolerance');
    assert.ok(Math.abs(far - 40) > 2 * unit, `${percent}%: not snapped from six pixels`);
    // Ctrl (or Cmd) bypasses snapping for the drag.
    const free = member(await dragMember(page, file, 'moving', moving, 40, 2, percent, { bypass: true }), 'moving').x;
    close(free, 40 + 2 * unit, 0.75 * unit, 'Ctrl drag is not snapped');
    // A locked but visible member is a target; a hidden member and a member of a hidden group are not.
    close(member(await dragMember(page, file, 'moving', moving, -20, 1, percent), 'moving').x, -20, 1e-6, 'snapped to the locked member');
    const ghost = member(await dragMember(page, file, 'moving', moving, -50, 2, percent), 'moving').x;
    assert.ok(Math.abs(ghost + 50) > 1 * unit, `${percent}%: the hidden member is no target (${ghost})`);
    const veiled = member(await dragMember(page, file, 'moving', moving, 10, 2, percent), 'moving').x;
    assert.ok(Math.abs(veiled - 10) > 1 * unit, `${percent}%: a member of a hidden group is no target (${veiled})`);
    // The moving group itself and its own members never attract it back: 3.5 px is inside the tolerance.
    const cluster = member(await dragMember(page, file, 'cluster', { x: 100, y: 20 }, 100, 3.5, percent), 'cluster').x;
    close(cluster, 100 + 3.5 * unit, 0.75 * unit, 'the moving group is not snapped to where it started');
    // The connector attached to the moved member follows it, on the page (its points are stored about its own centre).
    const snapped = await dragMember(page, file, 'moving', moving, 40, 1, percent);
    // Where the member actually is (a page-x guide may also have aligned it), through both groups.
    const placed = member(snapped, 'moving'), link = snapped.objects.find(object => object.id === 'link'), centre = world(placed.x, placed.y);
    close(placed.x, 40, 1e-6, 'snapped before the connector check');
    close(link.x + link.points[0], centre.x, 0.5, 'connector start x follows'); close(link.y + link.points[1], centre.y, 0.5, 'connector start y follows');
  }
  const svg = await readFile(await (async () => {
    const waiting = page.waitForEvent('download'); await page.getByTestId('export-svg').click();
    const path = reportDirectory + '/nested-guides.svg'; await (await waiting).saveAs(path); return path;
  })(), 'utf8');
  assert.ok(!svg.includes('0.62)') && !/2b87cc/i.test(svg) && !svg.includes('Offset'), 'no guide, dimming or readout in the export');
});

await scenario('with grid snapping on, the page grid wins over smart guides for a member of a turned and scaled group', async page => {
  const file = await open(page, figure => {
    figure.document.width = 1200; figure.document.height = 800; figure.objects = nestedFigure();
    figure.settings.grid = { ...figure.settings.grid, enabled: true, size: 20, snap: true };
  });
  await zoomTo(page, 100);
  await focusOn(page, 700, 280, 100);
  const saved = await dragMember(page, file, 'moving', { x: -80, y: 60 }, 40, 1, 100);
  const moved = member(saved, 'moving'), centre = world(moved.x, moved.y);
  for (const value of [centre.x, centre.y]) assert.ok(Math.abs(value / 20 - Math.round(value / 20)) < 1e-6, `the centre is on the page grid (${centre.x}, ${centre.y})`);
  assert.ok(Math.abs(moved.x - 40) > 0.5, 'the grid, not the sibling edge, decided the position');
});

await scenario('the pathway template places its receptor as a component; a second receptor follows an edit, and detaching gives a plain copy', async page => {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('dialog').getByRole('tab', { name: /^Use a template/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Pathway mechanism/ }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
  let saved = await project(page);
  assert.deepEqual(saved.components.map(item => [item.id, item.naturalSize.width, item.naturalSize.height]), [['receptor', 190, 120]]);
  const receptor = saved.objects.find(object => object.kind === 'component');
  assert.deepEqual([receptor.x, receptor.y, receptor.width, receptor.height], [540, 410, 190, 120]);
  await page.getByRole('tab', { name: /^Styles/ }).click();
  await page.getByRole('listbox', { name: 'Components' }).focus();
  await page.keyboard.press('Enter'); await settled(page);
  saved = await project(page);
  assert.equal(saved.objects.filter(object => object.kind === 'component').length, 2);
  // Open the template receptor and recolour its body: both receptors draw the new body.
  const point = await screen(page, saved);
  const at = point(470, 370);
  await page.mouse.dblclick(at.x, at.y);
  await page.locator('.isolation-breadcrumb').waitFor();
  await page.mouse.dblclick(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await page.getByRole('tab', { name: 'Style', exact: true }).click();
  await page.getByLabel('Fill', { exact: true }).fill('#fde68a');
  // Escape belongs to a focused field; leave the field before closing the open groups.
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  for (let guard = 0; guard < 3 && await page.locator('.isolation-breadcrumb').count(); guard++) await page.keyboard.press('Escape');
  await settled(page);
  saved = await project(page);
  assert.equal(saved.components[0].object.children[0].fill, '#fde68a');
  assert.equal(saved.components[0].object.children[1].text, 'Receptor');
  assert.deepEqual(saved.objects.filter(object => object.kind === 'component').map(object => [object.width, object.height]), [[190, 120], [190, 120]]);
  await page.mouse.click(point(540, 410).x, point(540, 410).y);
  await palette(page, 'Detach instance'); await settled(page);
  saved = await project(page);
  const plain = saved.objects.find(object => object.kind === 'group' && object.name === 'Receptor');
  assert.ok(plain && plain.children[0].children[0].fill === '#fde68a' && plain.children[0].children[0].id !== saved.components[0].object.children[0].id);
  assert.equal(saved.objects.filter(object => object.kind === 'component').length, 1, 'the other receptor stays an instance');
});

const undoLabel = async page => {
  const menu = page.getByRole('navigation', { name: 'Application menu' });
  await menu.locator('summary', { hasText: /^Edit$/ }).click();
  const label = (await menu.getByRole('menuitem', { name: /^Undo/ }).locator('span').first().innerText()).trim();
  await page.keyboard.press('Escape');
  return label;
};

await scenario('instance tint by keyboard: literal, palette link that follows the swatch, clear; one step each, no-op unchanged, survives reopen and reaches the export', async page => {
  const file = await open(page, figure => {
    figure.styles.colors = [{ id: 'accent', name: 'Accent', color: '#087f8c' }];
    figure.components = [{ id: 'cell', name: 'Cell', naturalSize: { width: 100, height: 60 }, object: rect('body', 0, 0, { width: 100, height: 60, fill: '#ffffff' }) }];
    figure.objects = [{ ...common, id: 'a', name: 'a', kind: 'component', x: 300, y: 300, width: 100, height: 60, fill: null, stroke: null, strokeWidth: 0, componentId: 'cell', tint: null },
      { ...common, id: 'b', name: 'b', kind: 'component', x: 600, y: 300, width: 100, height: 60, fill: null, stroke: null, strokeWidth: 0, componentId: 'cell', tint: { color: '#087f8c' } }];
  });
  const point = await screen(page, file);
  await page.mouse.click(point(300, 300).x, point(300, 300).y);
  await page.getByRole('tab', { name: 'Style', exact: true }).click();
  const picker = page.getByLabel('Tint color', { exact: true }), link = page.getByLabel('Palette color', { exact: true });
  await picker.focus();
  await picker.fill('#ff0000');
  await page.keyboard.press('Tab');
  await settled(page);
  let saved = await project(page);
  assert.deepEqual(saved.objects[0].tint, { color: '#ff0000' });
  assert.equal(await undoLabel(page), 'Undo Change tint');
  // The same colour again records nothing: one Undo goes straight back to no tint.
  await picker.focus(); await picker.fill('#ff0000'); await page.keyboard.press('Tab'); await page.waitForTimeout(400);
  await page.getByTestId('undo').click(); await settled(page);
  assert.equal((await project(page)).objects[0].tint, null);
  await page.getByTestId('redo').click(); await settled(page);
  assert.deepEqual((await project(page)).objects[0].tint, { color: '#ff0000' });
  await page.mouse.click(point(300, 300).x, point(300, 300).y);
  // Link the palette colour with the keyboard.
  await link.focus();
  await page.keyboard.press('ArrowDown');
  await settled(page);
  saved = await project(page);
  assert.deepEqual(saved.objects[0].tint, { color: '#087f8c', ref: 'accent' });
  assert.equal(await undoLabel(page), 'Undo Link tint');
  // The swatch changes the linked tint only; the unlinked instance of the same colour keeps it.
  await page.getByRole('tab', { name: /^Styles/ }).click();
  await page.getByLabel('Accent color', { exact: true }).fill('#22aa55');
  await settled(page);
  saved = await project(page);
  assert.deepEqual([saved.objects[0].tint, saved.objects[1].tint], [{ color: '#22aa55', ref: 'accent' }, { color: '#087f8c' }]);
  assert.match(await undoLabel(page), /^Undo Update color style \(1 objects?\)$/, 'the count names the one linked instance');
  const exported = await readFile(await (async () => {
    const waiting = page.waitForEvent('download'); await page.getByTestId('export-svg').click();
    const path = reportDirectory + '/tint.svg'; await (await waiting).saveAs(path); return path;
  })(), 'utf8');
  assert.ok(/#22aa55|rgb\(34,\s*170,\s*85\)/i.test(exported), 'the linked tint is drawn in the export');
  assert.ok(!/<symbol|<use/.test(exported), 'instances are exported expanded');
  // Undo and redo keep the tint; it survives a reload from the autosave.
  await page.getByTestId('undo').click(); await settled(page);
  assert.deepEqual((await project(page)).objects[0].tint, { color: '#087f8c', ref: 'accent' });
  await page.getByTestId('redo').click(); await settled(page);
  await page.reload(); await page.getByTestId('workspace').waitFor().catch(async () => {
    await page.locator('.recent-list button').first().click(); await page.getByTestId('workspace').waitFor();
  });
  await settled(page);
  saved = await project(page);
  assert.deepEqual(saved.objects[0].tint, { color: '#22aa55', ref: 'accent' });
  // Clear with the keyboard: one step.
  const again = await screen(page, saved);
  await page.mouse.click(again(300, 300).x, again(300, 300).y);
  await page.getByRole('tab', { name: 'Style', exact: true }).click();
  await page.getByRole('button', { name: 'Clear tint', exact: true }).focus();
  await page.keyboard.press('Enter');
  await settled(page);
  assert.equal((await project(page)).objects[0].tint, null);
  assert.equal(await undoLabel(page), 'Undo Clear tint');
});

await scenario('undo of grouping inside an open group selects the same members again; redo selects the group', async page => {
  const file = await open(page, figure => {
    figure.objects = [{ ...common, id: 'frame', name: 'frame', kind: 'group', x: 500, y: 400, width: 300, height: 160, fill: null, stroke: null, strokeWidth: 0,
      children: [rect('a', -100, 0), rect('b', 0, 0), rect('c', 100, 0, { visible: false })] }];
  });
  const point = await screen(page, file);
  await page.mouse.dblclick(point(400, 400).x, point(400, 400).y);
  await page.mouse.click(point(400, 400).x, point(400, 400).y);
  await page.keyboard.down('Shift'); await page.mouse.click(point(500, 400).x, point(500, 400).y); await page.keyboard.up('Shift');
  await page.keyboard.press('Control+g'); await settled(page);
  await page.getByTestId('undo').click(); await settled(page);
  await page.getByRole('tab', { name: /^Layers/ }).click();
  await page.getByRole('button', { name: 'Expand frame' }).click();
  assert.deepEqual(await page.locator('.layer-row.is-selected strong').allInnerTexts(), ['b', 'a']);
  assert.deepEqual(await page.locator('.isolation-breadcrumb li').allInnerTexts(), ['Page', 'frame']);
  await page.getByTestId('redo').click(); await settled(page);
  assert.equal(await page.locator('.layer-row.is-selected').count(), 1);
});

await writeFile(reportDirectory + '/results.json', JSON.stringify(results, null, 2) + '\n');
await browser.close();
if (results.some(result => !result.pass)) process.exit(1);
