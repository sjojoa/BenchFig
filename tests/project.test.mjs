import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { migrateProject } from '../app/src/domain/project/migrations.ts';
import { createTemplateProject, FIGURE_TEMPLATES } from '../app/src/domain/templates/templates.ts';
import { checkPublication } from '../app/src/domain/licensing/attribution.ts';
import { buildProjectJson, buildSvgExport, safeFileStem } from '../app/src/domain/export/exporters.ts';
import { planProjectPatch } from '../app/src/editor/projectPatch.ts';
import { readFileSync } from 'node:fs';
import pack from '../app/src/assets/packs/local-cc0.json' with {type:'json'};
import { INPUT_LIMITS } from '../app/src/domain/security/input.ts';
import { sanitizeSvg } from '../app/src/domain/assets/sanitize.ts';

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L10 10"/></svg>';
test('Fabric exports namespace repeated paint IDs by object scope without accepting duplicate private imports',()=>{
  const shape=color=>'<g id="path"><defs><linearGradient id="paint"><stop offset="0" stop-color="'+color+'"/></linearGradient></defs><path id="path" d="M0 0L10 10" fill="url(#paint)"/></g>';
  const raw='<svg xmlns="http://www.w3.org/2000/svg">'+shape('red')+shape('blue')+'</svg>';
  const output=buildSvgExport(raw,createProject());
  const doc=new DOMParser().parseFromString(output,'image/svg+xml');
  const ids=[...doc.querySelectorAll('[id]')].map(el=>el.id);assert.equal(new Set(ids).size,ids.length);
  const paths=[...doc.querySelectorAll('path')];
  assert.deepEqual(paths.map(el=>doc.getElementById(el.getAttribute('fill').slice(5,-1)).querySelector('stop').getAttribute('stop-color')),['red','blue']);
  const privateProject=createProject();privateProject.assets=[{...pack[0],svg:raw}];
  delete privateProject.assets[0].file;delete privateProject.assets[0].integrity;delete privateProject.assets[0].evidence;
  assert.throws(()=>parseProject(privateProject),/duplicate identifiers/);
  assert.throws(()=>buildSvgExport('<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="paint"/><linearGradient id="paint"/></defs><path d="M0 0L1 1" fill="url(#paint)"/></svg>',createProject()),/ambiguous/);
});
test('real Fabric SVG declaration and text styles produce a safe standalone export',()=>{
  const raw=readFileSync(new URL('./fixtures/fabric-export.svg',import.meta.url),'utf8');
  const accepted=buildSvgExport(raw,createProject());
  assert.match(accepted,/Scientific label/);assert.match(accepted,/<metadata/);
  assert.doesNotMatch(accepted,/<!DOCTYPE|<\?xml|<script/);
});
test('figure exports larger than an imported SVG pass within the export limits; larger ones are refused',()=>{
  // 10,001 drawn paths of 21 commands each: more elements, UTF-8 bytes and path commands than an imported SVG may hold.
  // Grouped by 100, since jsdom walks a very long child list in quadratic time.
  const path='<path d="M0 0'+Array.from({length:20},(_,i)=>` L${i}.5 ${i}.5`).join('')+'" fill="#0072B2"/>';
  const figure='<svg xmlns="http://www.w3.org/2000/svg" width="520" height="380">'+('<g>'+path.repeat(100)+'</g>').repeat(100)+path+'</svg>';
  assert.ok(Buffer.byteLength(figure)>INPUT_LIMITS.svgBytes);
  const output=buildSvgExport(figure,createProject());
  assert.equal((output.match(/<path\b/g)??[]).length,10_001);assert.match(output,/openbiofigure-metadata/);
  const root=body=>'<svg xmlns="http://www.w3.org/2000/svg">'+body+'</svg>';
  // Six paths at the per-path maximum: more whole-document commands than imported SVG (100,000) or the figure budget (500,000).
  assert.ok(6*INPUT_LIMITS.pathCommands>INPUT_LIMITS.documentPathCommands);
  assert.equal(buildSvgExport(root(('<path d="M0 0'+' L1 1'.repeat(INPUT_LIMITS.pathCommands-1)+'"/>').repeat(6)),createProject()).match(/<path\b/g).length,6);
  assert.throws(()=>buildSvgExport(root('<rect/>'.repeat(INPUT_LIMITS.exportSvgElements)),createProject()),/element count/);
});
test('accepted figures beyond the per-document rules of imported SVG export; imported SVG still refuses them',()=>{
  const root=body=>'<svg xmlns="http://www.w3.org/2000/svg" width="520" height="380">'+body+'</svg>';
  const cases={
    // An artwork with 600,000 text characters, placed twice.
    text:[root(('<g><text x="1" y="10">'+'a'.repeat(600_000)+'</text></g>').repeat(2)),/text exceeds/],
    // An object at x = 20,000, which Fabric writes as a translation.
    transform:[root('<g transform="matrix(1 0 0 1 20000 100)"><rect width="50" height="50"/></g>'),/transform exceeds/],
    // The deepest semantic nesting: Fabric writes 3 levels plus 2 for every group level (measured).
    depth:[root('<g>'.repeat(2*INPUT_LIMITS.jsonDepth+1)+'<rect width="5" height="5"/>'+'</g>'.repeat(2*INPUT_LIMITS.jsonDepth+1)),/nesting/],
    // The project allows a 128-character font family; Fabric writes it as is.
    fontFamily:[root('<text x="1" y="10" font-family="'+'F'.repeat(128)+'">Label</text>'),/active, external or unsupported/],
    // Fabric turns each arc into as many as four curves, so a path can carry more commands than it was imported with.
    pathCommands:[root('<path d="M0 0'+' L1 1'.repeat(INPUT_LIMITS.pathCommands+1)+'"/>'),/path commands exceed/],
    // Fabric writes relative path steps as absolute coordinates, which can pass the imported coordinate range.
    coordinate:[root('<path d="M0 0 L'+(INPUT_LIMITS.coordinate*2)+' 1"/>'),/geometry budget/],
  };
  for(const [name,[svg,refused]] of Object.entries(cases)){
    assert.throws(()=>sanitizeSvg(svg),refused,name);
    assert.match(buildSvgExport(svg,createProject()),/openbiofigure-metadata/,name);
  }
});
test('figure exports whose clipping copies pass the import ceilings export within the export limits, and larger copies are refused',()=>{
  // One clip of `size` drawables, referenced by `references` rectangles in groups of 100: each reference costs Fabric
  // a copy of every clip drawable (plus their group).
  const reference='<rect width="10" height="10" clip-path="url(#clip)"/>';
  const clipped=(drawable,size,references)=>'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><clipPath id="clip">'+drawable.repeat(size)+'</clipPath></defs>'+
    ('<g>'+reference.repeat(100)+'</g>').repeat(Math.floor(references/100))+'<g>'+reference.repeat(references%100)+'</g></svg>';
  const vectorLimit=error=>error.code==='vector_limit'&&error.message==='Expanded artwork exceeds the project vector budget.';
  // Elements: 300 references x 1,001 copies pass the previous 250,000 export ceiling; 2,000 x 1,001 pass the export limit.
  const rect='<rect width="10" height="10"/>';
  assert.ok(300*1_001>250_000);assert.equal((buildSvgExport(clipped(rect,1_000,300),createProject()).match(/clip-path=/g)??[]).length,300);
  assert.ok(2_000*1_001>INPUT_LIMITS.exportSvgElements);assert.throws(()=>buildSvgExport(clipped(rect,1_000,2_000),createProject()),vectorLimit);
  // Path commands: one clip path at the per-path maximum, counted once in the document and once per reference.
  const path='<path d="M0 0'+' L1 1'.repeat(INPUT_LIMITS.pathCommands-1)+'"/>',expanded=references=>INPUT_LIMITS.pathCommands*(1+references);
  assert.ok(expanded(49)>INPUT_LIMITS.documentPathCommands&&expanded(49)<=INPUT_LIMITS.exportPathCommands);assert.doesNotThrow(()=>buildSvgExport(clipped(path,1,49),createProject()));
  assert.ok(expanded(50)>INPUT_LIMITS.exportPathCommands);assert.throws(()=>buildSvgExport(clipped(path,1,50),createProject()),vectorLimit);
});
test('approved artwork binds accepted bytes and provenance rather than a document flag',()=>{
  const {file,integrity,evidence,...approved}=pack[0];
  const project=createProject();project.assets=[{...approved,verified:false}];
  assert.equal(parseProject(project).assets[0].verified,true);
  const changed=structuredClone(project);changed.assets[0].creator.name='Forged creator';
  assert.equal(parseProject(changed).assets[0].verified,false);
  const changedArt=structuredClone(project);changedArt.assets[0].svg=svg;
  assert.equal(parseProject(changedArt).assets[0].verified,false);
});
const asset = () => ({
  id: 'private-asset', title: 'Private drawing', description: 'Schematic', keywords: ['cell'], category: 'Cells',
  source: { provider: 'Private import', sourceUrl: 'https://example.org/source', assetUrl: null, retrievedAt: '2026-10-07' },
  creator: { name: 'Researcher', url: null },
  license: { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true },
  attribution: { text: 'Private drawing by Researcher', modified: false, modificationNotes: null }, svg, verified: true,
});
const shape = (id = 'shape-a') => ({
  id, name: 'Shape', kind: 'rect', x: 10, y: 10, width: 20, height: 20, scaleX: 1, scaleY: 1, angle: 0,
  opacity: 1, visible: true, locked: false, fill: '#ffffff', stroke: '#263238', strokeWidth: 1,
});
test('all inherited editable templates survive strict parsing and portable round trips', () => {
  for (const template of FIGURE_TEMPLATES) {
    const project = createTemplateProject(template.id);
    assert.deepEqual(parseProject(JSON.parse(buildProjectJson(project))), project);
  }
});
test('unknown fields at every model boundary and future versions are rejected', () => {
  for (const location of ['root', 'metadata', 'document', 'settings', 'grid', 'object', 'asset', 'creator', 'license', 'source', 'attribution']) {
    const project = createProject(); project.objects = [shape()]; project.assets = [asset()];
    const targets = { root: project, metadata: project.metadata, document: project.document,
      settings: project.settings, grid: project.settings.grid, object: project.objects[0], asset: project.assets[0],
      creator: project.assets[0].creator, license: project.assets[0].license, source: project.assets[0].source, attribution: project.assets[0].attribution };
    targets[location].executable = 'untrusted';
    assert.throws(() => parseProject(project), /structure/);
  }
  assert.throws(() => migrateProject({ ...createProject(), formatVersion: '99.0.0' }), /unsupported/);
});
test('nested duplicate IDs, duplicate assets and missing asset references fail', () => {
  for (const objects of [
    [shape(), { ...shape('group'), kind: 'group', children: [shape()] }],
    [{ ...shape(), kind: 'svg', assetId: 'missing-asset' }],
  ]) { const project = createProject(); project.objects = objects; assert.throws(() => parseProject(project)); }
  const project = createProject(); project.assets = [asset(), asset()];
  assert.throws(() => parseProject(project), /unique/);
});
test('disclosed asset modifications are notes, not licensing warnings', () => {
  const project = createProject(); project.metadata.title = 'Membrane transport';
  project.assets = [{ ...asset(), attribution: { text: 'Private drawing by Researcher', modified: true, modificationNotes: 'Normalized' } }];
  project.objects = [{ ...shape(), kind: 'svg', assetId: 'private-asset' }];
  assert.deepEqual(checkPublication(project).warnings, []);
  assert.equal(checkPublication(project).notes.length, 2);
});
test('recovery and migration revalidate SVG and downgrade forged catalogue status', () => {
  const project = createProject(); project.assets = [asset()];
  project.objects = [{ ...shape(), kind: 'svg', assetId: 'private-asset' }];
  const before = structuredClone(project);
  const accepted = migrateProject(project);
  assert.equal(accepted.assets[0].verified, false);
  assert.equal(checkPublication(accepted).ready, false);
  assert.deepEqual(project, before);
  for (const hostile of [
    '<svg xmlns="http://www.w3.org/2000/svg"><script>steal()</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://tracker.invalid"/></svg>',
  ]) { const next = structuredClone(project); next.assets[0].svg = hostile; assert.throws(() => migrateProject(next)); }
  const legacy = migrateProject({ formatVersion: '0.1.0', title: 'Legacy', document: { width: 900, height: 600 } });
  assert.equal(legacy.document.width, 900);
  assert.throws(() => migrateProject({ formatVersion: 0, fetchUrl: 'https://tracker.invalid' }), /unsupported/);
});
test('extreme numeric transforms, paint URLs and unsafe provenance links fail', () => {
  for (const values of [{ x: Infinity }, { scaleX: 1e12 }, { width: 1e12 }, { fill: 'url(https://tracker.invalid)' }]) {
    const project = createProject(); project.objects = [{ ...shape(), ...values }];
    assert.throws(() => parseProject(project));
  }
  const project = createProject(); project.assets = [asset()]; project.assets[0].source.sourceUrl = 'javascript:steal()';
  assert.throws(() => parseProject(project));
});

test('embedded SVG normalization records modifications and remains idempotent', () => {
  const project = createProject(); project.assets = [asset()];
  project.assets[0].svg = '<svg xmlns="http://www.w3.org/2000/svg"><!-- original comment --><path d="M0 0L10 10"/></svg>';
  const original = structuredClone(project);
  const accepted = parseProject(project);
  assert.equal(accepted.assets[0].attribution.modified, true);
  assert.match(accepted.assets[0].attribution.modificationNotes, /comments/);
  assert.deepEqual(parseProject(accepted), accepted);
  assert.deepEqual(project, original);
});
test('repeated SVG instances are charged for expanded geometry', () => {
  const project = createProject(); project.assets = [asset()];
  project.assets[0].svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 ' + 'L1 1 '.repeat(1000) + '"/></svg>';
  project.objects = Array.from({length: 500}, (_, i) => ({ ...shape('svg-' + i), kind: 'svg', assetId: 'private-asset' }));
  assert.throws(() => parseProject(project), /vector budget/);
});
test('patch-applied undo updates common fields in place and reloads for every other difference', () => {
  const project = createProject(); project.assets = [asset()];
  project.objects = [shape('rect-a'), { ...shape('svg-a'), kind: 'svg', assetId: 'private-asset', fill: null, stroke: null },
    { ...shape('text-a'), kind: 'text', text: 'Receptor', fontFamily: 'IBM Plex Sans', fontSize: 20, fontWeight: 'normal', textAlign: 'left' },
    { ...shape('link-a'), kind: 'connector', fill: null, points: [-10, 0, 10, 0], start: { objectId: 'rect-a', site: 'right' }, end: null, routing: 'straight' }];
  const current = parseProject(project);
  const edit = change => { const next = structuredClone(current); change(next); return planProjectPatch(current, parseProject(next)); };
  assert.deepEqual(planProjectPatch(current, structuredClone(current)), []);
  // Moves, resizes by scale, rotation, opacity, visibility, lock, names, the title, the grid and the
  // background need no rebuild.
  assert.deepEqual(edit(next => {
    next.objects[0].x += 12; next.objects[0].fill = '#bc416e'; next.objects[1].scaleX = 2; next.objects[1].opacity = 0.4;
    next.objects[2].angle = 30; next.objects[2].name = 'Ligand'; next.objects[3].points = [-20, 5, 20, -5]; next.objects[3].x += 3;
    next.metadata.title = 'Moved'; next.settings.grid.enabled = !next.settings.grid.enabled; next.document.background = '#fafafa';
  }), [0, 1, 2, 3]);
  // Field order differs between serialized and parsed objects and is not a difference.
  assert.deepEqual(edit(next => { next.objects[0] = Object.fromEntries(Object.entries(next.objects[0]).reverse()); }), []);
  for (const [name, change] of Object.entries({
    'drawing paint': next => { next.objects[1].fill = '#bc416e'; },
    'provenance': next => { next.assets[0].attribution.modified = true; next.assets[0].attribution.modificationNotes = 'Recoloured'; },
    'text content': next => { next.objects[2].text = 'Ligand'; },
    'font': next => { next.objects[2].fontSize = 30; },
    'intrinsic width': next => { next.objects[0].width = 99; },
    'stacking order': next => { next.objects.reverse(); },
    'added object': next => { next.objects.push(shape('rect-b')); },
    'removed object': next => { next.objects.pop(); },
    'connector representation': next => { next.objects[3].start = null; },
    'page size': next => { next.document.width += 10; },
  })) assert.equal(edit(change), null, name);
});
test('standalone exports escape metadata and replacement strings, and reject active content', () => {
  const project = createProject(); project.metadata.title = '$& $1 </metadata><script>steal()</script>';
  const output = buildSvgExport(svg, project);
  assert.match(output, /&lt;script&gt;/);
  assert.match(output, /\$&amp; \$1/);
  assert.doesNotMatch(output, /<script>/);
  assert.throws(() => buildSvgExport('<svg xmlns="http://www.w3.org/2000/svg" onload="steal()"/>', project));
  assert.equal(safeFileStem('../'.repeat(100) + 'x'.repeat(500)).length, 80);
});
