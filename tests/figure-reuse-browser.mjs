// Reusing figures across figures against the built app (`npm start`): duplicates, folders, search and
// thumbnails in the Figures tab; a saved figure inserted as one group, a cross-figure paste and a Library
// part, each arriving as copies whose clashing styles are renamed and whose equal ones are shared.
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const RECORD = 'openrender:figure:v1:', THUMBNAIL = 'openrender:figure-thumbnail:v1:', FOLDERS = 'openrender:figure-folders:v1';
const reportDirectory = 'reports/figure-reuse';
await mkdir(reportDirectory, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? { executablePath: process.env.OPENRENDER_BROWSER_EXECUTABLE } : {}) });
const results = [], network = [];

async function scenario(name, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (!request.url().startsWith(base) && !request.url().startsWith('data:')) network.push(request.url()); });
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

// Polls a UI or IndexedDB condition; the interval only paces the reads.
const until = async (probe, message, timeout = 12000) => {
  for (const deadline = Date.now() + timeout; !(await probe());) {
    if (Date.now() > deadline) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
};
// Quiescent: nothing saving or failed (a restored figure shows Saved locally as idle), shell usable.
const settled = async page => { await page.waitForTimeout(700); await page.locator('.save-status.status-saved, .save-status.status-idle').waitFor(); await page.locator('.app-shell:not([inert])').waitFor(); };
const project = async page => {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const path = reportDirectory + '/current.obf.json';
  await (await waiting).saveAs(path);
  return JSON.parse(await readFile(path, 'utf8'));
};
const entries = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('openrender-documents');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result, found = [], transaction = db.transaction('documents', 'readonly');
    const cursor = transaction.objectStore('documents').openCursor();
    cursor.onsuccess = () => { if (cursor.result) { found.push([cursor.result.key, cursor.result.value]); cursor.result.continue(); } };
    transaction.oncomplete = () => { db.close(); resolve(found); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  };
})).then(found => new Map(found));
const savedProjects = async page => [...await entries(page)].filter(([key]) => key.startsWith(RECORD)).map(([, value]) => value.project);
const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const rect = (id, x, y, extra = {}) => ({ ...common, id, name: id, kind: 'rect', x, y, width: 80, height: 60, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra });
const brand = color => ({ id: 'brand', name: 'Brand', color });
// From the start screen or, once a figure is open, from the toolbar.
async function open(page, change) {
  await page.getByRole('button', { name: /^New (figure|document)$/ }).first().click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
  const file = await project(page);
  change(file);
  await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'fixture.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
  return file;
}
const at = async (page, file) => {
  const box = await page.locator('canvas.upper-canvas').boundingBox(), zoom = box.width / file.document.width;
  return (x, y) => ({ x: box.x + x * zoom, y: box.y + y * zoom });
};
// The palette focuses its field on the next frame: the command is typed once the field has the focus.
const palette = async (page, command) => {
  await page.keyboard.press('Control+k');
  const field = page.getByRole('combobox', { name: 'Search commands' });
  await field.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'command-query');
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
  await field.waitFor({ state: 'hidden' });
};
const titleBox = page => page.getByRole('textbox', { name: 'Figure title' });
const panel = page => page.locator('.figures-panel');
const row = (page, title) => page.locator('.figure-list li').filter({ has: page.getByText(title, { exact: true }) });
const listedTitles = page => page.locator('.figure-list li strong').allInnerTexts();
const folderPick = page => panel(page).locator('.figure-folder-pick select');
const showFigures = async page => {
  await page.getByRole('tab', { name: /^Figures/ }).click();
  await page.locator('.figure-list, .figures-state').first().waitFor();
};
const openFromList = async (page, title) => {
  await showFigures(page);
  await row(page, title).locator('.figure-row-open').click();
  await until(async () => await titleBox(page).inputValue() === title, 'the figure did not open: ' + title);
  await settled(page);
};
const moreActions = async (page, title) => {
  await row(page, title).getByRole('button', { name: `More actions for ${title}`, exact: true }).click();
  return row(page, title).locator('.figure-row-actions');
};
const notice = (page, text) => page.locator('.toast').getByText(text, { exact: true }).waitFor();

await scenario('duplicate, folders, search and thumbnails organise saved figures without changing them', async page => {
  await open(page, file => { file.metadata.title = 'Panel A'; file.objects = [rect('a', 200, 150)]; });
  await showFigures(page);
  // The open figure's thumbnail is drawn from the canvas once it is saved.
  await row(page, 'Panel A').locator('img.figure-thumbnail-image').waitFor();
  await (await moreActions(page, 'Panel A')).getByRole('button', { name: 'Duplicate', exact: true }).click();
  await notice(page, 'Saved a copy: Panel A (copy)');
  await row(page, 'Panel A (copy)').locator('img.figure-thumbnail-image').waitFor();
  assert.equal(await titleBox(page).inputValue(), 'Panel A', 'the copy is listed, not opened');
  const saved = await savedProjects(page);
  const original = saved.find(item => item.metadata.title === 'Panel A'), copy = saved.find(item => item.metadata.title === 'Panel A (copy)');
  assert.notEqual(copy.metadata.id, original.metadata.id);
  assert.deepEqual(copy.objects, original.objects);

  await panel(page).getByRole('button', { name: 'New folder', exact: true }).click();
  await panel(page).getByRole('textbox', { name: 'Folder name' }).fill('Paper 1');
  await panel(page).getByRole('button', { name: 'Create', exact: true }).click();
  await panel(page).getByText('This folder is empty.', { exact: true }).waitFor();
  assert.equal(await folderPick(page).locator('option:checked').innerText(), 'Paper 1 (0)');
  await folderPick(page).selectOption('all');
  await (await moreActions(page, 'Panel A (copy)')).getByRole('combobox', { name: 'Folder of Panel A (copy)', exact: true }).selectOption({ label: 'Paper 1' });
  await until(async () => (await folderPick(page).locator('option').allInnerTexts()).includes('Paper 1 (1)'), 'the copy was not filed');
  await folderPick(page).selectOption({ label: 'Paper 1 (1)' });
  assert.deepEqual(await listedTitles(page), ['Panel A (copy)']);
  await folderPick(page).selectOption('all');
  const search = panel(page).getByRole('searchbox', { name: 'Search saved figures' });
  await search.fill('COPY');
  assert.deepEqual(await listedTitles(page), ['Panel A (copy)']);
  await search.fill('nothing like it');
  await panel(page).getByText('No saved figure matches this search.', { exact: true }).waitFor();
  await panel(page).getByRole('button', { name: 'Clear search', exact: true }).click();
  assert.ok((await listedTitles(page)).length >= 2);

  await folderPick(page).selectOption({ label: 'Paper 1 (1)' });
  await panel(page).getByRole('button', { name: 'Rename folder', exact: true }).click();
  await panel(page).getByRole('textbox', { name: 'Folder name' }).fill('Paper 2');
  await panel(page).getByRole('button', { name: 'Rename', exact: true }).click();
  await until(async () => await folderPick(page).locator('option:checked').innerText() === 'Paper 2 (1)', 'the folder was not renamed');
  // Folders and thumbnails are stored, so a reload shows them again.
  await page.reload(); await page.getByTestId('workspace').waitFor(); await settled(page);
  await showFigures(page);
  await folderPick(page).selectOption({ label: 'Paper 2 (1)' });
  await row(page, 'Panel A (copy)').locator('img.figure-thumbnail-image').waitFor();
  const store = await entries(page);
  assert.ok(store.has(THUMBNAIL + copy.metadata.id) && store.has(THUMBNAIL + original.metadata.id));
  const filed = store.get(FOLDERS);
  assert.deepEqual([filed.folders.map(folder => folder.name), filed.members[copy.metadata.id]], [['Paper 2'], filed.folders[0].id]);

  await panel(page).getByRole('button', { name: 'Delete folder', exact: true }).click();
  await notice(page, 'Folder deleted. Its figures are now Unfiled.');
  await until(async () => { const value = (await entries(page)).get(FOLDERS); return value.folders.length === 0 && !(copy.metadata.id in value.members); },
    'the deleted folder still holds the copy');
  assert.equal(await folderPick(page).inputValue(), 'all');
  assert.deepEqual((await savedProjects(page)).find(item => item.metadata.id === copy.metadata.id).objects, original.objects, 'no figure changed');
});

await scenario('an inserted figure, a cross-figure paste and a Library part arrive as copies with their styles', async page => {
  const panelA = await open(page, file => {
    file.metadata.title = 'Panel A'; file.styles.colors.push(brand('#ff0000'));
    file.objects = [rect('a', 200, 150, { fill: '#ff0000', fillRef: 'brand' })];
  });
  const target = await open(page, file => {
    file.metadata.title = 'Target'; file.styles.colors.push(brand('#0000ff'));
    file.objects = [rect('t', 600, 400, { fill: '#0000ff', fillRef: 'brand' })];
  });
  const colors = file => file.styles.colors.map(style => [style.id, style.color]);

  // A whole saved figure: one group framed by its page, centred on this one, its clashing style renamed.
  await showFigures(page);
  await (await moreActions(page, 'Panel A')).getByRole('button', { name: 'Insert into open figure', exact: true }).click();
  await settled(page);
  let saved = await project(page);
  const inserted = saved.objects.find(object => object.kind === 'group' && object.name === 'Panel A');
  assert.deepEqual([inserted.x, inserted.y, inserted.width, inserted.height],
    [target.document.width / 2, target.document.height / 2, panelA.document.width, panelA.document.height]);
  assert.deepEqual(inserted.children.map(child => [child.x, child.y, child.fillRef, child.fill]),
    [[200 - panelA.document.width / 2, 150 - panelA.document.height / 2, 'brand-2', '#ff0000']]);
  assert.deepEqual(colors(saved), [['brand', '#0000ff'], ['brand-2', '#ff0000']]);
  assert.deepEqual(saved.objects.find(object => object.id === 't').fillRef, 'brand', 'the target keeps its own style');
  // One step: undo removes the group and the style it brought.
  await page.getByTestId('undo').click();
  await settled(page);
  saved = await project(page);
  assert.deepEqual([saved.objects.map(object => object.id), colors(saved)], [['t'], [['brand', '#0000ff']]]);

  // Copy in one figure, paste in another: twice, and the renamed style is added once.
  await openFromList(page, 'Panel A');
  const point = await at(page, panelA);
  await page.mouse.click(point(200, 150).x, point(200, 150).y);
  await page.keyboard.press('Control+c');
  await page.getByText('Copied', { exact: true }).waitFor();
  await openFromList(page, 'Target');
  const empty = await at(page, target);
  await page.mouse.click(empty(40, 40).x, empty(40, 40).y);
  await page.keyboard.press('Control+v');
  await settled(page);
  await page.keyboard.press('Control+v');
  await settled(page);
  saved = await project(page);
  const pasted = saved.objects.filter(object => object.id !== 't');
  assert.deepEqual(pasted.map(object => [object.kind, object.fillRef, object.fill]), [['rect', 'brand-2', '#ff0000'], ['rect', 'brand-2', '#ff0000']]);
  assert.deepEqual(colors(saved), [['brand', '#0000ff'], ['brand-2', '#ff0000']]);

  // The selected copy kept in the Library, then inserted from the Assets tab.
  await palette(page, 'Save selection to Library');
  await notice(page, 'Saved to Library: a');
  await showFigures(page);
  await folderPick(page).selectOption('library');
  assert.deepEqual(await listedTitles(page), ['a']);
  await page.getByRole('tab', { name: 'Assets', exact: true }).click();
  const library = page.locator('details.library-figures');
  await library.locator('summary').getByText('Your Library (1)', { exact: true }).click();
  await library.locator('img').waitFor();
  await library.getByRole('button', { name: 'Insert a', exact: true }).click();
  await settled(page);
  saved = await project(page);
  const part = saved.objects.find(object => object.kind === 'group' && object.name === 'a');
  assert.deepEqual(part.children.map(child => [child.kind, child.fillRef]), [['rect', 'brand-2']]);
  assert.equal(saved.styles.colors.length, 2, 'an equal style is shared, not added again');
  // The part's page is fitted to it: at least 100 px a side, the part in its middle.
  const kept = (await savedProjects(page)).find(item => item.metadata.title === 'a'), [only] = kept.objects;
  assert.deepEqual([kept.objects.length, kept.document.preset, kept.document.height], [1, 'custom', 100]);
  assert.ok(kept.document.width >= 112 && kept.document.width <= 116, 'the page is the part plus its margin: ' + kept.document.width);
  assert.ok(Math.abs(only.x - kept.document.width / 2) < 0.01 && Math.abs(only.y - 50) < 0.01, 'the part is centred');
});

// Holds the app's writes of the folder register: such a transaction commits, but its completion reaches the
// app only on `window.folderWrites.release()`, which also ends the hold. With `fail`, the write is refused
// as on a full disk.
const holdFolderWrites = (page, fail = false) => page.evaluate(([key, fail]) => {
  const put = IDBObjectStore.prototype.put, completion = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
  const probe = window.folderWrites = { holding: true, held: [], release: () => {
    probe.holding = false;
    IDBObjectStore.prototype.put = put;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', completion);
    probe.held.splice(0).forEach(resume => resume());
  } };
  IDBObjectStore.prototype.put = function (value, storeKey) {
    if (storeKey === key) {
      if (fail) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      this.transaction.writesFolders = true;
    }
    return put.apply(this, arguments);
  };
  Object.defineProperty(IDBTransaction.prototype, 'oncomplete', { configurable: true, enumerable: completion.enumerable, get: completion.get,
    set(handler) {
      completion.set.call(this, typeof handler !== 'function' ? handler : function (event) {
        if (probe.holding && this.writesFolders) probe.held.push(() => handler.call(this, event));
        else handler.call(this, event);
      });
    } });
}, [FOLDERS, fail]);
const heldFolderWrites = page => page.evaluate(() => window.folderWrites.held.length);
const releaseFolderWrites = page => page.evaluate(() => window.folderWrites.release());
const folderLabels = page => folderPick(page).locator('option').allInnerTexts();
const viewLabel = page => folderPick(page).locator('option:checked').innerText();
const folderForm = page => panel(page).locator('.folder-form');
const folderName = page => panel(page).getByRole('textbox', { name: 'Folder name' });
// Submits a new folder whose write is then held.
const createHeld = async (page, name) => {
  await holdFolderWrites(page);
  await panel(page).getByRole('button', { name: 'New folder', exact: true }).click();
  await folderName(page).fill(name);
  await panel(page).getByRole('button', { name: 'Create', exact: true }).click();
  await until(async () => await heldFolderWrites(page) === 1, 'the folder write was not held: ' + name);
};
// Releases the held write; the folder is listed with its count once the app has applied it.
const releaseCreated = async (page, name) => {
  await releaseFolderWrites(page);
  await until(async () => (await folderLabels(page)).includes(name + ' (0)'), 'the folder was not created: ' + name);
};

await scenario('a folder create switches to its folder only if the view and folder form are unchanged when its write completes', async page => {
  await open(page, file => { file.metadata.title = 'Folders'; file.objects = [rect('a', 200, 150)]; });
  await showFigures(page);
  // Nothing changed meanwhile: the new folder is shown and the form closes.
  await createHeld(page, 'Kept');
  assert.equal(await folderPick(page).inputValue(), 'all');
  await releaseCreated(page, 'Kept');
  await until(async () => await viewLabel(page) === 'Kept (0)', 'the view did not switch to the new folder');
  await folderForm(page).waitFor({ state: 'detached' });

  // The view changed meanwhile (which also closes the form): it stays.
  await createHeld(page, 'Paper V');
  await folderPick(page).selectOption('unfiled');
  await releaseCreated(page, 'Paper V');
  assert.deepEqual([await folderPick(page).inputValue(), await folderForm(page).count()], ['unfiled', 0]);

  // The form was cancelled meanwhile: the view stays and the form stays closed.
  await createHeld(page, 'Paper C');
  await panel(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await releaseCreated(page, 'Paper C');
  assert.deepEqual([await folderPick(page).inputValue(), await folderForm(page).count()], ['unfiled', 0]);

  // Another form was opened meanwhile: the Rename form of the folder shown stays open with its name.
  await folderPick(page).selectOption({ label: 'Kept (0)' });
  await createHeld(page, 'Paper R');
  await panel(page).getByRole('button', { name: 'Rename folder', exact: true }).click();
  await releaseCreated(page, 'Paper R');
  assert.deepEqual([await viewLabel(page), await folderName(page).inputValue(), await panel(page).getByRole('button', { name: 'Rename', exact: true }).count()],
    ['Kept (0)', 'Kept', 1]);
  await panel(page).getByRole('button', { name: 'Cancel', exact: true }).click();

  // The name was edited meanwhile: the submitted folder is created, and the edited text stays in the open form.
  await createHeld(page, 'Paper E');
  await folderName(page).fill('Paper E2');
  await releaseCreated(page, 'Paper E');
  assert.deepEqual([await viewLabel(page), await folderName(page).inputValue()], ['Kept (0)', 'Paper E2']);
  assert.ok(!(await folderLabels(page)).includes('Paper E2 (0)'));
  await panel(page).getByRole('button', { name: 'Cancel', exact: true }).click();

  // A failed create shows its notice and keeps the form and the view.
  await holdFolderWrites(page, true);
  await panel(page).getByRole('button', { name: 'New folder', exact: true }).click();
  await folderName(page).fill('Paper F');
  await panel(page).getByRole('button', { name: 'Create', exact: true }).click();
  await notice(page, 'Local storage is full. Delete saved figures you no longer need or download a project backup.');
  await releaseFolderWrites(page);
  assert.deepEqual([await viewLabel(page), await folderName(page).inputValue()], ['Kept (0)', 'Paper F']);
  assert.ok(!(await folderLabels(page)).some(label => label.startsWith('Paper F')));
  assert.deepEqual((await entries(page)).get(FOLDERS).folders.map(folder => folder.name).sort(), ['Kept', 'Paper C', 'Paper E', 'Paper R', 'Paper V']);
});

await writeFile(reportDirectory + '/results.json', JSON.stringify({ results, network }, null, 2) + '\n');
await browser.close();
if (network.length) console.error('FAIL network requests left the app: ' + network.join(', '));
if (results.some(result => !result.pass) || network.length) process.exit(1);
