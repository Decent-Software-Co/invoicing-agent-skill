/**
 * Drive Books - ENGINE (Google Apps Script). DRAFT v0.3.
 *
 * Runs as the BUSINESS OWNER's Google account, in a standalone script project that only
 * she owns and nobody else can edit. It is the backbone of the books:
 *   - creates the books folder, the Ledger spreadsheet and the invoice template (setup)
 *   - assigns invoice/estimate numbers atomically (LockService)
 *   - computes all totals and tax (the agent's numbers are only a preview)
 *   - makes the PDF from the Google Docs template (never depends on the agent)
 *   - keeps amount_paid / balance / paid status in step with the Payments tab
 *   - builds reports into Reports/YYYY (Google Sheet + PDF), including the year-end pack
 *     (Sheet with one tab per report, a CSV per tab, and a PDF) for a tax preparer
 *   - makes weekly backups of the Ledger
 *
 * How the agent talks to it: the agent appends a row to the `Requests` tab with
 * status `pending` (for example action `finalize` for an invoice). A time-driven trigger
 * (every 5 minutes, installed by setup) picks it up, does the work and writes the result
 * back into the same row. Edits made through the Sheets API or by other scripts do NOT
 * fire onEdit/onChange triggers, so polling is the only mechanism that works for agents.
 *
 * Email is NOT done here. Mail actions (email_draft, email_send) are handled by the
 * separate MAILER script that runs as the dedicated agent mailbox account (a Google
 * Workspace user on the owner's domain, or a free Gmail).
 *
 * Install: see docs/install-guide.md. Fill in SETUP below, then run `setup` once.
 */

// ---- Fill these in before running setup (type between the quote marks) ----------
var SETUP = {
  businessName: '',          // e.g. 'Example Business Services'
  agentAccountEmail: '',     // the account made for the agent, e.g. 'billing@example.com' (Workspace) or 'examplebiz.billing@gmail.com'
  replyToEmail: '',          // the owner's real email address clients should reply to
  timezone: 'America/New_York' // US Eastern by default; change if the business is elsewhere
};
// ------------------------------------------------------------------------------------

var SCHEMA_VERSION = 3;
var POLL_MINUTES = 5;
var ENGINE_ACTIONS = ['finalize', 'rerender', 'void', 'report', 'backup'];
var MAIL_ACTIONS = ['email_draft', 'email_send'];

var HEADERS = {
  Settings: ['key', 'value', 'notes'],
  Clients: ['client_id', 'name', 'billing_address', 'default_terms_days', 'tax_exempt',
    'tax_exempt_note', 'notes', 'status', 'created_at'],
  Contacts: ['contact_id', 'client_id', 'name', 'email', 'phone', 'role',
    'is_primary_recipient', 'cc_by_default', 'status'],
  Items: ['item_id', 'name', 'description', 'unit', 'unit_price', 'taxable', 'income_category', 'status'],
  Estimates: ['estimate_id', 'number', 'client_id', 'issue_date', 'expiry_date', 'status',
    'subtotal', 'tax_total', 'total', 'tax_name', 'to_emails', 'cc_emails', 'notes_to_client',
    'pdf_file_id', 'pdf_version', 'sent_at', 'delivery_mode', 'delivery_ref',
    'converted_invoice_number', 'created_at', 'updated_at'],
  Invoices: ['invoice_id', 'number', 'client_id', 'estimate_number', 'issue_date', 'due_date',
    'status', 'subtotal', 'tax_total', 'total', 'amount_paid', 'balance', 'tax_name',
    'to_emails', 'cc_emails', 'notes_to_client', 'pdf_file_id', 'pdf_version', 'sent_at',
    'delivery_mode', 'delivery_ref', 'void_reason', 'created_at', 'updated_at'],
  Lines: ['line_id', 'doc_type', 'doc_id', 'position', 'item_id', 'description', 'quantity',
    'unit_price', 'taxable', 'tax_rate', 'line_subtotal', 'line_tax', 'income_category'],
  Payments: ['payment_id', 'invoice_number', 'date', 'amount', 'method', 'reference', 'notes', 'created_at'],
  Expenses: ['expense_id', 'date', 'vendor', 'category', 'amount', 'tax_paid', 'payment_method',
    'client_id', 'receipt_file_id', 'notes', 'created_at'],
  Categories: ['kind', 'name', 'tax_line_hint', 'status'],
  Requests: ['request_id', 'requested_at', 'requested_by', 'action', 'target_type', 'target_id',
    'params_json', 'status', 'result_json', 'result_message', 'processed_at', 'processed_by'],
  Audit: ['timestamp', 'actor', 'action', 'entity', 'entity_ref', 'summary', 'before_json', 'after_json']
};

var DEFAULT_SETTINGS = [
  ['schema_version', SCHEMA_VERSION, 'Do not change'],
  ['business_name', '', 'Printed on documents and used as the email From name'],
  ['business_address', '', 'Multi-line OK'],
  ['business_email', '', "The owner's real address. Reply-To on every email"],
  ['business_phone', '', 'Optional'],
  ['owner_name', '', 'Signs emails'],
  ['owner_google_account', '', 'Written by setup. The engine only runs as this account'],
  ['agent_account_email', '', 'Dedicated account the agent uses (Workspace user or free Gmail). Edit access to the books folder only'],
  ['tax_id', '', 'Optional'],
  ['print_tax_id', 'FALSE', ''],
  ['currency', 'USD', 'Single currency in v1'],
  ['timezone', 'America/New_York', 'Used for "today". Default US Eastern'],
  ['default_terms_days', 30, 'Due date = issue date + N days'],
  ['estimate_valid_days', 30, 'Estimate expiry = issue date + N days'],
  ['invoice_prefix', 'INV-', ''],
  ['invoice_next_number', 1, 'Set at setup to continue the previous numbering (e.g. FreshBooks). Engine-owned'],
  ['estimate_prefix', 'EST-', ''],
  ['estimate_next_number', 1, 'Engine-owned'],
  ['number_padding', 4, 'INV-0001'],
  ['sales_tax_enabled', 'FALSE', 'Off by default. TRUE only if the owner says she charges tax on invoices'],
  ['sales_tax_name', 'Sales Tax', 'Label printed on documents'],
  ['sales_tax_rate', '', 'Decimal, e.g. 0.06 for 6%. Blank = no tax'],
  ['payment_check', '', 'e.g. Make checks payable to ... and mail to ...'],
  ['payment_zelle', '', 'e.g. the email or phone the Zelle account is registered to'],
  ['payment_ach', '', 'e.g. "Bank details for ACH on request" (safer than printing account numbers)'],
  ['payment_note', '', 'Optional extra line, e.g. "Please include the invoice number"'],
  ['delivery_mode', 'draft_for_review', 'draft_for_review / agent_send / handoff'],
  ['cc_owner_on_email', 'TRUE', 'CC business_email on every client email'],
  ['render_mode', 'apps_script', 'apps_script (default) / html_script (optional, code-running agents)'],
  ['brand_color', '#2F5D8A', 'Hex'],
  ['logo_file_id', '', 'Optional: Drive ID of a logo in Branding/. Or paste the logo into the template'],
  ['invoice_template_doc_id', '', 'Written by setup'],
  ['keep_source_docs', 'FALSE', 'TRUE keeps the filled Google Doc next to each PDF'],
  ['backup_keep_weekly', 12, 'Newest N weekly backups kept, plus the first backup of each year'],
  ['year_end_default', 'previous', 'previous / current: which calendar year a year-end pack covers when none is named'],
  ['root_folder_id', '', 'Written by setup'],
  ['engine_heartbeat', '', 'Written by the engine about once an hour'],
  ['mailer_heartbeat', '', 'Written by the mailer about once an hour']
];

/**
 * Default categories: a STARTING POINT modeled on common US sole-proprietor expense
 * categories, to be reviewed with the owner's tax preparer. Edit the Categories tab freely
 * (add, rename, set status = archived). `tax_line_hint` is left blank on purpose: fill it
 * in only with the tax preparer if a mapping is wanted. Nothing here is tax advice.
 */
var DEFAULT_CATEGORIES = [
  ['income', 'Services', '', 'active'], ['income', 'Reimbursed Expenses', '', 'active'],
  ['income', 'Other Income', '', 'active'],
  ['expense', 'Advertising & Marketing', '', 'active'], ['expense', 'Car & Truck', '', 'active'],
  ['expense', 'Commissions & Fees', '', 'active'], ['expense', 'Contract Labor', '', 'active'],
  ['expense', 'Insurance', '', 'active'], ['expense', 'Interest', '', 'active'],
  ['expense', 'Legal & Professional Services', '', 'active'], ['expense', 'Office Expenses', '', 'active'],
  ['expense', 'Rent or Lease', '', 'active'], ['expense', 'Repairs & Maintenance', '', 'active'],
  ['expense', 'Supplies', '', 'active'], ['expense', 'Taxes & Licenses', '', 'active'],
  ['expense', 'Travel', '', 'active'], ['expense', 'Meals', '', 'active'],
  ['expense', 'Utilities', '', 'active'], ['expense', 'Phone & Internet', '', 'active'],
  ['expense', 'Software & Subscriptions', '', 'active'], ['expense', 'Bank & Payment Fees', '', 'active'],
  ['expense', 'Education & Training', '', 'active'], ['expense', 'Home Office', '', 'active'],
  ['expense', 'Other Expenses', '', 'active']
];

var DISCLAIMER = 'Bookkeeping records prepared from the Ledger. Not tax advice. Review with your tax preparer.';

var FOLDERS = ['Invoices', 'Estimates', 'Receipts', 'Reports', 'Branding', 'Backups'];

// =====================================================================================
// PURE FUNCTIONS (no Google services). Unit-tested in tests/apps-script.test.js.
// =====================================================================================

/** Parse a number or numeric string into an integer scaled by 10^scale, rounding half away from zero. */
function toScaled(value, scale) {
  if (value === null || value === undefined || value === '') return 0;
  var s = typeof value === 'number' ? value.toFixed(10) : String(value).trim().replace(/[$,\s]/g, '');
  if (!/^-?\d*(\.\d*)?$/.test(s) || s === '' || s === '-' || s === '.') {
    throw new Error('Not a number: "' + value + '"');
  }
  var neg = s.charAt(0) === '-';
  if (neg) s = s.slice(1);
  var parts = s.split('.');
  var intPart = parts[0] || '0';
  var frac = (parts[1] || '');
  var keep = (frac + new Array(scale + 1).join('0')).slice(0, scale);
  var next = frac.length > scale ? Number(frac.charAt(scale)) : 0;
  var n = Number(intPart) * Math.pow(10, scale) + (keep ? Number(keep) : 0);
  if (next >= 5) n += 1;
  if (!isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) throw new Error('Number too large: ' + value);
  return neg ? -n : n;
}

/** Integer division rounding half away from zero. */
function divRound(numerator, denominator) {
  var neg = (numerator < 0) !== (denominator < 0);
  var a = Math.abs(numerator), b = Math.abs(denominator);
  var q = Math.floor(a / b), r = a - q * b;
  if (r * 2 >= b) q += 1;
  return neg ? -q : q;
}

function centsToNumber(c) { return Math.round(c) / 100; }

function parseBool(v) {
  if (v === true || v === false) return v;
  var s = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === 'y' || s === '1' || s === 'x';
}

/**
 * Compute every line and the document totals in integer cents.
 * opts: { salesTaxEnabled, defaultTaxRate (string/number), taxExempt }
 * A line keeps an already-set tax_rate (copied at first finalize) so rate changes never
 * rewrite history. Returns numbers rounded to 2 decimals.
 */
function computeTotals(lines, opts) {
  opts = opts || {};
  var defaultRateMicro = opts.salesTaxEnabled && opts.defaultTaxRate !== '' && opts.defaultTaxRate !== undefined
    ? toScaled(opts.defaultTaxRate, 6) : 0;
  var sub = 0, tax = 0, out = [];
  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i];
    if (String(ln.description || '').trim() === '') throw new Error('Line ' + (i + 1) + ' has no description');
    var q = toScaled(ln.quantity, 4), p = toScaled(ln.unit_price, 4);
    if (q === 0) throw new Error('Line ' + (i + 1) + ' has zero quantity');
    var prod = q * p; // scaled 1e8
    if (Math.abs(prod) > Number.MAX_SAFE_INTEGER) throw new Error('Line ' + (i + 1) + ' amount too large');
    var lineCents = divRound(prod, 1000000);
    var taxable = parseBool(ln.taxable) && !opts.taxExempt;
    var rateMicro = 0;
    if (taxable) {
      rateMicro = (ln.tax_rate !== '' && ln.tax_rate !== undefined && ln.tax_rate !== null)
        ? toScaled(ln.tax_rate, 6) : defaultRateMicro;
    }
    var lineTax = taxable ? divRound(lineCents * rateMicro, 1000000) : 0;
    sub += lineCents; tax += lineTax;
    out.push({
      line_subtotal: centsToNumber(lineCents),
      line_tax: centsToNumber(lineTax),
      tax_rate: taxable ? rateMicro / 1000000 : ''
    });
  }
  return { lines: out, subtotal: centsToNumber(sub), tax_total: centsToNumber(tax), total: centsToNumber(sub + tax),
    subtotal_cents: sub, tax_cents: tax, total_cents: sub + tax };
}

function formatDocNumber(prefix, n, pad) {
  var s = String(n);
  while (s.length < Number(pad || 0)) s = '0' + s;
  return String(prefix || '') + s;
}

/**
 * Pick the next number. Never skips silently: if the counter points at a number that
 * already exists, throw so a human looks at it.
 */
function assignNumber(existingNumbers, nextN, prefix, pad) {
  var n = Number(nextN);
  if (!(n >= 1) || Math.floor(n) !== n) throw new Error('Counter is not a whole number: ' + nextN);
  var number = formatDocNumber(prefix, n, pad);
  var seen = {};
  for (var i = 0; i < existingNumbers.length; i++) seen[String(existingNumbers[i]).trim()] = true;
  if (seen[number]) {
    throw new Error('Number ' + number + ' already exists. The counter and the ledger disagree; ' +
      'ask the owner before changing anything.');
  }
  return { number: number, next: n + 1 };
}

/** Bring amount_paid / balance / status in line with the Payments tab. */
function reconcileInvoice(inv, payments) {
  var status = String(inv.status || '');
  if (status === 'draft' || status === 'void' || status === '') return null;
  var paid = 0;
  for (var i = 0; i < payments.length; i++) paid += toScaled(payments[i].amount, 2);
  var total = toScaled(inv.total, 2);
  var newStatus = status;
  if (total > 0 && paid >= total) newStatus = 'paid';
  else if (paid > 0) newStatus = 'partial';
  else if (status === 'paid' || status === 'partial') newStatus = 'sent';
  var result = { amount_paid: centsToNumber(paid), balance: centsToNumber(total - paid), status: newStatus };
  var changed = toScaled(inv.amount_paid, 2) !== paid || toScaled(inv.balance, 2) !== total - paid ||
    status !== newStatus;
  return changed ? result : null;
}

function isoToUTCDate(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!m) throw new Error('Not an ISO date: ' + iso);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}
function utcDateToIso(d) { return d.toISOString().slice(0, 10); }
function addDays(iso, n) { var d = isoToUTCDate(iso); d.setUTCDate(d.getUTCDate() + Number(n)); return utcDateToIso(d); }
function daysBetween(fromIso, toIso) { return Math.round((isoToUTCDate(toIso) - isoToUTCDate(fromIso)) / 86400000); }

var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];
function formatLongDate(iso) {
  if (!iso) return '';
  var d = isoToUTCDate(iso);
  return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
}

function formatMoney(amount, currency) {
  var cents = toScaled(amount, 2);
  var sym = { USD: '$', CAD: '$', EUR: '€', GBP: '£' }[currency || 'USD'];
  if (sym === undefined) sym = currency + ' ';
  var neg = cents < 0; cents = Math.abs(cents);
  var whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  var frac = String(cents % 100); if (frac.length < 2) frac = '0' + frac;
  return (neg ? '-' : '') + sym + whole + '.' + frac;
}

/** Payment instructions for the invoice footer, built from the Settings fields. */
function composePaymentInstructions(s) {
  var out = [];
  if (s.payment_check) out.push('Check: ' + s.payment_check);
  if (s.payment_zelle) out.push('Zelle: ' + s.payment_zelle);
  if (s.payment_ach) out.push('ACH / bank transfer: ' + s.payment_ach);
  if (s.payment_note) out.push(s.payment_note);
  return out.join('\n');
}

function agingBucket(daysPastDue) {
  if (daysPastDue <= 0) return 'Current';
  if (daysPastDue <= 30) return '1-30';
  if (daysPastDue <= 60) return '31-60';
  if (daysPastDue <= 90) return '61-90';
  return '90+';
}
var AGING_BUCKETS = ['Current', '1-30', '31-60', '61-90', '90+'];

function rowsToObjects(values) {
  if (!values || values.length === 0) return [];
  var h = values[0].map(function (x) { return String(x).trim(); });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r], blank = true, o = { _row: r + 1 };
    for (var c = 0; c < h.length; c++) {
      if (!h[c]) continue;
      var v = row[c];
      if (v instanceof Date) v = utcDateToIso(new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())));
      o[h[c]] = v === undefined || v === null ? '' : v;
      if (o[h[c]] !== '') blank = false;
    }
    if (!blank) out.push(o);
  }
  return out;
}

function settingsFromRows(values) {
  var s = {};
  for (var i = 1; i < values.length; i++) {
    var k = String(values[i][0] || '').trim();
    if (k) s[k] = values[i][1] === undefined || values[i][1] === null ? '' : values[i][1];
  }
  return s;
}

function inRange(iso, start, end) { return iso && String(iso) >= start && String(iso) <= end; }
function isLive(inv) { return inv.status && inv.status !== 'draft' && inv.status !== 'void'; }
function indexBy(list, key) { var m = {}; list.forEach(function (x) { m[x[key]] = x; }); return m; }
function sumCents(list, key) { return list.reduce(function (a, x) { return a + toScaled(x[key], 2); }, 0); }

/**
 * Reports. data = { invoices, lines, payments, expenses, clients }.
 * Each returns { title, basis, rows: [[...]], checks: [{name, ok, detail}], summary: {...} }.
 */
function buildAging(data, asOf) {
  var clients = indexBy(data.clients, 'client_id');
  var per = {}, totals = { Current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }, open = 0;
  var detail = [['Invoice', 'Client', 'Issued', 'Due', 'Days past due', 'Balance', 'Bucket']];
  data.invoices.filter(isLive).forEach(function (inv) {
    var bal = toScaled(inv.balance === '' ? inv.total : inv.balance, 2);
    if (bal <= 0) return;
    var dpd = inv.due_date ? daysBetween(inv.due_date, asOf) : 0;
    var b = agingBucket(dpd);
    var name = (clients[inv.client_id] || {}).name || inv.client_id;
    per[name] = per[name] || { Current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
    per[name][b] += bal; totals[b] += bal; open += bal;
    detail.push([inv.number, name, inv.issue_date, inv.due_date, Math.max(dpd, 0), centsToNumber(bal), b]);
  });
  var rows = [['Client'].concat(AGING_BUCKETS).concat(['Total'])];
  Object.keys(per).sort().forEach(function (name) {
    var t = 0, r = [name];
    AGING_BUCKETS.forEach(function (b) { r.push(centsToNumber(per[name][b])); t += per[name][b]; });
    r.push(centsToNumber(t)); rows.push(r);
  });
  var tr = ['Total'], bucketSum = 0;
  AGING_BUCKETS.forEach(function (b) { tr.push(centsToNumber(totals[b])); bucketSum += totals[b]; });
  tr.push(centsToNumber(open)); rows.push(tr);
  return { title: 'Invoice Aging', basis: 'as of ' + asOf, rows: rows.concat([[]]).concat(detail),
    checks: [{ name: 'Buckets add up to total open balance', ok: bucketSum === open }],
    summary: { open_balance: centsToNumber(open), overdue: centsToNumber(open - totals.Current) } };
}

/** Split a payment into income-by-category and sales tax, pro rata to the invoice. */
function allocatePayment(payCents, inv, invLines) {
  var total = toScaled(inv.total, 2), taxTotal = toScaled(inv.tax_total, 2);
  if (total <= 0) return { income: {}, tax: 0 };
  var tax = divRound(payCents * taxTotal, total);
  var incomeCents = payCents - tax, sub = total - taxTotal, income = {}, allocated = 0;
  invLines.forEach(function (ln, i) {
    var cat = ln.income_category || 'Services';
    var part = i === invLines.length - 1 ? incomeCents - allocated
      : (sub === 0 ? 0 : divRound(incomeCents * toScaled(ln.line_subtotal, 2), sub));
    allocated += part; income[cat] = (income[cat] || 0) + part;
  });
  if (invLines.length === 0) income.Services = incomeCents;
  return { income: income, tax: tax };
}

function linesFor(data, docType, docId) {
  return data.lines.filter(function (l) { return l.doc_type === docType && l.doc_id === docId; })
    .sort(function (a, b) { return Number(a.position) - Number(b.position); });
}

function buildPnL(data, start, end, basis) {
  basis = basis || 'cash';
  var income = {}, taxCollected = 0, received = 0;
  var invByNumber = indexBy(data.invoices, 'number');
  if (basis === 'cash') {
    data.payments.forEach(function (p) {
      if (!inRange(p.date, start, end)) return;
      var inv = invByNumber[p.invoice_number]; if (!inv) return;
      var cents = toScaled(p.amount, 2); received += cents;
      var a = allocatePayment(cents, inv, linesFor(data, 'invoice', inv.invoice_id));
      Object.keys(a.income).forEach(function (k) { income[k] = (income[k] || 0) + a.income[k]; });
      taxCollected += a.tax;
    });
  } else {
    data.invoices.filter(isLive).forEach(function (inv) {
      if (!inRange(inv.issue_date, start, end)) return;
      linesFor(data, 'invoice', inv.invoice_id).forEach(function (ln) {
        var cat = ln.income_category || 'Services';
        income[cat] = (income[cat] || 0) + toScaled(ln.line_subtotal, 2);
      });
      taxCollected += toScaled(inv.tax_total, 2);
    });
  }
  var expenses = {};
  data.expenses.forEach(function (e) {
    if (!inRange(e.date, start, end)) return;
    var cat = e.category || '(no category)';
    expenses[cat] = (expenses[cat] || 0) + toScaled(e.amount, 2);
  });
  var rows = [['Profit & Loss', start + ' to ' + end + ' (' + basis + ' basis)'], [], ['Income', 'Amount']];
  var ti = 0, te = 0;
  Object.keys(income).sort().forEach(function (k) { rows.push(['  ' + k, centsToNumber(income[k])]); ti += income[k]; });
  rows.push(['Total income', centsToNumber(ti)], [], ['Expenses', 'Amount']);
  Object.keys(expenses).sort().forEach(function (k) { rows.push(['  ' + k, centsToNumber(expenses[k])]); te += expenses[k]; });
  rows.push(['Total expenses', centsToNumber(te)], [], ['Net profit', centsToNumber(ti - te)]);
  if (taxCollected !== 0) rows.push([], ['Sales tax collected (not income)', centsToNumber(taxCollected)]);
  var checks = [];
  if (basis === 'cash') {
    checks.push({ name: 'Income + sales tax = payments received', ok: ti + taxCollected === received,
      detail: centsToNumber(received) });
  }
  return { title: 'Profit & Loss', basis: basis, rows: rows, checks: checks,
    summary: { income: centsToNumber(ti), expenses: centsToNumber(te), net: centsToNumber(ti - te),
      sales_tax: centsToNumber(taxCollected) } };
}

function buildIncomeByClient(data, start, end) {
  var invByNumber = indexBy(data.invoices, 'number'), clients = indexBy(data.clients, 'client_id');
  var per = {}, total = 0;
  data.payments.forEach(function (p) {
    if (!inRange(p.date, start, end)) return;
    var inv = invByNumber[p.invoice_number];
    var name = inv ? ((clients[inv.client_id] || {}).name || inv.client_id) : 'Unknown invoice ' + p.invoice_number;
    var c = toScaled(p.amount, 2); per[name] = (per[name] || 0) + c; total += c;
  });
  var rows = [['Client', 'Received', 'Share']];
  Object.keys(per).sort(function (a, b) { return per[b] - per[a]; }).forEach(function (k) {
    rows.push([k, centsToNumber(per[k]), total ? Math.round(per[k] * 1000 / total) / 10 + '%' : '']);
  });
  rows.push(['Total', centsToNumber(total), total ? '100%' : '']);
  return { title: 'Income by Client', basis: 'cash', rows: rows, checks: [], summary: { total: centsToNumber(total) } };
}

function buildExpensesByCategory(data, start, end) {
  var per = {}, count = {}, vendors = {}, total = 0;
  data.expenses.forEach(function (e) {
    if (!inRange(e.date, start, end)) return;
    var c = toScaled(e.amount, 2), cat = e.category || '(no category)';
    per[cat] = (per[cat] || 0) + c; count[cat] = (count[cat] || 0) + 1; total += c;
    vendors[e.vendor] = (vendors[e.vendor] || 0) + c;
  });
  var rows = [['Category', 'Count', 'Amount']];
  Object.keys(per).sort().forEach(function (k) { rows.push([k, count[k], centsToNumber(per[k])]); });
  rows.push(['Total', '', centsToNumber(total)], [], ['Top vendors', '', 'Amount']);
  Object.keys(vendors).sort(function (a, b) { return vendors[b] - vendors[a]; }).slice(0, 5)
    .forEach(function (v) { rows.push([v, '', centsToNumber(vendors[v])]); });
  return { title: 'Expenses by Category', basis: 'cash', rows: rows, checks: [], summary: { total: centsToNumber(total) } };
}

function buildSalesTax(data, start, end, basis) {
  var pnl = buildPnL(data, start, end, basis || 'cash');
  var rows = [['Sales tax collected', start + ' to ' + end + ' (' + (basis || 'cash') + ' basis)'],
    ['Total', pnl.summary.sales_tax], [],
    [DISCLAIMER]];
  var byInv = [['Invoice', 'Issued', 'Tax name', 'Tax on invoice', 'Status']];
  data.invoices.filter(isLive).forEach(function (inv) {
    if (toScaled(inv.tax_total, 2) !== 0 && inRange(inv.issue_date, start, end)) {
      byInv.push([inv.number, inv.issue_date, inv.tax_name, Number(inv.tax_total), inv.status]);
    }
  });
  return { title: 'Sales Tax Collected', basis: basis || 'cash', rows: rows.concat([[]]).concat(byInv),
    checks: pnl.checks, summary: { sales_tax: pnl.summary.sales_tax } };
}

function buildClientStatement(data, clientId, start, end) {
  var client = indexBy(data.clients, 'client_id')[clientId];
  if (!client) throw new Error('Unknown client ' + clientId);
  var invs = data.invoices.filter(function (i) { return i.client_id === clientId && isLive(i); });
  var nums = {}; invs.forEach(function (i) { nums[i.number] = i; });
  var pays = data.payments.filter(function (p) { return nums[p.invoice_number]; });
  var opening = 0, events = [];
  invs.forEach(function (i) {
    var c = toScaled(i.total, 2);
    if (i.issue_date < start) opening += c;
    else if (i.issue_date <= end) events.push([i.issue_date, 'Invoice ' + i.number, c, 0]);
  });
  pays.forEach(function (p) {
    var c = toScaled(p.amount, 2);
    if (p.date < start) opening -= c;
    else if (p.date <= end) events.push([p.date, 'Payment, ' + p.invoice_number + (p.method ? ' (' + p.method + ')' : ''), 0, c]);
  });
  events.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : (a[2] ? -1 : 1); });
  var bal = opening, rows = [['Statement for ' + client.name, start + ' to ' + end], [],
    ['Date', 'Description', 'Charges', 'Payments', 'Balance'], [start, 'Opening balance', '', '', centsToNumber(opening)]];
  events.forEach(function (e) { bal += e[2] - e[3]; rows.push([e[0], e[1], e[2] ? centsToNumber(e[2]) : '', e[3] ? centsToNumber(e[3]) : '', centsToNumber(bal)]); });
  rows.push([end, 'Closing balance', '', '', centsToNumber(bal)]);
  return { title: 'Client Statement - ' + client.name, basis: 'activity', rows: rows, checks: [],
    summary: { opening: centsToNumber(opening), closing: centsToNumber(bal) } };
}

// ---- Year-end pack ------------------------------------------------------------------------
// Bookkeeping records for a calendar year, built for a tax preparer to open. Cash basis.
// Not tax advice: the pack reports what is in the Ledger and makes no claim about what
// must be filed or who must issue which form.

function lastDayOfMonth(year, month) { // month 1-12
  return utcDateToIso(new Date(Date.UTC(Number(year), Number(month), 0)));
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }

/** Period covered: the whole calendar year, or 1 Jan to today for the year in progress. */
function yearPeriod(year, todayIso) {
  var y = String(year);
  if (!/^\d{4}$/.test(y)) throw new Error('Year must look like 2026, not "' + year + '"');
  var start = y + '-01-01', end = y + '-12-31';
  if (todayIso && todayIso < start) throw new Error('Year ' + y + ' has not started yet.');
  var partial = !!todayIso && todayIso < end;
  return { start: start, end: partial ? todayIso : end, partial: partial };
}

/** Cents still owed on an invoice as of a date (payments dated after it are ignored). */
function balanceAsOf(inv, payments, asOf) {
  var paid = 0;
  payments.forEach(function (p) { if (p.invoice_number === inv.number && String(p.date) <= asOf) paid += toScaled(p.amount, 2); });
  return { total: toScaled(inv.total, 2), paid: paid, open: toScaled(inv.total, 2) - paid };
}

function buildMonthlySummary(data, year, end) {
  var rows = [['Month', 'Income received', 'Expenses', 'Net']], ti = 0, te = 0, tax = 0;
  for (var m = 1; m <= 12; m++) {
    var ms = year + '-' + pad2(m) + '-01', me = lastDayOfMonth(year, m);
    if (ms > end) break;
    if (me > end) me = end;
    var p = buildPnL(data, ms, me, 'cash');
    var i = toScaled(p.summary.income, 2), e = toScaled(p.summary.expenses, 2);
    ti += i; te += e; tax += toScaled(p.summary.sales_tax, 2);
    rows.push([MONTHS[m - 1], centsToNumber(i), centsToNumber(e), centsToNumber(i - e)]);
  }
  rows.push(['Total', centsToNumber(ti), centsToNumber(te), centsToNumber(ti - te)]);
  return { rows: rows, income: ti, expenses: te, tax: tax };
}

function buildClientYear(data, start, end) {
  var invByNumber = indexBy(data.invoices, 'number'), clients = indexBy(data.clients, 'client_id');
  var per = {}, total = 0;
  function row(name) { return per[name] = per[name] || { received: 0, payments: 0, invoiced: 0, invoices: 0 }; }
  data.payments.forEach(function (p) {
    if (!inRange(p.date, start, end)) return;
    var inv = invByNumber[p.invoice_number];
    var name = inv ? ((clients[inv.client_id] || {}).name || inv.client_id) : 'Unknown invoice ' + p.invoice_number;
    var c = toScaled(p.amount, 2), r = row(name); r.received += c; r.payments += 1; total += c;
  });
  data.invoices.filter(isLive).forEach(function (inv) {
    if (!inRange(inv.issue_date, start, end)) return;
    var r = row((clients[inv.client_id] || {}).name || inv.client_id);
    r.invoiced += toScaled(inv.total, 2); r.invoices += 1;
  });
  var rows = [['Client', 'Payments received (by payment date)', 'Number of payments', 'Invoiced (by issue date)',
    'Number of invoices', "Amount on client's 1099, if one was received (fill in)", 'Difference (1099 minus received)']];
  var names = Object.keys(per).sort(function (a, b) { return per[b].received - per[a].received || (a < b ? -1 : 1); });
  names.forEach(function (n) {
    var r = per[n];
    rows.push([n, centsToNumber(r.received), r.payments, centsToNumber(r.invoiced), r.invoices, '', '']);
  });
  var invoicedTotal = names.reduce(function (a, n) { return a + per[n].invoiced; }, 0);
  rows.push(['Total', centsToNumber(total), '', centsToNumber(invoicedTotal), '', '', '']);
  rows.push([], ['Payments are counted in the year they were received. A client form (such as a 1099), if any ' +
    'arrives, may use different dates or amounts; use the difference column to spot what to ask your tax preparer about.']);
  return { rows: rows, total: total, clientRows: names.length,
    r1c1: { col: 7, firstRow: 2, lastRow: names.length + 1, formula: '=IF(R[0]C[-1]="","",R[0]C[-1]-R[0]C[-5])' } };
}

function buildExpenseCategoriesYear(data, start, end, categories) {
  var list = (categories || []).filter(function (c) { return c.kind === 'expense' && c.status !== 'archived'; });
  var known = {}, per = {}, count = {}, total = 0, uncategorized = 0, unlisted = [];
  list.forEach(function (c) { known[c.name] = c; });
  data.expenses.forEach(function (e) {
    if (!inRange(e.date, start, end)) return;
    var cat = e.category || '(no category)', c = toScaled(e.amount, 2);
    per[cat] = (per[cat] || 0) + c; count[cat] = (count[cat] || 0) + 1; total += c;
    if (!e.category) uncategorized += 1;
  });
  var rows = [['Category', 'Tax line hint (from Categories tab)', 'Count', 'Amount']];
  list.forEach(function (c) { rows.push([c.name, c.tax_line_hint || '', count[c.name] || 0, centsToNumber(per[c.name] || 0)]); });
  Object.keys(per).sort().forEach(function (k) {
    if (known[k]) return;
    unlisted.push(k);
    rows.push([k + (k === '(no category)' ? '' : ' (not in category list)'), '', count[k], centsToNumber(per[k])]);
  });
  rows.push(['Total', '', '', centsToNumber(total)], [],
    ['The category list is a starting point, not a tax classification. Review it with your tax preparer.']);
  return { rows: rows, total: total, uncategorized: uncategorized, unlisted: unlisted };
}

function buildOutstandingAt(data, asOf) {
  var clients = indexBy(data.clients, 'client_id');
  var rows = [['Invoice', 'Client', 'Issued', 'Due', 'Total', 'Paid by ' + asOf, 'Open at ' + asOf, 'Status today']];
  var open = 0;
  data.invoices.filter(isLive).forEach(function (inv) {
    if (!inv.issue_date || inv.issue_date > asOf) return;
    var b = balanceAsOf(inv, data.payments, asOf);
    if (b.open <= 0) return;
    open += b.open;
    rows.push([inv.number, (clients[inv.client_id] || {}).name || inv.client_id, inv.issue_date, inv.due_date,
      centsToNumber(b.total), centsToNumber(b.paid), centsToNumber(b.open), inv.status]);
  });
  rows.push(['Total', '', '', '', '', '', centsToNumber(open), '']);
  rows.push([], ['Void invoices are left out. Balances count only payments dated on or before ' + asOf + '.']);
  return { rows: rows, open: open };
}

function buildIncomeDetail(data, start, end) {
  var invByNumber = indexBy(data.invoices, 'number'), clients = indexBy(data.clients, 'client_id');
  var rows = [['Date received', 'Invoice', 'Client', 'Method', 'Reference', 'Amount']];
  data.payments.filter(function (p) { return inRange(p.date, start, end); })
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
    .forEach(function (p) {
      var inv = invByNumber[p.invoice_number];
      rows.push([p.date, p.invoice_number, inv ? ((clients[inv.client_id] || {}).name || inv.client_id) : '(unknown invoice)',
        p.method || '', p.reference || '', Number(p.amount)]);
    });
  return rows;
}

function buildExpenseDetail(data, start, end) {
  var rows = [['Date', 'Vendor', 'Category', 'Amount', 'Payment method', 'Receipt file ID', 'Notes']];
  data.expenses.filter(function (e) { return inRange(e.date, start, end); })
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
    .forEach(function (e) {
      rows.push([e.date, e.vendor || '', e.category || '(no category)', Number(e.amount), e.payment_method || '',
        e.receipt_file_id || '', e.notes || '']);
    });
  return rows;
}

/**
 * The year-end pack. data = { invoices, lines, payments, expenses, clients, categories }.
 * Returns { title, period, sheets: [{name, rows, r1c1?}], checks, warnings, summary }.
 * Blocking checks make the engine refuse to save, like every other report.
 */
function buildYearEndPack(data, year, todayIso, businessName) {
  var per = yearPeriod(year, todayIso), start = per.start, end = per.end;
  var pnl = buildPnL(data, start, end, 'cash');
  var monthly = buildMonthlySummary(data, String(year), end);
  var clientsY = buildClientYear(data, start, end);
  var exp = buildExpenseCategoriesYear(data, start, end, data.categories);
  var outstanding = buildOutstandingAt(data, end);
  var ti = toScaled(pnl.summary.income, 2), te = toScaled(pnl.summary.expenses, 2), tax = toScaled(pnl.summary.sales_tax, 2);
  var checks = pnl.checks.concat([
    { name: 'Monthly income adds up to the annual P&L', ok: monthly.income === ti },
    { name: 'Monthly expenses add up to the annual P&L', ok: monthly.expenses === te },
    { name: 'Income by client adds up to all payments received (P&L income + any sales tax)', ok: clientsY.total === ti + tax,
      detail: 'A payment recorded against an invoice number that does not exist breaks this check.' },
    { name: 'Expenses by category add up to the annual P&L', ok: exp.total === te }
  ]);
  var warnings = [];
  if (exp.uncategorized) warnings.push(exp.uncategorized + ' expense(s) have no category.');
  exp.unlisted.filter(function (k) { return k !== '(no category)'; })
    .forEach(function (k) { warnings.push('Expense category "' + k + '" is not in the Categories list.'); });
  if (per.partial) warnings.push('Year in progress: figures run from ' + start + ' to ' + end + ' only.');
  var label = String(year) + (per.partial ? ' (partial, to ' + end + ')' : '');
  var readMe = [['Year-end pack ' + label + (businessName ? ' - ' + businessName : '')], [],
    [DISCLAIMER], ['Basis: cash. Income = payments received in the period; expenses = expenses dated in the period.'],
    ['Period: ' + start + ' to ' + end], [],
    ['Tab', 'What it shows'],
    ['P&L', 'Annual profit and loss, cash basis'],
    ['Income by client', 'Payments received and invoiced per client, with a column to compare against any client-issued form such as a 1099'],
    ['Expenses by category', 'Totals for each category in the Categories tab'],
    ['Monthly summary', 'Income, expenses and net for each month'],
    ['Outstanding at year end', 'Invoices still unpaid at ' + end],
    ['Income detail', 'Every payment received in the period'],
    ['Expense detail', 'Every expense in the period'], [],
    ['Summary', ''], ['Income (cash)', centsToNumber(ti)], ['Expenses', centsToNumber(te)], ['Net', centsToNumber(ti - te)],
    ['Open invoices at ' + end, centsToNumber(outstanding.open)]];
  if (tax) readMe.push(['Sales tax collected (not income)', centsToNumber(tax)]);
  if (warnings.length) { readMe.push([], ['Please look at']); warnings.forEach(function (w) { readMe.push([w]); }); }
  return {
    title: 'Year-end pack ' + label, year: String(year), period: { start: start, end: end, partial: per.partial },
    sheets: [
      { name: 'Read me', rows: readMe },
      { name: 'P&L', rows: pnl.rows.concat([[], [DISCLAIMER]]) },
      { name: 'Income by client', rows: clientsY.rows, r1c1: clientsY.r1c1 },
      { name: 'Expenses by category', rows: exp.rows },
      { name: 'Monthly summary', rows: monthly.rows },
      { name: 'Outstanding at year end', rows: outstanding.rows },
      { name: 'Income detail', rows: buildIncomeDetail(data, start, end) },
      { name: 'Expense detail', rows: buildExpenseDetail(data, start, end) }
    ],
    checks: checks, warnings: warnings,
    summary: { year: String(year), partial: per.partial, income: centsToNumber(ti), expenses: centsToNumber(te),
      net: centsToNumber(ti - te), open_at_year_end: centsToNumber(outstanding.open), sales_tax: centsToNumber(tax),
      warnings: warnings.length }
  };
}

/**
 * Rows -> CSV (RFC 4180 quoting). Text cells that a spreadsheet would treat as a formula
 * (starting with = + @ or a '-' that is not a number) get a leading apostrophe, so a vendor
 * name or note can never run as a formula when the preparer opens the file.
 */
function toCsv(rows) {
  var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
  return rows.map(function (r) {
    var out = [];
    for (var i = 0; i < width; i++) {
      var v = r[i] === undefined || r[i] === null ? '' : r[i];
      var s = String(v);
      if (typeof v === 'string' && /^[=+@\t\r]/.test(s)) s = "'" + s;
      else if (typeof v === 'string' && /^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) s = "'" + s;
      if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
      out.push(s);
    }
    return out.join(',');
  }).join('\r\n') + '\r\n';
}

/** Which backups to trash: keep the newest `keepWeekly`, plus the earliest backup of every year. */
function selectBackupsToTrash(backups, keepWeekly) {
  var sorted = backups.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  var keep = {}, firstOfYear = {};
  sorted.forEach(function (b, i) { if (i < Number(keepWeekly)) keep[b.id] = true; });
  sorted.forEach(function (b) {
    var y = b.date.slice(0, 4);
    if (!firstOfYear[y] || b.date < firstOfYear[y].date) firstOfYear[y] = b;
  });
  Object.keys(firstOfYear).forEach(function (y) { keep[firstOfYear[y].id] = true; });
  return sorted.filter(function (b) { return !keep[b.id]; });
}

function parseBackupDate(name) {
  var m = /Books backup (\d{4}-\d{2}-\d{2})/.exec(name);
  return m ? m[1] : null;
}

/** Validate a request row before acting on it. Returns an error string or ''. */
function validateRequest(req) {
  if (!req.request_id) return 'missing request_id';
  if (ENGINE_ACTIONS.indexOf(req.action) < 0 && MAIL_ACTIONS.indexOf(req.action) < 0) return 'unknown action ' + req.action;
  if (['finalize', 'rerender', 'void'].indexOf(req.action) >= 0) {
    if (req.target_type !== 'invoice' && req.target_type !== 'estimate') return 'target_type must be invoice or estimate';
    if (!req.target_id) return 'missing target_id';
  }
  if (req.params_json) { try { JSON.parse(req.params_json); } catch (e) { return 'params_json is not valid JSON'; } }
  return '';
}

function safeFileName(s) { return String(s).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim(); }

// =====================================================================================
// GOOGLE SERVICES (Apps Script only below this line)
// =====================================================================================

/** Run once, by the owner, from the script editor (select `setup`, press Run, authorize). */
function setup() {
  if (!SETUP.businessName || !SETUP.agentAccountEmail || !SETUP.replyToEmail) {
    throw new Error('Fill in businessName, agentAccountEmail and replyToEmail at the top of the file first.');
  }
  var me = Session.getEffectiveUser().getEmail();
  if (me.toLowerCase() === SETUP.agentAccountEmail.toLowerCase()) {
    throw new Error('Run setup while signed in as the business owner, not as the agent account.');
  }
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty('LEDGER_ID');
  var root, ss;
  if (ssId) {
    ss = SpreadsheetApp.openById(ssId);
    root = DriveApp.getFolderById(props.getProperty('ROOT_ID'));
  } else {
    root = DriveApp.createFolder(SETUP.businessName + ' Books');
    FOLDERS.forEach(function (f) { root.createFolder(f); });
    ss = SpreadsheetApp.create('Books - ' + SETUP.businessName);
    DriveApp.getFileById(ss.getId()).moveTo(root);
    props.setProperty('LEDGER_ID', ss.getId());
    props.setProperty('ROOT_ID', root.getId());
  }
  ensureTabs_(ss);
  var settings = ss.getSheetByName('Settings');
  setSetting_(settings, 'business_name', SETUP.businessName, true);
  setSetting_(settings, 'business_email', SETUP.replyToEmail, true);
  setSetting_(settings, 'owner_google_account', me, false);
  setSetting_(settings, 'agent_account_email', SETUP.agentAccountEmail, false);
  setSetting_(settings, 'timezone', SETUP.timezone || 'America/New_York', true);
  setSetting_(settings, 'root_folder_id', root.getId(), false);
  var s = readSettings_(ss);
  if (!s.invoice_template_doc_id) {
    var tpl = createDefaultTemplate_(subfolder_(root, 'Branding'), s.brand_color || '#2F5D8A');
    setSetting_(settings, 'invoice_template_doc_id', tpl.getId(), false);
  }
  // Share ONLY the books folder with the agent account (it sees nothing else of hers).
  var editors = root.getEditors().map(function (u) { return u.getEmail().toLowerCase(); });
  if (editors.indexOf(SETUP.agentAccountEmail.toLowerCase()) < 0) root.addEditor(SETUP.agentAccountEmail);
  installOwnerTriggers_();
  audit_(ss, 'setup', 'settings', '', 'Engine set up by ' + me, '', '');
  Logger.log('Done. Ledger: ' + ss.getUrl() + '  Folder: ' + root.getUrl() +
    '  Ledger ID for the mailer: ' + ss.getId());
}

function installOwnerTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var f = t.getHandlerFunction();
    if (f === 'processQueue' || f === 'weeklyBackup') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processQueue').timeBased().everyMinutes(POLL_MINUTES).create();
  ScriptApp.newTrigger('weeklyBackup').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
}

function ledger_() {
  var id = PropertiesService.getScriptProperties().getProperty('LEDGER_ID');
  if (!id) throw new Error('Run setup first.');
  return SpreadsheetApp.openById(id);
}

function ensureTabs_(ss) {
  Object.keys(HEADERS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold');
      sh.setFrozenRows(1);
      sh.getRange('A:Z').setNumberFormat('@'); // plain text: no date/number auto-conversion surprises
      if (name === 'Settings') sh.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);
      if (name === 'Categories') sh.getRange(2, 1, DEFAULT_CATEGORIES.length, 4).setValues(DEFAULT_CATEGORIES);
    }
  });
  var first = ss.getSheetByName('Sheet1');
  if (first && ss.getSheets().length > 1 && first.getLastRow() === 0) ss.deleteSheet(first);
  var auditSheet = ss.getSheetByName('Audit');
  if (auditSheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
    // Warning-only protection: anyone who edits sees a warning. Real safety = backups + version history.
    auditSheet.protect().setDescription('Append-only audit log').setWarningOnly(true);
  }
}

function setSetting_(sheet, key, value, onlyIfBlank) {
  var vals = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 2).getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === key) {
      if (onlyIfBlank && String(vals[i][1]) !== '') return;
      sheet.getRange(i + 1, 2).setValue(value); return;
    }
  }
  sheet.appendRow([key, value, '']);
}

function readSettings_(ss) {
  var sh = ss.getSheetByName('Settings');
  return settingsFromRows(sh.getRange(1, 1, sh.getLastRow(), 2).getValues());
}

function readTable_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 1) return [];
  return rowsToObjects(sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues());
}

function headerIndex_(sh) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], m = {};
  h.forEach(function (x, i) { m[String(x).trim()] = i + 1; });
  return m;
}

/** Write named fields to the row whose idKey == id. Re-finds the row right before writing. */
function updateRow_(ss, tab, idKey, id, fields) {
  var sh = ss.getSheetByName(tab), idx = headerIndex_(sh);
  var ids = sh.getRange(1, idx[idKey], sh.getLastRow(), 1).getValues();
  for (var r = 1; r < ids.length; r++) {
    if (String(ids[r][0]) === String(id)) {
      Object.keys(fields).forEach(function (k) {
        if (!idx[k]) throw new Error('Column ' + k + ' missing in ' + tab);
        sh.getRange(r + 1, idx[k]).setValue(fields[k]);
      });
      return r + 1;
    }
  }
  throw new Error(tab + ' row not found: ' + id);
}

function appendObject_(ss, tab, obj) {
  var sh = ss.getSheetByName(tab);
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.appendRow(h.map(function (k) { return obj[k] === undefined ? '' : obj[k]; }));
}

function nowIso_(tz) { return Utilities.formatDate(new Date(), tz || 'America/New_York', "yyyy-MM-dd'T'HH:mm:ssXXX"); }
function todayIso_(tz) { return Utilities.formatDate(new Date(), tz || 'America/New_York', 'yyyy-MM-dd'); }

function audit_(ss, action, entity, ref, summary, before, after) {
  appendObject_(ss, 'Audit', {
    timestamp: nowIso_(readSettings_(ss).timezone), actor: 'engine (Apps Script, ' + Session.getEffectiveUser().getEmail() + ')',
    action: action, entity: entity, entity_ref: ref, summary: summary,
    before_json: before ? JSON.stringify(before) : '', after_json: after ? JSON.stringify(after) : ''
  });
}

function subfolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

// ---- The trigger entry points ---------------------------------------------------------

/** Time-driven trigger (every 5 minutes). Also safe to run by hand: "process requests now". */
function processQueue() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var ss = ledger_();
    var s = readSettings_(ss);
    var me = Session.getEffectiveUser().getEmail().toLowerCase();
    if (String(s.owner_google_account).toLowerCase() !== me) {
      throw new Error('Engine must run as ' + s.owner_google_account + ', not ' + me);
    }
    heartbeat_(ss, s, 'engine_heartbeat');
    reconcilePayments_(ss);
    var reqs = readTable_(ss, 'Requests');
    var tz = s.timezone;
    reqs.forEach(function (req) {
      if (req.status === 'working' && req.processed_at && minutesSince_(req.processed_at) > 15 &&
          ENGINE_ACTIONS.indexOf(req.action) >= 0) {
        updateRow_(ss, 'Requests', 'request_id', req.request_id,
          { status: 'error', result_message: 'Timed out. Submit a new request.', processed_at: nowIso_(tz) });
      }
    });
    reqs.filter(function (r) { return r.status === 'pending' && ENGINE_ACTIONS.indexOf(r.action) >= 0; })
      .forEach(function (req) { handleRequest_(ss, req); });
  } finally {
    lock.releaseLock();
  }
}

function minutesSince_(iso) { var t = new Date(iso).getTime(); return isNaN(t) ? 0 : (Date.now() - t) / 60000; }

function heartbeat_(ss, s, key) {
  if (!s[key] || minutesSince_(s[key]) > 55) setSetting_(ss.getSheetByName('Settings'), key, nowIso_(s.timezone), false);
}

function handleRequest_(ss, req) {
  var tz = readSettings_(ss).timezone;
  var err = validateRequest(req);
  updateRow_(ss, 'Requests', 'request_id', req.request_id,
    { status: err ? 'error' : 'working', processed_at: nowIso_(tz), processed_by: 'engine',
      result_message: err || '' });
  if (err) return;
  try {
    var params = req.params_json ? JSON.parse(req.params_json) : {};
    var result;
    if (req.action === 'finalize') result = finalizeDoc_(ss, req.target_type, req.target_id, params);
    else if (req.action === 'rerender') result = rerenderDoc_(ss, req.target_type, req.target_id, params);
    else if (req.action === 'void') result = voidDoc_(ss, req.target_type, req.target_id, params);
    else if (req.action === 'report') result = runReport_(ss, params);
    else if (req.action === 'backup') result = backupNow_(ss);
    updateRow_(ss, 'Requests', 'request_id', req.request_id, { status: 'done', result_json: JSON.stringify(result),
      result_message: result.message || 'OK', processed_at: nowIso_(tz) });
  } catch (e) {
    updateRow_(ss, 'Requests', 'request_id', req.request_id,
      { status: 'error', result_message: String(e.message || e), processed_at: nowIso_(tz) });
    audit_(ss, 'error', req.target_type || 'request', req.target_id || req.request_id, req.action + ' failed: ' + e.message, '', '');
  }
}

// ---- Documents ---------------------------------------------------------------------------

function docMeta_(type) {
  return type === 'invoice'
    ? { tab: 'Invoices', idKey: 'invoice_id', prefixKey: 'invoice_prefix', counterKey: 'invoice_next_number',
        folder: 'Invoices', title: 'INVOICE', dueKey: 'due_date', dueLabel: 'Due' }
    : { tab: 'Estimates', idKey: 'estimate_id', prefixKey: 'estimate_prefix', counterKey: 'estimate_next_number',
        folder: 'Estimates', title: 'ESTIMATE', dueKey: 'expiry_date', dueLabel: 'Valid until' };
}

function finalizeDoc_(ss, type, id, params) {
  var meta = docMeta_(type), s = readSettings_(ss), tz = s.timezone;
  var docs = readTable_(ss, meta.tab), doc = indexBy(docs, meta.idKey)[id];
  if (!doc) throw new Error(type + ' ' + id + ' not found');
  if (doc.status !== 'draft' && doc.status !== 'ready') {
    throw new Error(type + ' ' + (doc.number || id) + ' is ' + doc.status + '. It has left the building: void it or request a rerender.');
  }
  var client = indexBy(readTable_(ss, 'Clients'), 'client_id')[doc.client_id];
  if (!client) throw new Error('Client ' + doc.client_id + ' not found');
  if (client.status === 'archived') throw new Error('Client ' + client.name + ' is archived');
  var lines = readTable_(ss, 'Lines').filter(function (l) { return l.doc_type === type && l.doc_id === id; })
    .sort(function (a, b) { return Number(a.position) - Number(b.position); });
  if (lines.length === 0) throw new Error('No lines for ' + type + ' ' + id);
  var t = computeTotals(lines, { salesTaxEnabled: parseBool(s.sales_tax_enabled), defaultTaxRate: s.sales_tax_rate,
    taxExempt: parseBool(client.tax_exempt) });
  if (params.expected_total !== undefined && toScaled(params.expected_total, 2) !== t.total_cents) {
    throw new Error('Total mismatch: the agent expected ' + params.expected_total + ' but the lines add up to ' +
      t.total + '. Nothing was numbered or rendered.');
  }
  var before = { number: doc.number, status: doc.status, total: doc.total };
  var number = doc.number;
  if (!number) {
    var a = assignNumber(docs.map(function (d) { return d.number; }).filter(String), s[meta.counterKey],
      s[meta.prefixKey], s.number_padding);
    number = a.number;
    setSetting_(ss.getSheetByName('Settings'), meta.counterKey, a.next, false);
    updateRow_(ss, meta.tab, meta.idKey, id, { number: number });
    audit_(ss, 'number', type, number, 'Assigned ' + number + ' to ' + id, '', '');
  }
  lines.forEach(function (l, i) {
    updateRow_(ss, 'Lines', 'line_id', l.line_id, { line_subtotal: t.lines[i].line_subtotal,
      line_tax: t.lines[i].line_tax, tax_rate: t.lines[i].tax_rate });
  });
  var issue = doc.issue_date || todayIso_(tz);
  var terms = client.default_terms_days !== '' ? client.default_terms_days : s.default_terms_days;
  var due = doc[meta.dueKey] || addDays(issue, type === 'invoice' ? terms : s.estimate_valid_days);
  var fields = { issue_date: issue, subtotal: t.subtotal, tax_total: t.tax_total, total: t.total,
    tax_name: t.tax_cents ? s.sales_tax_name : '', updated_at: nowIso_(tz) };
  fields[meta.dueKey] = due;
  if (type === 'invoice') { fields.amount_paid = 0; fields.balance = t.total; }
  updateRow_(ss, meta.tab, meta.idKey, id, fields);
  var fresh = indexBy(readTable_(ss, meta.tab), meta.idKey)[id];
  var file = renderPdf_(ss, s, type, fresh, client, readTable_(ss, 'Lines').filter(function (l) {
    return l.doc_type === type && l.doc_id === id; }).sort(function (a, b) { return Number(a.position) - Number(b.position); }),
    '', Number(fresh.pdf_version || 0) + 1);
  updateRow_(ss, meta.tab, meta.idKey, id, { pdf_file_id: file.getId(), pdf_version: Number(fresh.pdf_version || 0) + 1,
    status: 'ready', updated_at: nowIso_(tz) });
  var after = { number: number, status: 'ready', total: t.total, pdf_file_id: file.getId() };
  audit_(ss, 'render', type, number, 'Finalized ' + number + ' for ' + client.name + ', ' + formatMoney(t.total, s.currency), before, after);
  return { number: number, total: t.total, subtotal: t.subtotal, tax_total: t.tax_total, due_date: due,
    pdf_file_id: file.getId(), pdf_url: file.getUrl(), message: number + ' ready: ' + formatMoney(t.total, s.currency) };
}

function rerenderDoc_(ss, type, id, params) {
  var meta = docMeta_(type), s = readSettings_(ss), tz = s.timezone;
  var doc = indexBy(readTable_(ss, meta.tab), meta.idKey)[id];
  if (!doc || !doc.number) throw new Error(type + ' ' + id + ' not found or not finalized');
  var client = indexBy(readTable_(ss, 'Clients'), 'client_id')[doc.client_id];
  var lines = readTable_(ss, 'Lines').filter(function (l) { return l.doc_type === type && l.doc_id === id; })
    .sort(function (a, b) { return Number(a.position) - Number(b.position); });
  // Totals are frozen after finalize: verify, never recompute into the record.
  var t = computeTotals(lines, { salesTaxEnabled: parseBool(s.sales_tax_enabled), defaultTaxRate: s.sales_tax_rate,
    taxExempt: parseBool(client.tax_exempt) });
  if (t.total_cents !== toScaled(doc.total, 2)) {
    throw new Error('Lines no longer add up to the recorded total of ' + doc.number + '. Amounts cannot change after finalize; void and reissue.');
  }
  var stamp = doc.status === 'void' ? 'VOID' : (doc.status === 'paid' && params.paid_stamp ? 'PAID' : '');
  var v = Number(doc.pdf_version || 0) + 1;
  var file = renderPdf_(ss, s, type, doc, client, lines, stamp, v);
  updateRow_(ss, meta.tab, meta.idKey, id, { pdf_file_id: file.getId(), pdf_version: v, updated_at: nowIso_(tz) });
  audit_(ss, 'render', type, doc.number, 'Re-rendered ' + doc.number + ' as version ' + v, { pdf_file_id: doc.pdf_file_id }, { pdf_file_id: file.getId() });
  var msg = doc.number + ' version ' + v + ' ready.';
  if (doc.status === 'drafted') msg += ' The email draft still has the old PDF: request a new email_draft.';
  return { number: doc.number, pdf_file_id: file.getId(), pdf_url: file.getUrl(), pdf_version: v, message: msg };
}

function voidDoc_(ss, type, id, params) {
  var meta = docMeta_(type), s = readSettings_(ss);
  if (!params.reason) throw new Error('A reason is required to void.');
  var doc = indexBy(readTable_(ss, meta.tab), meta.idKey)[id];
  if (!doc) throw new Error(type + ' ' + id + ' not found');
  if (doc.status === 'void') return { number: doc.number, message: 'Already void' };
  if (type === 'invoice') {
    var paid = readTable_(ss, 'Payments').filter(function (p) { return p.invoice_number === doc.number; });
    if (paid.length) throw new Error(doc.number + ' has payments recorded and cannot be voided in v1.');
  }
  var before = { status: doc.status };
  updateRow_(ss, meta.tab, meta.idKey, id, { status: 'void', void_reason: params.reason, updated_at: nowIso_(s.timezone) });
  if (doc.pdf_file_id) {
    var old = DriveApp.getFileById(doc.pdf_file_id);
    if (old.getName().indexOf(' - VOID') < 0) old.setName(old.getName().replace(/\.pdf$/i, '') + ' - VOID.pdf');
  }
  audit_(ss, 'void', type, doc.number || id, 'Voided: ' + params.reason, before, { status: 'void' });
  if (doc.number) return rerenderDoc_(ss, type, id, {});
  return { message: 'Voided draft ' + id };
}

/** Copy the Docs template, fill it, export PDF into Invoices/YYYY or Estimates/YYYY. */
function renderPdf_(ss, s, type, doc, client, lines, stamp, version) {
  var meta = docMeta_(type), cur = s.currency || 'USD';
  var root = DriveApp.getFolderById(s.root_folder_id);
  var yearFolder = subfolder_(subfolder_(root, meta.folder), String(doc.issue_date).slice(0, 4));
  var base = safeFileName(doc.number + ' - ' + client.name + ' - ' + doc.issue_date) +
    (version > 1 ? ' v' + version : '') + (stamp === 'VOID' ? ' - VOID' : '');
  var copy = DriveApp.getFileById(s.invoice_template_doc_id).makeCopy(base, yearFolder);
  var d = DocumentApp.openById(copy.getId());
  var paid = toScaled(doc.amount_paid || 0, 2);
  var due = type === 'invoice' ? toScaled(doc.total, 2) - paid : toScaled(doc.total, 2);
  var values = {
    doc_title: meta.title, stamp: stamp || '', number: doc.number,
    issue_date: formatLongDate(doc.issue_date), due_label: meta.dueLabel, due_date: formatLongDate(doc[meta.dueKey]),
    business_name: s.business_name, business_address: s.business_address, business_email: s.business_email,
    business_phone: s.business_phone, tax_id: parseBool(s.print_tax_id) && s.tax_id ? 'Tax ID: ' + s.tax_id : '',
    client_name: client.name, client_address: client.billing_address,
    subtotal: formatMoney(doc.subtotal, cur), tax_label: doc.tax_name || 'Tax', tax_amount: formatMoney(doc.tax_total, cur),
    paid_label: paid ? 'Paid' : '', paid_amount: paid ? '-' + formatMoney(centsToNumber(paid), cur) : '',
    total_label: type === 'invoice' ? 'Balance due' : 'Total', balance_due: formatMoney(centsToNumber(due), cur),
    notes_to_client: doc.notes_to_client,
    payment_heading: type === 'invoice' ? 'How to pay' : '',
    payment_instructions: type === 'invoice' ? composePaymentInstructions(s) : '',
    footer_note: type === 'invoice' ? 'Please include ' + doc.number + ' with your payment. Thank you!' :
      'To go ahead, just reply to the email this came with.'
  };
  var containers = [d.getBody()];
  if (d.getHeader()) containers.push(d.getHeader());
  if (d.getFooter()) containers.push(d.getFooter());
  fillLines_(d.getBody(), lines, cur);
  if (!toScaled(doc.tax_total, 2)) removeRowContaining_(d.getBody(), 'tax_amount');
  if (!paid) removeRowContaining_(d.getBody(), 'paid_amount');
  insertLogo_(d.getBody(), s.logo_file_id);
  containers.forEach(function (c) {
    ['business_address', 'client_address', 'payment_instructions', 'notes_to_client'].forEach(function (k) {
      replaceMultiline_(c, k, values[k]);
    });
    Object.keys(values).forEach(function (k) { replaceInline_(c, k, values[k]); });
  });
  d.saveAndClose();
  var pdf = copy.getAs('application/pdf').setName(base + '.pdf');
  var file = yearFolder.createFile(pdf);
  if (!parseBool(s.keep_source_docs)) copy.setTrashed(true);
  return file;
}

function placeholderRegex_(key) { return '\\{\\{' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\}\\}'; }

/** Literal replacement (no regex-replacement surprises with "$" in money values). */
function replaceInline_(container, key, value) {
  var pattern = placeholderRegex_(key), guard = 0, found;
  while ((found = container.findText(pattern)) && guard++ < 200) {
    var text = found.getElement().asText(), st = found.getStartOffset(), en = found.getEndOffsetInclusive();
    var v = String(value === undefined || value === null ? '' : value).replace(/\n/g, ', ');
    // Insert first, then delete, so the text element never becomes empty mid-edit.
    if (v) { text.insertText(st, v); text.deleteText(st + v.length, en + v.length); }
    else text.deleteText(st, en);
  }
}

/** A placeholder alone in its paragraph becomes one paragraph per line of the value. */
function replaceMultiline_(container, key, value) {
  var found = container.findText(placeholderRegex_(key));
  if (!found) return;
  var el = found.getElement();
  var para = el.getParent();
  while (para && para.getType() !== DocumentApp.ElementType.PARAGRAPH) para = para.getParent();
  if (!para || para.getText().trim() !== '{{' + key + '}}') return; // inline: handled by replaceInline_
  var linesOfText = String(value || '').split('\n');
  para.setText(linesOfText[0]);
  var parent = para.getParent(), idx = parent.getChildIndex(para);
  for (var i = 1; i < linesOfText.length; i++) {
    var p = para.copy(); p.setText(linesOfText[i]);
    if (parent.getType() === DocumentApp.ElementType.BODY_SECTION) parent.insertParagraph(idx + i, p);
    else if (parent.getType() === DocumentApp.ElementType.TABLE_CELL) parent.insertParagraph(idx + i, p);
    else { para.setText(linesOfText.join(', ')); return; }
  }
}

function fillLines_(body, lines, cur) {
  var found = body.findText(placeholderRegex_('line.description'));
  if (!found) throw new Error('Template has no {{line.description}} row');
  var row = found.getElement();
  while (row.getType() !== DocumentApp.ElementType.TABLE_ROW) row = row.getParent();
  var table = row.getParentTable(), idx = table.getChildIndex(row);
  lines.forEach(function (ln, i) {
    var r = table.insertTableRow(idx + 1 + i, row.copy());
    var vals = { 'line.description': ln.description, 'line.quantity': String(Number(ln.quantity)),
      'line.rate': formatMoney(ln.unit_price, cur), 'line.amount': formatMoney(ln.line_subtotal, cur) };
    Object.keys(vals).forEach(function (k) { replaceInline_(r, k, vals[k]); });
  });
  row.removeFromParent();
}

function removeRowContaining_(body, key) {
  var found = body.findText(placeholderRegex_(key));
  if (!found) return;
  var el = found.getElement();
  while (el && el.getType() !== DocumentApp.ElementType.TABLE_ROW) el = el.getParent();
  if (el) el.removeFromParent();
}

function insertLogo_(body, logoId) {
  var found = body.findText(placeholderRegex_('logo'));
  if (!found) return;
  var para = found.getElement().getParent();
  while (para.getType() !== DocumentApp.ElementType.PARAGRAPH) para = para.getParent();
  para.setText('');
  if (!logoId) return;
  var img = para.appendInlineImage(DriveApp.getFileById(logoId).getBlob());
  var w = img.getWidth(), h = img.getHeight(), maxW = 170, maxH = 70;
  var scale = Math.min(1, maxW / w, maxH / h);
  img.setWidth(Math.round(w * scale)).setHeight(Math.round(h * scale));
}

/** Style a paragraph's text (Paragraph itself has no setBold/setFontSize; its Text does). */
function style_(para, o) {
  var t = para.editAsText();
  if (o.bold !== undefined) t.setBold(o.bold);
  if (o.italic !== undefined) t.setItalic(o.italic);
  if (o.size) t.setFontSize(o.size);
  if (o.color) t.setForegroundColor(o.color);
  if (o.right) para.setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
  return para;
}

/** A clean, editable Google Doc. She can restyle it in Docs; keep the {{placeholders}}. */
function createDefaultTemplate_(folder, brand) {
  var doc = DocumentApp.create('Invoice Template (edit the look here, keep the {{tags}})');
  var body = doc.getBody();
  body.setMarginTop(40).setMarginBottom(40).setMarginLeft(50).setMarginRight(50);
  var base = {}; base[DocumentApp.Attribute.FONT_FAMILY] = 'Arial'; base[DocumentApp.Attribute.FONT_SIZE] = 10;
  base[DocumentApp.Attribute.FOREGROUND_COLOR] = '#222222';
  body.setAttributes(base);
  var top = body.appendTable([['', '']]);
  top.setBorderWidth(0);
  var left = top.getCell(0, 0), right = top.getCell(0, 1);
  left.getChild(0).asParagraph().setText('{{logo}}');
  style_(left.appendParagraph('{{business_name}}'), { bold: true, size: 12 });
  style_(left.appendParagraph('{{business_address}}'), { bold: false, size: 10 });
  style_(left.appendParagraph('{{business_email}}'), { bold: false, size: 10 });
  style_(left.appendParagraph('{{business_phone}}'), { bold: false, size: 10 });
  style_(left.appendParagraph('{{tax_id}}'), { bold: false, size: 9, color: '#666666' });
  style_(right.getChild(0).asParagraph().setText('{{doc_title}}'), { bold: true, size: 24, color: brand, right: true });
  style_(right.appendParagraph('{{stamp}}'), { bold: true, size: 16, color: '#C0392B', right: true });
  [['Number', '{{number}}'], ['Date', '{{issue_date}}'], ['{{due_label}}', '{{due_date}}']].forEach(function (p) {
    style_(right.appendParagraph(p[0] + ':  ' + p[1]), { bold: false, size: 10, color: '#222222', right: true });
  });
  body.appendParagraph('');
  style_(body.appendParagraph('BILL TO'), { bold: true, size: 8, color: '#888888' });
  style_(body.appendParagraph('{{client_name}}'), { bold: true, size: 11, color: '#222222' });
  style_(body.appendParagraph('{{client_address}}'), { bold: false, size: 10 });
  body.appendParagraph('');
  var lt = body.appendTable([['Description', 'Qty / Hrs', 'Rate', 'Amount'],
    ['{{line.description}}', '{{line.quantity}}', '{{line.rate}}', '{{line.amount}}']]);
  lt.setBorderColor('#DDDDDD');
  lt.setColumnWidth(0, 270); lt.setColumnWidth(1, 50); lt.setColumnWidth(2, 80); lt.setColumnWidth(3, 90);
  for (var c = 0; c < 4; c++) {
    var hc = lt.getCell(0, c); hc.setBackgroundColor(brand);
    style_(hc.getChild(0).asParagraph(), { bold: true, color: '#FFFFFF', right: c > 0 });
    style_(lt.getCell(1, c).getChild(0).asParagraph(), { bold: false, color: '#222222', right: c > 0 });
  }
  var tt = body.appendTable([['', 'Subtotal', '{{subtotal}}'], ['', '{{tax_label}}', '{{tax_amount}}'],
    ['', '{{paid_label}}', '{{paid_amount}}'], ['', '{{total_label}}', '{{balance_due}}']]);
  tt.setBorderWidth(0); tt.setColumnWidth(0, 300); tt.setColumnWidth(1, 100); tt.setColumnWidth(2, 90);
  for (var r = 0; r < 4; r++) style_(tt.getCell(r, 2).getChild(0).asParagraph(), { right: true });
  [1, 2].forEach(function (cc) { style_(tt.getCell(3, cc).getChild(0).asParagraph(), { bold: true, size: 12, color: brand }); });
  body.appendParagraph('');
  style_(body.appendParagraph('{{notes_to_client}}'), { bold: false, size: 10, color: '#222222' });
  body.appendParagraph('');
  style_(body.appendParagraph('{{payment_heading}}'), { bold: true, color: brand });
  style_(body.appendParagraph('{{payment_instructions}}'), { bold: false, color: '#222222' });
  body.appendParagraph('');
  style_(body.appendParagraph('{{footer_note}}'), { italic: true, size: 9, color: '#666666' });
  try { // a new Doc starts with one empty paragraph; drop it if Docs allows
    var first = body.getChild(0);
    if (first.getType() === DocumentApp.ElementType.PARAGRAPH && first.asParagraph().getText() === '') first.removeFromParent();
  } catch (e) { /* harmless: leaves one blank line at the top */ }
  doc.saveAndClose();
  var f = DriveApp.getFileById(doc.getId());
  f.moveTo(folder);
  return f;
}

// ---- Payments reconciliation ----------------------------------------------------------

function reconcilePayments_(ss) {
  var invs = readTable_(ss, 'Invoices'), pays = readTable_(ss, 'Payments'), byInv = {};
  pays.forEach(function (p) { (byInv[p.invoice_number] = byInv[p.invoice_number] || []).push(p); });
  invs.forEach(function (inv) {
    if (!inv.number) return;
    if (inv.status === 'void' && byInv[inv.number]) {
      audit_(ss, 'warning', 'invoice', inv.number, 'Payment recorded against a void invoice. Ask the owner.', '', '');
      return;
    }
    var r = reconcileInvoice(inv, byInv[inv.number] || []);
    if (r) {
      r.updated_at = nowIso_(readSettings_(ss).timezone);
      updateRow_(ss, 'Invoices', 'invoice_id', inv.invoice_id, r);
      audit_(ss, 'payment', 'invoice', inv.number, 'Balance now ' + r.balance + ', status ' + r.status,
        { amount_paid: inv.amount_paid, balance: inv.balance, status: inv.status }, r);
    }
  });
}

// ---- Reports ----------------------------------------------------------------------------

function runReport_(ss, p) {
  var s = readSettings_(ss), tz = s.timezone, today = todayIso_(tz);
  var start = p.start || today.slice(0, 4) + '-01-01', end = p.end || today, basis = p.basis || 'cash';
  var data = { invoices: readTable_(ss, 'Invoices'), lines: readTable_(ss, 'Lines'), payments: readTable_(ss, 'Payments'),
    expenses: readTable_(ss, 'Expenses'), clients: readTable_(ss, 'Clients') };
  if (p.report === 'year_end') return runYearEndPack_(ss, s, p, data, today);
  var rep;
  switch (p.report) {
    case 'pnl': rep = buildPnL(data, start, end, basis); break;
    case 'aging': rep = buildAging(data, p.as_of || today); break;
    case 'income_by_client': rep = buildIncomeByClient(data, start, end); break;
    case 'expenses_by_category': rep = buildExpensesByCategory(data, start, end); break;
    case 'sales_tax': rep = buildSalesTax(data, start, end, basis); break;
    case 'client_statement': rep = buildClientStatement(data, p.client_id, start, end); break;
    default: throw new Error('Unknown report ' + p.report);
  }
  var failed = rep.checks.filter(function (c) { return !c.ok; });
  if (failed.length) throw new Error('Report does not tie out: ' + failed.map(function (c) { return c.name; }).join('; ') + '. Not saved.');
  var period = p.report === 'aging' ? 'as of ' + (p.as_of || today) : start + ' to ' + end;
  var name = safeFileName(rep.title + ' - ' + period + ' - run ' + today);
  var folder = subfolder_(subfolder_(DriveApp.getFolderById(s.root_folder_id), 'Reports'), end.slice(0, 4));
  var out = SpreadsheetApp.create(name), sh = out.getSheets()[0];
  sh.setName('Report');
  var width = rep.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 1);
  var head = [[s.business_name + ' - ' + rep.title], [period + ' - ' + rep.basis], ['']];
  var grid = head.concat(rep.rows).map(function (r) { var x = r.slice(); while (x.length < width) x.push(''); return x; });
  sh.getRange(1, 1, grid.length, width).setValues(grid);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  sh.autoResizeColumns(1, width);
  SpreadsheetApp.flush();
  var file = DriveApp.getFileById(out.getId()); file.moveTo(folder);
  var pdf = folder.createFile(file.getAs('application/pdf').setName(name + '.pdf'));
  audit_(ss, 'report', 'report', name, 'Saved ' + name, '', rep.summary);
  return { report: p.report, sheet_url: out.getUrl(), pdf_url: pdf.getUrl(), summary: rep.summary, message: 'Saved ' + name };
}

/**
 * Year-end pack: Reports/YYYY/Year-end pack YYYY - run <date>/ holding one Google Sheet
 * (a tab per report; the preparer can also use File > Download > .xlsx), one CSV per tab,
 * and a PDF of the whole Sheet. params: { year } (default from Settings.year_end_default).
 */
function runYearEndPack_(ss, s, p, data, today) {
  var year = p.year || (String(s.year_end_default) === 'current' ? today.slice(0, 4) : String(Number(today.slice(0, 4)) - 1));
  data.categories = readTable_(ss, 'Categories');
  var pack = buildYearEndPack(data, year, today, s.business_name);
  var failed = pack.checks.filter(function (c) { return !c.ok; });
  if (failed.length) {
    throw new Error('Year-end pack does not tie out: ' + failed.map(function (c) { return c.name + (c.detail ? ' (' + c.detail + ')' : ''); })
      .join('; ') + '. Nothing was saved.');
  }
  var reports = subfolder_(DriveApp.getFolderById(s.root_folder_id), 'Reports');
  var folder = subfolder_(subfolder_(reports, String(year)), safeFileName('Year-end pack ' + year + ' - run ' + today));
  var name = safeFileName(pack.title + ' - ' + s.business_name + ' - run ' + today);
  var out = SpreadsheetApp.create(name);
  pack.sheets.forEach(function (sheetDef, i) {
    var sh = i === 0 ? out.getSheets()[0].setName(sheetDef.name) : out.insertSheet(sheetDef.name);
    var width = sheetDef.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 1);
    var grid = sheetDef.rows.map(function (r) { var x = r.slice(); while (x.length < width) x.push(''); return x; });
    if (grid.length) sh.getRange(1, 1, grid.length, width).setValues(grid);
    sh.getRange(1, 1, 1, width).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (sheetDef.r1c1 && sheetDef.r1c1.lastRow >= sheetDef.r1c1.firstRow) {
      sh.getRange(sheetDef.r1c1.firstRow, sheetDef.r1c1.col, sheetDef.r1c1.lastRow - sheetDef.r1c1.firstRow + 1, 1)
        .setFormulaR1C1(sheetDef.r1c1.formula);
    }
    sh.autoResizeColumns(1, width);
    folder.createFile(safeFileName(year + ' - ' + sheetDef.name) + '.csv', toCsv(sheetDef.rows), MimeType.CSV);
  });
  SpreadsheetApp.flush();
  var file = DriveApp.getFileById(out.getId()); file.moveTo(folder);
  var pdf = folder.createFile(file.getAs('application/pdf').setName(name + '.pdf'));
  audit_(ss, 'report', 'report', name, 'Saved year-end pack ' + year + ' (' + pack.sheets.length + ' tabs, CSVs, PDF)', '', pack.summary);
  return { report: 'year_end', year: String(year), folder_url: folder.getUrl(), sheet_url: out.getUrl(), pdf_url: pdf.getUrl(),
    summary: pack.summary, warnings: pack.warnings,
    message: 'Saved ' + name + (pack.warnings.length ? ' with ' + pack.warnings.length + ' thing(s) to look at' : '') };
}

// ---- Backups -------------------------------------------------------------------------------

/** Weekly time trigger. */
function weeklyBackup() { var ss = ledger_(); backupNow_(ss); }

function backupNow_(ss) {
  var s = readSettings_(ss), today = todayIso_(s.timezone);
  var folder = subfolder_(DriveApp.getFolderById(s.root_folder_id), 'Backups');
  var copy = DriveApp.getFileById(ss.getId()).makeCopy('Books backup ' + today, folder);
  var list = [], it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next(), d = parseBackupDate(f.getName());
    if (d) list.push({ id: f.getId(), date: d, name: f.getName() });
  }
  var trash = selectBackupsToTrash(list, s.backup_keep_weekly || 12);
  trash.forEach(function (b) { DriveApp.getFileById(b.id).setTrashed(true); }); // trash, not delete: recoverable for 30 days
  audit_(ss, 'backup', 'ledger', copy.getName(), 'Backup made; ' + trash.length + ' old backup(s) moved to trash', '', '');
  return { backup_url: copy.getUrl(), trashed: trash.length, message: 'Backup saved: ' + copy.getName() };
}

// Node test hook. `module` does not exist in Apps Script, so this line is skipped there.
if (typeof module !== 'undefined') {
  module.exports = { toScaled: toScaled, divRound: divRound, parseBool: parseBool, computeTotals: computeTotals,
    formatDocNumber: formatDocNumber, assignNumber: assignNumber, reconcileInvoice: reconcileInvoice,
    addDays: addDays, daysBetween: daysBetween, formatLongDate: formatLongDate, formatMoney: formatMoney,
    composePaymentInstructions: composePaymentInstructions, agingBucket: agingBucket, rowsToObjects: rowsToObjects,
    settingsFromRows: settingsFromRows, buildAging: buildAging, buildPnL: buildPnL, allocatePayment: allocatePayment,
    buildIncomeByClient: buildIncomeByClient, buildExpensesByCategory: buildExpensesByCategory,
    buildSalesTax: buildSalesTax, buildClientStatement: buildClientStatement, selectBackupsToTrash: selectBackupsToTrash,
    parseBackupDate: parseBackupDate, validateRequest: validateRequest, safeFileName: safeFileName,
    yearPeriod: yearPeriod, balanceAsOf: balanceAsOf, buildMonthlySummary: buildMonthlySummary,
    buildClientYear: buildClientYear, buildExpenseCategoriesYear: buildExpenseCategoriesYear,
    buildOutstandingAt: buildOutstandingAt, buildYearEndPack: buildYearEndPack, toCsv: toCsv,
    lastDayOfMonth: lastDayOfMonth, HEADERS: HEADERS, DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES, DISCLAIMER: DISCLAIMER, SETUP: SETUP };
}
