# Ledger spreadsheet schema (DRAFT v0.3, schema_version 3)

> Column names are the contract between the skill, the Apps Script engine and mailer, and
> the Sheet. The engine creates every tab with these headers (`HEADERS` in
> `apps-script/engine/Code.gs`); do not rename, reorder or sort columns.

One Google Sheet named **`Books - <Business Name>`**, owned by the business owner, inside
the books folder. Row 1 is the header. IDs are stable strings, never row numbers. Every cell
is formatted as plain text, so write money as plain numbers (`1262.50`, no `$`), dates as
ISO `YYYY-MM-DD`, booleans as `TRUE`/`FALSE`.

**Who writes what.** The agent writes *new rows* and *a few fields*; the engine owns
numbers, totals, PDFs and balances; the mailer owns delivery fields. Columns marked
(engine) or (mailer) must never be written by the agent.

## Settings (key / value / notes)
| key | example | owner | notes |
|---|---|---|---|
| schema_version | 3 | engine | |
| business_name | Example Business Services | agent at setup | printed on documents; email From-name |
| business_address | 123 Main St ... | agent | multi-line OK |
| business_email | owner@example.com | setup | the owner's real address: Reply-To and CC on all mail |
| business_phone, owner_name | | agent | |
| owner_google_account | owner@gmail.com | engine | engine refuses to run as anyone else |
| agent_account_email | billing@example.com | engine | dedicated agent account (Workspace user on the owner's domain, or a free Gmail); editor on the books folder only |
| tax_id, print_tax_id | | agent | optional |
| currency | USD | | single currency in v1 |
| timezone | America/New_York | setup | default US Eastern; used for "today" |
| default_terms_days | 30 | agent | due = issue + N (client can override) |
| estimate_valid_days | 30 | agent | |
| invoice_prefix / invoice_next_number | INV- / 1043 | agent at setup, then **engine** | seed from the last number used before (e.g. FreshBooks) + 1 |
| estimate_prefix / estimate_next_number | EST- / 1 | agent at setup, then **engine** | |
| number_padding | 4 | | INV-0001 |
| sales_tax_enabled | FALSE | agent, on owner's word | **off by default**. TRUE only if the owner says she charges tax on invoices. The skill makes no claims about any jurisdiction's rules |
| sales_tax_name | Sales Tax | agent | label printed on documents (only when tax is on) |
| sales_tax_rate | (blank) | agent, on owner's word | decimal, e.g. 0.06; blank = no tax. One combined rate in v1 |
| payment_check | Payable to ..., mail to ... | agent | printed under "How to pay" |
| payment_zelle | pay@example.com | agent | |
| payment_ach | Bank details on request | agent | default wording avoids printing account numbers |
| payment_note | Please include the invoice number | agent | |
| delivery_mode | draft_for_review | agent, on owner's word | `draft_for_review` / `agent_send` / `handoff` (references/delivery.md) |
| cc_owner_on_email | TRUE | | |
| render_mode | apps_script | | `apps_script` (default) / `html_script` (optional, references/rendering.md) |
| brand_color, logo_file_id | | agent | logo can also be pasted straight into the template Doc |
| invoice_template_doc_id | | engine | Branding/Invoice Template |
| keep_source_docs | FALSE | | TRUE keeps the filled Doc beside each PDF |
| backup_keep_weekly | 12 | | plus the first backup of each year, forever |
| year_end_default | previous | agent, on owner's word | `previous` / `current`: calendar year a year-end pack covers when none is named |
| root_folder_id | | engine | |
| engine_heartbeat / mailer_heartbeat | 2026-12-03T09:00:00-05:00 | engine / mailer | updated about hourly; stale (> 2 h) = that script is not running |

There is no payment-link or card setting in v1. A `payment_link` field is a possible later
add-on (DESIGN.md section 11).

## Clients
`client_id` (C001) | `name` | `billing_address` | `default_terms_days` (blank = setting) | `tax_exempt` (TRUE/FALSE) | `tax_exempt_note` (the owner's note, e.g. "exempt per client") | `notes` | `status` (active/archived) | `created_at`

## Contacts
`contact_id` (P001) | `client_id` | `name` | `email` | `phone` | `role` | `is_primary_recipient` | `cc_by_default` | `status`

Auto-suggest: propose active contacts with `is_primary_recipient` as To and `cc_by_default`
as CC. The mailer only emails addresses that are active contacts of that client (or her
own address), so add a contact before emailing someone new.

## Items (saved line items)
`item_id` (I001) | `name` | `description` | `unit` (hour, month, project, each) | `unit_price` | `taxable` | `income_category` | `status`

Service examples: "Consulting" unit `hour` at 65; "Monthly retainer" unit `month` at 450. Hours go in `quantity` (decimals allowed, e.g. 12.5).

## Invoices
`invoice_id` (agent-made, e.g. `inv-20261203-a7f2`) | `number` (engine) | `client_id` | `estimate_number` | `issue_date` (blank = engine uses today) | `due_date` (blank = engine computes) | `status` | `subtotal` (engine) | `tax_total` (engine) | `total` (engine) | `amount_paid` (engine) | `balance` (engine) | `tax_name` (engine) | `to_emails` | `cc_emails` | `notes_to_client` | `pdf_file_id` (engine) | `pdf_version` (engine) | `sent_at` (mailer/agent) | `delivery_mode` (mailer/agent) | `delivery_ref` (mailer) | `void_reason` (engine) | `created_at` | `updated_at`

Status: `draft` (agent) -> `ready` (engine: numbered, PDF made) -> `drafted` (mailer: email
waiting in agent mailbox) or `handed_off` (agent) -> `sent` (mailer, or agent when the
owner confirms in handoff mode) -> `partial` -> `paid` (engine, from Payments). Any status
without payments -> `void` (engine, via a request). `overdue` is computed, never stored.

## Estimates
`estimate_id` | `number` (engine) | `client_id` | `issue_date` | `expiry_date` | `status` | `subtotal` | `tax_total` | `total` | `tax_name` | `to_emails` | `cc_emails` | `notes_to_client` | `pdf_file_id` | `pdf_version` | `sent_at` | `delivery_mode` | `delivery_ref` | `converted_invoice_number` | `created_at` | `updated_at`

Status: `draft` -> `ready` -> `drafted`/`handed_off` -> `sent` -> `accepted` | `declined` |
`expired` (agent, on owner's word) -> `invoiced` (agent, after conversion).

## Lines (shared by invoices and estimates)
`line_id` | `doc_type` (invoice/estimate) | `doc_id` (the invoice_id/estimate_id, so lines exist before a number is assigned) | `position` | `item_id` | `description` | `quantity` | `unit_price` | `taxable` | `tax_rate` (engine copies the current rate at first finalize; later rate changes never alter old documents) | `line_subtotal` (engine) | `line_tax` (engine) | `income_category`

## Payments
`payment_id` | `invoice_number` | `date` | `amount` | `method` (check/zelle/ach/cash/other) | `reference` (check #, Zelle confirmation) | `notes` | `created_at`

The agent adds the row; the engine updates the invoice's `amount_paid`, `balance` and
`status` on its next run.

## Expenses
`expense_id` | `date` | `vendor` | `category` | `amount` | `tax_paid` | `payment_method` | `client_id` | `receipt_file_id` | `notes` | `created_at`

## Categories
`kind` (income/expense) | `name` | `tax_line_hint` | `status`. Seeded with income categories
Services, Reimbursed Expenses, Other Income, and an expense list modeled on common US
sole-proprietor categories (Advertising & Marketing, Car & Truck, Commissions & Fees,
Contract Labor, Insurance, Interest, Legal & Professional Services, Office Expenses, Rent or
Lease, Repairs & Maintenance, Supplies, Taxes & Licenses, Travel, Meals, Utilities, Phone &
Internet, Software & Subscriptions, Bank & Payment Fees, Education & Training, Home Office,
Other Expenses). **A starting point to review with the owner's tax preparer**: rename, add or
archive (`status = archived`) freely. `tax_line_hint` ships blank; fill it only with the
preparer if a mapping is wanted. The year-end pack lists every active expense category.

## Requests (the agent-to-script queue)
`request_id` | `requested_at` | `requested_by` | `action` | `target_type` | `target_id` | `params_json` | `status` | `result_json` | `result_message` | `processed_at` | `processed_by`

The agent appends one row with `status = pending`; never edits it afterwards. The engine or
mailer sets `working`, then `done` or `error`, and writes the result. Actions:

| action | handled by | target | params_json | result_json |
|---|---|---|---|---|
| `finalize` | engine | invoice/estimate id | `{"expected_total": 1262.50}` (optional; mismatch = error, nothing numbered) | number, totals, due_date, pdf_file_id, pdf_url |
| `rerender` | engine | invoice/estimate id | `{"paid_stamp": true}` optional | pdf_file_id, pdf_url, pdf_version |
| `void` | engine | invoice/estimate id | `{"reason": "..."}` required | pdf_url of the VOID copy |
| `report` | engine | - | `{"report": "pnl", "start": "2026-01-01", "end": "2026-12-31", "basis": "cash", "client_id": "C001"}`; year-end pack: `{"report": "year_end", "year": "2026"}` | sheet_url, pdf_url, summary (year-end adds folder_url, warnings) |
| `backup` | engine | - | `{}` | backup_url |
| `email_draft` | mailer | invoice/estimate id | `{"to": [...], "cc": [...], "subject": "...", "body": "...", "kind": "invoice"}` (kind: invoice / estimate / reminder / receipt; `"attach": false` for no PDF) | draft_id |
| `email_send` | mailer | same | same | message_id. Refused unless sending is switched on (delivery.md) |

## Audit (append-only)
`timestamp` | `actor` (agent name, `engine (...)`, `mailer (...)`, or `human`) | `action` | `entity` | `entity_ref` | `summary` | `before_json` | `after_json`

Never edit or delete Audit rows. The tab has warning-only protection; because the agent's
account is an editor, real protection is the weekly backup plus Drive version history.
