import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, COMMAND_REASONS, commandReason, executeCommand } from '../app/src/editor/commands.ts';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { ProjectHistory } from '../app/src/domain/project/history.ts';
import * as layout from '../app/src/domain/geometry/layout.ts';
import { xorshift } from './data-helpers.mjs';
import { FIXTURES, ModelEditor, recorder } from './command-helpers.mjs';

const VALID = {
  'command-set-title': [{ title: 'Membrane transport' }, { title: '' }],
  'command-set-background': [{ color: '#fafafa' }],
  'command-nudge': [{ direction: 'left' }, { direction: 'down' }],
  'command-nudge-large': [{ direction: 'right' }, { direction: 'up' }],
  'command-arrange': [{ action: 'front' }, { action: 'back' }, { action: 'forward' }, { action: 'backward' }],
  'command-add-shape': [{ shapeId: 'rectangle' }, { shapeId: 'right-arrow' }],
  'command-add-scientific': [{ kind: 'panel' }, { kind: 'cell' }],
  'command-set-png-scale': [{ scale: 1 }, { scale: 4 }],
  'command-pan': [{ active: true }, { active: false }],
  'command-align': [{ mode: 'left' }, { mode: 'top', to: 'page' }, { mode: 'center', to: 'key', bounds: 'geometric' }],
  'command-distribute': [{ axis: 'horizontal' }, { axis: 'vertical', mode: 'edges' }, { axis: 'horizontal', mode: 'gap', gap: 15.118 }],
  'command-set-key-object': [{ id: null }, { id: 'model-1' }],
  'command-flip': [{ axis: 'x' }],
  'command-font-size': [{ delta: 2 }, { delta: -2 }],
  'command-proof-view': [{ mode: 'deuteranopia' }, { mode: 'none' }],
  'command-context-bar': [{ mode: 'pinned' }, { mode: 'auto' }],
  'command-update-selection': [{ opacity: 0.5 }, { x: 10, fill: '#ff0000' }, { angle: 30, name: 'Renamed' }],
};
const validParams = command => VALID[command.id] ?? [{}];

function junk(random) {
  const pool = [null, undefined, 0, -1, 1e308, -1e308, NaN, '', 'x'.repeat(20_000), true, [], [1, 2], {}, { a: 1 },
    { direction: 'sideways' }, { direction: 'left', extra: true }, { title: 7 }, { scale: 0 }, { scale: '2' }, { shapeId: 'script' },
    { color: 'red' }, { color: '#12345' }, { action: 'top' }, { active: 1 }, { kind: 'membrane', x: 1 }, Object.create(null),
    { mode: 'diagonal' }, { axis: 'horizontal', mode: 'gap' }, { opacity: 2 }, { x: Infinity }, { fill: 'x'.repeat(200) }, { delta: 0 }];
  return random.pick(pool);
}

test('every command against every fixture state with valid and junk parameters keeps the command contract', () => {
  const random = xorshift(0x5eed01);
  for (const command of COMMANDS) for (const [name, state] of Object.entries(FIXTURES)) {
    for (const params of [...validParams(command), junk(random), junk(random), junk(random)]) {
      for (const withEditor of [true, false]) {
        const { calls, context } = recorder({ editor: withEditor });
        let outcome;
        assert.doesNotThrow(() => { outcome = executeCommand(command.id, params, state, context); }, `${command.id} in ${name} (seed ${random.seed})`);
        assert.equal(typeof outcome.ok, 'boolean');
        if (!outcome.ok) {
          assert.deepEqual(calls, [], `${command.id} in ${name} ran despite ${outcome.reason}`);
          assert.ok(Object.values(COMMAND_REASONS).includes(outcome.reason));
          const parsed = command.params.safeParse(params === undefined ? {} : params);
          if (parsed.success) assert.equal(outcome.reason, commandReason(command, state, parsed.data));
        } else {
          assert.equal(commandReason(command, state, params === undefined ? {} : params), null);
          assert.ok(calls.every(([name]) => name !== 'onError'), command.id);
        }
      }
    }
  }
});

test('random command sequences keep the project valid, label each step and undo to the exact start', async () => {
  for (const seed of [11, 2026, 0xc0ffee]) {
    const random = xorshift(seed);
    const initial = parseProject(createProject());
    const model = new ModelEditor(initial, layout);
    const history = new ProjectHistory(initial);
    const restore = project => { model.project = structuredClone(project); model.selected = []; };
    const context = new Proxy({
      editor: () => model,
      nudgeStep: () => 1,
      undo: () => { const previous = history.undo(); if (previous) restore(previous); },
      redo: () => { const next = history.redo(); if (next) restore(next); },
      onError: error => assert.fail(`seed ${seed}: ${error.stack}`),
    }, { get: (target, name) => name in target ? target[name] : () => undefined });
    const length = random.int(1, 50);
    for (let step = 0; step < length; step++) {
      if (model.objects().length && random.chance(0.5))
        model.selected = model.objects().filter(() => random.chance(0.4)).map(object => object.id);
      const command = random.pick(COMMANDS);
      const params = random.chance(0.15) ? junk(random) : random.pick(validParams(command));
      const before = JSON.stringify(model.project);
      const state = { view: 'editor', busy: false, blockingDialog: false, selection: model.selection(), canUndo: history.canUndo,
        canRedo: history.canRedo, hasStyle: model.style !== null, keyObject: model.key !== null };
      const outcome = executeCommand(command.id, params, state, context);
      await new Promise(resolve => setImmediate(resolve));
      assert.doesNotThrow(() => parseProject(model.project), `seed ${seed} step ${step} ${command.id}`);
      if (!outcome.ok || command.history !== 'step') {
        if (!outcome.ok) assert.equal(JSON.stringify(model.project), before, `seed ${seed}: refused ${command.id} changed the figure`);
        continue;
      }
      if (JSON.stringify(model.project) === before) continue;
      history.push(model.project, command.label);
      assert.equal(history.undoLabel, command.label);
    }
    const final = structuredClone(model.project);
    let undone = 0;
    while (history.canUndo) { restore(history.undo()); undone++; }
    assert.deepEqual(model.project, initial, `seed ${seed}`);
    for (let index = 0; index < undone; index++) restore(history.redo());
    assert.deepEqual(model.project, final, `seed ${seed}`);
  }
});
