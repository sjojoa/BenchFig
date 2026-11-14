// Physical sizes, multi-row and panel export, preflight, line ends and guides against the built app (`npm start`).
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/publication';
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
const saveAs = async (download, name) => { const path = reportDirectory + '/' + name; await download.saveAs(path); return readFile(path); };
const project = async page => {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  return JSON.parse(await saveAs(await waiting, 'current.obf.json'));
};
const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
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
const pngWidth = bytes => bytes.readUInt32BE(16);
const physPerMetre = bytes => { const at = bytes.indexOf(Buffer.from('pHYs')); return at < 0 ? null : bytes.readUInt32BE(at + 4); };
// The colour of one pixel of a PNG, decoded by the browser.
const pixel = (page, bytes, x, y) => page.evaluate(async ([data, x, y]) => {
  const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
  return [...context.getImageData(x, y, 1, 1).data];
}, [bytes.toString('base64'), x, y]);

await scenario('a 183 mm journal page is 692 px and shows its exact millimetre size before creation', async page => {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByText('183 × 120 mm becomes 692 × 454 px, exactly 183.09 × 120.12 mm.', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Double column \(183 mm\)/ }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
  const file = await project(page);
  assert.deepEqual([file.document.width, file.document.height, file.document.unit, file.document.displayUnit], [692, 454, 'px', 'mm']);
});

await scenario('export rows write a 600 dpi PNG 4325 px wide with pHYs and a millimetre SVG, and the settings persist', async page => {
  await open(page, file => { file.document.width = 692; file.document.height = 454; });
  await page.keyboard.press('Control+Shift+E');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('spinbutton', { name: 'Resolution (dpi)' }).fill('600');
  await dialog.getByRole('button', { name: 'Add file' }).click();
  await dialog.getByRole('combobox', { name: 'File format' }).nth(1).selectOption('svg');
  await dialog.getByText('183.0917 × 120.1208 mm · 4325 × 2838 px').waitFor();
  const downloads = [];
  page.on('download', download => downloads.push(download));
  await dialog.getByRole('button', { name: 'Export files' }).click();
  await page.getByText('Exported 2 files', { exact: true }).waitFor();
  const png = await saveAs(downloads.find(item => item.suggestedFilename().endsWith('.png')), 'figure-600.png');
  const svg = (await saveAs(downloads.find(item => item.suggestedFilename().endsWith('.svg')), 'figure.svg')).toString('utf8');
  assert.equal(pngWidth(png), 4325);
  assert.equal(physPerMetre(png), 23622);
  assert.match(svg, /<svg[^>]* width="183\.0917mm" height="120\.1208mm" viewBox="0 0 692 454"/);
  await settled(page);
  const saved = await project(page);
  assert.deepEqual(saved.document.export.rows.map(row => [row.format, row.dpi]), [['png', 600], ['svg', 600]]);
});

await scenario('a panel export renders only that panel, excludes an overlapping neighbour and names its offenders', async page => {
  await open(page, file => {
    file.objects = [
      { ...common, id: 'panel-a', name: 'Panel A', kind: 'group', x: 200, y: 200, width: 202, height: 102, fill: null, stroke: null, strokeWidth: 0, children: [
        { ...common, id: 'blue', name: 'Blue', kind: 'rect', x: 0, y: 0, width: 200, height: 100, fill: '#0000ff', stroke: null, strokeWidth: 0 },
        { ...common, id: 'tiny', name: 'Tiny label', kind: 'text', x: 0, y: 0, width: 40, height: 8, fill: '#000000', stroke: null, strokeWidth: 0,
          text: 'n=3', fontFamily: 'IBM Plex Sans', fontSize: 6, fontWeight: 'normal', textAlign: 'left' }] },
      { ...common, id: 'red', name: 'Red neighbour', kind: 'rect', x: 150, y: 200, width: 60, height: 60, fill: '#ff0000', stroke: null, strokeWidth: 0 },
    ];
  });
  await page.keyboard.press('Control+Shift+E');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('radio', { name: 'Panels' }).check();
  await dialog.getByRole('button', { name: 'Tiny label' }).waitFor();
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export files' }).click();
  const download = await waiting;
  assert.match(download.suggestedFilename(), /-panel-a\.png$/);
  const png = await saveAs(download, 'panel.png');
  // Document point (150, 200) lies under the red neighbour and inside the panel box (from 99, 149) at 300 dpi.
  assert.deepEqual((await pixel(page, png, 160, 160)).slice(0, 3), [0, 0, 255], 'the neighbour overlapping the panel is not drawn');
  await settled(page);
  assert.deepEqual((await project(page)).objects.map(object => object.visible), [true, true], 'visibility is restored');
});

await scenario('a format 4 arrow opens as a line with an arrow end, and guides are saved but never exported', async page => {
  await open(page, file => {
    file.objects = [{ ...common, id: 'line', name: 'Arrow', kind: 'line', x: 300, y: 300, width: 180, height: 14, fill: null, stroke: '#263238', strokeWidth: 3,
      points: [-90, 0, 90, 0], ends: { start: 'none', end: 'arrow', scale: 1 }, strokeStyle: { cap: 'butt', join: 'miter', dash: [6, 4], dashOffset: 0 } }];
    file.guides = [{ id: 'guide-a', axis: 'x', position: 100 }];
  });
  await page.locator('.ruler-guide.is-x').waitFor();
  await page.keyboard.press('Control+Shift+E');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('combobox', { name: 'File format' }).selectOption('svg');
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export files' }).click();
  const svg = (await saveAs(await waiting, 'lines.svg')).toString('utf8');
  assert.ok(!/<marker|<use\b/.test(svg), 'line ends are outlines, not markers');
  assert.equal((svg.match(/stroke-dasharray: ?\d/g) ?? []).length, 1, 'only the shaft is dashed');
  assert.ok(!svg.includes('guide'), 'guides are never exported');
});

// The editor as `window.editor()`, through React's developer-tools hook installed before the app starts (as
// tests/drag-position-browser.mjs reaches it); the page is reloaded so that the hook sees the app start.
const reachable = async page => {
  await page.addInitScript(() => {
    let root = null;
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {},
      onScheduleFiberRoot() {}, onCommitFiberRoot: (_id, fiberRoot) => { root = fiberRoot; }, onPostCommitFiberRoot() {}, onCommitFiberUnmount() {} };
    window.editor = () => {
      const seen = new Set(), stack = [root?.current];
      while (stack.length) {
        const fiber = stack.pop();
        if (!fiber || seen.has(fiber)) continue;
        seen.add(fiber);
        for (let hook = fiber.memoizedState; hook && typeof hook === 'object' && 'next' in hook; hook = hook.next) {
          const value = hook.memoizedState?.current;
          if (value && typeof value.settle === 'function' && typeof value.apply === 'function' && typeof value.paste === 'function') return value;
        }
        stack.push(fiber.child, fiber.sibling);
      }
      throw new Error('The editor is not shown.');
    };
  });
  await page.reload();
};
const pngSize = bytes => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
// The largest difference of any channel of any pixel between two PNGs of the same size, decoded by the browser.
const difference = (page, left, right) => page.evaluate(async images => {
  const [first, second] = await Promise.all(images.map(async data => {
    const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  }));
  let largest = 0;
  for (let index = 0; index < first.length; index++) largest = Math.max(largest, Math.abs(first[index] - second[index]));
  return largest;
}, [left.toString('base64'), right.toString('base64')]);
// The editor's top layer (guides, readout, key outline, isolation dimming): whether Fabric still has its
// context, how many of its pixels are drawn and the opacity at document point (x, y); with the selection.
const overlay = (page, x = 0, y = 0) => page.evaluate(([x, y]) => {
  const canvas = window.editor().canvas, element = canvas.upperCanvasEl, view = canvas.viewportTransform, ratio = canvas.getRetinaScaling();
  const data = element.getContext('2d').getImageData(0, 0, element.width, element.height).data;
  let drawn = 0;
  for (let index = 3; index < data.length; index += 4) if (data[index]) drawn++;
  const at = Math.round((y * view[3] + view[5]) * ratio) * element.width + Math.round((x * view[0] + view[4]) * ratio);
  return { context: Boolean(canvas.contextTop), drawn, alpha: data[at * 4 + 3], selected: canvas.getActiveObjects().map(object => object.obfId) };
}, [x, y]);
// Fabric paints the top layer in the animation frame after a click or move: wait until no render is pending,
// the top layer has pixels and the selection is `selected`, so that `overlay` reads that frame, not the one before.
const shown = (page, selected) => page.waitForFunction(selected => {
  const canvas = window.editor().canvas, element = canvas.upperCanvasEl;
  if (canvas.nextRenderHandle) return false;
  const data = element.getContext('2d').getImageData(0, 0, element.width, element.height).data;
  let drawn = false;
  for (let index = 3; index < data.length && !drawn; index += 4) drawn = data[index] > 0;
  return drawn && JSON.stringify(canvas.getActiveObjects().map(object => object.obfId).sort()) === JSON.stringify([...selected].sort());
}, selected);
// The page-space centre of an object, at any depth.
const centre = (page, id) => page.evaluate(id => {
  const find = objects => { for (const object of objects) { if (object.obfId === id) return object; const inner = object.getObjects ? find(object.getObjects()) : null; if (inner) return inner; } return null; };
  const point = find(window.editor().canvas.getObjects()).getCenterPoint();
  return { x: point.x, y: point.y };
}, id);
// Ctrl turns snapping off, so the selected object follows the pointer by (dx, dy) document pixels.
const dragBy = async (page, file, id, dx, dy) => {
  const before = await centre(page, id), box = await page.locator('canvas.upper-canvas').boundingBox(), zoom = box.width / file.document.width;
  const from = { x: box.x + before.x * zoom, y: box.y + before.y * zoom };
  await page.keyboard.down('Control');
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(from.x + dx * zoom, from.y + dy * zoom, { steps: 8 }); await page.mouse.up();
  await page.keyboard.up('Control');
  const after = await centre(page, id);
  assert.ok(Math.abs(after.x - before.x - dx) <= 1 && Math.abs(after.y - before.y - dy) <= 1, `the drag moves ${id}: ${JSON.stringify([before, after])}`);
};
// The Export dialog's PNG of the whole figure at 96 dpi (FabricEditor.getRegionRaster), and the toolbar's PNG at
// the default 2× (FabricEditor.getPng).
const dialogPng = async page => {
  await page.keyboard.press('Control+Shift+E');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('spinbutton', { name: 'Resolution (dpi)' }).fill('96');
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export files' }).click();
  const bytes = await saveAs(await waiting, 'overlay-region.png');
  await dialog.waitFor({ state: 'detached' });
  return bytes;
};
const toolbarPng = async page => {
  const waiting = page.waitForEvent('download');
  await page.getByTestId('export-png').click();
  return saveAs(await waiting, 'overlay-figure.png');
};
// A 600 × 400 page: a panel group of two squares, and A above B on the same vertical centre line.
const overlayFigure = async page => {
  await reachable(page);
  const square = (id, x, fill) => ({ ...common, id, name: id, kind: 'rect', x, y: 0, width: 60, height: 60, fill, stroke: '#263238', strokeWidth: 2 });
  const file = await open(page, file => {
    file.document.width = 600; file.document.height = 400;
    file.objects = [
      { ...common, id: 'panel', name: 'Panel', kind: 'group', x: 150, y: 250, width: 142, height: 62, fill: null, stroke: null, strokeWidth: 0,
        children: [square('m1', -40, '#2b6cb0'), square('m2', 40, '#c53030')] },
      { ...common, id: 'a', name: 'A', kind: 'rect', x: 450, y: 100, width: 80, height: 60, fill: '#2f855a', stroke: null, strokeWidth: 0 },
      { ...common, id: 'b', name: 'B', kind: 'rect', x: 450, y: 300, width: 80, height: 60, fill: '#b7791f', stroke: null, strokeWidth: 0 },
    ];
  });
  // The reference exports, made with no overlay: the dialog's first export also stores 96 dpi in the figure.
  const reference = { region: await dialogPng(page), png: await toolbarPng(page) };
  assert.deepEqual([pngSize(reference.region), pngSize(reference.png)], [[600, 400], [1200, 800]]);
  await settled(page);
  assert.equal((await overlay(page)).drawn, 0, 'no overlay before the state under test');
  const box = await page.locator('canvas.upper-canvas').boundingBox(), zoom = box.width / file.document.width;
  return { file, reference, at: (x, y) => ({ x: box.x + x * zoom, y: box.y + y * zoom }) };
};
// An export with the overlay shown: exactly the reference's size and pixels, and afterwards the same overlay on
// the top layer, with Fabric's top context and the selection intact.
const exportsWithOverlay = async (page, reference, state, x, y) => {
  for (const [name, exported, size] of [['Export dialog PNG', dialogPng, [600, 400]], ['toolbar PNG', toolbarPng, [1200, 800]]]) {
    const bytes = await exported(page);
    assert.deepEqual(pngSize(bytes), size, name + ' size');
    const largest = await difference(page, bytes, name === 'toolbar PNG' ? reference.png : reference.region);
    assert.ok(largest <= 2, `${name} matches the export without overlay: channel difference ${largest}`);
    assert.deepEqual(await overlay(page, x, y), state, name + ': the overlay is drawn again');
  }
};

await scenario('PNG exports with a group open for editing leave out its dimming, and the group stays open and editable', async page => {
  const { file, reference, at } = await overlayFigure(page);
  await page.mouse.dblclick(at(110, 250).x, at(110, 250).y);
  await page.locator('.isolation-breadcrumb li').nth(1).waitFor();
  await page.mouse.click(at(110, 250).x, at(110, 250).y);
  // Outside the open group the top layer is dimmed (white at 0.62 opacity).
  await shown(page, ['m1']);
  const state = await overlay(page, 40, 360);
  assert.deepEqual([state.context, state.alpha > 100, state.selected], [true, true, ['m1']]);
  await exportsWithOverlay(page, reference, state, 40, 360);
  assert.equal(await page.locator('.isolation-breadcrumb li').count(), 2, 'the group stays open');
  await dragBy(page, file, 'm1', 30, -20);
});

await scenario('PNG exports with a key object set leave out its outline, and the selection keeps it', async page => {
  const { file, reference, at } = await overlayFigure(page);
  await page.mouse.click(at(450, 100).x, at(450, 100).y);
  await page.keyboard.down('Shift'); await page.mouse.click(at(450, 300).x, at(450, 300).y); await page.keyboard.up('Shift');
  await page.mouse.click(at(450, 300).x, at(450, 300).y);
  await shown(page, ['a', 'b']);
  const state = await overlay(page);
  assert.deepEqual([state.context, state.drawn > 0, [...state.selected].sort()], [true, true, ['a', 'b']]);
  await exportsWithOverlay(page, reference, state, 0, 0);
  await dragBy(page, file, 'b', 40, 25);
});

await scenario('raster exports during a drag leave out the smart guides and readout, which stay shown until release', async page => {
  const { file, reference, at } = await overlayFigure(page);
  // A is pressed, moved away and back: it rests where it was, centred over B, with guides and readout shown.
  await page.mouse.move(at(450, 100).x, at(450, 100).y); await page.mouse.down();
  await page.mouse.move(at(490, 130).x, at(490, 130).y, { steps: 8 });
  await page.mouse.move(at(450, 100).x, at(450, 100).y, { steps: 8 });
  await shown(page, ['a']);
  const state = await overlay(page);
  assert.deepEqual([state.context, state.drawn > 0, state.selected], [true, true, ['a']]);
  assert.notEqual((await page.locator('.status-readout').textContent()).trim(), '');
  // The pointer is held, so the editor's raster entries are called as the dialog and the toolbar call them.
  const exported = await page.evaluate(() => {
    const editor = window.editor();
    return { region: editor.getRegionRaster(editor.exportRegion(null), 96).toDataURL('image/png').split(',')[1], png: editor.getPng(2).split(',')[1] };
  });
  for (const name of ['region', 'png']) {
    const bytes = Buffer.from(exported[name], 'base64');
    assert.deepEqual(pngSize(bytes), pngSize(reference[name]), name + ' size');
    const largest = await difference(page, bytes, reference[name]);
    assert.ok(largest <= 2, `${name} matches the export without overlay: channel difference ${largest}`);
  }
  assert.deepEqual(await overlay(page), state, 'the guides and readout are drawn again');
  await page.mouse.up();
  await settled(page);
  assert.deepEqual((await overlay(page)).selected, ['a']);
  await dragBy(page, file, 'a', -35, 30);
});

await writeFile(reportDirectory + '/results.json', JSON.stringify(results, null, 2) + '\n');
await browser.close();
if (results.some(result => !result.pass)) process.exit(1);
