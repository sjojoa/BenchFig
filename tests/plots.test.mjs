import { readFile } from 'node:fs/promises';
import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataFixture, fixtureSpec, plotObject, analysisConfig } from './data-helpers.mjs';
import { PLOT_TYPES, defaultPlotSpec, plotSpecSchema } from '../app/src/domain/plots/spec.ts';
import { buildPlotScene, sceneToSvg } from '../app/src/domain/plots/scene.ts';
import { prepareObservations } from '../app/src/domain/analysis/observations.ts';
import { pairGroups } from '../app/src/domain/analysis/pairing.ts';
import { runAnalysis } from '../app/src/domain/stats/engine.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { readPortableProject } from '../app/src/domain/project/portable.ts';
import { sanitizeSvg } from '../app/src/domain/assets/sanitize.ts';
import { INPUT_LIMITS } from '../app/src/domain/security/input.ts';
import { buildSvgExport } from '../app/src/domain/export/exporters.ts';
const fixture = dataFixture();
test('duplicate wide mappings are refused at ingress and before row expansion', () => {
  for (const role of ['values', 'replicates']) {
    const spec = fixtureSpec(fixture.dataset, 'bar'); spec.layout = 'wide'; spec.roles = { x: 'c0', [role]: ['c2', 'c2'] };
    assert.equal(plotSpecSchema.safeParse(spec).success, false);
    assert.throws(() => parseProject({ ...fixture.project, objects: [plotObject(spec)] }), error => error.code === 'invalid_project');
    const rows = new Proxy(fixture.table.rows, { get(target, key) { if (key === Symbol.iterator) throw new Error('Rows were expanded before validation.'); return Reflect.get(target, key); } });
    assert.throws(() => prepareObservations({ ...fixture.table, rows }, spec), error => error.code === 'plot_mapping');
  }
});
test('derived observation ceiling is checked before reading any row', () => {
  const spec = fixtureSpec(fixture.dataset, 'bar'); spec.roles = { x: 'c0', y: 'c2' };
  const rows = new Proxy([], { get(_target, key) { if (key === 'length') return INPUT_LIMITS.datasetCells + 1; throw new Error('Rows were read before the allocation bound.'); } });
  assert.throws(() => prepareObservations({ ...fixture.table, rows }, spec), error => error.code === 'plot_observations');
});
for (const type of PLOT_TYPES) test(`${type} scene is deterministic, finite, exportable and strictly persisted`, () => {
  const spec = fixtureSpec(fixture.dataset, type), scene = buildPlotScene(fixture.source, fixture.dataset, spec, 520, 380);
  assert.equal(scene.error, null); assert.ok(scene.primitives.length >= 8); assert.deepEqual(buildPlotScene(fixture.source, fixture.dataset, spec, 520, 380), scene);
  for (const primitive of scene.primitives) for (const value of Object.values(primitive)) if (typeof value === 'number') assert.ok(Number.isFinite(value));
  assert.doesNotThrow(() => sanitizeSvg(sceneToSvg(scene))); const project = { ...fixture.project, objects: [plotObject(spec)] };
  assert.equal(readPortableProject(JSON.stringify(parseProject(project))).objects[0].kind, 'plot');
  assert.throws(() => parseProject({ ...project, objects: [{ ...project.objects[0], children: [] }] }));
});
test('box whiskers terminate on data observations, with outliers always drawn', () => {
  const data = dataFixture('Group,Value\nA,1\nA,2\nA,3\nA,4\nA,100'), spec = fixtureSpec(data.dataset, 'box'); spec.roles = { x:'c0', y:'c1' }; spec.appearance.points.show = false;
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380); assert.equal(scene.error, null); assert.equal(scene.primitives.filter(value => value.kind === 'circle').length, 1);
  const box = scene.primitives.find(value => value.kind === 'rect' && value.stroke === '#263238'); assert.ok(box); const cap = scene.primitives.filter(value => value.kind === 'line' && value.y1 === value.y2 && value.x2 - value.x1 < 40); assert.ok(cap.some(value => Math.abs(value.y1 - box.y) < .001));
});
test('violin singleton and zero variance use points and median without a fabricated density', () => {
  const data = dataFixture('Group,Value\nA,2\nB,3\nB,3'), spec = fixtureSpec(data.dataset, 'violin'); spec.roles = { x:'c0', y:'c1' };
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380); assert.equal(scene.error, null); assert.equal(scene.primitives.filter(value => value.kind === 'path').length, 0); assert.equal(scene.primitives.filter(value => value.kind === 'circle').length, 3); assert.equal(scene.notices.filter(value => value.includes('no density')).length, 2);
});
test('heatmap structured keys cannot collide on punctuation and missing cells are blank', () => {
  const data = dataFixture('Row,Column,Value\n"a||b",c,1\na,"b||c",2\na,c,NA'), spec = fixtureSpec(data.dataset,'heatmap'); spec.roles = { x:'c0',series:'c1',y:'c2' };
  const scene = buildPlotScene(data.source,data.dataset,spec,520,380); assert.equal(scene.error,null); assert.equal(scene.primitives.filter(value => value.kind === 'rect' && value.fill !== '#FFFFFF').length,2); assert.ok(scene.notices.some(value => value.includes('missing_measure')));
});
test('Manhattan p=0 cap and invalid raw p are explicit and thresholds fit the domain', () => {
  const data = dataFixture('Chr,Position,P\nX,1,0\n1,2,2\n2,3,0.2'), spec = fixtureSpec(data.dataset,'manhattan'); spec.roles = {chromosome:'c0',position:'c1',p:'c2'};
  const scene = buildPlotScene(data.source,data.dataset,spec,520,380); assert.equal(scene.error,null); assert.equal(scene.observations.groups.flatMap(group => group.observations).length,2); assert.ok(scene.notices.some(value => value.includes('p_zero_capped'))); assert.ok(scene.notices.some(value => value.includes('p_out_of_domain')));
});
test('volcano classifies up/down at inclusive thresholds, ignores a stale Y mapping and keeps p=0 on scale', () => {
  const data = dataFixture('Gene,Ratio,log2FC,P\nup1,9,2,0.001\nup2,9,1,0.05\ndown1,9,-3,0\nns1,9,0.5,0.0001\nns2,9,-2,0.2\nmiss,9,1.5,NA\nbad,9,2,1.5'), spec = fixtureSpec(data.dataset, 'volcano');
  spec.roles = { x: 'c2', y: 'c1', p: 'c3', label: 'c0' }; spec.options.labelTop = 2;
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380); assert.equal(scene.error, null);
  const observations = scene.observations.groups.flatMap(group => group.observations), y = gene => observations.find(value => value.label === gene).y;
  assert.equal(observations.length, 5); assert.ok(Math.abs(y('up1') - 3) < 1e-12); assert.ok(Math.abs(y('down1') - 4) < 1e-12, 'p=0 sits at the top observed -log10(p)');
  for (const reason of ['missing_p', 'p_out_of_domain', 'p_zero_capped']) assert.ok(scene.notices.some(value => value.includes(reason)), reason);
  const texts = scene.primitives.filter(value => value.kind === 'text').map(value => value.text);
  assert.ok(texts.includes('Up 2 · Down 1')); assert.ok(texts.includes('down1') && texts.includes('up1') && !texts.includes('up2'));
  for (const label of ['Up', 'Down', 'Not significant']) assert.ok(texts.includes(label), label);
  spec.roles = { x: 'c0', p: 'c3' }; assert.match(buildPlotScene(data.source, data.dataset, spec, 520, 380).error, /Volcano/);
});
test('line duplicates require an explicit aggregate and missing Y splits paths', () => {
  const data = dataFixture('X,Y\n1,1\n2,2\n3,NA\n4,4\n5,5\n5,7'), spec = fixtureSpec(data.dataset,'line'); spec.roles = {x:'c0',y:'c1'}; spec.error='none'; spec.aggregate='none';
  assert.match(buildPlotScene(data.source,data.dataset,spec,520,380).error,/Duplicate X/); spec.aggregate='mean'; const scene=buildPlotScene(data.source,data.dataset,spec,520,380); assert.equal(scene.error,null); assert.equal(scene.primitives.filter(value=>value.kind==='path').length,2); assert.equal(scene.observations.combinedRows,1);
});
test('explicit roles govern area values and shared blank-group exclusions', () => {
  const spec=fixtureSpec(fixture.dataset,'area'); spec.roles.y='c3'; const prepared=prepareObservations(fixture.table,spec); assert.equal(prepared.groups[0].observations[0].y,2);
  const data=dataFixture('Group,Y\nA,1\n,100\nB,2'), mapped=fixtureSpec(data.dataset,'bar'); mapped.roles={x:'c0',y:'c1'}; const observations=prepareObservations(data.table,mapped); assert.equal(observations.groups.length,2); assert.equal(observations.exclusions[0].reason,'blank_group');
});
test('ID pairing excludes unmatched IDs and rejects duplicates; row-order requires wide data', () => {
  const spec=fixtureSpec(fixture.dataset,'bar'); spec.analysis=analysisConfig('paired-t'); const prepared=prepareObservations(fixture.table,spec); const paired=pairGroups(prepared.groups[0],prepared.groups[1],spec); assert.equal(paired.a.length,3);
  const duplicate=structuredClone(prepared.groups[0]); duplicate.observations.push(duplicate.observations[0]); assert.throws(()=>pairGroups(duplicate,prepared.groups[1],spec),error=>error.code==='duplicate_subject');
  spec.analysis.pairing='row-order'; assert.throws(()=>pairGroups(prepared.groups[0],prepared.groups[1],spec));
});
test('planned comparisons retain failed pairs and display filtering never changes adjustment family', () => {
  const data=dataFixture('Group,Y\nA,1\nA,2\nB,3\nB,4\nC,5'), spec=fixtureSpec(data.dataset,'bar'); spec.roles={x:'c0',y:'c1'}; spec.analysis=analysisConfig();
  const result=runAnalysis(prepareObservations(data.table,spec),spec); assert.equal(result.familySize,3); assert.equal(result.comparisons.filter(value=>value.result.p===null).length,2); assert.equal(result.comparisons[0].adjustedP,Math.min(1,result.comparisons[0].result.p*3));
  spec.analysis.hideNs=true; assert.equal(runAnalysis(prepareObservations(data.table,spec),spec).familySize,3);
});
test('recoverable missing datasets and mappings preserve the stored specification', () => {
  const spec=fixtureSpec(fixture.dataset,'bar'); spec.roles.y='c999'; const project={...fixture.project,objects:[plotObject(spec)]}; assert.doesNotThrow(()=>parseProject(project)); assert.match(buildPlotScene(fixture.source,fixture.dataset,spec,520,380).error,/mapped column/);
  project.datasets=[]; project.dataSources=[]; assert.doesNotThrow(()=>parseProject(project)); assert.match(buildPlotScene(undefined,undefined,spec,520,380).error,/dataset is missing/);
});
test('stored p-values never govern the scene, bracket labels or current statistics', () => {
  const spec=fixtureSpec(fixture.dataset,'bar'); spec.analysis=analysisConfig(); const current=buildPlotScene(fixture.source,fixture.dataset,spec,520,380); spec.result=structuredClone(current.result); spec.result.comparisons[0].result.p=1e-100; spec.result.comparisons[0].adjustedP=1e-100; spec.result.comparisons[0].selectedP=1e-100; spec.result.comparisons[0].significant=true; spec.result.comparisons[0].label='****';
  const scene=buildPlotScene(fixture.source,fixture.dataset,spec,520,380); assert.deepEqual(scene.result,current.result); assert.ok(scene.notices.some(value=>value.includes('stored statistic'))); assert.doesNotMatch(sceneToSvg(scene),/>\*\*\*\*</);
});
test('figure-wide plot budget counts repeated data and nested groups in full', () => {
  const spec=fixtureSpec(fixture.dataset,'bar'), scene=buildPlotScene(fixture.source,fixture.dataset,spec,520,380); const count=Math.floor(INPUT_LIMITS.plotElements/scene.budget.elements)+1;
  const plots=Array.from({length:count},(_,index)=>plotObject(structuredClone(spec),`plot-${index}`)); assert.throws(()=>parseProject({...fixture.project,objects:plots}),error=>error.code==='plot_budget');
  const group={...plots[0],id:'budget-group',kind:'group',children:plots};delete group.plot;assert.throws(()=>parseProject({...fixture.project,objects:[group]}),error=>error.code==='plot_budget');
});
// A long table of `levels` groups (`series` series each) with three observations per group; the group column is a category.
const groupTable = (levels, series = 1) => dataFixture('Group,Series,Value\n' + Array.from({ length: levels * series * 3 }, (_, row) => `G${Math.floor(row / (series * 3))},S${Math.floor(row / 3) % series},${row % 7}`).join('\n'),
  undefined, [{ key: 'c0', name: 'Group', type: 'category', levels: null }, { key: 'c1', name: 'Series', type: 'category', levels: null }]);
test('a plot prepares exactly 1,000 groups and refuses the 1,001st with the stated limit', () => {
  for (const [levels, refused] of [[1_000, false], [1_001, true]]) {
    const data = groupTable(levels), spec = fixtureSpec(data.dataset, 'bar'); spec.roles = { x: 'c0', y: 'c2' };
    if (refused) assert.throws(() => prepareObservations(data.table, spec), error => error.code === 'plot_groups' && error.message === 'The plot exceeds 1,000 groups.');
    else assert.equal(prepareObservations(data.table, spec).groups.length, 1_000);
  }
});
for (const type of ['bar', 'dot-bar', 'dot-column', 'box', 'violin', 'line', 'area', 'grouped-bar']) test(`${type} draws 1,000 groups of three observations within the plot budget at 520 × 380`, () => {
  const data = type === 'grouped-bar' ? groupTable(500, 2) : groupTable(1_000), spec = defaultPlotSpec(data.dataset, type);
  spec.roles = type === 'grouped-bar' ? { x: 'c0', series: 'c1', y: 'c2' } : { x: 'c0', y: 'c2' }; spec.appearance.legend = false;
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380);
  assert.equal(scene.error, null); assert.equal(scene.observations.groups.length, 1_000);
  assert.ok(scene.observations.groups.every(group => group.observations.length === 3));
});
// Heatmap cells keep at least three quarters of their slot in each dimension, however many rows or columns.
for (const [shape, row, column] of [['1,000 rows x 1 column', i => 'G' + i, () => 'S'], ['1 row x 1,000 columns', () => 'G', i => 'S' + i], ['a sparse 1,000 x 1,000 diagonal', i => 'G' + i, i => 'S' + i]]) test(`heatmap cells of ${shape} stay visible at 520 × 380`, () => {
  const data = dataFixture('Group,Series,Value\n' + Array.from({ length: 1_000 }, (_, i) => `${row(i)},${column(i)},${1 + i % 7}`).join('\n'), undefined,
    [{ key: 'c0', name: 'Group', type: 'category', levels: null }, { key: 'c1', name: 'Series', type: 'category', levels: null }]);
  const spec = defaultPlotSpec(data.dataset, 'heatmap'); spec.roles = { x: 'c0', series: 'c1', y: 'c2' };
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380); assert.equal(scene.error, null);
  // The first rect is the white background; every other rect is a cell.
  const cells = scene.primitives.filter(primitive => primitive.kind === 'rect').slice(1); assert.equal(cells.length, 1_000);
  // A slot is the spacing of the cells' positions (rounded to 0.001 px); with a single slot the cell keeps the 1 px gap of a large slot.
  for (const [position, size] of [['x', 'width'], ['y', 'height']]) {
    const at = [...new Set(cells.map(cell => cell[position]))].sort((a, b) => a - b), slot = at.length > 1 ? (at.at(-1) - at[0]) / (at.length - 1) : null;
    for (const cell of cells) assert.ok(slot === null ? cell[size] > 0.2 : cell[size] >= 0.75 * slot - 0.001, `${size} ${cell[size]} of slot ${slot}`);
  }
});
// Labels drawn for groups `G<index>`: their indices, and whether neighbours along an axis keep apart (0.6 em estimate).
const drawnLabels = (scene, anchor) => scene.primitives.filter(primitive => primitive.kind === 'text' && primitive.anchor === anchor && /^G\d+$/.test(primitive.text)).map(primitive => ({ ...primitive, index: Number(primitive.text.slice(1)) }));
const apart = (labels, along, extent) => labels.slice(1).every((label, index) => labels[index][along] + extent(labels[index]) / 2 <= label[along] - extent(label) / 2);
test('crowded category and heatmap labels are thinned to every k-th label and never overlap; sparse labels all stay', () => {
  const bars = dataFixture('Group,Value\n' + Array.from({ length: 104 }, (_, i) => `G${i},${1 + i % 3}`).join('\n')), bar = fixtureSpec(bars.dataset, 'bar'); bar.roles = { x: 'c0', y: 'c1' };
  const labels = drawnLabels(buildPlotScene(bars.source, bars.dataset, bar, 520, 380), 'middle'), step = labels[1].index;
  assert.ok(step > 1); assert.deepEqual(labels.map(label => label.index), Array.from({ length: Math.ceil(104 / step) }, (_, i) => i * step));
  assert.ok(apart(labels, 'x', label => label.text.length * label.size * 0.6));
  const heat = dataFixture('Group,Series,Value\n' + Array.from({ length: 1_000 }, (_, i) => `G${i},S,${1 + i % 7}`).join('\n'), undefined, [{ key: 'c0', name: 'Group', type: 'category', levels: null }]);
  const map = defaultPlotSpec(heat.dataset, 'heatmap'); map.roles = { x: 'c0', series: 'c1', y: 'c2' };
  const rows = drawnLabels(buildPlotScene(heat.source, heat.dataset, map, 520, 380), 'end'), rowStep = rows[1].index;
  assert.deepEqual(rows.map(label => label.index), Array.from({ length: Math.ceil(1_000 / rowStep) }, (_, i) => i * rowStep));
  assert.ok(apart(rows, 'y', label => label.size));
  const few = dataFixture('Group,Value\nG0,1\nG1,2\nG2,3'), small = fixtureSpec(few.dataset, 'bar'); small.roles = { x: 'c0', y: 'c1' };
  assert.deepEqual(drawnLabels(buildPlotScene(few.source, few.dataset, small, 520, 380), 'middle').map(label => label.index), [0, 1, 2]);
});
test('a dot-bar plot draws 100,000 points within the plot budget and exports; 100,001 marks are refused', () => {
  const dots = (rows, columns, groups = 1) => {
    const data = dataFixture(Array.from({ length: columns }, (_, c) => 'M' + c).join(',') + ',Group\n' + Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => (r * 7 + c) % 101).join(',') + ',G' + (r % groups)).join('\n'));
    const spec = defaultPlotSpec(data.dataset, 'dot-bar'); spec.layout = columns > 1 ? 'wide' : 'long';
    spec.roles = columns > 1 ? { values: Array.from({ length: columns }, (_, c) => 'c' + c) } : { x: 'c' + columns, y: 'c0' }; spec.appearance.legend = false;
    return { data, spec };
  };
  for (const [rows, groups] of [[100_000, 1], [100_000, 200]]) {
    const { data, spec } = dots(rows, 1, groups), scene = buildPlotScene(data.source, data.dataset, spec, 520, 380);
    assert.equal(scene.error, null, String(groups)); assert.equal(scene.observations.groups.length, groups);
    const project = { ...data.project, objects: [plotObject(spec)] }; assert.doesNotThrow(() => parseProject(project));
    assert.match(buildSvgExport(sceneToSvg(scene), project), /openbiofigure-metadata/);
  }
  const { data, spec } = dots(9_091, 11);
  assert.throws(() => buildPlotScene(data.source, data.dataset, spec, 520, 380), error => error.code === 'plot_marks' && error.message === 'The plot exceeds 100,000 marks. Reduce data or choose an aggregate.');
});
test('group colour overrides follow the group cap', () => {
  const spec = fixtureSpec(fixture.dataset, 'bar'), colors = count => Array.from({ length: count }, (_, index) => ({ level: JSON.stringify(['G' + index, null]), color: '#0072B2' }));
  for (const count of [51, 1_000]) assert.equal(plotSpecSchema.safeParse({ ...spec, appearance: { ...spec.appearance, groupColors: colors(count) } }).success, true, String(count));
  assert.equal(plotSpecSchema.safeParse({ ...spec, appearance: { ...spec.appearance, groupColors: colors(1_001) } }).success, false);
});

for (const type of PLOT_TYPES) test(type + ' matches its reviewed primitive snapshot', async () => {
  const fixture = dataFixture(), scene = buildPlotScene(fixture.source, fixture.dataset, fixtureSpec(fixture.dataset, type), 520, 380);
  const expected = JSON.parse(await readFile(new URL('./fixtures/plots/' + type + '.json', import.meta.url), 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify({primitives:scene.primitives, notices:scene.notices, error:scene.error})), expected);
});

test('Kruskal-Wallis with two groups requires an explicit two-group test', () => {
  const fixture = dataFixture(), spec = fixtureSpec(fixture.dataset, 'box'); spec.analysis = {test:'kruskal-wallis',pairing:'id',comparisons:'all',control:null,adjustment:'holm',alpha:.05,useAdjusted:true,label:'stars',hideNs:false};
  const scene = buildPlotScene(fixture.source, fixture.dataset, spec, 520, 380); assert.match(scene.error, /two-group test/); assert.equal(scene.result, null);
});

test('value transforms apply in order, exclude log of values ≤ 0, and are saved with the plot', () => {
  const data = dataFixture('Group,Value\nCtrl,10\nCtrl,30\nDrug,40\nDrug,0\nDrug,-5');
  const spec = fixtureSpec(data.dataset, 'bar'); spec.roles = { x: 'c0', y: 'c1' };
  const values = s => Object.fromEntries(prepareObservations(data.table, s).groups.map(g => [g.level, g.observations.map(o => +o.y.toFixed(6))]));
  assert.deepEqual(values({ ...spec, transforms: [{ kind: 'percent-control', control: 'Ctrl' }] }), { Ctrl: [50, 150], Drug: [200, 0, -25] });
  const logged = prepareObservations(data.table, { ...spec, transforms: [{ kind: 'log10' }] });
  assert.deepEqual(logged.groups.map(g => g.observations.length), [2, 1]);
  assert.equal(logged.exclusions.find(e => e.reason === 'log_nonpositive').count, 2);
  assert.deepEqual(values({ ...spec, transforms: [{ kind: 'minmax' }] }).Ctrl, [15 / 45, 35 / 45].map(v => +v.toFixed(6)));
  const z = values({ ...spec, transforms: [{ kind: 'zscore' }] }), all = [...z.Ctrl, ...z.Drug];
  assert.ok(Math.abs(all.reduce((a, b) => a + b, 0)) < 1e-5, 'z-scores have mean 0');
  assert.throws(() => prepareObservations(data.table, { ...spec, transforms: [{ kind: 'percent-control', control: 'Nope' }] }), /no group is named "Nope"/);
  assert.equal(plotSpecSchema.parse({ ...spec, transforms: [{ kind: 'log2' }, { kind: 'zscore' }] }).transforms.length, 2);
});

test('group order: alphabetical, by median, or custom', () => {
  const data = dataFixture('Group,Value\nb,5\nc,1\na,3');
  const spec = fixtureSpec(data.dataset, 'bar'); spec.roles = { x: 'c0', y: 'c1' };
  const order = o => prepareObservations(data.table, { ...spec, order: o }).groups.map(g => g.level);
  assert.deepEqual(order(undefined), ['b', 'c', 'a']);
  assert.deepEqual(order({ sort: 'alphabetical' }), ['a', 'b', 'c']);
  assert.deepEqual(order({ sort: 'median' }), ['b', 'a', 'c']);
  assert.deepEqual(order({ sort: 'custom', custom: ['c', 'a'] }), ['c', 'a', 'b'], 'groups missing from a custom order follow it');
});

test('100% stacked bars fill each bar to 100, and count tests run on stacked bars', () => {
  const data = dataFixture('Arm,Outcome,n\nDrug,Yes,12\nDrug,No,5\nPlacebo,Yes,7\nPlacebo,No,9');
  const spec = fixtureSpec(data.dataset, 'stacked-bar'); spec.roles = { x: 'c0', series: 'c1', y: 'c2' }; spec.aggregate = 'sum'; spec.error = 'none';
  spec.options = { proportion: true }; spec.analysis = { ...analysisConfig('chi-square'), showGlobal: true };
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380);
  assert.equal(scene.error, null);
  assert.ok(scene.primitives.some(p => p.kind === 'text' && p.text.startsWith('Chi-square: χ²(1)')), 'the chi-square result is printed on the plot');
  const bars = scene.primitives.filter(p => p.kind === 'rect' && p.fill !== '#FFFFFF');
  const drug = bars.slice(0, 2).reduce((sum, bar) => sum + bar.height, 0), placebo = bars.slice(2, 4).reduce((sum, bar) => sum + bar.height, 0);
  assert.ok(Math.abs(drug - placebo) < 0.5, 'both bars reach 100%');
});

test('well-plate heatmap places wells by ID and reports IDs off the plate', () => {
  const data = dataFixture('Well,Signal\nA1,1\nB02,2\nH12,3\nZ9,4');
  const spec = defaultPlotSpec(data.dataset, 'well-plate'); spec.roles = { x: 'c0', y: 'c1' }; spec.aggregate = 'mean';
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380);
  const wells = scene.primitives.filter(p => p.kind === 'circle');
  assert.equal(wells.length, 96);
  assert.equal(wells.filter(w => w.fill !== '#ECEFF1').length, 3);
  assert.ok(scene.notices.some(n => n.includes('1 rows have a well ID outside a 96-well plate')));
  assert.equal(buildPlotScene(data.source, data.dataset, { ...spec, options: { plate: '384', diverging: false } }, 520, 380).primitives.filter(p => p.kind === 'circle').length, 384);
});

test('a 4PL standard curve is drawn on a log X axis and reads unknowns back', () => {
  const rows = [[0.001, 3], [0.01, 6], [0.1, 16], [1, 50], [10, 85], [100, 96], [1000, 98], ['', 50], ['', 120]];
  const data = dataFixture('Conc,OD\n' + rows.map(row => row.join(',')).join('\n'));
  const spec = defaultPlotSpec(data.dataset, 'scatter'); spec.roles = { x: 'c0', y: 'c1' }; spec.fit = { model: '4pl', logX: true };
  const scene = buildPlotScene(data.source, data.dataset, spec, 520, 380);
  assert.equal(scene.error, null);
  assert.equal(scene.fits.length, 1);
  assert.ok(scene.primitives.some(p => p.kind === 'path' && p.fill === 'none'), 'the curve is drawn');
  assert.ok(scene.primitives.some(p => p.kind === 'text' && p.text.startsWith('EC50 = ')));
  assert.ok(['0.001', '1', '1000'].every(tick => scene.primitives.some(p => p.kind === 'text' && p.text === tick)), 'decade ticks on the log X axis');
  assert.equal(scene.unknowns.length, 2);
  assert.ok(Math.abs(scene.unknowns[0].x - 1) < 0.3, 'a mid response reads back near EC50');
  assert.equal(scene.unknowns[1].x, null, 'a response above the curve has no concentration');
  assert.equal(plotSpecSchema.parse(spec).fit.model, '4pl');
});
