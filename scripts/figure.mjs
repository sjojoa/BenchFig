// BenchFig figure CLI for people and agents. Usage:
//   node scripts/figure.mjs search <words> [--limit 10]     find library drawings
//   node scripts/figure.mjs build <recipe.json> <out.obf.json>
//   node scripts/figure.mjs validate <file.obf.json> [--journal nature|cell|general]
// Recipes are documented in .claude/skills/figure-studio/SKILL.md.
import '../tests/register-source.mjs';
import '../tests/dom-environment.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve, basename } from 'node:path';
// App modules load after the TypeScript resolver above is registered.
const { createProject, millimetresToPixels, PHYSICAL_PRESETS } = await import('../app/src/domain/project/factory.ts');
const { createScientificElement } = await import('../app/src/domain/scientific/elements.ts');
const { previewImport } = await import('../app/src/domain/data/dataset.ts');
const { defaultPlotSpec, plotSpecSchema, PLOT_TYPES } = await import('../app/src/domain/plots/spec.ts');
const { buildProjectJson } = await import('../app/src/domain/export/exporters.ts');
const { buildPlotScene } = await import('../app/src/domain/plots/scene.ts');
const { readPortableProject } = await import('../app/src/domain/project/portable.ts');
const { openBioFigureProjectSchema } = await import('../app/src/domain/project/schema.ts');
const { preflight, JOURNAL_CHECKS } = await import('../app/src/domain/export/preflight.ts');
const { seedCatalog } = await import('../app/src/assets/catalog.ts');
const { searchAssets } = await import('../app/src/domain/assets/search.ts');
const { sanitizeSvg } = await import('../app/src/domain/assets/sanitize.ts');

const root = new URL('..', import.meta.url);
const id = prefix => prefix + '-' + globalThis.crypto.randomUUID();
const fail = message => { throw new Error(message); };
const base = (name, x, y, width, height) => ({ id: id('object'), name, x, y, width, height, scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false });

export function search(query, limit = 10) {
  const filters = { query, category: '', provider: '', license: '', attribution: 'all' };
  return searchAssets(seedCatalog, filters).slice(0, limit).map(asset => ({ id: asset.id, title: asset.title, category: asset.category, license: asset.license.id, creator: asset.creator.name }));
}

function pageSize(size) {
  if (!size) return { width: 1200, height: 800 };
  if (typeof size === 'string') {
    const preset = PHYSICAL_PRESETS[size]; if (!preset) fail(`Unknown size "${size}". Use one of: ${Object.keys(PHYSICAL_PRESETS).join(', ')}, or {widthMm, heightMm}.`);
    return { width: millimetresToPixels(preset.widthMm), height: millimetresToPixels(preset.heightMm) };
  }
  if (size.widthMm) return { width: millimetresToPixels(size.widthMm), height: millimetresToPixels(size.heightMm ?? size.widthMm) };
  return { width: size.width, height: size.height };
}

function addPlot(project, item, recipeDir) {
  if (!PLOT_TYPES.includes(item.plot)) fail(`Unknown plot type "${item.plot}". Use one of: ${PLOT_TYPES.join(', ')}.`);
  const file = resolve(recipeDir, item.csv), text = readFileSync(file, 'utf8'), preview = previewImport(text);
  // Plots of the same file share one data source and dataset.
  const known = project.datasets.find(existing => existing.sourceId === preview.source.id);
  const dataset = known ?? { id: id('dataset'), name: item.dataset ?? basename(file), sourceId: preview.source.id,
    origin: { name: basename(file), mediaType: file.endsWith('.tsv') ? 'text/tab-separated-values' : 'text/csv', encoding: 'utf-8', bytes: Buffer.byteLength(text), importedAt: new Date().toISOString() },
    read: preview.read, columns: preview.table.columns };
  const key = name => { const column = dataset.columns.find(column => column.name === name); if (!column) fail(`Column "${name}" not in ${basename(file)}. Columns: ${dataset.columns.map(c => c.name).join(', ')}.`); return column.key; };
  const spec = defaultPlotSpec(dataset, item.plot);
  spec.roles = Object.fromEntries(Object.entries(item.roles ?? {}).map(([role, value]) => [role, Array.isArray(value) ? value.map(key) : key(value)]));
  if (item.layout) spec.layout = item.layout;
  for (const field of ['aggregate', 'error']) if (item[field]) spec[field] = item[field];
  spec.options = { ...spec.options, ...item.options };
  if (item.analysis) spec.analysis = { pairing: 'id', comparisons: 'all', control: null, adjustment: 'holm', alpha: 0.05, useAdjusted: true, label: 'stars', hideNs: false, ...item.analysis };
  spec.appearance = { ...spec.appearance, title: item.title ?? '', xLabel: item.xLabel ?? item.roles?.x ?? '', yLabel: item.yLabel ?? item.roles?.y ?? '', ...item.appearance };
  if (!known) { project.dataSources.push(preview.source); project.datasets.push(dataset); }
  const width = item.width ?? 520, height = item.height ?? 380, scene = buildPlotScene(preview.source, dataset, plotSpecSchema.parse(spec), width, height);
  if (scene.error) fail(`Plot "${item.title || item.plot}": ${scene.error}`);
  // As the editor's Apply does: store the computed statistics with the plot.
  const plot = plotSpecSchema.parse({ ...spec, result: scene.result });
  project.objects.push({ ...base(item.name || item.title || item.plot + ' plot', item.x, item.y, width, height), kind: 'plot', fill: '#FFFFFF', stroke: '#263238', strokeWidth: 1, plot });
}

function addArt(project, item) {
  const asset = item.id ? seedCatalog.find(asset => asset.id === item.id) : searchAssets(seedCatalog, { query: item.search, category: '', provider: '', license: '', attribution: 'all' })[0];
  if (!asset) fail(item.id ? `No library drawing with id "${item.id}".` : `No library drawing matches "${item.search}".`);
  const svg = sanitizeSvg(readFileSync(new URL('app/public-browser/artwork/' + asset.integrity.slice(7).toLowerCase() + '.svg', root), 'utf8')).svg;
  const { file, integrity, ...metadata } = asset; void file; void integrity;
  if (!project.assets.some(existing => existing.id === asset.id)) project.assets.push({ ...metadata, svg, verified: true });
  // shortcut: size comes from the viewBox, not Fabric's geometry bounds; the editor re-measures on its first save.
  const box = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  const [width, height] = box?.length === 4 && box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [100, 100];
  const scale = (item.width ?? 220) / Math.max(width, height);
  project.objects.push({ ...base(item.name ?? asset.title, item.x, item.y, width, height), scaleX: scale, scaleY: scale, kind: 'svg', assetId: asset.id, fill: null, stroke: null, strokeWidth: 0 });
  return asset;
}

function addText(project, item) {
  const fontSize = item.fontSize ?? 24;
  project.objects.push({ ...base(item.name ?? item.text.slice(0, 40), item.x, item.y, item.width ?? Math.max(fontSize, item.text.length * fontSize * 0.62), fontSize * 1.3),
    kind: 'text', text: item.text, fill: item.color ?? '#263238', stroke: null, strokeWidth: 0, fontFamily: item.fontFamily ?? 'IBM Plex Sans', fontSize, fontWeight: item.bold ? 'bold' : 'normal', textAlign: item.align ?? 'center' });
}

export function build(recipe, recipeDir = '.') {
  const project = createProject('custom', pageSize(recipe.size));
  project.metadata.title = recipe.title ?? 'Untitled figure';
  for (const [index, item] of (recipe.items ?? []).entries()) {
    for (const field of ['x', 'y']) if (typeof item[field] !== 'number') fail(`items[${index}] needs numeric ${field} (the object's centre, in page pixels).`);
    if (item.type === 'plot') addPlot(project, item, recipeDir);
    else if (item.type === 'art') addArt(project, item);
    else if (item.type === 'element') { const element = createScientificElement(item.kind, item.x, item.y, project.styles.lines), scale = item.width ? item.width / element.width : 1;
      project.objects.push({ ...element, scaleX: element.scaleX * scale, scaleY: element.scaleY * scale }); }
    else if (item.type === 'text') addText(project, item);
    else fail(`items[${index}].type must be plot, art, element or text.`);
  }
  try { return buildProjectJson(project); } // parses and validates against the app's own schema
  catch (error) {
    const issues = openBioFigureProjectSchema.safeParse(JSON.parse(JSON.stringify(project))).error?.issues ?? [];
    fail((error?.message ?? String(error)) + issues.slice(0, 8).map(issue => `\n  ${issue.path.join('.')}: ${issue.message}`).join(''));
  }
}

export function validate(contents, journal = 'general') {
  const project = readPortableProject(contents), check = JOURNAL_CHECKS[journal];
  if (!check) fail(`Unknown journal "${journal}". Use one of: ${Object.keys(JOURNAL_CHECKS).join(', ')}.`);
  return { title: project.metadata.title, page: project.document.width + ' x ' + project.document.height + ' px', objects: project.objects.length,
    unverifiedAssets: project.assets.filter(asset => !asset.verified).map(asset => asset.title), findings: preflight(project, check) };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [command, ...args] = process.argv.slice(2), flag = name => { const at = args.indexOf(name); return at < 0 ? undefined : args.splice(at, 2)[1]; };
  try {
    if (command === 'search') { const limit = Number(flag('--limit') ?? 10); console.log(JSON.stringify(search(args.join(' '), limit), null, 1)); }
    else if (command === 'build') { if (args.length !== 2) fail('build <recipe.json> <out.obf.json>'); const recipePath = resolve(args[0]); writeFileSync(args[1], build(JSON.parse(readFileSync(recipePath, 'utf8')), dirname(recipePath))); console.log(JSON.stringify(validate(readFileSync(args[1], 'utf8')), null, 1)); }
    else if (command === 'validate') { const journal = flag('--journal') ?? 'general'; if (args.length !== 1) fail('validate <file.obf.json> [--journal nature|cell|general]'); console.log(JSON.stringify(validate(readFileSync(args[0], 'utf8'), journal), null, 1)); }
    else fail('Commands: search <words> | build <recipe.json> <out.obf.json> | validate <file.obf.json> [--journal ...]');
  } catch (error) { console.error('Error: ' + (error?.message ?? String(error))); process.exit(1); }
}
