'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video } = require('./helpers/gas-mock');

const many = n => Array.from({ length: n }, (_, i) => video('v' + i, 'Description ' + i));

/** Runs one batch in which YouTube accepts the first update but its status is not saved. */
function interrupted(videos) {
  const env = createEnvironment({ videos });
  env.call('hb2Prepare');
  env.state.onStatusWrite = () => { throw new Error('Service error: Spreadsheets'); };
  env.call('hb2RunBatch');
  env.state.onStatusWrite = null;
  assert.equal(env.state.updates.length, 1);
  assert.equal(env.statuses()[0], 'PENDING');
  assert.equal(env.state.props.HB2_CURSOR, '0');
  return env;
}

test('an update whose status was not saved is recognized, not repeated', () => {
  const env = interrupted(many(3));
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['ALREADY_OK', 'UPDATED', 'UPDATED']);
  assert.equal(env.state.updates.length, 3);
  assert.equal(env.state.props.HB2_FAILURES, undefined);
});

test('an empty original description is recovered too', () => {
  const env = interrupted([video('empty', '')]);
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['ALREADY_OK']);
});

test('a manual edit is still protected, also after an interrupted run', () => {
  const env = interrupted(many(2));
  env.state.videos.get('v0').snippet.description += '\nEdited by hand';
  env.state.videos.get('v1').snippet.description = 'Rewritten';
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['REVIEW_CHANGED', 'REVIEW_CHANGED']);
  assert.equal(env.state.updates.length, 1);
});

test('an update that YouTube applied but reported as failed is recognized', () => {
  const env = createEnvironment({ videos: many(1) });
  env.call('hb2Prepare');
  env.state.onUpdate = r => {
    env.state.videos.get(r.id).snippet.description = r.snippet.description;
    throw new Error('Empty response');
  };
  env.call('hb2RunBatch');
  env.state.onUpdate = null;
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['ALREADY_OK']);
  assert.equal(env.state.updates.length, 0);
});
