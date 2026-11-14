import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignOffsets, distributeOffsets, isNoop, unionBox } from '../app/src/domain/geometry/layout.ts';
import { parseLength } from '../app/src/domain/geometry/units.ts';

const box = (left, top, width, height) => ({ left, top, width, height });
const moved = (boxes, offsets) => boxes.map((item, index) => ({ ...item, left: item.left + offsets[index].dx, top: item.top + offsets[index].dy }));

test('align to the selection, the page or the key object; the key never moves', () => {
  const boxes = [box(10, 10, 50, 20), box(100, 40, 30, 30), box(200, 5, 10, 60)];
  assert.deepEqual(alignOffsets(boxes, 'left', unionBox(boxes)).map(offset => offset.dx), [0, -90, -190]);
  assert.deepEqual(alignOffsets([box(10, 10, 50, 20)], 'right', box(0, 0, 1000, 800))[0], { dx: 940, dy: 0 });
  const key = alignOffsets(boxes, 'middle', boxes[1]);
  assert.deepEqual(key[1], { dx: 0, dy: 0 });
  assert.ok(moved(boxes, key).every(item => item.top + item.height / 2 === 55));
});

test('a 4 mm gap distribution produces measurably equal gaps and keeps the anchor', () => {
  const gap = parseLength('4mm');
  const boxes = [box(300, 0, 80, 40), box(10, 0, 120, 40), box(700, 0, 30, 40)];
  const offsets = distributeOffsets(boxes, 'horizontal', 'gap', { gap, anchor: 0 });
  assert.deepEqual(offsets[0], { dx: 0, dy: 0 });
  const placed = moved(boxes, offsets).sort((left, right) => left.left - right.left);
  for (let index = 1; index < placed.length; index++)
    assert.ok(Math.abs(placed[index].left - (placed[index - 1].left + placed[index - 1].width) - gap) < 1e-9);
  assert.ok(Math.abs(gap - 15.118110236220472) < 1e-12);
});

test('equal centres and equal gaps need three objects and keep the outer objects in place', () => {
  const boxes = [box(0, 0, 10, 10), box(37, 0, 30, 10), box(200, 0, 20, 10)];
  const centers = moved(boxes, distributeOffsets(boxes, 'horizontal', 'centers'));
  assert.equal(centers[1].left + centers[1].width / 2, (5 + 210) / 2);
  const edges = moved(boxes, distributeOffsets(boxes, 'horizontal', 'edges'));
  assert.equal(edges[1].left - 10, 200 - (edges[1].left + 30));
  assert.ok(isNoop(distributeOffsets(boxes.slice(0, 2), 'vertical', 'centers')));
});

test('a no-op alignment reports no change below 1e-6 px', () => {
  const boxes = [box(10, 10, 50, 20), box(10, 40, 30, 30)];
  assert.ok(isNoop(alignOffsets(boxes, 'left', unionBox(boxes))));
  assert.ok(isNoop([{ dx: 5e-7, dy: -5e-7 }]));
  assert.ok(!isNoop([{ dx: 2e-6, dy: 0 }]));
});
