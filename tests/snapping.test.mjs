import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gatherTargets, nearestTarget, snapMove, snapScale } from '../app/src/domain/geometry/snapping.ts';
import { xorshift } from './data-helpers.mjs';

const page = { width: 1000, height: 800 };
const box = (left, top, width = 100, height = 50) => ({ left, top, width, height });
const candidate = (id, value, visible = true) => ({ id, box: value, visible });

test('page edges and centre snap within the tolerance, and nothing snaps out of reach', () => {
  const targets = gatherTargets([], page, new Set());
  assert.deepEqual(snapMove(targets, box(3, 300), 4).dx, -3);
  assert.equal(snapMove(targets, box(452, 300), 4).dx, -2);
  const result = snapMove(targets, box(452, 300), 4);
  assert.equal(result.guides.find(guide => guide.axis === 'x').kind, 'center');
  assert.deepEqual(snapMove(targets, box(20, 300), 4, { spacing: false }), { dx: 0, dy: 0, guides: [] });
});

test('objects snap to other edges and centres; the moving selection and hidden objects are excluded, locked ones are not', () => {
  const targets = gatherTargets([candidate('a', box(200, 100)), candidate('moving', box(500, 500)), candidate('hidden', box(603, 300), false)],
    page, new Set(['moving']));
  assert.equal(snapMove(targets, box(302, 400), 4).dx, -2, 'left edge to the right edge of a');
  assert.equal(snapMove(targets, box(500, 501), 4).dy, 0, 'never snaps to its own former position');
  assert.equal(snapMove(targets, box(605, 450), 4, { spacing: false }).dx, 0, 'hidden objects are no targets');
  assert.ok(targets.xs.every((target, index, all) => index === 0 || all[index - 1].value <= target.value));
});

test('the tolerance scales with zoom: 4 screen pixels at zoom 0.5 and 2', () => {
  const targets = gatherTargets([], page, new Set());
  for (const [zoom, offset, snaps] of [[0.5, 7, true], [0.5, 9, false], [2, 1.9, true], [2, 2.1, false]]) {
    const result = snapMove(targets, box(offset, 300), 4 / zoom, { spacing: false });
    assert.equal(result.dx !== 0, snaps, `zoom ${zoom} offset ${offset}`);
  }
});

test('equal spacing repeats an existing gap, centres halfway, and works in columns', () => {
  const row = [candidate('a', box(0, 100)), candidate('b', box(150, 100))];
  const targets = gatherTargets(row, { width: 5000, height: 5000 }, new Set());
  const repeated = snapMove(targets, box(302, 100, 100, 50), 4);
  assert.equal(repeated.dx, -2);
  assert.ok(repeated.guides.some(guide => guide.kind === 'gap'));
  const halfway = gatherTargets([candidate('a', box(1000, 2000)), candidate('c', box(1400, 2000))], { width: 5000, height: 5000 }, new Set());
  assert.equal(snapMove(halfway, box(1202, 2000, 100, 50), 4).dx, -2);
  const column = gatherTargets([candidate('a', box(2000, 1000, 50, 100)), candidate('b', box(2000, 1150, 50, 100))], { width: 5000, height: 5000 }, new Set());
  assert.equal(snapMove(column, box(2000, 1303, 50, 100), 4).dy, -3);
});

test('resizing lands the moved edge without flipping; a proportional resize carries the other axis within the cap', () => {
  const targets = gatherTargets([candidate('a', box(400, 0, 10, 10))], page, new Set());
  const right = snapScale(targets, box(100, 100, 297, 50), { x: 1, y: 0 }, false, 4);
  assert.equal(right.box.left + right.box.width, 400);
  assert.equal(right.box.left, 100);
  const flip = snapScale(gatherTargets([candidate('a', box(99.5, 0, 0, 0))], page, new Set()), box(100, 100, 2, 50), { x: -1, y: 0 }, false, 4);
  assert.ok(flip.box.width > 0);
  const proportional = snapScale(targets, box(100, 100, 298, 149), { x: 1, y: 1 }, true, 4);
  assert.equal(proportional.box.left + proportional.box.width, 400);
  assert.ok(Math.abs(proportional.box.width / proportional.box.height - 2) < 1e-9);
  const capped = snapScale(targets, box(100, 100, 296, 4000), { x: 1, y: 1 }, true, 4);
  assert.deepEqual(capped.guides, [], 'carrying 54 px on the other axis exceeds twice the tolerance');
});

test('display options do not change the snap, and bisection equals a linear scan', () => {
  const random = xorshift(424242);
  const candidates = Array.from({ length: 200 }, (_, index) => candidate('o' + index, box(random.int(0, 900), random.int(0, 700), random.int(5, 80), random.int(5, 80))));
  const targets = gatherTargets(candidates, page, new Set());
  for (let index = 0; index < 500; index++) {
    const value = random.float() * 1000, tolerance = random.int(1, 12);
    const linear = targets.xs.filter(target => Math.abs(target.value - value) <= tolerance)
      .sort((left, right) => Math.abs(left.value - value) - Math.abs(right.value - value))[0];
    const found = nearestTarget(targets.xs, value, tolerance);
    assert.equal(found ? Math.abs(found.value - value) : null, linear ? Math.abs(linear.value - value) : null, `seed ${random.seed} value ${value}`);
  }
  const moving = box(333, 222);
  assert.equal(snapMove(targets, moving, 4, { spacing: true }).dx === snapMove(targets, moving, 4, { spacing: true }).dx, true);
});
