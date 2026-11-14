import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium, webkit } from '../app/node_modules/playwright/index.mjs';
import { JSDOM } from 'jsdom';
import product from '../product.json' with { type: 'json' };
import { pageMetadata, publishedPages } from '../scripts/seo.mjs';

const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 46187);
const origin = process.env.DRAWPLOTIA_SEO_ORIGIN ?? product.siteOrigin;
const engine = process.env.OPENRENDER_BROWSER ?? 'chromium';
if (!['chromium', 'webkit'].includes(engine) || ![product.siteOrigin, product.legacySiteOrigin].includes(origin)) throw new Error('Invalid test target.');
const directory = `reports/rebrand/${engine}`;
await mkdir(directory, { recursive: true });
const browser = await ({ chromium, webkit }[engine]).launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage(), errors = [], images = [];
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => { if (/\/(artwork|thumbnails)\//.test(request.url())) images.push(request.url()); });
try {
  for (const entry of publishedPages) {
    const response = await context.request.get(base + entry.path);
    assert.equal(response.status(), 200);
    assert.equal(response.headers()['cache-control'], 'no-cache');
    const document = new JSDOM(await response.text()).window.document;
    const expected = pageMetadata(entry.locale, { ...entry, origin });
    assert.equal(document.documentElement.lang, entry.locale);
    assert.equal(document.querySelectorAll('link[hreflang]').length,10);
    assert.equal(document.title, expected.title);
    assert.equal(document.querySelector('link[rel=canonical]').href, expected.url);
    assert.equal(document.querySelector('meta[name=description]').content, expected.description);
    assert.equal(document.querySelector('meta[name=keywords]').content, expected.keywords);
    assert.equal(document.querySelector('meta[property="og:description"]').content, expected.description);
    assert.equal(document.querySelector('meta[name="twitter:description"]').content, expected.description);
  }
  const robots = await context.request.get(base + '/robots.txt');
  assert.equal(robots.status(), 200); assert.match(await robots.text(), new RegExp(`Sitemap: ${origin}/sitemap.xml`));
  const sitemap = await context.request.get(base + '/sitemap.xml');
  assert.equal(sitemap.status(), 200); assert.match(sitemap.headers()['content-type'], /application\/xml/);
  const xml = new JSDOM(await sitemap.text(), { contentType: 'application/xml' }).window.document;
  assert.deepEqual([...xml.querySelectorAll('loc')].map(node => node.textContent), publishedPages.map(entry => origin + entry.path));
  for (const path of ['/xx/', '/missing.js']) {
    const response = await context.request.get(base + path);
    assert.equal(response.status(), 404); assert.equal(response.headers()['cache-control'], 'no-store');
  }
  await page.goto(base);
  await page.getByRole('heading', { name: 'Create an editable scientific figure' }).waitFor();
  assert.equal(await page.locator('.brand-mark').getAttribute('aria-label'), 'DrawPlotia');
  assert.deepEqual(images, []);
  await page.screenshot({ path: directory + '/home.png', fullPage: true });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await page.getByRole('heading', { name: 'DrawPlotia 0.1.0', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Back to DrawPlotia', exact: true }).click();
  await page.getByRole('button', { name: 'New figure', exact: true }).click();
  await page.getByRole('button', { name: 'Create figure', exact: true }).click();
  await page.getByText('Saved locally', { exact: true }).waitFor();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const file = await downloading;
  assert(file.suggestedFilename().endsWith('.obf.json'));
  await file.saveAs(directory + '/new-project.obf.json');
  const project = JSON.parse(await readFile(directory + '/new-project.obf.json'));
  assert.equal(project.metadata.applicationVersion, 'DrawPlotia 0.1.0');
  assert.equal(project.formatVersion, '6.0.0');
  assert.deepEqual(images, []);
  await page.reload();
  await page.getByRole('button', { name: 'DrawPlotia Home', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  const buildIdentifier = createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex');
  await writeFile(directory + '/report.json', JSON.stringify({ engine, buildIdentifier, origin, rawHtmlSeo: true, robotsAndSitemap: true, missingRoutes404: true, brandingAndPortableProject: true, reload: true, imagesBeforeOpeningSection: images.length, errors }, null, 2) + '\n');
  console.log(JSON.stringify({ engine, passed: true, buildIdentifier }));
} finally { await browser.close(); }
