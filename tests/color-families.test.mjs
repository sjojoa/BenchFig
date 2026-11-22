import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colorFamilies, hexToOklch, oklchToHex, recolorFamily } from '../app/src/domain/styles/colorFamilies.ts';

test('a drawing\'s colours group by hue; recolouring a family keeps each shade lighter or darker than its base', () => {
  // Three purples (dark outline-ish, base, highlight), two blues and a near-black outline.
  const families = colorFamilies([
    { hex: '#7b1fa2', weight: 100 }, { hex: '#4a0072', weight: 20 }, { hex: '#ce93d8', weight: 10 },
    { hex: '#18ceff', weight: 60 }, { hex: '#0a9fd0', weight: 5 }, { hex: '#222222', weight: 8 },
  ]);
  assert.deepEqual(families.map(family => family.label), ['Colour 1', 'Colour 2', 'Outline']);
  const purple = families[0];
  assert.equal(purple.base, '#7b1fa2');
  assert.equal(purple.members.length, 3);
  const map = recolorFamily(purple, '#2e7d32');
  assert.equal(map['#7b1fa2'], '#2e7d32');
  const l = hex => hexToOklch(hex).l;
  assert.ok(l(map['#4a0072']) < l('#2e7d32') && l(map['#ce93d8']) > l('#2e7d32'), 'shades keep their order');
  assert.ok(Math.abs(hexToOklch(map['#ce93d8']).h - hexToOklch('#2e7d32').h) < 8, 'and take the new hue');
  assert.equal(Object.keys(map).length, 3, 'other families are untouched');
  // Colour conversions round-trip.
  for (const hex of ['#000000', '#ffffff', '#d55e00', '#0072b2']) assert.equal(oklchToHex(hexToOklch(hex)), hex);
});
