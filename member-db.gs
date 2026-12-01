/**
 * អង្គការសិទ្ធិបុរស (MRO) — member database for the website.
 *
 *  doPost  → registers a new member, gives the next ID in order (MRO-0001, MRO-0002, ...),
 *            saves one row and returns { ok, memberId, member }.
 *  doGet   → ?query=MRO-0001  or  ?query=<part of a name>  → returns matching members.
 *
 * Paste ALL of this into Extensions → Apps Script of your Google Sheet, then deploy as a
 * Web app (Execute as: Me, Who has access: Anyone). See MEMBER-DB-SETUP.md.
 *
 * Privacy: photos are NOT stored. Only the details printed on the card are saved,
 * and anyone who knows a name or ID can look them up.
 */

const SHEET_NAME = 'Members';
const HEADERS = ['Member ID', 'Registered At', 'Name', 'Sex', 'Age',
                 'Who', 'Level Key', 'Fear Level', 'Issued Date'];
const ID_PREFIX = 'MRO-';
const ID_DIGITS = 4;           // MRO-0001 ... MRO-9999 (it keeps working after 9999: MRO-10000)
const MAX_RESULTS = 10;

/* ---------------- register ---------------- */
function doPost(e) {
  let data;
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_json' });
  }

  // check what the website sent
  const name = text_(data.name, 40);
  const sex = text_(data.sex, 10);
  const age = parseInt(data.age, 10);
  const who = data.who === 'g' ? 'g' : (data.who === 's' ? 's' : 'w');   // s = single (អត់មានគូ)
  const levelKey = /^(g?[0-3]|s)$/.test(String(data.levelKey)) ? String(data.levelKey) : '1';
  const levelText = text_(data.levelText, 60);
  const issued = text_(data.issued, 40);
  if (!name) return json_({ ok: false, error: 'name_required' });
  if (!(age >= 1 && age <= 120)) return json_({ ok: false, error: 'bad_age' });

  // only one person at a time may take the next number
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ ok: false, error: 'busy_try_again' });
  try {
    const sheet = getSheet_();
    const memberId = ID_PREFIX + String(nextNumber_(sheet)).padStart(ID_DIGITS, '0');
    sheet.appendRow([memberId, new Date(), safe_(name), safe_(sex), age,
                     who === 'g' ? 'Girlfriend' : (who === 's' ? 'Single' : 'Wife'), levelKey, safe_(levelText), safe_(issued)]);
    SpreadsheetApp.flush();   // write now, before the lock is released
    return json_({ ok: true, memberId: memberId,
                   member: { memberId, name, sex, age, who, levelKey, levelText, issued } });
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- search ---------------- */
function doGet(e) {
  const q = text_(e && e.parameter && e.parameter.query, 60);
  if (!q) return json_({ ok: true, message: 'MRO member database is running', results: [] });

  const sheet = getSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return json_({ ok: true, results: [] });
  const rows = sheet.getRange(2, 1, last - 1, HEADERS.length).getValues();

  let matches;
  const idMatch = q.toUpperCase().replace(/\s+/g, '').match(/^(?:MRO-?)?(\d{1,6})$/);
  if (idMatch) {
    const wanted = ID_PREFIX + String(parseInt(idMatch[1], 10)).padStart(ID_DIGITS, '0');
    matches = rows.filter(r => String(r[0]).toUpperCase() === wanted);
  } else {
    if (q.length < 2) return json_({ ok: false, error: 'query_too_short' });
    const needle = q.toLowerCase();
    matches = rows.filter(r => String(r[2]).toLowerCase().indexOf(needle) !== -1);
  }

  const results = matches.slice(0, MAX_RESULTS).map(r => ({
    memberId: String(r[0]),
    name: unsafe_(r[2]),
    sex: unsafe_(r[3]),
    age: r[4],
    who: r[5] === 'Girlfriend' ? 'g' : (r[5] === 'Single' ? 's' : 'w'),
    levelKey: String(r[6]),
    levelText: unsafe_(r[7]),
    issued: unsafe_(r[8])
  }));
  return json_({ ok: true, results: results, more: matches.length > MAX_RESULTS });
}

/* ---------------- helpers ---------------- */
function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Next number = biggest number ever given + 1.
// It looks at the sheet AND a saved counter, so a number is never given twice,
// even if rows are sorted or deleted (also the newest row).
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
  max = Math.max(max, parseInt(props.getProperty('lastNumber') || '0', 10));
  props.setProperty('lastNumber', String(max + 1));
  return max + 1;
}

function text_(v, maxLen) {
  if (v === undefined || v === null) return '';
  return String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, maxLen);
}

// Stop text like =HYPERLINK(...) from running as a formula in the sheet.
function safe_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
function unsafe_(v) { const s = String(v); return s.charAt(0) === "'" ? s.slice(1) : s; }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
