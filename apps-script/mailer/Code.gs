/**
 * Drive Books - MAILER (Google Apps Script). DRAFT v0.3.
 *
 * Runs as the DEDICATED AGENT MAILBOX account, in a standalone script project owned by
 * that account. Recommended: a Google Workspace user on the owner's own domain (for
 * example billing@example.com), so mail goes out from that domain. Alternative: a free
 * Gmail made only for the agent. Either way it is never the owner's personal mailbox. It exists for one reason: the Gmail
 * connectors agents use generally cannot attach a Drive file to a message, but Apps
 * Script can. It only touches the agent mailbox, never the owner's.
 *
 * Every 5 minutes it reads the `Requests` tab of the Ledger (shared with this account
 * through the books folder) and handles:
 *   email_draft  - creates a Gmail draft IN THE AGENT MAILBOX with the invoice/estimate PDF
 *                  attached, From-name = business name, Reply-To = owner's real address,
 *                  CC owner (setting). A human opens the agent mailbox and presses Send.
 *   email_send   - sends it (only if BOTH ALLOW_AGENT_SEND below is true AND
 *                  Settings.delivery_mode is agent_send). Otherwise it refuses.
 * It also notices when a human has sent a draft by hand and marks the document `sent`.
 *
 * Safety: recipients must be active contacts of that client (or the owner's address), and
 * attachments must live inside the books folder. Turning on sending requires a person to
 * edit this file in the agent account's script editor; the agent cannot flip it.
 *
 * Daily limits differ: about 100 recipients/day for a free Gmail, 1,500 for a Workspace
 * user (https://developers.google.com/apps-script/guides/services/quotas). Ample either way.
 *
 * Install: see docs/install-guide.md (Part 4). Fill CONFIG, run `setupMailer` once.
 */

var CONFIG = {
  ledgerSpreadsheetId: '',   // the "Ledger ID" the engine printed at setup (from the Ledger URL)
  ALLOW_AGENT_SEND: false    // true = the agent may send (after the owner says yes in chat). false = drafts only.
};

var POLL_MINUTES = 5;
var MAIL_ACTIONS = ['email_draft', 'email_send'];
var EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

// ---- Pure helpers (unit-tested) ---------------------------------------------------------

function splitEmails(v) {
  if (Array.isArray(v)) return v.map(function (x) { return String(x).trim(); }).filter(String);
  return String(v || '').split(/[,;]/).map(function (x) { return x.trim(); }).filter(String);
}

/** Every recipient must be a known active contact for the client, or the owner's own address. */
function checkRecipients(to, cc, allowed) {
  var ok = {}; allowed.forEach(function (e) { ok[String(e).toLowerCase()] = true; });
  var all = to.concat(cc);
  if (to.length === 0) return 'No "to" recipient.';
  for (var i = 0; i < all.length; i++) {
    if (!EMAIL_RE.test(all[i])) return 'Not an email address: ' + all[i];
    if (!ok[all[i].toLowerCase()]) return all[i] + ' is not a saved contact for this client. Add the contact first.';
  }
  return '';
}

function textToHtml(t) {
  return String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}

function mergeCc(cc, ownerEmail, ccOwner, to) {
  var out = cc.slice();
  var lower = to.concat(out).map(function (x) { return x.toLowerCase(); });
  if (ccOwner && ownerEmail && lower.indexOf(ownerEmail.toLowerCase()) < 0) out.push(ownerEmail);
  return out;
}

// ---- Apps Script ---------------------------------------------------------------------------

/** Run once, signed in as the agent mailbox account. */
function setupMailer() {
  if (!CONFIG.ledgerSpreadsheetId) throw new Error('Paste the Ledger ID into CONFIG.ledgerSpreadsheetId first.');
  var ss = SpreadsheetApp.openById(CONFIG.ledgerSpreadsheetId); // fails if the folder is not shared with this account
  var s = readSettings_(ss), me = Session.getEffectiveUser().getEmail().toLowerCase();
  if (me === String(s.owner_google_account).toLowerCase()) {
    throw new Error('Run this as the agent mailbox account, not as the business owner.');
  }
  if (s.agent_account_email && me !== String(s.agent_account_email).toLowerCase()) {
    throw new Error('Settings say the agent account is ' + s.agent_account_email + ' but this is ' + me);
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processMailQueue') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processMailQueue').timeBased().everyMinutes(POLL_MINUTES).create();
  processMailQueue();
  Logger.log('Mailer installed for ' + me + '. Sending allowed: ' + CONFIG.ALLOW_AGENT_SEND);
}

function processMailQueue() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var ss = SpreadsheetApp.openById(CONFIG.ledgerSpreadsheetId);
    var s = readSettings_(ss);
    if (!s.mailer_heartbeat || minutesSince_(s.mailer_heartbeat) > 55) setSetting_(ss, 'mailer_heartbeat', nowIso_(s.timezone));
    syncSent_(ss, s);
    readTable_(ss, 'Requests').filter(function (r) {
      return r.status === 'pending' && MAIL_ACTIONS.indexOf(r.action) >= 0;
    }).forEach(function (req) { handleMail_(ss, s, req); });
  } finally { lock.releaseLock(); }
}

function handleMail_(ss, s, req) {
  var tz = s.timezone;
  updateRow_(ss, 'Requests', 'request_id', req.request_id, { status: 'working', processed_at: nowIso_(tz), processed_by: 'mailer' });
  try {
    var p = req.params_json ? JSON.parse(req.params_json) : {};
    var meta = req.target_type === 'invoice' ? { tab: 'Invoices', idKey: 'invoice_id' }
      : req.target_type === 'estimate' ? { tab: 'Estimates', idKey: 'estimate_id' } : null;
    if (!meta) throw new Error('target_type must be invoice or estimate');
    var doc = findBy_(readTable_(ss, meta.tab), meta.idKey, req.target_id);
    if (!doc) throw new Error(req.target_type + ' ' + req.target_id + ' not found');
    if (doc.status === 'draft' || !doc.pdf_file_id) throw new Error((doc.number || req.target_id) + ' has no PDF yet. Finalize it first.');
    if (doc.status === 'void') throw new Error(doc.number + ' is void.');
    var sending = req.action === 'email_send';
    if (sending && !(CONFIG.ALLOW_AGENT_SEND === true && s.delivery_mode === 'agent_send')) {
      throw new Error('Sending by the agent is turned off. Use email_draft; a person sends it from the agent mailbox.');
    }
    var allowed = readTable_(ss, 'Contacts').filter(function (c) {
      return c.client_id === doc.client_id && c.status !== 'archived' && c.email;
    }).map(function (c) { return c.email; }).concat([s.business_email]);
    var to = splitEmails(p.to || doc.to_emails), cc = splitEmails(p.cc || doc.cc_emails);
    var bad = checkRecipients(to, cc, allowed);
    if (bad) throw new Error(bad);
    if (!p.subject || !p.body) throw new Error('subject and body are required');
    cc = mergeCc(cc, s.business_email, parseBool_(s.cc_owner_on_email), to);
    var attachments = [];
    if (p.attach !== false) {
      var fileId = p.attach_file_id || doc.pdf_file_id;
      var file = DriveApp.getFileById(fileId);
      if (!isInsideFolder_(file, s.root_folder_id)) throw new Error('Attachment is outside the books folder.');
      if (file.getMimeType() !== 'application/pdf') throw new Error('Attachment is not a PDF.');
      attachments.push(file.getBlob());
    }
    // kind: invoice | estimate (the document itself) or reminder | receipt | other (follow-ups:
    // they never change the document's status or delivery fields).
    var primary = !p.kind || p.kind === 'invoice' || p.kind === 'estimate';
    // Replace an older draft for the same document so only one is waiting.
    var oldDraft = primary && String(doc.delivery_ref || '').indexOf('draft:') === 0 ? String(doc.delivery_ref).slice(6) : '';
    if (oldDraft) { try { GmailApp.getDraft(oldDraft).deleteDraft(); } catch (e) { /* already gone */ } }
    var draft = GmailApp.createDraft(to.join(','), p.subject, p.body, {
      cc: cc.join(','), replyTo: s.business_email, name: s.business_name,
      htmlBody: textToHtml(p.body), attachments: attachments
    });
    var fields, result;
    if (sending) {
      var msg = draft.send();
      fields = { status: doc.status === 'ready' || doc.status === 'drafted' ? 'sent' : doc.status,
        sent_at: nowIso_(tz), delivery_mode: 'agent_send', delivery_ref: 'msg:' + msg.getId(),
        to_emails: to.join(', '), cc_emails: cc.join(', ') };
      result = { sent: true, message_id: msg.getId(), message: 'Sent ' + doc.number + ' to ' + to.join(', ') };
    } else {
      fields = { delivery_mode: 'draft_for_review', delivery_ref: 'draft:' + draft.getId(),
        to_emails: to.join(', '), cc_emails: cc.join(', ') };
      if (doc.status === 'ready') fields.status = 'drafted';
      result = { drafted: true, draft_id: draft.getId(), message: 'Draft for ' + doc.number + ' is waiting in ' +
        Session.getEffectiveUser().getEmail() + ' > Drafts' };
    }
    if (!primary) fields = {};
    fields.updated_at = nowIso_(tz);
    updateRow_(ss, meta.tab, meta.idKey, req.target_id, fields);
    updateRow_(ss, 'Requests', 'request_id', req.request_id, { status: 'done', result_json: JSON.stringify(result),
      result_message: result.message, processed_at: nowIso_(tz) });
    audit_(ss, s, sending ? 'send' : 'draft', req.target_type, doc.number, result.message, '', fields);
  } catch (e) {
    updateRow_(ss, 'Requests', 'request_id', req.request_id, { status: 'error', result_message: String(e.message || e), processed_at: nowIso_(tz) });
    audit_(ss, s, 'error', req.target_type || 'request', req.target_id, req.action + ' failed: ' + e.message, '', '');
  }
}

/** A person sent the draft from the agent mailbox by hand: find it in Sent and record it. */
function syncSent_(ss, s) {
  [['Invoices', 'invoice_id'], ['Estimates', 'estimate_id']].forEach(function (m) {
    readTable_(ss, m[0]).forEach(function (d) {
      if (d.status !== 'drafted' || String(d.delivery_ref).indexOf('draft:') !== 0) return;
      var stillDraft = false;
      try { stillDraft = !!GmailApp.getDraft(String(d.delivery_ref).slice(6)).getId(); } catch (e) { stillDraft = false; }
      if (stillDraft) return;
      var threads = GmailApp.search('in:sent subject:"' + d.number + '" newer_than:60d', 0, 5);
      if (threads.length) {
        var msgs = threads[0].getMessages(), last = msgs[msgs.length - 1];
        updateRow_(ss, m[0], m[1], d[m[1]], { status: 'sent', sent_at: Utilities.formatDate(last.getDate(),
          s.timezone || 'America/New_York', "yyyy-MM-dd'T'HH:mm:ssXXX"), delivery_ref: 'msg:' + last.getId(),
          updated_at: nowIso_(s.timezone) });
        audit_(ss, s, 'send', m[0] === 'Invoices' ? 'invoice' : 'estimate', d.number, 'Sent by a person from the agent mailbox', '', '');
      } else {
        updateRow_(ss, m[0], m[1], d[m[1]], { status: 'ready', delivery_ref: '', updated_at: nowIso_(s.timezone) });
        audit_(ss, s, 'update', m[0] === 'Invoices' ? 'invoice' : 'estimate', d.number, 'Draft was deleted without sending; back to ready', '', '');
      }
    });
  });
}

function isInsideFolder_(file, rootId) {
  var queue = [], seen = {}, it = file.getParents();
  while (it.hasNext()) queue.push(it.next());
  while (queue.length) {
    var f = queue.shift();
    if (f.getId() === rootId) return true;
    if (seen[f.getId()]) continue;
    seen[f.getId()] = true;
    var up = f.getParents();
    while (up.hasNext()) queue.push(up.next());
  }
  return false;
}

// ---- Small Sheet helpers (duplicated from the engine on purpose: two separate projects) ----

function parseBool_(v) { var x = String(v).trim().toLowerCase(); return v === true || x === 'true' || x === 'yes' || x === '1'; }
function minutesSince_(iso) { var t = new Date(iso).getTime(); return isNaN(t) ? 1e9 : (Date.now() - t) / 60000; }
function nowIso_(tz) { return Utilities.formatDate(new Date(), tz || 'America/New_York', "yyyy-MM-dd'T'HH:mm:ssXXX"); }
function findBy_(list, key, val) { for (var i = 0; i < list.length; i++) if (String(list[i][key]) === String(val)) return list[i]; return null; }

function readSettings_(ss) {
  var v = ss.getSheetByName('Settings').getDataRange().getValues(), s = {};
  for (var i = 1; i < v.length; i++) if (v[i][0]) s[String(v[i][0]).trim()] = v[i][1];
  return s;
}
function setSetting_(ss, key, value) {
  var sh = ss.getSheetByName('Settings'), v = sh.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][0]).trim() === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  sh.appendRow([key, value, '']);
}
function readTable_(ss, name) {
  var v = ss.getSheetByName(name).getDataRange().getValues(), h = v[0], out = [];
  for (var r = 1; r < v.length; r++) {
    var o = {}, blank = true;
    for (var c = 0; c < h.length; c++) { o[String(h[c]).trim()] = v[r][c]; if (v[r][c] !== '') blank = false; }
    if (!blank) out.push(o);
  }
  return out;
}
function updateRow_(ss, tab, idKey, id, fields) {
  var sh = ss.getSheetByName(tab), v = sh.getDataRange().getValues(), h = v[0].map(String), col = h.indexOf(idKey);
  for (var r = 1; r < v.length; r++) {
    if (String(v[r][col]) === String(id)) {
      Object.keys(fields).forEach(function (k) {
        var c = h.indexOf(k); if (c < 0) throw new Error('Column ' + k + ' missing in ' + tab);
        sh.getRange(r + 1, c + 1).setValue(fields[k]);
      });
      return;
    }
  }
  throw new Error(tab + ' row not found: ' + id);
}
function audit_(ss, s, action, entity, ref, summary, before, after) {
  var sh = ss.getSheetByName('Audit'), h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var o = { timestamp: nowIso_(s.timezone), actor: 'mailer (Apps Script, ' + Session.getEffectiveUser().getEmail() + ')',
    action: action, entity: entity, entity_ref: ref, summary: summary,
    before_json: before ? JSON.stringify(before) : '', after_json: after ? JSON.stringify(after) : '' };
  sh.appendRow(h.map(function (k) { return o[k] === undefined ? '' : o[k]; }));
}

if (typeof module !== 'undefined') {
  module.exports = { splitEmails: splitEmails, checkRecipients: checkRecipients, textToHtml: textToHtml, mergeCc: mergeCc };
}
