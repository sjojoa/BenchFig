import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { FORMAT_VERSION, parseProject } from '../app/src/domain/project/schema.ts';
import { migrateProject } from '../app/src/domain/project/migrations.ts';
import { expandInPlace, instanceCount, insertInstance, makeComponent, makeRepeat, redefineComponent, setInstanceTint, updateRepeat } from '../app/src/domain/project/components.ts';
import { expandToGroup, repeatPlacements, walkSemantic } from '../app/src/domain/project/semantic.ts';
import { getUsedAssets } from '../app/src/domain/licensing/attribution.ts';
import { InputError } from '../app/src/domain/security/input.ts';
import { addColorStyle, deleteStyle, linkedCount, setSwatchColor } from '../app/src/domain/styles/styles.ts';
import { createTemplateProject } from '../app/src/domain/templates/templates.ts';
import { createScientificElement, scientificComponent } from '../app/src/domain/scientific/elements.ts';

const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: '#ffffff', stroke: '#263238', strokeWidth: 1 };
const rect = (id, x = 0, y = 0, extra = {}) => ({ ...base, id, name: id, kind: 'rect', x, y, width: 40, height: 20, ...extra });
const group = (id, children, extra = {}) => ({ ...base, id, name: id, kind: 'group', x: 0, y: 0, width: 100, height: 100, fill: null, stroke: null, strokeWidth: 0, children, ...extra });
const instance = (id, componentId, extra = {}) => ({ ...base, id, name: id, kind: 'component', x: 100, y: 100, width: 40, height: 20, fill: null, stroke: null, strokeWidth: 0, componentId, tint: null, ...extra });
const repeat = (id, source, arrangement, extra = {}) => ({ ...base, id, name: id, kind: 'repeat', x: 300, y: 300, width: 100, height: 100, fill: null, stroke: null, strokeWidth: 0, source, arrangement, ...extra });
const definition = (id, object) => ({ id, name: id, naturalSize: { width: 40, height: 20 }, object });
const refuse = (project, code, message) => assert.throws(() => parseProject(project), error => error instanceof InputError && error.code === code && (!message || message.test(error.message)));

test('format 6 starts with no components; formats 5 and 4 migrate strictly through each step', () => {
  const fresh = createProject();
  assert.equal(fresh.formatVersion, FORMAT_VERSION);
  assert.deepEqual(fresh.components, []);
  const { components, ...five } = { ...structuredClone(fresh), formatVersion: '5.0.0' };
  void components;
  assert.deepEqual(migrateProject(five).components, []);
  assert.throws(() => migrateProject({ ...five, components: [] }), InputError, 'a format 5 file cannot carry components');
  assert.throws(() => migrateProject({ ...five, objects: [instance('i', 'x')] }), InputError, 'nor instances');
  assert.throws(() => migrateProject({ ...five, objects: [repeat('r', rect('s'), { kind: 'linear', count: 2, spacingX: 10, spacingY: 0 })] }), InputError);
  const { displayUnit, export: exported, ...document } = fresh.document;
  void displayUnit; void exported;
  const four = { formatVersion: '4.0.0', metadata: fresh.metadata, document, objects: [rect('a')], assets: [], media: [], dataSources: [], datasets: [], settings: { grid: fresh.settings.grid, locale: 'en' } };
  const upgraded = migrateProject(four);
  assert.equal(upgraded.formatVersion, '6.0.0');
  assert.deepEqual([upgraded.components, upgraded.guides, upgraded.document.displayUnit], [[], [], 'px']);
});

test('instances and repeats validate references, cycles, nesting and grid size before anything is drawn', () => {
  const project = createProject();
  refuse({ ...project, objects: [instance('i', 'missing')] }, 'missing_component');
  refuse({ ...project, components: [definition('a', instance('ia', 'b')), definition('b', instance('ib', 'a'))] }, 'component_cycle');
  refuse({ ...project, components: [definition('self', group('g', [instance('inner', 'self')]))] }, 'component_cycle');
  // A fresh arrangement for every repeat: project data is a tree, never shared objects.
  const linear = () => ({ kind: 'linear', count: 3, spacingX: 50, spacingY: 0 });
  refuse({ ...project, objects: [repeat('r', repeat('inner', rect('s'), linear()), linear())] }, 'repeat_nested');
  refuse({ ...project, components: [definition('has-repeat', repeat('dr', rect('s'), linear()))], objects: [repeat('r', instance('i', 'has-repeat'), linear())] }, 'repeat_nested');
  refuse({ ...project, objects: [repeat('r', rect('s'), { kind: 'grid', rows: 21, columns: 20, spacingX: 10, spacingY: 10 })] }, 'repeat_limit', /400/);
  // A definition nobody uses is still checked.
  refuse({ ...project, components: [definition('unused', instance('ghost', 'nowhere'))] }, 'missing_component');
  const ok = parseProject({ ...project, components: [definition('cell', group('g', [rect('nucleus')]))],
    objects: [instance('a', 'cell'), instance('b', 'cell'), repeat('r', instance('c', 'cell'), linear())] });
  assert.equal(ok.objects.length, 3);
});

test('expanded budgets are charged before materialising: 12 × 12 × 40 objects and 200 × 3000 commands are refused', () => {
  const project = createProject();
  const forty = group('forty', Array.from({ length: 39 }, (_, index) => rect('r' + index)));
  refuse({ ...project, objects: [repeat('grid', forty, { kind: 'grid', rows: 12, columns: 12, spacingX: 10, spacingY: 10 })] }, 'object_limit', /repeat/);
  const path = 'M0 0 ' + Array.from({ length: 2999 }, (_, index) => `L${index % 50} ${index % 7}`).join(' ');
  const asset = { id: 'heavy', title: 'heavy', description: 'Fixture drawing', keywords: ['fixture'], category: 'Cells', source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-14' },
    creator: { name: 'R', url: null }, license: { id: 'CC0-1.0', name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false },
    attribution: { text: 'heavy', modified: false, modificationNotes: null }, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 10"><path d="${path}"/></svg>`, verified: false, licenseNotices: [] };
  const drawing = { ...base, id: 'art', name: 'art', kind: 'svg', assetId: 'heavy', x: 0, y: 0, width: 50, height: 10, fill: null, stroke: null, strokeWidth: 0 };
  refuse({ ...project, assets: [asset], objects: [repeat('many', drawing, { kind: 'linear', count: 200, spacingX: 60, spacingY: 0 })] }, 'vector_limit', /repeat/);
  assert.equal(parseProject({ ...project, assets: [asset], objects: [repeat('few', drawing, { kind: 'linear', count: 100, spacingX: 60, spacingY: 0 })] }).objects.length, 1);
});

test('a repeat keeps its first copy in place when its count changes, and a refused change leaves it as it was', () => {
  const project = parseProject({ ...createProject(), objects: [rect('source', 200, 150)] });
  const made = makeRepeat(project, 'source', { kind: 'linear', count: 10, spacingX: 50, spacingY: 0 });
  const first = r => { const object = r.objects[0]; return [object.x + object.source.x, object.y + object.source.y]; };
  assert.deepEqual(first(made.project), [200, 150]);
  const twelve = updateRepeat(made.project, made.id, { arrangement: { kind: 'linear', count: 12, spacingX: 50, spacingY: 0 } });
  assert.deepEqual(first(twelve.project).map(Math.round), [200, 150]);
  assert.equal(twelve.project.objects[0].width, 50 * 11 + 40);
  assert.throws(() => updateRepeat(made.project, made.id, { arrangement: { kind: 'grid', rows: 32, columns: 32, spacingX: 1, spacingY: 1 } }),
    error => error instanceof InputError && error.code === 'repeat_limit');
  assert.equal(made.project.objects[0].arrangement.count, 10, 'the previous parameters are untouched');
  const radial = repeatPlacements({ kind: 'radial', count: 4, radius: 10, startAngle: 0, endAngle: 360 });
  assert.deepEqual(radial.map(item => [Math.round(item.dx), Math.round(item.dy), item.angle]), [[0, 0, 0], [-10, 10, 90], [-20, 0, 180], [-10, -10, 270]]);
});

test('components: make, insert, redefine with natural-size ratio, detach with fresh IDs and attachments that follow', () => {
  const connector = { ...base, id: 'link', name: 'link', kind: 'connector', x: 0, y: 0, width: 10, height: 10, fill: null, points: [0, 0, 10, 10], start: { objectId: 'shape', site: 'center' }, end: null, routing: 'straight' };
  let project = parseProject({ ...createProject(), objects: [group('shape', [rect('part')], { x: 120, y: 80, width: 40, height: 20 }), rect('other', 500, 500, { fill: '#ffffff' }), connector] });
  const made = makeComponent(project, 'shape', 'Receptor');
  project = parseProject(made.project);
  assert.equal(project.objects[0].kind, 'component');
  assert.equal(project.objects[2].start.objectId, made.id, 'the connector now attaches to the instance');
  project = parseProject(insertInstance(project, 'receptor', { x: 300, y: 300 }).project);
  project.objects[3].scaleX = 2; project.objects[3].scaleY = 2;
  assert.equal(instanceCount(project, 'receptor'), 2);
  const redefined = redefineComponent(project, 'receptor', group('shape', [rect('part'), rect('extra', 10, 0)]), { width: 80, height: 40 });
  assert.equal(redefined.affected, 2);
  const [one, two] = redefined.project.objects.filter(object => object.kind === 'component');
  assert.deepEqual([one.width, one.height, two.width * two.scaleX], [80, 40, 160], 'every instance keeps its own scale of the new natural size');
  assert.deepEqual(redefined.project.objects[1], project.objects[1], 'unlinked objects are unchanged');
  const detached = expandInPlace(redefined.project, one.id);
  const plain = detached.project.objects[0];
  assert.equal(plain.kind, 'group');
  assert.notEqual(plain.children[0].id, 'shape');
  assert.equal(detached.project.objects[2].start.objectId, plain.id);
  assert.doesNotThrow(() => parseProject(detached.project));
});

test('artwork inside definitions and repeat sources is credited once; semantic traversal multiplies copies', () => {
  const project = createProject();
  const asset = { id: 'icon', title: 'icon', description: 'Fixture drawing', keywords: ['fixture'], category: 'Cells', source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-14' },
    creator: { name: 'R', url: null }, license: { id: 'CC0-1.0', name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false },
    attribution: { text: 'icon', modified: false, modificationNotes: null }, svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>', verified: false, licenseNotices: [] };
  const drawing = { ...base, id: 'svg', name: 'svg', kind: 'svg', assetId: 'icon', x: 0, y: 0, width: 10, height: 10, fill: null, stroke: null, strokeWidth: 0 };
  const figure = parseProject({ ...project, assets: [asset], components: [definition('badge', drawing)],
    objects: [instance('a', 'badge'), instance('b', 'badge'), repeat('r', instance('c', 'badge'), { kind: 'grid', rows: 2, columns: 3, spacingX: 20, spacingY: 20 })] });
  assert.deepEqual(getUsedAssets(figure).map(item => item.id), ['icon']);
  let drawn = 0;
  walkSemantic(figure.objects, { components: figure.components, visit: (object, context) => { if (object.kind === 'svg') drawn += context.multiplicity; } });
  assert.equal(drawn, 2 + 6);
});

// Every stored ID: figure objects, repeat sources and definitions, each once.
function storedIds(project) {
  const ids = [];
  const visit = objects => objects.forEach(object => {
    ids.push(object.id);
    if (object.kind === 'group') visit(object.children);
    if (object.kind === 'repeat') visit([object.source]);
  });
  visit(project.objects);
  visit(project.components.map(item => item.object));
  return ids;
}

test('templates place reusable receptor and badge components at the size and with the labels they drew before', () => {
  const pathway = parseProject(createTemplateProject('pathway-mechanism'));
  assert.deepEqual(pathway.components.map(item => [item.id, item.naturalSize]), [['receptor', { width: 190, height: 120 }]]);
  const receptor = pathway.objects.find(object => object.kind === 'component');
  assert.deepEqual([receptor.name, receptor.x, receptor.y, receptor.width, receptor.height, receptor.scaleX, receptor.angle, receptor.tint],
    ['Receptor', 540, 410, 190, 120, 1, 0, null]);
  const parts = pathway.components[0].object.children;
  assert.deepEqual(parts.map(part => [part.kind, part.x, part.y]), [['rect', 0, 0], ['text', 0, 0]]);
  assert.deepEqual([parts[0].width, parts[0].height, parts[0].fill], [190, 120, '#dff4f5']);
  assert.deepEqual([parts[1].text, parts[1].fontSize], ['Receptor', 23], 'the label stays centred inside the receptor');
  assert.ok(!pathway.objects.some(object => object.name === 'Receptor label'), 'the label is not duplicated beside the instance');

  const microscopy = parseProject(createTemplateProject('microscopy-grid'));
  const badges = microscopy.objects.filter(object => object.kind === 'component');
  assert.equal(badges.length, 4);
  assert.ok(badges.every(badge => badge.componentId === 'annotation-badge' && badge.width === 44 && badge.height === 44));
  for (const letter of ['A', 'B', 'C', 'D']) {
    const label = microscopy.objects.findIndex(object => object.name === `Panel ${letter} label`);
    const badge = microscopy.objects.findIndex(object => object.name === `Panel ${letter} badge`);
    assert.ok(badge >= 0 && badge < label, 'each badge sits under its panel letter');
    assert.deepEqual([microscopy.objects[badge].x, microscopy.objects[badge].y], [microscopy.objects[label].x, microscopy.objects[label].y]);
  }

  // Two figures from one template share no IDs, and no ID repeats within a figure.
  const again = createTemplateProject('pathway-mechanism');
  for (const project of [pathway, microscopy, again]) assert.equal(new Set(storedIds(project)).size, storedIds(project).length);
  const shared = storedIds(again).filter(id => storedIds(pathway).includes(id));
  assert.deepEqual(shared, []);
  // Templates without a reusable part keep an empty component list.
  assert.deepEqual(createTemplateProject('experimental-workflow').components, []);
});

test('a template component is edited once for every instance, keeps each instance scale, and detaches with fresh IDs', () => {
  let project = parseProject(createTemplateProject('microscopy-grid'));
  const [first, second] = project.objects.filter(object => object.kind === 'component');
  project.objects.find(object => object.id === second.id).scaleX = 2;
  project.objects.find(object => object.id === second.id).scaleY = 2;
  const definition = project.components[0];
  const wider = { ...definition.object, width: 66, children: definition.object.children.map(child => ({ ...child, width: 66, fill: '#fde68a' })) };
  const edited = redefineComponent(project, 'annotation-badge', wider, { width: 66, height: 44 });
  assert.equal(edited.affected, 4, 'every badge instance follows the edit');
  project = parseProject(edited.project);
  const after = project.objects.filter(object => object.kind === 'component');
  assert.ok(after.every(object => object.width === 66 && object.height === 44));
  assert.equal(after.find(object => object.id === second.id).width * after.find(object => object.id === second.id).scaleX, 132,
    'the instance drawn at twice the size stays at twice the new natural size');
  const detached = expandInPlace(project, first.id);
  const plain = detached.project.objects.find(object => object.id === detached.id);
  assert.equal(plain.kind, 'group');
  assert.equal(plain.children[0].children[0].fill, '#fde68a', 'the detached group draws the edited definition');
  const ids = storedIds(parseProject(detached.project));
  assert.equal(new Set(ids).size, ids.length, 'detaching copies the definition with fresh IDs');
  assert.equal(instanceCount(detached.project, 'annotation-badge'), 3);
  assert.deepEqual(getUsedAssets(detached.project), [], 'templates carry no artwork to credit');
});

test('the cell element is a component with fresh IDs each time; membrane and well plate stay repeats', () => {
  const one = scientificComponent('cell'), two = scientificComponent('cell');
  assert.deepEqual([one.id, one.name, one.naturalSize], ['cell', 'Editable cell', { width: 260, height: 190 }]);
  const ids = project => storedIds({ objects: [], components: [project] });
  assert.equal(ids(one).filter(id => ids(two).includes(id)).length, 0);
  assert.equal(scientificComponent('membrane'), null);
  const membrane = createScientificElement('membrane', 100, 100, []);
  assert.deepEqual([membrane.kind, membrane.arrangement.kind, membrane.arrangement.count], ['repeat', 'linear', 10]);
  const plate = createScientificElement('well-plate', 100, 100, []);
  const wells = plate.children.find(child => child.kind === 'repeat');
  assert.deepEqual([wells.arrangement.rows, wells.arrangement.columns], [8, 12]);
  const figure = parseProject({ ...createProject(), components: [one], objects: [insertInstance({ ...createProject(), components: [one] }, 'cell', { x: 10, y: 10 }).project.objects[0], membrane, plate] });
  assert.equal(figure.objects.length, 3);
  // A component holding a repeat (the plate) detaches with fresh IDs for the repeat source too.
  const made = parseProject(makeComponent(figure, plate.id, 'Plate').project);
  const placed = made.objects.find(object => object.kind === 'component' && object.componentId === 'plate');
  const detached = parseProject(expandInPlace(made, placed.id).project);
  const all = storedIds(detached);
  assert.equal(new Set(all).size, all.length);
  assert.ok(!storedIds({ objects: [], components: made.components.filter(item => item.id === 'plate') }).some(id =>
    storedIds({ objects: detached.objects, components: [] }).includes(id)), 'no ID of the plate definition reappears in the figure');
});

test('instance tint: literal, linked to a palette colour that it follows, unlinked on delete, cleared; unlinked colours untouched', () => {
  let project = parseProject({ ...createProject(), components: [definition('cell', rect('body'))],
    objects: [instance('a', 'cell'), instance('b', 'cell'), instance('c', 'cell', { tint: { color: '#087f8c' } })] });
  const swatch = addColorStyle(project, 'Accent', '#087f8c');
  project = parseProject(swatch.project);

  const literal = setInstanceTint(project, 'a', { color: '#ff0000' });
  assert.deepEqual(literal.project.objects[0].tint, { color: '#ff0000' });
  assert.deepEqual(project.objects[0].tint, null, 'the source project is not changed');

  const linked = parseProject(setInstanceTint(literal.project, 'b', { color: '#000000', ref: swatch.id }).project);
  assert.deepEqual(linked.objects[1].tint, { color: '#087f8c', ref: swatch.id }, 'a linked tint stores the swatch colour, not the one passed');
  assert.equal(linkedCount(linked, 'colors', swatch.id), 1);
  assert.throws(() => setInstanceTint(linked, 'b', { color: '#000000', ref: 'gone' }), error => error instanceof InputError && error.code === 'missing_style');
  assert.throws(() => setInstanceTint(linked, 'nowhere', null), error => error instanceof InputError);

  const recoloured = setSwatchColor(linked, swatch.id, '#22aa55');
  assert.equal(recoloured.affected, linkedCount(linked, 'colors', swatch.id), 'the label count matches the linked instances');
  const after = parseProject(recoloured.project);
  assert.deepEqual(after.objects[1].tint, { color: '#22aa55', ref: swatch.id });
  assert.deepEqual(after.objects[2].tint, { color: '#087f8c' }, 'an unlinked tint of the old colour stays as it was');
  assert.deepEqual(after.objects[0].tint, { color: '#ff0000' });

  const deleted = parseProject(deleteStyle(after, 'colors', swatch.id).project);
  assert.deepEqual(deleted.objects[1].tint, { color: '#22aa55' }, 'deleting the swatch keeps the colour shown');
  const cleared = setInstanceTint(deleted, 'b', null);
  assert.equal(cleared.project.objects[1].tint, null);

  // A stale resolved colour or a missing swatch is refused when the file is read.
  const stale = structuredClone(linked);
  stale.objects[1].tint.color = '#123456';
  assert.throws(() => parseProject(stale), InputError);
  assert.throws(() => parseProject({ ...linked, styles: { ...linked.styles, colors: [] } }), InputError);

  // A tint inside a repeat source and a definition follows the swatch too, and is drawn expanded.
  const nested = parseProject({ ...linked, components: [...linked.components, definition('wrap', instance('inner', 'cell', { tint: { color: '#087f8c', ref: swatch.id } }))],
    objects: [...linked.objects, repeat('r', instance('src', 'cell', { tint: { color: '#087f8c', ref: swatch.id } }), { kind: 'linear', count: 3, spacingX: 50, spacingY: 0 })] });
  const followed = setSwatchColor(nested, swatch.id, '#334455');
  assert.equal(followed.affected, 3);
  const group = expandToGroup(parseProject(followed.project).objects.at(-1), followed.project.components);
  assert.ok(JSON.stringify(group).includes('#334455'));
  assert.doesNotThrow(() => parseProject(followed.project));
});

test('a tint that recolours artwork in its component records the modification once; clearing it records nothing new', () => {
  const asset = { id: 'icon', title: 'icon', description: 'Fixture drawing', keywords: ['fixture'], category: 'Cells', source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-14' },
    creator: { name: 'R', url: null }, license: { id: 'CC0-1.0', name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false },
    attribution: { text: 'icon', modified: false, modificationNotes: null }, svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>', verified: false, licenseNotices: [] };
  const drawing = { ...base, id: 'svg', name: 'svg', kind: 'svg', assetId: 'icon', x: 0, y: 0, width: 10, height: 10, fill: null, stroke: null, strokeWidth: 0 };
  const project = parseProject({ ...createProject(), assets: [asset], components: [definition('badge', group('g', [drawing]))], objects: [instance('a', 'badge'), instance('b', 'badge')] });
  const cleared = setInstanceTint(project, 'a', null).project;
  assert.equal(cleared.assets[0].attribution.modified, false, 'no tint, no modification');
  const tinted = setInstanceTint(setInstanceTint(project, 'a', { color: '#ff0000' }).project, 'b', { color: '#00ff00' }).project;
  assert.equal(tinted.assets[0].attribution.modified, true);
  assert.equal(tinted.assets[0].attribution.modificationNotes.match(/Visual style adjusted/g).length, 1, 'noted once');
  assert.deepEqual(getUsedAssets(parseProject(tinted)).map(item => item.id), ['icon'], 'credited once');
});

test('a membrane brush stroke becomes a path repeat that follows it, saves and refuses over 200 copies', async () => {
  const { membraneAlongPath } = await import('../app/src/domain/scientific/elements.ts');
  // An L-shaped stroke: copies run along x, then turn 90° down the second leg.
  const open = membraneAlongPath([[100, 100], [200, 100], [200, 200]], false, 1);
  // The default is two-tailed lipids, packed closer.
  const twoTailed = membraneAlongPath([[100, 100], [200, 100], [200, 200]], false);
  assert.equal(twoTailed.source.children.filter(part => part.name.includes('tail')).length, 8);
  assert.equal(repeatPlacements(twoTailed.arrangement).length, 12);
  const placements = repeatPlacements(open.arrangement);
  assert.equal(placements.length, 8);
  // A drawn stroke is a smooth curve through its bend points: the turn is gradual.
  const angles = placements.map(p => Math.round(p.angle));
  assert.equal(open.arrangement.smooth, true);
  assert.equal(angles[0], 0); assert.ok(angles.at(-1) >= 80, `ends heading down: ${angles}`);
  // The curve passes through the corner point, so it swings slightly before the turn; never far.
  assert.ok(angles.every(angle => angle > -15 && angle < 105), `stays near the stroke: ${angles}`);
  // With the curve off, the corner is sharp again.
  const sharp = repeatPlacements({ ...open.arrangement, smooth: false }).map(p => Math.round(p.angle));
  assert.deepEqual(sharp, [0, 0, 0, 0, 90, 90, 90, 90]);
  assert.deepEqual(placements.slice(0, 2).map(p => Math.round(Math.hypot(p.dx, p.dy))), [0, 26], 'copies are spaced along the path');
  // A ring: evenly spaced all the way round, centred on the circle.
  const ring = membraneAlongPath(Array.from({ length: 48 }, (_, i) => [400 + 120 * Math.cos(i / 48 * 2 * Math.PI), 300 + 120 * Math.sin(i / 48 * 2 * Math.PI)]), true);
  assert.equal(Math.round(ring.x), 400); assert.equal(Math.round(ring.y), 300);
  const project = parseProject({ ...createProject('custom', { width: 800, height: 600 }), objects: [open, ring] });
  assert.equal(project.objects[1].arrangement.kind, 'path');
  assert.equal(expandToGroup(project.objects[1], []).children.length, repeatPlacements(ring.arrangement).length);
  // A long stroke widens the spacing to stay within the limit; a hand-edited file over it is refused.
  assert.ok(repeatPlacements(membraneAlongPath([[0, 0], [9000, 0]], false).arrangement).length <= 200);
  assert.throws(() => repeatPlacements({ ...open.arrangement, points: [[0, 0], [9000, 0]] }), InputError);
  assert.equal(membraneAlongPath([[0, 0], [10, 0]], false), null, 'a tap is not a membrane');
});

test('a drawn membrane can be extended from either end and have lipids erased at the ends or in the middle', async () => {
  const { membraneAlongPath } = await import('../app/src/domain/scientific/elements.ts');
  const { editPathRepeat } = await import('../app/src/domain/project/components.ts');
  const repeatOf = project => project.objects[0];
  // Page positions of every copy, so edits can be checked to keep untouched lipids where they were.
  const pagePositions = repeat => repeatPlacements(repeat.arrangement).map(p => [Math.round(repeat.x + repeat.source.x + p.dx), Math.round(repeat.y + repeat.source.y + p.dy)].join(','));
  const toLocal = (repeat, points) => points.map(([x, y]) => [x - repeat.x, y - repeat.y]);
  const start = membraneAlongPath([[100, 200], [300, 200]], false, 1); // copies at x = 100, 126, ... 282 (8)
  let project = parseProject({ ...createProject('custom', { width: 800, height: 600 }), objects: [start] });
  const before = pagePositions(repeatOf(project));
  assert.equal(before.length, 8);

  // Extend from the right end, then from the left end: existing lipids stay put (right) or shift along (left).
  project = editPathRepeat(project, start.id, 'extend', toLocal(repeatOf(project), [[305, 200], [400, 200]])).project;
  assert.deepEqual(pagePositions(repeatOf(project)).slice(0, 8), before);
  assert.equal(pagePositions(repeatOf(project)).length, 12);
  project = editPathRepeat(project, start.id, 'extend', toLocal(repeatOf(project), [[95, 200], [20, 200]])).project;
  assert.equal(pagePositions(repeatOf(project))[0], '20,200');

  // Erase two lipids in the middle: a gap, and every other lipid keeps its place.
  const whole = pagePositions(repeatOf(project));
  project = parseProject(editPathRepeat(project, start.id, 'erase', toLocal(repeatOf(project), [[176, 200], [204, 200]])).project);
  const gapped = pagePositions(repeatOf(project));
  assert.equal(gapped.length, whole.length - 2);
  assert.ok(gapped.every(position => whole.includes(position)));

  // Erase from the left end: the membrane gets shorter instead of leaving a gap, and the gap survives the trim.
  project = parseProject(editPathRepeat(project, start.id, 'erase', toLocal(repeatOf(project), [[15, 200], [50, 200]])).project);
  const trimmed = pagePositions(repeatOf(project));
  assert.equal(trimmed.length, gapped.length - 2);
  assert.ok(trimmed.every(position => gapped.includes(position)));
  assert.equal(repeatOf(project).arrangement.gaps.length, 2);

  // Erasing everything removes the membrane.
  const gone = editPathRepeat(project, start.id, 'erase', toLocal(repeatOf(project), [[0, 200], [420, 200]]));
  assert.equal(gone.removed, true); assert.equal(gone.project.objects.length, 0);

  // A ring that loses its first lipid restarts at the next one; the rest stay in place.
  const ring = membraneAlongPath(Array.from({ length: 48 }, (_, i) => [400 + 120 * Math.cos(i / 48 * 2 * Math.PI), 300 + 120 * Math.sin(i / 48 * 2 * Math.PI)]), true, 1);
  let ringProject = parseProject({ ...createProject('custom', { width: 800, height: 600 }), objects: [ring] });
  const around = pagePositions(repeatOf(ringProject));
  ringProject = parseProject(editPathRepeat(ringProject, ring.id, 'erase', toLocal(repeatOf(ringProject), [[520, 300], [519, 305]])).project);
  const after = pagePositions(repeatOf(ringProject));
  assert.equal(after.length, around.length - 1);
  assert.ok(after.every(position => around.some(other => { const [a, b] = position.split(',').map(Number), [c, d] = other.split(',').map(Number); return Math.hypot(a - c, b - d) <= 1.5; })));
});

test('every path brush draws a valid repeat along a curve and as a ring', async () => {
  const { PATH_BRUSHES, PATH_BRUSH_KINDS, brushAlongPath } = await import('../app/src/domain/scientific/elements.ts');
  const curve = Array.from({ length: 40 }, (_, i) => [100 + i * 10, 300 + 60 * Math.sin(i / 8)]);
  const ring = Array.from({ length: 48 }, (_, i) => [400 + 150 * Math.cos(i / 48 * 2 * Math.PI), 300 + 150 * Math.sin(i / 48 * 2 * Math.PI)]);
  for (const kind of PATH_BRUSH_KINDS) {
    const open = brushAlongPath(kind, curve, false), closed = brushAlongPath(kind, ring, true);
    const project = parseProject({ ...createProject('custom', { width: 800, height: 600 }), objects: [open, closed] });
    assert.equal(project.objects[0].name, PATH_BRUSHES[kind].name, kind);
    assert.equal(project.objects[0].arrangement.spacing, PATH_BRUSHES[kind].spacing, kind + ' keeps its own spacing on a short stroke');
    assert.ok(repeatPlacements(project.objects[1].arrangement).length >= 2, kind + ' ring has copies');
    assert.equal(brushAlongPath(kind, [[0, 0], [PATH_BRUSHES[kind].spacing - 1, 0]], false), null, kind + ': a stroke shorter than one copy draws nothing');
  }
});

test('a drawn membrane keeps a few bend points that can be moved, added and removed; the start stays put', async () => {
  const { membraneAlongPath } = await import('../app/src/domain/scientific/elements.ts');
  const { editPathPoints } = await import('../app/src/domain/project/components.ts');
  const { simplifyPoints } = await import('../app/src/domain/project/pathRepeat.ts');
  // A shaky freehand arc of 60 samples becomes a handful of bend points.
  const stroke = Array.from({ length: 60 }, (_, i) => [100 + i * 5, 300 - 80 * Math.sin(i / 59 * Math.PI) + (i % 2) * 0.8]);
  const membrane = membraneAlongPath(stroke, false);
  assert.ok(membrane.arrangement.points.length >= 3 && membrane.arrangement.points.length <= 12, `${membrane.arrangement.points.length} bend points`);
  assert.equal(simplifyPoints([[0, 0], [5, 0.5], [10, 0]], 1).length, 2);
  let project = parseProject({ ...createProject('custom', { width: 800, height: 600 }), objects: [membrane] });
  const pageStart = repeat => [Math.round(repeat.x + repeat.source.x), Math.round(repeat.y + repeat.source.y)].join(',');
  const local = (repeat, index) => { const [px, py] = repeat.arrangement.points[index]; return [repeat.source.x + px, repeat.source.y + py]; };
  const start = pageStart(project.objects[0]), count = project.objects[0].arrangement.points.length;
  // Moving the last point bends the end; the first lipid does not move.
  const [lx, ly] = local(project.objects[0], count - 1);
  project = parseProject(editPathPoints(project, membrane.id, { move: count - 1, to: [lx, ly + 60] }).project);
  assert.equal(pageStart(project.objects[0]), start);
  // Adding a point on the curve, then removing it, gives the same number of points.
  const [mx, my] = local(project.objects[0], 1);
  const inserted = editPathPoints(project, membrane.id, { insert: [mx + 2, my] });
  assert.equal(inserted.project.objects[0].arrangement.points.length, count + 1);
  const removed = editPathPoints(parseProject(inserted.project), membrane.id, { remove: inserted.index });
  assert.equal(removed.project.objects[0].arrangement.points.length, count);
  // The smooth curve can be turned off for straight segments and corners.
  assert.equal(editPathPoints(project, membrane.id, { smooth: false }).project.objects[0].arrangement.smooth, false);
  // A path never drops below two points.
  let two = project;
  while (two.objects[0].arrangement.points.length > 2) two = editPathPoints(two, membrane.id, { remove: 1 }).project;
  assert.throws(() => editPathPoints(two, membrane.id, { remove: 1 }), /at least two points/);
});
