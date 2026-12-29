'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video, EXAMPLE_CONFIG } = require('./helpers/gas-mock');

const many = n => Array.from({ length: n }, (_, i) => video('v' + i, 'Description ' + i));

test('prepare backs up originals, classifies rows and does not touch YouTube', () => {
  const block = createEnvironment().run('hb2Expected_()');
  const env = createEnvironment({ videos: [
    video('plain', 'Text'),
    video('done', block + '\nText'),
    video('unclear', 'promo code WELCOME10'),
    video('private', 'Text', { visibility: 'private' }),
    video('sensitive', 'Text', { visibility: 'unlisted', title: 'Evidence clip' }),
    video('unlisted', 'Text', { visibility: 'unlisted' })
  ] });
  env.call('hb2Prepare');
  assert.deepEqual(env.rows().map(r => [r[0], r[2], r[4]]), [
    ['plain', 'Text', 'PENDING'],
    ['unclear', 'promo code WELCOME10', 'REVIEW'],
    ['sensitive', 'Text', 'EXCLUDED_EVIDENCE'],
    ['unlisted', 'Text', 'PENDING']
  ]);
  assert.equal(env.state.updates.length, 0);
});

test('prepare refuses to replace an unfinished campaign', () => {
  const env = createEnvironment({ videos: many(2) });
  env.call('hb2Prepare');
  assert.throws(() => env.call('hb2Prepare'), /Existing batch active/);
  assert.equal(env.state.sheets.size, 1);
});

test('dry run reads only', () => {
  const env = createEnvironment({ videos: many(20) });
  env.call('hb2Prepare');
  const before = JSON.stringify([env.state.props, env.rows()]);
  env.call('hb2DryRun');
  assert.equal(JSON.stringify([env.state.props, env.rows()]), before);
  assert.equal(env.state.updates.length, 0);
  assert.match(env.state.logs.at(-1), /15\/15 safe/);
});

test('updates send only the snippet, keep metadata and leave visibility alone', () => {
  const env = createEnvironment({ videos: [video('a', 'Text', { visibility: 'unlisted' })] });
  env.call('hb2Prepare');
  env.call('hb2RunBatch');
  const { resource, part } = env.state.updates[0];
  assert.equal(part, 'snippet');
  assert.deepEqual(Object.keys(resource).sort(), ['id', 'snippet']);
  assert.deepEqual(resource.snippet.tags, ['one', 'two']);
  assert.equal(resource.snippet.categoryId, '20');
  assert.equal(env.state.videos.get('a').status.privacyStatus, 'unlisted');
  assert.equal(env.rows()[0][2], 'Text', 'backup keeps the original');
});

test('batches stop at 180 updates and resume from the cursor without repeats', () => {
  const env = createEnvironment({ videos: many(400) });
  env.call('hb2Prepare');
  const cursors = [];
  for (let i = 0; i < 3; i++) { env.call('hb2RunBatch'); cursors.push(env.state.props.HB2_CURSOR); }
  assert.deepEqual(cursors, ['180', '360', '400']);
  assert.equal(new Set(env.state.updates.map(u => u.resource.id)).size, 400);
  assert.equal(env.state.updates.length, 400);
  assert.equal(env.state.props.HB2_READY, 'false');
  assert.equal(env.state.logs.at(-1), 'BATCH COMPLETE.');
});

test('a batch stops starting new rows after the time limit', () => {
  const env = createEnvironment({ videos: many(10) });
  env.call('hb2Prepare');
  env.state.onUpdate = () => { env.state.now += 100000; };
  env.call('hb2RunBatch');
  assert.equal(env.state.props.HB2_CURSOR, '2');
});

test('a quota error stops the run and the same row is retried next time', () => {
  const env = createEnvironment({ videos: many(5) });
  env.call('hb2Prepare');
  env.state.onUpdate = r => { if (r.id === 'v2') throw new Error('quotaExceeded'); };
  env.call('hb2RunBatch');
  assert.equal(env.state.props.HB2_CURSOR, '2');
  assert.deepEqual(env.statuses(), ['UPDATED', 'UPDATED', 'PENDING', 'PENDING', 'PENDING']);
  env.state.onUpdate = null;
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), Array(5).fill('UPDATED'));
  assert.equal(env.state.updates.length, 5);
});

test('known limitation: a permanent error on one video blocks the rows behind it', () => {
  const env = createEnvironment({ videos: many(3) });
  env.call('hb2Prepare');
  env.state.onUpdate = r => { if (r.id === 'v0') throw new Error('invalid video metadata'); };
  env.call('hb2RunBatch');
  env.call('hb2RunBatch');
  assert.equal(env.state.props.HB2_CURSOR, '0');
  assert.deepEqual(env.statuses(), ['PENDING', 'PENDING', 'PENDING']);
});

test('changes made after the backup are not overwritten', () => {
  const env = createEnvironment({ videos: [video('edited', 'A'), video('hidden', 'B'), video('deleted', 'C')] });
  env.call('hb2Prepare');
  env.state.videos.get('edited').snippet.description = 'A, edited by hand';
  env.state.videos.get('hidden').status.privacyStatus = 'private';
  env.state.videos.delete('deleted');
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['REVIEW_CHANGED', 'SKIP_VISIBILITY', 'SKIP_VISIBILITY']);
  assert.equal(env.state.updates.length, 0);
});

test('an interruption between the update and the status write is not applied twice', () => {
  const env = createEnvironment({ videos: many(1) });
  env.call('hb2Prepare');
  env.call('hb2RunBatch');
  // Recreate the state left by a run that ended right after Videos.update.
  env.rows()[0][4] = 'PENDING';
  Object.assign(env.state.props, { HB2_CURSOR: '0', HB2_READY: 'true' });
  env.call('hb2RunBatch');
  assert.equal(env.state.updates.length, 1);
  assert.deepEqual(env.statuses(), ['REVIEW_CHANGED']);
});

test('after completion the daily job rescans, picks up new uploads and keeps old backups', () => {
  const env = createEnvironment({ videos: many(2) });
  env.call('hb2Daily');
  assert.equal(env.state.props.HB2_READY, 'false');
  env.state.videos.set('new', video('new', 'New upload'));
  env.state.uploads.unshift('new');
  env.call('hb2Daily');
  assert.deepEqual(env.state.updates.map(u => u.resource.id), ['v0', 'v1', 'new']);
  assert.equal(env.state.sheets.size, 2);
  env.call('hb2Daily');
  assert.equal(env.state.updates.length, 3, 'nothing left to update');
  assert.equal(env.state.sheets.size, 3, 'a backup sheet is created even when nothing is pending');
});

test('while a campaign is active the daily job continues it and does not rescan', () => {
  const env = createEnvironment({ videos: many(200) });
  env.call('hb2Daily');
  env.state.uploads.unshift('new');
  env.state.videos.set('new', video('new', 'New upload'));
  env.call('hb2Daily');
  assert.equal(env.state.sheets.size, 1);
  assert.ok(!env.state.updates.some(u => u.resource.id === 'new'));
});

test('repair keeps originals and finished rows, and marks duplicates', () => {
  const env = createEnvironment({ videos: many(3) });
  env.call('hb2Prepare');
  const grid = env.state.sheets.get('sheet-1');
  grid[1][4] = 'UPDATED';
  grid[2][4] = '';
  grid.push([...grid[3]]);
  const originals = grid.map(r => r[2]);
  env.call('hb2RepairExistingBackup');
  assert.deepEqual(env.statuses(), ['UPDATED', 'PENDING', 'PENDING', 'SKIP_DUPLICATE']);
  assert.deepEqual(grid.map(r => r[2]), originals);
  assert.equal(env.state.updates.length, 0);
});

test('single-video test updates exactly one video', () => {
  const env = createEnvironment({ videos: many(3) });
  env.call('hb2Prepare');
  env.call('hb2UpdateOneTest');
  assert.equal(env.state.updates.length, 1);
  assert.deepEqual(env.statuses(), ['UPDATED', 'PENDING', 'PENDING']);
});

test('wrong channel, concurrent run and missing settings all stop before any update', () => {
  const wrong = createEnvironment({ videos: many(1), channelId: 'UC_OTHER' });
  assert.throws(() => wrong.call('hb2Prepare'), /Wrong channel/);

  const busy = createEnvironment({ videos: many(1) });
  busy.call('hb2Prepare');
  busy.state.locked = true;
  busy.call('hb2RunBatch');
  assert.equal(busy.state.updates.length, 0);

  for (const key of Object.keys(EXAMPLE_CONFIG)) {
    const env = createEnvironment({
      videos: [video('u', 'Text', { visibility: 'unlisted' })], channelId: EXAMPLE_CONFIG.HB2_CHANNEL_ID,
      props: { ...EXAMPLE_CONFIG, [key]: '' }
    });
    assert.throws(() => env.call('hb2Prepare'), new RegExp('Missing Script Property: ' + key));
    assert.equal(env.state.sheets.size, 0);
  }
});

test('trigger install replaces old triggers; disable removes only the V2 trigger', () => {
  const env = createEnvironment();
  const trigger = handler => ({ handler, getHandlerFunction: () => handler });
  env.state.triggers = [trigger('hb2Daily'), trigger('autoUpdateMissing'), trigger('unrelated')];
  env.call('hb2InstallDaily');
  assert.deepEqual(env.state.triggers.map(t => t.handler), ['unrelated', 'hb2Daily']);
  const { days, hour, zone } = env.state.triggers[1];
  assert.deepEqual([days, hour, zone], [1, 10, 'Europe/Belgrade']);
  env.call('hb2DisableDaily');
  assert.deepEqual(env.state.triggers.map(t => t.handler), ['unrelated']);
});
