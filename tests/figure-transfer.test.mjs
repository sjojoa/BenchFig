import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject, STYLE_LIMITS } from '../app/src/domain/project/schema.ts';
import { InputError } from '../app/src/domain/security/input.ts';
import { duplicateFigure, figureFromObjects, fragmentOf, insertFigure, mergeFragment } from '../app/src/domain/project/transfer.ts';
import {
  createFolder, deleteFolder, emptyFolders, fileFigures, folderOf, FOLDER_LIMITS, LIBRARY_FOLDER, parseFolders, renameFolder,
} from '../app/src/domain/storage/figureFolders.ts';

const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: '#ffffff', stroke: '#263238', strokeWidth: 1 };
const rect = (id, x = 0, y = 0, extra = {}) => ({ ...base, id, name: id, kind: 'rect', x, y, width: 40, height: 20, ...extra });
const group = (id, children, extra = {}) => ({ ...base, id, name: id, kind: 'group', x: 0, y: 0, width: 100, height: 100, fill: null, stroke: null, strokeWidth: 0, children, ...extra });
const instance = (id, componentId, extra = {}) => ({ ...base, id, name: id, kind: 'component', x: 100, y: 100, width: 40, height: 20, fill: null, stroke: null, strokeWidth: 0, componentId, tint: null, ...extra });
const definition = (id, object) => ({ id, name: id, naturalSize: { width: 40, height: 20 }, object });
const connector = (id, start, end) => ({ ...base, id, name: id, kind: 'connector', x: 0, y: 0, width: 10, height: 10, fill: null,
  points: [0, 0, 10, 10], start: start && { objectId: start, site: 'center' }, end: end && { objectId: end, site: 'center' }, routing: 'straight' });
const drawing = (id, assetId) => ({ ...base, id, name: id, kind: 'svg', assetId, x: 200, y: 200, width: 50, height: 10, fill: null, stroke: null, strokeWidth: 0 });
const asset = (id, path = 'M0 0L50 10') => ({ id, title: id, description: 'Fixture drawing', keywords: ['fixture'], category: 'Cells',
  source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-14' }, creator: { name: 'R', url: null },
  license: { id: 'CC0-1.0', name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false },
  attribution: { text: id, modified: false, modificationNotes: null }, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 10"><path d="${path}"/></svg>`,
  verified: false, licenseNotices: [] });
const color = (id, value, name = id) => ({ id, name, color: value });
const styles = (...colors) => ({ colors, text: [], lines: [] });
const figure = (id, parts) => {
  const project = createProject();
  return parseProject({ ...project, metadata: { ...project.metadata, id, title: `Figure ${id}` }, ...parts });
};
const code = expected => error => error instanceof InputError && error.code === expected;
const idsOf = objects => objects.flatMap(object => [object.id, ...idsOf(object.children ?? []), ...idsOf(object.source ? [object.source] : [])]);
const pick = (project, ...ids) => ids.map(id => project.objects.find(object => object.id === id));

// A source whose objects draw with a style, an artwork and a component that nests another one.
const source = () => figure('fig-source', {
  styles: styles(color('brand', '#ff0000'), color('same', '#123456'), color('spare', '#00ff00')),
  assets: [asset('cell-art'), asset('other-art')],
  components: [definition('inner', rect('inner-part')), definition('outer', group('outer-group', [instance('nested', 'inner')])), definition('unused', rect('u'))],
  objects: [rect('kept', 100, 100, { fill: '#ff0000', fillRef: 'brand' }), rect('shared', 160, 100, { fill: '#123456', fillRef: 'same' }),
    drawing('art', 'cell-art'), instance('use', 'outer'), rect('left', 400, 400), connector('link', 'kept', 'left')],
});

test('a fragment keeps only what its objects draw with and drops attachments to objects left behind', () => {
  const project = source(), before = structuredClone(project);
  const fragment = fragmentOf(project, pick(project, 'kept', 'art', 'use', 'link'));
  assert.deepEqual(fragment.styles.colors.map(style => style.id), ['brand']);
  assert.deepEqual(fragment.assets.map(item => item.id), ['cell-art']);
  assert.deepEqual(fragment.components.map(item => item.id), ['inner', 'outer'], 'a nested definition comes along');
  const link = fragment.objects.find(object => object.id === 'link');
  assert.deepEqual([link.start?.objectId, link.end], ['kept', null]);
  assert.deepEqual([fragment.guides, fragment.document.export.regions], [[], []]);
  assert.equal(parseProject(fragment).objects.length, 4, 'the fragment is a valid figure on its own');
  assert.deepEqual(project, before);
});

test('a merge shares what is equal, renames what clashes and leaves the target as it was', () => {
  const target = figure('fig-target', {
    styles: styles(color('brand', '#0000ff'), color('same', '#123456', 'Named differently')),
    assets: [asset('cell-art', 'M0 0L10 10')],
    components: [definition('inner', rect('different-part', 0, 0, { fill: '#000000' }))],
    objects: [rect('kept', 50, 50)],
  });
  const before = structuredClone(target), from = source();
  const fragment = fragmentOf(from, pick(from, 'kept', 'shared', 'art', 'use'));
  const merged = mergeFragment(target, fragment);
  assert.deepEqual(target, before);
  assert.deepEqual(merged.project.styles.colors.map(style => [style.id, style.color]), [['brand', '#0000ff'], ['same', '#123456'], ['brand-2', '#ff0000']]);
  assert.deepEqual(merged.project.assets.map(item => item.id), ['cell-art', 'cell-art-2']);
  assert.deepEqual(merged.project.components.map(item => item.id), ['inner', 'inner-2', 'outer']);
  assert.equal(merged.project.components[2].object.children[0].componentId, 'inner-2', 'a nested instance names the renamed definition');
  const [kept, shared, art, use] = merged.objects;
  assert.deepEqual([kept.fillRef, kept.fill, shared.fillRef, art.assetId, use.componentId], ['brand-2', '#ff0000', 'same', 'cell-art-2', 'outer']);
  const taken = new Set([...idsOf(from.objects), ...idsOf(target.objects)]);
  assert.ok(idsOf(merged.objects).every(id => !taken.has(id)), 'every copy has a fresh ID');
  const combined = parseProject({ ...merged.project, objects: [...merged.project.objects, ...merged.objects] });
  const again = mergeFragment(combined, fragment);
  assert.deepEqual([again.project.styles.colors.length, again.project.assets.length, again.project.components.length], [3, 2, 3],
    'merging the same copy again adds nothing new');
});

test('a merge that would exceed a limit, or meets an image with other bytes under its ID, refuses as a whole', () => {
  const full = Array.from({ length: STYLE_LIMITS.colors }, (_, index) => color(`c${index}`, `#${index.toString(16).padStart(6, '0')}`));
  const target = figure('fig-full', { styles: styles(...full) }), from = source();
  const fragment = fragmentOf(from, pick(from, 'kept'));
  assert.throws(() => mergeFragment(target, fragment), code('transfer_limit'));
  const image = data => ({ id: 'image-' + 'a'.repeat(64), name: 'x.png', mimeType: 'image/png', data, width: 1, height: 1 });
  assert.throws(() => mergeFragment({ ...target, media: [image('AAAA')] }, { ...fragment, media: [image('BBBB')] }), code('image_collision'));
});

test('an inserted figure is one group framed by its page, with every object where it was on that page', () => {
  const page = createProject().document;
  const from = figure('fig-panel', { document: { ...page, width: 800, height: 600 }, objects: [rect('a', 100, 50), rect('b', 700, 550)] });
  const target = figure('fig-target', { objects: [rect('a', 10, 10)] }), before = structuredClone(target);
  const change = insertFigure(target, from, { x: 500, y: 400 });
  const inserted = change.project.objects.at(-1);
  assert.equal(change.project.objects.length, 2);
  assert.deepEqual([inserted.id, inserted.kind, inserted.name, inserted.x, inserted.y, inserted.width, inserted.height],
    [change.id, 'group', 'Figure fig-panel', 500, 400, 800, 600]);
  assert.deepEqual(inserted.children.map(child => [child.x, child.y]), [[-300, -250], [300, 250]]);
  assert.ok(inserted.children.every(child => child.id !== 'a' && child.id !== 'b'));
  assert.equal(parseProject(change.project).objects.length, 2);
  assert.deepEqual(target, before);
  assert.throws(() => insertFigure(target, figure('fig-empty', {}), { x: 0, y: 0 }), code('empty_figure'));
});

test('a selection becomes a figure on a page fitted to it; a duplicate is the same figure under a new identity', () => {
  const from = source(), now = '2026-10-20T10:00:00.000Z';
  const small = figureFromObjects(from, pick(from, 'kept'), { left: 80, top: 90, width: 40, height: 20 }, 'Receptor', now);
  assert.notEqual(small.metadata.id, from.metadata.id);
  assert.deepEqual([small.metadata.title, small.metadata.createdAt, small.document.width, small.document.height, small.document.preset],
    ['Receptor', now, 100, 100, 'custom']);
  assert.deepEqual([small.objects[0].x, small.objects[0].y], [50, 50]);
  assert.deepEqual(small.styles.colors.map(style => style.id), ['brand']);
  assert.equal(parseProject(small).objects.length, 1);
  const wide = figureFromObjects(from, pick(from, 'kept', 'left'), { left: 80, top: 90, width: 340, height: 320 }, 'Pair', now);
  assert.deepEqual([wide.document.width, wide.document.height], [372, 352]);
  assert.deepEqual(wide.objects.map(object => [object.x, object.y]), [[36, 26], [336, 326]]);

  const before = structuredClone(from);
  const copy = duplicateFigure(from, 'Figure (copy)', now);
  assert.notEqual(copy.metadata.id, from.metadata.id);
  assert.deepEqual([copy.metadata.title, copy.metadata.createdAt, copy.metadata.updatedAt], ['Figure (copy)', now, now]);
  assert.deepEqual({ ...copy, metadata: null }, { ...from, metadata: null });
  assert.deepEqual(from, before);
});

test('folders file figures without changing them, and a damaged or stale record shows them Unfiled', () => {
  const paper = 'folder-00000000-0000-4000-8000-000000000001', grant = 'folder-00000000-0000-4000-8000-000000000002';
  let state = createFolder(emptyFolders(), '  Paper\n 2027 ', paper);
  state = createFolder(state, 'Grant', grant);
  assert.deepEqual(state.folders.map(folder => folder.name), ['Paper 2027', 'Grant']);
  state = fileFigures(state, ['fig-a', 'fig-b'], paper);
  state = fileFigures(state, ['fig-a'], LIBRARY_FOLDER);
  assert.deepEqual([folderOf(state, 'fig-a'), folderOf(state, 'fig-b'), folderOf(state, 'fig-c')], [LIBRARY_FOLDER, paper, null]);
  const before = JSON.stringify(state);
  const removed = deleteFolder(renameFolder(state, paper, 'Renamed'), paper);
  assert.equal(JSON.stringify(state), before);
  assert.deepEqual([removed.folders.map(folder => folder.id), folderOf(removed, 'fig-b'), folderOf(removed, 'fig-a')], [[grant], null, LIBRARY_FOLDER]);
  assert.throws(() => createFolder(state, ' \t '), code('folder_name'));
  assert.throws(() => renameFolder(removed, paper, 'Back'), code('missing_folder'));
  assert.throws(() => fileFigures(removed, ['fig-c'], paper), code('missing_folder'));
  const many = Array.from({ length: FOLDER_LIMITS.folders }).reduce(folders => createFolder(folders, 'Folder'), emptyFolders());
  assert.throws(() => createFolder(many, 'One more'), code('folder_limit'));

  // Members are kept without a prototype, so a figure ID such as __proto__ is an ordinary key.
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(parseFolders(plain(state))), plain(state));
  assert.deepEqual(plain(parseFolders({ version: 1, folders: [], members: { 'fig-a': paper, 'fig-b': LIBRARY_FOLDER } }).members), { 'fig-b': LIBRARY_FOLDER });
  for (const damaged of [undefined, null, 'folders', { version: 2, folders: [], members: {} }, { ...state, folders: [...state.folders, state.folders[0]] }])
    assert.deepEqual(parseFolders(damaged), emptyFolders());
});
