import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { migrateProject } from '../app/src/domain/project/migrations.ts';
import { readPortableProject } from '../app/src/domain/project/portable.ts';
import { buildProjectJson } from '../app/src/domain/export/exporters.ts';
import { InputError } from '../app/src/domain/security/input.ts';
import { xorshift } from './data-helpers.mjs';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><g fill="#087f8c"><path d="M0 0L20 0L10 20Z"/><circle cx="10" cy="8" r="3"/></g></svg>';
const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };

function seedProject() {
  const project = createProject();
  project.metadata.title = 'Fuzz seed αβ';
  project.assets = [{
    id: 'private-asset', title: 'Private drawing', description: 'Schematic', keywords: ['cell'], category: 'Cells',
    source: { provider: 'Private import', sourceUrl: null, assetUrl: null, retrievedAt: '2026-10-07' },
    creator: { name: 'Researcher', url: null },
    license: { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true },
    attribution: { text: 'Private drawing by Researcher', modified: false, modificationNotes: null }, svg, verified: false,
  }];
  project.objects = [
    { ...base, id: 'rect-a', name: 'Panel', kind: 'rect', x: 100, y: 100, width: 80, height: 40, fill: '#ffffff', stroke: '#263238', strokeWidth: 1 },
    { ...base, id: 'text-a', name: 'Label', kind: 'text', x: 200, y: 100, width: 90, height: 30, fill: '#263238', stroke: null, strokeWidth: 0,
      text: 'Receptor', fontFamily: 'IBM Plex Sans', fontSize: 20, fontWeight: 'normal', textAlign: 'left' },
    { ...base, id: 'svg-a', name: 'Drawing', kind: 'svg', assetId: 'private-asset', x: 300, y: 200, width: 20, height: 20, fill: null, stroke: null, strokeWidth: 0 },
    { ...base, id: 'link-a', name: 'Link', kind: 'connector', x: 200, y: 150, width: 100, height: 50, fill: null, stroke: '#263238', strokeWidth: 2,
      points: [-50, -25, 50, 25], start: { objectId: 'rect-a', site: 'right' }, end: { objectId: 'svg-a', site: 'left' }, routing: 'elbow' },
  ];
  return parseProject(project);
}

const PRINTABLE = '{}[]":,0123456789-+.eE truefalsnul\\/abcdefxyz#<>&\'éα\u0000\n';

function mutate(text, random) {
  const at = random.int(0, Math.max(0, text.length - 1));
  switch (random.int(0, 5)) {
    case 0: return text.slice(0, at) + random.pick([...PRINTABLE]) + text.slice(at + 1);
    case 1: return text.slice(0, at);
    case 2: return text.slice(0, at) + text.slice(Math.min(text.length, at + random.int(1, 40)));
    case 3: return text.slice(0, at) + random.pick(['{}', '[]', 'null', '1e308', '-0', '"\\u0000"', '{"__proto__":{}}', ',"extra":1']) + text.slice(at);
    case 4: { const end = Math.min(text.length, at + random.int(1, 60)); return text.slice(0, end) + text.slice(at, end) + text.slice(end); }
    default: { const flipped = String.fromCharCode(text.charCodeAt(at) ^ (1 << random.int(0, 6))); return text.slice(0, at) + flipped + text.slice(at + 1); }
  }
}

function checkInput(text, label) {
  let project;
  try { project = readPortableProject(text); }
  catch (error) {
    assert.ok(error instanceof InputError, `${label}: ${error?.constructor?.name}: ${error?.message}`);
    return false;
  }
  // Anything accepted is a valid project that validates to itself.
  assert.deepEqual(parseProject(project), project, label);
  return true;
}

test('mutated and truncated project files are accepted as valid projects or rejected with an InputError', () => {
  const original = buildProjectJson(seedProject());
  assert.equal(checkInput(original, 'unmutated seed'), true);
  for (const seed of [3, 1009, 0xbadf00d]) {
    const random = xorshift(seed);
    for (let index = 0; index < 120; index++) {
      let text = original;
      for (let count = random.int(1, 3); count > 0; count--) text = mutate(text, random);
      checkInput(text, `seed ${seed} case ${index}`);
    }
  }
});

test('mutations of legacy scaled objects and scaled groups keep the same contract', () => {
  const project = createProject();
  const rect = (id, extra) => ({ ...base, id, name: id, kind: 'rect', x: 100, y: 100, width: 60, height: 40, fill: '#ffffff', stroke: '#263238', strokeWidth: 2, ...extra });
  project.objects = [rect('native', { scaleX: 2, scaleY: 1 }), rect('uniform', { scaleX: 2, scaleY: 2, x: 300 }),
    { ...base, id: 'group', name: 'Group', kind: 'group', x: 500, y: 300, width: 62, height: 42, scaleX: 2, scaleY: 1, fill: null, stroke: null,
      strokeWidth: 0, children: [rect('child', { x: 0, y: 0 })] }];
  const original = buildProjectJson(parseProject(project));
  assert.equal(checkInput(original, 'legacy seed'), true);
  const random = xorshift(0x5ca1ed);
  for (let index = 0; index < 80; index++) checkInput(mutate(original, random), `legacy case ${index}`);
});

test('null, scalars, arrays and bounded malformed objects are rejected with an InputError, never a plain Error', () => {
  const inputs = [null, true, false, 0, -1, 1e308, '', 'project', [], [{}], [createProject()], {}, { formatVersion: null },
    { formatVersion: '5.0.0' }, { formatVersion: '4.0.0', objects: null }, { formatVersion: '9.0.0' }, { formatVersion: 5 },
    { formatVersion: '5.0.0', ...createProject(), objects: 'none' }, { ...createProject(), styles: null }, { ...createProject(), guides: [{}] }];
  const random = xorshift(0x5eed5);
  const vocabulary = [null, 0, -0, 1.5, 'x', true, [], {}, [null], { kind: 'line' }, { formatVersion: '4.0.0' }];
  for (let index = 0; index < 40; index++) {
    const object = {};
    for (let field = random.int(0, 6); field > 0; field--)
      object[random.pick(['formatVersion', 'metadata', 'document', 'objects', 'assets', 'styles', 'guides', 'settings', 'extra'])] = random.pick(vocabulary);
    inputs.push(object);
  }
  for (const [index, input] of inputs.entries()) {
    assert.throws(() => migrateProject(input), error => error instanceof InputError, `migrateProject case ${index}`);
    checkInput(JSON.stringify(input) ?? 'null', `top-level case ${index}`);
  }
});

test('mutations of format 5 styles, guides, line ends and export panels keep the same contract', () => {
  const project = createProject();
  project.styles.colors = [{ id: 'teal', name: 'Teal', color: '#087f8c' }];
  project.guides = [{ id: 'guide-a', axis: 'x', position: 120 }];
  project.objects = [
    { ...base, id: 'panel', name: 'Panel', kind: 'group', x: 200, y: 200, width: 100, height: 60, fill: null, stroke: null, strokeWidth: 0,
      children: [{ ...base, id: 'swatch-rect', name: 'Box', kind: 'rect', x: 0, y: 0, width: 80, height: 40, fill: '#087f8c', fillRef: 'teal',
        stroke: '#263238', strokeWidth: 1, cornerRadius: 4, strokeStyle: { cap: 'round', join: 'round', dash: [4, 2], dashOffset: 0 } }] },
    { ...base, id: 'arrow', name: 'Arrow', kind: 'line', x: 400, y: 300, width: 180, height: 14, fill: null, stroke: '#263238', strokeWidth: 2,
      points: [-90, 0, 90, 0], ends: { start: 'none', end: 'arrow', scale: 1 }, lineStyleRef: 'activation' },
  ];
  project.document.export = { rows: [{ format: 'png', dpi: 600, suffix: 'print', background: 'page' }], scope: 'panels', regions: ['panel'] };
  const original = buildProjectJson(parseProject(project));
  assert.equal(checkInput(original, 'format 5 seed'), true);
  const random = xorshift(0xf0f05);
  for (let index = 0; index < 80; index++) checkInput(mutate(original, random), `format 5 case ${index}`);
});

test('mutations of a shipped reference figure keep the same contract', () => {
  const original = readFileSync(new URL('../examples/cell-signaling.obf.json', import.meta.url), 'utf8');
  assert.equal(checkInput(original, 'cell-signaling'), true);
  const random = xorshift(20261014);
  for (let index = 0; index < 25; index++) checkInput(mutate(original, random), `cell-signaling case ${index}`);
});
