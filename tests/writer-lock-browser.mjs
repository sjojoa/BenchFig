// Two-page writer-lock probes against the built app (`npm start`): one tab writes a figure; another
// shows it read-only until it takes over after the holder has saved. beforeunload never releases.
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/writer-lock';
await mkdir(reportDirectory, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? { executablePath: process.env.OPENRENDER_BROWSER_EXECUTABLE } : {}) });
const results = [];

const banner = page => page.getByText('Read-only: this figure is open for editing in another tab.', { exact: true });
// Quiescent: nothing saving or failed (a restored figure shows Saved locally as idle), shell usable.
const settled = async page => { await page.waitForTimeout(700); await page.locator('.save-status.status-saved, .save-status.status-idle').waitFor(); await page.locator('.app-shell:not([inert])').waitFor(); };
async function scenario(name, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const errors = [];
  const open = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    return page;
  };
  try {
    const first = await open();
    await first.getByRole('button', { name: 'New figure', exact: true }).click();
    await first.getByRole('button', { name: 'Create figure', exact: true }).click();
    await first.getByTestId('workspace').waitFor(); await settled(first);
    // The second tab restores the same figure from storage, as a restored session does.
    const second = await open();
    await second.evaluate(() => sessionStorage.setItem('openbiofigure:active-editor', 'true'));
    await second.reload();
    await second.getByTestId('workspace').waitFor();
    await banner(second).waitFor();
    await run({ first, second, context, open });
    assert.deepEqual(errors, []);
    results.push({ name, pass: true });
    console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, pass: false, error: error.stack ?? String(error) });
    console.error('FAIL ' + name + ' ' + error.message);
  } finally { await context.close(); }
}

// Through the palette, once its search has focus and the action is listed (it may be refused: read-only).
const runCommand = async (page, label, id) => {
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Quick actions' });
  await palette.getByRole('combobox').waitFor();
  await page.keyboard.type(label);
  await palette.locator('#' + id).waitFor();
  await page.keyboard.press('Enter');
  await palette.waitFor({ state: 'detached' }).catch(() => page.keyboard.press('Escape'));
};
const addRectangle = page => runCommand(page, 'Add rectangle', 'command-add-rectangle');

await scenario('a delayed save is drained before the successor writes, and the successor reloads it', async ({ first, second }) => {
  await second.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.__writes = 0;
    IDBObjectStore.prototype.put = function (...args) { window.__writes++; return put.apply(this, args); };
  });
  await addRectangle(first);
  await settled(first);
  assert.equal(await second.evaluate(() => window.__writes), 0, 'the read-only tab never writes');
  await addRectangle(first);
  // Take over before the 450 ms autosave fires: the holder saves first, then lets go.
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await banner(second).waitFor({ state: 'detached' });
  await banner(first).waitFor();
  const waiting = second.waitForEvent('download');
  await second.getByTestId('save-project').click();
  const file = JSON.parse(await (await (await waiting).createReadStream()).toArray().then(parts => Buffer.concat(parts).toString('utf8')));
  assert.equal(file.objects.filter(object => object.kind === 'rect').length, 2, 'the successor continues from the drained save');
});

await scenario('a holder whose flush fails keeps the figure and its draft; the successor stays read-only', async ({ first, second }) => {
  await first.evaluate(() => { IDBObjectStore.prototype.put = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }; });
  await addRectangle(first);
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await second.getByText('The other tab could not save its edits, so it keeps this figure.', { exact: true }).waitFor();
  await banner(second).waitFor();
  assert.equal(await banner(first).count(), 0);
});

await scenario('a dismissed reload keeps the lock and the draft; an actual close releases it', async ({ first, second }) => {
  await addRectangle(first);
  first.on('dialog', dialog => dialog.dismiss());
  await first.close({ runBeforeUnload: true });
  await first.waitForTimeout(300);
  assert.equal(first.isClosed(), false, 'a dismissed beforeunload keeps the page');
  await second.bringToFront();
  await second.evaluate(() => window.dispatchEvent(new Event('focus')));
  await second.waitForTimeout(300);
  await banner(second).waitFor();
  await settled(first);
  await first.close();
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await banner(second).waitFor({ state: 'detached' });
});

// Holds the app's own readwrite transactions open (the real ones, with their real requests) until
// released, so the save it awaits on the transaction's completion stays pending. Release lets them
// commit; rejection aborts them, so nothing they wrote is kept. Nothing is replaced or faked.
const holdWrites = page => page.evaluate(() => {
  const transaction = IDBDatabase.prototype.transaction;
  const held = [];
  window.__held = held;
  window.__heldCount = () => held.filter(entry => entry.open).length;
  window.__release = fail => {
    IDBDatabase.prototype.transaction = transaction;
    for (const entry of held.splice(0)) { entry.open = false; if (fail) entry.transaction.abort(); }
  };
  IDBDatabase.prototype.transaction = function (names, mode, ...rest) {
    const real = transaction.call(this, names, mode, ...rest);
    if (mode !== 'readwrite') return real;
    const entry = { transaction: real, open: true };
    held.push(entry);
    real.addEventListener('complete', () => { entry.open = false; });
    real.addEventListener('abort', () => { entry.open = false; });
    // A transaction commits once it has no pending request; a read on its own store keeps it active.
    const store = [names].flat()[0];
    const keepAlive = () => { if (!entry.open) return; try { real.objectStore(store).count().onsuccess = keepAlive; } catch { entry.open = false; } };
    queueMicrotask(keepAlive);
    return real;
  };
});
const heldSaves = page => page.evaluate(() => window.__heldCount());
// The writer lock is a native Web Lock: ask the browser who holds it, independently of the app.
const lockHolders = page => page.evaluate(async () => (await navigator.locks.query()).held.map(lock => lock.name).filter(name => name.startsWith('openrender-writer:')));
const projectOf = async page => {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  return JSON.parse(await (await (await waiting).createReadStream()).toArray().then(parts => Buffer.concat(parts).toString('utf8')));
};

await scenario('during a held handover save the holder takes no new edits or text sessions; the successor never writes early', async ({ first, second }) => {
  await addRectangle(first);
  await holdWrites(first);
  await second.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.__writes = 0;
    IDBObjectStore.prototype.put = function (...args) { window.__writes++; return put.apply(this, args); };
  });
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await first.waitForTimeout(300);
  // Evidence the drain is really waiting: the holder's save transaction is open, the app still says
  // Saving, and the browser reports the first tab's native lock as held.
  assert.ok(await heldSaves(first) >= 1, 'the holder\'s save is pending');
  assert.equal(await first.locator('.save-status.status-saved').count(), 0);
  assert.equal((await lockHolders(second)).length, 1, 'the native lock is still held');
  // Read-only already: an edit or a text session started now is refused, not left out of the drain.
  await addRectangle(first);
  await first.keyboard.press('t');
  await first.locator('canvas.upper-canvas').dblclick();
  assert.equal(await first.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), false, 'no text session opens during the handover');
  assert.equal(await second.evaluate(() => window.__writes), 0, 'no successor write before the drain finishes');
  assert.equal(await banner(second).count(), 1);
  await first.evaluate(() => window.__release(false));
  await banner(second).waitFor({ state: 'detached' });
  const file = await projectOf(second);
  assert.equal(file.objects.filter(object => object.kind === 'rect').length, 1, 'exactly the drained edit, no late one');
});

await scenario('a dirty text draft is saved before takeover; a rejected held save leaves the holder editable with its draft', async ({ first, second }) => {
  await runCommand(first, 'Add text', 'command-add-text');
  await settled(first);
  const added = await projectOf(first), text = added.objects.find(object => object.kind === 'text');
  assert.ok(text, 'the text was really added');
  // Double-click the text where it actually is, and type only once its editing session has the keyboard.
  const box = await first.locator('canvas.upper-canvas').boundingBox(), zoom = box.width / added.document.width;
  await first.mouse.dblclick(box.x + text.x * zoom, box.y + text.y * zoom);
  await first.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await first.keyboard.press('End');
  await first.keyboard.type(' draft');
  // The exact text the session now holds (End goes to the end of the first wrapped line, so the typed
  // words need not be last): the holder's backup and the successor must carry exactly this.
  const typed = await first.evaluate(() => document.activeElement.value);
  assert.ok(typed.includes(' draft') && typed !== text.text, `the session holds the typed draft (${typed})`);
  await holdWrites(first);
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await first.waitForTimeout(300);
  assert.ok(await heldSaves(first) >= 1, 'the draft\'s save is pending');
  assert.equal((await lockHolders(second)).length, 1);
  await first.evaluate(() => window.__release(true));
  await second.getByText('The other tab could not save its edits, so it keeps this figure.', { exact: true }).waitFor();
  await banner(second).waitFor();
  assert.equal(await banner(first).count(), 0, 'the holder is editable again');
  const kept = await projectOf(first);
  assert.equal(kept.objects.find(object => object.id === text.id)?.text, typed, 'the draft stays in the holder');
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await banner(second).waitFor({ state: 'detached' });
  const taken = await projectOf(second);
  assert.equal(taken.objects.find(object => object.id === text.id)?.text, typed, 'the successor reloads the saved draft');
});

// Edits inside an open component instance or repeat are captured when the handover closes it, then
// validated, shown, recorded and saved under the lock the holder still has.
const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const shape = (id, x, y, extra = {}) => ({ ...common, id, name: id, kind: 'rect', x, y, width: 30, height: 30, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra });
const label = { ...common, id: 'label', name: 'Label', kind: 'text', x: 0, y: 0, width: 160, height: 31.2, text: 'Label', fill: '#263238', stroke: null, strokeWidth: 0,
  fontFamily: 'IBM Plex Sans', fontSize: 24, fontWeight: 500, textAlign: 'center' };
const instance = (id, x, y) => ({ ...common, id, name: id, kind: 'component', x, y, width: 160, height: 31.2, fill: null, stroke: null, strokeWidth: 0, componentId: 'badge', tint: null });
const row = (id, x, y, source) => ({ ...common, id, name: id, kind: 'repeat', x, y, width: 210, height: 30, fill: null, stroke: null, strokeWidth: 0, source,
  arrangement: { kind: 'linear', count: 4, spacingX: 60, spacingY: 0 } });
const countWrites = page => page.evaluate(() => {
  const put = IDBObjectStore.prototype.put;
  window.__writes = 0;
  IDBObjectStore.prototype.put = function (...args) { window.__writes++; return put.apply(this, args); };
});
// Opens `change(file)` in the first tab; the second restores it, read-only. Returns page → screen points.
async function openFixture(first, second, change) {
  const file = await projectOf(first);
  change(file);
  await first.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'fixture.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await first.getByText('Project opened', { exact: true }).waitFor(); await settled(first);
  await second.reload(); await second.getByTestId('workspace').waitFor(); await banner(second).waitFor();
  const box = await first.locator('canvas.upper-canvas').boundingBox(), zoom = box.width / file.document.width;
  return (x, y) => ({ x: box.x + x * zoom, y: box.y + y * zoom });
}

await scenario('a text edited inside an open instance is published as one component step and saved before a held handover ends; late input is refused', async ({ first, second }) => {
  const point = await openFixture(first, second, file => {
    file.components = [{ id: 'badge', name: 'Badge', naturalSize: { width: 160, height: 31.2 }, object: label }];
    file.objects = [instance('one', 300, 250), instance('two', 600, 250)];
  });
  const at = point(300, 250);
  await first.mouse.dblclick(at.x, at.y);
  await first.locator('.isolation-breadcrumb').waitFor();
  await first.mouse.dblclick(at.x, at.y);
  await first.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await first.keyboard.press('End');
  await first.keyboard.type(' edited');
  await holdWrites(first);
  await countWrites(second);
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await first.waitForTimeout(300);
  assert.ok(await heldSaves(first) >= 1, 'the save of the published component edit is pending');
  assert.equal(await first.locator('.save-status.status-saved').count(), 0);
  assert.equal((await lockHolders(second)).length, 1, 'the holder\'s native lock is still held');
  assert.equal(await first.locator('.isolation-breadcrumb').count(), 0, 'the handover closed the instance and captured its edit');
  // Late input: a command, typing and opening the other instance all reach nothing.
  await addRectangle(first);
  await first.keyboard.press('Escape');
  const other = point(600, 250);
  await first.mouse.dblclick(other.x, other.y);
  await first.keyboard.type('late');
  assert.equal(await first.locator('.isolation-breadcrumb').count(), 0, 'no instance opens during the handover');
  assert.equal(await first.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), false);
  assert.equal(await second.evaluate(() => window.__writes), 0, 'no successor write before the holder\'s save completes');
  assert.equal(await banner(second).count(), 1);
  await first.evaluate(() => window.__release(false));
  await banner(second).waitFor({ state: 'detached' });
  const file = await projectOf(second);
  assert.equal(file.components[0].object.text, 'Label edited', 'the text typed inside the instance reached the definition');
  assert.deepEqual(file.objects.map(object => [object.id, object.kind]), [['one', 'component'], ['two', 'component']], 'both instances, and nothing late');
});

await scenario('a moved repeat source is published before a held save that fails; the holder keeps lock and edit, and a retry hands it over', async ({ first, second }) => {
  const point = await openFixture(first, second, file => { file.objects = [row('row', 400, 500, shape('dot', -90, 0))]; });
  const at = point(310, 500);
  await first.mouse.dblclick(at.x, at.y);
  await first.locator('.isolation-breadcrumb').waitFor();
  await first.mouse.click(at.x, at.y);
  await first.keyboard.press('Shift+ArrowRight');
  await first.keyboard.press('Shift+ArrowRight');
  await holdWrites(first);
  await countWrites(second);
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await first.waitForTimeout(300);
  assert.ok(await heldSaves(first) >= 1, 'the save of the published repeat edit is pending');
  assert.equal((await lockHolders(second)).length, 1);
  assert.equal(await second.evaluate(() => window.__writes), 0);
  await first.evaluate(() => window.__release(true));
  await second.getByText('The other tab could not save its edits, so it keeps this figure.', { exact: true }).waitFor();
  await banner(second).waitFor();
  assert.equal(await banner(first).count(), 0, 'the holder is editable again');
  assert.equal((await lockHolders(first)).length, 1, 'and still holds the native lock');
  const firstCopy = file => { const repeat = file.objects.find(object => object.id === 'row'); return repeat.x + repeat.source.x; };
  const kept = await projectOf(first);
  assert.ok(Math.abs(firstCopy(kept) - 330) < 0.5, `the moved source stays in the holder (${firstCopy(kept)})`);
  assert.equal(kept.objects.find(object => object.id === 'row').arrangement.count, 4);
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await banner(second).waitFor({ state: 'detached' });
  assert.ok(Math.abs(firstCopy(await projectOf(second)) - 330) < 0.5, 'the successor continues from the retried save');
});

await scenario('an edit inside an open repeat that cannot be published keeps the previous figure, the visible draft and the lock; Undo removes it and a retry succeeds', async ({ first, second }) => {
  const point = await openFixture(first, second, file => {
    file.objects = [row('row', 400, 500, { ...common, id: 'pair', name: 'pair', kind: 'group', x: -90, y: 0, width: 30, height: 30, fill: null, stroke: null, strokeWidth: 0,
      children: [shape('left', -8, 0, { width: 14 }), shape('right', 8, 0, { width: 14 })] }), row('other', 400, 250, shape('spot', -90, 0))];
  });
  // Copy a repeat, then paste it inside the other repeat's source: that cannot be published.
  const spot = point(310, 250);
  await first.mouse.click(spot.x, spot.y);
  await first.keyboard.press('Control+c');
  const pair = point(310, 500);
  await first.mouse.dblclick(pair.x, pair.y);
  await first.locator('.isolation-breadcrumb').waitFor();
  await first.mouse.dblclick(pair.x, pair.y);
  await first.waitForFunction(() => document.querySelectorAll('.isolation-breadcrumb li').length === 3);
  await first.keyboard.press('Control+v');
  await first.waitForTimeout(300);
  await countWrites(second);
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await first.locator('.toast', { hasText: 'A repeat cannot repeat another repeat, directly or inside a component.' }).waitFor();
  await second.getByText('The other tab could not save its edits, so it keeps this figure.', { exact: true }).waitFor();
  await banner(second).waitFor();
  assert.equal(await banner(first).count(), 0, 'the holder is editable again');
  assert.equal((await lockHolders(first)).length, 1, 'and keeps the native lock');
  assert.equal(await second.evaluate(() => window.__writes), 0);
  // The stored figure is the previous valid one; the draft is still unsaved work in the holder.
  const stored = await projectOf(second);
  assert.equal(stored.objects.find(object => object.id === 'row').source.children.length, 2);
  first.on('dialog', dialog => dialog.dismiss());
  await first.close({ runBeforeUnload: true });
  await first.waitForTimeout(300);
  assert.equal(first.isClosed(), false, 'the unpublished draft keeps the page from leaving');
  assert.equal((await lockHolders(first)).length, 1, 'a dismissed unload keeps the lock');
  await first.keyboard.press('Control+z');
  await first.locator('.toast', { hasText: /^Undo$/ }).waitFor();
  const kept = await projectOf(first);
  assert.equal(kept.objects.find(object => object.id === 'row').source.children.length, 2, 'Undo removed the draft, nothing else');
  assert.deepEqual(kept.objects.map(object => object.id), ['row', 'other']);
  await second.getByRole('button', { name: 'Edit here', exact: true }).click();
  await banner(second).waitFor({ state: 'detached' });
  assert.deepEqual((await projectOf(second)).objects.map(object => object.id), ['row', 'other']);
});

await scenario('switching figures drains and releases the old figure for the other tab', async ({ first, second }) => {
  await first.getByRole('button', { name: 'New figure', exact: true }).first().click().catch(async () => {
    await first.keyboard.press('Control+k'); await first.keyboard.type('New figure'); await first.keyboard.press('Enter');
  });
  await first.getByRole('button', { name: 'Create figure', exact: true }).click();
  await settled(first);
  await second.evaluate(() => window.dispatchEvent(new Event('focus')));
  await banner(second).waitFor({ state: 'detached' });
});

// The inherited autosave of an earlier release is migrated by its writer only. Two tabs start on it
// while the first tab's migration save is held: the second is refused and writes nothing; a damaged
// inherited record writes nothing at all.
const legacyProject = valid => ({ formatVersion: '4.0.0', metadata: { id: 'legacy-figure', title: valid ? 'Inherited figure' : '', createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z', applicationVersion: 'OpenRender 1' }, document: { width: 800, height: 600, unit: 'px', background: '#ffffff', preset: 'custom' },
  objects: [], assets: [], media: [], dataSources: [], datasets: [], settings: { grid: { enabled: false, size: 20, snap: false }, locale: 'en' } });
const plantLegacy = (page, value) => page.evaluate(value => new Promise((resolve, reject) => {
  const open = indexedDB.open('keyval-store');
  open.onupgradeneeded = () => open.result.createObjectStore('keyval');
  open.onsuccess = () => { const tx = open.result.transaction('keyval', 'readwrite'); tx.objectStore('keyval').put(value, 'openbiofigure:autosave:v1'); tx.oncomplete = () => { open.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
}), value);
const documentKeys = page => page.evaluate(() => new Promise(resolve => {
  const open = indexedDB.open('openrender-documents');
  open.onsuccess = () => {
    if (!open.result.objectStoreNames.contains('documents')) { open.result.close(); resolve(0); return; }
    const request = open.result.transaction('documents', 'readonly').objectStore('documents').count();
    request.onsuccess = () => { open.result.close(); resolve(request.result); };
  };
}));
for (const [name, valid] of [['a refused tab never migrates the inherited autosave over its writer', true], ['a damaged inherited autosave writes nothing', false]]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  try {
    const first = await context.newPage();
    first.on('pageerror', error => errors.push(error.message));
    await first.goto(base);
    await first.getByRole('button', { name: 'New figure', exact: true }).waitFor();
    await plantLegacy(first, legacyProject(valid));
    const before = await documentKeys(first);
    if (valid) {
      // Another same-origin page already holds the inherited figure's native writer lock (a static
      // page, so it runs no app code of its own).
      const holder = await context.newPage();
      await holder.goto(base + '/help.html');
      await holder.evaluate(() => { navigator.locks.request('openrender-writer:legacy-figure', () => new Promise(resolve => { window.__releaseLock = resolve; })); });
      await holder.waitForFunction(() => typeof window.__releaseLock === 'function');
      await first.addInitScript(() => {
        const transaction = IDBDatabase.prototype.transaction;
        window.__writes = 0;
        IDBDatabase.prototype.transaction = function (names, mode, ...rest) { if (mode === 'readwrite' && [names].flat().includes('documents')) window.__writes++; return transaction.call(this, names, mode, ...rest); };
      });
      await first.reload();
      await first.getByRole('button', { name: 'New figure', exact: true }).waitFor();
      assert.equal(await first.evaluate(() => window.__writes), 0, 'the refused tab wrote nothing');
      assert.equal(await documentKeys(first), before);
      assert.deepEqual(await lockHolders(first), ['openrender-writer:legacy-figure']);
      // Once the other page lets go, the next start migrates and saves the inherited figure.
      await holder.evaluate(() => window.__releaseLock());
      await first.reload();
      await first.getByRole('button', { name: 'New figure', exact: true }).waitFor();
      await first.waitForFunction(() => window.__writes > 0);
      assert.ok(await documentKeys(first) > before, 'the writer\'s migration was saved');
    } else {
      await first.reload();
      await first.getByRole('button', { name: 'New figure', exact: true }).waitFor();
      assert.equal(await documentKeys(first), before, 'nothing was written');
    }
    assert.deepEqual(errors, []);
    results.push({ name, pass: true });
    console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, pass: false, error: error.stack ?? String(error) });
    console.error('FAIL ' + name + ' ' + error.message);
  } finally { await context.close(); }
}

await writeFile(reportDirectory + '/results.json', JSON.stringify(results, null, 2) + '\n');
await browser.close();
if (results.some(result => !result.pass)) process.exit(1);
