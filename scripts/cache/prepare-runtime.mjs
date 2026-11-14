import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { hash, serialize, projectCatalog, validatePreviewIndex } from './runtime-data.mjs';

/** All inputs are explicit so staged releases cannot read the working catalog. */
export async function prepareRuntime({packDirectory, publicDirectory, outputDirectory = packDirectory, check = false}) {
  const manifestBytes = await readFile(resolve(packDirectory, 'library-manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  const archived = JSON.parse(await readFile(resolve(packDirectory, 'archived-approved.json')));
  const index = validatePreviewIndex(JSON.parse(await readFile(resolve(packDirectory, 'preview-index.json'))), manifest, manifestBytes);
  const seen = new Set();
  for (const pair of Object.values(index.records)) for (const preview of [pair.card, pair.detail]) {
    const relative = `${preview.format === 'svg' ? 'artwork' : 'thumbnails'}/${preview.digest}.${preview.format}`;
    if (seen.has(relative)) continue;
    seen.add(relative);
    const bytes = await readFile(resolve(publicDirectory, relative));
    if (bytes.length !== preview.bytes || hash(bytes) !== preview.digest) throw new Error('Preview bytes changed: ' + relative);
    if (preview.format === 'webp' && (bytes.toString('ascii',0,4) !== 'RIFF' || bytes.toString('ascii',8,12) !== 'WEBP')) throw new Error('Invalid WebP: ' + relative);
  }
  const {gallery, approved} = projectCatalog(manifest, archived);
  // Build-only evidence stays out of application chunks.
  const previews = Object.fromEntries(Object.entries(index.records).map(([key,pair]) => [key,
    Object.fromEntries(Object.entries(pair).map(([size,{bytes,...preview}]) => [size,preview]))]));
  const files = {'runtime-gallery.json': gallery, 'runtime-approved.json': approved, 'runtime-previews.json': previews};
  await mkdir(outputDirectory, {recursive: true});
  for (const [name,value] of Object.entries(files)) {
    const bytes = serialize(value), file = resolve(outputDirectory,name);
    if (check) {
      if (await readFile(file,'utf8') !== bytes) throw new Error('Stale runtime catalog: ' + name + '. Run npm run cache:prepare.');
    } else await writeFile(file,bytes);
  }
  return {assets: manifest.length, originals: Object.keys(index.records).length, files: Object.keys(files)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.slice(2).some(value => value !== '--check')) throw new Error('Usage: prepare-runtime.mjs [--check]');
  const root = fileURLToPath(new URL('../../',import.meta.url));
  console.log(JSON.stringify(await prepareRuntime({packDirectory: resolve(root,'app/src/assets/packs'), publicDirectory: resolve(root,'app/public-browser'), check: process.argv.includes('--check')})));
}
