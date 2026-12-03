# Reports and the year-end pack - DRAFT v0.3

Reports are built by the **engine**, not the agent, so the arithmetic is the same whichever
agent asks. The agent appends a `report` request and reads back the links and summary.
Every report is a **bookkeeping record, not tax advice**. Never tell the owner what she must
file, deduct, charge or issue; for those questions point her to her tax preparer.

```
action: report
params_json: {"report": "pnl", "start": "2026-01-01", "end": "2026-12-31", "basis": "cash"}
```
Defaults: start = 1 January this year, end = today, basis = cash. The engine saves a Google
Sheet and a PDF to `Reports/YYYY/<Title> - <period> - run <date>` and returns `sheet_url`,
`pdf_url` and `summary`. Give her the links and 3-5 numbers in plain words, and say "cash basis".

| `report` | Definition |
|---|---|
| `pnl` | Profit & Loss. Cash: income = payments received in the period, split across the invoice's income categories pro rata, with any tax share taken out (tax collected is not income). Accrual (`"basis": "accrual"`): income = line subtotals of invoices issued in the period. Minus expenses by category. Void and draft invoices excluded. The tax line appears only if tax was collected. |
| `aging` | Open invoices (balance > 0, not void/draft) by days past due: Current, 1-30, 31-60, 61-90, 90+, per client and total. Optional `as_of`. |
| `income_by_client` | Payments received per client in the period, with share of total. |
| `expenses_by_category` | Total and count per category, plus top 5 vendors. |
| `sales_tax` | Only useful if the owner has turned tax on. Tax charged at the configured rate in the period, with the invoices that carried it. Reports what was charged; says nothing about what is owed. |
| `client_statement` | For one `client_id`: opening balance, invoices and payments in the period, running and closing balance. |
| `year_end` | The year-end pack, below. |

Tie-out checks run before saving. If they fail (for example cash P&L income + tax does not
equal payments received) the engine saves nothing and returns an error: tell her plainly and
offer to look at the mismatched records.

## Year-end pack (`"report": "year_end"`)
```
params_json: {"report": "year_end", "year": "2026"}
```
Calendar year, **cash basis**. If no year is given the engine uses `Settings.year_end_default`
(`previous` = last calendar year). Always confirm the year with her first. For the year in
progress it covers 1 January to today and says "partial" everywhere.

Saved to `Reports/YYYY/Year-end pack YYYY - run <date>/`:
- **One Google Sheet** (her preparer can open it, or use File > Download > Microsoft Excel):

| Tab | Contents |
|---|---|
| Read me | "Bookkeeping records prepared from the Ledger. Not tax advice. Review with your tax preparer." Period, basis, tab guide, summary (income, expenses, net, open invoices at year end, tax collected only if any), and "Please look at" warnings |
| P&L | Annual profit and loss, cash basis, by income and expense category |
| Income by client | Per client: payments received (by payment date), number of payments, invoiced (by issue date), number of invoices, a blank column "Amount on client's 1099, if one was received", and a difference formula. The owner types in any amount a client reports; the pack makes no claim about who must issue such a form |
| Expenses by category | Every active category from the Categories tab (zero rows included), then any category used but not in the list "(not in category list)", then "(no category)"; total |
| Monthly summary | January-December (or to today): income received, expenses, net; total row |
| Outstanding at year end | Invoices issued on or before 31 December with a balance at 31 December, counting only payments dated by then; shows today's status too. Voids excluded |
| Income detail | Every payment received in the period |
| Expense detail | Every expense in the period, with receipt file ID |

- **One CSV per tab** (`2026 - P&L.csv`, ...). Text that a spreadsheet could read as a
  formula is prefixed with an apostrophe.
- **A PDF** of the whole Sheet.

Blocking checks (nothing saved if any fails): cash P&L ties to payments; monthly income and
expenses add up to the annual P&L; income by client adds up to all payments received (a
payment against a non-existent invoice number breaks this); expenses by category add up to
the P&L. Warnings (saved, listed on Read me and returned as `warnings`): expenses with no
category, categories not in the list, partial year.

**What to tell her:** the folder link, income, expenses, net and open invoices at year end,
any warnings in plain words ("2 expenses have no category; want to fix them and re-run?"),
and one sentence: "This is your bookkeeping record for your tax preparer, not tax advice."
Re-running is safe: each run makes a new dated folder.
