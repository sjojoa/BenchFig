import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endShape, fitStretch, legacyArrowToLine, lineGeometry, lineGeometryBudget, lineStretch } from '../app/src/domain/geometry/lineGeometry.ts';
import { createProject } from '../app/src/domain/project/factory.ts';
import { migrateProject } from '../app/src/domain/project/migrations.ts';
import { FORMAT_VERSION, parseProject } from '../app/src/domain/project/schema.ts';
import { InputError } from '../app/src/domain/security/input.ts';
import { createTemplateProject } from '../app/src/domain/templates/templates.ts';

const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const numbers = d => d.match(/-?\d+(\.\d+)?/g).map(Number);

function version4(objects) {
  const { displayUnit, export: exportSettings, ...document } = createProject().document;
  void displayUnit; void exportSettings;
  const current = createProject();
  return { formatVersion: '4.0.0', metadata: current.metadata, document, objects, assets: [], media: [], dataSources: [], datasets: [],
    settings: { grid: current.settings.grid, locale: 'en' } };
}

test('the arrow end at a 3 px stroke and scale 1 is the fixed format 4 head: 16 long, 14 wide, shaft 15 short', () => {
  const head = endShape('arrow', { x: 100, y: 0 }, { x: 1, y: 0 }, 3, 1);
  assert.deepEqual(numbers(head.d), [100, 0, 84, 7, 84, -7]);
  assert.equal(head.filled, true);
  assert.equal(head.retreat, 15);
  const doubled = endShape('arrow', { x: 0, y: 0 }, { x: 0, y: 1 }, 6, 1);
  assert.deepEqual(numbers(doubled.d), [0, 0, -14, -32, 14, -32]);
  assert.equal(endShape('open-arrow', { x: 0, y: 0 }, { x: 1, y: 0 }, 3, 2).filled, false);
  assert.equal(endShape('bar', { x: 0, y: 0 }, { x: 1, y: 0 }, 3, 1).filled, false);
  assert.equal(endShape('none', { x: 0, y: 0 }, { x: 1, y: 0 }, 3, 1), null);
});

// The points of a path, read independently of the code that wrote it: line ends as given, and a dot
// (two half-circle arcs) by the extremes of its circle.
function outlinePoints(d) {
  const points = [];
  let current = null;
  for (const [, command, body] of d.matchAll(/([MLAZ])([^MLAZ]*)/g)) {
    const values = (body.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    if (command === 'M' || command === 'L') { current = { x: values[0], y: values[1] }; points.push(current); }
    if (command === 'A') {
      const next = { x: values[5], y: values[6] }, radius = values[0], centre = { x: (current.x + next.x) / 2, y: (current.y + next.y) / 2 };
      points.push({ x: centre.x - radius, y: centre.y - radius }, { x: centre.x + radius, y: centre.y + radius }, next);
      current = next;
    }
  }
  return points;
}
// The size of a straight line's box along `axis` as the editor's box is defined: symmetric about the
// line's origin, as far as any outline point reaches, plus half the stroke of the stroked parts.
function outlineSize(points, strokeWidth, ends, axis) {
  const { shaft, heads } = lineGeometry(points, 'straight', strokeWidth, ends);
  const parts = [{ d: shaft, stroke: strokeWidth / 2 }, ...heads.map(head => ({ d: head.d, stroke: head.filled ? 0 : strokeWidth / 2 }))];
  return 2 * Math.max(...parts.map(part => Math.max(...outlinePoints(part.d).map(point => Math.abs(point[axis]))) + part.stroke));
}
// A stretch of `points` along the stretched axes, parameterised by the span of its stretched coordinates
// (the largest magnitude they take) and solved against the independent outline size.
function stretchTo(points, strokeWidth, ends, stretch, axis, target) {
  const domain = lineStretch(points, stretch, axis, 5e5, true);
  const outline = kind => { const shape = endShape(kind, { x: 0, y: 0 }, { x: 1, y: 0 }, strokeWidth, ends.scale); return shape ? Math.max(shape.reach, shape.retreat) : 0; };
  const size = span => outlineSize(domain.at(span), strokeWidth, ends, axis);
  const fit = fitStretch({ size, target, lowest: domain.lowest, highest: domain.highest, reach: domain.reach, turning: domain.turning,
    ends: Math.max(outline(ends.start), outline(ends.end)) });
  return { fit, at: domain.at, size, domain };
}
const arrowEnd = { start: 'none', end: 'arrow', scale: 1 };

test('each end outline lies within its reach of the tip, and reaches it, for every kind and direction', () => {
  for (const kind of ['arrow', 'open-arrow', 'bar', 'diamond'])
    for (const direction of [{ x: 1, y: 0 }, { x: 0.6, y: -0.8 }]) {
      const shape = endShape(kind, { x: 10, y: -4 }, direction, 3, 1.5);
      const farthest = Math.max(...outlinePoints(shape.d).map(point => Math.hypot(point.x - 10, point.y + 4)));
      assert.ok(Math.abs(farthest - shape.reach) < 1e-5, `${kind}: ${farthest} against ${shape.reach}`);
    }
  // A dot whose far side touches the tip: its far side lies its diameter away (radius 4 units of 1.5 px).
  const dot = endShape('circle', { x: 10, y: -4 }, { x: 0.6, y: -0.8 }, 3, 1.5), radius = numbers(dot.d)[2];
  assert.ok(Math.abs(radius - 6) < 1e-9 && Math.abs(dot.reach - 2 * radius) < 1e-9);
});

test('a sloped arrow stretched along x reaches a width between the two branches of its box (13.5 px at 6.75 × 15)', () => {
  const { fit, at, size } = stretchTo([0, 0, 90, 15], 3, arrowEnd, { x: true, y: false }, 'x', 13.5);
  assert.equal(fit.status, 'exact');
  assert.ok(Math.abs(size(fit.stretch) - 13.5) <= 1e-6, `measured ${size(fit.stretch)}`);
  assert.ok(Math.abs(at(fit.stretch)[2] - 6.75) < 1e-5, `drawn to ${at(fit.stretch)[2]}`);
  // Further stretched, the box only grows: the solution is on the growing side.
  for (const factor of [1.001, 1.5, 10]) assert.ok(size(fit.stretch * factor) > 13.5);
});

test('mirrored, transposed and translated slanted lines, both axes, linked and single-axis stretches, other ends', () => {
  const cases = [
    [[0, 0, -90, 15], 3, arrowEnd, { x: true, y: false }, 'x', 13.5],
    [[0, 0, 15, 90], 3, arrowEnd, { x: false, y: true }, 'y', 13.5],
    [[20, 5, 110, 20], 3, arrowEnd, { x: true, y: false }, 'x', 60],
    [[-30, 40, 60, -10], 2, { start: 'circle', end: 'diamond', scale: 2 }, { x: false, y: true }, 'y', 37],
    [[-10, 0, 30, 80], 3, { start: 'bar', end: 'open-arrow', scale: 1 }, { x: true, y: true }, 'y', 40],
    [[0, 0, 90, 15], 3, arrowEnd, { x: true, y: true }, 'x', 50],
  ];
  for (const [points, strokeWidth, ends, stretch, axis, target] of cases) {
    const { fit, size } = stretchTo(points, strokeWidth, ends, stretch, axis, target);
    assert.equal(fit?.status, 'exact', JSON.stringify({ points, axis, target, fit }));
    assert.ok(Math.abs(size(fit.stretch) - target) <= 1e-6, JSON.stringify({ points, axis, measured: size(fit.stretch) }));
  }
});

test('the default arrow, a short open arrow and a 2e-300 px line reach their sizes; impossible sizes take the nearest', () => {
  const doubled = stretchTo([-90, 0, 90, 0], 3, arrowEnd, { x: true, y: true }, 'x', 366);
  assert.ok(doubled.fit.status === 'exact' && Math.abs(doubled.at(doubled.fit.stretch)[2] - 181.5) < 1e-5);
  const open = stretchTo([-90, 0, 90, 0], 3, { start: 'none', end: 'open-arrow', scale: 1 }, { x: true, y: false }, 'x', 20);
  assert.ok(open.fit.status === 'exact' && Math.abs(open.at(open.fit.stretch)[2] - 8.5) < 1e-5);
  const speck = stretchTo([-1e-300, 0, 1e-300, 0], 3, arrowEnd, { x: true, y: true }, 'x', 1000);
  assert.ok(speck.fit.status === 'exact' && Math.abs(speck.size(speck.fit.stretch) - 1000) <= 1e-6 && speck.at(speck.fit.stretch).every(Number.isFinite));
  // Below every size: the smallest, which no sampled stretch undercuts.
  const small = stretchTo([0, 0, 90, 15], 3, arrowEnd, { x: true, y: false }, 'x', 2);
  assert.equal(small.fit?.status, 'smallest');
  // Spans (the line's largest stretched coordinate) from 1e-15 of the coordinate limit to the limit.
  const highest = 5e5, lowest = highest * 1e-15;
  assert.deepEqual([small.domain.lowest, small.domain.highest], [lowest, highest]);
  for (let index = 0; index <= 2000; index++) {
    const span = Math.exp(Math.log(lowest) + (Math.log(highest) - Math.log(lowest)) * index / 2000);
    assert.ok(small.size(span) >= small.fit.size - 1e-5, `${span}: ${small.size(span)} < ${small.fit.size}`);
  }
  // Above every size within the coordinate limit: the largest.
  const large = stretchTo([-90, 0, 90, 0], 3, arrowEnd, { x: true, y: false }, 'x', 3e6);
  assert.equal(large.fit.status, 'largest');
  assert.ok(large.at(large.fit.stretch).every(value => Math.abs(value) <= 5e5 + 1e-6));
});

test('a steep arrow narrowed to just above its head width (W 14.1–14.3) reaches it within the bounded work', () => {
  const cases = [
    { points: [-90, 0, 90, 15], stretch: { x: true, y: false }, axis: 'x' },
    { points: [-90, 0, 90, -15], stretch: { x: true, y: false }, axis: 'x' },
    { points: [0, -90, 15, 90], stretch: { x: false, y: true }, axis: 'y' },
  ];
  for (const { points, stretch, axis } of cases) for (const target of [14.1, 14.2, 14.3]) {
    const label = JSON.stringify({ points, axis, target });
    const domain = lineStretch(points, stretch, axis, 5e5, true);
    const measure = span => outlineSize(domain.at(span), 3, arrowEnd, axis);
    // Feasible: a witness span, found by bisection independently of fitStretch, measures the target.
    let low = 1e-3, high = 1, witness = high;
    for (let step = 0; step < 200; step++) {
      const middle = (low + high) / 2;
      if (Math.abs(measure(middle) - target) < Math.abs(measure(witness) - target)) witness = middle;
      if (measure(middle) < target) low = middle; else high = middle;
    }
    assert.ok(Number.isFinite(witness) && domain.at(witness).every(Number.isFinite) && Math.abs(measure(witness) - target) <= 1e-6,
      `${label}: witness ${witness} measures ${measure(witness)}`);
    let measured = 0;
    const size = span => { measured++; return measure(span); };
    const fit = fitStretch({ size, target, lowest: domain.lowest, highest: domain.highest, reach: domain.reach, turning: domain.turning,
      ends: endShape('arrow', { x: 0, y: 0 }, { x: 1, y: 0 }, 3, 1).reach });
    assert.equal(fit?.status, 'exact', `${label}: ${JSON.stringify(fit)} after ${measured} measurements`);
    assert.ok(Math.abs(measure(fit.stretch) - target) <= 1e-6 && domain.at(fit.stretch).every(Number.isFinite), `${label}: measured ${measure(fit.stretch)}`);
    assert.ok(measured <= 20000, `${label}: ${measured} measurements`);
  }
});

test('lines slanted by a component too small for their ratio to be formed reach their sizes along either axis', () => {
  const cases = [
    // A level arrow whose end lies 5e-324 px off its axis (the ratio 180 / 5e-324 is infinite), the
    // controls at 1e-300 and 0, a ratio whose square overflows, and the same line transposed and mirrored.
    ...[5e-324, 1e-300, 0, 1e-200].map(offset => ({ points: [-90, 0, 90, offset], stretch: { x: true, y: false }, axis: 'x', target: 20, drawn: [-8.5, 0, 8.5, offset] })),
    { points: [0, -90, 5e-324, 90], stretch: { x: false, y: true }, axis: 'y', target: 20, drawn: [0, -8.5, 5e-324, 8.5] },
    { points: [90, 0, -90, 5e-324], stretch: { x: true, y: false }, axis: 'x', target: 20, drawn: [8.5, 0, -8.5, 5e-324] },
    // A line 2e-300 px wide stretched across: its ratio is tiny and its finished box an ordinary 100 px.
    { points: [-1e-300, -45, 1e-300, 45], stretch: { x: true, y: false }, axis: 'x', target: 100, drawn: [-48.5, -45, 48.5, 45] },
  ];
  for (const { points, stretch, axis, target, drawn } of cases) {
    const { fit, at, size } = stretchTo(points, 3, arrowEnd, stretch, axis, target);
    const label = JSON.stringify({ points, axis, fit });
    assert.equal(fit?.status, 'exact', label);
    assert.ok(Number.isFinite(fit.stretch) && Math.abs(size(fit.stretch) - target) <= 1e-6, `${label}: measured ${size(fit.stretch)}`);
    // The stretched coordinates land where the box needs them; the others are kept exactly.
    at(fit.stretch).forEach((value, index) => {
      const stretched = index % 2 === 0 ? stretch.x : stretch.y;
      assert.ok(stretched ? Math.abs(value - drawn[index]) < 1e-5 : value === drawn[index], `${label}: ${index} at ${value}`);
    });
  }
  // Ends 8e5 px apart and 6e-303 px across: the ratio is subnormal, the stretch near the largest double.
  const steep = stretchTo([-3e-303, -4e5, 3e-303, 4e5], 3, arrowEnd, { x: true, y: false }, 'x', 1000);
  assert.equal(steep.fit?.status, 'exact', JSON.stringify(steep.fit));
  assert.ok(Math.abs(steep.size(steep.fit.stretch) - 1000) <= 1e-6, `measured ${steep.size(steep.fit.stretch)}`);
  assert.ok(steep.at(steep.fit.stretch).every(value => Number.isFinite(value) && Math.abs(value) <= 5e5));
});

test('lines of tiny or subnormal coordinates reach 100 px by their span, where the factor that multiplies them is beyond the largest double', () => {
  const cases = [];
  for (const tiny of [1e-306, 1e-310, Number.MIN_VALUE]) {
    for (const linked of [false, true]) {
      cases.push({ points: [-tiny, 0, tiny, 0], stretch: { x: true, y: linked }, axis: 'x', drawn: [-48.5, 0, 48.5, 0] });
      cases.push({ points: [tiny, 0, -tiny, 0], stretch: { x: true, y: linked }, axis: 'x', drawn: [48.5, 0, -48.5, 0] });
      cases.push({ points: [0, -tiny, 0, tiny], stretch: { x: linked, y: true }, axis: 'y', drawn: [0, -48.5, 0, 48.5] });
    }
    // One end at the origin: the box is symmetric about it, so the tip lies at half the width.
    cases.push({ points: [0, 0, tiny, 0], stretch: { x: true, y: false }, axis: 'x', drawn: [0, 0, 50, 0] });
    // A line 90 px tall and 2·tiny wide stretched across: its turning ratio is far below any double.
    cases.push({ points: [-tiny, -45, tiny, 45], stretch: { x: true, y: false }, axis: 'x', drawn: [-48.5, -45, 48.5, 45] });
  }
  for (const { points, stretch, axis, drawn } of cases) {
    const { fit, at, size, domain } = stretchTo(points, 3, arrowEnd, stretch, axis, 100);
    const label = JSON.stringify({ points, stretch, axis, fit });
    assert.ok([domain.lowest, domain.highest, domain.reach].every(Number.isFinite) && domain.lowest < domain.highest, label);
    assert.ok(domain.turning === null || [domain.turning.along, domain.turning.across].every(value => Number.isFinite(value) && value > 0), label);
    assert.equal(fit?.status, 'exact', label);
    assert.ok(Math.abs(size(fit.stretch) - 100) <= 1e-6, `${label}: measured ${size(fit.stretch)}`);
    const finished = at(fit.stretch);
    assert.ok(finished.every(value => Number.isFinite(value) && Math.abs(value) <= 5e5), `${label}: ${JSON.stringify(finished)}`);
    finished.forEach((value, index) => assert.ok(Math.abs(value - drawn[index]) < 1e-5, `${label}: ${index} at ${value}`));
  }
  // The points the span gives keep their proportions, also when span / largest overflows.
  const offset = lineStretch([-1e-310, 0, 3e-310, 0], { x: true, y: false }, 'x', 5e5, true);
  const [left, , right] = offset.at(30);
  assert.ok(Math.abs(left + 10) < 1e-9 && right === 30, JSON.stringify(offset.at(30)));
  // No span: the stretched coordinates coincide, or are all zero.
  assert.equal(lineStretch([5, 0, 5, 40], { x: true, y: false }, 'x', 5e5, true), null);
  assert.equal(lineStretch([0, -40, 0, 40], { x: true, y: false }, 'x', 5e5, true), null);
});

test('the shaft stops short of filled ends and the ends follow the path direction', () => {
  const straight = lineGeometry([-50, 0, 50, 0], 'straight', 3, { start: 'none', end: 'arrow', scale: 1 });
  assert.equal(straight.shaft, 'M -50 0 L 35 0');
  assert.equal(straight.heads.length, 1);
  const both = lineGeometry([0, 0, 0, 100], 'straight', 3, { start: 'diamond', end: 'bar', scale: 1 });
  assert.equal(both.heads.length, 2);
  assert.equal(both.shaft, 'M 0 16 L 0 100');
  const elbow = lineGeometry([0, 0, 100, 60], 'elbow', 3, { start: 'none', end: 'arrow', scale: 1 });
  assert.equal(elbow.shaft, 'M 0 0 L 42.5 0 L 42.5 60 L 85 60');
  assert.deepEqual(lineGeometry([0, 0, 10, 0], 'straight', 2, undefined).heads, []);
});

test('generated line geometry is charged to the vector budget', () => {
  assert.deepEqual(lineGeometryBudget({ kind: 'line', points: [0, 0, 1, 1] }), { commands: 2, elements: 1 });
  assert.deepEqual(lineGeometryBudget({ kind: 'line', points: [0, 0, 1, 1], ends: { start: 'arrow', end: 'diamond', scale: 1 } }), { commands: 11, elements: 3 });
  assert.deepEqual(lineGeometryBudget({ kind: 'connector', points: [0, 0, 1, 1], routing: 'elbow', ends: { start: 'none', end: 'bar', scale: 1 } }), { commands: 6, elements: 2 });
});

test('a format 4 arrow migrates once to a line with an arrow end drawn in the same place', () => {
  const arrow = { ...base, id: 'arrow', name: 'Arrow', kind: 'arrow', x: 300, y: 200, width: 185, height: 15, scaleX: 2, scaleY: 2, angle: 30,
    fill: '#35545a', stroke: '#35545a', strokeWidth: 3, points: [0, 1.5, 185, 1.5] };
  const nested = { ...base, id: 'group', name: 'Group', kind: 'group', x: 500, y: 300, width: 200, height: 40, fill: null, stroke: null, strokeWidth: 0,
    children: [{ ...structuredClone(arrow), id: 'inner', x: 0, y: 0, scaleX: 1, scaleY: 1, angle: 0 }] };
  const migrated = migrateProject(version4([arrow, nested]));
  assert.equal(migrated.formatVersion, FORMAT_VERSION);
  const line = migrated.objects[0];
  assert.equal(line.kind, 'line');
  assert.deepEqual(line.points, [-91, 0, 92, 0]);
  assert.deepEqual(line.ends, { start: 'none', end: 'arrow', scale: 1 });
  assert.deepEqual([line.x, line.y, line.scaleX, line.scaleY, line.angle, line.strokeWidth, line.stroke], [300, 200, 2, 2, 30, 3, '#35545a']);
  assert.equal(migrated.objects[1].children[0].kind, 'line');
  assert.deepEqual(legacyArrowToLine({ ...arrow, width: 3 }).points, [-1.05, 0, 2.05, 0]);
  assert.deepEqual(migrated.styles.lines.map(style => style.id), ['activation', 'inhibition', 'dashed-interaction']);
  assert.deepEqual([migrated.guides, migrated.document.displayUnit, migrated.settings.guidesLocked], [[], 'px', false]);
  assert.deepEqual(parseProject(migrated), migrated);
  const kinds = objects => objects.flatMap(object => [object.kind, ...(object.children ? kinds(object.children) : [])]);
  assert.ok(!kinds(migrated.objects).includes('arrow'));
});

test('format 5 fields inside an older file, newer formats and non-objects are refused with an InputError', () => {
  const withRef = version4([{ ...base, id: 'r', name: 'R', kind: 'rect', x: 1, y: 1, width: 10, height: 10, fill: '#ffffff', fillRef: 'teal', stroke: null, strokeWidth: 0 }]);
  assert.throws(() => migrateProject(withRef), InputError);
  const withEnds = version4([{ ...base, id: 'l', name: 'L', kind: 'line', x: 1, y: 1, width: 10, height: 1, fill: null, stroke: '#000000', strokeWidth: 1,
    points: [0, 0, 10, 0], ends: { start: 'none', end: 'arrow', scale: 1 } }]);
  assert.throws(() => migrateProject(withEnds), InputError);
  assert.throws(() => migrateProject({ ...version4([]), guides: [] }), InputError);
  assert.throws(() => migrateProject({ ...createProject(), formatVersion: '7.0.0' }), error => error instanceof InputError && error.code === 'unsupported_version' && /newer version/.test(error.message));
  for (const value of [null, 3, 'text', [], [createProject()]]) assert.throws(() => migrateProject(value), InputError);
});

test('format 5 rejects stale style references, stale export panels and oversized dashes or guide lists', () => {
  const project = createProject();
  project.styles.colors = [{ id: 'teal', name: 'Teal', color: '#087f8c' }];
  const rect = { ...base, id: 'r', name: 'R', kind: 'rect', x: 1, y: 1, width: 10, height: 10, fill: '#087f8c', fillRef: 'teal', stroke: null, strokeWidth: 0 };
  assert.equal(parseProject({ ...project, objects: [rect] }).objects[0].fillRef, 'teal');
  assert.equal(parseProject({ ...project, objects: [{ ...rect, fill: '#087F8C' }] }).objects[0].fill, '#087F8C');
  assert.throws(() => parseProject({ ...project, objects: [{ ...rect, fill: '#000000' }] }), error => error.code === 'missing_style');
  assert.throws(() => parseProject({ ...project, objects: [{ ...rect, fillRef: 'gone' }] }), error => error.code === 'missing_style');
  assert.throws(() => parseProject({ ...project, objects: [{ ...rect, kind: 'text', text: 'T', fontFamily: 'IBM Plex Sans', fontSize: 9, fontWeight: 'normal', textAlign: 'left', textStyleRef: 'none' }] }), InputError);
  assert.throws(() => parseProject({ ...project, document: { ...project.document, export: { ...project.document.export, regions: ['r'] } }, objects: [rect] }), error => error.code === 'missing_region');
  assert.throws(() => parseProject({ ...project, objects: [{ ...rect, strokeStyle: { cap: 'butt', join: 'miter', dash: [1, 2, 3, 4, 5, 6, 7], dashOffset: 0 } }] }), InputError);
  assert.throws(() => parseProject({ ...project, guides: Array.from({ length: 201 }, (_, index) => ({ id: 'g' + index, axis: 'x', position: index })) }), InputError);
  assert.throws(() => parseProject({ ...project, guides: [{ id: 'g', axis: 'x', position: 1 }, { id: 'g', axis: 'y', position: 2 }] }), InputError);
  assert.throws(() => parseProject({ ...project, styles: { ...project.styles, colors: Array.from({ length: 65 }, (_, index) => ({ id: 'c' + index, name: 'C', color: '#000000' })) } }), InputError);
});

test('templates draw arrows as lines with arrow ends and stay valid', () => {
  const project = createTemplateProject('pathway-mechanism');
  const lines = project.objects.filter(object => object.kind === 'line' && object.ends?.end === 'arrow');
  assert.ok(lines.length > 0);
  assert.ok(project.objects.every(object => object.kind !== 'arrow'));
  assert.deepEqual(parseProject(project).objects.length, project.objects.length);
});
