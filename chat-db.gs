/**
 * អង្គការសិទ្ធិបុរស (MRO) — Online Support chat.
 *
 * Visitors write from the chat bubble on the website; the admin answers from admin.html.
 * Every message is one row in the "Chats" sheet.
 *
 *  Visitor (no password):
 *    POST {action:'send', chatId, name, text}        → saves the visitor's message
 *    GET  ?chat=<chatId>&after=<n>                    → messages of THAT chat only (the chatId is a long secret
 *                                                       made by the visitor's browser, so nobody can read other chats)
 *  Admin (password = Script Property ADMIN_PASSWORD, the same password as the admin page):
 *    POST {action:'inbox', password}                  → list of chats, newest first, with unread counts
 *    POST {action:'open',  password, chatId, staff}   → whole chat, marks it as read; the first time, adds "<staff> joined"
 *    POST {action:'reply', password, chatId, text, staff} → saves the answer under the team member's name
 *    POST {action:'delete', password, chatId}         → deletes the whole chat (all its rows)
 *
 * SET UP (one time):
 *  1. Make a new Google Sheet, name it "MRO Chats". Extensions → Apps Script.
 *  2. Paste ALL of this file. Save.
 *  3. ⚙️ Project Settings → Script Properties → Add script property:
 *        ADMIN_PASSWORD  =  (the SAME password you use for the admin page)
 *  4. Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 *     Copy the Web app URL and give it to Claude.
 * After a change: Deploy → Manage deployments → Edit → Version: New version → Deploy.
 */

const CHAT_SHEET = 'Chats';
const CHAT_HEADERS = ['Time', 'Chat ID', 'From', 'Name', 'Message', 'Read'];
const TIME_ZONE = 'Asia/Phnom_Penh';
const MAX_TEXT = 500;
const MAX_WRONG = 8;              // wrong admin passwords in 15 minutes → admin locked for 15 minutes

/* ---------------- web app ---------------- */
function doGet(e) {
  const p = (e && e.parameter) || {};
  const chatId = cleanId_(p.chat);
  if (!chatId) return json_({ ok: true, message: 'MRO chat is running' });
  const after = Math.max(0, parseInt(p.after || '0', 10) || 0);
  const rows = rowsOf_(chatId);
  const msgs = rows.filter(m => m.n > after).map(m => ({ n: m.n, from: m.from, name: m.from === 'visitor' ? '' : m.name, text: m.text, at: m.at }));
  const lastVisitor = rows.filter(m => m.from === 'visitor').pop();
  return json_({ ok: true, messages: msgs, seen: !!(lastVisitor && lastVisitor.read) });   // seen = the team has read the visitor's last message
}

function doPost(e) {
  let d;
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'bad_json' }); }

  if (d.action === 'send') return visitorSend_(d);

  // everything else is for the admin
  const cache = CacheService.getScriptCache();
  const wrong = parseInt(cache.get('wrong') || '0', 10);
  if (wrong >= MAX_WRONG) return json_({ ok: false, error: 'locked' });
  const real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD') || '';
  if (real.length < 8) return json_({ ok: false, error: 'no_password_set' });
  if (String(d.password || '') !== real) {
    cache.put('wrong', String(wrong + 1), 15 * 60);
    Utilities.sleep(800);
    return json_({ ok: false, error: 'wrong_password' });
  }
  if (d.action === 'inbox') return json_({ ok: true, chats: inbox_() });
  if (d.action === 'open') return json_({ ok: true, messages: openChat_(cleanId_(d.chatId), staff_(d.staff)) });
  if (d.action === 'reply') return adminReply_(d);
  if (d.action === 'delete') return json_({ ok: true, deleted: deleteChat_(cleanId_(d.chatId)) });
  return json_({ ok: false, error: 'bad_action' });
}

/* ---------------- visitor ---------------- */
function visitorSend_(d) {
  const chatId = cleanId_(d.chatId);
  const text = text_(d.text, MAX_TEXT);
  const name = text_(d.name, 40) || 'ភ្ញៀវ';
  if (!chatId || !text) return json_({ ok: false, error: 'empty' });

  // anti-spam: 1 message every 2 seconds and 40 messages an hour per chat, 600 an hour for the whole site
  const cache = CacheService.getScriptCache();
  if (cache.get('last_' + chatId)) return json_({ ok: false, error: 'too_fast' });
  const hourKey = 'h_' + chatId, siteKey = 'site_' + Utilities.formatDate(new Date(), TIME_ZONE, 'yyyyMMddHH');
  const hour = parseInt(cache.get(hourKey) || '0', 10), site = parseInt(cache.get(siteKey) || '0', 10);
  if (hour >= 40 || site >= 600) return json_({ ok: false, error: 'too_many' });
  cache.put('last_' + chatId, '1', 2);
  cache.put(hourKey, String(hour + 1), 3600);
  cache.put(siteKey, String(site + 1), 3600);

  return json_({ ok: true, n: append_(chatId, 'visitor', name, text) });
}

/* ---------------- admin ---------------- */
function adminReply_(d) {
  const chatId = cleanId_(d.chatId), text = text_(d.text, MAX_TEXT);
  if (!chatId || !text) return json_({ ok: false, error: 'empty' });
  const staff = staff_(d.staff) || 'MRO';
  ensureJoin_(chatId, staff);
  const n = append_(chatId, 'admin', staff, text);
  markRead_(chatId);
  return json_({ ok: true, n: n });
}

function inbox_() {
  const by = {};
  allRows_().forEach(m => {
    const c = by[m.chatId] || (by[m.chatId] = { chatId: m.chatId, name: 'ភ្ញៀវ', last: '', lastAt: '', lastFrom: '', unread: 0, count: 0 });
    if (m.from === 'system') return;          // 'joined' lines are not messages
    c.count++;
    if (m.from === 'visitor') { c.name = m.name || c.name; if (!m.read) c.unread++; }
    else c.staff = m.name;
    c.last = m.text; c.lastAt = m.at; c.lastFrom = m.from;
  });
  return Object.keys(by).map(k => by[k]).sort((a, b) => a.lastAt < b.lastAt ? 1 : -1);
}

function openChat_(chatId, staff) {
  if (!chatId) return [];
  markRead_(chatId);
  if (staff) ensureJoin_(chatId, staff);
  return rowsOf_(chatId).map(m => ({ n: m.n, from: m.from, name: m.name, text: m.text, at: m.at }));
}

// The first time a team member opens or answers a chat, the visitor sees '<name> joined' (like Facebook).
function ensureJoin_(chatId, staff) {
  if (!rowsOf_(chatId).some(m => m.from === 'visitor')) return;           // empty chat: nothing to join
  if (rowsOf_(chatId).some(m => m.from === 'system' && m.name === staff)) return;
  append_(chatId, 'system', staff, 'joined');
}
// team member names: letters only, max 30
function staff_(v) { return text_(v, 30).replace(/[<>]/g, ''); }

function deleteChat_(chatId) {
  if (!chatId) return 0;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(), last = sh.getLastRow();
    if (last < 2) return 0;
    const ids = sh.getRange(2, 2, last - 1, 1).getValues();
    let n = 0;
    for (let i = ids.length - 1; i >= 0; i--) {            // from the bottom, so row numbers don't shift
      if (String(ids[i][0]) === chatId) { sh.deleteRow(i + 2); n++; }
    }
    return n;
  } finally { lock.releaseLock(); }
}

/* ---------------- sheet helpers ---------------- */
function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CHAT_SHEET);
  if (!sh) sh = ss.insertSheet(CHAT_SHEET);
  if (sh.getLastRow() === 0) {
    sh.appendRow(CHAT_HEADERS);
    sh.getRange(1, 1, 1, CHAT_HEADERS.length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function append_(chatId, from, name, text) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const now = new Date();
    sh.appendRow([now, chatId, from, safe_(name), safe_(text), from === 'visitor' ? '' : 'yes']);
    SpreadsheetApp.flush();
    return now.getTime();            // the time (in ms) is the message number (n), so deleting rows never mixes them up
  } finally { lock.releaseLock(); }
}

function allRows_() {
  const sh = sheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, CHAT_HEADERS.length).getValues().map((r, i) => ({
    n: r[0] instanceof Date ? r[0].getTime() : i + 2,
    at: r[0] instanceof Date ? Utilities.formatDate(r[0], TIME_ZONE, 'yyyy-MM-dd HH:mm') : String(r[0]),
    chatId: String(r[1]), from: String(r[2]), name: unsafe_(r[3]), text: unsafe_(r[4]), read: String(r[5]) === 'yes'
  }));
}

function rowsOf_(chatId) { return allRows_().filter(m => m.chatId === chatId); }

function markRead_(chatId) {
  const sh = sheet_(), last = sh.getLastRow();
  if (last < 2) return;
  const ids = sh.getRange(2, 2, last - 1, 2).getValues();   // Chat ID, From
  const read = sh.getRange(2, 6, last - 1, 1).getValues();
  let changed = false;
  ids.forEach((r, i) => { if (String(r[0]) === chatId && r[1] === 'visitor' && read[i][0] !== 'yes') { read[i][0] = 'yes'; changed = true; } });
  if (changed) sh.getRange(2, 6, last - 1, 1).setValues(read);
}

// chat ids are made by the visitor's browser: 20–40 letters/numbers
function cleanId_(v) { const s = String(v || ''); return /^[A-Za-z0-9]{20,40}$/.test(s) ? s : ''; }
function text_(v, max) { return v == null ? '' : String(v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, max); }
// Stop text like =HYPERLINK(...) from running as a formula in the sheet.
function safe_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
function unsafe_(v) { const t = String(v); return t.charAt(0) === "'" ? t.slice(1) : t; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
