'use strict';
/**
 * In-memory stand-ins for the Google services used by the .gs files.
 * Nothing here talks to the network; each environment is fully isolated.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const EXAMPLE_CONFIG = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'examples', 'script-properties.example.json'), 'utf8'));

function video(id, description, options = {}) {
  return {
    id,
    snippet: {
      title: options.title || 'Video ' + id,
      description,
      categoryId: '20',
      tags: ['one', 'two'],
      defaultLanguage: 'sr',
      ...options.snippet
    },
    status: { privacyStatus: options.visibility || 'public' }
  };
}

/** Loads one source file with mocked services. `state` is shared by later runs. */
function createEnvironment({ file = 'src/BilingualCampaign.gs', source, videos = [], props = EXAMPLE_CONFIG,
  channelId = props.HB2_CHANNEL_ID } = {}) {
  const state = {
    videos: new Map(videos.map(v => [v.id, structuredClone(v)])),
    uploads: videos.map(v => v.id),
    props: { ...props },
    sheets: new Map(),
    triggers: [],
    updates: [],
    logs: [],
    locked: false,
    now: 0,
    onUpdate: null,
    onList: null,
    onStatusWrite: null,
    onChannel: null
  };
  const code = source || fs.readFileSync(path.resolve(ROOT, file), 'utf8');

  function spreadsheet(id) {
    const grid = state.sheets.get(id);
    if (!grid) throw new Error('Spreadsheet not found: ' + id);
    const sheet = {
      setName() {}, setFrozenRows() {},
      getDataRange: () => ({ getValues: () => structuredClone(grid) }),
      getRange: (row, col) => ({
        setValue(value) { grid[row - 1][col - 1] = value; },
        setValues(values) {
          if (col === 5 && state.onStatusWrite) state.onStatusWrite(values);
          values.forEach((line, r) => {
            grid[row - 1 + r] = grid[row - 1 + r] || [];
            line.forEach((value, c) => { grid[row - 1 + r][col - 1 + c] = value; });
          });
        }
      })
    };
    return { getId: () => id, getUrl: () => 'mock://sheet/' + id, getSheets: () => [sheet] };
  }

  const properties = {
    getProperty: key => (key in state.props ? state.props[key] : null),
    getProperties: () => ({ ...state.props }),
    setProperty(key, value) { state.props[key] = String(value); },
    deleteProperty(key) { delete state.props[key]; },
    setProperties(values) { for (const key in values) state.props[key] = String(values[key]); }
  };

  const globals = {
    console: { log: (...args) => state.logs.push(args.join(' ')) },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [state.now])); }
      static now() { return state.now; }
    },
    PropertiesService: { getScriptProperties: () => properties },
    LockService: {
      getScriptLock: () => ({
        tryLock() { if (state.locked) return false; state.locked = true; return true; },
        releaseLock() { state.locked = false; }
      })
    },
    SpreadsheetApp: {
      create() {
        const id = 'sheet-' + (state.sheets.size + 1);
        state.sheets.set(id, []);
        return spreadsheet(id);
      },
      openById: spreadsheet
    },
    ScriptApp: {
      getProjectTriggers: () => state.triggers.slice(),
      deleteTrigger(trigger) { state.triggers = state.triggers.filter(t => t !== trigger); },
      newTrigger(handler) {
        const trigger = { handler, getHandlerFunction: () => handler };
        const builder = {
          timeBased: () => builder,
          everyDays(days) { trigger.days = days; return builder; },
          atHour(hour) { trigger.hour = hour; return builder; },
          inTimezone(zone) { trigger.zone = zone; return builder; },
          create() { state.triggers.push(trigger); return trigger; }
        };
        return builder;
      }
    },
    Utilities: { newBlob: text => ({ getBytes: () => [...Buffer.from(text, 'utf8')] }) },
    YouTube: {
      Channels: {
        list() {
          if (state.onChannel) state.onChannel();
          return { items: [{ id: channelId, contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] };
        }
      },
      PlaylistItems: {
        list(_part, args) {
          const from = Number(args.pageToken || 0);
          const next = from + args.maxResults;
          return {
            items: state.uploads.slice(from, next).map(videoId => ({ contentDetails: { videoId } })),
            nextPageToken: next < state.uploads.length ? String(next) : undefined
          };
        }
      },
      Videos: {
        list(_part, args) {
          const ids = args.id.split(',');
          if (state.onList) state.onList(ids);
          return { items: ids.filter(id => state.videos.has(id)).map(id => structuredClone(state.videos.get(id))) };
        },
        update(resource, part) {
          if (state.onUpdate) state.onUpdate(resource);
          state.updates.push({ resource: structuredClone(resource), part });
          state.videos.get(resource.id).snippet = structuredClone(resource.snippet);
        }
      }
    }
  };

  return {
    state,
    /** Runs an expression in a fresh context, as each Apps Script execution does. */
    run(expression) {
      const context = vm.createContext({ ...globals });
      vm.runInContext(code, context, { filename: file });
      return vm.runInContext(expression, context);
    },
    call(name, ...args) {
      return this.run(name + '(' + args.map(a => JSON.stringify(a)).join(',') + ')');
    },
    rows() { return (state.sheets.get(state.props.HB2_BACKUP_SHEET_ID) || []).slice(1); },
    statuses() { return this.rows().map(row => row[4]); }
  };
}

module.exports = { ROOT, EXAMPLE_CONFIG, createEnvironment, video };
