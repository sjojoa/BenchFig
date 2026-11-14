import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatLength, parseLength, parseNumber, roundTo, UNIT_PX } from '../app/src/domain/geometry/units.ts';

const close = (actual, expected, label) => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${label}: ${actual} ≠ ${expected}`);

test('lengths parse units, arithmetic, parentheses and a trailing unit for the whole expression', () => {
  const table = [
    ['12', 12], ['12mm', 12 * 96 / 25.4], ['3.5 in', 336], ['0.5pt', 0.5 * 96 / 72], ['10mm+2', 10 * 96 / 25.4 + 2],
    ['1080/2 px', 540], ['1080/2 mm', 540 * 96 / 25.4], ['(10+2)mm', 12 * 96 / 25.4], ['2*3mm', 2 * 3 * 96 / 25.4],
    ['-5', -5], ['1pc', 16], ['2.54cm', 96], [' 7 ', 7], ['.5', 0.5], ['1,5', 1.5], ['((1))', 1], ['12 MM', 12 * 96 / 25.4],
  ];
  for (const [input, expected] of table) close(parseLength(input), expected, input);
  close(parseLength('3', 'mm'), 3 * 96 / 25.4, 'default unit');
  assert.equal(roundTo(parseLength('89 mm'), 2), 336.38);
  assert.equal(formatLength(parseLength('89mm')), '336.38');
  assert.equal(formatLength(336, 'in'), '3.5');
  assert.equal(UNIT_PX.mm, 96 / 25.4);
});

test('invalid, unsafe or unbounded input is rejected without evaluation', () => {
  for (const input of ['', '12mm*3mm', '1/0', '2/(1-1)', '1 px px px', '12xx', 'mm', '(1', '1)', '1e999', '9999999', '-9999999',
    'alert(1)', 'constructor', '__proto__', '1;2', '1++', '2**3', 'Infinity', 'NaN', '((((((((((1))))))))))', 'x'.repeat(65), '5px/1mm*1mm*1mm'])
    assert.equal(parseLength(input), null, input);
  assert.equal(parseNumber('45mm'), null);
  close(parseNumber('90/2'), 45, 'plain arithmetic');
  // The parser never reaches for eval or Function.
  const source = readFileSync(new URL('../app/src/domain/geometry/units.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\beval\s*\(|new\s+Function|Function\s*\(/);
});
