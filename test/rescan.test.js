'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video } = require('./helpers/gas-mock');

const base = () => createEnvironment({ videos: [
  video('a', 'Text'), video('b', 'Text'),
  video('unclear', 'promo code WELCOME10'),
  video('sensitive', 'Text', { visibility: 'unlisted', title: 'Evidence' })
] });
const upload = (env, v) => { env.state.videos.set(v.id, v); env.state.uploads.unshift(v.id); };
const days = (env, n) => { for (let i = 0; i < n; i++) env.call('hb2Daily'); };
const statusOf = (env, id) => (env.rows().find(r => r[0] === id) || [])[4];

test('30 days without changes keep the same sheet and its contents', () => {
  const env = base();
  days(env, 1);
  const before = JSON.stringify([[...env.state.sheets], env.state.props]);
  days(env, 30);
  assert.equal(JSON.stringify([[...env.state.sheets], env.state.props]), before);
  assert.ok(env.state.logs.some(line => line.startsWith('NO NEW WORK') && line.includes('REVIEW: 1')));
});

test('a new upload is found and updated in one new sheet', () => {
  const env = base();
  days(env, 5);
  upload(env, video('new', 'New upload'));
  days(env, 5);
  assert.equal(env.state.sheets.size, 2);
  assert.equal(statusOf(env, 'new'), 'UPDATED');
  assert.equal(statusOf(env, 'unclear'), 'REVIEW', 'open cases are carried into the new sheet');
});

test('a new REVIEW or protected case is recorded even when nothing is pending', () => {
  const env = base();
  days(env, 2);
  upload(env, video('unclear2', 'WELCOME10 promo code again'));
  days(env, 3);
  assert.equal(env.state.sheets.size, 2);
  assert.deepEqual([statusOf(env, 'unclear'), statusOf(env, 'unclear2')], ['REVIEW', 'REVIEW']);
  upload(env, video('sensitive2', 'Text', { visibility: 'unlisted', title: 'Staff review' }));
  days(env, 3);
  assert.equal(env.state.sheets.size, 3);
  assert.equal(statusOf(env, 'sensitive2'), 'EXCLUDED_EVIDENCE');
});

test('a changed description or changed case is recorded again', () => {
  const env = base();
  days(env, 2);
  env.state.videos.get('unclear').snippet.description = 'promo code WELCOME10, edited';
  days(env, 2);
  assert.equal(env.state.sheets.size, 2);
  assert.equal(env.rows().find(r => r[0] === 'unclear')[2], 'promo code WELCOME10, edited');
  env.state.videos.get('unclear').snippet.description = 'Resolved by hand';
  days(env, 1);
  assert.equal(statusOf(env, 'unclear'), 'UPDATED');
});

test('ERROR rows do not create daily sheets, stay visible and can still be retried', () => {
  const env = base();
  env.state.onUpdate = r => { if (r.id === 'b') throw new Error('Invalid video metadata'); };
  days(env, 20);
  assert.equal(env.state.sheets.size, 1);
  assert.equal(statusOf(env, 'b'), 'ERROR');
  upload(env, video('new', 'New upload'));
  days(env, 3);
  assert.equal(env.state.sheets.size, 2);
  assert.deepEqual([statusOf(env, 'new'), statusOf(env, 'b')], ['UPDATED', 'ERROR']);
  env.state.onUpdate = null;
  env.call('hb2RetryErrors');
  days(env, 1);
  assert.equal(statusOf(env, 'b'), 'UPDATED');
});

test('an ERROR video is tried again automatically once its description changes', () => {
  const env = base();
  env.state.onUpdate = r => { if (r.id === 'b') throw new Error('Invalid video metadata'); };
  days(env, 4);
  env.state.onUpdate = null;
  env.state.videos.get('b').snippet.description = 'Fixed';
  days(env, 1);
  assert.equal(statusOf(env, 'b'), 'UPDATED');
});

test('an unreadable or deleted sheet does not stop discovery', () => {
  const env = base();
  days(env, 2);
  env.state.sheets.set('kept', []);
  env.state.sheets.delete('sheet-1');
  upload(env, video('new', 'New upload'));
  days(env, 1);
  assert.equal(statusOf(env, 'new'), 'UPDATED');
});

test('a channel with nothing to do gets no sheet at all', () => {
  const env = createEnvironment();
  days(env, 3);
  assert.equal(env.state.sheets.size, 0);
  assert.equal(env.state.props.HB2_READY, undefined);
});

test('a video left PENDING in a finished sheet is picked up by the next scan', () => {
  const env = base();
  env.call('hb2Prepare');
  env.state.props.HB2_READY = 'false';
  days(env, 1);
  assert.deepEqual([statusOf(env, 'a'), statusOf(env, 'b')], ['UPDATED', 'UPDATED']);
});
