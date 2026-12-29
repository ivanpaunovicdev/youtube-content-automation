'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video } = require('./helpers/gas-mock');

const many = n => Array.from({ length: n }, (_, i) => video('v' + i, 'Description ' + i));
const failFor = (...ids) => r => { if (ids.includes(r.id)) throw new Error('Invalid video metadata'); };

test('a failing video is tried in three runs, marked ERROR, and the rest continue', () => {
  const env = createEnvironment({ videos: many(4) });
  env.call('hb2Prepare');
  env.state.onUpdate = failFor('v1');
  env.call('hb2RunBatch');
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['UPDATED', 'PENDING', 'PENDING', 'PENDING']);
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['UPDATED', 'ERROR', 'UPDATED', 'UPDATED']);
  assert.equal(env.state.props.HB2_READY, 'false');
  assert.equal(env.state.props.HB2_FAILURES, undefined);
  assert.equal(env.rows()[1][2], 'Description 1', 'original stays in the backup');
});

test('a temporary error succeeds later and clears the counter', () => {
  const env = createEnvironment({ videos: many(2) });
  env.call('hb2Prepare');
  env.state.onUpdate = failFor('v0');
  env.call('hb2RunBatch');
  env.call('hb2RunBatch');
  env.state.onUpdate = null;
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['UPDATED', 'UPDATED']);
  assert.equal(env.state.props.HB2_FAILURES, undefined);
});

test('quota errors between failures do not count as attempts', () => {
  const env = createEnvironment({ videos: many(2) });
  env.call('hb2Prepare');
  const fail = message => { env.state.onUpdate = () => { throw new Error(message); }; env.call('hb2RunBatch'); };
  fail('Invalid video metadata');
  for (let i = 0; i < 5; i++) fail('quotaExceeded');
  fail('Invalid video metadata');
  assert.equal(env.statuses()[0], 'PENDING');
  assert.equal(JSON.parse(env.state.props.HB2_FAILURES).count, 2);
  fail('Invalid video metadata');
  assert.equal(env.statuses()[0], 'ERROR');
});

test('a general outage marks at most one video for every three runs', () => {
  const env = createEnvironment({ videos: many(10) });
  env.call('hb2Prepare');
  env.state.onUpdate = () => { throw new Error('Internal error encountered.'); };
  for (let i = 0; i < 6; i++) env.call('hb2RunBatch');
  assert.ok(env.statuses().filter(s => s === 'ERROR').length <= 2);
  env.state.onUpdate = null;
  env.call('hb2RunBatch');
  env.call('hb2RetryErrors');
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), Array(10).fill('UPDATED'));
});

test('hb2RetryErrors makes ERROR rows eligible again without touching other rows', () => {
  const env = createEnvironment({ videos: many(4) });
  env.call('hb2Prepare');
  env.state.onUpdate = failFor('v1', 'v3');
  for (let i = 0; i < 6; i++) env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['UPDATED', 'ERROR', 'UPDATED', 'ERROR']);
  const updates = env.state.updates.length;
  env.call('hb2RetryErrors');
  assert.equal(env.state.updates.length, updates, 'the reset itself updates nothing');
  assert.deepEqual(env.statuses(), ['UPDATED', 'PENDING', 'UPDATED', 'PENDING']);
  env.state.onUpdate = null;
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), Array(4).fill('UPDATED'));
  assert.equal(env.state.updates.length, 4);
});

test('hb2RetryErrors during an active campaign skips nothing', () => {
  const env = createEnvironment({ videos: many(300) });
  env.call('hb2Prepare');
  env.state.onUpdate = failFor('v5');
  for (let i = 0; i < 3; i++) env.call('hb2RunBatch');
  assert.equal(env.state.props.HB2_READY, 'true');
  env.state.onUpdate = null;
  env.call('hb2RetryErrors');
  env.call('hb2RunBatch');
  env.call('hb2RunBatch');
  assert.deepEqual(new Set(env.statuses()), new Set(['UPDATED']));
  assert.equal(env.state.updates.length, 300);
});

test('hb2RetryErrors without ERROR rows leaves the campaign state alone', () => {
  const env = createEnvironment({ videos: many(1) });
  env.call('hb2Daily');
  const before = JSON.stringify([env.state.props, env.rows()]);
  env.call('hb2RetryErrors');
  assert.equal(JSON.stringify([env.state.props, env.rows()]), before);
});

test('Google Sheets errors and invalid settings are never blamed on a video', () => {
  const env = createEnvironment({ videos: many(2) });
  env.call('hb2Prepare');
  env.state.onStatusWrite = () => { throw new Error('Service error: Spreadsheets'); };
  for (let i = 0; i < 5; i++) env.call('hb2RunBatch');
  assert.equal(env.state.props.HB2_FAILURES, undefined);
  assert.equal(env.state.props.HB2_CURSOR, '0');
  env.state.onStatusWrite = null;
  env.state.props.HB2_PROTECTED_PATTERN = '(';
  assert.throws(() => env.call('hb2RunBatch'), /regular expression/i);
  assert.equal(env.state.props.HB2_FAILURES, undefined);
});
