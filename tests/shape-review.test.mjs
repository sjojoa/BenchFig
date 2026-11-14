import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { SHAPE_DEFINITIONS, SHAPE_STYLE } from '../app/src/domain/shapes/registry.ts';
import { readPortableProject } from '../app/src/domain/project/portable.ts';

// The shape appearance review figure (every preset with a caption, 1610 × 1680) as the browser review
// opens it: it must be a valid portable project of the current format.
export function shapeReviewProject() {
  const project = createProject('custom', { width: 1610, height: 1680 });
  project.metadata.title = 'Shape appearance review';
  for (const [index, shape] of SHAPE_DEFINITIONS.entries()) {
    const x = (index % 7) * 230 + 115, y = Math.floor(index / 7) * 230 + 112;
    const base = { x, y, scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
    project.objects.push({ ...base, id: shape.id, name: shape.name, kind: 'shape', shapeId: shape.id,
      width: shape.width, height: shape.height, adjustment: 0.4, label: ['process', 'database', 'round-callout'].includes(shape.id) ? 'Sample text' : '', ...SHAPE_STYLE });
    project.objects.push({ ...base, y: y + 110, id: shape.id + '-caption', name: shape.name + ' caption', kind: 'text',
      text: shape.name, width: 220, height: 20, fontSize: 14, fontFamily: 'IBM Plex Sans', fontWeight: 400, textAlign: 'center', fill: '#263238', stroke: null, strokeWidth: 0 });
  }
  return project;
}

test('the shape appearance review figure is a valid portable project with every preset and caption', () => {
  const project = shapeReviewProject();
  let opened;
  assert.doesNotThrow(() => { opened = readPortableProject(JSON.stringify(project)); }, error => { throw new Error(`${error.code}: ${error.message}`); });
  assert.equal(opened.objects.filter(object => object.kind === 'shape').length, SHAPE_DEFINITIONS.length);
  assert.equal(opened.objects.length, SHAPE_DEFINITIONS.length * 2);
});
