import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands, mode } from './cf-build.mjs';

test('only a Workers Builds push to main releases; everything else is a dry run', () => {
  assert.equal(mode({ WORKERS_CI: '1', WORKERS_CI_BRANCH: 'main' }), 'release');
  assert.equal(mode({ WORKERS_CI: '1', WORKERS_CI_BRANCH: 'feature' }), 'check');
  assert.equal(mode({ WORKERS_CI_BRANCH: 'main' }), 'check');
  assert.equal(mode({}), 'check');
});

test('the check never deploys for real', () => {
  const deploy = commands('check').find(([, args]) => args.includes('deploy'));
  assert.ok(deploy[1].includes('--dry-run'));
  assert.deepEqual(commands('release'), [['node', ['scripts/release.mjs', '--ci']]]);
});
