import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../app/src/domain/project/factory.ts';
import { migrateProject } from '../app/src/domain/project/migrations.ts';
import { prepareProjectPlots } from '../app/src/domain/plots/prepare.ts';
import { corpus } from './fixtures/render-corpus.mjs';

// Every built render-corpus figure must open (migrating when older): a fixture the app refuses never
// reaches the canvas-versus-export comparison it is meant for.
test('every named render-corpus fixture is a valid project file', async () => {
  for (const [name, build] of corpus) {
    if (typeof build !== 'function') continue;
    const file = JSON.parse(JSON.stringify(await build(createProject())));
    await prepareProjectPlots(file);
    assert.doesNotThrow(() => migrateProject(file), error => { throw new Error(`${name}: ${error.code}: ${error.message}`); });
  }
});
