import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { HISTORY_BYTE_BUDGET, HISTORY_MIN_STEPS, ProjectHistory, assetContentIdentity } from '../app/src/domain/project/history.ts';
import { xorshift } from './data-helpers.mjs';

const drawing = (index, size = 100_000) => '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 ' +
  'L1 1 '.repeat(Math.ceil(size / 5)) + '"/><!--' + index + '--></svg>';
const asset = (id, svg = drawing(id)) => ({
  id: 'asset-' + id, title: 'Drawing ' + id, description: 'Schematic', keywords: ['cell'], category: 'Cells',
  source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-07' },
  creator: { name: 'Researcher', url: null },
  license: { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true },
  attribution: { text: 'Drawing by Researcher', modified: false, modificationNotes: null }, svg, verified: false,
});
const placed = (id, assetId, x = 100) => ({ id, name: 'Drawing', kind: 'svg', assetId, x, y: 100, width: 50, height: 50,
  scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0 });

function figure(drawings = 10) {
  const project = createProject();
  project.assets = Array.from({ length: drawings }, (_, index) => asset(index));
  project.objects = project.assets.map((item, index) => placed('object-' + index, item.id, 100 + index));
  return project;
}

test('asset SVG is stored once per asset ID, so nudges do not grow history with the drawings', () => {
  const project = figure(50);
  const history = new ProjectHistory(project);
  const first = history.bodyBytes;
  const svgBytes = project.assets.reduce((total, item) => total + item.svg.length, 0);
  for (let index = 0; index < 40; index++) {
    const next = history.current;
    next.objects[0].x += 1;
    history.push(next, 'Move');
  }
  assert.equal(history.sharedAssetCount, 50);
  // Each step carries the object list and asset metadata only, never the 5 MB of drawings: all 41
  // steps together weigh less than one copy of the drawings.
  assert.ok(history.bodyBytes <= 41 * (first + 100), `${history.bodyBytes} bytes`);
  assert.ok(history.bodyBytes < svgBytes, `${history.bodyBytes} of ${svgBytes} bytes`);
  assert.deepEqual(history.current.assets.map(item => item.svg), project.assets.map(item => item.svg));
});

test('recolouring keeps per-step provenance: undo and redo restore the modification metadata exactly', () => {
  const project = figure(2);
  const history = new ProjectHistory(project);
  const recoloured = history.current;
  recoloured.objects[0].fill = '#bc416e';
  recoloured.assets[0].attribution.modified = true;
  recoloured.assets[0].attribution.modificationNotes = 'Visual style adjusted in DrawPlotia.';
  recoloured.assets[0].verified = false;
  history.push(recoloured, 'Change style');
  const undone = history.undo();
  assert.deepEqual(undone, project);
  assert.equal(undone.assets[0].attribution.modified, false);
  assert.equal(undone.assets[0].attribution.modificationNotes, null);
  const redone = history.redo();
  assert.deepEqual(redone, recoloured);
  assert.equal(redone.assets[0].attribution.modificationNotes, 'Visual style adjusted in DrawPlotia.');
});

// The shell compares snapshots as JSON of the body with media and data sources serialized apart.
const body = ({ media, dataSources, ...rest }) => JSON.stringify(rest) + JSON.stringify([media, dataSources]);

test('a restored step keeps the exact field order, so content comparisons stay stable', () => {
  const project = figure(3);
  const history = new ProjectHistory(project);
  assert.equal(body(history.current), body(project));
  const next = history.current; next.metadata.title = 'Ordered';
  history.push(next);
  assert.equal(body(history.undo()), body(project));
});

test('a changed drawing under an existing asset ID is rejected', () => {
  const project = figure(1);
  const history = new ProjectHistory(project);
  const forged = history.current;
  forged.assets[0].svg = drawing('forged', 200);
  assert.throws(() => history.push(forged), /Asset identity changed/);
  assert.deepEqual(history.current, project);
  assert.equal(history.canUndo, false);
});

test('the byte budget drops the oldest steps but always keeps eight, under the 80-step ceiling', () => {
  assert.equal(HISTORY_BYTE_BUDGET, 64 * 1024 * 1024);
  assert.equal(HISTORY_MIN_STEPS, 8);
  const big = createProject();
  big.objects = Array.from({ length: 200 }, (_, index) => ({ ...placed('o' + index, 'none'), kind: 'rect', name: 'x'.repeat(200) }));
  big.objects.forEach(object => delete object.assetId);
  const tight = new ProjectHistory(big, 80, 1);
  for (let index = 0; index < 30; index++) { const next = tight.current; next.objects[0].x = index; tight.push(next); }
  assert.equal(tight.undoDepth, 8);
  const roomy = new ProjectHistory(big, 80, 1e12);
  for (let index = 0; index < 30; index++) { const next = roomy.current; next.objects[0].x = index; roomy.push(next); }
  assert.equal(roomy.undoDepth, 30);
  const ceiling = new ProjectHistory(createProject());
  for (let index = 0; index < 100; index++) { const next = ceiling.current; next.metadata.title = 'Step ' + index; ceiling.push(next); }
  assert.equal(ceiling.undoDepth, 80);
  const small = new ProjectHistory(createProject(), 2, 1);
  for (let index = 0; index < 5; index++) { const next = small.current; next.metadata.title = 'Step ' + index; small.push(next); }
  assert.equal(small.undoDepth, 2);
  // Dropped steps release the payloads only they referenced.
  const shared = new ProjectHistory(figure(1), 80, 1);
  for (let index = 0; index < 12; index++) {
    const next = shared.current;
    next.assets = [asset('step-' + index, drawing('step-' + index, 500))];
    next.objects = [placed('o', next.assets[0].id)];
    shared.push(next);
  }
  assert.equal(shared.undoDepth, 8);
  assert.equal(shared.sharedAssetCount, 9);
  assert.throws(() => new ProjectHistory(createProject(), 0), /positive/);
  assert.throws(() => new ProjectHistory(createProject(), 80, 0), /positive/);
});

test('each step carries its label for Undo and Redo, and a no-op push records nothing', () => {
  const history = new ProjectHistory(createProject());
  assert.equal(history.undoLabel, null);
  const moved = history.current; moved.metadata.title = 'Moved';
  history.push(moved, 'Move');
  const renamed = history.current; renamed.metadata.title = 'Renamed';
  history.push(renamed, 'Rename');
  assert.equal(history.undoLabel, 'Rename');
  history.push(history.current, 'Edit text');
  assert.equal(history.undoDepth, 2);
  assert.equal(history.undoLabel, 'Rename');
  history.undo();
  assert.equal(history.undoLabel, 'Move');
  assert.equal(history.redoLabel, 'Rename');
  history.redo();
  assert.equal(history.undoLabel, 'Rename');
  assert.equal(history.redoLabel, null);
  // Replacing the present (a grid toggle, a restored step) keeps its label.
  const replaced = history.current; replaced.settings.grid.enabled = !replaced.settings.grid.enabled;
  history.replace(replaced);
  assert.equal(history.undoLabel, 'Rename');
});

test('image and data source stores keep their identity checks', () => {
  const project = createProject();
  project.media = [{ id: 'image-a', name: 'a.png', mimeType: 'image/png', data: 'AAAA', width: 1, height: 1 }];
  const history = new ProjectHistory(project);
  const changed = history.current; changed.media[0].data = 'BBBB';
  assert.throws(() => history.push(changed), /Image identity changed/);
});

test('the asset content identity changes with the drawing, not with the copy', () => {
  const svg = drawing('a', 1000);
  assert.equal(assetContentIdentity('a', svg), assetContentIdentity('a', String(svg)));
  assert.equal(assetContentIdentity('a', svg), assetContentIdentity('b', svg));
  assert.notEqual(assetContentIdentity('a', svg), assetContentIdentity('a', svg.replace('L1 1', 'L1 2')));
  assert.notEqual(assetContentIdentity('a', svg), assetContentIdentity('a', svg + ' '));
});

test('random edit sequences undo to the exact start and redo to the exact end', () => {
  for (const seed of [1, 77, 4242]) {
    const random = xorshift(seed);
    const initial = figure(4);
    const history = new ProjectHistory(initial);
    let current = structuredClone(initial);
    for (let step = 0; step < 60; step++) {
      const next = structuredClone(current);
      const object = random.pick(next.objects);
      const change = random.int(0, 3);
      if (change === 0) object.x += random.int(-20, 20);
      else if (change === 1) object.opacity = random.int(0, 10) / 10;
      else if (change === 2) { const target = random.pick(next.assets); target.attribution.modified = true; target.attribution.modificationNotes = 'Edit ' + step; }
      else next.metadata.title = 'Title ' + random.int(0, 5);
      history.push(next, 'Step ' + step);
      current = history.current;
    }
    const end = body(history.current);
    let depth = 0;
    while (history.canUndo) { history.undo(); depth++; }
    assert.equal(body(history.current), body(initial), `seed ${seed}`);
    for (let index = 0; index < depth; index++) history.redo();
    assert.equal(body(history.current), end, `seed ${seed}`);
  }
});
