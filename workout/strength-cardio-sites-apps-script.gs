/**
 * Workout Tracker: Google Sheets backend for strength-cardio-sites.html (v2, per-entry rows)
 *
 * SETUP (first time):
 *   1. Create a Google Sheet (e.g. "Workout Data"), then Extensions > Apps Script.
 *   2. Replace Code.gs with this entire file. Save.
 *   3. Project Settings (gear icon) > Script properties > Add property:
 *        SYNC_KEY = <a long random string>
 *      Without SYNC_KEY the endpoint is open to anyone who has the URL.
 *   4. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *      (Must not require sign-in; the Google Sites iframe calls it anonymously.)
 *   5. Copy the Web app URL into BACKEND_URL in strength-cardio-sites.html.
 *   6. In the tracker, open Settings and paste the same SYNC_KEY on each device.
 *
 * UPGRADING FROM v1 (single JSON blob in State!A1):
 *   Paste this file over the old one, add SYNC_KEY (step 3), then
 *   Deploy > Manage deployments > (pencil) > Version: New version > Deploy.
 *   Editing the existing deployment keeps the same URL. On the first request,
 *   the old State!A1 blob is imported into the Log sheet once. State is left in place as a backup.
 *
 * STORAGE MODEL:
 *   Sheet "Log" holds one row per (date, session, exercise), updated in place.
 *   Each row is small, so the 50,000-character cell limit never applies, and the
 *   sheet doubles as a human-readable history. Writes are upserts: a row is
 *   replaced only when the incoming entry's updatedAt is newer, so saves from
 *   two devices (or out-of-order requests) cannot overwrite newer data.
 *   "Clear progress" stores a CLEARED_AT timestamp and removes older rows.
 */

const LOG_SHEET = 'Log';
const LEGACY_STATE_SHEET = 'State';
const LEGACY_STATE_CELL = 'A1';
const HEADERS = ['Date', 'Session', 'Exercise', 'Completed', 'Summary', 'Notes', 'Updated', 'Entry JSON'];
const COL = { date: 1, session: 2, key: 3, json: 8 };

function doGet(e) {
  try {
    checkKey_(e && e.parameter && e.parameter.key);
    if (!PropertiesService.getScriptProperties().getProperty('LEGACY_MIGRATED')) {
      const lock = LockService.getScriptLock();
      lock.waitLock(20000); // two devices opening at once must not import the v1 blob twice
      try { migrateLegacy_(); } finally { lock.releaseLock(); }
    }
    const log = {};
    readRows_().forEach(r => {
      log[r.date] = log[r.date] || {};
      log[r.date][r.session] = log[r.date][r.session] || {};
      log[r.date][r.session][r.key] = r.entry;
    });
    return jsonResponse_({ ok: true, version: 2, log: log, clearedAt: getClearedAt_() });
  } catch (err) {
    return jsonResponse_({ ok: false, error: errMsg_(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkKey_(body.key);
    lock.waitLock(20000); // serialize writers so concurrent saves can't interleave row writes
    migrateLegacy_();
    if (body.action === 'clear') {
      clearBefore_(Number(body.clearedAt) || Date.now());
      return jsonResponse_({ ok: true, clearedAt: getClearedAt_() });
    }
    if (body.action === 'upsert') {
      const written = upsert_(Array.isArray(body.entries) ? body.entries : []);
      return jsonResponse_({ ok: true, written: written });
    }
    throw new Error('Unknown action: ' + body.action);
  } catch (err) {
    return jsonResponse_({ ok: false, error: errMsg_(err) });
  } finally {
    lock.releaseLock();
  }
}

// ---- Auth --------------------------------------------------------------------

function checkKey_(provided) {
  const expected = PropertiesService.getScriptProperties().getProperty('SYNC_KEY');
  if (expected && provided !== expected) throw new Error('Unauthorized: sync key missing or wrong (Settings > Google Sheet Sync)');
}

// ---- Rows --------------------------------------------------------------------

function getLogSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(LOG_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(LOG_SHEET);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  // Plain-text Date column: otherwise Sheets converts '2027-01-04' into a Date
  // object and key lookups stop matching (the v1 History duplication bug).
  sheet.getRange('A:A').setNumberFormat('@');
  // Summary and Notes are free text: keep them plain text so a note like "=..." or
  // "-x8" is never parsed as a formula.
  sheet.getRange('E:F').setNumberFormat('@');
  return sheet;
}

function normDate_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  return String(v);
}

function rowKey_(date, session, key) {
  return [date, session, key].join('|');
}

/** Returns [{row, date, session, key, entry}] for every data row. */
function readRows_() {
  const sheet = getLogSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, HEADERS.length).getValues().map((r, i) => {
    let entry = null;
    try { entry = JSON.parse(r[COL.json - 1]); } catch (e) { /* hand-edited row; skip */ }
    return { row: i + 2, date: normDate_(r[COL.date - 1]), session: String(r[COL.session - 1]), key: String(r[COL.key - 1]), entry: entry };
  }).filter(r => r.entry);
}

function summarize_(entry) {
  if (entry.setLogs && entry.setLogs.length) {
    return entry.setLogs.map(s => (s.weight || '—') + '×' + (s.reps || '—')).join(' · ') + (entry.rpe ? ' @RPE ' + entry.rpe : '');
  }
  const parts = [];
  if (entry.duration) parts.push(entry.duration);
  if (entry.distance) parts.push(entry.distance);
  if (entry.avgPace) parts.push(entry.avgPace);
  if (entry.heartRate) parts.push('HR ' + entry.heartRate);
  return parts.join(' / ');
}

// Belt and braces with the text format above: a leading apostrophe makes Sheets store
// the cell as literal text (the apostrophe itself is not shown or returned).
function safeText_(v) {
  return /^[=+\-@]/.test(String(v)) ? "'" + v : v;
}

function toRow_(date, session, key, entry) {
  const updated = entry.updatedAt ? new Date(entry.updatedAt) : '';
  return [date, session, key, entry.completed ? 'Yes' : '', safeText_(summarize_(entry)), safeText_(entry.notes || ''), updated, JSON.stringify(entry)];
}

function upsert_(entries) {
  const sheet = getLogSheet_();
  const clearedAt = getClearedAt_();
  const index = {};
  readRows_().forEach(r => { index[rowKey_(r.date, r.session, r.key)] = r; });

  const appends = [];
  let written = 0;
  entries.forEach(item => {
    if (!item || !item.entry || !item.date || !item.session || !item.key) return;
    const ts = Number(item.entry.updatedAt) || 0;
    if (clearedAt && ts <= clearedAt) return; // stale device re-sending pre-clear data
    const k = rowKey_(String(item.date), String(item.session), String(item.key));
    const existing = index[k];
    if (existing && (Number(existing.entry.updatedAt) || 0) >= ts) return; // ours is newer or same
    const values = toRow_(String(item.date), String(item.session), String(item.key), item.entry);
    if (existing) {
      sheet.getRange(existing.row, 1, 1, HEADERS.length).setValues([values]);
      existing.entry = item.entry;
    } else {
      appends.push(values);
      index[k] = { entry: item.entry, row: -1 }; // de-dupe repeats within one request
    }
    written++;
  });
  if (appends.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, appends.length, HEADERS.length).setValues(appends);
  }
  return written;
}

// ---- Clear -------------------------------------------------------------------

function getClearedAt_() {
  return Number(PropertiesService.getScriptProperties().getProperty('CLEARED_AT') || 0);
}

function clearBefore_(clearedAt) {
  const props = PropertiesService.getScriptProperties();
  const effective = Math.max(getClearedAt_(), clearedAt);
  props.setProperty('CLEARED_AT', String(effective));
  const keep = readRows_().filter(r => (Number(r.entry.updatedAt) || 0) > effective);
  const sheet = getLogSheet_();
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, HEADERS.length).clearContent();
  if (keep.length) {
    sheet.getRange(2, 1, keep.length, HEADERS.length)
      .setValues(keep.map(r => toRow_(r.date, r.session, r.key, r.entry)));
  }
}

// ---- One-time import of the v1 blob -----------------------------------------

function migrateLegacy_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('LEGACY_MIGRATED')) return;
  const legacy = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LEGACY_STATE_SHEET);
  const raw = legacy ? legacy.getRange(LEGACY_STATE_CELL).getValue() : '';
  if (raw) {
    const log = JSON.parse(raw);
    const entries = [];
    Object.keys(log).forEach(date => Object.keys(log[date] || {}).forEach(session =>
      Object.keys(log[date][session] || {}).forEach(key => {
        const entry = log[date][session][key];
        // updatedAt 0 = "oldest possible", so any stamped client save wins over imported data.
        if (entry) entries.push({ date: date, session: session, key: key, entry: Object.assign({ updatedAt: 0 }, entry) });
      })));
    importUnstamped_(entries);
  }
  props.setProperty('LEGACY_MIGRATED', '1');
}

function importUnstamped_(entries) {
  if (!entries.length) return;
  const sheet = getLogSheet_();
  const existing = {};
  readRows_().forEach(r => { existing[rowKey_(r.date, r.session, r.key)] = true; });
  const rows = entries
    .filter(it => !existing[rowKey_(it.date, it.session, it.key)])
    .map(it => toRow_(it.date, it.session, it.key, it.entry));
  if (rows.length) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, HEADERS.length).setValues(rows);
}

// ---- Helpers -----------------------------------------------------------------

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function errMsg_(err) {
  return String((err && err.message) || err);
}
