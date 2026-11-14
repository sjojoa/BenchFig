// Gesture transactions, undo groups and text-editing sessions against the built app (`npm start`).
// Every case runs in its own browser context, so storage, history and failures never leak between cases.
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/gesture';
await mkdir(reportDirectory, { recursive: true });
const buildIdentifier = createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex');
const browser = await chromium.launch({ headless: true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? { executablePath: process.env.OPENRENDER_BROWSER_EXECUTABLE } : {}) });
const results = [];
const TYPED = 'MembraneReceptorXYZ1';

// Counts document writes (readwrite transactions on the figure store) and full canvas rebuilds: only
// a full load requests the figure fonts, so an in-place update leaves `rebuilds` unchanged.
function probe() {
  window.__probe = { writes: 0, rebuilds: 0 };
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (names, mode, ...rest) {
    if (mode === 'readwrite' && [names].flat().includes('documents')) window.__probe.writes++;
    return transaction.call(this, names, mode, ...rest);
  };
  const load = FontFaceSet.prototype.load;
  FontFaceSet.prototype.load = function (...args) {
    window.__probe.rebuilds++;
    return load.apply(this, args);
  };
}

async function scenario(name, run) {
  const started = Date.now();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await context.addInitScript(probe);
  const errors = [], network = [];
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (!request.url().startsWith(base) && !request.url().startsWith('data:') && !request.url().startsWith('blob:')) network.push(request.url()); });
  try {
    const response = await page.goto(base);
    assert.equal(createHash('sha256').update(await response.body()).digest('hex'), buildIdentifier);
    await run(page);
    assert.deepEqual(errors, []);
    assert.deepEqual(network, []);
    results.push({ name, pass: true, ms: Date.now() - started });
    console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, pass: false, error: error.stack ?? String(error) });
    console.error('FAIL ' + name + ' ' + error.message);
    await page.screenshot({ path: reportDirectory + '/failure-' + results.length + '.png', fullPage: true }).catch(() => undefined);
  } finally {
    await context.close();
  }
}

const writes = page => page.evaluate(() => window.__probe.writes);
// Quiescent: nothing saving or failed (a restored figure shows Saved locally as idle), shell usable.
const settled = async page => { await page.waitForTimeout(700); await page.locator('.save-status.status-saved, .save-status.status-idle').waitFor(); await page.locator('.app-shell:not([inert])').waitFor(); };
async function download(page, testId, name) {
  const waiting = page.waitForEvent('download');
  await page.getByTestId(testId).click();
  const file = await waiting, path = reportDirectory + '/' + name;
  await file.saveAs(path);
  return readFile(path, 'utf8');
}
const project = async page => JSON.parse(await download(page, 'save-project', 'current.obf.json'));
async function newFigure(page) {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByTestId('workspace').waitFor();
  await settled(page);
}
// Maps figure coordinates to page coordinates through the zoomed canvas.
async function point(page, x, y) {
  const file = await project(page);
  const box = await page.locator('canvas.upper-canvas').boundingBox();
  return { x: box.x + x * box.width / file.document.width, y: box.y + y * box.height / file.document.height };
}
async function undoLabel(page) {
  const menu = page.getByRole('navigation', { name: 'Application menu' });
  await menu.locator('summary', { hasText: /^Edit$/ }).click();
  const label = (await menu.getByRole('menuitem', { name: /^Undo/ }).locator('span').first().innerText()).trim();
  await page.keyboard.press('Escape');
  return label;
}
async function addText(page) {
  await page.getByTestId('add-text').click();
  await settled(page);
  const text = (await project(page)).objects.at(-1);
  return point(page, text.x, text.y);
}
async function startTyping(page, at) {
  await page.mouse.dblclick(at.x, at.y);
  await page.keyboard.press('Control+a');
  await page.keyboard.type(TYPED, { delay: 15 });
}
async function clickAway(page) {
  const box = await page.locator('canvas.upper-canvas').boundingBox();
  await page.mouse.click(box.x + 12, box.y + 12);
}

try {
  await scenario('one drag is one labelled step; undo and redo move it back and forth', async page => {
    await newFigure(page);
    await page.getByTestId('add-rectangle').click(); await settled(page);
    const rect = (await project(page)).objects[0];
    // A drag that ends away from every guide (60 px down would put the top edge 4 px from the page's
    // centre line, where smart guides rightly snap it).
    const from = await point(page, rect.x, rect.y), to = await point(page, rect.x + 120, rect.y + 90);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 }); await page.mouse.up();
    await settled(page);
    const moved = (await project(page)).objects[0];
    assert.ok(Math.abs(moved.x - (rect.x + 120)) < 2 && Math.abs(moved.y - (rect.y + 90)) < 2, JSON.stringify(moved));
    assert.equal(await undoLabel(page), 'Undo Move');
    await page.getByTestId('undo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects[0], rect);
    assert.equal(await undoLabel(page), 'Undo Add object');
    assert.equal(await page.getByTestId('redo').isEnabled(), true);
    await page.getByTestId('redo').click(); await settled(page);
    assert.deepEqual((await project(page)).objects[0], moved);
    assert.equal(await page.getByTestId('redo').isDisabled(), true);
  });

  await scenario('Escape during a drag restores it; later movement and the release do nothing', async page => {
    await newFigure(page);
    await page.getByTestId('add-rectangle').click(); await settled(page);
    const before = await project(page), rect = before.objects[0], writesBefore = await writes(page);
    const from = await point(page, rect.x, rect.y);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(from.x + 90, from.y + 50, { steps: 8 });
    await page.keyboard.press('Escape');
    await page.mouse.move(from.x + 180, from.y + 120, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(1200);
    assert.equal(await writes(page), writesBefore, 'no autosave');
    // The same position, the same updatedAt, and no new history entry.
    assert.deepEqual(await project(page), before);
    assert.equal(await undoLabel(page), 'Undo Add object');
    assert.equal(await page.getByTestId('redo').isDisabled(), true);
  });

  await scenario('one scrub of the opacity slider is one step', async page => {
    await newFigure(page);
    await page.getByTestId('add-rectangle').click(); await settled(page);
    const slider = page.getByLabel(/^Opacity ·/), box = await slider.boundingBox();
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 12 }); await page.mouse.up();
    await settled(page);
    const scrubbed = (await project(page)).objects[0].opacity;
    assert.ok(scrubbed < 0.5, String(scrubbed));
    assert.equal(await undoLabel(page), 'Undo Change opacity');
    await page.getByTestId('undo').click(); await settled(page);
    assert.equal((await project(page)).objects[0].opacity, 1);
    assert.equal(await undoLabel(page), 'Undo Add object');
  });

  await scenario('Escape in the opacity field restores the value without a step or save', async page => {
    await newFigure(page);
    await page.getByTestId('add-rectangle').click(); await settled(page);
    const before = await project(page), writesBefore = await writes(page);
    const slider = page.getByLabel(/^Opacity ·/);
    await slider.focus();
    for (let index = 0; index < 6; index++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1200);
    assert.equal(await writes(page), writesBefore);
    assert.deepEqual(await project(page), before);
    assert.equal(await undoLabel(page), 'Undo Add object');
  });

  await scenario('typing a 20-character label is one step, one commit and one autosave', async page => {
    await newFigure(page);
    // One step's autosave, measured on the insertion, is the yardstick for the whole session.
    const initial = await writes(page);
    const at = await addText(page);
    const writesBefore = await writes(page), perSave = writesBefore - initial;
    assert.ok(perSave > 0);
    await startTyping(page, at);
    await page.waitForTimeout(1200);
    assert.equal(await writes(page), writesBefore, 'nothing is saved while the session is open');
    await clickAway(page);
    await settled(page);
    assert.equal(await writes(page), writesBefore + perSave);
    assert.equal((await project(page)).objects.at(-1).text, TYPED);
    assert.equal(await undoLabel(page), 'Undo Edit text');
    await page.getByTestId('undo').click(); await settled(page);
    assert.equal((await project(page)).objects.at(-1).text, 'Scientific label');
    assert.equal(await undoLabel(page), 'Undo Add object');
    await page.getByTestId('redo').click(); await settled(page);
    assert.equal((await project(page)).objects.at(-1).text, TYPED);
    assert.equal(await page.getByTestId('redo').isDisabled(), true);
  });

  await scenario('Escape while typing restores the text with no step, no save and the same updatedAt', async page => {
    await newFigure(page);
    const at = await addText(page);
    const before = await project(page), writesBefore = await writes(page);
    await startTyping(page, at);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1200);
    assert.equal(await writes(page), writesBefore);
    assert.deepEqual(await project(page), before);
    assert.equal(await undoLabel(page), 'Undo Add object');
  });

  await scenario('Home during a text session saves the typed text; the reopened figure carries it', async page => {
    await newFigure(page);
    await page.getByRole('textbox', { name: 'Figure title' }).fill('Gesture home');
    await settled(page);
    await startTyping(page, await addText(page));
    await page.getByRole('button', { name: 'DrawPlotia Home', exact: true }).click();
    await page.getByRole('heading', { name: 'Create an editable scientific figure' }).waitFor();
    await page.locator('.continue-card').filter({ hasText: 'Gesture home' }).click();
    await page.getByTestId('workspace').waitFor(); await settled(page);
    assert.equal((await project(page)).objects.at(-1).text, TYPED);
  });

  await scenario('export during a text session exports the typed text', async page => {
    await newFigure(page);
    await startTyping(page, await addText(page));
    const svg = await download(page, 'export-svg', 'session.svg');
    assert.ok(svg.includes(TYPED));
    await settled(page);
    assert.equal(await undoLabel(page), 'Undo Edit text');
  });

  await scenario('switching documents during a text session saves the text before the switch', async page => {
    await newFigure(page);
    await page.getByRole('textbox', { name: 'Figure title' }).fill('Gesture switch A');
    await settled(page);
    const at = await addText(page);
    // The other figure is prepared before the session starts, so only the switch can save the draft.
    const other = await project(page);
    other.metadata.id = globalThis.crypto.randomUUID();
    other.metadata.title = 'Gesture switch B';
    other.objects = [];
    await startTyping(page, at);
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'other.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(other)) });
    await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
    assert.equal(await page.getByRole('textbox', { name: 'Figure title' }).inputValue(), 'Gesture switch B');
    await page.getByRole('tab', { name: /^Figures/ }).click();
    const row = page.locator('.figure-list li').filter({ has: page.locator('strong', { hasText: /^Gesture switch A$/ }) });
    await row.locator('.figure-row-open').click();
    await page.getByRole('textbox', { name: 'Figure title' }).waitFor();
    await page.waitForFunction(() => document.querySelector('input[aria-label="Figure title"]')?.value === 'Gesture switch A');
    await settled(page);
    assert.equal((await project(page)).objects.at(-1).text, TYPED);
  });

  await scenario('a failed flush during a text session keeps the draft and the figure open', async page => {
    await newFigure(page);
    await startTyping(page, await addText(page));
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put; let once = true;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'documents' && once) { once = false; this.transaction.abort(); throw new DOMException('Simulated quota failure', 'QuotaExceededError'); }
        return put.apply(this, args);
      };
    });
    await page.getByRole('button', { name: 'DrawPlotia Home', exact: true }).click();
    await page.locator('.status-error').waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Create an editable scientific figure' }).count(), 0);
    await page.getByTestId('workspace').waitFor();
    assert.equal((await project(page)).objects.at(-1).text, TYPED);
  });

  await scenario('an open text session with changes is protected on unload', async page => {
    await newFigure(page);
    await startTyping(page, await addText(page));
    const prevented = () => page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; });
    assert.equal(await prevented(), true);
    await clickAway(page); await settled(page);
    assert.equal(await prevented(), false);
  });

  await scenario('undo after a move updates canvas objects in place, and the result equals a fresh load', async page => {
    await newFigure(page);
    await page.locator('input[type=file][accept*=".svg"]').setInputFiles({ name: 'private.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><path fill="#087f8c" d="M0 0L50 0L25 50Z"/></svg>') });
    await page.getByRole('heading', { name: 'Provenance metadata' }).waitFor();
    await page.getByLabel('Creator', { exact: true }).fill('Local researcher');
    await page.getByRole('button', { name: 'Import SVG', exact: true }).click(); await settled(page);
    const drawing = (await project(page)).objects[0];
    const from = await point(page, drawing.x, drawing.y);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(from.x + 100, from.y + 40, { steps: 8 }); await page.mouse.up();
    await settled(page);
    assert.equal(await undoLabel(page), 'Undo Move');
    await page.evaluate(() => { window.__probe.rebuilds = 0; });
    await page.getByTestId('undo').click(); await settled(page);
    assert.equal(await page.evaluate(() => window.__probe.rebuilds), 0);
    const patched = await project(page);
    assert.deepEqual(patched.objects[0], drawing);
    await page.reload(); await page.getByTestId('workspace').waitFor(); await settled(page);
    assert.deepEqual((await project(page)).objects, patched.objects);
  });
} finally {
  await writeFile('reports/gesture-browser.json', JSON.stringify({ version: browser.version(), buildIdentifier, results }, null, 2) + '\n');
  await browser.close();
}
if (results.some(result => !result.pass)) process.exitCode = 1;
