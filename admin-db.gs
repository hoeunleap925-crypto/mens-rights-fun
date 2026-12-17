/**
 * អង្គការសិទ្ធិបុរស (MRO) — Admin: see ALL data (members, letters, complaints) in one place.
 *
 * This is a NEW, separate Apps Script project. It only READS the three Google Sheets.
 * The three old web apps (member-db, complaint-db, letter-db) stay as they are.
 *
 * SET UP (one time):
 *  1. Go to script.google.com → New project. Name it "MRO Admin".
 *  2. Paste ALL of this file, then put your three Sheet IDs below.
 *     (A Sheet ID is the long part of the Sheet's link:
 *      https://docs.google.com/spreadsheets/d/  THIS-PART  /edit)
 *  3. The PASSWORD is NOT written in this file (this file is on GitHub, everyone can read it).
 *     Click ⚙️ Project Settings → Script Properties → Add script property:
 *        Property: ADMIN_PASSWORD      Value: (your secret password, 8+ letters)
 *     → Save script properties.
 *  4. Click Run ▶ on "testAdmin" once and Allow access (it reads your Sheets).
 *  5. Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 *     Copy the Web app URL and give it to Claude (it goes in admin.html as ADMIN_API).
 * After a change: Deploy → Manage deployments → Edit → Version: New version → Deploy.
 */

const SHEETS = {
  members:    { id: 'PUT-MEMBERS-SHEET-ID-HERE',    tab: 'Members' },
  letters:    { id: 'PUT-LETTERS-SHEET-ID-HERE',    tab: 'Letters' },
  complaints: { id: 'PUT-COMPLAINTS-SHEET-ID-HERE', tab: 'Complaints' }
};
const TIME_ZONE = 'Asia/Phnom_Penh';
const MAX_WRONG = 8;             // wrong passwords allowed in 15 minutes, then the admin locks for 15 minutes

/* ---------------- the admin page asks for the data ---------------- */
function doPost(e) {
  let data;
  try { data = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'bad_json' }); }

  const cache = CacheService.getScriptCache();
  const wrong = parseInt(cache.get('wrong') || '0', 10);
  if (wrong >= MAX_WRONG) return json_({ ok: false, error: 'locked' });

  const real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD') || '';
  if (real.length < 8) return json_({ ok: false, error: 'no_password_set' });
  if (String(data.password || '') !== real) {
    cache.put('wrong', String(wrong + 1), 15 * 60);
    Utilities.sleep(800);        // slow down guessing
    return json_({ ok: false, error: 'wrong_password' });
  }

  const out = { ok: true, at: fmt_(new Date()) };
  Object.keys(SHEETS).forEach(k => { out[k] = read_(SHEETS[k]); });
  return json_(out);
}

// Opening the link in a browser only says it is running (no data without the password).
function doGet() {
  return json_({ ok: true, message: 'MRO admin is running' });
}

/* ---------------- helpers ---------------- */
function read_(cfg) {
  try {
    const sheet = SpreadsheetApp.openById(cfg.id).getSheetByName(cfg.tab);
    if (!sheet || sheet.getLastRow() < 1) return { headers: [], rows: [] };
    const values = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues();
    const headers = values.shift().map(String);
    const rows = values
      .filter(r => r.some(v => v !== '' && v !== null))
      .map(r => r.map(v => v instanceof Date ? fmt_(v) : unsafe_(v)));
    return { headers: headers, rows: rows };
  } catch (err) {
    return { headers: [], rows: [], error: 'cannot_open_sheet' };
  }
}

function fmt_(d) { return Utilities.formatDate(d, TIME_ZONE, 'yyyy-MM-dd HH:mm'); }
function unsafe_(v) { const t = String(v); return t.charAt(0) === "'" ? t.slice(1) : t; }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Run this once from the editor: it asks for permission and shows how many rows each Sheet has.
function testAdmin() {
  Object.keys(SHEETS).forEach(k => {
    const r = read_(SHEETS[k]);
    Logger.log(k + ': ' + (r.error ? 'ERROR ' + r.error + ' (check the Sheet ID and tab name)' : r.rows.length + ' rows'));
  });
  const pw = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD') || '';
  Logger.log(pw.length >= 8 ? 'Password: set ✔' : 'Password: NOT set (or shorter than 8) — add ADMIN_PASSWORD in Project Settings');
}
