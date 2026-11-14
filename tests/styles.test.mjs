import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appearanceOf, compatibleAppearance } from '../app/src/editor/appearance.ts';
import { DEFAULT_PREFERENCES, normalizePreferences } from '../app/src/domain/preferences/preferences.ts';

const base = { id: 'a', name: 'A', x: 0, y: 0, width: 10, height: 10, scaleX: 1, scaleY: 1, angle: 0, opacity: 0.5, visible: true, locked: false,
  fill: '#123456', stroke: '#abcdef', strokeWidth: 3 };

test('copied appearance holds resolved values for the source kind only', () => {
  assert.deepEqual(appearanceOf({ ...base, kind: 'rect' }), { fill: '#123456', stroke: '#abcdef', strokeWidth: 3, opacity: 0.5 });
  const text = appearanceOf({ ...base, kind: 'text', text: 'T', fontFamily: 'STIX Two Text', fontSize: 14, fontWeight: 'normal', textAlign: 'center' });
  assert.deepEqual(text, { fill: '#123456', opacity: 0.5, fontFamily: 'STIX Two Text', fontSize: 14, textAlign: 'center' });
});

test('pasting applies each compatible field once and never erases artwork colours', () => {
  const copied = appearanceOf({ ...base, kind: 'text', text: 'T', fontFamily: 'STIX Two Text', fontSize: 14, fontWeight: 'normal', textAlign: 'center' });
  assert.deepEqual(compatibleAppearance(copied, 'rect'), { fill: '#123456', opacity: 0.5 });
  assert.deepEqual(compatibleAppearance(copied, 'line'), { opacity: 0.5 });
  assert.deepEqual(compatibleAppearance({ fill: null, stroke: null, opacity: 1 }, 'svg'), { opacity: 1 });
  assert.deepEqual(compatibleAppearance({ fill: null, opacity: 1 }, 'rect'), { fill: null, opacity: 1 });
  assert.deepEqual(compatibleAppearance(copied, 'image'), { opacity: 0.5 });
});

test('editor preferences default safely and reject out-of-range values', () => {
  assert.equal(DEFAULT_PREFERENCES.nudgeIncrement, 1);
  assert.equal(DEFAULT_PREFERENCES.scaleStrokes, false);
  assert.equal(DEFAULT_PREFERENCES.snapTolerancePx, 4);
  const hostile = normalizePreferences({ snapTolerancePx: 99, nudgeIncrement: -3, referencePoint: 'zz', proofView: 'xray', contextBar: 'floating', smartGuides: 'yes' });
  assert.equal(hostile.snapTolerancePx, 4);
  assert.equal(hostile.nudgeIncrement, 1);
  assert.equal(hostile.referencePoint, 'c');
  assert.equal(hostile.proofView, 'none');
  assert.equal(hostile.contextBar, 'auto');
  assert.equal(hostile.smartGuides, true);
  assert.deepEqual(normalizePreferences({ snapTolerancePx: 12, nudgeIncrement: 0.5, referencePoint: 'br', proofView: 'tritanopia', scaleStrokes: true }),
    { ...DEFAULT_PREFERENCES, snapTolerancePx: 12, nudgeIncrement: 0.5, referencePoint: 'br', proofView: 'tritanopia', scaleStrokes: true });
});
