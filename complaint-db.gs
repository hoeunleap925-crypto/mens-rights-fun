/**
 * អង្គការសិទ្ធិបុរស (MRO) — Complaint Office database (ការិយាល័យទទួលពាក្យបណ្តឹង).
 *
 *  doPost → saves one complaint in the "Complaints" sheet and gives the next
 *           case number in order: CASE-0001, CASE-0002, ...  Returns { ok, caseNo }.
 *  doGet  → ?query=CASE-0001 → shows that case's number, date, problem, urgency, story and status.
 *           The plaintiff's name is NEVER shown.
 *  Status: type it in the "Status" column of the sheet (e.g. បានដោះស្រាយ). Empty = កំពុងចាត់ការ.
 *
 * Paste ALL of this into Extensions → Apps Script of the complaints Google Sheet,
 * Save, then Deploy → Manage deployments → Edit → Version: New version → Deploy
 * (Execute as: Me, Who has access: Anyone). The web app link stays the same.
 */

const CASE_SHEET = 'Complaints';
const CASE_HEADERS = ['Case No', 'Received At', 'Plaintiff', 'Category', 'Urgency', 'Story', 'Public Post OK', 'Date', 'Status'];
const CASE_PREFIX = 'CASE-';
const CASE_DIGITS = 4;          // CASE-0001 ... CASE-9999 (it keeps working after 9999)

/* ---------------- save a complaint ---------------- */
function doPost(e) {
  let data;
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json' });
  }

  const name = text_(data.name, 40);
  const category = text_(data.category, 80);
  const urgency = text_(data.urgency, 40);
  const story = text_(data.story, 300);
  const pub = data.public ? 'Yes' : 'No';
  const issued = text_(data.issued, 40);
  if (!name || !story) return json_({ ok: false, error: 'name_and_story_required' });

  // only one person at a time may take the next number
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ ok: false, error: 'busy_try_again' });
  try {
    const sheet = getSheet_();
    const caseNo = CASE_PREFIX + String(nextNumber_(sheet)).padStart(CASE_DIGITS, '0');
    sheet.appendRow([caseNo, new Date(), safe_(name), safe_(category), safe_(urgency), safe_(story), pub, safe_(issued), '']);
    SpreadsheetApp.flush();   // write now, before the lock is released
    return json_({ ok: true, caseNo: caseNo });
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- find a case (no name) ---------------- */
function doGet(e) {
  const q = text_(e && e.parameter && e.parameter.query, 20);
  if (!q) return json_({ ok: true, message: 'MRO complaint office is running' });
  const m = q.toUpperCase().replace(/\s+/g, '').match(/^(?:CASE-?)?(\d{1,6})$/);
  if (!m) return json_({ ok: false, error: 'bad_case_number' });
  const wanted = CASE_PREFIX + String(parseInt(m[1], 10)).padStart(CASE_DIGITS, '0');

  const sheet = getSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return json_({ ok: true, results: [] });
  const rows = sheet.getRange(2, 1, last - 1, CASE_HEADERS.length).getValues();
  const results = rows.filter(r => String(r[0]).toUpperCase() === wanted).slice(0, 1).map(r => ({
    caseNo: String(r[0]),
    category: unsafe_(r[3]),
    urgency: unsafe_(r[4]),
    story: unsafe_(r[5]),
    date: unsafe_(r[7]),
    status: unsafe_(r[8])
  }));
  return json_({ ok: true, results: results });
}

/* ---------------- helpers ---------------- */
function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CASE_SHEET);
  if (!sheet) sheet = ss.insertSheet(CASE_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(CASE_HEADERS);
    sheet.getRange(1, 1, 1, CASE_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (!sheet.getRange(1, CASE_HEADERS.length).getValue()) {
    // sheet made before the Status column: add its title once
    sheet.getRange(1, CASE_HEADERS.length).setValue('Status').setFontWeight('bold');
  }
  return sheet;
}

// Next number = biggest number ever given + 1 (from the sheet AND a saved counter),
// so a case number is never given twice, even if rows are sorted or deleted.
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
  max = Math.max(max, parseInt(props.getProperty('lastCase') || '0', 10));
  props.setProperty('lastCase', String(max + 1));
  return max + 1;
}

// To start again from CASE-0001: delete the complaint rows, then run this once.
function resetCaseCounter() {
  PropertiesService.getScriptProperties().setProperty('lastCase', '0');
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
