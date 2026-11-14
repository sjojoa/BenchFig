import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { FabricText, Group, IText, Point, Rect, setEnv } from '../vendor/fabric/dist/index.min.mjs';
import { sanitizeSvg } from '../app/src/domain/assets/sanitize.ts';
import { drawingGroup, loadDrawingParts } from '../app/src/editor/svgDrawing.ts';
import '../app/src/editor/FabricEditor.ts';

const dom = new JSDOM('<!doctype html>');
setEnv({ document: dom.window.document, window: dom.window, isTouchSupported: false, WebGLProbe: {}, dispose() {} });
const svg = body => sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="clip"><rect width="50" height="50"/></clipPath>' +
  '<clipPath id="inner"><rect width="20" height="20"/></clipPath></defs>' + body + '</svg>').svg;
const square = fill => '<rect width="40" height="40" fill="' + fill + '"/>';
const shade = '<path d="M0 0H30V30Z" fill="#bfbebe" style="mix-blend-mode:multiply"/>';

test('blended shapes and groups composite inside an isolated drawing and export their blending', async () => {
  const parts = await loadDrawingParts(svg(square('#82a0c4') + shade + '<g style="mix-blend-mode:overlay">' + square('#fff') + square('#000') + '</g>'));
  assert.deepEqual(parts.map(part => part.globalCompositeOperation), ['source-over', 'multiply', 'overlay']);
  // The overlay applies to its group as one layer, not to each shape in it.
  assert.ok(parts[2] instanceof Group);
  assert.deepEqual(parts[2].getObjects().map(part => part.globalCompositeOperation), ['source-over', 'source-over']);
  const drawing = drawingGroup(parts);
  assert.equal(drawing.needsItsOwnCache(), true);
  const exported = drawing.toSVG();
  assert.match(exported, /<g style="mix-blend-mode: multiply;">/);
  assert.match(exported, /<g style="mix-blend-mode: overlay; isolation: isolate;">/);
  assert.match(exported, /<g style="isolation: isolate;">/);
  assert.doesNotThrow(() => sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg">' + exported + '</svg>'));
});

test('a clipped or translucent group isolates blending inside it, and only then', async () => {
  const parts = await loadDrawingParts(svg(square('#82a0c4') + '<g clip-path="url(#clip)">' + shade + '</g><g opacity="0.5">' + shade + '</g><g clip-path="url(#clip)">' + square('#000') + '</g>'));
  assert.equal(parts.length, 4);
  for (const isolated of [parts[1], parts[2]]) {
    assert.ok(isolated instanceof Group);
    assert.equal(isolated.getObjects()[0].globalCompositeOperation, 'multiply');
  }
  assert.ok(!(parts[3] instanceof Group));
  assert.equal(drawingGroup([parts[0], parts[3]]).needsItsOwnCache(), false);
});

test('a clipped group with clipped content is clipped once as a group and keeps each inner clip', async () => {
  const [group, ...rest] = await loadDrawingParts(svg('<g clip-path="url(#clip)">' + square('#f00') + '<g clip-path="url(#inner)">' + square('#0f0') + '</g></g>'));
  assert.equal(rest.length, 0);
  assert.ok(group instanceof Group);
  const [outerOnly, inner] = group.getObjects();
  assert.equal(outerOnly.clipPath, undefined);
  assert.equal(inner.clipPath.width, 20);
  // The 50 x 50 clip at the origin, relative to the center of the 40 x 40 group.
  assert.equal(group.clipPath.width, 50);
  const center = group.clipPath.getCenterPoint();
  assert.deepEqual([center.x, center.y].map(Math.round), [5, 5]);
});

test('text is drawn directly, never from a cache of its own; each text baseline sits on the 1/64 grid the SVG export lays it out on', () => {
  // Text is measured on a canvas, which this document lacks: a fixed-advance stand-in.
  const getContext = dom.window.HTMLCanvasElement.prototype.getContext;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({ measureText: text => ({ width: text.length * 10 }), save() {}, restore() {} });
  try {
    const label = new IText('Synthetic values', { fontSize: 24 });
    assert.equal(label.shouldCache(), false);
    assert.equal(new FabricText('Label', { fontSize: 12 }).shouldCache(), false);
    // A line whose baseline is 5.49936 below the text's centre is drawn at 5.5, where the export lays it out.
    const text = new FabricText('x', { fontSize: 24 });
    let drawn;
    text._renderChars = (method, context, line, left, top) => { drawn = top; };
    const height = text.getHeightOfLine(0) / text.lineHeight, drop = height * text._fontSizeFraction;
    text._renderTextLine('fillText', {}, ['x'], 0, 5.49936 + drop, 0);
    assert.ok(Math.abs(drawn - drop - 5.5) < 1e-9, String(drawn - drop));
  } finally { dom.window.HTMLCanvasElement.prototype.getContext = getContext; }
});

test('a clipped group drawing text keeps the cache Fabric requires for its clip, and it and its clipped members render', async () => {
  // A stand-in 2D context: every drawing call is accepted, and text has a fixed advance.
  const getContext = dom.window.HTMLCanvasElement.prototype.getContext;
  const context = (canvas = dom.window.document.createElement('canvas')) => new Proxy({ canvas }, {
    get: (target, key) => key in target ? target[key] : key === 'measureText' ? text => ({ width: text.length * 10 }) : () => {},
    set: (target, key, value) => { target[key] = value; return true; },
  });
  dom.window.HTMLCanvasElement.prototype.getContext = function () { return context(this); };
  try {
    const [clipped, ...rest] = await loadDrawingParts(svg('<g clip-path="url(#clip)"><text x="4" y="20" font-size="12">Label</text>' +
      '<rect width="40" height="40" fill="#f00" clip-path="url(#inner)"/></g>'));
    assert.equal(rest.length, 0);
    assert.ok(clipped instanceof Group && clipped.clipPath);
    const [text, rect] = clipped.getObjects();
    assert.ok(text instanceof FabricText);
    assert.ok(rect.clipPath);
    const drawing = drawingGroup([clipped]);
    assert.equal(clipped.shouldCache(), true, 'a clipped group draws from the cache its clip needs, text and all');
    assert.equal(rect.shouldCache(), true, 'a clipped member keeps the cache its own clip needs');
    assert.equal(text.shouldCache(), false);
    assert.doesNotThrow(() => drawing.render(context()));
    assert.match(drawing.toSVG(), /Label/);
    // A group drawing text without a clip renders too.
    const plain = new Group([new FabricText('Label', { fontSize: 12 }), new Rect({ width: 10, height: 10 })]);
    assert.doesNotThrow(() => plain.render(context()));
  } finally { dom.window.HTMLCanvasElement.prototype.getContext = getContext; }
});

test('a translucent group drawing text composites its overlapping members once, as one layer at its opacity, as the SVG export does', () => {
  // A stand-in 2D context recording what each canvas is painted with, and at what opacity.
  const getContext = dom.window.HTMLCanvasElement.prototype.getContext, painted = [];
  const context = canvas => {
    const stack = [];
    return new Proxy({ canvas, globalAlpha: 1 }, {
      get: (target, key) => key in target ? target[key]
        : key === 'measureText' ? text => ({ width: text.length * 10 })
        : key === 'save' ? () => stack.push(target.globalAlpha)
        : key === 'restore' ? () => { target.globalAlpha = stack.pop() ?? 1; }
        : ['fill', 'fillText', 'drawImage'].includes(key) ? () => painted.push({ canvas, operation: key, alpha: target.globalAlpha })
        : () => {},
      set: (target, key, value) => { target[key] = value; return true; },
    });
  };
  dom.window.HTMLCanvasElement.prototype.getContext = function () { return context(this); };
  try {
    const square = () => new Rect({ width: 20, height: 20, fill: '#ff0000' });
    const group = new Group([square(), square(), new FabricText('Label', { fontSize: 12, top: 30 })], { opacity: 0.5 });
    assert.equal(group.shouldCache(), true, 'a translucent group drawing text keeps its own layer');
    assert.equal(new Group([new FabricText('Label', { fontSize: 12 })], { globalCompositeOperation: 'multiply' }).shouldCache(), true, 'so does a blended one');
    const page = dom.window.document.createElement('canvas');
    group.render(context(page));
    assert.deepEqual(painted.filter(item => item.canvas === page).map(item => [item.operation, item.alpha]), [['drawImage', 0.5]],
      'the page receives the composed group once, at the group opacity');
    const members = painted.filter(item => item.canvas !== page);
    assert.deepEqual(members.map(item => [item.operation, item.alpha]), [['fill', 1], ['fill', 1], ['fillText', 1]], 'its members are drawn opaque into its layer');
  } finally { dom.window.HTMLCanvasElement.prototype.getContext = getContext; }
});

test('a translucent group drawing text, scaled down, draws a uniform stroke whole into its layer, at the width the canvas strokes it', () => {
  // A stand-in 2D context that keeps its transform, recording where each canvas is filled or stroked and what it is drawn with.
  const getContext = dom.window.HTMLCanvasElement.prototype.getContext, painted = [];
  const multiply = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  const context = canvas => {
    const stack = [];
    let matrix = [1, 0, 0, 1, 0, 0];
    const state = { canvas, globalAlpha: 1, lineWidth: 1 };
    const calls = {
      measureText: text => ({ width: text.length * 10 }),
      getTransform: () => { const [a, b, c, d, e, f] = matrix; return { a, b, c, d, e, f }; },
      setTransform: (...values) => { matrix = values; },
      transform: (...values) => { matrix = multiply(matrix, values); },
      translate: (x, y) => { matrix = multiply(matrix, [1, 0, 0, 1, x, y]); },
      scale: (x, y) => { matrix = multiply(matrix, [x, 0, 0, y, 0, 0]); },
      rotate: angle => { matrix = multiply(matrix, [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]); },
      save: () => stack.push([state.globalAlpha, matrix]),
      restore: () => { [state.globalAlpha, matrix] = stack.pop() ?? [1, [1, 0, 0, 1, 0, 0]]; },
      fill: () => painted.push({ canvas, operation: 'fill', matrix }),
      stroke: () => painted.push({ canvas, operation: 'stroke', matrix, width: state.lineWidth }),
      drawImage: (image, x, y) => painted.push({ canvas, operation: 'drawImage', image, at: [x, y], alpha: state.globalAlpha }),
    };
    return new Proxy(state, {
      get: (target, key) => key in target ? target[key] : calls[key] ?? (() => {}),
      set: (target, key, value) => { target[key] = value; return true; },
    });
  };
  dom.window.HTMLCanvasElement.prototype.getContext = function () { return context(this); };
  try {
    const page = dom.window.document.createElement('canvas');
    page.width = 400; page.height = 200;
    // A 60 × 40 rectangle with a 20 px uniform stroke and a label, in a group drawn at a tenth of its size.
    const box = new Rect({ width: 60, height: 40, fill: '#ff0000', stroke: '#0000ff', strokeWidth: 20, strokeUniform: true });
    const label = new FabricText('Label', { fontSize: 12 });
    const group = new Group([label, box], { opacity: 0.5 });
    group.set({ width: 160, height: 60, originX: 'center', originY: 'center', left: 200, top: 100, scaleX: 0.1, scaleY: 0.1 });
    label.set({ originX: 'center', originY: 'center', left: -40, top: 0 });
    box.set({ originX: 'center', originY: 'center', left: 40, top: 0 });
    group.render(context(page));
    const [{ image: layer }] = painted.filter(item => item.canvas === page && item.operation === 'drawImage');
    const [fill] = painted.filter(item => item.canvas === layer && item.operation === 'fill');
    const [stroke] = painted.filter(item => item.canvas === layer && item.operation === 'stroke');
    assert.ok(fill && stroke, 'the rectangle is filled and stroked into the layer');
    // The outline is laid out in the rectangle's plane; Fabric strokes it at its width in the plane it strokes in.
    const half = stroke.width / 2, across = half * Math.hypot(stroke.matrix[0], stroke.matrix[1]), down = half * Math.hypot(stroke.matrix[2], stroke.matrix[3]);
    assert.ok(across > 9 && down > 9, `the stroke keeps its width on the device: ${JSON.stringify({ across, down })}`);
    const corners = [[-30, -20], [30, -20], [30, 20], [-30, 20]].map(([x, y]) => new Point(x, y).transform(fill.matrix));
    const reach = { left: Math.min(...corners.map(point => point.x)) - across, right: Math.max(...corners.map(point => point.x)) + across,
      top: Math.min(...corners.map(point => point.y)) - down, bottom: Math.max(...corners.map(point => point.y)) + down };
    assert.ok(reach.left >= 0 && reach.top >= 0 && reach.right <= layer.width && reach.bottom <= layer.height,
      `the whole stroke lies within the layer: ${JSON.stringify({ reach, width: layer.width, height: layer.height })}`);
  } finally { dom.window.HTMLCanvasElement.prototype.getContext = getContext; }
});
