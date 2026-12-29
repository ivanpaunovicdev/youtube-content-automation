'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video } = require('./helpers/gas-mock');

const many = n => Array.from({ length: n }, (_, i) => video('v' + i, 'Description ' + i));
const apiError = (reason, message = 'API call failed') =>
  Object.assign(new Error(message), { details: { errors: [{ reason }] } });

test('quota and rate-limit errors are recognized by reason or message', () => {
  const env = createEnvironment();
  const isQuota = (message, reason) => env.run(
    `hb2IsQuotaError_(Object.assign(new Error(${JSON.stringify(message)}), ` +
    `${JSON.stringify(reason ? { details: { errors: [{ reason }] } } : {})}))`);
  for (const reason of ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded',
    'userRequestsExceedRateLimit']) assert.equal(isQuota('failed', reason), true, reason);
  assert.equal(isQuota('you have exceeded your <a href="/quota">quota</a>.'), true);
  assert.equal(isQuota('Service invoked too many times for one day: spreadsheets.'), true);
  for (const reason of ['invalidTags', 'forbidden', 'videoNotFound', 'backendError']) {
    assert.equal(isQuota('failed', reason), false, reason);
  }
  assert.equal(isQuota('Exceeded maximum execution time'), false);
});

test('quota during a batch is logged, keeps the cursor and resumes without gaps', () => {
  const env = createEnvironment({ videos: many(4) });
  env.call('hb2Prepare');
  env.state.onUpdate = r => { if (r.id === 'v2') throw apiError('quotaExceeded'); };
  for (let day = 0; day < 10; day++) env.call('hb2RunBatch');
  assert.ok(env.state.logs.some(line => line.startsWith('QUOTA STOP v2')));
  assert.equal(env.state.props.HB2_CURSOR, '2');
  assert.equal(env.statuses()[2], 'PENDING', 'never counted against the video');
  env.state.onUpdate = null;
  env.call('hb2RunBatch');
  assert.deepEqual(env.state.updates.map(u => u.resource.id), ['v0', 'v1', 'v2', 'v3']);
});

test('quota at the channel check is logged, still fails the run and changes nothing', () => {
  const env = createEnvironment({ videos: many(2) });
  env.call('hb2Prepare');
  const before = JSON.stringify([env.state.props, env.rows()]);
  env.state.onChannel = () => { throw apiError('quotaExceeded'); };
  assert.throws(() => env.call('hb2Daily'));
  assert.match(env.state.logs.at(-1), /^QUOTA STOP during batch/);
  assert.equal(JSON.stringify([env.state.props, env.rows()]), before);
  assert.equal(env.state.locked, false);
});

test('quota during a scan creates no sheet and starts no campaign', () => {
  const env = createEnvironment({ videos: many(120) });
  let calls = 0;
  env.state.onList = () => { if (++calls === 2) throw apiError('quotaExceeded'); };
  assert.throws(() => env.call('hb2Daily'));
  assert.match(env.state.logs.at(-1), /^QUOTA STOP during scan/);
  assert.equal(env.state.sheets.size, 0);
  assert.equal(env.state.props.HB2_READY, undefined);
  env.state.onList = null;
  env.call('hb2Daily');
  assert.equal(env.state.updates.length, 120);
});

test('other errors are not reported as quota', () => {
  const env = createEnvironment({ videos: many(1) });
  env.call('hb2Prepare');
  env.state.onUpdate = () => { throw apiError('invalidTags', 'Invalid tags'); };
  env.call('hb2RunBatch');
  assert.ok(env.state.logs.some(line => line.startsWith('STOP v0')));
  assert.ok(!env.state.logs.some(line => line.startsWith('QUOTA')));
});
