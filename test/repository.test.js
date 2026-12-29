'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT, EXAMPLE_CONFIG, createEnvironment, video } = require('./helpers/gas-mock');

const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const V1 = read('src/Code.gs');
const V2 = read('src/BilingualCampaign.gs');
const docs = read('README.md') + read('docs/TECHNICAL_NOTES.md');

test('V1 and V2 can live in the same Apps Script project', () => {
  const context = vm.createContext({});
  vm.runInContext(V1, context);
  vm.runInContext(V2, context);
});

test('every function named in the documentation exists', () => {
  const defined = new Set([...(V1 + V2).matchAll(/^function (\w+)/gm)].map(m => m[1]));
  const named = [...docs.matchAll(/`(\w+)\(\)`/g)].map(m => m[1]);
  assert.ok(named.length > 10);
  for (const name of named) assert.ok(defined.has(name), name);
});

test('every setting is documented and present in the example', () => {
  const used = new Set([...V2.matchAll(/hb2Setting_\('(\w+)'\)/g)].map(m => m[1]));
  assert.deepEqual([...used].sort(), Object.keys(EXAMPLE_CONFIG).sort());
  for (const key of used) assert.ok(docs.includes('`' + key + '`'), key);
  const replace = JSON.parse(read('examples/replace-promotion.example.json'));
  for (const key of Object.keys(replace)) {
    assert.ok(used.has(key.replace('HB2_PREVIOUS_', 'HB2_')), key);
    assert.ok(docs.includes('`' + key + '`'), key);
  }
});

test('V1: backup, batch and audit work together', () => {
  const env = createEnvironment({
    file: 'src/Code.gs', channelId: 'UC_TEST',
    props: { YCA_PROMO_TEXT: 'Use code WELCOME10', YCA_STORE_URL: 'https://store.example.com/' },
    videos: [video('a', 'Text'), video('b', 'Text', { visibility: 'private' })]
  });
  env.call('prepareCampaign');
  env.call('runCampaignBatch');
  env.call('auditCampaign');
  assert.deepEqual(env.state.updates.map(u => u.resource.id), ['a']);
  const audit = JSON.parse(env.state.logs.at(-1));
  assert.deepEqual([audit.total, audit.withPromo, audit.missingCount], [1, 1, 0]);
});

test('the V1 audit can check V2 coverage without writing anything', () => {
  const env = createEnvironment({ videos: [video('a', 'Text'), video('b', 'promo code WELCOME10')] });
  env.call('hb2Daily');
  const audit = createEnvironment({
    file: 'src/Code.gs', channelId: 'UC_TEST', videos: [...env.state.videos.values()],
    props: { YCA_PROMO_TEXT: env.run('HB2.en'), YCA_STORE_URL: EXAMPLE_CONFIG.HB2_STORE_URL }
  });
  audit.call('auditCampaign');
  const result = JSON.parse(audit.state.logs.at(-1));
  assert.deepEqual([result.total, result.withPromo, result.missingIds], [2, 1, ['b']]);
  assert.equal(audit.state.updates.length + audit.state.sheets.size, 0);
});
