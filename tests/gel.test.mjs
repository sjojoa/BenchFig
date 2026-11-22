import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { defaultGelSpec, gelObject, gelParts, parseBands } from '../app/src/domain/scientific/gel.ts';

test('a gel is drawn from its lanes: bands sit at their ladder size on a log scale, and the settings are saved', () => {
  assert.deepEqual(parseBands('3000, 1500:0.4 x 200:7'), [{ size: 3000, intensity: 1 }, { size: 1500, intensity: 0.4 }, { size: 200, intensity: 1 }]);
  const spec = { ...defaultGelSpec(), lanes: [{ label: 'WT', bands: '4000' }, { label: 'KO', bands: '4000:0.3, 1000' }] };
  const { children, width } = gelParts(spec);
  const band = name => children.find(child => child.name === name);
  assert.equal(band('Lane WT 4 kb').y, band('Ladder 4 kb').y, 'a 4 kb band lines up with the ladder');
  assert.ok(band('Lane KO 1 kb').y > band('Lane KO 4 kb').y, 'smaller fragments run further');
  // Spacing is logarithmic: 10 kb→1 kb is as far as 1 kb→100 bp would be (here checked on 8→4 and 1→0.5 kb).
  const step = (a, b) => band(`Ladder ${b}`).y - band(`Ladder ${a}`).y;
  assert.ok(Math.abs(step('8 kb', '4 kb') - step('1 kb', '500 bp')) < 1e-6);
  assert.notEqual(band('Lane KO 4 kb').fill, band('Lane WT 4 kb').fill, 'a faint band is a paler colour');
  assert.ok(band('Size 4 kb'), 'ladder sizes are labelled');
  assert.ok(gelParts({ ...spec, lanes: [...spec.lanes, { label: '3', bands: '' }] }).width > width, 'a lane widens the gel');
  const gel = gelObject(spec, 400, 300);
  const project = parseProject({ ...createProject('custom', { width: 800, height: 600 }), objects: [gel] });
  assert.deepEqual(project.objects[0].generator, spec);
  assert.ok(project.objects[0].children.every(child => Number.isFinite(child.x) && Number.isFinite(child.y)));
});
