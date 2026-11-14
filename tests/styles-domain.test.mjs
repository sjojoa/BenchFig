import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { addColorStyle, addTextStyle, applyStyle, deleteStyle, linkedCount, linkPlotGroupColor, redefineLineStyle, redefineTextStyle,
  setSwatchColor } from '../app/src/domain/styles/styles.ts';
import { compatibleAppearance, resolveAppearance } from '../app/src/editor/appearance.ts';
import { gatherTargets, snapMove } from '../app/src/domain/geometry/snapping.ts';
import { createScientificElement } from '../app/src/domain/scientific/elements.ts';

const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, strokeWidth: 1 };
const rect = (id, extra = {}) => ({ ...base, id, name: id, kind: 'rect', x: 100, y: 100, width: 40, height: 20, fill: '#087f8c', stroke: '#263238', ...extra });
const text = (id, extra = {}) => ({ ...base, id, name: id, kind: 'text', x: 200, y: 100, width: 60, height: 20, fill: '#263238', stroke: null, strokeWidth: 0,
  text: 'T', fontFamily: 'IBM Plex Sans', fontSize: 12, fontWeight: 'normal', textAlign: 'left', ...extra });

function figure() {
  const project = addColorStyle(createProject(), 'Teal', '#087f8c').project;
  project.objects = [
    rect('linked', { fillRef: 'teal' }),
    rect('unlinked'),
    { ...base, id: 'group', name: 'group', kind: 'group', x: 300, y: 300, width: 80, height: 40, fill: null, stroke: null, strokeWidth: 0,
      children: [rect('nested', { x: 0, y: 0, stroke: '#087f8c', strokeRef: 'teal', fill: '#ffffff' })] },
  ];
  return parseProject(project);
}

test('a swatch change updates linked fills and strokes at any depth in one change, and leaves the same hex unlinked alone', () => {
  const project = figure();
  assert.equal(linkedCount(project, 'colors', 'teal'), 2);
  const { project: next, affected } = setSwatchColor(project, 'teal', '#cc79a7');
  assert.equal(affected, 2);
  assert.equal(next.objects[0].fill, '#cc79a7');
  assert.equal(next.objects[1].fill, '#087f8c');
  assert.equal(next.objects[2].children[0].stroke, '#cc79a7');
  assert.deepEqual(parseProject(next), next);
  assert.equal(project.objects[0].fill, '#087f8c', 'the source project is not mutated');
});

test('deleting a swatch keeps the resolved colours and removes every link', () => {
  const { project, affected } = deleteStyle(figure(), 'colors', 'teal');
  assert.equal(affected, 2);
  assert.equal(project.objects[0].fill, '#087f8c');
  assert.equal(project.objects[0].fillRef, undefined);
  assert.equal(project.objects[2].children[0].strokeRef, undefined);
  assert.deepEqual(parseProject(project), project);
});

test('applying a swatch links the selection; a text style redefinition keeps local overrides', () => {
  let project = applyStyle(figure(), 'colors', 'teal', ['unlinked'], 'stroke').project;
  assert.deepEqual([project.objects[1].stroke, project.objects[1].strokeRef], ['#087f8c', 'teal']);
  project.objects.push(text('heading'), text('override'));
  project = addTextStyle(project, 'Heading', { fontSize: 12, fontWeight: 'normal' }).project;
  project = applyStyle(project, 'text', 'heading', ['heading', 'override']).project;
  project.objects.find(object => object.id === 'override').fontSize = 18;
  const { project: next, affected } = redefineTextStyle(parseProject(project), 'heading', { fontSize: 14, fontWeight: 600 });
  const heading = next.objects.find(object => object.id === 'heading'), override = next.objects.find(object => object.id === 'override');
  assert.equal(affected, 2);
  assert.deepEqual([heading.fontSize, heading.fontWeight], [14, 600]);
  assert.deepEqual([override.fontSize, override.fontWeight], [18, 600]);
  assert.equal(override.textStyleRef, 'heading');
});

test('line styles redefine linked lines, and the pathway interactions use them while they exist', () => {
  const project = createProject();
  const activation = createScientificElement('activation', 100, 100, project.styles.lines);
  assert.deepEqual([activation.lineStyleRef, activation.ends.end], ['activation', 'arrow']);
  const dashed = createScientificElement('dashed-interaction', 100, 200, []);
  assert.deepEqual([dashed.lineStyleRef, dashed.strokeStyle.dash], [undefined, [6, 4]]);
  project.objects = [activation, createScientificElement('inhibition', 100, 300, project.styles.lines)];
  const { project: next, affected } = redefineLineStyle(parseProject(project), 'activation', { strokeWidth: 3, ends: { start: 'none', end: 'open-arrow', scale: 1.5 } });
  assert.equal(affected, 1);
  assert.deepEqual([next.objects[0].strokeWidth, next.objects[0].ends.end], [3, 'open-arrow']);
  assert.equal(next.objects[1].ends.end, 'bar');
});

test('plot group colours link to swatches and follow them without changing the analysis', () => {
  const project = figure();
  project.objects.push({ ...base, id: 'plot', name: 'plot', kind: 'rect', x: 1, y: 1, width: 1, height: 1, fill: null, stroke: null });
  assert.equal(linkPlotGroupColor(project, 'missing', 'A', 'teal').affected, 0);
  assert.throws(() => linkPlotGroupColor(project, 'plot', 'A', 'gone'));
});

test('a pasted style falls back to its copied colour when its swatch was deleted meanwhile', () => {
  const styles = figure().styles;
  const copied = { fill: '#087f8c', fillRef: 'teal', opacity: 0.5 };
  assert.deepEqual(resolveAppearance(copied, styles), copied);
  assert.deepEqual(resolveAppearance(copied, { ...styles, colors: [] }), { fill: '#087f8c', opacity: 0.5 });
  assert.deepEqual(resolveAppearance({ fill: '#000000', fillRef: 'teal' }, styles), { fill: '#087f8c', fillRef: 'teal' });
  assert.deepEqual(compatibleAppearance(copied, 'line'), { opacity: 0.5 });
  assert.deepEqual(compatibleAppearance({ stroke: '#000000', strokeRef: 'teal', ends: { start: 'none', end: 'bar', scale: 1 } }, 'rect'), { stroke: '#000000', strokeRef: 'teal' });
});

test('ruler guides are snap targets with the same tolerance as edges', () => {
  const targets = gatherTargets([], { width: 1000, height: 800 }, new Set(), [{ axis: 'x', position: 333 }, { axis: 'y', position: 222 }]);
  const near = snapMove(targets, { left: 330, top: 219, width: 50, height: 50 }, 4);
  assert.deepEqual([near.dx, near.dy], [3, 3]);
  assert.deepEqual(near.guides.map(guide => guide.kind).sort(), ['guide', 'guide']);
  const far = snapMove(targets, { left: 320, top: 210, width: 50, height: 50 }, 4, { spacing: false });
  assert.deepEqual([far.dx, far.dy], [0, 0]);
});
