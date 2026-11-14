// Dragging large objects across the page edge, the workspace margin and the side panels, and the
// reference point of the Position fields, against the built app (`npm start`).
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { png } from './fixtures/render-corpus.mjs';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/drag-position';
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
    await page.screenshot({ path: reportDirectory + '/failure-' + results.length + '.png' }).catch(() => undefined);
  } finally { await context.close(); }
}

// Quiescent: nothing saving or failed (a restored figure shows Saved locally as idle), shell usable.
const settled = async page => { await page.waitForTimeout(700); await page.locator('.save-status.status-saved, .save-status.status-idle').waitFor(); await page.locator('.app-shell:not([inert])').waitFor(); };
async function project(page) {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const file = await waiting, path = reportDirectory + '/current.obf.json';
  await file.saveAs(path);
  return JSON.parse(await readFile(path, 'utf8'));
}
// The shapes the SVG export draws from the live canvas: each ellipse, rectangle, line and path with its
// attributes and the transforms of the groups around it.
async function exportedShapes(page) {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('export-svg').click();
  const file = await waiting, path = reportDirectory + '/current.svg';
  await file.saveAs(path);
  return page.evaluate(source => [...new DOMParser().parseFromString(source, 'image/svg+xml').querySelectorAll('ellipse, rect, line, path')].map(element => {
    const transforms = [];
    for (let node = element.parentElement; node && node.localName !== 'svg'; node = node.parentElement) transforms.push(node.getAttribute('transform'));
    return { tag: element.localName, attributes: Object.fromEntries([...element.attributes].map(({ name, value }) => [name, value]).sort()), transforms };
  }), await readFile(path, 'utf8'));
}
const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const rect = (id, x, y, width, height, extra = {}) => ({ ...common, id, name: id, kind: 'rect', x, y, width, height,
  fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra });
async function open(page, objects, extra = {}) {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
  const file = await project(page);
  file.objects = typeof objects === 'function' ? objects(file.document) : objects;
  Object.assign(file, extra);
  await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'fixture.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
  return project(page);
}
async function until(check, message, timeout = 2000) {
  const end = Date.now() + timeout;
  let last;
  do { last = await check(); if (last.ok) return last; await new Promise(resolve => setTimeout(resolve, 20)); } while (Date.now() < end);
  assert.fail(`${message}: ${JSON.stringify(last)}`);
}
// The page on screen: its box, the zoom, and document coordinates to screen pixels.
async function view(page, file) {
  const box = await page.locator('canvas.upper-canvas').boundingBox();
  const zoom = box.width / file.document.width;
  return { box, zoom, at: (x, y) => ({ x: box.x + x * zoom, y: box.y + y * zoom }) };
}
const workspace = page => page.getByTestId('workspace').evaluate(element => {
  const box = element.getBoundingClientRect();
  return { scrollLeft: element.scrollLeft, scrollTop: element.scrollTop, clientWidth: element.clientWidth, clientHeight: element.clientHeight,
    left: box.left, right: box.right, top: box.top, bottom: box.bottom };
});
async function zoomBy(page, button, clicks) {
  for (let index = 0; index < clicks; index++) await page.locator('.zoom-controls').getByRole('button', { name: button, exact: true }).click();
  await page.waitForTimeout(300);
}
// Scrolls the workspace so that document point (x, y) sits at the given fractions of the view.
const scrollTo = (page, file, x, y, fx, fy) => page.getByTestId('workspace').evaluate((element, [x, y, fx, fy, width]) => {
  const box = element.querySelector('canvas.upper-canvas').getBoundingClientRect(), area = element.getBoundingClientRect(), zoom = box.width / width;
  element.scrollLeft += box.left + x * zoom - (area.left + area.width * fx);
  element.scrollTop += box.top + y * zoom - (area.top + area.height * fy);
}, [x, y, fx, fy, file.document.width]);
// What the pointer is over: the page, the workspace around it, or the interface outside the workspace.
const over = (page, point) => page.evaluate(([x, y]) => {
  const element = document.elementFromPoint(x, y);
  return !element?.closest('[data-testid="workspace"]') ? 'outside' : element.closest('canvas') ? 'page' : 'margin';
}, [point.x, point.y]);
const readout = async page => {
  const text = (await page.locator('.status-readout').textContent()).trim();
  const match = /^Offset (-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?) px$/.exec(text);
  return match ? { dx: Number(match[1]), dy: Number(match[2]) } : { text };
};
// Integer screen points from `from` through each waypoint, about 12 px apart.
function route(from, ...waypoints) {
  const points = [];
  let current = from;
  for (const next of waypoints) {
    const count = Math.max(1, Math.ceil(Math.hypot(next.x - current.x, next.y - current.y) / 12));
    for (let index = 1; index <= count; index++)
      points.push({ x: Math.round(current.x + (next.x - current.x) * index / count), y: Math.round(current.y + (next.y - current.y) * index / count) });
    current = next;
  }
  return points;
}
const round = point => ({ x: Math.round(point.x), y: Math.round(point.y) });
const find = (objects, id) => {
  for (const object of objects) {
    if (object.id === id) return object;
    const inner = object.kind === 'group' ? find(object.children, id) : null;
    if (inner) return inner;
  }
  return null;
};

// Affine geometry of the saved figure, written out here rather than taken from the editor: [a, b, c, d,
// e, f] maps (x, y) to (a x + c y + e, b x + d y + f). An object sits at its centre in its group's own
// coordinates, turned and then scaled (and flipped) about that centre.
const multiply = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const placement = (object, flips = true) => {
  const turn = object.angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const sx = object.scaleX * (flips && object.flipX ? -1 : 1), sy = object.scaleY * (flips && object.flipY ? -1 : 1);
  return [cos * sx, sin * sx, -sin * sy, cos * sy, object.x, object.y];
};
const apply = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const chainTo = (objects, id) => {
  for (const object of objects) {
    if (object.id === id) return [object];
    const inner = object.kind === 'group' ? chainTo(object.children, id) : null;
    if (inner) return [object, ...inner];
  }
  return null;
};
// The four corners `id`'s box (its own width and height, without the stroke) is drawn with on the page,
// and the point of that box named (rx, ry) in -1, 0, 1: a flip mirrors the content inside the same box,
// so the names follow the box as placed without the object's own flip.
function boxOnPage(objects, id) {
  const chain = chainTo(objects, id), object = chain.at(-1);
  const parents = chain.slice(0, -1).reduce((matrix, group) => multiply(matrix, placement(group)), [1, 0, 0, 1, 0, 0]);
  const drawn = multiply(parents, placement(object)), named = multiply(parents, placement(object, false));
  const half = [object.width / 2, object.height / 2];
  return {
    corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => apply(drawn, sx * half[0], sy * half[1])),
    point: (rx, ry) => apply(named, rx * half[0], ry * half[1]),
  };
}
const near = (a, b, tolerance = 2e-6) => Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance;
// The box a multiple selection of top-level objects measures: every member's box with its stroke around
// it (a stroke that scales with the object), turned about the member's centre, all together.
function strokedBox(objects, ids) {
  const corners = ids.flatMap(id => {
    const object = find(objects, id), turn = object.angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    const hx = (object.width + object.strokeWidth) * Math.abs(object.scaleX) / 2, hy = (object.height + object.strokeWidth) * Math.abs(object.scaleY) / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ x: object.x + sx * hx * cos - sy * hy * sin, y: object.y + sx * hx * sin + sy * hy * cos }));
  });
  const xs = corners.map(corner => corner.x), ys = corners.map(corner => corner.y);
  return { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}
const POINTS = [['Top left', -1, -1], ['Top', 0, -1], ['Top right', 1, -1], ['Left', -1, 0], ['Center', 0, 0], ['Right', 1, 0],
  ['Bottom left', -1, 1], ['Bottom', 0, 1], ['Bottom right', 1, 1]];

// The selection actions bar: counts every autosave that starts, names the focused control, and presses a
// key until the named control has the focus.
const watchSaves = page => page.evaluate(() => {
  const status = document.querySelector('.save-status');
  window.saves = 0;
  new MutationObserver(() => { if (status.classList.contains('status-saving')) window.saves++; }).observe(status, { attributes: true, attributeFilter: ['class'] });
});
const saves = page => page.evaluate(() => window.saves);
const focusedName = page => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim());
async function pressTo(page, key, name) {
  await page.keyboard.press(key);
  await until(async () => ({ ok: await focusedName(page) === name, focused: await focusedName(page) }), `${key} focuses ${name}`, 1000);
}
const blur = page => page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
async function focusBar(page) {
  await page.keyboard.press('Control+.');
  await until(async () => ({ ok: await page.evaluate(() => Boolean(document.activeElement?.closest('[role="toolbar"]'))) }), 'Ctrl+. focuses the bar', 1000);
}

// Presses at `start`, moves through `points` and checks after every move that the object is offset
// from where it started exactly as far as the pointer moved (within `slack` screen pixels, the snap
// tolerance when guides are on), and that the workspace neither scrolled nor changed size.
async function traceDrag(page, zoom, start, points, slack, label) {
  const viewport = await workspace(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const regions = new Set();
  for (const point of points) {
    await page.mouse.move(point.x, point.y);
    regions.add(await over(page, point));
    const expected = { dx: (point.x - start.x) / zoom, dy: (point.y - start.y) / zoom };
    if (Math.hypot(point.x - start.x, point.y - start.y) < 4) continue;
    await until(async () => {
      const shown = await readout(page);
      const off = shown.dx === undefined ? Infinity : Math.max(Math.abs(shown.dx - expected.dx), Math.abs(shown.dy - expected.dy)) * zoom;
      return { ok: off <= slack + 0.02, shown, expected, point };
    }, `${label}: the object keeps its offset from the pointer`);
    assert.deepEqual(await workspace(page), viewport, `${label}: the workspace keeps its scroll and size at ${JSON.stringify(point)}`);
  }
  return regions;
}

try {
  for (const [label, button, clicks] of [['as opened', null, 0], ['zoomed out', 'Zoom out', 2], ['zoomed in and scrolled', 'Zoom in', 8]])
    await scenario(`a large shape follows the pointer across the page edge, the workspace margin and the side panel ${label}; one undo step; Escape cancels`, async page => {
      const file = await open(page, ({ width, height }) => [rect('slab', width * 0.6, height * 0.5, width * 0.7, height * 0.6), rect('mark', width * 0.15, height * 0.2, 80, 50)]);
      const { width: W, height: H } = file.document, slab = find(file.objects, 'slab');
      if (button) await zoomBy(page, button, clicks);
      // Zoomed in, the page is larger than the view: its right edge is brought to 60 % of the workspace.
      if (button === 'Zoom in') {
        await scrollTo(page, file, W, H / 2, 0.6, 0.5);
        const scrolled = await workspace(page);
        assert.ok(scrolled.scrollLeft > 40 && scrolled.scrollTop > 40, JSON.stringify(scrolled));
      }
      const { zoom, at, box } = await view(page, file), area = await workspace(page);
      const start = round(at(W * 0.9, H * 0.5)), edge = box.x + box.width;
      const margin = { x: Math.round(Math.min(edge + 36, area.right - 8)), y: start.y };
      const panel = { x: Math.round(area.right + 70), y: start.y }, above = { x: panel.x, y: start.y - 90 }, back = { x: Math.round(edge - 50), y: start.y - 90 };
      assert.deepEqual([await over(page, start), await over(page, margin), await over(page, panel), await over(page, back)], ['page', 'margin', 'outside', 'page']);

      // Ctrl drags freely: every step follows the pointer exactly.
      await page.keyboard.down('Control');
      const regions = await traceDrag(page, zoom, start, route(start, margin, panel, above, back), 0, label);
      assert.deepEqual([...regions].sort(), ['margin', 'outside', 'page']);
      await page.mouse.up();
      await page.keyboard.up('Control');
      await settled(page);
      const moved = await project(page), placed = find(moved.objects, 'slab');
      assert.ok(Math.abs(placed.x - (slab.x + (back.x - start.x) / zoom)) < 1e-4 && Math.abs(placed.y - (slab.y + (back.y - start.y) / zoom)) < 1e-4,
        JSON.stringify({ placed, zoom }));
      assert.deepEqual([placed.width, placed.height, placed.scaleX, placed.scaleY], [slab.width, slab.height, 1, 1], 'a drag changes only the position');
      assert.equal(await page.getByTestId('undo').isEnabled(), true);
      await page.getByTestId('undo').click(); await settled(page);
      const undone = await project(page);
      assert.deepEqual(undone.objects, file.objects, 'one undo restores the figure');
      assert.equal(await page.getByTestId('undo').isEnabled(), false, 'the drag was exactly one step');

      // With smart guides, the snap stays within its tolerance of the pointer while crossing the edges,
      // and the right edge snaps to the page edge 2 screen px away.
      const snapEnd = round({ x: start.x + (W - 2 / zoom - (slab.x + slab.width / 2)) * zoom, y: start.y });
      await traceDrag(page, zoom, start, route(start, margin, panel, margin, snapEnd), 8, label + ' with guides');
      await page.mouse.up(); await settled(page);
      // Guides align the visual box: the stroke's outer edge meets the page edge.
      const snapped = find((await project(page)).objects, 'slab');
      assert.ok(Math.abs(snapped.x + snapped.width / 2 + snapped.strokeWidth / 2 - W) < 1e-6, 'the right edge snaps to the page edge');
      await page.getByTestId('undo').click(); await settled(page);

      // Escape near the edge restores the shape; later movement and the release record nothing.
      const before = await project(page);
      await page.keyboard.down('Control');
      await page.mouse.move(start.x, start.y); await page.mouse.down();
      for (const point of route(start, margin).slice(0, 6)) await page.mouse.move(point.x, point.y);
      await page.keyboard.up('Control');
      await page.keyboard.press('Escape');
      await until(async () => ({ ok: (await page.locator('.status-readout').textContent()).trim() === '' }), 'Escape clears the readout');
      for (const point of route(margin, panel)) await page.mouse.move(point.x, point.y);
      await page.mouse.up();
      await settled(page);
      const after = await project(page);
      assert.deepEqual([after.objects, after.metadata.updatedAt], [before.objects, before.metadata.updatedAt], 'a cancelled drag changes nothing');
      assert.equal(await page.getByTestId('undo').isEnabled(), false, 'and records nothing');
    });

  await scenario('a large member of an open, turned and scaled group follows the pointer across the page edge and the side panel', async page => {
    const file = await open(page, ({ width, height }) => [{ ...common, id: 'frame', name: 'frame', kind: 'group', x: width * 0.3, y: height * 0.5,
      width: width * 0.36 + 2, height: height * 0.5 + 2, scaleX: 1.25, scaleY: 1.25, angle: 12, fill: null, stroke: null, strokeWidth: 0,
      children: [rect('panel', 0, 0, width * 0.36, height * 0.5)] }]);
    const { width: W, height: H } = file.document, frame = find(file.objects, 'frame');
    await zoomBy(page, 'Zoom in', 8);
    await scrollTo(page, file, 0, H / 2, 0.4, 0.5);
    const { zoom, at, box } = await view(page, file), area = await workspace(page);
    assert.ok(area.scrollTop > 40, JSON.stringify(area));
    // A point on the member's left half, in page coordinates.
    const turn = 12 * Math.PI / 180, local = -0.12 * W * 1.25;
    const start = round(at(frame.x + local * Math.cos(turn), frame.y + local * Math.sin(turn)));
    await page.mouse.dblclick(start.x, start.y);
    await page.locator('.isolation-breadcrumb li').nth(1).waitFor();
    const margin = { x: Math.round(Math.max(box.x - 36, area.left + 8)), y: start.y };
    const panel = { x: Math.round(area.left - 70), y: start.y }, below = { x: panel.x, y: start.y + 80 }, back = { x: Math.round(box.x + 60), y: start.y + 80 };
    assert.deepEqual([await over(page, margin), await over(page, panel), await over(page, back)], ['margin', 'outside', 'page']);
    await page.keyboard.down('Control');
    await traceDrag(page, zoom, start, route(start, margin, panel, below, back), 0, 'open group');
    await page.mouse.up();
    await page.keyboard.up('Control');
    await settled(page);
    const group = find((await project(page)).objects, 'frame');
    assert.deepEqual([group.scaleX, group.scaleY, group.angle], [1.25, 1.25, 12], 'the group keeps its scale and turn');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects, 'one undo restores the member');
    assert.equal(await page.getByTestId('undo').isEnabled(), false);
  });

  await scenario('every reference point shows its X and Y at once and changes nothing; W keeps the chosen point; rotated and nested points; arrow keys', async page => {
    const file = await open(page, [rect('a', 300, 300, 100, 60), rect('turned', 700, 300, 100, 60, { angle: 30 }),
      { ...common, id: 'g', name: 'g', kind: 'group', x: 500, y: 600, width: 102, height: 62, scaleX: 1.5, scaleY: 1.5, fill: null, stroke: null, strokeWidth: 0,
        children: [rect('inner', 0, 0, 100, 60)] }]);
    const value = async name => Number(await page.getByLabel(name, { exact: true }).getAttribute('aria-valuenow'));
    const shows = (x, y, label) => until(async () => {
      const shown = { x: await value('X'), y: await value('Y') };
      return { ok: Math.abs(shown.x - x) < 1e-6 && Math.abs(shown.y - y) < 1e-6, shown, expected: { x, y } };
    }, label, 1000);
    const radio = name => page.getByRole('radiogroup', { name: 'Reference point' }).getByRole('radio', { name, exact: true });
    const choose = async name => {
      await radio(name).click();
      assert.equal(await radio(name).getAttribute('aria-checked'), 'true');
    };
    const select = async name => {
      await page.getByRole('tab', { name: /^Layers/ }).click();
      await page.getByRole('button', { name, exact: true }).click();
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
    };
    await select('a rect');
    const explanation = page.locator('.reference-point-hint');
    assert.match(await explanation.textContent(), /X and Y give the position of the chosen point/);
    assert.equal(await page.getByRole('radiogroup', { name: 'Reference point' }).getAttribute('aria-describedby'), await explanation.getAttribute('id'));
    await shows(300, 300, 'the centre by default');
    const points = [['Top left', -1, -1], ['Top', 0, -1], ['Top right', 1, -1], ['Left', -1, 0], ['Center', 0, 0], ['Right', 1, 0],
      ['Bottom left', -1, 1], ['Bottom', 0, 1], ['Bottom right', 1, 1]];
    for (const [name, rx, ry] of points) { await choose(name); await shows(300 + rx * 50, 300 + ry * 30, name); }
    await choose('Top left'); await shows(250, 270, 'the example top left');
    await choose('Center'); await shows(300, 300, 'back at the centre');
    await settled(page);
    const unchanged = await project(page);
    assert.deepEqual([unchanged.objects, unchanged.metadata.updatedAt], [file.objects, file.metadata.updatedAt], 'choosing points changes nothing');
    assert.equal(await page.getByTestId('undo').isEnabled(), false, 'and records nothing');
    assert.ok(!JSON.stringify(unchanged).includes('referencePoint'), 'the point is not part of the figure');

    // W and H keep the chosen point in place.
    await choose('Top left');
    const width = page.getByLabel('W', { exact: true });
    await width.fill('200'); await width.press('Enter'); await settled(page);
    await shows(250, 270, 'the top left stays after a new width');
    const resized = find((await project(page)).objects, 'a');
    assert.ok(Math.abs(resized.x - resized.width * resized.scaleX / 2 - 250) < 1e-6 && Math.abs(resized.y - resized.height * resized.scaleY / 2 - 270) < 1e-6
      && Math.abs(resized.width * resized.scaleX - 200) < 1e-6, JSON.stringify(resized));
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects);

    // A turned object: the point is a corner of its turned box.
    await select('turned rect');
    const turn = 30 * Math.PI / 180;
    for (const [name, rx, ry] of points) {
      await choose(name);
      const ox = rx * 50, oy = ry * 30;
      await shows(700 + ox * Math.cos(turn) - oy * Math.sin(turn), 300 + ox * Math.sin(turn) + oy * Math.cos(turn), 'turned ' + name);
    }
    // A member of an open, scaled group: page coordinates of its scaled box.
    const { at } = await view(page, file), member = at(500, 600);
    await page.mouse.dblclick(member.x, member.y);
    await page.locator('.isolation-breadcrumb li').nth(1).waitFor();
    await page.mouse.click(member.x, member.y);
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === 'inner' }), 'the member is selected');
    for (const [name, rx, ry] of points) { await choose(name); await shows(500 + rx * 75, 600 + ry * 45, 'member ' + name); }
    // A double-click outside the open group closes it.
    const outside = at(100, 100);
    await page.mouse.dblclick(outside.x, outside.y);
    await page.locator('.isolation-breadcrumb').waitFor({ state: 'detached' });

    // Arrow keys move the choice and the focus with it.
    await select('a rect');
    await choose('Top left');
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    await radio('Top left').focus();
    for (const [key, name, x, y] of [['ArrowRight', 'Top', 300, 270], ['ArrowDown', 'Center', 300, 300], ['ArrowLeft', 'Left', 250, 300],
      ['ArrowDown', 'Bottom left', 250, 330], ['ArrowRight', 'Bottom', 300, 330], ['ArrowRight', 'Bottom right', 350, 330], ['ArrowDown', 'Bottom right', 350, 330]]) {
      await page.keyboard.press(key);
      await until(async () => ({ ok: await focused() === name, focused: await focused() }), `${key} focuses ${name}`, 1000);
      assert.equal(await radio(name).getAttribute('aria-checked'), 'true');
      await shows(x, y, `${key} to ${name}`);
    }
    await settled(page);
    const still = await project(page);
    assert.deepEqual([still.objects, still.metadata.updatedAt], [file.objects, file.metadata.updatedAt]);
    assert.equal(await page.getByTestId('undo').isEnabled(), false);
    // The choice is an editor preference: it is kept for the next session.
    assert.ok(await page.evaluate(() => Object.keys(localStorage).some(key => /"referencePoint":"br"/.test(localStorage.getItem(key) ?? ''))));
  });

  await scenario('reference points are the actual corners: a turned member of an unevenly scaled group, a deeper chain, flipped images and a heavy stroke; W and H keep the actual point, linked and unlinked, through undo and redo', async page => {
    const bytes = png(64, 48, (x, y) => [x * 4, y * 5, 128, 255]);
    const mediaId = 'image-' + createHash('sha256').update(bytes).digest('hex');
    const image = (id, x, y, extra) => ({ ...common, id, name: id, kind: 'image', x, y, width: 64, height: 48, scaleX: 2, scaleY: 2,
      fill: null, stroke: null, strokeWidth: 0, mediaId, cropX: 0, cropY: 0, cropWidth: 64, cropHeight: 48, flipX: false, flipY: false, ...extra });
    const group = (id, spec, width, height, children) => ({ ...common, id, name: id, kind: 'group', ...spec, width, height,
      fill: null, stroke: null, strokeWidth: 0, children });
    const file = await open(page, [
      group('stretch', { x: 500, y: 400, scaleX: 2, scaleY: 1 }, 114, 114, [rect('tilted', 0, 0, 100, 60, { angle: 45 })]),
      group('outer', { x: 860, y: 600, angle: 20, scaleX: 1.2, scaleY: 0.8 }, 340, 240, [
        group('middle', { x: 30, y: -20, angle: 10, scaleX: 2, scaleY: 1 }, 114, 114, [rect('deep', 0, 0, 100, 60, { angle: 45, scaleX: 1.1, scaleY: 0.9 })])]),
      image('mirrored', 950, 180, { flipX: true }), image('turned-mirror', 650, 180, { angle: 30, flipX: true, flipY: true }),
      rect('heavy', 200, 600, 120, 80, { strokeWidth: 12 }),
    ], { media: [{ id: mediaId, name: 'micrograph.png', mimeType: 'image/png', data: bytes.toString('base64'), width: 64, height: 48 }] });
    const value = async name => Number(await page.getByLabel(name, { exact: true }).getAttribute('aria-valuenow'));
    const radio = name => page.getByRole('radiogroup', { name: 'Reference point' }).getByRole('radio', { name, exact: true });
    const shows = (expected, label) => until(async () => {
      const shown = { x: await value('X'), y: await value('Y') };
      return { ok: near(shown, expected), shown, expected };
    }, label, 1000);
    const selected = name => until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === name }), name + ' is selected');
    const select = async (name, kind) => {
      await page.getByRole('tab', { name: /^Layers/ }).click();
      await page.getByRole('button', { name: `${name} ${kind}`, exact: true }).click();
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await selected(name);
    };
    // Opens each group down to member `id` by double-clicking at its centre, then selects the member.
    const enter = async id => {
      const { at } = await view(page, file), centre = boxOnPage(file.objects, id).point(0, 0), point = at(centre.x, centre.y);
      for (let level = 1; level < chainTo(file.objects, id).length; level++) {
        await page.mouse.dblclick(point.x, point.y);
        await page.locator('.isolation-breadcrumb li').nth(level).waitFor();
      }
      await page.mouse.click(point.x, point.y);
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await selected(id);
    };
    const leave = async () => {
      const { at } = await view(page, file), empty = at(80, 80);
      await page.mouse.dblclick(empty.x, empty.y);
      await page.locator('.isolation-breadcrumb').waitFor({ state: 'detached' });
    };
    // Every point is a point of the box as drawn; the corners are corners it is drawn with.
    const everyPoint = async (objects, id) => {
      const box = boxOnPage(objects, id);
      for (const [name, rx, ry] of POINTS) {
        await radio(name).click();
        const expected = box.point(rx, ry);
        if (rx && ry) assert.ok(box.corners.some(corner => near(corner, expected, 1e-9)), `${id} ${name} is a drawn corner`);
        await shows(expected, `${id} ${name}`);
      }
    };

    await select('heavy', 'rect');
    await everyPoint(file.objects, 'heavy');
    await radio('Top left').click();
    await shows({ x: 140, y: 560 }, 'the stroke is not part of the box');
    assert.equal(await value('W'), 120);
    await select('mirrored', 'image');
    await everyPoint(file.objects, 'mirrored');
    // Mirrored left to right, the top left point is still the box's top left on the page.
    const mirrored = boxOnPage(file.objects, 'mirrored').corners;
    await radio('Top left').click();
    await shows({ x: Math.min(...mirrored.map(corner => corner.x)), y: Math.min(...mirrored.map(corner => corner.y)) }, 'a mirrored top left');
    await shows({ x: 886, y: 132 }, 'a mirrored top left in numbers');
    await select('turned-mirror', 'image');
    await everyPoint(file.objects, 'turned-mirror');
    await enter('tilted');
    await everyPoint(file.objects, 'tilted');
    await radio('Top left').click();
    await shows({ x: 471.7157287525381, y: 343.4314575050762 }, 'the drawn top left of the turned member');
    await leave();
    await enter('deep');
    await everyPoint(file.objects, 'deep');
    await leave();
    await settled(page);
    const untouched = await project(page);
    assert.deepEqual([untouched.objects, untouched.metadata.updatedAt], [file.objects, file.metadata.updatedAt], 'choosing points changes nothing');
    assert.equal(await page.getByTestId('undo').isEnabled(), false, 'and records nothing');

    // W and H keep the actual chosen point where it is, linked and unlinked.
    const link = page.getByRole('button', { name: 'Link width and height', exact: true });
    const resize = async (field, typed, id, label) => {
      const before = boxOnPage((await project(page)).objects, id).point(-1, -1);
      const input = page.getByLabel(field, { exact: true });
      await input.fill(String(typed)); await input.press('Enter'); await settled(page);
      assert.ok(Math.abs(await value(field) - typed) < 1e-6, label + ': the field shows the typed size');
      await shows(before, label + ': the shown point stays');
      const saved = await project(page);
      assert.ok(near(boxOnPage(saved.objects, id).point(-1, -1), before), label + ': the saved top left stays');
      return saved;
    };
    await enter('tilted');
    await radio('Top left').click();
    assert.equal(await link.getAttribute('aria-pressed'), 'true');
    const linked = await resize('W', 200, 'tilted', 'linked W');
    assert.deepEqual([find(linked.objects, 'stretch').scaleX, find(linked.objects, 'stretch').scaleY], [2, 1], 'the group keeps its scale');
    const sized = find(linked.objects, 'tilted');
    assert.ok(Math.abs(sized.scaleX - sized.scaleY) < 1e-9 && sized.scaleX > 1, 'linked: both directions scale together');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects, 'undo restores the member');
    await page.getByTestId('redo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, linked.objects, 'redo restores the resize');
    await page.getByTestId('undo').click(); await settled(page);
    await link.click();
    assert.equal(await link.getAttribute('aria-pressed'), 'false');
    const unlinked = await resize('H', 100, 'tilted', 'unlinked H');
    assert.equal(find(unlinked.objects, 'tilted').scaleX, 1, 'unlinked: the width keeps its scale');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects);
    await link.click();
    await leave();
    await enter('deep');
    await radio('Top left').click();
    await resize('W', 150, 'deep', 'a member two groups down');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects);
    await leave();
  });

  await scenario('the selection actions bar keeps its keys: Left, Right, Home and End and its menus move focus only, Escape closes a menu and not the open group, and canvas arrows still nudge once', async page => {
    const file = await open(page, [rect('card', 400, 300, 160, 100),
      { ...common, id: 'box', name: 'box', kind: 'group', x: 800, y: 500, width: 162, height: 102, fill: null, stroke: null, strokeWidth: 0,
        children: [rect('member', 0, 0, 160, 100)] }]);
    const { at } = await view(page, file);
    // Counts every autosave that starts.
    await page.evaluate(() => {
      const status = document.querySelector('.save-status');
      window.saves = 0;
      new MutationObserver(() => { if (status.classList.contains('status-saving')) window.saves++; }).observe(status, { attributes: true, attributeFilter: ['class'] });
    });
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim());
    const press = async (key, name) => {
      await page.keyboard.press(key);
      await until(async () => ({ ok: await focused() === name, focused: await focused() }), `${key} focuses ${name}`, 1000);
    };
    const unchanged = async label => {
      await page.waitForTimeout(600);
      const current = await project(page);
      assert.deepEqual([current.objects, current.metadata.updatedAt], [file.objects, file.metadata.updatedAt], label);
      assert.equal(await page.getByTestId('undo').isEnabled(), false, label + ': no step');
      assert.equal(await page.evaluate(() => window.saves), 0, label + ': no save');
    };
    const card = at(400, 300);
    await page.mouse.click(card.x, card.y);
    const bar = page.getByRole('toolbar', { name: 'Selection actions' });
    await bar.waitFor();
    await page.keyboard.press('Control+.');
    await until(async () => ({ ok: await focused() === 'Copy style', focused: await focused() }), 'Ctrl+. focuses the bar');
    for (const [key, name] of [['ArrowRight', 'Paste style'], ['ArrowRight', 'Duplicate selection'], ['ArrowLeft', 'Paste style'],
      ['End', 'More actions'], ['Home', 'Copy style'], ['ArrowLeft', 'More actions'], ['ArrowRight', 'Copy style'], ['Shift+ArrowRight', 'Paste style']])
      await press(key, name);
    await unchanged('moving along the bar');

    // A menu: Up, Down, Home and End move through its items; Escape closes it and returns to its button;
    // Left and Right close it and move along the bar. (Saving the figure above took the focus away.)
    await page.keyboard.press('Control+.');
    await until(async () => ({ ok: await focused() === 'Paste style', focused: await focused() }), 'Ctrl+. returns to the bar');
    await press('End', 'More actions');
    await page.keyboard.press('Enter');
    await bar.getByRole('menu').waitFor();
    await press('Tab', 'Pin bar');
    for (const [key, name] of [['ArrowDown', 'Hide bar'], ['ArrowDown', 'Open inspector'], ['ArrowDown', 'Pin bar'], ['ArrowUp', 'Open inspector'],
      ['Home', 'Pin bar'], ['End', 'Open inspector']])
      await press(key, name);
    await press('Escape', 'More actions');
    assert.equal(await bar.getByRole('menu').count(), 0, 'Escape closes the menu');
    await page.keyboard.press('Enter');
    await bar.getByRole('menu').waitFor();
    await press('Tab', 'Pin bar');
    await press('ArrowLeft', 'Align');
    assert.equal(await bar.getByRole('menu').count(), 0, 'Left closes the menu');
    await unchanged('moving through the menus');

    // Typing in a field moves its caret only.
    const name = page.getByLabel('Layer name', { exact: true });
    await name.focus();
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) await page.keyboard.press(key);
    await unchanged('arrows while typing');

    // Inside an open group, Escape first closes the bar's menu, then leaves the group.
    const member = at(800, 500);
    await page.mouse.dblclick(member.x, member.y);
    await page.locator('.isolation-breadcrumb li').nth(1).waitFor();
    await page.mouse.click(member.x, member.y);
    await page.keyboard.press('Control+.');
    await until(async () => ({ ok: await focused() === 'Copy style' }), 'the bar has the focus');
    await press('End', 'More actions');
    await page.keyboard.press('Enter');
    await bar.getByRole('menu').waitFor();
    await press('Escape', 'More actions');
    assert.equal(await bar.getByRole('menu').count(), 0);
    assert.equal(await page.locator('.isolation-breadcrumb').count(), 1, 'the group stays open while the menu closes');
    await page.keyboard.press('Escape');
    await page.locator('.isolation-breadcrumb').waitFor({ state: 'detached' });
    await unchanged('Escape in the bar');

    // A deliberate arrow on the canvas still nudges the selection once, as one step.
    await page.mouse.click(card.x, card.y);
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
    await page.keyboard.press('ArrowRight');
    await settled(page);
    const nudged = await project(page);
    assert.equal(find(nudged.objects, 'card').x, 401, 'the canvas arrow nudges');
    assert.ok(await page.evaluate(() => window.saves) > 0, 'and the nudge is saved');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects, 'one undo restores it');
    assert.equal(await page.getByTestId('undo').isEnabled(), false);
  });

  await scenario('an open bar menu owns Up and Down from its own button, plain and with Shift, for More and for Align: the focus enters the menu and nothing else changes', async page => {
    const file = await open(page, [rect('one', 300, 300, 160, 100), rect('two', 600, 300, 160, 100)]);
    const { at } = await view(page, file), one = at(300, 300), two = at(600, 300);
    const bar = page.getByRole('toolbar', { name: 'Selection actions' });
    await watchSaves(page);
    const unchanged = async label => {
      await page.waitForTimeout(600);
      const current = await project(page);
      assert.deepEqual([current.objects, current.metadata.updatedAt], [file.objects, file.metadata.updatedAt], label);
      assert.equal(await page.getByTestId('undo').isEnabled(), false, label + ': no step');
      assert.equal(await saves(page), 0, label + ': no save');
    };
    // Opens a menu from its focused button and presses one key straight away (no Tab first).
    const fromButton = async (button, key, item) => {
      await page.keyboard.press('Enter');
      await bar.getByRole('menu').waitFor();
      assert.equal(await bar.getByRole('button', { name: button, exact: true }).getAttribute('aria-expanded'), 'true');
      assert.equal(await focusedName(page), button, 'the menu opens with the focus on its button');
      await pressTo(page, key, item);
      assert.equal(await bar.getByRole('menu').count(), 1, `${key} keeps the menu open`);
    };

    await page.mouse.click(one.x, one.y);
    await bar.waitFor();
    await focusBar(page);
    await pressTo(page, 'End', 'More actions');
    for (const [key, item] of [['ArrowDown', 'Pin bar'], ['ArrowUp', 'Open inspector'], ['Shift+ArrowDown', 'Pin bar'], ['Shift+ArrowUp', 'Open inspector']]) {
      await fromButton('More actions', key, item);
      // Inside the menu Shift+Down moves on as well.
      await pressTo(page, 'Shift+ArrowDown', item === 'Pin bar' ? 'Hide bar' : 'Pin bar');
      await pressTo(page, 'Escape', 'More actions');
      assert.equal(await bar.getByRole('menu').count(), 0, 'Escape closes the menu');
    }
    await unchanged('Up and Down from the More button');

    await page.keyboard.down('Shift'); await page.mouse.click(two.x, two.y); await page.keyboard.up('Shift');
    await until(async () => ({ ok: await bar.getByRole('button', { name: 'Group selection', exact: true }).count() === 1 }), 'two objects are selected');
    await focusBar(page);
    await pressTo(page, 'End', 'More actions');
    await pressTo(page, 'ArrowLeft', 'Align');
    assert.notEqual(await bar.getByRole('button', { name: 'Align', exact: true }).getAttribute('aria-disabled'), 'true', 'Align is enabled for two objects');
    for (const [key, item] of [['ArrowDown', 'Align left'], ['ArrowUp', 'Align bottom'], ['Shift+ArrowDown', 'Align left'], ['Shift+ArrowUp', 'Align bottom']]) {
      await fromButton('Align', key, item);
      await pressTo(page, 'Escape', 'Align');
      assert.equal(await bar.getByRole('menu').count(), 0);
    }
    await unchanged('Up and Down from the Align button');

    // With the focus on the page, Shift+Down still nudges the selection 10 px, as one step.
    const empty = at(80, 80);
    await page.mouse.click(empty.x, empty.y);
    await page.mouse.click(one.x, one.y);
    await blur(page);
    await page.keyboard.press('Shift+ArrowDown');
    await settled(page);
    assert.equal(find((await project(page)).objects, 'one').y, 310, 'the canvas key nudges');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects, 'one undo restores it');
    assert.equal(await page.getByTestId('undo').isEnabled(), false);
  });

  await scenario('in an open group, instance or repeat, Escape with a bar menu open closes only the menu; moving along the bar closes the menu, and the next Escape leaves one level; pending instance and repeat edits are kept and saved once', async page => {
    const badge = { ...common, id: 'badge', name: 'badge', kind: 'group', x: 0, y: 0, width: 160, height: 80, fill: null, stroke: null, strokeWidth: 0,
      children: [rect('badge-frame', 0, 0, 160, 80), { ...common, id: 'badge-dot', name: 'badge-dot', kind: 'ellipse', x: -50, y: 0, width: 30, height: 30,
        fill: '#d55e00', stroke: null, strokeWidth: 0 }] };
    const instance = (id, x, y) => ({ ...common, id, name: id, kind: 'component', x, y, width: 160, height: 80, fill: null, stroke: null, strokeWidth: 0,
      componentId: 'badge', tint: null });
    const file = await open(page, [
      { ...common, id: 'pair', name: 'pair', kind: 'group', x: 300, y: 620, width: 302, height: 102, fill: null, stroke: null, strokeWidth: 0,
        children: [rect('left-card', -75, 0, 140, 100), rect('right-card', 75, 0, 140, 100)] },
      instance('first', 300, 220), instance('second', 300, 420),
      { ...common, id: 'row', name: 'row', kind: 'repeat', x: 800, y: 300, width: 160, height: 40, fill: null, stroke: null, strokeWidth: 0,
        source: { ...common, id: 'row-dot', name: 'row-dot', kind: 'ellipse', x: -60, y: 0, width: 40, height: 40, fill: '#087f8c', stroke: '#263238', strokeWidth: 1 },
        arrangement: { kind: 'linear', count: 3, spacingX: 60, spacingY: 0 } },
    ], { components: [{ id: 'badge', name: 'badge', naturalSize: { width: 160, height: 80 }, object: badge }] });
    const { at } = await view(page, file);
    const bar = page.getByRole('toolbar', { name: 'Selection actions' });
    const levels = () => page.locator('.isolation-breadcrumb li').count();
    await watchSaves(page);
    // Opens the levels at a page point (the breadcrumb lists the figure and each open level), then selects there.
    const enter = async (x, y, depth, name) => {
      const point = at(x, y);
      for (let level = 1; level <= depth; level++) {
        await page.mouse.dblclick(point.x, point.y);
        await page.locator('.isolation-breadcrumb li').nth(level).waitFor();
      }
      await page.mouse.click(point.x, point.y);
      await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === name }), name + ' is selected');
    };
    // At the open level: Escape with a menu open closes the menu alone; moving along the bar with `away`
    // closes the menu, and the next Escape, with no menu open, leaves exactly one level.
    const barKeys = async (away, landing) => {
      const depth = await levels(), pending = await saves(page);
      await focusBar(page);
      await pressTo(page, 'End', 'More actions');
      await page.keyboard.press('Enter');
      await bar.getByRole('menu').waitFor();
      await pressTo(page, 'ArrowDown', 'Pin bar');
      assert.equal(await bar.getByRole('menu').count(), 1, 'a menu is open before Escape');
      await pressTo(page, 'Escape', 'More actions');
      assert.equal(await bar.getByRole('menu').count(), 0, 'Escape closes the menu');
      assert.equal(await levels(), depth, 'and the open level stays open');
      await page.keyboard.press('Enter');
      await bar.getByRole('menu').waitFor();
      await pressTo(page, away, landing);
      assert.equal(await bar.getByRole('menu').count(), 0, `${away} closes the menu`);
      assert.equal(await bar.getByRole('button', { name: 'More actions', exact: true }).getAttribute('aria-expanded'), 'false');
      assert.equal(await levels(), depth, `${away} keeps the open level`);
      assert.equal(await saves(page), pending, 'nothing is saved while moving through the bar');
      // No menu is open now: Escape is the editor's again.
      await page.keyboard.press('Escape');
      await until(async () => ({ ok: await levels() === (depth === 2 ? 0 : depth - 1), levels: await levels() }), 'Escape leaves one level');
    };

    // A plain group: nothing is edited.
    await enter(225, 620, 1, 'left-card');
    await barKeys('Home', 'Copy style');
    await settled(page);
    const plain = await project(page);
    assert.deepEqual([plain.objects, plain.metadata.updatedAt], [file.objects, file.metadata.updatedAt]);
    assert.equal(await page.getByTestId('undo').isEnabled(), false);

    // An instance, and the group drawn inside it: its frame is nudged 3 px, an edit that waits for the instance to close.
    await enter(340, 220, 2, 'badge-frame');
    await blur(page);
    for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(700);
    await barKeys('ArrowLeft', 'Align');
    assert.equal(await levels(), 2, 'the instance is still open, its edit pending');
    await page.keyboard.press('Escape');
    await page.locator('.isolation-breadcrumb').waitFor({ state: 'detached' });
    await settled(page);
    const edited = await project(page);
    const frame = definition => definition.object.children.find(child => child.id === 'badge-frame');
    assert.equal(frame(edited.components[0]).x, frame(file.components[0]).x + 3, 'the pending edit reaches the definition');
    assert.deepEqual(edited.objects.map(object => [object.id, object.kind, object.x, object.y]), file.objects.map(object => [object.id, object.kind, object.x, object.y]),
      'instances keep their ids and places');
    await page.getByTestId('undo').click(); await settled(page);
    const restored = await project(page);
    assert.deepEqual([restored.objects, restored.components], [file.objects, file.components], 'the edit is one step');
    assert.equal(await page.getByTestId('undo').isEnabled(), false);

    // A repeat: its source is nudged 2 px down, an edit that waits for the repeat to close.
    await enter(740, 300, 1, 'row-dot');
    await blur(page);
    for (let step = 0; step < 2; step++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(700);
    const beforeExit = await saves(page);
    await barKeys('ArrowRight', 'Copy style');
    await settled(page);
    // The first copy is the source, drawn at the repeat's place plus the source's own offset.
    const repeated = find((await project(page)).objects, 'row'), row = find(file.objects, 'row');
    assert.equal(repeated.y + repeated.source.y, row.y + row.source.y + 2,
      'the pending edit moves the first copy: ' + JSON.stringify({ before: [row.y, row.source.y], after: [repeated.y, repeated.source.y] }));
    assert.equal(repeated.x + repeated.source.x, row.x + row.source.x, 'and only down');
    assert.ok(await saves(page) > beforeExit, 'and is saved');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects, 'the edit is one step');
    assert.equal(await page.getByTestId('undo').isEnabled(), false);
  });

  // Lines with ends resized from W and H, with strokes constant (the default) or scaling with objects.
  const lineScenario = async (page, scaleStrokes) => {
    const arrow = (id, x, y, points, extra = {}) => ({ ...common, id, name: id, kind: 'line', x, y, width: 183, height: 14, fill: null,
      stroke: '#263238', strokeWidth: 3, points, ends: { start: 'none', end: 'arrow', scale: 1 }, ...extra });
    const file = await open(page, [
      arrow('turned', 300, 200, [-90, 0, 90, 0], { angle: 30 }),
      arrow('ended', 900, 200, [-80, 0, 80, 0], { width: 160, height: 16, strokeWidth: 2, ends: { start: 'circle', end: 'diamond', scale: 2 } }),
      arrow('slope', 900, 420, [-80, -40, 80, 40], { width: 175, height: 95 }),
      { ...arrow('link', 900, 640, [-100, 0, 100, 0], { width: 202, height: 11.333333, strokeWidth: 2, ends: { start: 'bar', end: 'open-arrow', scale: 1 } }),
        kind: 'connector', routing: 'straight' },
      { ...common, id: 'frame', name: 'frame', kind: 'group', x: 300, y: 560, scaleX: 2, scaleY: 1, angle: 15, width: 103, height: 14,
        fill: null, stroke: null, strokeWidth: 0, children: [arrow('inner', 0, 0, [-50, 0, 50, 0], { width: 103 })] },
    ]);
    const value = async name => Number(await page.getByLabel(name, { exact: true }).getAttribute('aria-valuenow'));
    const radio = name => page.getByRole('radiogroup', { name: 'Reference point' }).getByRole('radio', { name, exact: true });
    const link = page.getByRole('button', { name: 'Link width and height', exact: true });
    const linkTo = async linked => { if ((await link.getAttribute('aria-pressed')) !== String(linked)) await link.click(); };
    // The fields follow a newly chosen point once the inspector has the new selection snapshot.
    const fields = (names, expected, label) => until(async () => {
      const shown = [];
      for (const name of names) shown.push(await value(name));
      return { ok: shown.every((item, index) => Math.abs(item - expected[index]) < 1e-6), shown, expected };
    }, label, 2000);
    const select = async (name, kind) => {
      await page.getByRole('tab', { name: /^Layers/ }).click();
      await page.getByRole('button', { name: `${name} ${kind}`, exact: true }).click();
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === name }), name + ' is selected');
    };
    // Types `typed` into W or H with the point `name` chosen, and checks the finished figure: the point is
    // where it was (shown and saved) and, for a size the line can take, the field and the saved object (a
    // top-level line, unscaled by groups) measure the request.
    const resize = async (id, name, field, typed, linked, label, { exact = true, saved = true } = {}) => {
      const [, rx, ry] = POINTS.find(([point]) => point === name);
      await radio(name).click();
      await linkTo(linked);
      const before = boxOnPage((await project(page)).objects, id).point(rx, ry);
      const input = page.getByLabel(field, { exact: true });
      await input.fill(String(typed)); await input.press('Enter'); await settled(page);
      const after = await project(page), object = find(after.objects, id);
      assert.ok(near(boxOnPage(after.objects, id).point(rx, ry), before, 1e-6), `${label}: the saved ${name} point stays ` + JSON.stringify({ before, after: boxOnPage(after.objects, id).point(rx, ry) }));
      assert.ok(near({ x: await value('X'), y: await value('Y') }, before, 1e-5), `${label}: the shown point stays`);
      if (exact) assert.ok(Math.abs(await value(field) - typed) < 1e-5, `${label}: ${field} shows ${typed}, not ${await value(field)}`);
      const measured = field === 'W' ? object.width * object.scaleX : object.height * object.scaleY;
      if (exact && saved) assert.ok(Math.abs(measured - typed) < 1e-5, `${label}: the saved ${field} is ${typed}, not ${measured}`);
      return after;
    };

    // The default arrow, added from the toolbar, at the top left point.
    await page.getByRole('button', { name: 'Add arrow', exact: true }).click(); await settled(page);
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await radio('Top left').click();
    const added = (await project(page)).objects.find(object => object.name === 'Arrow');
    await fields(['X', 'Y', 'W', 'H'], [508.5, 393, 183, 14], 'the arrow as added');
    const linked = await resize(added.id, 'Top left', 'W', 366, true, 'the default arrow, linked');
    const grown = find(linked.objects, added.id);
    assert.deepEqual([await value('X'), await value('Y'), await value('H')], [508.5, 393, scaleStrokes ? 28 : 14]);
    assert.equal(grown.strokeWidth, scaleStrokes ? 6 : 3, scaleStrokes ? 'strokes scale with a linked resize' : 'the line weight stays');
    assert.deepEqual(grown.ends, added.ends, 'the ends keep their kind and scale');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual(find((await project(page)).objects, added.id), added, 'undo restores the arrow');
    await page.getByTestId('redo').click(); await settled(page);
    assert.deepEqual(find((await project(page)).objects, added.id), grown, 'redo restores the resize');
    // Unlinked from the arrow as added: only the width changes, and the strokes never scale.
    await page.getByTestId('undo').click(); await settled(page);
    const unlinked = find((await resize(added.id, 'Top left', 'W', 366, false, 'the default arrow, unlinked')).objects, added.id);
    assert.deepEqual([await value('H'), unlinked.strokeWidth], [14, 3]);
    // A level arrow's height is its head's: an H it cannot take changes nothing.
    const level = await project(page);
    await linkTo(false);
    const height = page.getByLabel('H', { exact: true });
    await height.fill('40'); await height.press('Enter'); await settled(page);
    assert.deepEqual((await project(page)).objects, level.objects, 'an unreachable height leaves the arrow as it is');
    assert.equal(await value('H'), 14);
    // A width below the arrow's smallest box (18 px: its 16 px head and the shaft's stroke, the shaft
    // itself just vanished behind the head) leaves that smallest box, at the same point.
    const short = await resize(added.id, 'Top left', 'W', 5, false, 'too short', { exact: false });
    assert.ok(find(short.objects, added.id).points.every(Number.isFinite));
    assert.ok(Math.abs(await value('W') - 18) < 1e-5, `the smallest box is 18 px, not ${await value('W')}`);
    await page.getByTestId('undo').click(); await settled(page);
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual(find((await project(page)).objects, added.id), added);

    // Every point stays where it is when the width changes.
    for (const [name] of POINTS) {
      await resize(added.id, name, 'W', 300, true, 'the arrow at ' + name);
      await page.getByTestId('undo').click(); await settled(page);
    }
    // A reopened copy of the linked resize draws and measures the same arrow (and every other object).
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'resized.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(linked)) });
    await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
    await select('Arrow', 'line');
    await radio('Top left').click();
    await fields(['X', 'Y', 'W'], [508.5, 393, 366], 'the reopened arrow');
    assert.deepEqual((await project(page)).objects, linked.objects, 'the reopened figure is the saved one');
    // A turned arrow, other ends, a sloped line (its height too), a connector, and an arrow in a turned group scaled 2 × 1.
    await select('turned', 'line');
    await resize('turned', 'Top left', 'W', 250, false, 'a turned arrow, unlinked');
    await resize('turned', 'Bottom right', 'W', 320, true, 'a turned arrow, linked');
    await select('ended', 'line');
    await resize('ended', 'Bottom right', 'W', 240, true, 'circle and diamond ends');
    await select('slope', 'line');
    await resize('slope', 'Top right', 'W', 200, true, 'a sloped arrow, linked');
    await resize('slope', 'Bottom left', 'H', 150, false, 'a sloped arrow, unlinked height');
    await select('link', 'connector');
    await resize('link', 'Right', 'W', 300, false, 'a connector with bar and open arrow ends');
    const { at } = await view(page, file), centre = at(300, 560);
    await page.mouse.dblclick(centre.x, centre.y);
    await page.locator('.isolation-breadcrumb li').nth(1).waitFor();
    await page.mouse.click(centre.x, centre.y);
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === 'inner' }), 'the member is selected');
    await resize('inner', 'Top left', 'W', 260, true, 'an arrow in an unevenly scaled turned group', { saved: false });
  };
  await scenario('a line with ends resized from W or H keeps its reference point and measures the request: the default arrow linked and unlinked, every point, turned, other ends, a connector, a scaled group, undo, redo and reopen', page => lineScenario(page, false));
  await scenario('with strokes scaling with objects, a linked resize scales the arrow whole and an unlinked one keeps its weight; both keep the point', async page => {
    await page.evaluate(key => {
      const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(key, JSON.stringify({ ...stored, scaleStrokes: true }));
    }, 'openbiofigure:preferences:v2');
    await page.reload();
    await lineScenario(page, true);
  });

  const levelArrow = (id, x, y, extra = {}) => ({ ...common, id, name: id, kind: 'line', x, y, width: 183, height: 14, fill: null, stroke: '#263238',
    strokeWidth: 3, points: [-90, 0, 90, 0], ends: { start: 'none', end: 'arrow', scale: 1 }, ...extra });
  const sizeField = (page, name) => page.getByLabel(name, { exact: true }).getAttribute('aria-valuenow').then(Number);
  const pointRadio = (page, name) => page.getByRole('radiogroup', { name: 'Reference point' }).getByRole('radio', { name, exact: true });
  const setLinked = async (page, linked) => {
    const link = page.getByRole('button', { name: 'Link width and height', exact: true });
    if ((await link.getAttribute('aria-pressed')) !== String(linked)) await link.click();
  };
  const typeSize = async (page, name, typed) => {
    const input = page.getByLabel(name, { exact: true });
    await input.fill(String(typed)); await input.press('Enter'); await settled(page);
  };
  const reopen = async (page, saved) => {
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'reopened.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
    await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
  };

  await scenario('two arrows selected together finish at the requested W, linked and unlinked, with the selection\'s top left kept and constant strokes and heads; undo, redo and reopen', async page => {
    const file = await open(page, [levelArrow('first', 300, 400), levelArrow('second', 800, 400)]);
    const ids = ['first', 'second'], before = strokedBox(file.objects, ids);
    const selectBoth = async objects => {
      const { at } = await view(page, file), one = at(find(objects, 'first').x, 400), two = at(find(objects, 'second').x, 400);
      await page.mouse.click(one.x, one.y);
      await page.keyboard.down('Shift'); await page.mouse.click(two.x, two.y); await page.keyboard.up('Shift');
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await until(async () => {
        const name = await page.getByLabel('Layer name', { exact: true }).inputValue().catch(() => null);
        return { ok: name === '2 objects', name, width: await sizeField(page, 'W').catch(() => null) };
      }, 'both arrows are selected');
    };
    await selectBoth(file.objects);
    await pointRadio(page, 'Top left').click();
    await until(async () => ({ ok: Math.abs(await sizeField(page, 'W') - before.width) < 1e-6, width: await sizeField(page, 'W'), before }), 'the selection shows its stroked box');
    assert.equal(before.width, 686, 'the two arrows with their strokes span 686 px');
    for (const linked of [true, false]) {
      await setLinked(page, linked);
      await typeSize(page, 'W', 1372);
      const saved = await project(page), after = strokedBox(saved.objects, ids);
      assert.ok(Math.abs(await sizeField(page, 'W') - 1372) < 1e-5, `linked ${linked}: the field shows ${await sizeField(page, 'W')}`);
      assert.ok(Math.abs(after.width - 1372) < 1e-5, `linked ${linked}: the saved arrows with their strokes span ${after.width}`);
      assert.ok(near({ x: after.left, y: after.top }, { x: before.left, y: before.top }, 1e-6), `linked ${linked}: the top left stays ` + JSON.stringify({ before, after }));
      assert.ok(Math.abs(await sizeField(page, 'H') - before.height) < 1e-6, 'the height is the heads\' and stays');
      for (const id of ids) {
        const arrow = find(saved.objects, id);
        assert.deepEqual([arrow.strokeWidth, arrow.height, arrow.scaleX, arrow.scaleY, arrow.ends], [3, 14, 1, 1, { start: 'none', end: 'arrow', scale: 1 }], 'stroke and head stay');
        assert.ok(arrow.points.every(Number.isFinite) && arrow.points[1] === 0 && arrow.points[3] === 0);
      }
      await page.getByTestId('undo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, file.objects, 'one undo restores both arrows');
      await page.getByTestId('redo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, saved.objects, 'redo restores the resize');
      if (!linked) {
        // The resized pair reaches past the page's right edge, out of the pointer's reach; the reopened
        // figure is checked as saved, with the same stroked box at the same top left.
        await reopen(page, saved);
        const reopened = await project(page), box = strokedBox(reopened.objects, ids);
        assert.deepEqual(reopened.objects, saved.objects, 'the reopened figure is the saved one');
        assert.ok(Math.abs(box.width - 1372) < 1e-5 && near({ x: box.left, y: box.top }, { x: before.left, y: before.top }, 1e-6), JSON.stringify(box));
      } else {
        await page.getByTestId('undo').click(); await settled(page);
      }
    }
  });

  await scenario('a short open-arrow line reaches a feasible W on the growing side, linked and unlinked, like a line drawn at that size; the smallest box below it; circle and diamond ends', async page => {
    const openEnds = { start: 'none', end: 'open-arrow', scale: 1 };
    const file = await open(page, [levelArrow('open', 400, 300, { height: 15, ends: openEnds }),
      levelArrow('twin', 400, 600, { width: 20, height: 15, points: [-8.5, 0, 8.5, 0], ends: openEnds }),
      levelArrow('dots', 850, 300, { width: 160, height: 16, strokeWidth: 2, points: [-80, 0, 80, 0], ends: { start: 'circle', end: 'diamond', scale: 2 } })]);
    const select = async name => {
      await page.getByRole('tab', { name: /^Layers/ }).click();
      await page.getByRole('button', { name: `${name} line`, exact: true }).click();
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === name }), name + ' is selected');
    };
    // Resizes with the top left chosen and returns the saved figure, checking that the top left stays.
    const resize = async (id, name, typed, linked) => {
      await pointRadio(page, 'Top left').click();
      await setLinked(page, linked);
      const start = boxOnPage((await project(page)).objects, id).point(-1, -1);
      await typeSize(page, name, typed);
      const saved = await project(page);
      assert.ok(near(boxOnPage(saved.objects, id).point(-1, -1), start, 1e-6), `${id} ${name} ${typed}: the top left stays`);
      return saved;
    };
    await select('twin');
    assert.deepEqual([await sizeField(page, 'W'), await sizeField(page, 'H')], [20, 15], 'a line drawn at 20 px measures 20 × 15');
    const twin = find(file.objects, 'twin');
    await select('open');
    for (const linked of [true, false]) {
      const saved = await resize('open', 'W', 20, linked), line = find(saved.objects, 'open');
      assert.ok(Math.abs(await sizeField(page, 'W') - 20) < 1e-5, `linked ${linked}: W shows ${await sizeField(page, 'W')}`);
      assert.ok(Math.abs(line.width - 20) < 1e-5 && Math.abs(line.height - 15) < 1e-6, JSON.stringify(line));
      assert.ok(line.points.every((value, index) => Math.abs(value - twin.points[index]) < 1e-5), 'the line is drawn like the one drawn at 20 px: ' + JSON.stringify(line.points));
      assert.deepEqual([line.strokeWidth, line.ends], [twin.strokeWidth, twin.ends]);
      if (!linked) {
        await reopen(page, saved);
        await select('open');
        assert.ok(Math.abs(await sizeField(page, 'W') - 20) < 1e-5, 'the reopened line measures 20');
        assert.deepEqual((await project(page)).objects, saved.objects);
      } else {
        await page.getByTestId('undo').click(); await settled(page);
        assert.deepEqual((await project(page)).objects, file.objects);
      }
    }
    // Below its smallest box (15 px: the head spans the whole line) the line takes the smallest.
    await resize('open', 'W', 5, false);
    assert.ok(Math.abs(await sizeField(page, 'W') - 15) < 1e-5, `the smallest box is 15 px, not ${await sizeField(page, 'W')}`);
    await select('dots');
    await resize('dots', 'W', 30, true);
    assert.ok(Math.abs(await sizeField(page, 'W') - 30) < 1e-5, `circle and diamond ends at 30 px, not ${await sizeField(page, 'W')}`);
  });

  await scenario('a valid imported line 2e-300 px long resizes to W 1000 with finite points; the figure then keeps saving, takes a new title and saves as a file', async page => {
    const file = await open(page, [levelArrow('speck', 600, 400, { width: 33, points: [-1e-300, 0, 1e-300, 0] })]);
    await page.getByRole('tab', { name: /^Layers/ }).click();
    await page.getByRole('button', { name: 'speck line', exact: true }).click();
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await pointRadio(page, 'Top left').click();
    await setLinked(page, true);
    const start = boxOnPage(file.objects, 'speck').point(-1, -1);
    await typeSize(page, 'W', 1000);
    assert.equal(await page.locator('.save-status.status-error').count(), 0, 'the resize saves');
    const saved = await project(page), speck = find(saved.objects, 'speck');
    assert.ok(speck.points.every(value => Number.isFinite(value) && Math.abs(value) < 1e6), JSON.stringify(speck.points));
    assert.ok(Math.abs(speck.width - 1000) < 1e-5 && Math.abs(await sizeField(page, 'W') - 1000) < 1e-5, `W is ${speck.width}`);
    assert.ok(near(boxOnPage(saved.objects, 'speck').point(-1, -1), start, 1e-6), 'the top left stays');
    assert.deepEqual([speck.strokeWidth, speck.height, speck.ends], [3, 14, { start: 'none', end: 'arrow', scale: 1 }]);
    // Ordinary edits keep working: a new title is saved, and the figure saves as a file with it.
    const title = page.getByRole('textbox', { name: 'Figure title' });
    await title.fill('Recovered figure'); await title.press('Enter'); await settled(page);
    assert.equal(await page.locator('.save-status.status-error').count(), 0, 'the title saves');
    const exported = await project(page);
    assert.equal(exported.metadata.title, 'Recovered figure');
    assert.deepEqual(find(exported.objects, 'speck'), speck);
    await page.getByTestId('undo').click(); await settled(page);
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, file.objects, 'undo returns to the imported line');
  });

  const selectLine = async (page, name, kind = 'line') => {
    await page.getByRole('tab', { name: /^Layers/ }).click();
    await page.getByRole('button', { name: `${name} ${kind}`, exact: true }).click();
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === name }), name + ' is selected');
  };

  await scenario('a slanted arrow reaches a width (and, transposed, a height) between the branches of its box, as the line drawn at that size; undo, redo and reopen', async page => {
    const file = await open(page, [
      levelArrow('slant', 600, 400, { width: 180, height: 38.548748, points: [0, 0, 90, 15] }),
      levelArrow('model', 300, 650, { width: 13.5, height: 30, points: [0, 0, 6.75, 15] }),
      levelArrow('tall', 950, 400, { width: 38.548748, height: 180, points: [0, 0, 15, 90] }),
    ]);
    await selectLine(page, 'model');
    const model = { w: await sizeField(page, 'W'), h: await sizeField(page, 'H') };
    assert.deepEqual(model, { w: 13.5, h: 30 }, 'the line drawn 6.75 × 15 measures 13.5 × 30');
    for (const [id, field, other] of [['slant', 'W', 'H'], ['tall', 'H', 'W']]) {
      await selectLine(page, id);
      await pointRadio(page, 'Top left').click();
      await setLinked(page, false);
      const start = await project(page), corner = boxOnPage(start.objects, id).point(-1, -1);
      await typeSize(page, field, 13.5);
      const saved = await project(page), line = find(saved.objects, id);
      assert.ok(Math.abs(await sizeField(page, field) - 13.5) < 1e-5, `${id}: ${field} shows ${await sizeField(page, field)}`);
      assert.ok(Math.abs(await sizeField(page, other) - 30) < 1e-5, `${id}: ${other} is the model's 30, not ${await sizeField(page, other)}`);
      assert.ok(Math.abs((field === 'W' ? line.width : line.height) - 13.5) < 1e-5, `${id}: saved ${JSON.stringify(line)}`);
      const expected = id === 'slant' ? [0, 0, 6.75, 15] : [0, 0, 15, 6.75];
      assert.ok(line.points.every((value, index) => Math.abs(value - expected[index]) < 1e-5), `${id}: drawn as the model: ${JSON.stringify(line.points)}`);
      assert.ok(near(boxOnPage(saved.objects, id).point(-1, -1), corner, 1e-6), `${id}: the top left stays`);
      if (id === 'slant') assert.ok(near(corner, { x: 510, y: 380.725626 }, 1e-6), JSON.stringify(corner));
      await page.getByTestId('undo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, start.objects, 'one undo restores the line');
      await page.getByTestId('redo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, saved.objects, 'redo restores the resize');
      await reopen(page, saved);
      assert.deepEqual((await project(page)).objects, saved.objects, 'the reopened figure is the saved one');
      await selectLine(page, id);
      assert.ok(Math.abs(await sizeField(page, field) - 13.5) < 1e-5, 'and measures the request');
    }
  });

  await scenario('an arrow whose end lies 5e-324 px off its axis (and the 1e-300 and level controls) narrows to W 20 unlinked from its top left, with its stroke and offset kept; undo, redo and reopen', async page => {
    await open(page, [
      levelArrow('arrow', 600, 400, { name: 'Arrow', points: [-90, 0, 90, 5e-324] }),
      levelArrow('hair', 300, 650, { points: [-90, 0, 90, 1e-300] }),
      levelArrow('level', 900, 650),
    ]);
    for (const [id, name, offset] of [['arrow', 'Arrow', 5e-324], ['hair', 'hair', 1e-300], ['level', 'level', 0]]) {
      await selectLine(page, name);
      await pointRadio(page, 'Top left').click();
      await setLinked(page, false);
      const start = await project(page), corner = boxOnPage(start.objects, id).point(-1, -1);
      if (id === 'arrow') assert.ok(near(corner, { x: 508.5, y: 393 }, 1e-6), JSON.stringify(corner));
      await typeSize(page, 'W', 20);
      assert.equal(await page.locator('.save-status.status-error').count(), 0, `${id}: the resize saves`);
      const saved = await project(page), line = find(saved.objects, id);
      assert.ok(Math.abs(await sizeField(page, 'W') - 20) < 1e-5, `${id}: W shows ${await sizeField(page, 'W')}`);
      assert.ok(Math.abs(line.width - 20) < 1e-5 && Math.abs(line.height - 14) < 1e-6, `${id}: saved ${JSON.stringify(line)}`);
      assert.ok(Math.abs(line.points[0] + 8.5) < 1e-5 && Math.abs(line.points[2] - 8.5) < 1e-5, `${id}: drawn to ${JSON.stringify(line.points)}`);
      assert.deepEqual([line.points[1], line.points[3]], [0, offset], `${id}: the end keeps its offset`);
      assert.deepEqual([line.strokeWidth, line.scaleX, line.scaleY, line.ends], [3, 1, 1, { start: 'none', end: 'arrow', scale: 1 }], `${id}: stroke and head stay`);
      assert.ok(near(boxOnPage(saved.objects, id).point(-1, -1), corner, 1e-6), `${id}: the top left stays`);
      await page.getByTestId('undo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, start.objects, `${id}: one undo restores the line`);
      await page.getByTestId('redo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, saved.objects, `${id}: redo restores the resize`);
      await reopen(page, saved);
      assert.deepEqual((await project(page)).objects, saved.objects, `${id}: the reopened figure is the saved one`);
      await selectLine(page, name);
      assert.ok(Math.abs(await sizeField(page, 'W') - 20) < 1e-5, `${id}: and measures 20`);
    }
  });

  // An edit the figure's limits reject leaves the accepted figure exactly as it was (geometry, metadata,
  // selection, history, publication), and the next edits save, undo, export and reopen normally.
  const rejectThenRecover = async (page, select, selectedName, resize, label) => {
    const before = await project(page), saving = await saves(page), undoable = await page.getByTestId('undo').isEnabled();
    await select();
    await resize();
    await settled(page);
    const rejected = await project(page);
    assert.deepEqual(rejected.objects, before.objects, `${label}: the rejected edit leaves every object as accepted`);
    assert.deepEqual(rejected.metadata, before.metadata, `${label}: and the metadata`);
    assert.equal(await page.getByLabel('Layer name', { exact: true }).inputValue(), selectedName, `${label}: the selection stays`);
    assert.equal(await page.getByTestId('undo').isEnabled(), undoable, `${label}: no step is recorded`);
    assert.equal(await saves(page), saving, `${label}: nothing is saved`);
    assert.equal(await page.locator('.save-status.status-error').count(), 0);
    // The next edit is an ordinary one: one step, saved, exported and reopened as accepted.
    const title = page.getByRole('textbox', { name: 'Figure title' });
    await title.fill('After ' + label); await title.press('Enter'); await settled(page);
    assert.equal(await page.locator('.save-status.status-error').count(), 0, `${label}: the next edit saves`);
    assert.ok(await saves(page) > saving, `${label}: and is saved`);
    const exported = await project(page);
    assert.equal(exported.metadata.title, 'After ' + label);
    assert.deepEqual(exported.objects, before.objects);
    await page.getByTestId('undo').click(); await settled(page);
    assert.equal((await project(page)).metadata.title, before.metadata.title, `${label}: the title edit is one step`);
    await page.getByTestId('redo').click(); await settled(page);
    await reopen(page, exported);
    const reopened = await project(page);
    assert.deepEqual([reopened.objects, reopened.metadata.title], [exported.objects, exported.metadata.title], `${label}: the reopened figure is the accepted one`);
    await watchSaves(page);
  };

  await scenario('resizes past the coordinate limit are rejected without a trace for ordinary, unevenly stored, 2e-300 px, slanted and ±1e6 lines, linked and unlinked; the figure keeps saving and a later resize succeeds', async page => {
    await open(page, [
      levelArrow('limit', 999900, 400, { points: [-1000000, 0, 1000000, 0] }),
      levelArrow('plain', 999900, 200),
      levelArrow('odd', 999900, 300, { width: 200, height: 20 }),
      levelArrow('speck', 999900, 500, { width: 33, points: [-1e-300, 0, 1e-300, 0] }),
      levelArrow('slant', 999900, 600, { width: 180, height: 38.548748, points: [0, 0, 90, 15] }),
      levelArrow('near', 600, 400),
    ]);
    await watchSaves(page);
    for (const [id, typed, linked] of [['limit', 1000000, true], ['limit', 1000000, false], ['plain', 1000, false], ['odd', 1000, true], ['speck', 1000, false], ['slant', 1000, false]])
      await rejectThenRecover(page, async () => {
        await selectLine(page, id);
        await pointRadio(page, 'Top left').click();
        await setLinked(page, linked);
      }, id, () => typeSize(page, 'W', typed), `${id} at W ${typed}, linked ${linked}`);
    // A resize within the limits now succeeds: one step, saved, and reopened as saved.
    await selectLine(page, 'near');
    const before = await project(page);
    await typeSize(page, 'W', 366);
    const resized = await project(page);
    assert.ok(Math.abs(find(resized.objects, 'near').width - 366) < 1e-5 && Math.abs(await sizeField(page, 'W') - 366) < 1e-5);
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, before.objects, 'the resize is one step');
    await page.getByTestId('redo').click(); await settled(page);
    await reopen(page, resized);
    assert.deepEqual((await project(page)).objects, resized.objects);
  });

  await scenario('a multiple selection whose resize the scale limit rejects is restored with its arrow\'s rebuilt shape and stays selected; the figure keeps saving and a later resize succeeds', async page => {
    const file = await open(page, [levelArrow('arrow', 300, 400), rect('wide', 700, 400, 60, 40, { scaleX: 2, scaleY: 1 })]);
    const { at } = await view(page, file), one = at(300, 400), two = at(700, 400);
    const selectBoth = async () => {
      const empty = at(80, 80);
      await page.mouse.click(empty.x, empty.y);
      await page.mouse.click(one.x, one.y);
      await page.keyboard.down('Shift'); await page.mouse.click(two.x, two.y); await page.keyboard.up('Shift');
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === '2 objects' }), 'both are selected');
    };
    await watchSaves(page);
    for (const linked of [true, false])
      await rejectThenRecover(page, async () => {
        await selectBoth();
        await pointRadio(page, 'Top left').click();
        await setLinked(page, linked);
      }, '2 objects', () => typeSize(page, 'W', 1000000), `the selection at W 1000000, linked ${linked}`);
    await selectBoth();
    const before = await project(page), start = strokedBox(before.objects, ['arrow', 'wide']);
    await typeSize(page, 'W', 900);
    // The two differ in width, so the field shows them as mixed: the box is measured from the saved figure.
    const resized = await project(page), box = strokedBox(resized.objects, ['arrow', 'wide']);
    assert.ok(Math.abs(box.width - 900) < 1e-5, `the selection measures ${box.width}`);
    assert.ok(near({ x: box.left, y: box.top }, { x: start.left, y: start.top }, 1e-6), 'from the same top left');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, before.objects, 'the resize is one step');
  });

  await scenario('imported arrows 2e-306, 2e-310 and 1e-323 px long resize to W 100 from their top left, linked and unlinked, with finite points; the figure then takes a title, saves, exports and reopens as drawn', async page => {
    const tiny = [['e306', 1e-306], ['e310', 1e-310], ['least', Number.MIN_VALUE]];
    await open(page, tiny.map(([id, size], index) => levelArrow(id, 300 + 300 * index, 400, { width: 33, points: [-size, 0, size, 0] })));
    for (const [id] of tiny) for (const linked of [false, true]) {
      const label = `${id}, linked ${linked}`;
      await selectLine(page, id);
      await pointRadio(page, 'Top left').click();
      await setLinked(page, linked);
      const start = await project(page), corner = boxOnPage(start.objects, id).point(-1, -1);
      await typeSize(page, 'W', 100);
      assert.equal(await page.locator('.save-status.status-error').count(), 0, `${label}: the resize saves`);
      const saved = await project(page), line = find(saved.objects, id);
      assert.ok(Math.abs(await sizeField(page, 'W') - 100) < 1e-5 && Math.abs(line.width - 100) < 1e-5 && Math.abs(line.height - 14) < 1e-6, `${label}: saved ${JSON.stringify(line)}`);
      assert.ok(line.points.every(value => Number.isFinite(value) && Math.abs(value) <= 5e5), `${label}: ${JSON.stringify(line.points)}`);
      assert.ok(Math.abs(line.points[0] + 48.5) < 1e-5 && Math.abs(line.points[2] - 48.5) < 1e-5 && line.points[1] === 0 && line.points[3] === 0, `${label}: drawn to ${JSON.stringify(line.points)}`);
      assert.deepEqual([line.strokeWidth, line.scaleX, line.scaleY, line.ends], [3, 1, 1, { start: 'none', end: 'arrow', scale: 1 }], `${label}: stroke and head stay`);
      assert.ok(near(boxOnPage(saved.objects, id).point(-1, -1), corner, 1e-6), `${label}: the top left stays`);
      await page.getByTestId('undo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, start.objects, `${label}: one undo restores the line`);
      await page.getByTestId('redo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, saved.objects, `${label}: redo restores the resize`);
      // Back to the imported line for the linked resize.
      if (!linked) { await page.getByTestId('undo').click(); await settled(page); }
    }
    // The resized figure keeps saving: a new title, the file, the SVG export and the reopened figure.
    await watchSaves(page);
    const title = page.getByRole('textbox', { name: 'Figure title' });
    await title.fill('Tiny arrows'); await title.press('Enter'); await settled(page);
    assert.equal(await page.locator('.save-status.status-error').count(), 0, 'the title saves');
    assert.ok(await saves(page) > 0, 'and is saved');
    const exported = await project(page), live = await exportedShapes(page);
    assert.equal(exported.metadata.title, 'Tiny arrows');
    for (const [id] of tiny) assert.ok(Math.abs(find(exported.objects, id).width - 100) < 1e-5, `${id} stays at W 100`);
    await reopen(page, exported);
    assert.deepEqual((await project(page)).objects, exported.objects, 'the reopened figure is the saved one');
    assert.deepEqual(await exportedShapes(page), live, 'and draws as the live one');
    await selectLine(page, 'least');
    assert.ok(Math.abs(await sizeField(page, 'W') - 100) < 1e-5, 'and measures 100');
  });

  await scenario('an imported arrow stored at 200 × 20 that draws 183 × 14 takes W 183 or H 14 from its top left, linked and unlinked: shown, saved and reopened, and undone to its stored box; a size the arrow already has changes nothing', async page => {
    const file = await open(page, [levelArrow('stored', 600, 400, { width: 200, height: 20 }), levelArrow('drawn', 600, 650)]);
    assert.deepEqual([find(file.objects, 'stored').width, find(file.objects, 'stored').height], [200, 20], 'the stored box is kept on opening');
    for (const [field, typed, linked] of [['W', 183, false], ['W', 183, true], ['H', 14, false], ['H', 14, true]]) {
      const label = `${field} ${typed}, linked ${linked}`;
      await selectLine(page, 'stored');
      await pointRadio(page, 'Top left').click();
      await setLinked(page, linked);
      const start = await project(page), corner = boxOnPage(start.objects, 'stored').point(-1, -1);
      assert.ok(near(corner, { x: 500, y: 390 }, 1e-6), `${label}: ${JSON.stringify(corner)}`);
      await typeSize(page, field, typed);
      const saved = await project(page), line = find(saved.objects, 'stored');
      assert.ok(Math.abs(await sizeField(page, 'W') - 183) < 1e-5 && Math.abs(await sizeField(page, 'H') - 14) < 1e-5,
        `${label}: the fields show ${await sizeField(page, 'W')} × ${await sizeField(page, 'H')}`);
      assert.ok(Math.abs(line.width - 183) < 1e-6 && Math.abs(line.height - 14) < 1e-6, `${label}: saved ${JSON.stringify(line)}`);
      assert.deepEqual([line.points, line.strokeWidth, line.scaleX, line.scaleY, line.ends], [[-90, 0, 90, 0], 3, 1, 1, { start: 'none', end: 'arrow', scale: 1 }],
        `${label}: drawn as before`);
      assert.ok(near(boxOnPage(saved.objects, 'stored').point(-1, -1), corner, 1e-6), `${label}: the top left stays`);
      await page.getByTestId('undo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, start.objects, `${label}: one undo restores the stored 200 × 20`);
      await page.getByTestId('redo').click(); await settled(page);
      assert.deepEqual((await project(page)).objects, saved.objects, `${label}: redo restores the resize`);
      await reopen(page, saved);
      assert.deepEqual((await project(page)).objects, saved.objects, `${label}: the reopened figure is the saved one`);
      await selectLine(page, 'stored');
      assert.ok(Math.abs(await sizeField(page, field) - typed) < 1e-5, `${label}: and measures the request`);
      await reopen(page, start);
    }
    // W 183 and H 14, which the drawn arrow already measures, change nothing: no step, save or timestamp.
    await selectLine(page, 'drawn');
    await watchSaves(page);
    const before = await project(page), undoable = await page.getByTestId('undo').isEnabled();
    for (const linked of [false, true]) {
      await setLinked(page, linked);
      await typeSize(page, 'W', 183);
      await typeSize(page, 'H', 14);
    }
    const after = await project(page);
    assert.deepEqual([after.objects, after.metadata], [before.objects, before.metadata], 'the figure and its metadata are unchanged');
    assert.equal(await page.getByTestId('undo').isEnabled(), undoable, 'no step is recorded');
    assert.equal(await saves(page), 0, 'nothing is saved');
  });

  const ellipse = (id, x, y) => ({ ...common, id, name: id, kind: 'ellipse', x, y, width: 60, height: 40, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2 });

  await scenario('a rejected resize leaves every shape drawn as accepted: ellipses (W and H, linked and unlinked, alone or with a rectangle) keep their radii, rectangles and plain and ended lines their geometry, in the live SVG as in the figure reopened; the next edits save and draw as reopened', async page => {
    // Each figure is opened from the same empty one. The SVG export refuses transforms beyond its supported
    // range, so a figure with an object at 999900 is exported only once that object is moved into range.
    const template = await open(page, []);
    const figure = async objects => { await reopen(page, { ...template, objects }); await watchSaves(page); };
    const radii = shapes => shapes.filter(shape => shape.tag === 'ellipse').map(shape => [shape.attributes.rx, shape.attributes.ry]);
    // The live figure is exported with nothing selected, as the reopened one is.
    const deselect = async () => { const empty = (await view(page, template)).at(80, 80); await page.mouse.click(empty.x, empty.y); };
    // A rejected edit: the figure, its metadata, the selection and the history stay, and nothing is saved.
    const rejected = async (before, saving, undoable, selectedName, label) => {
      const after = await project(page);
      assert.deepEqual([after.objects, after.metadata], [before.objects, before.metadata], `${label}: the rejected edit leaves the figure as accepted`);
      assert.equal(await page.getByLabel('Layer name', { exact: true }).inputValue(), selectedName, `${label}: the selection stays`);
      assert.equal(await page.getByTestId('undo').isEnabled(), undoable, `${label}: no step is recorded`);
      assert.equal(await saves(page), saving, `${label}: nothing is saved`);
      assert.equal(await page.locator('.save-status.status-error').count(), 0);
    };
    // Each off-page object in a figure of its own: the rejected resize leaves the accepted figure exactly,
    // and once moved into range by X and Y the object keeps its accepted shape and draws, in the live SVG
    // (a stale ellipse radius included), exactly as the saved figure reopened.
    const cases = [
      [ellipse('oval', 999900, 400), 'ellipse', 'W', false], [ellipse('round', 999900, 500), 'ellipse', 'W', true],
      [ellipse('tall', 300, 999900), 'ellipse', 'H', false], [ellipse('high', 400, 999900), 'ellipse', 'H', true],
      [rect('box', 999900, 200, 60, 40), 'rect', 'W', false],
      [{ ...common, id: 'bare', name: 'bare', kind: 'line', x: 999900, y: 600, width: 180, height: 0.1, fill: null, stroke: '#263238', strokeWidth: 3, points: [-90, 0, 90, 0] }, 'line', 'W', false],
      [levelArrow('arrow', 999900, 800), 'line', 'W', true],
    ];
    for (const [fixture, kind, field, linked] of cases) {
      const id = fixture.id, label = `${id} at ${field} 1000, linked ${linked}`;
      await figure([fixture]);
      const before = await project(page), saving = await saves(page), undoable = await page.getByTestId('undo').isEnabled();
      const accepted = find(before.objects, id);
      await selectLine(page, id, kind);
      await pointRadio(page, 'Top left').click();
      await setLinked(page, linked);
      await typeSize(page, field, 1000);
      await rejected(before, saving, undoable, id, label);
      if (kind !== 'line') assert.ok(Math.abs(await sizeField(page, 'W') - accepted.width) < 1e-6 && Math.abs(await sizeField(page, 'H') - accepted.height) < 1e-6, `${label}: W and H show the accepted box`);
      // Moved into range, an ordinary edit: saved where typed, with the accepted shape.
      await typeSize(page, 'X', 300);
      await typeSize(page, 'Y', 300);
      assert.ok(await saves(page) > saving, `${label}: the move is saved`);
      const moved = await project(page), object = find(moved.objects, id);
      // A level plain line is drawn 0 px high and saved at the smallest height, 0.1 px.
      const corner = boxOnPage(moved.objects, id).point(-1, -1), drawnTop = id === 'bare' ? corner.y + 0.05 : corner.y;
      assert.ok(near({ x: corner.x, y: drawnTop }, { x: 300, y: 300 }, 1e-6), `${label}: moved into range to ${JSON.stringify(corner)}`);
      assert.deepEqual({ ...object, x: accepted.x, y: accepted.y }, accepted, `${label}: the moved object keeps its accepted shape`);
      await deselect();
      const live = await exportedShapes(page);
      if (kind === 'ellipse') assert.deepEqual(radii(live), [['30', '20']], `${label}: the live ellipse is drawn with radii 30 × 20`);
      if (kind === 'rect') assert.ok(live.some(item => item.tag === 'rect' && item.attributes.width === '60' && item.attributes.height === '40'), `${label}: the live rectangle is drawn 60 × 40`);
      if (id === 'bare') assert.ok(live.some(item => item.tag === 'line' && item.attributes.x1 === '-90' && item.attributes.x2 === '90'), `${label}: the live line is drawn 180 px long`);
      if (id === 'arrow') assert.equal(live.filter(item => item.tag === 'path').length, 2, `${label}: the live arrow is drawn as its shaft and head`);
      await reopen(page, moved);
      assert.deepEqual(await exportedShapes(page), live, `${label}: the live SVG is the reopened figure's`);
    }
    // The ellipse with a rectangle, in a figure on the page. The rectangle on the right is 0.1 px wide, so
    // at W 1000000 its centre lands at the selection's right edge, past the 1e6 coordinate cap.
    await figure([ellipse('pair-oval', 300, 650), rect('pair-box', 700, 650, 0.1, 40)]);
    const { at } = await view(page, await project(page)), one = at(300, 650), two = at(700, 650), empty = at(80, 80);
    const selectPair = async () => {
      await page.mouse.click(empty.x, empty.y);
      await page.mouse.click(one.x, one.y);
      await page.keyboard.down('Shift'); await page.mouse.click(two.x, two.y); await page.keyboard.up('Shift');
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === '2 objects' }), 'the ellipse and the rectangle are selected');
    };
    for (const linked of [false, true]) {
      const label = `the ellipse with a rectangle at W 1000000, linked ${linked}`;
      const before = await project(page), accepted = await exportedShapes(page), saving = await saves(page), undoable = await page.getByTestId('undo').isEnabled();
      await selectPair();
      await pointRadio(page, 'Top left').click();
      await setLinked(page, linked);
      await typeSize(page, 'W', 1000000);
      await rejected(before, saving, undoable, '2 objects', label);
      await page.mouse.click(empty.x, empty.y);
      assert.deepEqual(await exportedShapes(page), accepted, `${label}: the live SVG draws both as accepted`);
    }
    // The next resize of the pair is an ordinary one: saved, and drawn as the saved figure reopened.
    await selectPair();
    await typeSize(page, 'W', 600);
    assert.equal(await page.locator('.save-status.status-error').count(), 0, 'the resize saves');
    const resized = await project(page);
    assert.ok(find(resized.objects, 'pair-oval').width > 60, JSON.stringify(find(resized.objects, 'pair-oval')));
    await page.mouse.click(empty.x, empty.y);
    const live = await exportedShapes(page);
    await reopen(page, resized);
    assert.deepEqual(await exportedShapes(page), live, 'the resized pair draws as reopened');
  });

  await scenario('a steep arrow drawn 183 px wide narrows to W 14.2 unlinked from its top left with constant strokes: shown, saved and reopened at 14.2 with finite points and the top left kept; undo restores 183 and redo 14.2', async page => {
    await open(page, [levelArrow('steep', 600, 400, { points: [-90, 0, 90, 15] })]);
    await selectLine(page, 'steep');
    await pointRadio(page, 'Top left').click();
    await setLinked(page, false);
    const start = await project(page), corner = boxOnPage(start.objects, 'steep').point(-1, -1);
    assert.ok(Math.abs(await sizeField(page, 'W') - 183) < 1e-6, `the arrow measures ${await sizeField(page, 'W')}`);
    await typeSize(page, 'W', 14.2);
    assert.equal(await page.locator('.save-status.status-error').count(), 0, 'the resize saves');
    const saved = await project(page), line = find(saved.objects, 'steep');
    assert.ok(Math.abs(await sizeField(page, 'W') - 14.2) <= 1e-6 && Math.abs(line.width - 14.2) <= 1e-6, `shown ${await sizeField(page, 'W')}, saved ${JSON.stringify(line)}`);
    assert.ok(line.points.every(Number.isFinite), JSON.stringify(line.points));
    assert.deepEqual([line.strokeWidth, line.scaleX, line.scaleY, line.ends], [3, 1, 1, { start: 'none', end: 'arrow', scale: 1 }], 'stroke and head stay');
    assert.ok(near(boxOnPage(saved.objects, 'steep').point(-1, -1), corner, 1e-6), 'the top left stays');
    await page.getByTestId('undo').click(); await settled(page);
    const undone = await project(page);
    assert.deepEqual(undone.objects, start.objects, 'one undo restores the line');
    assert.equal(find(undone.objects, 'steep').width, 183);
    await page.getByTestId('redo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects, saved.objects, 'redo restores W 14.2');
    await reopen(page, saved);
    assert.deepEqual((await project(page)).objects, saved.objects, 'the reopened figure is the saved one');
    await selectLine(page, 'steep');
    assert.ok(Math.abs(await sizeField(page, 'W') - 14.2) <= 1e-6, `and measures ${await sizeField(page, 'W')}`);
  });

  // React's developer-tools hook, which the page installs before the app starts, as `window.editor()`, and the
  // undo history's depths, [undo, redo], as `window.undoDepth()`.
  const reachable = page => page.addInitScript(() => {
    let root = null;
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {},
      onScheduleFiberRoot() {}, onCommitFiberRoot: (_id, fiberRoot) => { root = fiberRoot; }, onPostCommitFiberRoot() {}, onCommitFiberUnmount() {} };
    // The first value a component's ref holds that passes `test`.
    const held = test => {
      const seen = new Set(), stack = [root?.current];
      while (stack.length) {
        const fiber = stack.pop();
        if (!fiber || seen.has(fiber)) continue;
        seen.add(fiber);
        for (let hook = fiber.memoizedState; hook && typeof hook === 'object' && 'next' in hook; hook = hook.next) {
          const value = hook.memoizedState?.current;
          if (value && test(value)) return value;
        }
        stack.push(fiber.child, fiber.sibling);
      }
      return null;
    };
    window.editor = () => {
      const editor = held(value => typeof value.settle === 'function' && typeof value.apply === 'function' && typeof value.paste === 'function');
      if (!editor) throw new Error('The editor is not shown.');
      return editor;
    };
    window.undoDepth = () => {
      const history = held(value => typeof value.undoDepth === 'number' && typeof value.redoDepth === 'number');
      if (!history) throw new Error('The undo history is not reachable.');
      return [history.undoDepth, history.redoDepth];
    };
  });
  // The editor and the undo history reachable, and every write to the app's IndexedDB stores counted (put, add,
  // delete and clear on any object store), from before the app starts.
  const observed = async page => {
    await reachable(page);
    await page.addInitScript(() => {
      window.writes = 0;
      for (const name of ['put', 'add', 'delete', 'clear']) {
        const write = IDBObjectStore.prototype[name];
        IDBObjectStore.prototype[name] = function (...args) { window.writes++; return write.apply(this, args); };
      }
    });
    await page.reload();
  };
  // What a rejected edit leaves as it was: the autosaves begun, the IndexedDB writes, the undo and redo depths and
  // the Undo button.
  const marks = async page => ({ saves: await saves(page), undoable: await page.getByTestId('undo').isEnabled(),
    ...await page.evaluate(() => ({ writes: window.writes, history: window.undoDepth() })) });
  // A rejected edit: the figure and its metadata as accepted, the selection kept, no step, no save and no write.
  const assertRejected = async (page, before, marked, selectedName, label) => {
    assert.deepEqual(await marks(page), marked, `${label}: no step is recorded, nothing is saved or written`);
    const after = await project(page);
    assert.deepEqual([after.objects, after.metadata], [before.objects, before.metadata], `${label}: the rejected edit leaves the figure as accepted`);
    assert.equal(await page.getByLabel('Layer name', { exact: true }).inputValue(), selectedName, `${label}: the selection stays`);
    assert.equal(await page.locator('.save-status.status-error').count(), 0);
  };
  const longArrow = () => levelArrow('long', 600, 400, { points: [-1000000, 0, 1000000, 0] });

  await scenario('a turned ellipse resized with a 0.1 px wide rectangle past the coordinate limit is restored without shear: the figure as accepted, no step or save, the live SVG as accepted; moved to X 500 it saves and draws, live, as the saved figure reopened', async page => {
    await observed(page);
    const file = await open(page, [{ ...ellipse('turned', 300, 650), angle: 45 }, rect('sliver', 700, 650, 0.1, 40)]);
    await watchSaves(page);
    const { at } = await view(page, file), one = at(300, 650), two = at(700, 650), empty = at(80, 80);
    const accepted = await exportedShapes(page);
    await page.mouse.click(empty.x, empty.y);
    await page.mouse.click(one.x, one.y);
    await page.keyboard.down('Shift'); await page.mouse.click(two.x, two.y); await page.keyboard.up('Shift');
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === '2 objects' }), 'the ellipse and the rectangle are selected');
    await pointRadio(page, 'Top left').click();
    await setLinked(page, false);
    const before = await project(page), marked = await marks(page);
    await typeSize(page, 'W', 1000000);
    await assertRejected(page, before, marked, '2 objects', 'W 1000000');
    await page.mouse.click(empty.x, empty.y);
    assert.deepEqual(await exportedShapes(page), accepted, 'the live SVG draws both as accepted');
    // The next edit is an ordinary one, and the live figure draws as the saved one reopened.
    await selectLine(page, 'turned', 'ellipse');
    await typeSize(page, 'X', 500);
    assert.equal(await page.locator('.save-status.status-error').count(), 0, 'the move saves');
    assert.ok(await saves(page) > marked.saves, 'and is saved');
    const moved = await project(page);
    assert.notEqual(find(moved.objects, 'turned').x, 300, 'the ellipse moved');
    assert.deepEqual({ ...find(moved.objects, 'turned'), x: 0 }, { ...find(before.objects, 'turned'), x: 0 }, 'only its place changed');
    await page.mouse.click(empty.x, empty.y);
    const live = await exportedShapes(page);
    assert.ok(!JSON.stringify(live).includes('-1.4142'), 'no shear is drawn');
    await reopen(page, moved);
    assert.deepEqual(await exportedShapes(page), live, 'the live SVG is the reopened figure\'s');
  });

  await scenario('a rejected resize inside an open group keeps the group open: the figure as accepted, no step or save; an object outside the group ignores a drag as it did before the rejection, after Escape it can be dragged, and a locked one never', async page => {
    const outer = { ...common, id: 'outer', name: 'outer', kind: 'group', x: -999000, y: 0, width: 1200, height: 800, fill: null, stroke: null, strokeWidth: 0,
      children: [ellipse('nested', 999900, 400)] };
    await observed(page);
    const file = await open(page, [outer, rect('outside', 500, 400, 80, 60), rect('pinned', 300, 200, 80, 60, { locked: true })]);
    await watchSaves(page);
    const { at, zoom } = await view(page, file);
    const selectNested = async () => {
      await page.getByRole('tab', { name: /^Layers/ }).click();
      await page.getByLabel('Find layers', { exact: true }).fill('nested');
      await page.getByRole('button', { name: 'nested ellipse', exact: true }).click();
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === 'nested' }), 'nested is selected');
      await page.locator('.isolation-breadcrumb').waitFor();
    };
    const drag = async (x, y) => {
      const point = at(x, y);
      await page.mouse.move(point.x, point.y); await page.mouse.down();
      await page.mouse.move(point.x + 45, point.y, { steps: 8 }); await page.mouse.up();
      await settled(page);
    };
    // Before any rejection: with the group open, dragging the objects outside it changes nothing.
    await selectNested();
    await drag(500, 400);
    await drag(300, 200);
    assert.deepEqual((await project(page)).objects, file.objects, 'outside the open group nothing moves');
    await selectNested();
    await pointRadio(page, 'Top left').click();
    await setLinked(page, false);
    const before = await project(page), marked = await marks(page);
    await typeSize(page, 'W', 1000);
    await assertRejected(page, before, marked, 'nested', 'W 1000 inside the open group');
    assert.equal(await page.locator('.isolation-breadcrumb').count(), 1, 'the group stays open');
    assert.equal(await page.locator('.isolation-breadcrumb [aria-current="location"]').textContent(), 'outer');
    await drag(500, 400);
    await drag(300, 200);
    assert.deepEqual((await project(page)).objects, before.objects, 'after the rejection the objects outside the open group still ignore the pointer');
    assert.equal(await saves(page), marked.saves, 'and nothing is saved');
    // Leaving the group: the unlocked object can be dragged again, the locked one still cannot.
    await blur(page);
    await page.keyboard.press('Escape');
    await until(async () => ({ ok: await page.locator('.isolation-breadcrumb').count() === 0 }), 'Escape leaves the group');
    await drag(500, 400);
    const dragged = await project(page);
    assert.ok(Math.abs(find(dragged.objects, 'outside').x - (500 + 45 / zoom)) < 6, `outside is dragged to ${find(dragged.objects, 'outside').x}`);
    assert.deepEqual(find(dragged.objects, 'pinned'), find(file.objects, 'pinned'));
    await drag(300, 200);
    assert.deepEqual(find((await project(page)).objects, 'pinned'), find(file.objects, 'pinned'), 'the locked object never moves');
  });

  // The SVG export refuses the ±1e6 arrow's coordinates, so it is compared once resized into range.
  await scenario('a ±1e6 arrow whose new start arrow, or dash, is rejected keeps exactly its accepted shaft and head: the figure as accepted, no step or save; W 366 then succeeds from its top left, shown, saved, drawn and reopened with one head and no dash', async page => {
    await observed(page);
    const start = await open(page, [longArrow()]);
    const field = name => page.locator('.line-style-fields label.field').filter({ has: page.getByText(name, { exact: true }) }).locator('select');
    for (const [name, value] of [['Start', 'arrow'], ['Dash', 'dashed']]) {
      const label = `${name} ${value}`;
      await reopen(page, start);
      await watchSaves(page);
      await selectLine(page, 'long');
      await pointRadio(page, 'Top left').click();
      await setLinked(page, false);
      const before = await project(page), marked = await marks(page);
      await field(name).selectOption(value); await settled(page);
      await assertRejected(page, before, marked, 'long', label);
      const corner = boxOnPage(before.objects, 'long').point(-1, -1);
      await typeSize(page, 'W', 366);
      assert.equal(await page.locator('.save-status.status-error').count(), 0, `${label}: W 366 saves`);
      assert.ok(await saves(page) > marked.saves, `${label}: and is saved`);
      const saved = await project(page), line = find(saved.objects, 'long');
      assert.ok(Math.abs(await sizeField(page, 'W') - 366) <= 1e-6 && Math.abs(line.width - 366) <= 1e-6, `${label}: shown ${await sizeField(page, 'W')}, saved ${JSON.stringify(line)}`);
      assert.ok(line.points.every(Number.isFinite), `${label}: ${JSON.stringify(line.points)}`);
      assert.deepEqual([line.strokeWidth, line.strokeStyle, line.ends], [3, undefined, { start: 'none', end: 'arrow', scale: 1 }], `${label}: stroke and ends as accepted`);
      assert.ok(near(boxOnPage(saved.objects, 'long').point(-1, -1), corner, 1e-6), `${label}: the top left stays`);
      const live = await exportedShapes(page), paths = live.filter(item => item.tag === 'path');
      assert.equal(paths.length, 2, `${label}: the resized arrow is drawn as its shaft and head`);
      assert.ok(paths.every(item => !item.attributes['stroke-dasharray'] || item.attributes['stroke-dasharray'] === 'none'), `${label}: undashed`);
      await reopen(page, saved);
      assert.deepEqual((await project(page)).objects, saved.objects, `${label}: the reopened figure is the saved one`);
      assert.deepEqual(await exportedShapes(page), live, `${label}: and draws as the live one`);
      await selectLine(page, 'long');
      assert.ok(Math.abs(await sizeField(page, 'W') - 366) <= 1e-6, `${label}: and measures ${await sizeField(page, 'W')}`);
    }
  });

  // The arrow is deleted (an ordinary edit) before the SVG export, which refuses its ±1e6 coordinates.
  await scenario('a stroke colour rejected for a ±1e6 arrow selected with a drawing leaves the drawing\'s own paints: the figure as accepted, no step or save, and the live SVG is the saved figure reopened', async page => {
    const asset = { id: 'asset-paths', title: 'Paths', description: 'Schematic', keywords: ['cell'], category: 'Cells',
      source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-07' }, creator: { name: 'Researcher', url: null },
      license: { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true },
      attribution: { text: 'Drawing by Researcher', modified: false, modificationNotes: null }, verified: false,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><path d="M2 2 L38 38" fill="none" stroke="#000000" stroke-width="2"/>' +
        '<rect x="4" y="24" width="12" height="12" fill="#00aa00" stroke="#0000ff" stroke-width="1"/></svg>' };
    const drawing = { ...common, id: 'drawing', name: 'drawing', kind: 'svg', assetId: asset.id, x: 300, y: 650, width: 40, height: 40, fill: null, stroke: null, strokeWidth: 0 };
    await observed(page);
    const file = await open(page, [longArrow(), drawing], { assets: [asset] });
    await watchSaves(page);
    const { at } = await view(page, file), one = at(300, 650), two = at(600, 400), empty = at(80, 80);
    await page.mouse.click(empty.x, empty.y);
    await page.mouse.click(one.x, one.y);
    await page.keyboard.down('Shift'); await page.mouse.click(two.x, two.y); await page.keyboard.up('Shift');
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === '2 objects' }), 'the drawing and the arrow are selected');
    const before = await project(page), marked = await marks(page);
    await page.getByLabel('Stroke', { exact: true }).fill('#ff0000'); await settled(page);
    await assertRejected(page, before, marked, '2 objects', 'Stroke #ff0000');
    await selectLine(page, 'long');
    await blur(page);
    await page.keyboard.press('Delete'); await settled(page);
    const remaining = await project(page);
    assert.deepEqual(remaining.objects, [drawing], 'only the drawing remains, as accepted');
    assert.ok(await saves(page) > marked.saves, 'the deletion is saved');
    await page.mouse.click(empty.x, empty.y);
    const live = await exportedShapes(page), drawn = JSON.stringify(live).replace(/\s/g, '').toLowerCase();
    assert.ok(/rgb\(0,0,255\)|#0000ff/.test(drawn) && !/rgb\(255,0,0\)|#ff0000/.test(drawn), `the drawing keeps its own strokes: ${drawn}`);
    await reopen(page, remaining);
    assert.deepEqual(await exportedShapes(page), live, 'the live SVG is the reopened figure\'s');
  });

  // Members of an open group are found through the layer search, which opens the group.
  const selectMember = async (page, name, kind) => {
    await page.getByRole('tab', { name: /^Layers/ }).click();
    await page.getByLabel('Find layers', { exact: true }).fill(name);
    await page.getByRole('button', { name: `${name} ${kind}`, exact: true }).click();
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === name }), name + ' is selected');
    await page.locator('.isolation-breadcrumb').waitFor();
  };

  await scenario('a turned member of a turned, unevenly scaled open group whose resize is rejected is put back unsheared: the figure as accepted, no step or save, and the live SVG as accepted and as the figure reopened', async page => {
    const tilt = { ...common, id: 'tilt', name: 'tilt', kind: 'group', x: 600, y: 400, angle: 45, scaleX: 0.5, scaleY: 1, width: 200, height: 200,
      fill: null, stroke: null, strokeWidth: 0, children: [{ ...ellipse('leaning', 0, 0), angle: 30 }] };
    await observed(page);
    const file = await open(page, [tilt]);
    await watchSaves(page);
    const accepted = await exportedShapes(page), empty = (await view(page, file)).at(80, 80);
    await selectMember(page, 'leaning', 'ellipse');
    await pointRadio(page, 'Top left').click();
    await setLinked(page, false);
    const before = await project(page), marked = await marks(page);
    await typeSize(page, 'W', 1000000);
    await assertRejected(page, before, marked, 'leaning', 'W 1000000 in the turned group');
    await page.mouse.click(empty.x, empty.y);
    const live = await exportedShapes(page);
    assert.deepEqual(live, accepted, 'the live SVG draws the member as accepted');
    await reopen(page, before);
    assert.deepEqual(await exportedShapes(page), live, 'the live SVG is the reopened figure\'s');
  });

  // Image decoding, image file preparation and the plot worker can be held (in the page, not the app), to
  // fix when they complete relative to an edit. A decode is held only when its image's source contains `match`.
  // With `failWorkers(true)`, plot preparation fails in the worker (also a held one, once released), which
  // rejects the edit being prepared.
  const holdable = async page => {
    await page.addInitScript(() => {
      const decode = HTMLImageElement.prototype.decode, bitmap = window.createImageBitmap, post = Worker.prototype.postMessage;
      const holds = {};
      window.hold = (kind, match = '') => { holds[kind] = { waiting: [], match }; };
      window.held = kind => holds[kind]?.waiting.length ?? 0;
      window.release = kind => { const hold = holds[kind]; delete holds[kind]; hold?.waiting.forEach(resume => resume()); };
      const deferred = (kind, result, key = '') => {
        const hold = holds[kind];
        return hold && key.includes(hold.match) ? new Promise((resolve, reject) => hold.waiting.push(() => result.then(resolve, reject))) : result;
      };
      HTMLImageElement.prototype.decode = function () { return deferred('decode', decode.call(this), this.src); };
      window.createImageBitmap = function (...args) { return deferred('bitmap', bitmap.apply(this, args)); };
      let failing = false;
      window.failWorkers = on => { failing = on; };
      Worker.prototype.postMessage = function send(...args) {
        const hold = holds.worker;
        if (hold) { hold.waiting.push(() => send.apply(this, args)); return; }
        if (failing && args[0]?.kind === 'prepare-project') {
          queueMicrotask(() => this.onmessage?.({ data: { ok: false, code: 'plot_prepare', error: 'The plot could not be prepared.' } }));
          return;
        }
        post.apply(this, args);
      };
    });
    await page.reload();
  };
  // The notice of a rejected edit.
  const rejected = page => page.locator('.toast').waitFor({ timeout: 5000 });
  // A pointer drag on the page.
  const pointerDrag = async (page, point) => {
    await page.mouse.move(point.x, point.y); await page.mouse.down();
    await page.mouse.move(point.x + 45, point.y, { steps: 8 }); await page.mouse.up();
  };
  const micrograph = png(64, 48, (x, y) => [x * 4, y * 5, 128, 255]);
  const micrographId = 'image-' + createHash('sha256').update(micrograph).digest('hex');
  const micrographMedia = { media: [{ id: micrographId, name: 'micrograph.png', mimeType: 'image/png', data: micrograph.toString('base64'), width: 64, height: 48 }] };
  const photo = (x, y) => ({ ...common, id: 'photo', name: 'photo', kind: 'image', x, y, width: 64, height: 48, fill: null, stroke: null, strokeWidth: 0,
    mediaId: micrographId, cropX: 0, cropY: 0, cropWidth: 64, cropHeight: 48, flipX: false, flipY: false });
  const pathsAsset = { id: 'asset-paths', title: 'Paths', description: 'Schematic', keywords: ['cell'], category: 'Cells',
    source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-07' }, creator: { name: 'Researcher', url: null },
    license: { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true },
    attribution: { text: 'Drawing by Researcher', modified: false, modificationNotes: null }, verified: false,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><path d="M2 2 L38 38" fill="none" stroke="#000000" stroke-width="2"/>' +
      '<rect x="4" y="24" width="12" height="12" fill="#00aa00" stroke="#0000ff" stroke-width="1"/></svg>' };
  // 66 small, plain bar plots (within the figure's plot budget): more than the plot cache holds (64 scenes), so
  // every edit of their figure prepares its plots in the worker, which can then be held.
  await import('./register-source.mjs');
  const { dataFixture, fixtureSpec, plotObject } = await import('./data-helpers.mjs');
  const plotFigure = (() => {
    const fixture = dataFixture();
    return { dataSources: [fixture.source], datasets: [fixture.dataset], plots: Array.from({ length: 66 }, (_, index) => {
      const spec = fixtureSpec(fixture.dataset, 'bar');
      Object.assign(spec.appearance, { title: 'P' + index, xLabel: '', yLabel: '', legend: false });
      return { ...plotObject(spec, 'plot-' + index), x: 900, y: 150, width: 120, height: 90 };
    }) };
  })();
  const plotData = { dataSources: plotFigure.dataSources, datasets: plotFigure.datasets };

  await scenario('a rejected resize inside an open group is restored at once, decoding nothing: the figure as accepted, no step or save, the image still selected in the open group; objects outside it ignore the pointer, Escape leaves it, and later edits save', async page => {
    await observed(page);
    await holdable(page);
    const holder = { ...common, id: 'holder', name: 'holder', kind: 'group', x: -999000, y: 0, width: 1200, height: 800, fill: null, stroke: null, strokeWidth: 0,
      children: [photo(999900, 400)] };
    const file = await open(page, [holder, rect('outside', 500, 400, 80, 60)], micrographMedia);
    await watchSaves(page);
    const { at, zoom } = await view(page, file);
    const drag = async (x, y) => { await pointerDrag(page, at(x, y)); await settled(page); };
    await selectMember(page, 'photo', 'image');
    await pointRadio(page, 'Top left').click();
    await setLinked(page, false);
    const before = await project(page), marked = await marks(page);
    // W 1000 from the top left moves the image past the coordinate limit. With every decode held, the
    // canvas is restored all the same: the recovery waits for nothing.
    await page.evaluate(() => window.hold('decode'));
    await page.getByLabel('W', { exact: true }).fill('1000');
    await rejected(page);
    await settled(page);
    assert.equal(await page.evaluate(() => window.held('decode')), 0, 'the recovery decodes nothing');
    await page.evaluate(() => window.release('decode'));
    assert.deepEqual(await marks(page), marked, 'no step is recorded, nothing is saved or written');
    assert.deepEqual((await project(page)).objects, before.objects, 'the figure is as accepted');
    assert.equal(await page.getByLabel('Layer name', { exact: true }).inputValue(), 'photo', 'the image stays selected');
    assert.equal(await page.locator('.isolation-breadcrumb').count(), 1, 'the group stays open');
    await drag(500, 400);
    assert.deepEqual((await project(page)).objects, before.objects, 'the object outside the open group still ignores the pointer');
    // Escape leaves the group: the outside object is hit and dragged again.
    await blur(page);
    await page.keyboard.press('Escape');
    await until(async () => ({ ok: await page.locator('.isolation-breadcrumb').count() === 0 }), 'Escape leaves the group');
    await drag(500, 400);
    assert.ok(Math.abs(find((await project(page)).objects, 'outside').x - (500 + 45 / zoom)) < 6, 'outside is dragged');
    // And the image takes the next edit, saved.
    await selectMember(page, 'photo', 'image');
    await typeSize(page, 'Y', 450);
    assert.notEqual(find((await project(page)).objects, 'photo').y, 400, 'the image moves');
    assert.ok(await saves(page) > marked.saves, 'and the edits are saved');
  });

  // A figure of many plots, `objects` and an object `outside`, with its saves counted.
  const recoveryFigure = async (page, objects, extra = {}) => {
    await holdable(page);
    const file = await open(page, [...plotFigure.plots, ...objects, rect('outside', 760, 650, 60, 40)], { assets: [pathsAsset], ...plotData, ...extra });
    await watchSaves(page);
    const { at } = await view(page, file), empty = at(80, 80);
    const levels = () => page.locator('.isolation-breadcrumb li').count();
    const enter = async (point, member) => {
      const target = at(point.x, point.y);
      await page.mouse.click(empty.x, empty.y);
      await page.mouse.dblclick(target.x, target.y);
      await page.locator('.isolation-breadcrumb li').nth(1).waitFor();
      await page.mouse.click(target.x, target.y);
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
      await until(async () => ({ ok: (await page.getByLabel('Layer name', { exact: true }).inputValue()) === member }), member + ' is selected');
    };
    const leave = async () => {
      await blur(page);
      await page.keyboard.press('Escape');
      await until(async () => ({ ok: await levels() === 0 }), 'Escape leaves it');
      await settled(page);
    };
    return { at, empty, levels, enter, leave, original: await project(page), saving: await saves(page), undoable: await page.getByTestId('undo').isEnabled() };
  };
  // A text.
  const noteText = { ...common, id: 'note-text', name: 'note-text', kind: 'text', x: 0, y: 0, width: 120, height: 30, fill: '#263238', stroke: null, strokeWidth: 0,
    text: 'Accepted', fontFamily: 'IBM Plex Sans', fontSize: 20, fontWeight: 'normal', textAlign: 'left' };

  // A text stretched 1000 times wide, whose width at a larger font size would lie beyond the coordinate limit.
  await scenario('a font size rejected for a text stretched 1000 times wide puts back its accepted font family, size, weight, style and caching, as the figure reopened builds them: the figure as accepted, the text still selected, no step, save or write', async page => {
    await observed(page);
    const wide = { ...noteText, id: 'wide', name: 'wide', x: 400, y: 300, scaleX: 1000, text: 'MMMMMMMMMM', fontWeight: 'bold' };
    await open(page, [wide]);
    await watchSaves(page);
    const formatting = () => page.evaluate(() => {
      const text = window.editor().canvas.getObjects().find(object => object.obfId === 'wide');
      return { fontFamily: text.fontFamily, fontSize: text.fontSize, fontWeight: text.fontWeight, fontStyle: text.fontStyle, objectCaching: text.objectCaching,
        width: text.width, height: text.height };
    });
    await selectLine(page, 'wide', 'text');
    const before = await project(page), marked = await marks(page);
    await typeSize(page, 'Font size', 200);
    await assertRejected(page, before, marked, 'wide', 'Font size 200');
    const live = await formatting();
    assert.deepEqual([live.fontFamily, live.fontSize, live.fontWeight], ['IBM Plex Sans', 20, 'bold'], 'the accepted font is shown');
    await reopen(page, before);
    assert.deepEqual(live, await formatting(), 'the text is drawn with what the figure reopened builds');
  });

  await scenario('artwork whose clipped group draws text beside an independently clipped shape renders on the canvas without error, at its own size and enlarged, and exports its text and both clips', async page => {
    const clippedText = { ...pathsAsset, id: 'asset-clipped-text', title: 'Clipped text',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40" viewBox="0 0 100 40"><defs><clipPath id="c"><rect width="90" height="36"/></clipPath>' +
        '<clipPath id="i"><rect x="60" width="20" height="20"/></clipPath></defs><g clip-path="url(#c)"><text x="4" y="22" font-size="14" font-family="IBM Plex Sans" fill="#263238">Label 42</text>' +
        '<rect x="60" width="30" height="30" fill="#ff0000" clip-path="url(#i)"/></g></svg>' };
    const art = (id, x, scale) => ({ ...common, id, name: id, kind: 'svg', assetId: clippedText.id, x, y: 300.43, width: 100, height: 40, scaleX: scale, scaleY: scale,
      fill: null, stroke: null, strokeWidth: 0 });
    await open(page, [art('small', 300.37, 1), art('large', 600.61, 3)], { assets: [clippedText] });
    await page.waitForTimeout(500);
    const waiting = page.waitForEvent('download');
    await page.getByTestId('export-svg').click();
    const file = await waiting, path = reportDirectory + '/clipped-text.svg';
    await file.saveAs(path);
    const svg = await readFile(path, 'utf8');
    assert.equal(svg.match(/Label 42/g)?.length, 2, 'both drawings export their text');
    assert.ok((svg.match(/<clipPath\b/g)?.length ?? 0) >= 4, 'and both clips of each');
  });

  await scenario('a translucent group drawing text composites its overlapping members once, on the canvas and in the PNG as in the SVG export', async page => {
    await reachable(page);
    const red = (id, x) => rect(id, x, 0, 60, 40, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
    const label = { ...noteText, id: 'label', name: 'label', x: 0, y: 40, text: 'Label' };
    const veil = { ...common, id: 'veil', name: 'veil', kind: 'group', x: 400, y: 300, width: 120, height: 100, opacity: 0.5, fill: null, stroke: null, strokeWidth: 0,
      children: [red('a', -10), red('b', 10), label] };
    await recoveryFigure(page, [veil]);
    const waiting = page.waitForEvent('download');
    await page.getByTestId('export-svg').click();
    const file = await waiting, path = reportDirectory + '/veil.svg';
    await file.saveAs(path);
    const pixels = await page.evaluate(async svg => {
      const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
      const read = async source => {
        const image = await load(source), canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0);
        return [[365, 300], [400, 300], [435, 300]].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]);
      };
      return { png: await read(window.editor().getPng(1)), svg: await read('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)) };
    }, await readFile(path, 'utf8'));
    for (const [name, [one, both, other]] of Object.entries(pixels)) {
      for (const channel of [0, 1, 2]) assert.ok(Math.abs(both[channel] - one[channel]) <= 3 && Math.abs(other[channel] - one[channel]) <= 3, `${name}: the overlap is composited once: ${JSON.stringify([one, both, other])}`);
      assert.ok(Math.abs(one[1] - 128) <= 6, `${name}: at the group opacity: ${JSON.stringify(one)}`);
    }
    pixels.png.forEach((pixel, index) => pixel.forEach((value, channel) => assert.ok(Math.abs(value - pixels.svg[index][channel]) <= 3, 'the PNG matches the SVG: ' + JSON.stringify(pixels))));
  });

  await scenario('a translucent group drawing text, whose member lies outside its stored box, draws that member on the canvas, in the PNG at scale 1 and 3 and in the region raster of the panel holding it, as the SVG export does', async page => {
    await reachable(page);
    const label = { ...noteText, id: 'veil-label', name: 'veil-label', x: 0, y: 0, text: 'Label' };
    const outside = rect('veil-square', 120, 0, 40, 40, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
    const veil = { ...common, id: 'veil', name: 'veil', kind: 'group', x: 0, y: 0, width: 20, height: 20, opacity: 0.5, fill: null, stroke: null, strokeWidth: 0, children: [label, outside] };
    const panel = { ...common, id: 'panel', name: 'panel', kind: 'group', x: 400, y: 300, width: 400, height: 200, fill: null, stroke: null, strokeWidth: 0, children: [veil] };
    await recoveryFigure(page, [panel]);
    const waiting = page.waitForEvent('download');
    await page.getByTestId('export-svg').click();
    const file = await waiting, path = reportDirectory + '/veil-outside.svg';
    await file.saveAs(path);
    const pixels = await page.evaluate(async svg => {
      const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
      const sample = (source, x, y) => {
        const canvas = document.createElement('canvas');
        canvas.width = source.naturalWidth ?? source.width; canvas.height = source.naturalHeight ?? source.height;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(source, 0, 0);
        return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
      };
      const editor = window.editor(), region = editor.exportRegion('panel');
      return {
        svg: sample(await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)), 520, 300),
        png: sample(await load(editor.getPng(1)), 520, 300),
        scaled: sample(await load(editor.getPng(3)), 1560, 900),
        region: sample(editor.getRegionRaster(region, 192), (520 - region.left) * 2, (300 - region.top) * 2),
      };
    }, await readFile(path, 'utf8'));
    assert.ok(Math.abs(pixels.svg[1] - 128) <= 6 && pixels.svg[0] === 255, 'the SVG draws the member at the group opacity: ' + JSON.stringify(pixels));
    for (const name of ['png', 'scaled', 'region'])
      pixels[name].forEach((value, channel) => assert.ok(Math.abs(value - pixels.svg[channel]) <= 3, `${name} draws it as the SVG does: ${JSON.stringify(pixels)}`));
  });

  await scenario('a translucent group drawing text whose members are selected together draws them whole: on the canvas, in the PNG at scale 1 and 3 and in its region raster, as the SVG export does', async page => {
    await reachable(page);
    const label = { ...noteText, id: 'veil-label', name: 'veil-label', x: 0, y: 0, text: 'Label' };
    const square = rect('veil-square', 80, 0, 60, 40, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
    const veil = { ...common, id: 'veil', name: 'veil', kind: 'group', x: 400, y: 300, width: 220, height: 100, opacity: 0.5, fill: null, stroke: null, strokeWidth: 0, children: [label, square] };
    const figure = await recoveryFigure(page, [veil]);
    // The figure as exported (a selection is never exported).
    const exported = await page.evaluate(() => window.editor().getSvg());
    // Both members selected together inside the open group, as the pointer selects them.
    assert.equal(await page.evaluate(() => window.editor().enterGroup('veil')), true);
    const text = figure.at(392, 300), box = figure.at(500, 300);
    await page.mouse.click(text.x, text.y);
    await page.keyboard.down('Shift'); await page.mouse.click(box.x, box.y); await page.keyboard.up('Shift');
    assert.deepEqual(await page.evaluate(() => window.editor().canvas.getActiveObjects().map(object => object.obfId).sort()), ['veil-label', 'veil-square']);
    // The same selection with the group closed, as the review's probe holds it (an open group's overlay is not exported).
    await page.evaluate(() => {
      const editor = window.editor(), Selection = editor.canvas.getActiveObject().constructor;
      editor.exitGroup();
      const members = editor.canvas.getObjects().find(object => object.obfId === 'veil').getObjects();
      editor.canvas.setActiveObject(new Selection(members, { canvas: editor.canvas }));
      editor.canvas.requestRenderAll();
    });
    const pixels = await page.evaluate(async exported => {
      const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
      const sample = (source, x, y) => {
        const canvas = document.createElement('canvas');
        canvas.width = source.naturalWidth ?? source.width; canvas.height = source.naturalHeight ?? source.height;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(source, 0, 0);
        return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
      };
      const editor = window.editor(), region = editor.exportRegion('veil');
      const live = editor.canvas.lowerCanvasEl.getContext('2d').getImageData(500 * editor.canvas.viewportTransform[0] + editor.canvas.viewportTransform[4],
        300 * editor.canvas.viewportTransform[3] + editor.canvas.viewportTransform[5], 1, 1).data;
      return {
        selected: editor.canvas.getActiveObjects().length,
        canvas: live[3] ? [...live.slice(0, 3)].map(value => Math.round(255 - (255 - value) * live[3] / 255)) : [255, 255, 255],
        svg: sample(await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(exported)), 500, 300),
        png: sample(await load(editor.getPng(1)), 500, 300),
        scaled: sample(await load(editor.getPng(3)), 1500, 900),
        region: sample(editor.getRegionRaster(region, 192), (500 - region.left) * 2, (300 - region.top) * 2),
      };
    }, exported);
    assert.equal(pixels.selected, 2, 'still selected');
    assert.ok(Math.abs(pixels.svg[1] - 128) <= 6 && pixels.svg[0] === 255, 'the SVG draws the square at the group opacity: ' + JSON.stringify(pixels));
    for (const name of ['canvas', 'png', 'scaled', 'region'])
      pixels[name].forEach((value, channel) => assert.ok(Math.abs(value - pixels.svg[channel]) <= 3, `${name} draws it as the SVG does: ${JSON.stringify(pixels)}`));
  });

  await scenario('a uniform stroke in a translucent group drawing text, drawn at a tenth of its size, is drawn whole: on the canvas, in the PNG at scale 1 and 3 and in a region raster, as the SVG export draws it', async page => {
    await reachable(page);
    const shape = { ...common, id: 'tiny-shape', name: 'tiny-shape', kind: 'shape', shapeId: 'rectangle', adjustment: 0.4, label: 'Label', x: 0, y: 0, width: 60, height: 40,
      fill: '#ff0000', stroke: '#0000ff', strokeWidth: 20 };
    const tiny = { ...common, id: 'tiny', name: 'tiny', kind: 'group', x: 400, y: 300, width: 60, height: 40, scaleX: 0.1, scaleY: 0.1, opacity: 0.5, fill: null, stroke: null, strokeWidth: 0, children: [shape] };
    await recoveryFigure(page, [tiny]);
    // The rectangle is 6 × 4 px at (400, 300); its 20 px stroke reaches 10 px beyond each edge. (409, 300) is
    // stroke only, outside the rectangle.
    const pixels = await page.evaluate(async () => {
      const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
      const sample = (source, x, y) => {
        const canvas = document.createElement('canvas');
        canvas.width = source.naturalWidth ?? source.width; canvas.height = source.naturalHeight ?? source.height;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(source, 0, 0);
        return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
      };
      const editor = window.editor(), region = { id: null, name: 'around', left: 380, top: 280, width: 40, height: 40 };
      const [a, , , d, e, f] = editor.canvas.viewportTransform;
      const live = editor.canvas.lowerCanvasEl.getContext('2d').getImageData(Math.round(409 * a + e), Math.round(300 * d + f), 1, 1).data;
      return {
        canvas: live[3] ? [...live.slice(0, 3)].map(value => Math.round(255 - (255 - value) * live[3] / 255)) : [255, 255, 255],
        svg: sample(await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(editor.getSvg())), 409, 300),
        png: sample(await load(editor.getPng(1)), 409, 300),
        scaled: sample(await load(editor.getPng(3)), 1227, 900),
        region: sample(editor.getRegionRaster(region, 192), (409 - region.left) * 2, (300 - region.top) * 2),
      };
    });
    assert.ok(pixels.svg[2] === 255 && Math.abs(pixels.svg[0] - 128) <= 6, 'the SVG draws the stroke at the group opacity: ' + JSON.stringify(pixels));
    for (const name of ['canvas', 'png', 'scaled', 'region'])
      pixels[name].forEach((value, channel) => assert.ok(Math.abs(value - pixels.svg[channel]) <= 3, `${name} draws it as the SVG does: ${JSON.stringify(pixels)}`));
  });

  await scenario('translucent text painting a fill and a stroke composites them once, at its opacity, on the canvas and in the PNG as in the SVG export; opaque text is drawn uncached', async page => {
    await reachable(page);
    await page.reload();
    const outlined = { ...noteText, id: 'outlined', name: 'outlined', x: 400, y: 300, width: 90, height: 113, text: 'M', fontSize: 100,
      fill: '#ff0000', stroke: '#0000ff', strokeWidth: 10, opacity: 0.5 };
    const plain = { ...noteText, id: 'plain', name: 'plain', x: 400, y: 600, text: 'Plain' };
    await open(page, [outlined, plain]);
    // On white, red and blue at opacity 0.5 composited once leave every pixel at least half green (128); where the
    // stroke overlaps the fill, compositing each at the opacity leaves a quarter (64).
    const drawn = await page.evaluate(async () => {
      const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
      // The least green, on white, over the box around the outlined text, document point (340, 230) to (460, 370).
      const leastGreen = (context, [a, , , d, e, f]) => {
        const data = context.getImageData(Math.round(340 * a + e), Math.round(230 * d + f), Math.round(120 * a), Math.round(140 * d)).data;
        let least = 255;
        for (let index = 0; index < data.length; index += 4) least = Math.min(least, Math.round(255 - (255 - data[index + 1]) * data[index + 3] / 255));
        return least;
      };
      const onWhite = image => {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0);
        return context;
      };
      const editor = window.editor(), plain = editor.canvas.getObjects().find(object => object.obfId === 'plain');
      return {
        canvas: leastGreen(editor.canvas.lowerCanvasEl.getContext('2d'), editor.canvas.viewportTransform),
        png: leastGreen(onWhite(await load(editor.getPng(1))), [1, 0, 0, 1, 0, 0]),
        svg: leastGreen(onWhite(await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(editor.getSvg()))), [1, 0, 0, 1, 0, 0]),
        plainCached: plain.shouldCache(),
      };
    });
    assert.ok(drawn.svg >= 110 && drawn.svg <= 140, 'the SVG composites fill and stroke once: ' + JSON.stringify(drawn));
    for (const name of ['canvas', 'png'])
      assert.ok(drawn[name] >= 110 && Math.abs(drawn[name] - drawn.svg) <= 12, `${name} composites fill and stroke once, as the SVG does: ${JSON.stringify(drawn)}`);
    assert.equal(drawn.plainCached, false, 'opaque text is drawn without a cache');
  });

  await scenario('translucent text struck through, standalone or in a drawing drawn without a cache, composites glyph and strike once, at its opacity, on the canvas and in the PNG as in the SVG export', async page => {
    await reachable(page);
    await page.reload();
    const struck = { ...noteText, id: 'struck', name: 'struck', x: 400, y: 300, width: 90, height: 113, text: 'M', fontSize: 100, fill: '#ff0000', opacity: 0.5 };
    const strikeAsset = { ...pathsAsset, id: 'asset-struck-text', title: 'Struck text',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140">' +
        '<text x="20" y="110" font-size="100" fill="#ff0000" opacity="0.5" text-decoration="line-through">M</text></svg>' };
    // Its round stroke caps leave the drawing without a cache of its own.
    const drawing = { ...common, id: 'struck-drawing', name: 'struck-drawing', kind: 'svg', assetId: strikeAsset.id, x: 650, y: 300, width: 140, height: 140,
      fill: null, stroke: null, strokeWidth: 0, strokeStyle: { cap: 'round', join: 'miter', dash: [], dashOffset: 0 } };
    await open(page, [struck, drawing], { assets: [strikeAsset] });
    // Text objects carry no decoration in a figure; the standalone text is struck through on the canvas itself.
    await page.evaluate(() => {
      const editor = window.editor();
      editor.canvas.getObjects().find(object => object.obfId === 'struck').set('linethrough', true);
      editor.canvas.renderAll();
    });
    // On white, red at opacity 0.5 composited once leaves every pixel at least half green (128); where the strike
    // overlaps the glyph, compositing each at the opacity leaves a quarter (64).
    const drawn = await page.evaluate(async () => {
      const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
      // The least green, on white, over the box of document points (x, y) to (x + 140, y + 140).
      const leastGreen = (context, [a, , , d, e, f], x, y) => {
        const data = context.getImageData(Math.round(x * a + e), Math.round(y * d + f), Math.round(140 * a), Math.round(140 * d)).data;
        let least = 255;
        for (let index = 0; index < data.length; index += 4) least = Math.min(least, Math.round(255 - (255 - data[index + 1]) * data[index + 3] / 255));
        return least;
      };
      const onWhite = image => {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0);
        return context;
      };
      const editor = window.editor(), identity = [1, 0, 0, 1, 0, 0];
      const surfaces = {
        canvas: [editor.canvas.lowerCanvasEl.getContext('2d'), editor.canvas.viewportTransform],
        png: [onWhite(await load(editor.getPng(1))), identity],
        svg: [onWhite(await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(editor.getSvg()))), identity],
      };
      const read = (x, y) => Object.fromEntries(Object.entries(surfaces).map(([name, [context, transform]]) => [name, leastGreen(context, transform, x, y)]));
      return { standalone: read(330, 230), drawing: read(580, 230) };
    });
    for (const [label, values] of Object.entries(drawn)) {
      assert.ok(values.svg >= 110 && values.svg <= 140, `${label}: the SVG composites glyph and strike once: ${JSON.stringify(drawn)}`);
      for (const name of ['canvas', 'png'])
        assert.ok(values[name] >= 110 && Math.abs(values[name] - values.svg) <= 12, `${label}: ${name} composites glyph and strike once, as the SVG does: ${JSON.stringify(drawn)}`);
    }
  });

  await scenario('opaque text struck through in a translucent drawing drawn without a cache composites glyph and strike once, at the drawing opacity, on the canvas and in the PNG as in the SVG export; in the same drawing made opaque it is drawn uncached', async page => {
    await reachable(page);
    await page.reload();
    const strikeAsset = { ...pathsAsset, id: 'asset-struck-text', title: 'Struck text',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140">' +
        '<text x="20" y="110" font-size="100" fill="#ff0000" text-decoration="line-through">M</text></svg>' };
    // Its round stroke caps leave the drawing without a cache of its own.
    const drawing = (id, x, opacity) => ({ ...common, id, name: id, kind: 'svg', assetId: strikeAsset.id, x, y: 300, width: 140, height: 140, opacity,
      fill: null, stroke: null, strokeWidth: 0, strokeStyle: { cap: 'round', join: 'miter', dash: [], dashOffset: 0 } });
    await open(page, [drawing('veiled', 400, 0.5), drawing('opaque', 650, 1)], { assets: [strikeAsset] });
    // On white, red at opacity 0.5 composited once leaves every pixel at least half green (128); where the strike
    // overlaps the glyph, compositing each at the opacity leaves a quarter (64).
    const drawn = await page.evaluate(async () => {
      const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
      // The least green, on white, over the box of the translucent drawing, document point (330, 230) to (470, 370).
      const leastGreen = (context, [a, , , d, e, f]) => {
        const data = context.getImageData(Math.round(330 * a + e), Math.round(230 * d + f), Math.round(140 * a), Math.round(140 * d)).data;
        let least = 255;
        for (let index = 0; index < data.length; index += 4) least = Math.min(least, Math.round(255 - (255 - data[index + 1]) * data[index + 3] / 255));
        return least;
      };
      const onWhite = image => {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0);
        return context;
      };
      const texts = group => group.getObjects().flatMap(object => typeof object.text === 'string' ? [object] : object.getObjects ? texts(object) : []);
      const editor = window.editor(), opaque = texts(editor.canvas.getObjects().find(object => object.obfId === 'opaque'));
      return {
        canvas: leastGreen(editor.canvas.lowerCanvasEl.getContext('2d'), editor.canvas.viewportTransform),
        png: leastGreen(onWhite(await load(editor.getPng(1))), [1, 0, 0, 1, 0, 0]),
        svg: leastGreen(onWhite(await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(editor.getSvg()))), [1, 0, 0, 1, 0, 0]),
        opaqueCached: opaque.map(text => text.shouldCache()),
      };
    });
    assert.ok(drawn.svg >= 110 && drawn.svg <= 140, 'the SVG composites glyph and strike once: ' + JSON.stringify(drawn));
    for (const name of ['canvas', 'png'])
      assert.ok(drawn[name] >= 110 && Math.abs(drawn[name] - drawn.svg) <= 12, `${name} composites glyph and strike once, as the SVG does: ${JSON.stringify(drawn)}`);
    assert.deepEqual(drawn.opaqueCached, [false], 'the text of the opaque drawing is drawn without a cache');
  });
} finally {
  await browser.close();
}
const failed = results.filter(result => !result.pass);
console.log(`${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
