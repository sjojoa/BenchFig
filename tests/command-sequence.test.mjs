import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommand, findCommand } from '../app/src/editor/commands.ts';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { readPortableProject } from '../app/src/domain/project/portable.ts';
import { buildProjectJson } from '../app/src/domain/export/exporters.ts';
import { ProjectHistory } from '../app/src/domain/project/history.ts';
import * as layout from '../app/src/domain/geometry/layout.ts';
import { xorshift } from './data-helpers.mjs';
import { ModelEditor } from './command-helpers.mjs';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="#087f8c" d="M0 0L20 0L10 20Z"/></svg>';

function fixture() {
  const project = createProject();
  project.assets = [{ id: 'private-asset', title: 'Receptor', description: 'Schematic', keywords: ['cell'], category: 'Cells',
    source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-07' }, creator: { name: 'Researcher', url: null },
    license: { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true },
    attribution: { text: 'Receptor by Researcher', modified: false, modificationNotes: null }, svg, verified: false }];
  project.objects = [{ id: 'drawing', name: 'Receptor', kind: 'svg', assetId: 'private-asset', x: 200, y: 200, width: 20, height: 20,
    scaleX: 4, scaleY: 4, angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0 }];
  return parseProject(project);
}

// Commands and parameters drawn by the generator: create, group, move, style, layout, undo and redo.
const STEPS = [
  ['command-add-rectangle', {}], ['command-add-text', {}], ['command-add-ellipse', {}], ['command-group', {}], ['command-ungroup', {}],
  ['command-nudge', { direction: 'right' }], ['command-nudge-large', { direction: 'down' }], ['command-duplicate', {}], ['command-delete', {}],
  ['command-update-selection', { fill: '#bc416e' }], ['command-update-selection', { opacity: 0.5 }], ['command-copy-style', {}],
  ['command-paste-style', {}], ['command-align', { mode: 'left' }], ['command-distribute', { axis: 'horizontal', mode: 'gap', gap: 12 }],
  ['command-set-key-object', { id: 'drawing' }], ['command-arrange', { action: 'front' }], ['command-undo', {}], ['command-redo', {}],
  ['save-reopen', {}],
];
const PROVENANCE = new Set(['command-update-selection', 'command-paste-style']);

test('fixed-seed command sequences keep every step valid, attributable and fully undoable', async () => {
  for (const seed of [7, 101, 4096, 77777]) {
    const random = xorshift(seed);
    const initial = fixture();
    const model = new ModelEditor(initial, layout);
    const history = new ProjectHistory(initial);
    const restore = project => { model.project = structuredClone(project); model.selected = []; };
    const context = new Proxy({
      editor: () => model, nudgeStep: () => 1,
      undo: () => { const previous = history.undo(); if (previous) restore(previous); },
      redo: () => { const next = history.redo(); if (next) restore(next); },
      onError: error => assert.fail(`seed ${seed}: ${error.stack}`),
    }, { get: (target, name) => name in target ? target[name] : () => undefined });
    const length = random.int(1, 50);
    for (let step = 0; step < length; step++) {
      const label = `seed ${seed} step ${step}`;
      if (model.objects().length && random.chance(0.6)) model.selected = model.objects().filter(() => random.chance(0.5)).map(object => object.id);
      const [id, params] = random.pick(STEPS);
      const provenance = JSON.stringify(model.project.assets.map(asset => asset.attribution));
      if (id === 'save-reopen') {
        // Saving and reopening through the portable reader returns the same figure.
        const reopened = readPortableProject(buildProjectJson(model.project));
        assert.deepEqual(reopened, parseProject(model.project), label);
        continue;
      }
      const command = findCommand(id);
      const state = { view: 'editor', busy: false, blockingDialog: false, selection: model.selection(), canUndo: history.canUndo,
        canRedo: history.canRedo, hasStyle: model.style !== null, keyObject: model.key !== null };
      const before = JSON.stringify(model.project);
      const outcome = executeCommand(id, params, state, context);
      await new Promise(resolve => setImmediate(resolve));
      // Strict schema: unique IDs, resolvable asset and connector references, bounded values.
      assert.doesNotThrow(() => parseProject(model.project), `${label} ${id}`);
      if (!PROVENANCE.has(id) && id !== 'command-undo' && id !== 'command-redo')
        assert.equal(JSON.stringify(model.project.assets.map(asset => asset.attribution)), provenance, `${label}: ${id} changed provenance`);
      if (outcome.ok && command.history === 'step' && JSON.stringify(model.project) !== before) history.push(model.project, command.label);
      // Undoing every step restores the exact start; redoing returns to this step.
      const current = structuredClone(model.project);
      let depth = 0;
      while (history.canUndo) { history.undo(); depth++; }
      assert.deepEqual(history.current, initial, label);
      for (let index = 0; index < depth; index++) history.redo();
      if (outcome.ok || id === 'command-undo' || id === 'command-redo') assert.deepEqual(history.current, current, label);
    }
  }
});
