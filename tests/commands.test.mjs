import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COMMANDS, COMMAND_GROUP_LABELS, COMMAND_REASONS, commandReason, commandStateFrom, executeCommand, findCommand, findShortcut,
  formatShortcut, matchesShortcut, shortcutKeys,
} from '../app/src/editor/commands.ts';
import { FIXTURES, recorder } from './command-helpers.mjs';

const english = JSON.parse(readFileSync(new URL('../app/src/i18n/resources/en/common.json', import.meta.url), 'utf8'));
const editorSource = readFileSync(new URL('../app/src/editor/FabricEditor.ts', import.meta.url), 'utf8');

test('registry IDs are unique, kebab-case and keep the existing palette element IDs', () => {
  const ids = COMMANDS.map(command => command.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^command-[a-z0-9-]+$/);
  // Browser suites address palette rows by these element IDs.
  for (const id of ['command-new-figure', 'command-open-project', 'command-add-text', 'command-add-arrow', 'command-add-panel',
    'command-create-chart', 'command-import-data', 'command-edit-plot', 'command-search-assets', 'command-open-layers',
    'command-publication-check', 'command-fit', 'command-export-svg', 'command-export-png', 'command-settings'])
    assert.equal(findCommand(id)?.palette, true, id);
});

test('every label, description, group and reason is a translated interface key', () => {
  const keys = COMMANDS.flatMap(command => [command.label, command.description]).filter(key => key && !key.startsWith('data:'));
  for (const key of [...keys, ...Object.values(COMMAND_GROUP_LABELS), ...Object.values(COMMAND_REASONS)])
    assert.ok(Object.hasOwn(english, key), key);
  // History step labels named by the editor are interface keys as well.
  const committed = [...editorSource.matchAll(/commit\("([^"]+)"\)/g)].map(match => match[1]);
  assert.ok(committed.includes('Edit text') && committed.includes('Move'));
  for (const label of [...committed, 'Move', 'Resize', 'Rotate', 'Change opacity', 'Change style', 'Rename', 'Crop image', 'Change connector',
    'Undo {{action}}', 'Redo {{action}}'])
    assert.ok(Object.hasOwn(english, label), label);
});

test('enablement reasons follow the selection, the history and the view', () => {
  const reason = (id, fixture) => commandReason(findCommand(id), FIXTURES[fixture]);
  assert.equal(reason('command-delete', 'no selection'), COMMAND_REASONS.noSelection);
  assert.equal(reason('command-delete', 'one object'), null);
  assert.equal(reason('command-delete', 'a locked object'), COMMAND_REASONS.locked);
  assert.equal(reason('command-nudge', 'a locked object'), COMMAND_REASONS.locked);
  assert.equal(reason('command-copy', 'a locked object'), null);
  assert.equal(reason('command-duplicate', 'a locked object'), null);
  assert.equal(reason('command-group', 'one object'), COMMAND_REASONS.needsTwo);
  assert.equal(reason('command-group', 'a multi-selection'), null);
  assert.equal(reason('command-ungroup', 'one object'), COMMAND_REASONS.needsGroup);
  assert.equal(reason('command-ungroup', 'a group'), null);
  assert.equal(reason('command-edit-plot', 'one object'), COMMAND_REASONS.needsPlot);
  assert.equal(reason('command-undo', 'no selection'), COMMAND_REASONS.nothingToUndo);
  assert.equal(reason('command-redo', 'the palette open'), COMMAND_REASONS.nothingToRedo);
  assert.equal(reason('command-undo', 'the palette open'), null);
  assert.equal(reason('command-add-text', 'home'), COMMAND_REASONS.noFigure);
  assert.equal(reason('command-new-figure', 'home'), null);
  assert.equal(reason('command-quick-actions', 'home'), null);
});

test('a load, a switch or a blocking dialog refuses every document command with the busy reason', () => {
  for (const fixture of ['busy', 'a blocking dialog']) for (const command of COMMANDS) {
    const reason = commandReason(command, FIXTURES[fixture]);
    if (command.whileBusy) continue;
    assert.equal(reason, COMMAND_REASONS.busy, `${command.id} in ${fixture}`);
  }
  // The project download keeps working during a switch; the shortcuts list closes only for a blocking dialog.
  assert.equal(commandReason(findCommand('command-save-project'), FIXTURES.busy), null);
  assert.equal(commandReason(findCommand('command-shortcuts'), FIXTURES.busy), null);
  assert.equal(commandReason(findCommand('command-shortcuts'), FIXTURES['a blocking dialog']), COMMAND_REASONS.busy);
  for (const command of COMMANDS.filter(command => command.history === 'step'))
    assert.ok(!command.whileBusy, command.id + ' changes the document and must wait');
});

test('rendered surfaces and dispatch share one busy rule: blocking dialogs count, the palette and shortcuts do not', () => {
  const figure = { selection: { count: 2, kind: 'rect', locked: false }, canUndo: true, canRedo: false, hasStyle: false, keyObject: false };
  const shell = { view: 'editor', switching: false, editorReady: true, processing: false, blockingDialog: false };
  const open = commandStateFrom(shell, figure);
  assert.equal(open.busy, false);
  // The delete confirmation (a blocking dialog): Undo is disabled with the busy reason on every surface.
  const confirming = commandStateFrom({ ...shell, blockingDialog: true }, figure);
  assert.equal(commandReason(findCommand('command-undo'), confirming), COMMAND_REASONS.busy);
  assert.equal(commandReason(findCommand('command-group'), confirming), COMMAND_REASONS.busy);
  for (const flags of [{ switching: true }, { editorReady: false }, { processing: true }])
    assert.equal(commandStateFrom({ ...shell, ...flags }, figure).busy, true, JSON.stringify(flags));
  // On Home a load in progress is not the editor's: Home commands stay available.
  assert.equal(commandStateFrom({ ...shell, view: 'home', editorReady: false }, figure).busy, false);
  // The rendered state and the dispatch-time state agree for every command and every parameter-free surface.
  for (const command of COMMANDS) {
    const { calls, context } = recorder();
    const outcome = executeCommand(command.id, undefined, confirming, context);
    if (!outcome.ok && outcome.reason !== COMMAND_REASONS.invalid) assert.equal(outcome.reason, commandReason(command, confirming), command.id);
    if (!command.whileBusy) assert.deepEqual(calls, [], command.id);
  }
});

test('parameter-dependent reasons: align, distribute and key-object commands', () => {
  const two = { ...FIXTURES['a multi-selection'], selection: { count: 2, kind: 'rect', locked: false } };
  const align = findCommand('command-align'), distribute = findCommand('command-distribute');
  assert.equal(commandReason(align, FIXTURES['one object'], { mode: 'left' }), COMMAND_REASONS.needsTwo);
  assert.equal(commandReason(align, FIXTURES['one object'], { mode: 'left', to: 'page' }), null);
  assert.equal(commandReason(align, two, { mode: 'left', to: 'key' }), COMMAND_REASONS.needsKey);
  assert.equal(commandReason(align, { ...two, keyObject: true }, { mode: 'left', to: 'key' }), null);
  assert.equal(commandReason(distribute, two, { axis: 'horizontal' }), COMMAND_REASONS.needsThree);
  assert.equal(commandReason(distribute, two, { axis: 'horizontal', mode: 'gap', gap: 15 }), null);
  assert.equal(commandReason(findCommand('command-paste-style'), FIXTURES['one object']), COMMAND_REASONS.needsStyle);
  assert.equal(commandReason(findCommand('command-paste-style'), { ...FIXTURES['one object'], hasStyle: true }), null);
  assert.equal(commandReason(findCommand('command-reset-crop'), FIXTURES['one object']), COMMAND_REASONS.needsImage);
  assert.equal(commandReason(findCommand('command-font-size'), FIXTURES['one object']), COMMAND_REASONS.needsText);
  const { calls, context } = recorder();
  assert.equal(executeCommand('command-distribute', { axis: 'horizontal', mode: 'gap' }, two, context).reason, COMMAND_REASONS.invalid);
  assert.equal(executeCommand('command-update-selection', { opacity: 1.5 }, FIXTURES['one object'], context).reason, COMMAND_REASONS.invalid);
  assert.equal(executeCommand('command-update-selection', { script: 'x' }, FIXTURES['one object'], context).reason, COMMAND_REASONS.invalid);
  assert.deepEqual(calls, []);
  assert.deepEqual(executeCommand('command-nudge', { direction: 'left' }, FIXTURES['one object'], context), { ok: true });
  assert.deepEqual(calls, [['editor.nudgeSelection', -1, 0]]);
});

test('junk parameters and unknown IDs never reach the editor and never throw', () => {
  const junk = [null, 1e308, '', [], { nested: { deep: { deeper: {} } } }, { direction: 'left', extra: 1 }, { title: 'x'.repeat(10_001) },
    { shapeId: '../../etc' }, { scale: 2.5 }, { active: 'yes' }, { color: 'url(https://tracker.invalid)' }, { kind: 'script' }];
  for (const command of COMMANDS) for (const params of junk) {
    const { calls, context } = recorder();
    const outcome = executeCommand(command.id, params, FIXTURES['the palette open'], context);
    if (outcome.ok) assert.fail(`${command.id} accepted ${JSON.stringify(params)}`);
    assert.equal(outcome.reason, COMMAND_REASONS.invalid, command.id);
    assert.deepEqual(calls, [], command.id);
  }
  for (const id of [undefined, null, 42, '', 'command-missing', '__proto__', 'constructor']) {
    const { calls, context } = recorder();
    assert.deepEqual(executeCommand(id, {}, FIXTURES['one object'], context), { ok: false, reason: COMMAND_REASONS.unknown });
    assert.deepEqual(calls, []);
  }
  const hostile = new Proxy({}, { ownKeys() { throw new Error('hostile'); }, get() { throw new Error('hostile'); } });
  const { context } = recorder();
  assert.doesNotThrow(() => executeCommand('command-nudge', hostile, FIXTURES['one object'], context));
});

test('valid parameters reach the editor exactly once', () => {
  const { calls, context } = recorder();
  assert.deepEqual(executeCommand('command-nudge-large', { direction: 'up' }, FIXTURES['one object'], context), { ok: true });
  assert.deepEqual(calls, [['editor.nudgeSelection', 0, -10]]);
  const shape = recorder();
  assert.equal(executeCommand('command-add-shape', { shapeId: 'right-arrow' }, FIXTURES['no selection'], shape.context).ok, true);
  assert.deepEqual(shape.calls, [['editor.addShape', 'right-arrow']]);
});

test('enablement is evaluated at dispatch time, not when the list was rendered', () => {
  const rendered = FIXTURES['the palette open'];
  assert.equal(commandReason(findCommand('command-add-text'), rendered), null);
  // A switch starts after the palette rendered; its dispatch is refused with the busy reason.
  const { calls, context } = recorder();
  assert.deepEqual(executeCommand('command-add-text', undefined, { ...rendered, busy: true }, context), { ok: false, reason: COMMAND_REASONS.busy });
  assert.deepEqual(calls, []);
});

test('failures inside a command are reported, never thrown', async () => {
  const errors = [];
  const throwing = new Proxy({ onError: error => errors.push(error) }, {
    get: (target, name) => name in target ? target[name] : () => { throw new Error('boom ' + String(name)); },
  });
  assert.deepEqual(executeCommand('command-fit', {}, FIXTURES['one object'], throwing), { ok: false, reason: COMMAND_REASONS.failed });
  const rejecting = { onError: error => errors.push(error), editor: () => ({ duplicate: () => Promise.reject(new Error('late')) }) };
  assert.deepEqual(executeCommand('command-duplicate', {}, FIXTURES['one object'], rejecting), { ok: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(errors.map(error => error.message), ['boom fit', 'late']);
  const reporterFails = { fit: () => { throw new Error('first'); }, onError: () => { throw new Error('second'); } };
  assert.doesNotThrow(() => executeCommand('command-fit', {}, FIXTURES['one object'], reporterFails));
});

const key = (key, modifiers = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...modifiers });

test('structured shortcuts resolve to exactly one command, with Ctrl or ⌘', () => {
  const resolve = (event, typing = false) => findShortcut(event, typing)?.command.id ?? null;
  assert.equal(resolve(key('z', { ctrlKey: true })), 'command-undo');
  assert.equal(resolve(key('z', { metaKey: true })), 'command-undo');
  assert.equal(resolve(key('Z', { ctrlKey: true, shiftKey: true })), 'command-redo');
  assert.equal(resolve(key('y', { ctrlKey: true })), 'command-redo');
  assert.equal(resolve(key('G', { ctrlKey: true, shiftKey: true })), 'command-ungroup');
  assert.equal(resolve(key('x', { ctrlKey: true })), 'command-cut');
  assert.equal(resolve(key('a', { metaKey: true })), 'command-select-all');
  assert.equal(resolve(key('a', { metaKey: true }), true), null); // a text field keeps its own select-all
  assert.equal(resolve(key('?', { shiftKey: true })), 'command-shortcuts');
  assert.equal(resolve(key('0')), 'command-fit');
  assert.equal(resolve(key('0', { ctrlKey: true })), null);
  assert.equal(resolve(key(' ')), 'command-pan');
  assert.deepEqual(findShortcut(key('ArrowLeft'), false).shortcut.params, { direction: 'left' });
  assert.equal(resolve(key('ArrowDown', { shiftKey: true })), 'command-nudge-large');
  // Paste comes from the paste event, `/` from the asset panel and Escape from the canvas editor.
  assert.equal(resolve(key('v', { ctrlKey: true })), null);
  assert.equal(resolve(key('/')), null);
  assert.equal(resolve(key('Escape')), null);
  // While typing, only Ctrl+K reaches the application.
  assert.equal(resolve(key('k', { ctrlKey: true }), true), 'command-quick-actions');
  assert.equal(resolve(key('z', { ctrlKey: true }), true), null);
  assert.equal(resolve(key('Delete'), true), null);
});

test('the generated shortcut list matches the handled bindings, without collisions', () => {
  const seen = new Map();
  for (const command of COMMANDS) for (const shortcut of command.shortcuts ?? []) {
    const signature = JSON.stringify([shortcut.key, Boolean(shortcut.mod), Boolean(shortcut.shift), Boolean(shortcut.alt)]);
    assert.ok(!seen.has(signature), `${command.id} reuses ${signature} of ${seen.get(signature)}`);
    seen.set(signature, command.id);
    const via = shortcut.via ?? 'keydown';
    if (via !== 'keydown' && via !== 'hold') continue;
    const event = key(shortcut.key, { ctrlKey: Boolean(shortcut.mod), shiftKey: Boolean(shortcut.shift), altKey: Boolean(shortcut.alt) });
    const match = findShortcut(event, false);
    assert.equal(match?.command.id, command.id, signature);
    assert.deepEqual(match.shortcut.params, shortcut.params);
    assert.ok(matchesShortcut(shortcut, event));
  }
  assert.deepEqual(shortcutKeys({ key: 'z', mod: true, shift: true }, false), ['Ctrl', 'Shift', 'Z']);
  assert.deepEqual(shortcutKeys({ key: 'z', mod: true, shift: true }, true), ['⌘', '⇧', 'Z']);
  assert.deepEqual(shortcutKeys({ key: 'ArrowLeft' }, false), ['←']);
  assert.equal(formatShortcut({ key: 'k', mod: true }, false), 'Ctrl+K');
  assert.equal(formatShortcut({ key: 'k', mod: true }, true), '⌘K');
  assert.equal(formatShortcut({ key: ' ', via: 'hold' }, false), 'Space');
});
