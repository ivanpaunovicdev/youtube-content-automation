/**
 * YouTube Content Automation — Google Apps Script
 * Requires the YouTube Data API v3 Advanced Service.
 * Configure using Script Properties (see README).
 */
const KEYS = {
  BACKUP: 'YCA_BACKUP_SPREADSHEET_ID',
  CHANNEL: 'YCA_CHANNEL_ID',
  CURSOR: 'YCA_CURSOR',
  DONE: 'YCA_DONE'
};
const BATCH_LIMIT = 150;
const MAX_RUNTIME_MS = 4 * 60 * 1000;

function config_() {
  const p = PropertiesService.getScriptProperties();
  const promo = p.getProperty('YCA_PROMO_TEXT');
  const link = p.getProperty('YCA_STORE_URL');
  if (!promo || !link) throw new Error('Set YCA_PROMO_TEXT and YCA_STORE_URL in Script Properties.');
  return { promo, link, separator: '------------------------------' };
}

function channel_() {
  const items = YouTube.Channels.list('id,contentDetails', { mine: true }).items || [];
  if (!items.length) throw new Error('No authenticated channel found.');
  const channel = items[0];
  const expected = PropertiesService.getScriptProperties().getProperty(KEYS.CHANNEL);
  if (expected && channel.id !== expected) throw new Error('Authenticated channel does not match backup.');
  return channel;
}

function hasPromo_(description, cfg) {
  return (description || '').split(/\r?\n/).some(line => line.trim() === cfg.promo);
}

function descriptionWithPromo_(description, cfg) {
  if (hasPromo_(description, cfg)) return description || '';
  const lines = (description || '').split(/\r?\n/);
  // Remove the old promotional header only if it matches a configured exact text.
  const old = PropertiesService.getScriptProperties().getProperty('YCA_OLD_PROMO_TEXT');
  while (lines.length && !lines[0].trim()) lines.shift();
  if (old && lines[0] && lines[0].trim() === old.trim()) {
    lines.shift();
    if (lines[0] && lines[0].trim() === cfg.link.trim()) lines.shift();
    if (lines[0] && lines[0].trim() === cfg.separator) lines.shift();
  }
  while (lines.length && !lines[0].trim()) lines.shift();
  return [cfg.promo, cfg.link, cfg.separator, ...lines].join('\n');
}

function allUploadIds_() {
  const playlistId = channel_().contentDetails.relatedPlaylists.uploads;
  const ids = [];
  let pageToken;
  do {
    const args = { playlistId, maxResults: 50 };
    if (pageToken) args.pageToken = pageToken;
    const page = YouTube.PlaylistItems.list('contentDetails', args);
    (page.items || []).forEach(item => {
      if (item.contentDetails && item.contentDetails.videoId) ids.push(item.contentDetails.videoId);
    });
    pageToken = page.nextPageToken;
  } while (pageToken);
  return [...new Set(ids)];
}

/** Writes ID, title and description as plain text and checks that the backup is exact. */
function writeBackup_(tab, rows) {
  tab.getRange(1, 1, rows.length, 3).setNumberFormat('@');
  tab.getRange(1, 1, rows.length, 4).setValues(rows);
  SpreadsheetApp.flush();
  const same = (saved, row) => [0, 1, 2].every(c => String(saved[c]) === row[c]);
  const saved = tab.getRange(1, 1, rows.length, 3).getValues();
  rows.forEach((row, i) => {
    if (same(saved[i], row)) return;
    // Fallback: a leading apostrophe marks the cell as text and is not part of its value.
    const cells = tab.getRange(i + 1, 1, 1, 3);
    cells.setNumberFormat('General');
    cells.setValues([row.slice(0, 3).map(x => (x ? "'" + x : x))]);
    SpreadsheetApp.flush();
    if (!same(cells.getValues()[0], row)) throw new Error('Backup is not exact for ' + row[0] + '. Campaign not started.');
  });
}

/** Read-only collection + new Google Sheets backup. Run once per campaign. */
function prepareCampaign() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(KEYS.BACKUP)) throw new Error('Existing backup found; do not overwrite.');
  const channel = channel_();
  const cfg = config_();
  const scope = (props.getProperty('YCA_VISIBILITY') || 'public').toLowerCase();
  if (!['public', 'unlisted'].includes(scope)) throw new Error('YCA_VISIBILITY must be public or unlisted.');
  const rows = [['Video ID', 'Title', 'Original description', 'Visibility']];
  const ids = allUploadIds_();
  for (let i = 0; i < ids.length; i += 50) {
    const response = YouTube.Videos.list('snippet,status', { id: ids.slice(i, i + 50).join(',') });
    (response.items || []).forEach(video => {
      if (!video.snippet || !video.status || video.status.privacyStatus !== scope) return;
      const desc = video.snippet.description || '';
      if (!hasPromo_(desc, cfg)) rows.push([video.id, video.snippet.title, desc, scope]);
    });
  }
  const sheet = SpreadsheetApp.create('YouTube content automation - original descriptions');
  const tab = sheet.getSheets()[0];
  writeBackup_(tab, rows);
  tab.setFrozenRows(1);
  props.setProperties({
    [KEYS.BACKUP]: sheet.getId(),
    [KEYS.CHANNEL]: channel.id,
    [KEYS.CURSOR]: '0',
    [KEYS.DONE]: 'false'
  });
  console.log('Scope: ' + scope + '; pending: ' + (rows.length - 1));
  console.log('Backup: ' + sheet.getUrl());
}

/** Update snippet only. Privacy status is never part of the update request. */
function updateDescription_(video, desired) {
  if (Utilities.newBlob(desired).getBytes().length > 5000) return false;
  const s = video.snippet;
  const snippet = { title: s.title, description: desired, categoryId: s.categoryId };
  ['tags', 'defaultLanguage', 'defaultAudioLanguage'].forEach(key => {
    if (s[key] !== undefined) snippet[key] = s[key];
  });
  YouTube.Videos.update({ id: video.id, snippet }, 'snippet');
  return true;
}

/** Resume from saved cursor; stops on API errors without skipping the failed row. */
function runCampaignBatch() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('Another batch is already running.');
  try {
    const props = PropertiesService.getScriptProperties();
    const backup = props.getProperty(KEYS.BACKUP);
    if (!backup) throw new Error('Run prepareCampaign first.');
    if (props.getProperty(KEYS.DONE) === 'true') return console.log('Already completed.');
    channel_();
    const cfg = config_();
    const rows = SpreadsheetApp.openById(backup).getSheets()[0].getDataRange().getValues().slice(1);
    const scope = (props.getProperty('YCA_VISIBILITY') || 'public').toLowerCase();
    let cursor = Number(props.getProperty(KEYS.CURSOR) || 0);
    let updated = 0, skipped = 0, tooLong = 0;
    const started = Date.now();
    while (cursor < rows.length && updated < BATCH_LIMIT && Date.now() - started < MAX_RUNTIME_MS) {
      const id = String(rows[cursor][0] || '');
      try {
        const response = YouTube.Videos.list('snippet,status', { id });
        const video = (response.items || [])[0];
        if (!video || !video.snippet || !video.status || video.status.privacyStatus !== scope ||
            hasPromo_(video.snippet.description || '', cfg)) {
          skipped++;
        } else {
          const desired = descriptionWithPromo_(video.snippet.description || '', cfg);
          if (updateDescription_(video, desired)) updated++;
          else tooLong++;
        }
        cursor++;
        props.setProperty(KEYS.CURSOR, String(cursor));
      } catch (err) {
        console.log('Stopped on ' + id + ': ' + err.message);
        break;
      }
    }
    if (cursor >= rows.length) props.setProperty(KEYS.DONE, 'true');
    console.log(JSON.stringify({ updated, skipped, tooLong, processed: cursor, total: rows.length }));
  } finally {
    lock.releaseLock();
  }
}

/** Read-only audit of currently discoverable videos in the selected visibility scope. */
function auditCampaign() {
  const cfg = config_();
  const scope = (PropertiesService.getScriptProperties().getProperty('YCA_VISIBILITY') || 'public').toLowerCase();
  const ids = allUploadIds_();
  let total = 0, withPromo = 0, unavailable = 0;
  const missing = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const response = YouTube.Videos.list('snippet,status', { id: batch.join(',') });
    const found = new Set();
    (response.items || []).forEach(video => {
      found.add(video.id);
      if (!video.status || video.status.privacyStatus !== scope) return;
      total++;
      if (hasPromo_(video.snippet.description || '', cfg)) withPromo++;
      else missing.push(video.id);
    });
    unavailable += batch.filter(id => !found.has(id)).length;
  }
  console.log(JSON.stringify({ scope, total, withPromo, missingCount: missing.length, unavailable, missingIds: missing }));
}
