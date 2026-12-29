'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video } = require('./helpers/gas-mock');

const many = n => Array.from({ length: n }, (_, i) => video('v' + i, 'Description ' + i));

test('a complete manual campaign never creates a trigger', () => {
  const env = createEnvironment({ videos: many(200) });
  for (const name of ['hb2Status', 'hb2TestTransform', 'hb2Prepare', 'hb2DryRun', 'hb2UpdateOneTest',
    'hb2RunBatch', 'hb2RunBatch', 'hb2Status']) env.call(name);
  assert.deepEqual(new Set(env.statuses()), new Set(['UPDATED']));
  assert.equal(env.state.props.HB2_READY, 'false');
  assert.equal(env.state.triggers.length, 0);
});

test('running a batch after completion does not scan or update anything', () => {
  const env = createEnvironment({ videos: many(2) });
  env.call('hb2Prepare');
  env.call('hb2RunBatch');
  env.state.videos.set('new', video('new', 'New upload'));
  env.state.uploads.unshift('new');
  env.call('hb2RunBatch');
  assert.equal(env.state.logs.at(-1), 'No active batch');
  assert.equal(env.state.updates.length, 2);
});

test('scheduling can be turned off mid-campaign and the campaign finished by hand', () => {
  const env = createEnvironment({ videos: many(300) });
  env.call('hb2InstallDaily');
  env.call('hb2Daily');
  const before = JSON.stringify([env.state.props, env.rows()]);
  env.call('hb2DisableDaily');
  assert.equal(env.state.triggers.length, 0);
  assert.equal(JSON.stringify([env.state.props, env.rows()]), before);
  env.call('hb2RunBatch');
  assert.equal(env.state.updates.length, 300);
});

/** Finishes one campaign, changes the settings, then runs another. */
function secondCampaign(changes) {
  const env = createEnvironment({ videos: [video('a', 'Text')] });
  const old = env.run('hb2Expected_()');
  env.call('hb2Prepare');
  env.call('hb2RunBatch');
  Object.assign(env.state.props, changes);
  env.call('hb2Prepare');
  env.call('hb2RunBatch');
  return { env, old, text: env.state.videos.get('a').snippet.description };
}

test('known limitation: a new code or link is added above the earlier block', () => {
  const code = secondCampaign({ HB2_PROMO_CODE: 'SUMMER20' });
  assert.equal(code.text, code.env.run('hb2Expected_()') + '\n' + code.old + '\nText');
  const link = secondCampaign({ HB2_STORE_URL: 'https://shop.example.org/' });
  assert.ok(link.text.includes('https://shop.example.org/') && link.text.includes('https://store.example.com/'));
});

test('known limitation: new wording with the same code goes to review unchanged', () => {
  const { env, old, text } = secondCampaign({ HB2_PRIMARY_TAIL: 'i ostvari 20% popusta.' });
  assert.deepEqual(env.statuses(), ['REVIEW']);
  assert.equal(text, old + '\nText');
});
