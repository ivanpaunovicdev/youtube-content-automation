'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video } = require('./helpers/gas-mock');

const TRICKY = ['=== LINKS ===\nDiscord', '=1+1', '007', '1.0', '10%', '2026-12-28', '1/2/2026', 'TRUE',
  "'quoted", '-5', '+1 like', '', 'Normal text'];
const videos = () => TRICKY.map((text, i) => video('v' + i, text, { title: text || 'Untitled' }));
const original = v => [v.id, v.snippet.title, v.snippet.description];

test('the mock converts unformatted text the way the bug requires', () => {
  const env = createEnvironment();
  const read = env.run(`(()=>{const s=SpreadsheetApp.create('x').getSheets()[0];
    s.getRange(1,1,1,4).setValues([['=1','007','10%',"'a"]]);return s.getRange(1,1,1,4).getValues()[0].map(String).join()})()`);
  assert.equal(read, '#ERROR!,7,0.1,a');
});

test('V2 stores IDs, titles and descriptions exactly, and updates those videos', () => {
  const env = createEnvironment({ videos: videos() });
  env.call('hb2Prepare');
  assert.deepEqual(env.rows().map(r => r.slice(0, 3)), videos().map(original));
  env.call('hb2RunBatch');
  assert.deepEqual(new Set(env.statuses()), new Set(['UPDATED']));
  assert.deepEqual(env.rows().map(r => r.slice(0, 3)), videos().map(original));
  assert.ok(env.rows().every(r => r[5] instanceof Date || Object.prototype.toString.call(r[5]) === '[object Date]'));
});

test('numeric-looking video IDs keep their exact form', () => {
  const env = createEnvironment({ videos: [video('00123456789', 'Text'), video('-1234567890', 'Text')] });
  env.call('hb2Daily');
  assert.deepEqual(env.rows().map(r => r[0]), ['00123456789', '-1234567890']);
  assert.equal(env.state.updates.length, 2);
});

test('the apostrophe fallback is used if plain-text cells still evaluate formulas', () => {
  const env = createEnvironment({ videos: videos() });
  env.state.plainText = value => (value.startsWith('=') ? '#ERROR!' : value);
  env.call('hb2Prepare');
  assert.deepEqual(env.rows().map(r => r.slice(0, 3)), videos().map(original));
  assert.deepEqual(new Set(env.statuses()), new Set(['PENDING']));
});

test('if exact storage is impossible, the video goes to REVIEW and is not updated', () => {
  const env = createEnvironment({ videos: [video('bad', 'lossy'), video('good', 'Text')] });
  env.state.corrupt = value => (/lossy/.test(value) ? 'changed' : value);
  env.call('hb2Daily');
  assert.deepEqual(env.statuses(), ['REVIEW', 'UPDATED']);
  assert.deepEqual(env.state.updates.map(u => u.resource.id), ['good']);
  assert.ok(env.state.logs.some(line => line.startsWith('WARNING bad')));
});

test('unchanged tricky REVIEW texts are recognized and create no daily sheets', () => {
  const env = createEnvironment({ videos: [video('r', '=== promo code WELCOME10 ===')] });
  for (let i = 0; i < 10; i++) env.call('hb2Daily');
  assert.equal(env.state.sheets.size, 1);
});

const V1 = { file: 'src/Code.gs', channelId: 'UC_TEST',
  props: { YCA_PROMO_TEXT: 'Use code WELCOME10', YCA_STORE_URL: 'https://store.example.com/' } };

test('V1 stores the same texts exactly', () => {
  const env = createEnvironment({ ...V1, videos: videos() });
  env.call('prepareCampaign');
  assert.deepEqual(env.state.sheets.get('sheet-1').slice(1).map(r => r.slice(0, 3)), videos().map(original));
});

test('V1 refuses to start a campaign when the backup is not exact', () => {
  const env = createEnvironment({ ...V1, videos: [video('bad', 'lossy')] });
  env.state.corrupt = value => (/lossy/.test(value) ? 'changed' : value);
  assert.throws(() => env.call('prepareCampaign'), /Backup is not exact for bad/);
  assert.throws(() => env.call('runCampaignBatch'), /Run prepareCampaign first/);
  assert.equal(env.state.updates.length, 0);
});
