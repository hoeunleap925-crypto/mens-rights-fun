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
 *    POST {action:'delete', password, chatId}         → deletes the whole chat (all its rows)          (admin only)
 *    POST {action:'end', password, chatId, staff}     → ends the chat; 1 minute later all its rows are deleted
 *    POST {action:'whoami', password}                 → {role:'admin'|'staff', name}
 *    POST {action:'team' | 'teamAdd' {name,newPassword} | 'teamRemove' {name}, password}   (admin only)
 *    POST {action:'teamEdit' {oldName,name,newPassword?} | 'teamPause' {name,paused} | 'teamVerify' {name,verified}, password}  (admin only)
 *  Team members log in with their OWN password (added by the admin on admin.html → 👥 ក្រុមការងារ):
 *    they can use inbox / open / reply only, and always answer under their own name.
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
const BOSS_NAME = 'ប្រធានអង្គការ-MRO';   // the admin (owner) always answers under this name, with the ✔ badge
const END_AFTER_MS = 60 * 1000;   // an ended chat is deleted 1 minute after 'End chat'
const MAX_WRONG = 8;              // wrong admin passwords in 15 minutes → admin locked for 15 minutes

/* ---------------- web app ---------------- */
function doGet(e) {
  const p = (e && e.parameter) || {};
  const chatId = cleanId_(p.chat);
  purgeEnded_();
  if (!chatId) return json_({ ok: true, message: 'MRO chat is running' });
  const after = Math.max(0, parseInt(p.after || '0', 10) || 0);
  const rows = rowsOf_(chatId);
  const vf = verifiedNames_();
  const msgs = rows.filter(m => m.n > after).map(m => ({ n: m.n, from: m.from, name: m.from === 'visitor' ? '' : m.name, text: m.text, at: m.at, verified: m.from !== 'visitor' && !!vf[m.name] }));
  const lastVisitor = rows.filter(m => m.from === 'visitor').pop();
  return json_({ ok: true, messages: msgs, seen: !!(lastVisitor && lastVisitor.read), ended: !!ended_()[chatId] });   // seen = the team has read the visitor's last message
}

function doPost(e) {
  let d;
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'bad_json' }); }

  if (d.action === 'send') return visitorSend_(d);

  // everything else needs a password: the admin's, or a team member's own password
  const cache = CacheService.getScriptCache();
  const wrong = parseInt(cache.get('wrong') || '0', 10);
  if (wrong >= MAX_WRONG) return json_({ ok: false, error: 'locked' });
  const real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD') || '';
  if (real.length < 8) return json_({ ok: false, error: 'no_password_set' });
  const pw = String(d.password || '');
  let user = null;
  if (pw === real) user = { role: 'admin', name: BOSS_NAME, verified: true };
  else {
    const t = findStaff_(pw);
    if (t && t.paused) return json_({ ok: false, error: 'paused' });   // right password, but the admin paused this member
    if (t) user = { role: 'staff', name: t.name, verified: !!t.verified };
  }
  if (!user) {
    cache.put('wrong', String(wrong + 1), 15 * 60);
    Utilities.sleep(800);
    return json_({ ok: false, error: 'wrong_password' });
  }
  if (d.action === 'whoami') return json_({ ok: true, role: user.role, name: user.name, verified: !!user.verified });
  d.staff = user.name;                                     // everyone answers under their own name (admin = BOSS_NAME)          // a team member always answers under their own name

  if (d.action === 'inbox') { purgeEnded_(); return json_({ ok: true, chats: inbox_() }); }
  if (d.action === 'end') return endChat_(cleanId_(d.chatId), staff_(d.staff) || 'MRO');
  if (d.action === 'open') return json_({ ok: true, messages: openChat_(cleanId_(d.chatId), staff_(d.staff)) });
  if (d.action === 'reply') return adminReply_(d);
  // only the admin (owner) can delete chats and manage the team
  if (['delete', 'team', 'teamAdd', 'teamRemove', 'teamEdit', 'teamPause', 'teamVerify'].indexOf(d.action) >= 0 && user.role !== 'admin') return json_({ ok: false, error: 'admin_only' });
  if (d.action === 'delete') return json_({ ok: true, deleted: deleteChat_(cleanId_(d.chatId)) });
  if (d.action === 'team') return json_({ ok: true, team: team_().map(t => ({ name: t.name, added: t.added, paused: !!t.paused, verified: !!t.verified })) });
  if (d.action === 'teamVerify') return teamVerify_(staff_(d.name), !!d.verified);
  if (d.action === 'teamEdit') return teamEdit_(d);
  if (d.action === 'teamPause') return teamPause_(staff_(d.name), !!d.paused);
  if (d.action === 'teamAdd') return teamAdd_(d);
  if (d.action === 'teamRemove') return json_({ ok: true, removed: teamRemove_(staff_(d.name)) });
  return json_({ ok: false, error: 'bad_action' });
}

/* ---------------- visitor ---------------- */
function visitorSend_(d) {
  const chatId = cleanId_(d.chatId);
  const text = text_(d.text, MAX_TEXT);
  const name = text_(d.name, 40) || 'ភ្ញៀវ';
  if (!chatId || !text) return json_({ ok: false, error: 'empty' });
  if (ended_()[chatId]) return json_({ ok: false, error: 'ended' });   // this chat was ended: the website starts a new one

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
    if (m.from === 'system') { if (m.text === 'ended') c.ended = true; else c.helper = m.name; return; }   // 'joined'/'ended' lines are not messages
    c.count++;
    if (m.from === 'visitor') { c.name = m.name || c.name; if (!m.read) c.unread++; }
    else { c.staff = m.name; c.helper = m.name; }
    c.last = m.text; c.lastAt = m.at; c.lastFrom = m.from;
  });
  const vf = verifiedNames_();
  Object.keys(by).forEach(k => { const c = by[k]; c.helperVerified = !!(c.helper && vf[c.helper]); });
  return Object.keys(by).map(k => by[k]).sort((a, b) => a.lastAt < b.lastAt ? 1 : -1);
}

function openChat_(chatId, staff) {
  if (!chatId) return [];
  markRead_(chatId);
  if (staff) ensureJoin_(chatId, staff);
  const vf = verifiedNames_();
  return rowsOf_(chatId).map(m => ({ n: m.n, from: m.from, name: m.name, text: m.text, at: m.at, verified: m.from !== 'visitor' && !!vf[m.name] }));
}

// The first time a team member opens or answers a chat, the visitor sees '<name> joined' (like Facebook).
function ensureJoin_(chatId, staff) {
  if (!rowsOf_(chatId).some(m => m.from === 'visitor')) return;           // empty chat: nothing to join
  if (ended_()[chatId]) return;
  if (rowsOf_(chatId).some(m => m.from === 'system' && m.text === 'joined' && m.name === staff)) return;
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

/* ---------------- end chat ----------------
   'End chat' adds a line '<staff> ended the chat' (the visitor sees it), and remembers the time in the
   Script Property ENDED. One minute later the next check (visitor or admin page) deletes the whole chat,
   and the visitor's website starts a fresh chat. */
function ended_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('ENDED') || '{}'); } catch (e) { return {}; }
}
function endChat_(chatId, staff) {
  if (!chatId) return json_({ ok: false, error: 'empty' });
  const e = ended_();
  if (!e[chatId]) {
    append_(chatId, 'system', staff, 'ended');
    e[chatId] = Date.now();
    PropertiesService.getScriptProperties().setProperty('ENDED', JSON.stringify(e));
  }
  return json_({ ok: true, deleteAt: e[chatId] + END_AFTER_MS });
}
function purgeEnded_() {
  const e = ended_(), now = Date.now();
  const due = Object.keys(e).filter(id => now - e[id] >= END_AFTER_MS);
  if (!due.length) return;
  due.forEach(id => { deleteChat_(id); delete e[id]; });
  PropertiesService.getScriptProperties().setProperty('ENDED', JSON.stringify(e));
}

/* ---------------- team members (people who answer chats) ----------------
   Saved in Script Properties as TEAM (passwords are never saved as they are, only a scrambled 'hash').
   A team member logs in to admin.html with their own password and can ONLY see and answer chats. */
function team_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('TEAM') || '[]'); } catch (e) { return []; }
}
function saveTeam_(t) { PropertiesService.getScriptProperties().setProperty('TEAM', JSON.stringify(t)); }
function hash_(salt, pw) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + pw, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
function findStaff_(pw) {
  if (!pw) return null;
  return team_().filter(t => hash_(t.salt, pw) === t.hash)[0] || null;
}
function teamAdd_(d) {
  const name = staff_(d.name), pw = String(d.newPassword || '');
  if (!name) return json_({ ok: false, error: 'no_name' });
  if (name === BOSS_NAME) return json_({ ok: false, error: 'name_used' });
  if (pw.length < 6) return json_({ ok: false, error: 'short_password' });
  const real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD') || '';
  if (pw === real || findStaff_(pw)) return json_({ ok: false, error: 'password_used' });   // every password must be different
  const t = team_().filter(x => x.name !== name);                                            // same name = change their password
  const salt = Utilities.getUuid();
  t.push({ name: name, salt: salt, hash: hash_(salt, pw), added: Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd') });
  saveTeam_(t);
  return json_({ ok: true });
}
// the admin changes a member's name and/or password (empty password = keep the old one)
function teamEdit_(d) {
  const old = staff_(d.oldName), name = staff_(d.name), pw = String(d.newPassword || '');
  const t = team_(), me = t.filter(x => x.name === old)[0];
  if (!me) return json_({ ok: false, error: 'not_found' });
  if (!name) return json_({ ok: false, error: 'no_name' });
  if (name === BOSS_NAME || t.some(x => x !== me && x.name === name)) return json_({ ok: false, error: 'name_used' });
  if (pw) {
    if (pw.length < 6) return json_({ ok: false, error: 'short_password' });
    const real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD') || '';
    if (pw === real || t.some(x => x !== me && hash_(x.salt, pw) === x.hash)) return json_({ ok: false, error: 'password_used' });
    me.salt = Utilities.getUuid(); me.hash = hash_(me.salt, pw);
  }
  me.name = name;
  saveTeam_(t);
  return json_({ ok: true });
}
// pause = the member can't log in or answer for now (nothing is deleted); resume = allowed again
function teamPause_(name, paused) {
  const t = team_(), me = t.filter(x => x.name === name)[0];
  if (!me) return json_({ ok: false, error: 'not_found' });
  me.paused = paused;
  saveTeam_(t);
  return json_({ ok: true });
}
// ✔ verified: a blue badge next to the member's name, so visitors know it is a real MRO team member
function teamVerify_(name, verified) {
  const t = team_(), me = t.filter(x => x.name === name)[0];
  if (!me) return json_({ ok: false, error: 'not_found' });
  me.verified = verified;
  saveTeam_(t);
  return json_({ ok: true });
}
function verifiedNames_() {
  const v = {};
  team_().forEach(t => { if (t.verified) v[t.name] = true; });
  v[BOSS_NAME] = true;
  return v;
}
function teamRemove_(name) {
  const t = team_(), left = t.filter(x => x.name !== name);
  saveTeam_(left);
  return t.length - left.length;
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
