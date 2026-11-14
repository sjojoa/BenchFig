import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { checkReparent, decompose, effectiveState, localMatrix, multiply, objectPath, reparent, replaceObject, walkObjects, worldMatrix }
  from '../app/src/domain/project/tree.ts';
import { InputError } from '../app/src/domain/security/input.ts';
import { gatherTargets, snapMove } from '../app/src/domain/geometry/snapping.ts';

const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false, fill: '#ffffff', stroke: '#263238', strokeWidth: 2 };
const rect = (id, x, y, extra = {}) => ({ ...base, id, name: id, kind: 'rect', x, y, width: 40, height: 20, ...extra });
const group = (id, x, y, children, extra = {}) => ({ ...base, id, name: id, kind: 'group', x, y, width: 200, height: 120, fill: null, stroke: null, strokeWidth: 0, children, ...extra });

// Page > outer (translated, rotated 30°, scaled 2) > inner (translated, rotated -15°, scale 1.5 × 0.5) > leaf.
function figure() {
  const project = createProject();
  project.objects = [
    rect('top', 600, 400),
    group('outer', 300, 250, [
      rect('sibling', -40, 10),
      group('inner', 30, -20, [rect('leaf', 12, 8), rect('hidden-leaf', -12, 8, { visible: false })], { angle: -15, scaleX: 1.5, scaleY: 0.5 }),
    ], { angle: 30, scaleX: 2, scaleY: 2 }),
    group('locked', 800, 500, [rect('under-lock', 0, 0)], { locked: true }),
  ];
  return parseProject(project);
}

const point = (matrix, x, y) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];

test('the tree is walked depth first with parents, depths and inherited hide and lock', () => {
  const project = figure();
  const seen = [];
  walkObjects(project.objects, (object, parent, depth) => seen.push(`${object.id}:${parent?.id ?? '-'}:${depth}`));
  assert.deepEqual(seen, ['top:-:0', 'outer:-:0', 'sibling:outer:1', 'inner:outer:1', 'leaf:inner:2', 'hidden-leaf:inner:2', 'locked:-:0', 'under-lock:locked:1']);
  assert.deepEqual(objectPath(project.objects, 'leaf').map(object => object.id), ['outer', 'inner', 'leaf']);
  assert.deepEqual(effectiveState(project.objects, 'under-lock'), { visible: true, locked: true });
  assert.deepEqual(effectiveState(project.objects, 'hidden-leaf'), { visible: false, locked: false });
  assert.equal(effectiveState(project.objects, 'missing'), null);
});

test('reparenting refuses cycles, missing objects, non-group targets and out-of-range indices before any change', () => {
  const project = figure();
  const before = JSON.stringify(project.objects);
  const refuse = (id, target, index, code) => assert.throws(() => checkReparent(project.objects, id, target, index),
    error => error instanceof InputError && error.code === code);
  refuse('outer', 'inner', 0, 'reparent_cycle');
  refuse('outer', 'outer', 0, 'reparent_cycle');
  refuse('ghost', null, 0, 'missing_object');
  refuse('leaf', 'top', 0, 'invalid_target');
  refuse('leaf', null, 4, 'invalid_index');
  refuse('leaf', null, -1, 'invalid_index');
  refuse('leaf', null, 1.5, 'invalid_index');
  assert.doesNotThrow(() => checkReparent(project.objects, 'leaf', null, 3));
  assert.equal(JSON.stringify(project.objects), before);
});

test('a reparented object keeps its document placement within 0.01 px through translated, rotated and scaled parents', () => {
  const project = figure();
  const corners = (objects, id) => {
    const world = worldMatrix(objects, id);
    const object = objectPath(objects, id).at(-1);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => point(world, sx * object.width / 2, sy * object.height / 2));
  };
  const original = corners(project.objects, 'leaf');
  // Out to the page, into the scaled outer group, then back into the inner group: placement never moves.
  const steps = [[null, 1], ['outer', 0], ['inner', 1]];
  let objects = project.objects;
  for (const [target, index] of steps) {
    objects = reparent(objects, 'leaf', target, index);
    corners(objects, 'leaf').forEach(([x, y], corner) => {
      assert.ok(Math.abs(x - original[corner][0]) <= 0.01 && Math.abs(y - original[corner][1]) <= 0.01, `${target}: corner ${corner}`);
    });
  }
  assert.deepEqual(objectPath(objects, 'leaf').map(object => object.id), ['outer', 'inner', 'leaf']);
  const leaf = objectPath(objects, 'leaf').at(-1);
  for (const field of ['x', 'y', 'angle', 'scaleX', 'scaleY'])
    assert.ok(Math.abs(leaf[field] - objectPath(project.objects, 'leaf').at(-1)[field]) < 1e-6, field);
  // The sibling and the parents are untouched by a move that only reorders.
  const reordered = reparent(project.objects, 'sibling', 'outer', 1);
  assert.deepEqual(objectPath(reordered, 'outer').at(-1).children.map(child => child.id), ['inner', 'sibling']);
  assert.deepEqual(worldMatrix(reordered, 'sibling').map(value => Math.round(value * 1e6)), worldMatrix(project.objects, 'sibling').map(value => Math.round(value * 1e6)));
  assert.deepEqual(parseProject({ ...project, objects }).objects.length, 3);
});

test('a move that would skew an object under an anisotropic rotated parent is refused', () => {
  const project = figure();
  // An upright object entering a group scaled 1.5 × 0.5 along rotated axes would need a skew, which the format cannot store.
  assert.throws(() => reparent(project.objects, 'top', 'inner', 0), error => error instanceof InputError && error.code === 'transform_limit');
  const matrix = multiply(localMatrix({ x: 5, y: 6, angle: 40, scaleX: 2, scaleY: 3 }), [1, 0, 0, 1, 0, 0]);
  const placement = decompose(matrix);
  assert.ok(Math.abs(placement.angle - 40) < 1e-9 && Math.abs(placement.scaleX - 2) < 1e-9 && Math.abs(placement.scaleY - 3) < 1e-9);
});

test('nested replacement by stable ID changes only that object', () => {
  const project = figure();
  const leaf = objectPath(project.objects, 'leaf').at(-1);
  const next = replaceObject(project.objects, 'leaf', { ...leaf, name: 'Replaced' });
  assert.equal(objectPath(next, 'leaf').at(-1).name, 'Replaced');
  assert.equal(objectPath(project.objects, 'leaf').at(-1).name, 'leaf');
  assert.deepEqual(objectPath(next, 'sibling').at(-1), objectPath(project.objects, 'sibling').at(-1));
});

test('equal spacing considers group members in page coordinates; they are not edge targets', () => {
  // Members of a transformed group, already in page coordinates: two boxes 40 px apart.
  const members = [{ left: 100, top: 100, width: 20, height: 20 }, { left: 160, top: 100, width: 20, height: 20 }];
  const targets = gatherTargets([], { width: 1000, height: 800 }, new Set(), [], members);
  assert.equal(targets.boxes.length, 2);
  assert.ok(!targets.xs.some(target => target.value === 100 || target.value === 160), 'members only take part in spacing');
  const moved = snapMove(targets, { left: 218, top: 100, width: 20, height: 20 }, 4);
  assert.equal(moved.dx, 2, 'the next box lands at the same 40 px gap');
});
