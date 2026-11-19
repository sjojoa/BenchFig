import './dom-environment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, search, validate } from '../scripts/figure.mjs';
import { readPortableProject } from '../app/src/domain/project/portable.ts';

const recipe = JSON.parse(readFileSync('examples/figure-recipe.json', 'utf8'));

test('the example recipe builds a valid, credited three-panel project with stored statistics', () => {
  const json = build(recipe, 'examples'), project = readPortableProject(json);
  assert.equal(project.objects.length, recipe.items.length);
  assert.equal(project.datasets.length, 2);
  assert.ok(project.assets.length >= 2 && project.assets.every(asset => asset.verified));
  const box = project.objects.find(object => object.kind === 'plot' && object.plot.type === 'box');
  assert.ok(box.plot.result?.comparisons.length, 'Welch comparison is stored like the editor Apply does');
  assert.deepEqual(validate(json, 'nature').findings, []);
});

test('recipe mistakes fail with actionable messages', () => {
  const plot = recipe.items.find(item => item.plot === 'volcano');
  const withItem = item => ({ ...recipe, items: [item] });
  assert.throws(() => build(withItem({ ...plot, roles: { ...plot.roles, x: 'nope' } }), 'examples'), /Column "nope".*Columns: gene/);
  assert.throws(() => build(withItem({ ...plot, plot: 'pie' }), 'examples'), /Unknown plot type "pie"/);
  assert.throws(() => build(withItem({ ...plot, roles: { x: 'gene', p: 'padj' } }), 'examples'), /Volcano plots need a numeric/);
  assert.throws(() => build(withItem({ type: 'text', text: 'a' }), 'examples'), /numeric x/);
  assert.throws(() => build({ ...recipe, size: 'poster' }), /Unknown size "poster"/);
});

test('search returns library drawings by keyword', () => {
  const results = search('mitochondrion', 3);
  assert.ok(results.length > 0 && results.every(result => result.id && result.license));
});
