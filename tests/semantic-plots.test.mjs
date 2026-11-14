import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataFixture, fixtureSpec } from './data-helpers.mjs';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { parseLength, formatLength } from '../app/src/domain/geometry/units.ts';
import { buildPlotScene } from '../app/src/domain/plots/scene.ts';
import { INPUT_LIMITS } from '../app/src/domain/security/input.ts';

const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: '#ffffff', stroke: null, strokeWidth: 0 };

function figure(arrangement, text = 'Group,Value\nA,1\nA,2\nB,3\nB,4') {
  const fixture = dataFixture(text);
  const spec = fixtureSpec(fixture.dataset, 'bar');
  const plot = { ...base, id: 'chart', name: 'chart', kind: 'plot', x: 0, y: 0, width: 200, height: 150, plot: spec };
  const project = createProject();
  return { ...project, dataSources: [fixture.source], datasets: [fixture.dataset],
    components: [{ id: 'chart-card', name: 'Chart card', naturalSize: { width: 200, height: 150 }, object: plot }],
    objects: [
      { ...base, id: 'small', name: 'small', kind: 'component', x: 200, y: 200, width: 200, height: 150, fill: null, componentId: 'chart-card', tint: null },
      { ...base, id: 'large', name: 'large', kind: 'component', x: 600, y: 400, width: 200, height: 150, scaleX: 2, scaleY: 2, fill: null, componentId: 'chart-card', tint: null },
      // Each plot carries its own copy of the specification: project data is a tree, never shared objects.
      { ...base, id: 'row', name: 'row', kind: 'repeat', x: 300, y: 600, width: 400, height: 150, fill: null, source: { ...structuredClone(plot), id: 'row-chart' },
        arrangement },
    ] };
}

// The real preparation worker, driven as the browser drives it. The module binds its message handler
// to `self` once, so one stand-in serves every request of this file.
let response;
const worker = { onmessage: null, postMessage: value => { response = value; } };
async function prepare(project, measurements) {
  if (!worker.onmessage) {
    const previous = globalThis.self;
    globalThis.self = worker;
    try { await import('../app/src/workers/dataWorker.ts'); }
    finally { if (previous === undefined) delete globalThis.self; else globalThis.self = previous; }
  }
  response = undefined;
  worker.onmessage({ data: { kind: 'prepare-project', project, ...(measurements ? { measurements } : {}) } });
  return response;
}

test('plots inside component definitions and repeat sources are prepared at their composed size, in two passes', async () => {
  const project = parseProject(figure({ kind: 'linear', count: 3, spacingX: 210, spacingY: 0 }));
  const first = await prepare(project);
  assert.equal(first.ok, true, first.error);
  // One scene per drawn size: two instances (scale 1 and 2) and the repeat's source, each at its size.
  const sizes = value => value.plots.map(plot => [plot.id, plot.scene.width, plot.scene.height]).sort((a, b) => a.join().localeCompare(b.join()));
  assert.deepEqual(sizes(first.value), [['chart', 200, 150], ['chart', 400, 300], ['row-chart', 200, 150]]);
  const measurements = first.value.plots.flatMap(plot => plot.scene.primitives.filter(primitive => primitive.kind === 'text')
    .map(primitive => ({ id: plot.id, text: primitive.text, size: primitive.size, width: primitive.text.length * primitive.size * 0.5 })));
  assert.ok(measurements.length > 0);
  const second = await prepare(project, measurements);
  assert.equal(second.ok, true, second.error);
  assert.deepEqual(sizes(second.value), sizes(first.value));
});

test('a repeat of plots that exceeds the aggregate plot budget is refused before any copy is materialised', async () => {
  // 400 copies (a 20 × 20 grid, the largest a repeat allows) of a 20-group chart exceed the shared budget.
  const project = figure({ kind: 'grid', rows: 20, columns: 20, spacingX: 210, spacingY: 160 }, 'Group,Value\n' + Array.from({ length: 20 }, (_, index) => `G${index},${index + 1}`).join('\n'));
  for (const chart of [project.components[0].object, project.objects[2].source]) { chart.plot.roles = { x: 'c0', y: 'c1' }; chart.plot.appearance.legend = false; }
  const copy = project.objects[2].source;
  assert.ok(400 * buildPlotScene(project.dataSources[0], project.datasets[0], copy.plot, copy.width, copy.height).budget.elements > INPUT_LIMITS.plotElements);
  assert.throws(() => parseProject(project), error => error.code === 'plot_budget' || error.code === 'object_limit');
  const response = await prepare(project);
  assert.equal(response.ok, false);
  assert.equal(response.code, 'plot_budget');
});

test('display units: 89 mm is 336.378 px within 0.01, 0.5 pt is 2/3 px, and values stay pixels', () => {
  assert.ok(Math.abs(parseLength('89', 'mm') - 336.37795) < 0.01);
  assert.ok(Math.abs(parseLength('89mm') - 336.37795) < 0.01);
  assert.ok(Math.abs(parseLength('0.5pt') - 2 / 3) < 1e-9);
  assert.ok(Math.abs(parseLength('0.5', 'pt') - 2 / 3) < 1e-9);
  assert.equal(formatLength(336.3779528, 'mm', 4), '89');
  assert.equal(formatLength(336.3779528, 'mm', 2), '89');
  assert.equal(formatLength(1, 'mm', 4), '0.2646');
  assert.equal(parseLength('10mm + 2', 'mm'), parseLength('12mm'));
});
