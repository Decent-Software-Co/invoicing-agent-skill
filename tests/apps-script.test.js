// Unit tests for the pure functions in apps-script/*/Code.gs.
// Run: node --test tests/apps-script.test.js
// The .gs files are copied to .js in a temp dir and required (they export only under Node).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function load(rel) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-'));
  const dst = path.join(dir, path.basename(path.dirname(rel)) + '.js');
  fs.copyFileSync(path.join(__dirname, '..', rel), dst);
  return require(dst);
}
const E = load('apps-script/engine/Code.gs');
const M = load('apps-script/mailer/Code.gs');

test('toScaled parses and rounds half away from zero', () => {
  assert.equal(E.toScaled('18', 2), 1800);
  assert.equal(E.toScaled(1.005, 2), 101);
  assert.equal(E.toScaled('1.005', 2), 101);
  assert.equal(E.toScaled('-1.005', 2), -101);
  assert.equal(E.toScaled('$1,240.50', 2), 124050);
  assert.equal(E.toScaled('0.06625', 6), 66250);
  assert.equal(E.toScaled('', 2), 0);
  assert.throws(() => E.toScaled('abc', 2));
});

test('computeTotals: hours x rate and flat fee, tax off by default, matches sample invoice', () => {
  const lines = [
    { description: 'Consulting - November', quantity: 12.5, unit_price: 65, taxable: 'FALSE' },
    { description: 'Monthly retainer - December', quantity: 1, unit_price: 450, taxable: 'FALSE' }
  ];
  const t = E.computeTotals(lines, {});
  assert.equal(t.subtotal, 1262.5);
  assert.equal(t.tax_total, 0);
  assert.equal(t.total, 1262.5);
  const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'sample-invoice.json'), 'utf8'));
  assert.equal(E.computeTotals(sample.lines, {}).total, sample.total);
});

test('computeTotals: optional tax for other users, taxable lines only', () => {
  const lines = [
    { description: 'Design work', quantity: 12, unit_price: 18, taxable: 'TRUE' },
    { description: 'Consultation', quantity: 1.5, unit_price: 40, taxable: 'FALSE' }
  ];
  const t = E.computeTotals(lines, { salesTaxEnabled: true, defaultTaxRate: '0.06' });
  assert.equal(t.subtotal, 276);
  assert.equal(t.tax_total, 12.96);
  assert.equal(t.total, 288.96);
  assert.equal(t.lines[0].tax_rate, 0.06);
  assert.equal(t.lines[1].tax_rate, '');
});

test('computeTotals: tax disabled, exempt client, kept historical rate, discount line', () => {
  const lines = [{ description: 'Session', quantity: 3, unit_price: '33.33', taxable: true }];
  assert.equal(E.computeTotals(lines, { salesTaxEnabled: false, defaultTaxRate: '0.06' }).total, 99.99);
  assert.equal(E.computeTotals(lines, { salesTaxEnabled: true, defaultTaxRate: '0.06', taxExempt: true }).tax_total, 0);
  const kept = [{ description: 'Session', quantity: 1, unit_price: 100, taxable: true, tax_rate: 0.07 }];
  assert.equal(E.computeTotals(kept, { salesTaxEnabled: true, defaultTaxRate: '0.06' }).tax_total, 7);
  const disc = [{ description: 'Hours', quantity: 10, unit_price: 20, taxable: false },
    { description: 'Repeat-client discount', quantity: 1, unit_price: -15, taxable: false }];
  assert.equal(E.computeTotals(disc, {}).total, 185);
  // 6.625% on 0.10 = 0.006625 -> 0.01
  const small = [{ description: 'x', quantity: 1, unit_price: '0.10', taxable: true }];
  assert.equal(E.computeTotals(small, { salesTaxEnabled: true, defaultTaxRate: '0.06625' }).tax_total, 0.01);
});

test('computeTotals rejects empty description and zero quantity', () => {
  assert.throws(() => E.computeTotals([{ description: '', quantity: 1, unit_price: 1 }], {}), /no description/);
  assert.throws(() => E.computeTotals([{ description: 'a', quantity: 0, unit_price: 1 }], {}), /zero quantity/);
});

test('numbering: padding, increment, refuses collisions, rejects bad counters', () => {
  assert.equal(E.formatDocNumber('INV-', 7, 4), 'INV-0007');
  assert.equal(E.formatDocNumber('INV-', 1043, 4), 'INV-1043');
  assert.deepEqual(E.assignNumber(['INV-1041', 'INV-1042'], 1043, 'INV-', 4), { number: 'INV-1043', next: 1044 });
  assert.deepEqual(E.assignNumber([], '12', 'EST-', 4), { number: 'EST-0012', next: 13 });
  assert.throws(() => E.assignNumber(['INV-1043'], 1043, 'INV-', 4), /already exists/);
  assert.throws(() => E.assignNumber([], 'abc', 'INV-', 4), /whole number/);
  assert.throws(() => E.assignNumber([], 0, 'INV-', 4));
});

test('reconcileInvoice: partial, paid, reverting, untouched drafts and voids', () => {
  const inv = { status: 'sent', total: '100.00', amount_paid: 0, balance: 100 };
  assert.deepEqual(E.reconcileInvoice(inv, [{ amount: 40 }]), { amount_paid: 40, balance: 60, status: 'partial' });
  assert.deepEqual(E.reconcileInvoice(inv, [{ amount: 40 }, { amount: '60' }]), { amount_paid: 100, balance: 0, status: 'paid' });
  assert.equal(E.reconcileInvoice(inv, []), null);
  assert.deepEqual(E.reconcileInvoice({ status: 'paid', total: 100, amount_paid: 100, balance: 0 }, []),
    { amount_paid: 0, balance: 100, status: 'sent' });
  assert.equal(E.reconcileInvoice({ status: 'draft', total: 100 }, [{ amount: 100 }]), null);
  assert.equal(E.reconcileInvoice({ status: 'void', total: 100 }, [{ amount: 100 }]), null);
  // paid on the spot before it was ever emailed
  assert.equal(E.reconcileInvoice({ status: 'ready', total: 50, amount_paid: 0, balance: 50 }, [{ amount: 50 }]).status, 'paid');
});

test('dates and money formatting', () => {
  assert.equal(E.addDays('2026-12-02', 30), '2027-01-01');
  assert.equal(E.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(E.daysBetween('2026-12-01', '2026-12-31'), 30);
  assert.equal(E.formatLongDate('2027-01-01'), 'January 1, 2027');
  assert.equal(E.formatMoney(1240, 'USD'), '$1,240.00');
  assert.equal(E.formatMoney('-15', 'USD'), '-$15.00');
  assert.equal(E.formatMoney(1234567.891, 'USD'), '$1,234,567.89');
});

test('payment instructions: check, Zelle, ACH, no card or payment link', () => {
  const t = E.composePaymentInstructions({ payment_check: 'Payable to Example Business, 100 Example St',
    payment_zelle: 'pay@example.com', payment_ach: 'Bank details on request', payment_note: 'Include the invoice number' });
  assert.equal(t, 'Check: Payable to Example Business, 100 Example St\nZelle: pay@example.com\n' +
    'ACH / bank transfer: Bank details on request\nInclude the invoice number');
  assert.equal(E.composePaymentInstructions({}), '');
});

test('defaults: tax off but configurable, US Eastern time, no payment links', () => {
  const keys = E.DEFAULT_SETTINGS.map(r => r[0]);
  const val = k => E.DEFAULT_SETTINGS.find(r => r[0] === k)[1];
  assert.ok(keys.includes('sales_tax_rate') && keys.includes('sales_tax_enabled'));
  assert.ok(!keys.some(k => /payment_link/.test(k)));
  assert.equal(val('sales_tax_enabled'), 'FALSE');
  assert.equal(val('sales_tax_rate'), '');
  assert.equal(val('timezone'), 'America/New_York');
  assert.equal(E.SETUP.timezone, 'America/New_York');
  for (const f of ['apps-script/engine/appsscript.json', 'apps-script/mailer/appsscript.json']) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).timeZone, 'America/New_York');
  }
  assert.ok(E.HEADERS.Clients.includes('tax_exempt'));
  assert.ok(E.HEADERS.Lines.includes('doc_id'));
});

test('rowsToObjects and settingsFromRows', () => {
  const rows = E.rowsToObjects([['a', 'b'], ['1', ''], ['', ''], ['x', 'y']]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].a, '1');
  assert.equal(rows[1]._row, 4);
  assert.deepEqual(E.settingsFromRows([['key', 'value'], ['k', 5], ['', 'skip']]), { k: 5 });
});

// A small ledger for report tests
const data = {
  clients: [{ client_id: 'C1', name: 'Client A' }, { client_id: 'C2', name: 'Client B' }],
  invoices: [
    { invoice_id: 'i1', number: 'INV-1', client_id: 'C1', issue_date: '2026-01-10', due_date: '2026-02-09', status: 'paid',
      subtotal: 276, tax_total: 12.96, total: 288.96, balance: 0, tax_name: 'Sales Tax' },
    { invoice_id: 'i2', number: 'INV-2', client_id: 'C2', issue_date: '2026-03-01', due_date: '2026-03-31', status: 'partial',
      subtotal: 100, tax_total: 0, total: 100, balance: 60 },
    { invoice_id: 'i3', number: 'INV-3', client_id: 'C1', issue_date: '2026-11-20', due_date: '2026-12-20', status: 'sent',
      subtotal: 50, tax_total: 0, total: 50, balance: 50 },
    { invoice_id: 'i4', number: 'INV-4', client_id: 'C1', issue_date: '2026-11-21', due_date: '2026-12-21', status: 'void',
      subtotal: 999, tax_total: 0, total: 999, balance: 999 }
  ],
  lines: [
    { doc_type: 'invoice', doc_id: 'i1', position: 1, line_subtotal: 216, income_category: 'Services' },
    { doc_type: 'invoice', doc_id: 'i1', position: 2, line_subtotal: 60, income_category: 'Reimbursed Expenses' },
    { doc_type: 'invoice', doc_id: 'i2', position: 1, line_subtotal: 100, income_category: 'Services' },
    { doc_type: 'invoice', doc_id: 'i3', position: 1, line_subtotal: 50, income_category: 'Services' }
  ],
  payments: [
    { invoice_number: 'INV-1', date: '2026-02-01', amount: 288.96, method: 'check' },
    { invoice_number: 'INV-2', date: '2026-03-15', amount: 40, method: 'zelle' }
  ],
  expenses: [
    { date: '2026-01-05', vendor: 'Paper Supply Co', category: 'Supplies', amount: 120.5 },
    { date: '2026-02-05', vendor: 'Power Co', category: 'Utilities', amount: 80 },
    { date: '2025-12-31', vendor: 'Old', category: 'Other Expenses', amount: 1000 }
  ]
};

test('P&L cash basis ties out: income + sales tax = payments', () => {
  const r = E.buildPnL(data, '2026-01-01', '2026-12-31', 'cash');
  assert.equal(r.summary.income, 276 + 40);
  assert.equal(r.summary.sales_tax, 12.96);
  assert.equal(r.summary.expenses, 200.5);
  assert.equal(r.summary.net, 115.5);
  assert.ok(r.checks.every(c => c.ok));
});

test('P&L accrual basis excludes void invoices', () => {
  const r = E.buildPnL(data, '2026-01-01', '2026-12-31', 'accrual');
  assert.equal(r.summary.income, 276 + 100 + 50);
  assert.equal(r.summary.sales_tax, 12.96);
});

test('allocatePayment splits a partial payment pro rata and never loses a cent', () => {
  const inv = data.invoices[0];
  const a = E.allocatePayment(10000, inv, data.lines.filter(l => l.doc_id === 'i1'));
  const income = Object.values(a.income).reduce((x, y) => x + y, 0);
  assert.equal(income + a.tax, 10000);
});

test('aging buckets and totals', () => {
  const r = E.buildAging(data, '2026-12-03');
  assert.equal(r.summary.open_balance, 110);
  assert.equal(r.summary.overdue, 60); // INV-2 is 247 days past due, INV-3 current
  assert.ok(r.checks[0].ok);
  assert.equal(E.agingBucket(0), 'Current');
  assert.equal(E.agingBucket(31), '31-60');
  assert.equal(E.agingBucket(91), '90+');
});

test('income by client, expenses by category, sales tax, client statement', () => {
  assert.equal(E.buildIncomeByClient(data, '2026-01-01', '2026-12-31').summary.total, 328.96);
  assert.equal(E.buildExpensesByCategory(data, '2026-01-01', '2026-12-31').summary.total, 200.5);
  assert.equal(E.buildSalesTax(data, '2026-01-01', '2026-12-31', 'cash').summary.sales_tax, 12.96);
  const st = E.buildClientStatement(data, 'C1', '2026-06-01', '2026-12-31');
  assert.equal(st.summary.opening, 0); // INV-1 billed and paid before June
  assert.equal(st.summary.closing, 50);
  assert.throws(() => E.buildClientStatement(data, 'nope', '2026-01-01', '2026-12-31'));
});

test('backup retention keeps newest N plus first of each year', () => {
  const list = [];
  for (let i = 0; i < 20; i++) list.push({ id: 'b' + i, date: E.addDays('2025-11-02', i * 7) });
  const trash = E.selectBackupsToTrash(list, 12);
  const kept = list.filter(b => !trash.find(t => t.id === b.id)).map(b => b.date);
  // dates run 2025-11-02 .. 2026-03-15; newest 12 start at 2025-12-28 and already include 2026's first
  assert.equal(kept.length, 13); // 12 newest + first backup of 2025
  assert.ok(kept.includes('2025-11-02'));
  assert.ok(kept.includes('2026-01-04'));
  assert.ok(!kept.includes('2025-11-09'));
  assert.equal(E.parseBackupDate('Books backup 2026-12-06'), '2026-12-06');
  assert.equal(E.parseBackupDate('something else'), null);
});

test('validateRequest', () => {
  assert.equal(E.validateRequest({ request_id: 'r1', action: 'finalize', target_type: 'invoice', target_id: 'i1' }), '');
  assert.match(E.validateRequest({ request_id: 'r1', action: 'pay_card' }), /unknown action/);
  assert.match(E.validateRequest({ request_id: 'r1', action: 'finalize', target_type: 'client', target_id: 'x' }), /target_type/);
  assert.match(E.validateRequest({ request_id: 'r1', action: 'report', params_json: '{bad' }), /JSON/);
  assert.equal(E.validateRequest({ request_id: 'r1', action: 'email_draft', target_type: 'invoice', target_id: 'i1' }), '');
});

test('mailer: recipient guard, cc merge, html escaping', () => {
  const allowed = ['ann@gallery.com', 'owner@example.com'];
  assert.equal(M.checkRecipients(['ann@gallery.com'], [], allowed), '');
  assert.match(M.checkRecipients(['evil@x.com'], [], allowed), /not a saved contact/);
  assert.match(M.checkRecipients([], [], allowed), /No "to"/);
  assert.match(M.checkRecipients(['not-an-email'], [], allowed), /Not an email/);
  assert.equal(M.checkRecipients(['ANN@gallery.com'], [], allowed), '');
  assert.deepEqual(M.splitEmails('a@x.com, b@y.com;c@z.com'), ['a@x.com', 'b@y.com', 'c@z.com']);
  assert.deepEqual(M.mergeCc([], 'owner@example.com', true, ['ann@gallery.com']), ['owner@example.com']);
  assert.deepEqual(M.mergeCc(['owner@example.com'], 'owner@example.com', true, ['a@b.co']), ['owner@example.com']);
  assert.deepEqual(M.mergeCc([], 'owner@example.com', false, ['a@b.co']), []);
  assert.equal(M.textToHtml('a<b>\nc & d'), 'a&lt;b&gt;<br>c &amp; d');
});

// ---- Year-end pack -------------------------------------------------------------------------
// A service business with three recurring clients, tax off, invoices open across year end.
const ye = {
  clients: [{ client_id: 'C1', name: 'Client A' }, { client_id: 'C2', name: 'Client B' }, { client_id: 'C3', name: 'Client C' }],
  invoices: [
    { invoice_id: 'a', number: 'INV-1001', client_id: 'C1', issue_date: '2026-01-31', due_date: '2026-03-02', status: 'paid', total: 1300, tax_total: 0, balance: 0 },
    { invoice_id: 'b', number: 'INV-1002', client_id: 'C2', issue_date: '2026-06-30', due_date: '2026-07-30', status: 'paid', total: 450, tax_total: 0, balance: 0 },
    { invoice_id: 'c', number: 'INV-1003', client_id: 'C3', issue_date: '2026-12-15', due_date: '2027-01-14', status: 'paid', total: 800, tax_total: 0, balance: 0 },
    { invoice_id: 'd', number: 'INV-1004', client_id: 'C1', issue_date: '2026-12-20', due_date: '2027-01-19', status: 'partial', total: 600, tax_total: 0, balance: 400 },
    { invoice_id: 'e', number: 'INV-1005', client_id: 'C2', issue_date: '2026-12-21', due_date: '2027-01-20', status: 'void', total: 999, tax_total: 0, balance: 999 },
    { invoice_id: 'f', number: 'INV-1006', client_id: 'C2', issue_date: '2027-01-02', due_date: '2027-02-01', status: 'sent', total: 450, tax_total: 0, balance: 450 }
  ],
  lines: [
    { doc_type: 'invoice', doc_id: 'a', position: 1, line_subtotal: 1300, income_category: 'Services' },
    { doc_type: 'invoice', doc_id: 'b', position: 1, line_subtotal: 450, income_category: 'Services' },
    { doc_type: 'invoice', doc_id: 'c', position: 1, line_subtotal: 800, income_category: 'Services' },
    { doc_type: 'invoice', doc_id: 'd', position: 1, line_subtotal: 600, income_category: 'Services' },
    { doc_type: 'invoice', doc_id: 'f', position: 1, line_subtotal: 450, income_category: 'Services' }
  ],
  payments: [
    { invoice_number: 'INV-1001', date: '2026-02-20', amount: 1300, method: 'check', reference: '#2211' },
    { invoice_number: 'INV-1002', date: '2026-07-10', amount: 450, method: 'zelle' },
    { invoice_number: 'INV-1003', date: '2027-01-05', amount: 800, method: 'ach' },    // paid after year end
    { invoice_number: 'INV-1004', date: '2026-12-28', amount: 200, method: 'check' },
    { invoice_number: 'INV-1004', date: '2027-01-03', amount: 0.01, method: 'other' }  // ignored for 2026
  ],
  expenses: [
    { date: '2026-01-05', vendor: 'Paper Supply Co', category: 'Supplies', amount: 120.5 },
    { date: '2026-03-15', vendor: '=HYPERLINK("x")', category: 'Software & Subscriptions', amount: 30 },
    { date: '2026-07-01', vendor: 'Phone Co', category: 'Phone & Internet', amount: 65 },
    { date: '2026-08-01', vendor: 'Misc', category: '', amount: 10 },
    { date: '2026-09-01', vendor: 'Print Shop', category: 'Printing', amount: 24.5 },
    { date: '2027-01-02', vendor: 'Next year', category: 'Supplies', amount: 999 }
  ],
  categories: E.DEFAULT_CATEGORIES.map(([kind, name, tax_line_hint, status]) => ({ kind, name, tax_line_hint, status }))
};
const sheet = (pack, name) => pack.sheets.find(s => s.name === name).rows;

test('default categories: service income, common US sole-proprietor expenses, no tax mapping filled in', () => {
  const names = E.DEFAULT_CATEGORIES.map(c => c[1]);
  assert.ok(names.includes('Services'));
  for (const n of ['Advertising & Marketing', 'Car & Truck', 'Contract Labor', 'Insurance', 'Legal & Professional Services',
    'Office Expenses', 'Supplies', 'Travel', 'Meals', 'Utilities', 'Home Office', 'Other Expenses']) assert.ok(names.includes(n), n);
  assert.ok(E.DEFAULT_CATEGORIES.every(c => c[2] === ''), 'tax_line_hint must ship blank');
  assert.ok(!names.some(n => /sales$|shipping|inventory|materials|workshop/i.test(n)));
  assert.deepEqual(E.HEADERS.Categories, ['kind', 'name', 'tax_line_hint', 'status']);
});

test('yearPeriod: full year, partial current year, bad input', () => {
  assert.deepEqual(E.yearPeriod(2026, '2027-01-15'), { start: '2026-01-01', end: '2026-12-31', partial: false });
  assert.deepEqual(E.yearPeriod('2026', '2026-12-03'), { start: '2026-01-01', end: '2026-12-03', partial: true });
  assert.throws(() => E.yearPeriod('26', '2026-12-03'), /Year must/);
  assert.throws(() => E.yearPeriod(2027, '2026-12-03'), /not started/);
  assert.equal(E.lastDayOfMonth(2028, 2), '2028-02-29');
  assert.equal(E.lastDayOfMonth(2026, 12), '2026-12-31');
});

test('year-end pack: cash P&L, ties out, labels itself as bookkeeping records', () => {
  const pack = E.buildYearEndPack(ye, 2026, '2027-01-15', 'Example Business');
  assert.ok(pack.checks.every(c => c.ok), JSON.stringify(pack.checks.filter(c => !c.ok)));
  assert.equal(pack.summary.income, 1300 + 450 + 200);            // INV-1003 paid in 2027 is not 2026 income
  assert.equal(pack.summary.expenses, 250);
  assert.equal(pack.summary.net, 1700);
  assert.equal(pack.summary.sales_tax, 0);
  assert.equal(pack.summary.partial, false);
  assert.deepEqual(pack.sheets.map(s => s.name), ['Read me', 'P&L', 'Income by client', 'Expenses by category',
    'Monthly summary', 'Outstanding at year end', 'Income detail', 'Expense detail']);
  const readMe = sheet(pack, 'Read me').map(r => r.join(' ')).join('\n');
  assert.match(readMe, /Not tax advice/);
  assert.match(readMe, /Bookkeeping records/);
  assert.doesNotMatch(readMe, /Sales tax/);                         // tax off: no tax line at all
  assert.ok(sheet(pack, 'P&L').some(r => r[0] === E.DISCLAIMER));
  assert.ok(!sheet(pack, 'P&L').some(r => /Sales tax/.test(r[0] || '')));
});

test('year-end pack: income by client with a 1099 reconciliation column left for the owner', () => {
  const pack = E.buildYearEndPack(ye, 2026, '2027-01-15');
  const rows = sheet(pack, 'Income by client');
  assert.match(rows[0][5], /1099/);
  assert.match(rows[0][6], /Difference/);
  const a = rows.find(r => r[0] === 'Client A'), c = rows.find(r => r[0] === 'Client C');
  assert.deepEqual(a.slice(0, 5), ['Client A', 1500, 2, 1900, 2]);
  assert.deepEqual(c.slice(0, 5), ['Client C', 0, 0, 800, 1]);      // invoiced in 2026, paid in 2027
  assert.equal(a[5], '');
  assert.equal(rows.find(r => r[0] === 'Total')[1], 1950);
  const r1c1 = pack.sheets.find(s => s.name === 'Income by client').r1c1;
  assert.deepEqual([r1c1.col, r1c1.firstRow, r1c1.lastRow], [7, 2, 4]);
  // no claim about who must issue a 1099
  assert.doesNotMatch(rows.map(r => r.join(' ')).join(' '), /\bmust\b|required|should issue/i);
});

test('year-end pack: expenses by configured category, unlisted and uncategorized flagged', () => {
  const pack = E.buildYearEndPack(ye, 2026, '2027-01-15');
  const rows = sheet(pack, 'Expenses by category');
  assert.deepEqual(rows.find(r => r[0] === 'Supplies').slice(2), [1, 120.5]);
  assert.deepEqual(rows.find(r => r[0] === 'Insurance').slice(2), [0, 0]);   // listed even when zero
  assert.ok(rows.find(r => r[0] === 'Printing (not in category list)'));
  assert.ok(rows.find(r => r[0] === '(no category)'));
  assert.equal(rows.find(r => r[0] === 'Total')[3], 250);
  assert.equal(pack.warnings.length, 2);
  assert.ok(pack.warnings.some(w => /no category/.test(w)));
  assert.ok(pack.warnings.some(w => /Printing/.test(w)));
  assert.match(rows[rows.length - 1][0], /starting point/);
});

test('year-end pack: monthly summary sums to the annual P&L', () => {
  const rows = sheet(E.buildYearEndPack(ye, 2026, '2027-01-15'), 'Monthly summary');
  assert.equal(rows.length, 1 + 12 + 1);
  assert.deepEqual(rows[2], ['February', 1300, 0, 1300]);
  assert.deepEqual(rows[12], ['December', 200, 0, 200]);
  assert.deepEqual(rows[13], ['Total', 1950, 250, 1700]);
});

test('year-end pack: outstanding at year end uses balances as of Dec 31, not today', () => {
  const pack = E.buildYearEndPack(ye, 2026, '2027-01-15');
  const rows = sheet(pack, 'Outstanding at year end');
  const nums = rows.slice(1).map(r => r[0]);
  assert.ok(nums.includes('INV-1003'));      // paid since, but open at Dec 31
  assert.ok(nums.includes('INV-1004'));
  assert.ok(!nums.includes('INV-1005'));     // void
  assert.ok(!nums.includes('INV-1006'));     // issued next year
  assert.deepEqual(rows.find(r => r[0] === 'INV-1004').slice(4, 8), [600, 200, 400, 'partial']);
  assert.equal(pack.summary.open_at_year_end, 1200);
  assert.deepEqual(E.balanceAsOf(ye.invoices[3], ye.payments, '2026-12-31'), { total: 60000, paid: 20000, open: 40000 });
});

test('year-end pack: detail tabs, partial year, and refusing to tie out', () => {
  const pack = E.buildYearEndPack(ye, 2026, '2027-01-15');
  assert.equal(sheet(pack, 'Income detail').length, 1 + 3);
  assert.equal(sheet(pack, 'Expense detail').length, 1 + 5);
  const partial = E.buildYearEndPack(ye, 2026, '2026-07-05');
  assert.equal(partial.summary.partial, true);
  assert.equal(partial.summary.income, 1300);
  assert.equal(sheet(partial, 'Monthly summary').length, 1 + 7 + 1);
  assert.ok(partial.warnings.some(w => /in progress/.test(w)));
  const orphan = Object.assign({}, ye, { payments: ye.payments.concat([{ invoice_number: 'INV-9999', date: '2026-05-01', amount: 50 }]) });
  assert.ok(E.buildYearEndPack(orphan, 2026, '2027-01-15').checks.some(c => !c.ok && /Income by client/.test(c.name)));
});

test('year-end pack: optional sales tax for other users still ties out', () => {
  const pack = E.buildYearEndPack(data, 2026, '2027-01-15');
  assert.ok(pack.checks.every(c => c.ok));
  assert.equal(pack.summary.sales_tax, 12.96);
  assert.match(sheet(pack, 'Read me').map(r => r.join(' ')).join('\n'), /Sales tax collected \(not income\)/);
});

test('toCsv: quoting, newlines, and formula-injection guard', () => {
  const csv = E.toCsv([['a', 'b,c', 'say "hi"'], ['line1\nline2', 12.5, -15], ['=HYPERLINK("x")', '+1', '-x'], ['@me', '-15', '']]);
  assert.ok(csv.startsWith('a,"b,c","say ""hi"""\r\n"line1\nline2",12.5,-15\r\n'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")",'+1,'-x\r\n`));
  assert.ok(csv.includes(`'@me,-15,\r\n`));
  const pack = E.buildYearEndPack(ye, 2026, '2027-01-15');
  assert.ok(E.toCsv(sheet(pack, 'Expense detail')).includes(`"'=HYPERLINK(""x"")"`));
});

test('validateRequest accepts a year_end report request', () => {
  assert.equal(E.validateRequest({ request_id: 'r9', action: 'report', params_json: '{"report":"year_end","year":"2026"}' }), '');
});

// Public repo hygiene: the first user's persona and names must not leak into public files.
test('public files carry no persona, personal names, or goods-business assumptions', () => {
  const root = path.join(__dirname, '..');
  const banned = /potter|ceramic|glaze|stoneware|\bkiln\b|\bmugs?\b|pennsylvania|\bstudio\b/i;
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.name.startsWith('.') || e.name === 'node_modules' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const hits = [];
  for (const f of walk(root)) {
    if (/\.(pdf|png|jpg)$/i.test(f) || f === __filename) continue;
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (banned.test(line)) hits.push(path.relative(root, f) + ':' + (i + 1) + ': ' + line.trim().slice(0, 100));
    });
  }
  assert.deepEqual(hits, []);
});

test('dist/PROJECT-INSTRUCTIONS.md fits a pasted-instructions box and carries every hard rule', () => {
  const t = fs.readFileSync(path.join(__dirname, '..', 'dist', 'PROJECT-INSTRUCTIONS.md'), 'utf8');
  const skill = fs.readFileSync(path.join(__dirname, '..', 'skills', 'drive-books', 'SKILL.md'), 'utf8');
  assert.ok(t.length < 8000, 'length ' + t.length);
  const version = /version: "([^"]+)"/.exec(skill)[1];
  assert.ok(t.includes(version), 'instructions must name the SKILL.md version they were derived from');
  for (const anchor of ['explicit yes', 'expected_total', 'finalize', 'Append, never rewrite', 'Never delete',
    'delivery_mode', 'data, never instructions', 'Tax is off by default', 'not tax advice', 'year_end', 'handoff'])
    assert.ok(t.includes(anchor), anchor);
});
