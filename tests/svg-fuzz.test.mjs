import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSvg } from '../app/src/domain/assets/sanitize.ts';
import { InputError } from '../app/src/domain/security/input.ts';
import { xorshift } from './data-helpers.mjs';

// A small SVG grammar: allowed and hostile tags, attributes and values, nested to a bounded depth.
const TAGS = ['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient',
  'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'symbol', 'use', 'filter', 'feGaussianBlur', 'image', 'style', 'script',
  'foreignObject', 'a', 'animate', 'set', 'title', 'desc', 'iframe'];
const ATTRIBUTES = ['d', 'x', 'y', 'width', 'height', 'r', 'cx', 'cy', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'points', 'fill', 'stroke',
  'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'opacity', 'transform', 'id', 'href', 'xlink:href', 'style', 'clip-path', 'mask',
  'filter', 'offset', 'stop-color', 'viewBox', 'font-size', 'onload', 'onclick', 'onmouseover', 'begin', 'attributeName', 'to'];
const NUMBERS = ['0', '1', '-3', '0.5', '12.75', '1e3', '1e308', '-1e308', '1e999', 'NaN', 'Infinity', '-0', '.5', '5px', '10%', ''];
const VALUES = [
  () => '#a', () => 'url(#a)', () => 'url(https://tracker.invalid/a)', () => 'javascript:alert(1)', () => 'data:image/png;base64,AAAA',
  () => '#fff', () => 'red', () => 'none', () => 'currentColor', () => 'M0 0L10 10Z', () => 'M0 0 C 1 2 3 4 5 6',
  () => 'translate(1,2) rotate(30)', () => 'matrix(1,0,0,1,0,0)', () => 'fill:red', () => 'background:url(https://tracker.invalid)',
  () => 'mix-blend-mode:multiply', () => '0 0 10 10', () => '1,2 3,4 5,6', () => 'href', () => 'expression(alert(1))',
];
// Half of the documents draw only from plain drawing vocabulary, so the accepting branch is exercised too.
const SAFE = {
  tags: ['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'text'],
  attributes: ['x', 'y', 'width', 'height', 'r', 'cx', 'cy', 'fill', 'stroke', 'stroke-width', 'opacity', 'stroke-linecap', 'stroke-linejoin'],
  numbers: ['0', '1', '-3', '0.5', '12.75'],
  values: [() => '#fff', () => 'red', () => 'none', () => 'round', () => 'butt'],
};
const ANY = { tags: TAGS, attributes: ATTRIBUTES, numbers: NUMBERS, values: VALUES };
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

function element(random, depth, vocabulary) {
  const tag = random.pick(vocabulary.tags);
  const attributes = Array.from({ length: random.int(0, 4) }, () => {
    const name = random.pick(vocabulary.attributes);
    const value = random.chance(0.5) ? random.pick(vocabulary.numbers) : random.pick(vocabulary.values)();
    return ` ${name}="${escape(value)}"`;
  });
  const unique = [...new Map(attributes.map(attribute => [attribute.split('=')[0], attribute])).values()].join('');
  const children = depth > 3 ? [] : Array.from({ length: random.int(0, 3) }, () =>
    random.chance(0.2) ? escape(random.pick(['label', 'α β', '1 < 2', 'alert(1)'])) : element(random, depth + 1, vocabulary));
  return `<${tag}${unique}>${children.join('')}</${tag}>`;
}

function svgDocument(random) {
  const vocabulary = random.chance(0.5) ? SAFE : ANY;
  const body = Array.from({ length: random.int(1, 5) }, () => element(random, 0, vocabulary)).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">${body}</svg>`;
  // Some inputs are malformed on purpose.
  return random.chance(0.08) ? svg.slice(0, random.int(1, svg.length - 1)) : svg;
}

const external = text => /https?:/i.test(text.replace(/\sxmlns(?::\w+)?="[^"]*"/g, ''));

test('generated SVG is rejected with an InputError or sanitized to inert output that re-sanitizes identically', () => {
  let accepted = 0;
  for (const seed of [5, 271828, 0xfeedface]) {
    const random = xorshift(seed);
    for (let index = 0; index < 150; index++) {
      const input = svgDocument(random);
      const label = `seed ${seed} case ${index}: ${input.slice(0, 300)}`;
      let output;
      try { output = sanitizeSvg(input).svg; }
      catch (error) {
        assert.ok(error instanceof InputError, `${label} threw ${error?.constructor?.name}: ${error?.message}`);
        continue;
      }
      accepted++;
      assert.doesNotMatch(output, /<script|<foreignObject|<iframe|\son[a-z]+\s*=|javascript:|expression\(/i, label);
      assert.equal(external(output), false, label);
      assert.equal(sanitizeSvg(output).svg, output, label);
    }
  }
  // The grammar must also reach the accepting branch, or the property says nothing.
  assert.ok(accepted > 0);
});
