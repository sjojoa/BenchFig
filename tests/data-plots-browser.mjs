import './register-source.mjs';
import './dom-environment.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const { dataFixture, fixtureSpec, plotObject } = await import('./data-helpers.mjs');
const { PLOT_TYPES } = await import('../app/src/domain/plots/spec.ts');
const { sanitizeSvg } = await import('../app/src/domain/assets/sanitize.ts');
const { buildPlotScene } = await import('../app/src/domain/plots/scene.ts');
const { INPUT_LIMITS } = await import('../app/src/domain/security/input.ts');
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173), directory = 'reports/data-plots';
await mkdir(directory, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? { executablePath: process.env.OPENRENDER_BROWSER_EXECUTABLE } : {}) });
const context = await browser.newContext({ viewport: { width: 1600, height: 1100 }, acceptDownloads: true }), page = await context.newPage();
await context.route('**/*', route => new URL(route.request().url()).origin === base || /^(blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
const errors = [], external = [], results = [];
page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (!request.url().startsWith(base) && !/^(blob:|data:)/.test(request.url())) external.push(request.url()); });
await context.grantPermissions(['clipboard-read','clipboard-write']);
// A transparent record of the app's real workers: each is the browser's own Worker, built from the URL
// and options the app gives; only a summary of what is posted and answered is kept beside it.
await context.addInitScript(() => {
  const Native = window.Worker, log = window.__workerLog = [];
  const summary = data => {
    if (!data || typeof data !== 'object') return { value: typeof data };
    if (data.kind === 'prepare-project') return { kind: data.kind, measurements: data.measurements ? data.measurements.map(item => ({ id: item.id, text: item.text, size: item.size, width: item.width })) : null };
    if ('ok' in data) return { ok: data.ok, code: data.code ?? null, plots: Array.isArray(data.value?.plots) ? data.value.plots.map(plot => ({ id: plot.id, width: plot.scene.width, height: plot.scene.height,
      texts: plot.scene.primitives.filter(primitive => primitive.kind === 'text').length })) : null };
    return { kind: data.kind ?? null };
  };
  window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options);
      const entry = { url: String(url), type: options?.type ?? 'classic', sent: [], received: [] };
      log.push(entry);
      const post = Native.prototype.postMessage;
      this.postMessage = (message, ...rest) => { entry.sent.push(summary(message)); return post.call(this, message, ...rest); };
      this.addEventListener('message', event => entry.received.push(summary(event.data)));
    }
  };
});
const workerLog = () => page.evaluate(() => window.__workerLog);
// The preparation workers started since `from`: each sends the strict project twice (the second time
// with font measurements) and answers both.
const preparations = async (from = 0) => (await workerLog()).slice(from).filter(entry => entry.sent.some(message => message.kind === 'prepare-project'));
page.setDefaultTimeout(12000);
const saved = async () => {
  await page.locator('.app-shell:not([inert])').waitFor();
  await page.getByText('Saved locally', { exact: true }).waitFor();
};
const download = async (id, name) => { const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId(id).click()]), path = directory + '/' + name; await file.saveAs(path); return readFile(path); };
const projectFile = async () => JSON.parse(await download('save-project', 'current.obf.json'));
const open = async project => { await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'plot.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) }); await page.getByText('Project opened', { exact: true }).waitFor(); await saved(); };
const check = async (name, run) => { const start = Date.now(); try { await run(); results.push({ name, pass: true, ms: Date.now() - start }); console.log('PASS ' + name); } catch (error) { results.push({ name, pass: false, error: error.message }); console.error('FAIL ' + name + ': ' + error.message); await page.screenshot({ path: directory + '/failure-' + results.length + '.png' }); await page.keyboard.press('Escape'); } };
try {
  await page.goto(base); await page.getByRole('button', { name: 'New figure', exact: true }).click(); await page.getByRole('button', { name: 'Create figure', exact: true }).click(); await saved();
  await check('visible Insert plot; paste import, box, Kruskal-Wallis/Dunn/Holm, autosave and reload', async () => {
    await page.getByTestId('insert-plot').click(); const plot = page.getByRole('dialog'); await plot.getByRole('button', { name: 'Import data', exact: true }).click();
    const dialog = page.getByRole('dialog'); await dialog.getByLabel('Paste data', { exact: true }).fill('Group\tValue\nA\t1\nA\t2\nA\t3\nB\t4\nB\t5\nB\t6\nC\t7\nC\t8\nC\t9');
    await dialog.getByLabel('Dataset name', { exact: true }).fill('Browser measurements'); await dialog.getByRole('button', { name: 'Continue to plot', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Plot type', { exact: false }).selectOption('box'); await page.getByRole('dialog').getByLabel('Statistical test', { exact: false }).selectOption('kruskal-wallis');
    await page.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click(); await saved(); const project = await projectFile(); assert.equal(project.datasets.length, 1); assert.equal(project.objects[0].kind, 'plot'); assert.equal(project.objects[0].plot.result.familySize, 3); assert.equal(project.objects[0].plot.result.global.test, 'Kruskal–Wallis');
    const before = (await download('export-svg', 'box-before.svg')).toString(); await page.reload(); await page.getByTestId('workspace').waitFor(); await saved(); assert.equal((await download('export-svg', 'box-reload.svg')).toString(), before);
  });
  await check('Figures tab and portable files preserve data-backed plots', async () => {
    const before = await projectFile(); await page.getByRole('tab', { name: /^Figures/ }).click(); await page.locator('.figure-row-open').first().click(); await saved(); const after = await projectFile(); assert.deepEqual(after.datasets, before.datasets);
    await open(before); assert.equal((await projectFile()).objects[0].plot.result.fingerprint, before.objects[0].plot.result.fingerprint);
  });
  await check('replace data with missing measure opens an error frame; undo and repair work', async () => {
    await page.getByRole('tab', { name: 'Data', exact: true }).click(); await page.getByRole('button', { name: 'Replace data', exact: true }).click(); await page.getByRole('dialog').getByLabel('Paste data', { exact: true }).fill('Group\tRenamed\nA\t1\nB\t2\nC\t3'); await page.getByRole('dialog').getByRole('button', { name: 'Replace data', exact: true }).click(); await saved();
    const broken = await projectFile(); assert.equal(broken.objects[0].plot.roles.y, 'c999999'); assert.match((await download('export-svg', 'mapping-error.svg')).toString(), /mapped column/);
    await page.getByTestId('undo').click(); await saved(); assert.equal((await projectFile()).objects[0].plot.roles.y, 'c1'); await page.getByTestId('redo').click(); await saved();
    await page.getByRole('tab', { name: /^Layers/ }).click(); await page.locator('.layer-main').first().click(); await page.getByRole('tab', { name: 'Style', exact: true }).click(); await page.getByRole('complementary', { name: 'Figure inspector' }).getByRole('button', { name: 'Edit plot', exact: true }).click(); await page.getByRole('dialog').getByLabel('Y / measure', { exact: false }).selectOption('c1'); await page.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click(); await saved(); assert.equal((await projectFile()).objects[0].plot.roles.y, 'c1');
  });
  const fixture = dataFixture();
  for (const type of PLOT_TYPES) await check(type + ' native canvas, SVG, PNG and vector PDF exports at normal and high zoom', async () => {
    const spec = fixtureSpec(fixture.dataset, type), project = { ...fixture.project, objects: [plotObject(spec)] }; project.metadata.title = type + ' export'; await open(project);
    await page.getByRole('button', { name: /Fit to screen/ }).click();
    const file = await projectFile(); assert.equal(file.objects[0].kind, 'plot'); assert.equal(file.objects[0].plot.type, type); assert.equal('children' in file.objects[0], false);
    const svg = (await download('export-svg', type + '.svg')).toString(); sanitizeSvg(svg); assert.doesNotMatch(svg, /<script|<image|(?:href|src)="https?:/);
    const png = await download('export-png', type + '.png'); assert.ok(png.length > 10000); assert.equal(png.readUInt32BE(16), project.document.width * 2);
    await page.evaluate(() => { window.print = () => {}; }); await page.getByTestId('export-pdf').click(); await page.locator('#publication-print svg').waitFor({ state: 'attached' }); await page.pdf({ path: directory + '/' + type + '.pdf', printBackground: true, preferCSSPageSize: true }); const pdf = await readFile(directory + '/' + type + '.pdf'); assert.match(pdf.toString('latin1'), /^%PDF/); assert.doesNotMatch(pdf.toString('latin1'), /\/JavaScript|\/Launch|\/URI/);
    const canvasShot = async name => {
      const bounds = await page.locator('canvas.lower-canvas').boundingBox(), scale = bounds.width / project.document.width;
      await page.screenshot({ path: directory + '/' + name, clip: { x: bounds.x + 140 * scale, y: bounds.y + 110 * scale, width: 520 * scale, height: 380 * scale } });
    };
    await canvasShot(type + '-canvas.png');
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); assert.equal((await download('export-svg', type + '-zoom.svg')).toString(), svg); assert.deepEqual(await download('export-png', type + '-zoom.png'), png); await page.getByTestId('export-pdf').click(); await page.locator('#publication-print svg').waitFor({state:'attached'}); await page.pdf({path: directory + '/' + type + '-zoom.pdf',printBackground:true,preferCSSPageSize:true});
    await canvasShot(type + '-canvas-zoom.png');
  });
  await check('stored result tampering is recomputed everywhere and produces an explicit notice', async () => {
    const current = await projectFile(), spec = fixtureSpec(fixture.dataset, 'bar'); spec.analysis = { test: 'welch', pairing: 'id', comparisons: 'all', control: null, adjustment: 'holm', alpha: .05, useAdjusted: true, label: 'stars', hideNs: false }; const initial = { ...fixture.project, objects: [plotObject(spec)] }; await open(initial); const stored = await projectFile(); const comparison = stored.objects[0].plot.result.comparisons[0]; comparison.result.p = comparison.adjustedP = comparison.selectedP = 1e-100; comparison.significant = true; comparison.label = '****'; await open(stored);
    await page.getByRole('tab', { name: /^Layers/ }).click(); await page.locator('.layer-main').first().click(); await page.getByRole('tab', { name: 'Style', exact: true }).click(); await page.getByText('Statistics were recomputed from the source data.', { exact: true }).waitFor(); const after = await projectFile(); assert.ok(after.objects[0].plot.result.comparisons[0].result.p > 1e-10); assert.doesNotMatch((await download('export-svg', 'tampered-recomputed.svg')).toString(), />\*\*\*\*</); const [statisticsFile] = await Promise.all([page.waitForEvent('download'), page.getByRole('button',{name:'Download statistics (CSV)',exact:true}).click()]); await statisticsFile.saveAs(directory+'/current-statistics.csv'); const csv=await readFile(directory+'/current-statistics.csv','utf8'); assert.ok(csv.includes(String(after.objects[0].plot.result.comparisons[0].result.p))); await page.getByRole('button',{name:'Copy table',exact:true}).click(); await page.getByText('Table copied',{exact:true}).waitFor(); assert.ok((await page.evaluate(()=>navigator.clipboard.readText())).includes(String(after.objects[0].plot.result.comparisons[0].result.p))); await open(current);
  });
  await check('malformed Unicode, content hashes and excess plot budgets leave the current figure intact', async () => {
    // One more copy of the open plot than the plot element budget holds.
    const overflow = project => { const [plot] = project.objects, dataset = project.datasets.find(item => item.id === plot.plot.datasetId);
      return Math.floor(INPUT_LIMITS.plotElements / buildPlotScene(project.dataSources.find(item => item.id === dataset.sourceId), dataset, plot.plot, plot.width, plot.height).budget.elements) + 1; };
    const before = await projectFile(); for (const transform of [project => { project.dataSources[0].content += 'tampered'; }, project => { project.dataSources[0].content = '\ud800'; }, project => { project.objects = Array.from({ length: overflow(project) }, (_, index) => ({ ...structuredClone(project.objects[0]), id: 'overflow-' + index })); }]) {
      const damaged = structuredClone(before); transform(damaged); await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'damaged.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(damaged)) }); await page.getByRole('status').filter({ hasText: /fingerprint|Unicode|unsupported|budget/ }).waitFor(); assert.equal((await projectFile()).metadata.id, before.metadata.id);
    }
  });
  // Plots inside a component definition (one instance in a turned group at ×2 × 0.75, one at ×1) and
  // inside a repeat source (×0.5, three copies), prepared by the real worker at the size each is drawn.
  const shared = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0 };
  const semanticFigure = (arrangement = { kind: 'linear', count: 3, spacingX: 300, spacingY: 0 }) => {
    const project = structuredClone(fixture.project);
    project.metadata.title = 'Semantic plots'; project.document.width = 2400; project.document.height = 1600;
    project.components = [{ id: 'chart', name: 'Chart', naturalSize: { width: 520, height: 380 }, object: { ...plotObject(fixtureSpec(fixture.dataset, 'bar'), 'plot-in-definition'), x: 0, y: 0 } }];
    project.objects = [
      { ...shared, id: 'turned', name: 'turned', kind: 'group', x: 700, y: 520, width: 400, height: 300, angle: 30, scaleX: 2, scaleY: 2, children: [
        { ...shared, id: 'instance-a', name: 'instance-a', kind: 'component', x: 0, y: 0, width: 520, height: 380, scaleX: 0.75, scaleY: 0.75, componentId: 'chart', tint: null }] },
      { ...shared, id: 'instance-b', name: 'instance-b', kind: 'component', x: 1800, y: 400, width: 520, height: 380, componentId: 'chart', tint: null },
      { ...shared, id: 'row', name: 'row', kind: 'repeat', x: 1500, y: 1300, width: 860, height: 190, arrangement,
        source: { ...plotObject(fixtureSpec(fixture.dataset, 'box'), 'plot-in-repeat'), x: -300, y: 0, scaleX: 0.5, scaleY: 0.5 } },
    ];
    return project;
  };
  const expectedSizes = [['plot-in-definition', 520, 380], ['plot-in-definition', 780, 570], ['plot-in-repeat', 260, 190]];
  const sizesOf = entry => entry.received.filter(reply => reply.ok && reply.plots).at(-1).plots.map(plot => [plot.id, plot.width, plot.height])
    .sort((a, b) => a.join().localeCompare(b.join()));
  // Both passes of one real preparation: the strict project, then the same with measured text widths.
  const assertPreparation = (entry, message) => {
    assert.equal(new URL(entry.url).origin, base, message + ': the worker is the app\'s own, same origin');
    assert.match(new URL(entry.url).pathname, /dataWorker/); assert.equal(entry.type, 'module');
    const requests = entry.sent.filter(item => item.kind === 'prepare-project');
    assert.equal(requests.length, 2, message + ': two passes');
    assert.equal(requests[0].measurements, null);
    assert.ok(requests[1].measurements.length > 0, message + ': the second pass carries measurements');
    assert.equal(entry.received.filter(reply => reply.ok).length, 2, message + ': both passes answered');
    assert.deepEqual(sizesOf(entry), expectedSizes, message + ': every plot is prepared at the size it is drawn');
    return requests[1].measurements;
  };
  await check('the native worker prepares plots in definitions and repeat sources at composed sizes, with bundled-font measurements, from a served build', async () => {
    const served = createHash('sha256').update(Buffer.from(await (await page.request.get(base)).body())).digest('hex');
    assert.equal(served, createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex'), 'the page under test is the built app');
    const from = (await workerLog()).length;
    await open(semanticFigure());
    const [entry] = await preparations(from);
    assert.ok(entry, 'a native preparation worker ran');
    const measurements = assertPreparation(entry, 'open');
    const script = await page.request.get(entry.url);
    assert.equal(createHash('sha256').update(Buffer.from(await script.body())).digest('hex'),
      createHash('sha256').update(await readFile('app/dist' + new URL(entry.url).pathname)).digest('hex'), 'the worker script is the built one');
    // The widths are the browser's own measurements in the bundled face, not the 0.6 em estimate.
    assert.equal(await page.evaluate(() => document.fonts.check('16px "IBM Plex Sans"')), true);
    const sample = measurements[0];
    const family = (await projectFile()).components[0].object.plot.appearance.fontFamily;
    const measured = await page.evaluate(([text, size, family]) => { const context = document.createElement('canvas').getContext('2d'); context.font = `${size}px ${family}`; return context.measureText(text).width; }, [sample.text, sample.size, family]);
    assert.equal(sample.width, measured);
    assert.ok(measurements.some(item => Math.abs(item.width - item.text.length * item.size * 0.6) > 0.5), 'real glyph widths were measured');
    const svg = (await download('export-svg', 'semantic-plots.svg')).toString();
    sanitizeSvg(svg); assert.doesNotMatch(svg, /<symbol|<use/);
    const file = await projectFile();
    assert.deepEqual(file.objects.map(object => [object.id, object.kind]), [['turned', 'group'], ['instance-b', 'component'], ['row', 'repeat']]);
  });
  await check('a reload and previous-revision recovery each prepare the same sizes in a new native worker; the portable file reopens unchanged', async () => {
    const before = await projectFile();
    await page.reload(); await page.getByTestId('workspace').waitFor(); await saved();
    // Startup prepares every stored revision; the restored figure's own preparation is among them.
    const entries = await preparations(0);
    assert.ok(entries.some(entry => { try { assertPreparation(entry, 'reload'); return true; } catch { return false; } }),
      'the restored figure was prepared by a new native worker at the same sizes');
    await open(before);
    assert.deepEqual((await projectFile()).components, before.components);
    // A damaged current revision: the previous one is recovered and prepared by a new native worker.
    await page.evaluate(key => new Promise((resolve, reject) => {
      const request = indexedDB.open('openrender-documents');
      request.onsuccess = () => {
        const database = request.result, transaction = database.transaction('documents', 'readwrite'), store = transaction.objectStore('documents'), read = store.get(key);
        read.onsuccess = () => store.put({ ...read.result, previous: read.result.current, current: { body: { damaged: true }, mediaIds: [], dataSourceIds: [] } }, key);
        transaction.oncomplete = () => { database.close(); resolve(); };
        transaction.onerror = () => reject(transaction.error);
      };
    }), 'openrender:documents:v2');
    await page.reload();
    await page.getByText('Recovered the previous valid saved revision. Export a backup before continuing.', { exact: true }).waitFor();
    await saved();
    assert.ok((await preparations(0)).some(entry => { try { assertPreparation(entry, 'recovery'); return true; } catch { return false; } }),
      'the recovered revision was prepared at the same sizes');
    assert.deepEqual((await projectFile()).components, before.components);
  });
  await check('a plot inside an instance is edited in place: the definition changes, every instance follows, data stay linked', async () => {
    const file = await projectFile(), bounds = await page.locator('canvas.upper-canvas').boundingBox(), scale = bounds.width / file.document.width;
    const at = { x: bounds.x + 1800 * scale, y: bounds.y + 400 * scale };
    await page.mouse.dblclick(at.x, at.y); await page.locator('.isolation-breadcrumb').waitFor();
    await page.mouse.click(at.x, at.y);
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    const from = (await workerLog()).length;
    await page.getByRole('complementary', { name: 'Figure inspector' }).getByRole('button', { name: 'Edit plot', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Plot type', { exact: false }).selectOption('box');
    await page.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click(); await saved();
    for (let guard = 0; guard < 3 && await page.locator('.isolation-breadcrumb').count(); guard++) await page.keyboard.press('Escape');
    await saved();
    const after = await projectFile();
    assert.equal(after.components[0].object.plot.type, 'box', 'the definition holds the edited plot');
    assert.equal(after.components[0].object.id, 'plot-in-definition');
    assert.deepEqual(after.objects.map(object => [object.id, object.kind]), [['turned', 'group'], ['instance-b', 'component'], ['row', 'repeat']]);
    assert.equal(after.objects[0].children[0].kind, 'component');
    assert.deepEqual(after.datasets, file.datasets); assert.equal(after.components[0].object.plot.datasetId, file.datasets[0].id);
    const [entry] = await preparations(from);
    assert.ok(entry, 'the edited plot was prepared by the native worker');
    assert.deepEqual(sizesOf(entry), expectedSizes);
  });
  await check('a repeat whose copies would exceed the plot budget is refused by the worker before anything is drawn; the open figure stays', async () => {
    const before = await projectFile(), from = (await workerLog()).length;
    // The largest repeat (a 20 × 20 grid) of the box chart drawn at 260 × 190: together its copies exceed the plot element budget.
    const tooMany = semanticFigure({ kind: 'grid', rows: 20, columns: 20, spacingX: 300, spacingY: 200 });
    assert.ok(400 * buildPlotScene(fixture.source, fixture.dataset, tooMany.objects[2].source.plot, 260, 190).budget.elements > INPUT_LIMITS.plotElements);
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'too-many.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tooMany)) });
    // The open path refuses the expanded budget before anything is drawn (the strict main-thread check may
    // already refuse it before a worker is started); the open figure is unchanged.
    await page.getByRole('status').filter({ hasText: /budget/ }).waitFor();
    assert.equal((await projectFile()).metadata.id, before.metadata.id);
    assert.deepEqual((await projectFile()).objects, before.objects);
    void from;
    // The same hostile project sent directly to the built native worker (a disposable instance of the
    // app's own worker script) is refused in its first pass, with no scene.
    const url = (await workerLog()).find(entry => /dataWorker/.test(entry.url))?.url;
    assert.ok(url, 'the app\'s worker script is known');
    const reply = await page.evaluate(([url, project]) => new Promise(resolve => {
      const worker = new Worker(url, { type: 'module' });
      worker.onmessage = event => { worker.terminate(); resolve({ ok: event.data.ok, code: event.data.code ?? null, value: event.data.value ?? null }); };
      worker.onerror = () => { worker.terminate(); resolve({ ok: null, code: 'error', value: null }); };
      worker.postMessage({ kind: 'prepare-project', project });
    }), [url, tooMany]);
    assert.deepEqual(reply, { ok: false, code: 'plot_budget', value: null }, 'refused in the first pass, with no scene returned');
  });
  await check('all app, worker, artwork and font requests remain local', async () => { assert.deepEqual(external, []); assert.deepEqual(errors, []); });
} finally {
  await writeFile(directory + '/results.json', JSON.stringify({ build: createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex'), results, errors, external }, null, 2)); await browser.close();
}
console.log(`${results.filter(value => value.pass).length}/${results.length} checks passed`); if (results.some(value => !value.pass) || errors.length || external.length) process.exitCode = 1;
