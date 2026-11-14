// Canvas pixels against the exported SVG over a named corpus, and legacy stroke compatibility, against the built app.
// Metric: box blur of radius 1, a pixel is bad when max(|ΔY|, mean|ΔRGB|·0.5) > 6; at most 0.2 % bad pixels.
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { corpus } from './fixtures/render-corpus.mjs';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/render-compare';
await mkdir(reportDirectory, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? { executablePath: process.env.OPENRENDER_BROWSER_EXECUTABLE } : {}) });
const TOLERANCE = 6, MAX_BAD = 0.002;
const results = [];

async function scenario(name, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  try { await page.goto(base); await run(page, context); results.push({ name, pass: true }); console.log('PASS ' + name); }
  catch (error) { results.push({ name, pass: false, error: error.stack ?? String(error) }); console.error('FAIL ' + name + ' ' + error.message); }
  finally { await context.close(); }
}
// Quiescent: nothing saving or failed (a restored figure shows Saved locally as idle), shell usable.
const settled = async page => { await page.waitForTimeout(800); await page.locator('.save-status.status-saved, .save-status.status-idle').waitFor(); await page.locator('.app-shell:not([inert])').waitFor(); };
async function download(page, testId, name) {
  const waiting = page.waitForEvent('download'); await page.getByTestId(testId).click();
  const file = await waiting, path = reportDirectory + '/' + name; await file.saveAs(path); return readFile(path);
}
const project = async page => JSON.parse(await download(page, 'save-project', 'current.obf.json'));
async function newFigure(page) {
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByTestId('workspace').waitFor(); await settled(page);
}
async function openFile(page, file, name) {
  await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.getByText('Project opened', { exact: true }).waitFor(); await settled(page);
}
const canvasPixels = page => page.locator('canvas.lower-canvas').evaluate(canvas => canvas.toDataURL('image/png'));

// Draws both images in a scratch page and applies the perceptual metric there.
async function compare(context, name, canvasUrl, svg) {
  const scratch = await context.newPage();
  const report = await scratch.evaluate(async ({ canvasUrl, svg, tolerance }) => {
    const load = source => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = source; });
    const [left, right] = await Promise.all([load(canvasUrl), load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))]);
    const width = left.naturalWidth, height = left.naturalHeight;
    const draw = image => { const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; const context = canvas.getContext('2d');
      context.fillStyle = '#fff'; context.fillRect(0, 0, width, height); context.drawImage(image, 0, 0, width, height); return { canvas, data: context.getImageData(0, 0, width, height).data }; };
    const a = draw(left), b = draw(right);
    const blur = data => { const out = new Float32Array(width * height * 3);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
        let sum = 0, count = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue; sum += data[(ny * width + nx) * 4 + c]; count++; }
        out[(y * width + x) * 3 + c] = sum / count;
      } return out; };
    const p = blur(a.data), q = blur(b.data);
    let bad = 0;
    for (let index = 0; index < width * height; index++) {
      const [r1, g1, b1, r2, g2, b2] = [p[index * 3], p[index * 3 + 1], p[index * 3 + 2], q[index * 3], q[index * 3 + 1], q[index * 3 + 2]];
      const luma = Math.abs(0.299 * (r1 - r2) + 0.587 * (g1 - g2) + 0.114 * (b1 - b2));
      const mean = (Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2)) / 3;
      if (Math.max(luma, mean * 0.5) > tolerance) bad++;
    }
    return { fraction: bad / (width * height), svgPng: b.canvas.toDataURL('image/png') };
  }, { canvasUrl, svg, tolerance: TOLERANCE });
  await scratch.close();
  if (report.fraction > MAX_BAD) {
    await writeFile(`${reportDirectory}/${name}-canvas.png`, Buffer.from(canvasUrl.split(',')[1], 'base64'));
    await writeFile(`${reportDirectory}/${name}-svg.png`, Buffer.from(report.svgPng.split(',')[1], 'base64'));
  }
  assert.ok(report.fraction <= MAX_BAD, `${name}: ${(report.fraction * 100).toFixed(3)} % bad pixels`);
}

// The exported SVG is drawn as an image, which cannot fetch fonts; the app's own bundled faces are
// embedded as data URLs, so text is compared in the same fonts the canvas uses rather than left out.
async function withBundledFonts(context, svg) {
  const scratch = await context.newPage();
  await scratch.goto(base);
  const faces = await scratch.evaluate(async () => {
    const rules = [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch { return []; } })
      .filter(rule => rule instanceof CSSFontFaceRule);
    const out = [];
    for (const rule of rules) {
      const match = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue('src'));
      if (!match) continue;
      const response = await fetch(new URL(match[1], document.baseURI));
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
      // Each face keeps its unicode-range, so the SVG uses exactly the face the app draws each character
      // with (a family is split into script subsets; without the ranges the last subset would win).
      const range = rule.style.getPropertyValue('unicode-range');
      out.push(`@font-face{font-family:${rule.style.getPropertyValue('font-family')};font-style:${rule.style.getPropertyValue('font-style') || 'normal'};` +
        `font-weight:${rule.style.getPropertyValue('font-weight') || '400'};${range ? `unicode-range:${range};` : ''}src:url(data:font/woff2;base64,${btoa(binary)})}`);
    }
    return out.join('');
  });
  await scratch.close();
  return faces ? svg.replace(/(<svg\b[^>]*>)/, `$1<style>${faces}</style>`) : svg;
}

try {
  for (const [name, build] of corpus)
    await scenario('canvas matches the exported SVG: ' + name, async (page, context) => {
      if (typeof build === 'function') {
        await newFigure(page);
        await openFile(page, await build(await project(page)), name + '.obf.json');
      } else {
        await page.getByRole('button', { name: 'New figure', exact: true }).click();
        // The template cards of the New figure dialog (Home lists the same templates behind it).
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('tab', { name: /Use a template/ }).click();
        await dialog.getByRole('button', { name: new RegExp('^' + build.template) }).click();
        await dialog.waitFor({ state: 'detached' });
        await page.getByTestId('workspace').waitFor(); await settled(page);
      }
      const svg = (await download(page, 'export-svg', name + '.svg')).toString();
      // Instances and repeats are exported expanded, never as symbol or use references.
      assert.ok(!/<(symbol|use)\b/.test(svg), name + ': no symbol or use in the export');
      await compare(context, name, await canvasPixels(page), await withBundledFonts(context, svg));
    });

  await scenario('legacy arrows open as lines with arrow ends and keep their saved placement', async page => {
    await newFigure(page);
    const legacy = await corpus.find(([name]) => name === 'legacy-arrows')[1](await project(page));
    await openFile(page, legacy, 'legacy-arrows.obf.json');
    const saved = await project(page);
    assert.equal(saved.formatVersion, '6.0.0');
    const lines = [...saved.objects.filter(object => object.kind === 'line'), ...saved.objects.find(object => object.kind === 'group').children];
    assert.equal(lines.length, 4);
    for (const line of lines) {
      assert.deepEqual(line.ends, { start: 'none', end: 'arrow', scale: 1 });
      assert.deepEqual(line.points, [-91, 0, 92, 0]);
    }
    assert.deepEqual(saved.objects.map(object => [object.x, object.y, object.scaleX, object.scaleY, object.angle]),
      legacy.objects.map(object => [object.x, object.y, object.scaleX, object.scaleY, object.angle]));
  });

  await scenario('legacy scaled strokes keep their rendering through open, cancel, undo, redo and reopen; uniform legacy bakes exactly', async page => {
    await newFigure(page);
    const template = await project(page);
    const child = (id) => ({ id, name: id, kind: 'rect', x: 0, y: 0, width: 60, height: 40, scaleX: 1, scaleY: 1, angle: 0, opacity: 1,
      visible: true, locked: false, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2 });
    const group = (id, x, scaleX, scaleY) => ({ id, name: id, kind: 'group', x, y: 500, width: 62, height: 42, scaleX, scaleY, angle: 0, opacity: 1,
      visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0, children: [child(id + '-child')] });
    const fixture = { ...template, objects: [
      { ...child('native-2x1'), x: 200, y: 200, scaleX: 2, scaleY: 1 },
      { ...child('uniform-2x2'), x: 600, y: 200, scaleX: 2, scaleY: 2 },
      group('group-2x2', 300, 2, 2), group('group-2x1', 700, 2, 1),
    ] };
    await openFile(page, fixture, 'legacy.obf.json');
    const opened = await canvasPixels(page);
    const reopen = async () => openFile(page, await project(page), 'legacy-reopen.obf.json');
    await reopen();
    assert.equal(await canvasPixels(page), opened, 'open, save and reopen render identically');
    assert.deepEqual((await project(page)).objects, fixture.objects.map(object => ({ ...object })), 'nothing is baked on open');
    const select = async () => {
      await page.getByRole('tab', { name: /^Layers/ }).click();
      await page.getByRole('button', { name: 'native-2x1 rect', exact: true }).click();
      await page.getByRole('tab', { name: 'Style', exact: true }).click();
    };
    await select();
    // The canvas draws the selection's frame and handles with the figure: the cancelled resize is compared
    // with the same object selected before it, and then, deselected, with the figure as opened.
    const selected = await canvasPixels(page), unchanged = await project(page);
    const width = page.getByLabel('W', { exact: true });
    await width.fill('300');
    assert.notEqual(await canvasPixels(page), selected, 'the typed width previews');
    await width.press('Escape');
    await page.waitForTimeout(800);
    assert.equal(await canvasPixels(page), selected, 'a cancelled resize restores the pixels');
    const cancelled = await project(page);
    assert.deepEqual([cancelled.objects, cancelled.metadata.updatedAt], [unchanged.objects, unchanged.metadata.updatedAt], 'nothing is saved by a cancelled resize');
    assert.equal(await page.getByTestId('undo').isEnabled(), false, 'and nothing is recorded');
    const corner = await page.locator('canvas.upper-canvas').boundingBox();
    await page.mouse.click(corner.x + 5, corner.y + 5); await page.waitForTimeout(300);
    assert.equal(await canvasPixels(page), opened, 'deselected, the figure renders exactly as opened');
    await select();
    await width.fill('300'); await width.press('Enter'); await settled(page);
    const resized = (await project(page)).objects.find(object => object.id === 'native-2x1');
    assert.notEqual(resized.scaleX, 2);
    assert.equal(resized.strokeWidth, 2, 'an anisotropic legacy object keeps its stroke semantics');
    const after = await canvasPixels(page);
    // Undo and redo also restore the selection of each state, so each is compared with that same selection.
    await page.getByTestId('undo').click(); await settled(page);
    assert.equal(await canvasPixels(page), selected, 'undo restores the legacy rendering');
    await page.getByTestId('redo').click(); await settled(page);
    assert.equal(await canvasPixels(page), after, 'redo restores the resize');
    // A reopened file starts with nothing selected: compared with the resized figure deselected.
    await page.mouse.click(corner.x + 5, corner.y + 5); await page.waitForTimeout(300);
    const plain = await canvasPixels(page);
    await reopen();
    assert.equal(await canvasPixels(page), plain, 'reopen renders the resize identically');
    await page.getByRole('tab', { name: /^Layers/ }).click();
    await page.getByRole('button', { name: 'uniform-2x2 rect', exact: true }).click();
    await page.getByRole('tab', { name: 'Style', exact: true }).click();
    const before = await canvasPixels(page);
    // One step up and back down within one focus: the net size is unchanged and only the bake remains.
    await width.focus(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowDown'); await width.press('Enter'); await settled(page);
    const baked = (await project(page)).objects.find(object => object.id === 'uniform-2x2');
    assert.deepEqual([baked.scaleX, baked.scaleY, baked.strokeWidth], [1, 1, 4], 'the uniform legacy scale is baked');
    assert.ok(Math.abs(baked.width - 120) < 1e-6 && Math.abs(baked.height - 80) < 1e-6, JSON.stringify(baked));
    assert.equal(await canvasPixels(page), before, 'baking keeps the rendered stroke');
    for (const id of ['group-2x2', 'group-2x1']) assert.deepEqual((await project(page)).objects.find(object => object.id === id), fixture.objects.find(object => object.id === id));
  });
} finally {
  await writeFile('reports/render-compare-browser.json', JSON.stringify({ version: browser.version(), tolerance: TOLERANCE, maxBad: MAX_BAD, results }, null, 2) + '\n');
  await browser.close();
}
if (results.some(result => !result.pass)) process.exitCode = 1;
