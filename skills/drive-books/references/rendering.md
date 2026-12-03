# Rendering invoices and estimates to PDF - DRAFT v0.3

**Rule: the invoice of record is made by the Apps Script engine, never by the agent.**
A polished invoice must not depend on whether the agent can run code, copy Docs or export
PDFs. The agent only writes rows and asks for a PDF.

## Default: `apps_script` (required)
1. Agent writes the Invoices (or Estimates) row with `status = draft` and its Lines rows
   keyed by `doc_id`.
2. Agent appends a Requests row: `action = finalize`, `target_type = invoice`,
   `target_id = <invoice_id>`, `params_json = {"expected_total": <the total you showed the owner>}`.
3. Within about 5 minutes the engine: assigns the number (under a lock), computes every
   line and total, copies `Branding/Invoice Template` (a Google Doc), fills the
   `{{placeholders}}`, adds one table row per line, exports a PDF to
   `Invoices/YYYY/INV-1043 - Client - YYYY-MM-DD.pdf`, and sets `status = ready`.
4. Agent re-reads the Requests row. `done` -> show number, total and `pdf_url`.
   `error` -> read `result_message` aloud in plain words; nothing was sent.

While waiting, tell the owner it takes a few minutes; check again rather than looping fast.
If the request is still `pending` after 15 minutes, check `engine_heartbeat` in Settings:
if it is stale, the engine's timer is off (install guide, part 2).

### Why polling, and not "on edit"
The agent writes through the Sheets API (via its connector). Google: "Script executions
and API requests don't cause triggers to run"
(https://developers.google.com/apps-script/guides/triggers/installable). So an onEdit
trigger, simple or installable, would not fire for the agent's writes. Simple triggers also
"can't access services that require authorization" such as Drive, Docs or Gmail
(https://developers.google.com/apps-script/guides/triggers). An installable
**time-driven** trigger runs as the owner with her authorization and sees every row,
whoever wrote it. Every 5 minutes is the default: about 288 short runs a day, well inside
the consumer limit of 90 minutes of trigger runtime per day
(https://developers.google.com/apps-script/guides/services/quotas). One-minute polling is
possible but uses far more of that budget.

### The template
`Branding/Invoice Template` is an ordinary Google Doc created by setup: logo and business
details top left, title/number/dates top right, Bill To, a line-item table, totals,
notes, "How to pay" (check / Zelle / ACH from Settings), footer. She can restyle it in
Google Docs. Placeholders: `{{logo}} {{business_name}} {{business_address}}
{{business_email}} {{business_phone}} {{tax_id}} {{doc_title}} {{stamp}} {{number}}
{{issue_date}} {{due_label}} {{due_date}} {{client_name}} {{client_address}}
{{line.description}} {{line.quantity}} {{line.rate}} {{line.amount}} {{subtotal}}
{{tax_label}} {{tax_amount}} {{paid_label}} {{paid_amount}} {{total_label}}
{{balance_due}} {{notes_to_client}} {{payment_heading}} {{payment_instructions}}
{{footer_note}}`. The tax row disappears when there is no tax; the paid row when nothing is paid.
Multi-line fields (addresses, payment instructions, notes) must sit alone in their paragraph.

## Optional: `html_script` (`scripts/render_pdf.py`)
Kept, but demoted. It renders `assets/invoice.html` with WeasyPrint and is useful for
(a) quick local previews while designing, and (b) other users of this public skill whose
agent runs code and who explicitly set `render_mode = html_script`. It is **not used in
the owner's setup**: her agent is ChatGPT Plus, its ability to upload a generated file into
Drive is unverified, and a file the agent uploads would be owned by the agent account. It
recomputes totals the same way as the engine and aborts on a mismatch. If the Docs template
and `invoice.html` diverge, the Docs template wins.

## Removed
- `docs_template` done by the agent (copy Doc, replace text, add rows, export): the engine
  does this now, so agent connector gaps no longer matter.
- `sheet_view` (`Invoice View` tab plus "File > Download"): no longer needed as a lowest
  common denominator, since the engine is required.
