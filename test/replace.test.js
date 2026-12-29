'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, EXAMPLE_CONFIG: OLD, createEnvironment, video } = require('./helpers/gas-mock');

const REPLACE = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'replace-promotion.example.json'), 'utf8'));
const SEPARATOR = '▬'.repeat(27);
const FIELDS = ['PROMO_CODE', 'PRIMARY_LEAD', 'PRIMARY_TAIL', 'SECONDARY_LEAD', 'SECONDARY_TAIL', 'STORE_URL'];
const NEW_VALUES = {
  PROMO_CODE: 'SUMMER20', PRIMARY_LEAD: 'Unesi kod', PRIMARY_TAIL: 'za 20% popusta.',
  SECONDARY_LEAD: 'Enter code', SECONDARY_TAIL: 'to save 20%.', STORE_URL: 'https://shop.example.org/sale'
};

const block = c => [
  `💸 ${c.HB2_PRIMARY_LEAD} "${c.HB2_PROMO_CODE}" ${c.HB2_PRIMARY_TAIL}`,
  `💸 ${c.HB2_SECONDARY_LEAD} "${c.HB2_PROMO_CODE}" ${c.HB2_SECONDARY_TAIL}`,
  `👉 ${c.HB2_STORE_URL} 👈`, SEPARATOR
];
/** Settings for a campaign that changes the given fields and declares the old values. */
function changing(fields, declare = true) {
  const config = { ...OLD };
  for (const field of fields) {
    if (declare) config['HB2_PREVIOUS_' + field] = OLD['HB2_' + field];
    config['HB2_' + field] = NEW_VALUES[field];
  }
  return config;
}
const transformer = props => { const env = createEnvironment({ props }); return text => env.call('hb2Transform_', text); };
const OLD_BLOCK = block(OLD);
const NEW_BLOCK = block(REPLACE).join('\n');
const transform = transformer(REPLACE);

test('every combination of changed code, texts and link is replaced exactly', () => {
  const body = 'My text\n\nhttps://example.org\n#tag 🎮';
  for (let mask = 1; mask < 2 ** FIELDS.length; mask++) {
    const fields = FIELDS.filter((_, i) => mask & (1 << i));
    const config = changing(fields);
    const run = transformer(config);
    const wanted = block(config).join('\n') + '\n' + body;
    const where = fields.join('+');
    assert.equal(run([...OLD_BLOCK, body].join('\n')), wanted, where);
    assert.equal(run([OLD_BLOCK[0], ...OLD_BLOCK.slice(2), body].join('\n')), wanted, where + ' (one language)');
    assert.equal(run(wanted), wanted, where + ' (second pass)');
    assert.equal(run(body), wanted, where + ' (no earlier block)');
  }
});

test('all other content is kept exactly, including blank lines, spaces and CRLF', () => {
  for (const rest of ['', '\n\nText\n\n', '  indented  \n\ttab', 'a\r\nb\r\n', SEPARATOR + '\nSocials', '=== LINKS ===']) {
    assert.equal(transform([...OLD_BLOCK, rest].join('\n')), NEW_BLOCK + (rest ? '\n' + rest : ''), JSON.stringify(rest));
  }
  assert.equal(transform(OLD_BLOCK.join('\n')), NEW_BLOCK);
  assert.equal(transform(['SPONSOR', '', ...OLD_BLOCK, '', 'Text'].join('\n')), NEW_BLOCK + '\nSPONSOR\n\n\nText');
});

test('small link format differences used by earlier campaigns are accepted', () => {
  for (const link of ['👉https://store.example.com/ 👈', '👉 https://store.example.com 👈', ' 👉 https://store.example.com/ 👈 ']) {
    assert.equal(transform([OLD_BLOCK[0], OLD_BLOCK[1], link, SEPARATOR, 'Text'].join('\n')), NEW_BLOCK + '\nText', link);
  }
});

test('a block left under the new one is removed', () => {
  assert.equal(transform([NEW_BLOCK, ...OLD_BLOCK, 'Text'].join('\n')), NEW_BLOCK + '\nText');
});

test('ordinary text with the same code or link is not treated as a block', () => {
  for (const text of [
    'My favourite store: https://store.example.com/',
    'WELCOME10 was a great stream',
    'Links\nhttps://store.example.com/\nWELCOME10',
    '👉 https://discord.example.org 👈\n' + SEPARATOR,
    '💸 Support the channel "directly"'
  ]) {
    assert.equal(transform(text), NEW_BLOCK + '\n' + text, text);
    assert.equal(transform([...OLD_BLOCK, text].join('\n')), NEW_BLOCK + '\n' + text, 'with block: ' + text);
  }
});

test('edited, incomplete, repeated or mixed blocks go to review', () => {
  const [primary, secondary, link, line] = OLD_BLOCK;
  const cases = {
    'edited discount': [primary.replace('10%', '15%'), secondary, link, line],
    'edited second language': [primary, secondary + ' Now!', link, line],
    'different quotes': [primary.replace(/"/g, '”'), secondary, link, line],
    'missing link': [primary, secondary, line],
    'missing separator': [primary, secondary, link],
    'short separator': [primary, secondary, link, '▬▬▬'],
    'text inserted in the block': [primary, 'My note', secondary, link, line],
    'blank line in the block': [primary, '', secondary, link, line],
    'reversed languages': [secondary, primary, link, line],
    'second language only': [secondary, link, line],
    'link only': [link, line],
    'other link': [primary, secondary, '👉 https://other.example.net/ 👈', line],
    'two complete blocks': [...OLD_BLOCK, ...OLD_BLOCK],
    'complete block and a leftover line': [...OLD_BLOCK, 'Text', secondary],
    'complete block and a mention': [...OLD_BLOCK, 'Use promo code WELCOME10 today'],
    'block from an older campaign': ['💸 Iskoristi promo kod "SPRING5" i ostvari 5%.', '👉 https://old.example.net/ 👈', line],
    'other wording in block format': ['💸 Buy with "SPRING5" now', '👉 https://old.example.net/ 👈', line]
  };
  for (const [name, lines] of Object.entries(cases)) {
    assert.equal(transform([...lines, 'Text'].join('\n')), null, name);
    assert.equal(transform([NEW_BLOCK, ...lines, 'Text'].join('\n')), null, name + ' under the new block');
  }
});

test('if the previous values are not configured, nothing is stacked or changed', () => {
  for (let mask = 1; mask < 2 ** FIELDS.length; mask++) {
    const fields = FIELDS.filter((_, i) => mask & (1 << i));
    assert.equal(transformer(changing(fields, false))([...OLD_BLOCK, 'Text'].join('\n')), null, fields.join('+'));
  }
});

test('previous values equal to the current ones change nothing', () => {
  const same = Object.fromEntries(FIELDS.map(f => ['HB2_PREVIOUS_' + f, OLD['HB2_' + f]]));
  const a = transformer(OLD);
  const b = transformer({ ...OLD, ...same });
  for (const text of ['', 'Text', OLD_BLOCK.join('\n'), OLD_BLOCK[0], 'promo code WELCOME10']) assert.equal(b(text), a(text));
});

test('special characters in the previous values are literal', () => {
  const props = { ...REPLACE, HB2_PREVIOUS_PROMO_CODE: 'A.B+(1)', HB2_PREVIOUS_STORE_URL: 'https://store.example.com/?a=1&b=2' };
  const old = { ...OLD, HB2_PROMO_CODE: 'A.B+(1)', HB2_STORE_URL: 'https://store.example.com/?a=1&b=2' };
  const run = transformer(props);
  assert.equal(run([...block(old), 'Text'].join('\n')), NEW_BLOCK + '\nText');
  const near = block({ ...old, HB2_STORE_URL: 'https://storeXexample.com/?a=1&b=2' });
  assert.equal(run([...near, 'Text'].join('\n')), null);
});

test('a replacement that would exceed 5000 characters goes to review', () => {
  assert.equal(transform([...OLD_BLOCK, 'x'.repeat(5000 - OLD_BLOCK.join('\n').length - 1)].join('\n')) === null,
    NEW_BLOCK.length > OLD_BLOCK.join('\n').length);
  assert.equal(transform([...OLD_BLOCK, 'x'.repeat(5000)].join('\n')), null);
});

test('random descriptions: exact replacement, or review, and always repeatable', () => {
  let seed = 11;
  const pick = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 65536) % n; };
  const parts = ['Text', '', '  ', 'https://store.example.com/', 'WELCOME10', SEPARATOR, 'SPONSOR', '🎮 "game"',
    ...OLD_BLOCK, ...NEW_BLOCK.split('\n'), 'promo code WELCOME10', '👉 https://discord.example.org 👈'];
  let replaced = 0;
  for (let i = 0; i < 4000; i++) {
    const make = () => Array.from({ length: pick(5) }, () => parts[pick(parts.length)]);
    const above = make();
    const below = make();
    const result = transform([...above, ...OLD_BLOCK, ...below].join('\n'));
    if (result === null) continue;
    replaced++;
    assert.ok(result.startsWith(NEW_BLOCK));
    assert.ok(!result.includes(OLD_BLOCK[0]) && !result.includes(OLD_BLOCK[1]));
    assert.equal(transform(result), result);
    const kept = [...above, ...below].join('\n');
    if (!kept.includes('SUMMER20')) assert.equal(result, NEW_BLOCK + (kept ? '\n' + kept : ''));
  }
  assert.ok(replaced > 200, 'replaced ' + replaced);
});

/** Finishes a campaign with the old promotion, then changes the settings. */
function afterFirstCampaign(videos, props) {
  const env = createEnvironment({ videos });
  env.call('hb2Prepare');
  finish(env);
  env.state.props = { ...props, ...Object.fromEntries(Object.entries(env.state.props).filter(([k]) => /SHEET_ID|CURSOR|READY/.test(k))) };
  env.state.updates.length = 0;
  return env;
}
const finish = env => { do env.call('hb2RunBatch'); while (env.state.props.HB2_READY === 'true'); };

test('a second campaign replaces the promotion once, backs up first and can be repeated', () => {
  const env = afterFirstCampaign(Array.from({ length: 250 }, (_, i) => video('v' + i, 'Text ' + i)), REPLACE);
  env.call('hb2TestTransform');
  env.call('hb2Prepare');
  assert.equal(env.rows()[0][2], [...OLD_BLOCK, 'Text 0'].join('\n'), 'backup holds the text before replacement');
  finish(env);
  assert.equal(env.state.updates.length, 250);
  for (let i = 0; i < 250; i++) assert.equal(env.state.videos.get('v' + i).snippet.description, NEW_BLOCK + '\nText ' + i);
  const sheets = env.state.sheets.size;
  env.call('hb2Prepare');
  env.call('hb2RunBatch');
  assert.equal(env.state.updates.length, 250);
  assert.equal(env.state.sheets.size, sheets);
});

test('an interrupted replacement is recognized and not repeated', () => {
  const env = afterFirstCampaign([video('a', 'Text')], REPLACE);
  env.call('hb2Prepare');
  env.state.onStatusWrite = () => { throw new Error('Service error: Spreadsheets'); };
  env.call('hb2RunBatch');
  env.state.onStatusWrite = null;
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['ALREADY_OK']);
  assert.equal(env.state.updates.length, 1);
});

test('forgotten previous values: videos wait in review, then continue after a repair', () => {
  const forgotten = Object.fromEntries(Object.entries(REPLACE).filter(([k]) => !k.startsWith('HB2_PREVIOUS_')));
  const env = afterFirstCampaign([video('a', 'Text')], forgotten);
  env.call('hb2Prepare');
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['REVIEW']);
  assert.equal(env.state.updates.length, 0);
  Object.assign(env.state.props, REPLACE);
  env.call('hb2RepairExistingBackup');
  env.call('hb2RunBatch');
  assert.deepEqual(env.statuses(), ['UPDATED']);
  assert.equal(env.state.videos.get('a').snippet.description, NEW_BLOCK + '\nText');
});

test('the self-test shows both blocks', () => {
  const env = createEnvironment({ props: REPLACE });
  env.call('hb2TestTransform');
  const log = env.state.logs.join('\n');
  assert.ok(log.includes('PREVIOUS BLOCK') && log.includes(OLD_BLOCK.join('\n')) && log.includes(NEW_BLOCK));
});
