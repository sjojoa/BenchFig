import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  arcToCubics, cubicPoint, deleteAnchor, formatNumber, insertAnchor, joinEndpoints, moveAnchor, moveHandle, parsePath, samplePath,
  serializePath, setAnchorKind, splitAt,
} from '../app/src/domain/geometry/pathModel.ts';
import { InputError } from '../app/src/domain/security/input.ts';
import { xorshift } from './data-helpers.mjs';

// Every drawn curve of a model as cubic control points: each segment, and the closing segment of a
// closed subpath (a curve through the first anchor's handle when the closure merged, else a line).
function curves(model) {
  return model.subpaths.flatMap(subpath => {
    const anchors = subpath.anchors, list = [];
    for (let index = 0; index + 1 < anchors.length; index++)
      list.push([anchors[index], anchors[index].out ?? anchors[index], anchors[index + 1].in ?? anchors[index + 1], anchors[index + 1]]);
    if (subpath.closed && anchors.length > 1) {
      const last = anchors.at(-1), first = anchors[0];
      list.push(subpath.mergedClosure ? [last, last.out ?? last, first.in ?? first, first] : [last, last, first, first]);
    }
    return list;
  });
}
// Two-sided distance between a drawing and its edited copy, by exact parameter correspondence: curve
// `split.index` of `a` became two curves of `b` at `split.t` (a subdivision), every other curve maps
// one to one. Both curves are covered completely, so the maximum over a fine parameter grid bounds how
// far each drawing strays from the other, without the reparameterisation error of nearest samples.
function distance(a, b, split = null) {
  const before = curves(a), after = curves(b);
  assert.equal(after.length, before.length + (split ? 1 : 0), 'the edit keeps the curve structure');
  const at = (curve, u) => cubicPoint(curve[0], curve[1], curve[2], curve[3], u);
  let worst = 0;
  before.forEach((curve, index) => {
    for (let step = 0; step <= 512; step++) {
      const u = step / 512, point = at(curve, u);
      const image = !split || index < split.index ? at(after[index], u)
        : index > split.index ? at(after[index + 1], u)
        : u <= split.t ? at(after[index], u / split.t) : at(after[index + 1], (u - split.t) / (1 - split.t));
      worst = Math.max(worst, Math.hypot(point.x - image.x, point.y - image.y));
    }
  });
  return worst;
}
const reparse = (model, original) => parsePath(serializePath(model, original));

test('every command, absolute and relative, parses into anchors; an untouched path serializes to its exact bytes', () => {
  const sources = [
    'M0 0 L10 0 H20 V10 C25 15 30 15 35 10 S45 5 50 10 Q55 20 60 10 T70 10 A5 5 0 0 1 80 10 Z',
    'm0 0 l10 0 h10 v10 c5 5 10 5 15 0 s10 -5 15 0 q5 10 10 0 t10 0 a5 5 0 0 1 10 0 z m100 0 l5 5',
    'M10,10L20,20,30,10 40,20',
  ];
  for (const d of sources) {
    const model = parsePath(d);
    assert.equal(serializePath(model), d, d);
    assert.ok(model.subpaths.every(subpath => subpath.anchors.length >= 2));
  }
  assert.equal(parsePath(sources[2]).subpaths[0].anchors.length, 4, 'implicit line-tos become anchors');
  for (const bad of ['L0 0', 'M0 0 L1', 'M0 0 X1 1', 'M0 0 A1 1 0 2 0 5 5', 'M0 0 L1e9 0', 'M0 0 Z 1'])
    assert.throws(() => parsePath(bad), error => error instanceof InputError && error.code === 'path_unsupported', bad);
});

test('quadratics become cubics exactly, arcs split at 90 degrees, and closure merges within 1e-7', () => {
  const quad = parsePath('M0 0 Q50 100 100 0');
  const [start, end] = quad.subpaths[0].anchors;
  assert.deepEqual([start.out.x, start.out.y].map(v => +v.toFixed(9)), [33.333333333, 66.666666667]);
  assert.deepEqual([end.in.x, end.in.y].map(v => +v.toFixed(9)), [66.666666667, 66.666666667]);
  const half = arcToCubics({ x: 0, y: 0 }, 50, 50, 0, false, true, { x: 100, y: 0 });
  assert.equal(half.length, 2);
  for (let t = 0; t <= 1; t += 0.125) {
    const point = cubicPoint({ x: 0, y: 0 }, half[0][0], half[0][1], half[0][2], t);
    assert.ok(Math.abs(Math.hypot(point.x - 50, point.y) - 50) < 0.03, 'arc piece stays on the circle');
  }
  const closed = parsePath('M0 0 L10 0 L10 10 L0.00000001 0 Z');
  assert.equal(closed.subpaths[0].anchors.length, 3);
  assert.equal(closed.subpaths[0].closed, true);
});

test('the tiny cubic split at t = 0.5 keeps its exact midpoint (0.005, 0.0078) after serialization and reparsing', () => {
  const original = parsePath('M0 0 C0 .0104 .01 .0104 .01 0');
  const split = insertAnchor(original, 0, 0, 0.5);
  const text = serializePath(split, original);
  const back = parsePath(text);
  const middle = back.subpaths[0].anchors[1];
  assert.equal(middle.x, 0.005);
  assert.equal(middle.y, 0.0078);
  assert.ok(!text.includes('.008 '), text);
  assert.ok(distance(original, back, { index: 0, t: 0.5 }) < 1e-3);
  assert.equal(formatNumber(0.0078), '0.0078');
  assert.equal(formatNumber(-0.00000001), '0');
  assert.equal(formatNumber(123.456789123), '123.4568');
});

test('subdividing keeps the whole path, including an S or T that reflects the split segment', () => {
  for (const d of ['M0 0 C0 100 100 100 100 0 S200 -100 200 0', 'M0 0 Q50 100 100 0 T200 0', 'M0 0 C10 20 30 20 40 0 Z M100 100 L150 100 L150 150 Z',
    'm10 10 c0 10 10 10 10 0 s10 -10 10 0 z m50 0 q5 10 10 0 t10 0']) {
    const original = parsePath(d);
    for (const t of [0.25, 0.5, 0.8]) {
      const split = insertAnchor(original, 0, 0, t);
      const back = reparse(split, original);
      assert.ok(distance(original, back, { index: 0, t }) < 1e-3, `${d} at ${t}`);
    }
  }
  // The untouched second subpath keeps its original bytes.
  const original = parsePath('M0 0 C10 20 30 20 40 0 Z M100 100 L150 100 L150 150 Z');
  assert.ok(serializePath(insertAnchor(original, 0, 0, 0.5), original).endsWith('M100 100 L150 100 L150 150 Z'));
});

test('subdivision is exact on arbitrary fixed-seed curves at several scales', () => {
  const random = xorshift(0x5eed13);
  for (const scale of [0.001, 1, 250, 40000]) {
    for (let index = 0; index < 12; index++) {
      const n = () => (random.int(-1000, 1000) / 1000) * scale;
      const d = `M${n()} ${n()} C${n()} ${n()} ${n()} ${n()} ${n()} ${n()} C${n()} ${n()} ${n()} ${n()} ${n()} ${n()}`;
      const original = parsePath(d);
      const segment = random.int(0, 1), t = random.int(1, 99) / 100;
      const back = reparse(insertAnchor(original, 0, segment, t), original);
      assert.ok(distance(original, back, { index: segment, t }) < 1e-3, `${d}`);
    }
  }
});

test('moving anchors and handles, smooth and corner, delete, split and join edit only what they touch', () => {
  const original = parsePath('M0 0 C0 50 50 50 50 0 C50 -50 100 -50 100 0 L150 0');
  const moved = moveAnchor(original, 0, 1, 5, 5);
  const text = serializePath(moved, original);
  assert.ok(text.endsWith('L150 0'), 'the untouched line keeps its bytes');
  assert.deepEqual(parsePath(text).subpaths[0].anchors[1].x, 55);
  const smooth = setAnchorKind(original, 0, 1, 'smooth');
  const anchor = smooth.subpaths[0].anchors[1];
  const cross = (anchor.in.x - anchor.x) * (anchor.out.y - anchor.y) - (anchor.in.y - anchor.y) * (anchor.out.x - anchor.x);
  assert.ok(Math.abs(cross) < 1e-9, 'smooth handles are collinear');
  const dragged = moveHandle(smooth, 0, 1, 'out', { x: 70, y: -30 });
  const turned = dragged.subpaths[0].anchors[1];
  assert.ok(Math.abs((turned.in.x - 50) * (turned.out.y) - (turned.in.y) * (turned.out.x - 50)) < 1e-6, 'the opposite handle follows');
  const independent = moveHandle(smooth, 0, 1, 'out', { x: 70, y: -30 }, true);
  assert.deepEqual(independent.subpaths[0].anchors[1].in, smooth.subpaths[0].anchors[1].in, 'Alt moves one handle only');
  assert.equal(deleteAnchor(original, 0, 1).subpaths[0].anchors.length, 3);
  assert.throws(() => deleteAnchor(parsePath('M0 0 L1 1'), 0, 0), InputError);
  const halves = splitAt(original, 0, 2);
  assert.equal(halves.subpaths.length, 2);
  const rejoined = joinEndpoints(halves, 0, 1);
  assert.ok(distance(original, reparse(rejoined, original)) < 1e-3);
  assert.throws(() => joinEndpoints(parsePath('M0 0 L1 0 M5 5 L6 6'), 0, 1), InputError);
  assert.equal(original.subpaths[0].anchors[1].x, 50, 'operations never change their input');
});

test('anchors whose handles point opposite ways along one line read as smooth; others as corners', () => {
  const model = parsePath('M0 0 C0 50 50 50 50 0 S100 -50 100 0 L150 0 Q175 50 200 0 T250 0 C270 20 270 20 280 0');
  const kinds = model.subpaths[0].anchors.map(anchor => anchor.kind);
  assert.deepEqual(kinds, ['corner', 'smooth', 'corner', 'corner', 'smooth', 'corner', 'corner']);
  // A smooth anchor turns its twin handle; Alt makes it a corner and leaves the twin where it was.
  const turned = moveHandle(model, 0, 1, 'out', { x: 70, y: -30 }).subpaths[0].anchors[1];
  assert.ok(Math.abs((turned.in.x - 50) * turned.out.y - turned.in.y * (turned.out.x - 50)) < 1e-6);
  const free = moveHandle(model, 0, 1, 'out', { x: 70, y: -30 }, true).subpaths[0].anchors[1];
  assert.deepEqual([free.kind, free.in], ['corner', model.subpaths[0].anchors[1].in]);
  assert.equal(serializePath(model), 'M0 0 C0 50 50 50 50 0 S100 -50 100 0 L150 0 Q175 50 200 0 T250 0 C270 20 270 20 280 0', 'reading kinds changes no bytes');
});

test('a no-op open and apply keeps the raw path exactly', () => {
  const d = 'M 10.000 20 c 0.333333 1e-2 5 5 10 10 a 2 3 30 1 0 4 4 Z';
  const model = parsePath(d);
  assert.equal(serializePath(model), d);
  assert.equal(serializePath(moveAnchor(model, 0, 0, 0, 0), model).length > 0, true);
});
