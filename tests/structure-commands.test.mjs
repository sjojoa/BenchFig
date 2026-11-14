import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, commandReason, executeCommand } from '../app/src/editor/commands.ts';
import { ModelEditor, recorder, state } from './command-helpers.mjs';
import { createProject } from '../app/src/domain/project/factory.ts';

const command = id => COMMANDS.find(item => item.id === id);
const group = { count: 1, kind: 'group', locked: false };

test('entering and leaving a group follow the selection, inherited locks and the open group', () => {
  assert.equal(commandReason(command('command-enter-group'), state({ selection: group })), null);
  assert.equal(commandReason(command('command-enter-group'), state({ selection: { ...group, locked: true } })), 'Unlock the selection first.');
  assert.equal(commandReason(command('command-enter-group'), state({ selection: { count: 1, kind: 'rect', locked: false } })), 'Select a group first.');
  assert.equal(commandReason(command('command-exit-group'), state()), 'No group is open.');
  assert.equal(commandReason(command('command-exit-group'), state({ isolated: true })), null);
  const { calls, context } = recorder();
  assert.deepEqual(executeCommand('command-enter-group', undefined, state({ selection: group }), context), { ok: true });
  assert.deepEqual(executeCommand('command-exit-group', undefined, state({ isolated: true }), context), { ok: true });
  assert.deepEqual(calls.map(call => call[0]), ['editor.enterSelectedGroup', 'editor.exitGroup']);
});

test('a read-only figure refuses structure edits and opening groups, but an open group can still be left', () => {
  const readOnly = state({ selection: group, readOnly: true, isolated: true });
  for (const id of ['command-paste-in-place', 'command-paste-front', 'command-paste-behind', 'command-ungroup', 'command-group', 'command-enter-group'])
    assert.equal(commandReason(command(id), readOnly), 'This figure is being edited in another tab. Choose Edit here to take over.', id);
  assert.equal(commandReason(command('command-exit-group'), readOnly), null);
});

test('paste in place, in front and behind keep the copied position and stack relative to the selection, one step each', async () => {
  const project = createProject();
  const editor = new ModelEditor(project);
  editor.addRect(); editor.addEllipse(); editor.addText();
  const [rect, ellipse] = editor.objects();
  editor.selected = [rect.id];
  editor.copy();
  editor.selected = [ellipse.id];
  await editor.pasteInPlace('behind');
  assert.deepEqual(editor.objects().map(object => object.kind), ['rect', 'rect', 'ellipse', 'text']);
  editor.selected = [ellipse.id];
  await editor.pasteInPlace('front');
  assert.deepEqual(editor.objects().map(object => object.kind), ['rect', 'rect', 'ellipse', 'rect', 'text']);
  await editor.pasteInPlace('in-place');
  assert.equal(editor.objects().at(-1).kind, 'rect');
  assert.ok(editor.objects().filter(object => object.kind === 'rect').every(object => object.x === rect.x && object.y === rect.y));
  const { calls, context } = recorder();
  for (const id of ['command-paste-in-place', 'command-paste-front', 'command-paste-behind'])
    assert.deepEqual(executeCommand(id, undefined, state(), context), { ok: true });
  assert.deepEqual(calls.map(call => call.slice(0, 2)), [['editor.pasteInPlace', 'in-place'], ['editor.pasteInPlace', 'front'], ['editor.pasteInPlace', 'behind']]);
  assert.ok(['command-paste-in-place', 'command-paste-front', 'command-paste-behind'].every(id => command(id).history === 'step'));
});

test('the nested model enters and leaves groups one level at a time', () => {
  const editor = new ModelEditor(createProject());
  editor.add('group', { children: [] });
  assert.equal(editor.enterSelectedGroup(), true);
  assert.equal(editor.exitGroup(), true);
  assert.equal(editor.exitGroup(), false);
});

test('instance tint: strict parameters, one instance only, refused when locked, read-only or busy', () => {
  const instance = { count: 1, kind: 'component', locked: false }, set = command('command-set-tint');
  assert.equal(set.history, 'step');
  assert.equal(commandReason(set, state({ selection: instance })), null);
  assert.equal(commandReason(set, state({ selection: { ...instance, locked: true } })), 'Unlock the selection first.');
  assert.notEqual(commandReason(set, state({ selection: group })), null);
  assert.notEqual(commandReason(set, state({ selection: { ...instance, count: 2 } })), null);
  assert.equal(commandReason(set, state({ selection: instance, readOnly: true })), 'This figure is being edited in another tab. Choose Edit here to take over.');
  assert.notEqual(commandReason(set, state({ selection: instance, busy: true })), null);
  const { calls, context } = recorder();
  for (const bad of [{}, { tint: { color: '' } }, { tint: { color: '#ffffff', ref: 'Not an ID' } }, { tint: { color: '#ffffff', extra: 1 } }, { tint: '#ffffff' }])
    assert.equal(executeCommand('command-set-tint', bad, state({ selection: instance }), context).ok, false, JSON.stringify(bad));
  for (const tint of [{ color: '#ff0000' }, { color: '#087f8c', ref: 'accent' }, null])
    assert.deepEqual(executeCommand('command-set-tint', { tint }, state({ selection: instance }), context), { ok: true });
  assert.deepEqual(calls, [['editor.setInstanceTint', { color: '#ff0000' }], ['editor.setInstanceTint', { color: '#087f8c', ref: 'accent' }], ['editor.setInstanceTint', null]]);
});
