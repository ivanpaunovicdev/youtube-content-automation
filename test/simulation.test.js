'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnvironment, video } = require('./helpers/gas-mock');

/** Small seeded generator, so a failure can be reproduced from its seed. */
function random(seed) {
  let s = seed;
  return n => { s = (s * 1103515245 + 12345) & 0x7fffffff; return Math.floor(s / 65536) % n; };
}

const TEXTS = ['', 'Text', '=== LINKS ===\nDiscord', '007', '=1+1', 'Line\n\nOther line', '2026-12-28',
  'promo code WELCOME10', "'quoted"];

function simulate(seed) {
  const pick = random(seed);
  const env = createEnvironment();
  const { state } = env;
  const block = env.run('hb2Expected_()');
  const permanent = new Set();
  let next = 0;
  const upload = () => {
    const id = 'v' + next++;
    state.videos.set(id, video(id, TEXTS[pick(TEXTS.length)] + (pick(3) ? '' : '\nid ' + id), {
      visibility: ['public', 'public', 'unlisted', 'private'][pick(4)],
      title: pick(10) ? 'Video ' + id : 'Evidence ' + id
    }));
    state.uploads.unshift(id);
    if (!pick(15)) permanent.add(id);
  };
  for (let i = 0; i < 230; i++) upload();

  let quotaIn = Infinity;
  let faults = true;
  state.onUpdate = r => {
    if (quotaIn-- <= 0) throw new Error('quotaExceeded');
    if (permanent.has(r.id)) throw new Error('Invalid video metadata');
    const live = state.videos.get(r.id);
    assert.notEqual(live.status.privacyStatus, 'private', 'private video updated');
    const saved = [...state.sheets.values()].some(rows =>
      rows.some(row => row[0] === r.id && row[2] === live.snippet.description));
    assert.ok(saved, r.id + ' updated without an exact backup');
    if (live.snippet.description) assert.ok(r.snippet.description.endsWith(live.snippet.description), 'content lost');
  };
  state.onStatusWrite = () => { if (faults && !pick(40)) throw new Error('Service error: Spreadsheets'); };

  const day = () => { try { env.call('hb2Daily'); } catch (e) { if (e.code === 'ERR_ASSERTION') throw e; } };
  for (let d = 0; d < 60; d++) {
    if (!pick(4)) upload();
    if (!pick(6)) state.videos.get('v' + pick(next)).snippet.description = 'Edited on day ' + d;
    quotaIn = pick(5) ? Infinity : pick(20);
    day();
  }
  faults = false;
  permanent.clear();
  quotaIn = Infinity;
  for (let d = 0; d < 6; d++) day();
  if (state.sheets.size) env.call('hb2RetryErrors');
  for (let d = 0; d < 4; d++) day();
  assert.ok(!state.logs.some(line => /private video|without an exact|content lost/.test(line)), 'safety rule broken');
  return { env, block };
}

test('60 days of uploads, edits, quota stops and errors keep every guarantee', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const { env, block } = simulate(seed);
    const status = new Map(env.rows().map(r => [r[0], r[4]]));
    for (const v of env.state.videos.values()) {
      const where = `seed ${seed}, ${v.id}`;
      const text = v.snippet.description;
      const copies = text.split(block).length - 1;
      if (v.status.privacyStatus === 'private') { assert.equal(copies, 0, where); continue; }
      assert.ok(copies <= 1, where + ': duplicated promotion');
      if (copies === 1) { assert.ok(text.startsWith(block), where); continue; }
      assert.ok(['REVIEW', 'EXCLUDED_EVIDENCE'].includes(status.get(v.id)),
        `${where}: skipped with status ${status.get(v.id)}`);
    }
    const sheets = env.state.sheets.size;
    for (let d = 0; d < 5; d++) env.call('hb2Daily');
    assert.equal(env.state.sheets.size, sheets, `seed ${seed}: sheet created without new work`);
  }
});
