// Performance baselines on a seeded 2,000-object figure against the built app. It records p50 and p95 of
// drag, zoom, undo, save and export, warns (never fails) when a timing exceeds 1.5× a recorded baseline,
// and skips on a busy machine. No performance claim is made without a recorded baseline.
const { chromium } = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { xorshift } from './data-helpers.mjs';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const reportDirectory = 'reports/perf';
const baselinePath = reportDirectory + '/baseline.json';
await mkdir(reportDirectory, { recursive: true });

// A fixed CPU workload, timed repeatedly: a high spread means other work competes for the machine.
function busy() {
  const samples = [];
  for (let round = 0; round < 7; round++) {
    const started = performance.now(); let value = 0;
    for (let index = 0; index < 2_000_000; index++) value = (value * 31 + index) % 1_000_003;
    samples.push(performance.now() - started + value * 0);
  }
  samples.sort((left, right) => left - right);
  return samples.at(-1) / samples[0] > 2.5;
}
if (busy()) { console.warn('SKIP the machine is busy; timings would not be comparable.'); process.exit(0); }

const percentile = (values, fraction) => [...values].sort((left, right) => left - right)[Math.min(values.length - 1, Math.floor(values.length * fraction))];
const browser = await chromium.launch({ headless: true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? { executablePath: process.env.OPENRENDER_BROWSER_EXECUTABLE } : {}) });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
page.setDefaultTimeout(60000);
const timings = {};
const settled = async () => { await page.waitForTimeout(500); await page.locator('.save-status.status-saved').waitFor(); };
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function measure(name, runs, action) {
  timings[name] = [];
  for (let run = 0; run < runs; run++) { const started = performance.now(); await action(run); timings[name].push(performance.now() - started); }
}
async function download(testId) {
  const waiting = page.waitForEvent('download'); await page.getByTestId(testId).click(); return (await waiting).path();
}

try {
  await page.goto(base);
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByTestId('workspace').waitFor(); await settled();
  const template = JSON.parse(await readFile(await download('save-project'), 'utf8'));
  const random = xorshift(2000);
  const kinds = ['rect', 'ellipse', 'text'];
  template.objects = Array.from({ length: 2000 }, (_, index) => {
    const kind = kinds[index % 3];
    const object = { id: 'perf-' + index, name: kind + ' ' + index, kind, x: random.int(20, template.document.width - 20), y: random.int(20, template.document.height - 20),
      width: random.int(8, 40), height: random.int(8, 40), scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false,
      fill: '#dff4f5', stroke: '#066f79', strokeWidth: 1 };
    return kind === 'text' ? { ...object, text: 'T' + index, fontFamily: 'IBM Plex Sans', fontSize: 10, fontWeight: 'normal', textAlign: 'left', stroke: null, strokeWidth: 0 } : object;
  });
  const opened = performance.now();
  await page.locator('input[type=file][accept*=".obf"]').setInputFiles({ name: 'perf.obf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(template)) });
  await page.getByText('Project opened', { exact: true }).waitFor(); await settled();
  timings.open = [performance.now() - opened];
  const box = await page.locator('canvas.upper-canvas').boundingBox();
  const zoom = box.width / template.document.width, target = template.objects[0];
  let x = box.x + target.x * zoom, y = box.y + target.y * zoom;
  await measure('drag', 10, async () => {
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 30, y + 10, { steps: 8 }); await page.mouse.up();
    x += 30; y += 10; await frame();
  });
  await measure('zoom', 10, async run => { await page.locator('.zoom-controls').getByRole('button', { name: run % 2 ? 'Zoom out' : 'Zoom in', exact: true }).click(); await frame(); });
  await settled();
  await measure('undo', 5, async () => { await page.getByTestId('undo').click(); await settled(); });
  await measure('save', 5, async () => { await download('save-project'); });
  await measure('export', 5, async () => { await download('export-svg'); });
} finally {
  await browser.close();
}

const summary = Object.fromEntries(Object.entries(timings).map(([name, values]) => [name, { p50: percentile(values, 0.5), p95: percentile(values, 0.95), runs: values.length }]));
let baseline = null;
try { baseline = JSON.parse(await readFile(baselinePath, 'utf8')); } catch { baseline = null; }
if (!baseline) {
  await writeFile(reportDirectory + '/baseline-candidate.json', JSON.stringify(summary, null, 2) + '\n');
  console.warn(`WARN no baseline at ${baselinePath}; recorded a candidate. Review it before treating any timing as a budget.`);
} else for (const [name, values] of Object.entries(summary)) {
  const reference = baseline[name];
  if (reference && values.p95 > reference.p95 * 1.5) console.warn(`WARN ${name} p95 ${values.p95.toFixed(1)} ms exceeds 1.5× the baseline ${reference.p95.toFixed(1)} ms`);
}
await writeFile(reportDirectory + '/latest.json', JSON.stringify({ objects: 2000, summary }, null, 2) + '\n');
console.log(JSON.stringify(summary));
