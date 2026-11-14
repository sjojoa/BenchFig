// Smart guides, key-object distribution, numeric fields and constant strokes against the built app (`npm start`).
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/snapping';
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
async function download(page, testId, name) {
  const waiting = page.waitForEvent('download');
  await page.getByTestId(testId).click();
  const file = await waiting, path = reportDirectory + '/' + name;
  await file.saveAs(path);
  return readFile(path);
}
const project = async page => JSON.parse(await download(page, 'save-project', 'current.obf.json'));
const rect = (id, x, y, extra = {}) => ({ id, name: id, kind: 'rect', x, y, width: 100, height: 60, scaleX: 1, scaleY: 1, angle: 0, opacity: 1,
  visible: true, locked: false, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra });
async function open(page, objects) {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
  const file = await project(page);
  file.objects = objects;
  await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'fixture.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
  return file;
}
async function geometry(page, file) {
  const box = await page.locator('canvas.upper-canvas').boundingBox();
  const zoom = box.width / file.document.width;
  return { zoom, at: (x, y) => ({ x: box.x + x * zoom, y: box.y + y * zoom }) };
}
const overlayPixels = page => page.locator('canvas.upper-canvas').evaluate(canvas => {
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0; for (let index = 3; index < data.length; index += 4) if (data[index]) count++;
  return count;
});

try {
  for (const [label, clicks, button] of [['zoom out', 3, 'Zoom out'], ['zoom in', 6, 'Zoom in']])
    await scenario(`smart guides snap at the same screen tolerance after ${label}; guides never reach exports`, async page => {
      const file = await open(page, [rect('a', 300, 300), rect('b', 700, 600)]);
      for (let index = 0; index < clicks; index++) await page.locator('.zoom-controls').getByRole('button', { name: button, exact: true }).click();
      // Zoomed in, the page is larger than the view: bring the dragged region (both rectangles) into it.
      await page.getByTestId('workspace').evaluate((element, [x, y, width]) => {
        const box = element.querySelector('canvas.upper-canvas').getBoundingClientRect(), view = element.getBoundingClientRect(), zoom = box.width / width;
        element.scrollLeft += box.left + x * zoom - (view.left + view.width / 2);
        element.scrollTop += box.top + y * zoom - (view.top + view.height / 2);
      }, [500, 450, file.document.width]);
      const { zoom, at } = await geometry(page, file);
      // B's left edge is dragged to 3 screen px right of A's left edge (250), within the 4 px tolerance.
      const from = at(700, 600), to = at(300 + 3 / zoom, 300);
      await page.mouse.move(from.x, from.y); await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 12 });
      assert.ok(await overlayPixels(page) > 0, 'guides are drawn while dragging');
      assert.notEqual((await page.locator('.status-readout').textContent()).trim(), '');
      await page.mouse.up(); await settled(page);
      const snapped = (await project(page)).objects.find(object => object.id === 'b');
      assert.equal(snapped.x, 300, `zoom ${zoom}`);
      assert.equal(await overlayPixels(page), 0, 'guides are cleared on release');
      // Out of reach (6 screen px) nothing snaps; Ctrl drags freely.
      const again = at(snapped.x, snapped.y), far = at(300 + 6 / zoom, 450);
      await page.mouse.move(again.x, again.y); await page.mouse.down(); await page.mouse.move(far.x, far.y, { steps: 10 }); await page.mouse.up(); await settled(page);
      assert.ok(Math.abs((await project(page)).objects.find(object => object.id === 'b').x - (300 + 6 / zoom)) < 1);
      const png = createHash('sha256').update(await download(page, 'export-png', 'snapped.png')).digest('hex');
      const svg = (await download(page, 'export-svg', 'snapped.svg')).toString();
      assert.doesNotMatch(svg, /#2b87cc|43,\s*135,\s*204/i);
      const saved = await project(page);
      await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'reopen.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
      await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
      assert.equal(createHash('sha256').update(await download(page, 'export-png', 'reopened.png')).digest('hex'), png);
      await page.keyboard.down('Control');
      const held = at(saved.objects.find(object => object.id === 'b').x, 450), near = at(300 + 2 / zoom, 450);
      await page.mouse.move(held.x, held.y); await page.mouse.down(); await page.mouse.move(near.x, near.y, { steps: 10 }); await page.mouse.up();
      await page.keyboard.up('Control'); await settled(page);
      assert.notEqual((await project(page)).objects.find(object => object.id === 'b').x, 300, 'Ctrl bypasses snapping');
    });

  await scenario('a key object and a 4 mm gap distribute measurably and survive save and reopen', async page => {
    const file = await open(page, [rect('a', 300, 300), rect('b', 700, 320, { width: 80 }), rect('c', 1000, 280, { width: 120 })]);
    const { at } = await geometry(page, file);
    for (const [id, x, y] of [['a', 300, 300], ['b', 700, 320], ['c', 1000, 280]]) {
      if (id !== 'a') await page.keyboard.down('Shift');
      const point = at(x, y); await page.mouse.click(point.x, point.y);
      if (id !== 'a') await page.keyboard.up('Shift');
    }
    const key = at(700, 320); await page.mouse.click(key.x, key.y);
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    // The selects by their accessible names (each enclosing label also contains the option texts).
    assert.equal(await page.getByRole('combobox', { name: 'Key object', exact: true }).inputValue(), 'b');
    await page.getByRole('combobox', { name: 'Spacing', exact: true }).selectOption('gap');
    await page.getByLabel('Gap', { exact: true }).fill('4mm');
    await page.getByRole('button', { name: 'Distribute horizontally', exact: true }).click(); await settled(page);
    const placed = (await project(page)).objects.sort((left, right) => left.x - right.x);
    assert.equal(placed.find(object => object.id === 'b').x, 700, 'the key object stays');
    for (let index = 1; index < placed.length; index++) {
      const gap = (placed[index].x - placed[index].width / 2) - (placed[index - 1].x + placed[index - 1].width / 2) - 2;
      assert.ok(Math.abs(gap - 15.118) < 0.01, `gap ${gap}`);
    }
    const saved = await project(page);
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'gap.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
    await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
    assert.deepEqual((await project(page)).objects, saved.objects);
  });

  await scenario('numeric fields: units and expressions, spinbutton semantics, label scrub as one step, constant new strokes', async page => {
    await open(page, [rect('a', 400, 300)]);
    const { at } = await geometry(page, await project(page));
    const point = at(400, 300); await page.mouse.click(point.x, point.y);
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    const width = page.getByLabel('W', { exact: true });
    assert.equal(await width.getAttribute('role'), 'spinbutton');
    assert.match(await width.getAttribute('aria-valuetext'), / px$/);
    await page.getByRole('button', { name: 'Link width and height', exact: true }).click();
    await width.fill('89mm'); await width.press('Enter'); await settled(page);
    const resized = (await project(page)).objects[0];
    assert.ok(Math.abs(resized.width * resized.scaleX - 336.378) < 0.01, JSON.stringify(resized));
    assert.equal(resized.scaleX, 1, 'the resize is baked into the geometry');
    assert.equal(resized.strokeWidth, 2, 'a new rectangle keeps its 2 px stroke');
    const label = page.locator('.number-field-label', { hasText: /^Rotation$/ }), box = await label.boundingBox();
    await page.mouse.move(box.x + 4, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + 64, box.y + box.height / 2, { steps: 15 }); await page.mouse.up(); await settled(page);
    assert.equal((await project(page)).objects[0].angle, 30);
    await page.getByTestId('undo').click(); await settled(page);
    assert.equal((await project(page)).objects[0].angle, 0, 'one scrub is one undo step');
  });
} finally {
  await writeFile('reports/snapping-browser.json', JSON.stringify({ version: browser.version(), results }, null, 2) + '\n');
  await browser.close();
}
if (results.some(result => !result.pass)) process.exitCode = 1;
