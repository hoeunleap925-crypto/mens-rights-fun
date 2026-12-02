/**
 * អង្គការសិទ្ធិបុរស (MRO) — Permission letter numbers (លេខលិខិតសុំច្បាប់).
 *
 *  doPost → saves one letter in the "Letters" sheet and gives the next
 *           letter number in order: PRL-0001, PRL-0002, ...  Returns { ok, letterNo }.
 *  doGet  → ?query=PRL-0001 → shows that letter's number, date, purpose and return time.
 *           The names are NEVER shown.
 *
 * Paste ALL of this into Extensions → Apps Script of the letters Google Sheet,
 * Save, then Deploy → New deployment → Web app
 * (Execute as: Me, Who has access: Anyone). Copy the Web app URL.
 * After a change: Deploy → Manage deployments → Edit → Version: New version → Deploy
 * (the web app link stays the same).
 */

const LETTER_SHEET = 'Letters';
const LETTER_HEADERS = ['Letter No', 'Made At', 'Man', 'Wife / Girlfriend', 'Purpose', 'Return Time', 'Date'];
const LETTER_PREFIX = 'PRL-';
const LETTER_DIGITS = 4;        // PRL-0001 ... PRL-9999 (it keeps working after 9999)

/* ---------------- save a letter ---------------- */
function doPost(e) {
  let data;
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json' });
  }

  const name = text_(data.name, 40);
  const wife = text_(data.wife, 40);
  const purpose = text_(data.purpose, 120);
  const time = text_(data.time, 40);
  const issued = text_(data.issued, 40);
  if (!name || !wife) return json_({ ok: false, error: 'names_required' });

  // only one person at a time may take the next number
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ ok: false, error: 'busy_try_again' });
  try {
    const sheet = getSheet_();
    const letterNo = LETTER_PREFIX + String(nextNumber_(sheet)).padStart(LETTER_DIGITS, '0');
    sheet.appendRow([letterNo, new Date(), safe_(name), safe_(wife), safe_(purpose), safe_(time), safe_(issued)]);
    SpreadsheetApp.flush();   // write now, before the lock is released
    return json_({ ok: true, letterNo: letterNo });
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- find a letter (no names) ---------------- */
function doGet(e) {
  const q = text_(e && e.parameter && e.parameter.query, 20);
  if (!q) return json_({ ok: true, message: 'MRO letter numbers are running', search: true });
  const m = q.toUpperCase().replace(/\s+/g, '').match(/^(?:PRL-?)?(\d{1,6})$/);
  if (!m) return json_({ ok: false, error: 'bad_letter_number' });
  const wanted = LETTER_PREFIX + String(parseInt(m[1], 10)).padStart(LETTER_DIGITS, '0');

  const sheet = getSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return json_({ ok: true, results: [] });
  const rows = sheet.getRange(2, 1, last - 1, LETTER_HEADERS.length).getValues();
  const results = rows.filter(r => String(r[0]).toUpperCase() === wanted).slice(0, 1).map(r => ({
    letterNo: String(r[0]),
    purpose: unsafe_(r[4]),
    time: unsafe_(r[5]),
    date: unsafe_(r[6])
  }));
  return json_({ ok: true, results: results });
}

/* ---------------- helpers ---------------- */
function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(LETTER_SHEET);
  if (!sheet) sheet = ss.insertSheet(LETTER_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(LETTER_HEADERS);
    sheet.getRange(1, 1, 1, LETTER_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Next number = biggest number ever given + 1 (from the sheet AND a saved counter),
// so a letter number is never given twice, even if rows are sorted or deleted.
function nextNumber_(sheet) {
  let max = 0;
  const last = sheet.getLastRow();
  if (last >= 2) {
    sheet.getRange(2, 1, last - 1, 1).getValues().forEach(r => {
      const m = String(r[0]).match(/(\d+)$/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
  }
  const props = PropertiesService.getScriptProperties();
  max = Math.max(max, parseInt(props.getProperty('lastLetter') || '0', 10));
  props.setProperty('lastLetter', String(max + 1));
  return max + 1;
}

// To start again from PRL-0001: delete the letter rows, then run this once.
function resetLetterCounter() {
  PropertiesService.getScriptProperties().setProperty('lastLetter', '0');
}

function text_(v, maxLen) {
  if (v === undefined || v === null) return '';
  return String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, maxLen);
}

// Stop text like =HYPERLINK(...) from running as a formula in the sheet.
function safe_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
function unsafe_(v) { const t = String(v); return t.charAt(0) === "'" ? t.slice(1) : t; }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
