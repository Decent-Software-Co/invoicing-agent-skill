# Workflows - DRAFT v0.3

Pattern for everything: **agent writes rows -> agent appends a Request -> engine/mailer does
the work -> agent reads the result and reports in one line.** The agent never assigns
numbers, never writes totals or balances, never makes the invoice PDF itself.

IDs the agent creates: short and unique, e.g. `inv-20261203-a7f2`, `ln-20261203-a7f2-1`,
`req-20261203-0915-k3`. Timestamps ISO with the Settings timezone offset (default US Eastern).

## Setup (after the install guide has been followed)
Goal: about 15 minutes of conversation; she never edits the spreadsheet.
1. Find the Ledger (`Books - *` in the folder shared with you). If you cannot see it, the
   engine is not installed or the folder is not shared with your account: point her to
   docs/install-guide.md and stop.
2. Check `engine_heartbeat` (and `mailer_heartbeat`) in Settings are recent.
3. Ask address, phone (optional), her name for signing emails. Write Settings.
4. How clients pay: check (payable to, mailing address), Zelle (email/phone), ACH (default
   wording "Bank details on request"). Write `payment_check`, `payment_zelle`,
   `payment_ach`, `payment_note`. No card processing or payment links in v1.
5. Tax: leave `sales_tax_enabled = FALSE` (the default). Do not raise tax unless she does.
   If she says she charges tax on invoices, record the rate she gives and any client she
   says is exempt (`tax_exempt = TRUE` with her note). Never suggest a rate or a rule; if
   she is unsure, say that is a question for her tax preparer and leave it off.
6. Last FreshBooks invoice and estimate numbers -> `invoice_next_number` /
   `estimate_next_number` = last + 1, and the prefixes she used.
7. Branding: offer to set `brand_color`; tell her she can paste her logo into
   Branding/Invoice Template in Google Docs (or upload it to Branding/ and you set `logo_file_id`).
8. Clients and contacts: add her ~3 clients by conversation (or from a FreshBooks CSV), each
   with who gets invoices (To) and who is copied (CC).
9. Items: "What do you usually bill for?" Save 3-10 items with a `unit` (hour, month,
   project) and price, e.g. "Consulting", hour, 65; "Monthly retainer", month, 450.
   Then show the default expense categories briefly, say they are a starting point to review
   with her tax preparer, and archive or add categories only on her word.
10. Delivery: explain `draft_for_review` (default) and `handoff`; set `delivery_mode`.
11. Make a **SAMPLE**: a draft invoice to a client named "SAMPLE - do not send", finalize it,
    show her the PDF, adjust template/settings until she likes it, then void it with reason
    "setup sample".
12. Request a `backup` so she sees the Backups folder work.

## New invoice
1. Identify the client (fuzzy match; confirm if more than one). New client -> add Clients +
   Contacts rows first.
2. Suggest recipients from Contacts. Confirm once.
3. Lines: offer last invoice's lines and saved Items. Description, quantity, unit price,
   taxable. Offer to save new items.
4. Show a summary with **your preview** of subtotal, tax (only if `sales_tax_enabled` and
   the client is not exempt) and total, plus due date (issue + client terms or default).
   Get "looks good".
5. Write the Invoices row (`status = draft`, number blank, totals blank, `to_emails`,
   `cc_emails`, `notes_to_client`) and Lines rows (`doc_type = invoice`, `doc_id`, `position`).
   Audit row.
6. Append Request `finalize` with `expected_total` = your preview total.
7. Wait a few minutes, re-read the Request. `done` -> "INV-1043 for Sample Client,
   $1,262.50, due Jan 1. PDF: <link>". `error` "Total mismatch" -> re-read the lines, fix your preview or
   the lines with her, request again.
8. Delivery: references/delivery.md, with the confirmation in SKILL.md rule 1.

## Estimates and conversion
- Same flow with the Estimates tab, `doc_type = estimate`, `expiry_date`.
- "She accepted": set estimate `status = accepted`.
- "Turn it into an invoice": write a new Invoices row (`estimate_number` = EST number) and
  copy the lines (re-check prices if older than 60 days), finalize it, then set the estimate
  `status = invoiced` and `converted_invoice_number` once the engine has numbered the invoice.
- Deposits / partial conversion: v2 unless she asks.

## Edit and void
| Situation | What to do |
|---|---|
| `draft` | Edit rows freely, then finalize |
| `ready` (numbered, not emailed) | Edit lines, then `finalize` again: same number, new PDF version, totals recomputed |
| Emailed/handed off; typo in notes or address only | Fix that field, request `rerender` (same number, `pdf_version + 1`); tell her the client has the old copy; offer to resend |
| Emailed; wrong amount, lines or client | Request `void` with a reason, then create a new invoice; offer a short "please disregard INV-x" note |
| Has payments | Cannot void in v1. Ask her (refunds/credits are v2) |
| `paid` | Read-only. `rerender` with `{"paid_stamp": true}` makes a PAID copy if she wants one |

The engine refuses to rerender if the lines no longer add up to the recorded total, so
amounts cannot drift after an invoice has gone out.

## Record payment
1. Find the invoice (number, or client + amount). If the amount exceeds the balance, ask.
2. Append a Payments row (method check/zelle/ach/cash/other, reference such as check number).
3. The engine updates `amount_paid`, `balance` and `status` (partial/paid) on its next run.
   Tell her it is recorded; confirm the new balance once updated.
4. Offer a thank-you email (`email_draft` with `"kind": "receipt"`, `"attach": false`).

## Record expense
Date, vendor, amount, category (suggest the category used last time for that vendor).
Receipt photo/PDF -> `Receipts/YYYY/YYYY-MM-DD - Vendor - Amount.pdf` if you can upload
files (the file will be owned by the agent account; that is acceptable for receipts).

## Who owes me / reminders
Request an `aging` report, or read balances directly for a quick answer. For overdue
invoices offer a reminder (friendly 1-14 days, firmer 15-45, suggest a phone call after),
sent as `email_draft` with `"kind": "reminder"`. Never send without her yes.

## Reports
references/statements.md: append a `report` request, wait, give her the links and 3-5 numbers.

## Year-end pack
1. Confirm the year ("the 2026 pack, January to December?"). Before running, offer to
   check for expenses with no category and payments not matched to an invoice.
2. Append `report` with `{"report": "year_end", "year": "2026"}`.
3. `done` -> folder link, income, expenses, net, open invoices at year end, warnings in plain
   words, and: "This is your bookkeeping record for your tax preparer, not tax advice."
   `error` "does not tie out" -> explain which check failed and offer to find the record.
4. If she gets a 1099 or similar form from a client, she (or you, on her word) types the
   amount into the "Income by client" tab of that year's pack; the difference column fills
   in. Do not say whether a client should have sent one.
5. Offer to share the year's Reports folder with her tax preparer (view only) if she gives
   the address. Sharing is her decision.

## Weekly reminder (optional, ChatGPT scheduled task)
If she wants it, create a weekly task inside the books project: read Invoices, list unpaid
and overdue invoices with balances and days overdue, and suggest reminders. The task must
not write rows, create requests or send email; it only reports. She acts in a normal chat.
