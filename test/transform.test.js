'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment } = require('./helpers/gas-mock');

const env = createEnvironment();
const transform = text => env.call('hb2Transform_', text);
const BLOCK = env.run('hb2Expected_()');
const [PRIMARY, SECONDARY, STORE, SEPARATOR] = BLOCK.split('\n');

test('the block contains both languages, the store link and the separator', () => {
  assert.equal(PRIMARY, '💸 Iskoristi promo kod "WELCOME10" i ostvari 10% popusta u prodavnici.');
  assert.equal(SECONDARY, '💸 Use promo code "WELCOME10" for 10% off at the store!');
  assert.equal(STORE, '👉 https://store.example.com/ 👈');
  assert.match(SEPARATOR, /^▬+$/);
});

test('the block is inserted above an unrelated description', () => {
  const original = 'First line\n\nLinks: https://example.org/?a=1&b=2\n#tag 🎮';
  assert.equal(transform(original), BLOCK + '\n' + original);
});

test('empty and whitespace-only descriptions', () => {
  assert.equal(transform(''), BLOCK);
  assert.equal(transform('\n\n\n'), BLOCK);
});

test('a second pass never changes the result', () => {
  for (const text of ['', 'Text', 'a\r\nb', PRIMARY + '\n' + STORE + '\n' + SEPARATOR + '\nText']) {
    const once = transform(text);
    assert.equal(transform(once), once);
    assert.equal(once.split(PRIMARY).length - 1, 1);
  }
});

test('an existing single-language block is upgraded, not duplicated', () => {
  assert.equal(transform([PRIMARY, STORE, SEPARATOR, 'Text'].join('\n')), BLOCK + '\nText');
  assert.equal(transform([PRIMARY, '👉https://store.example.com 👈', SEPARATOR, 'Text'].join('\n')), BLOCK + '\nText');
});

test('unrelated lines and dividers around an old block are kept', () => {
  assert.equal(
    transform(['SPONSOR', SEPARATOR, PRIMARY, STORE, SEPARATOR, 'Text'].join('\n')),
    [BLOCK, 'SPONSOR', SEPARATOR, 'Text'].join('\n'));
});

test('ambiguous promotions are returned for manual review', () => {
  const cases = {
    'duplicated primary line': [PRIMARY, PRIMARY],
    'secondary line alone': [SECONDARY],
    'promo lines far apart': [PRIMARY, 'a', 'b', 'c', SECONDARY],
    'same code, different wording': [PRIMARY.replace('10%', '5%')],
    'code mentioned mid-line': ['Today: use promo code WELCOME10'],
    'code next to the store host': ['WELCOME10 at store.example.com']
  };
  for (const [name, lines] of Object.entries(cases)) assert.equal(transform(lines.join('\n')), null, name);
});

test('a result longer than 5000 UTF-16 units goes to review', () => {
  const room = 5000 - BLOCK.length - 1;
  assert.equal(transform('x'.repeat(room)).length, 5000);
  assert.equal(transform('x'.repeat(room + 1)), null);
});

test('known normalisation: CRLF becomes LF and outer blank lines are trimmed', () => {
  assert.equal(transform('\n\na\r\n\r\nb\n\n'), BLOCK + '\na\n\nb');
});

test('special characters in settings are treated literally', () => {
  const custom = createEnvironment({ props: { ...env.state.props, HB2_PROMO_CODE: 'A+B(1)', HB2_PRIMARY_LEAD: 'Code?' } });
  const block = custom.run('hb2Expected_()');
  assert.equal(custom.call('hb2Transform_', block.split('\n')[0] + '\nText'), block + '\nText');
});

test('the built-in self-test passes', () => {
  env.call('hb2TestTransform');
  assert.ok(env.state.logs.some(line => line.includes('6/6 TESTS PASS')));
});
