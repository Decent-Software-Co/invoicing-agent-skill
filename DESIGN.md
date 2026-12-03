# Drive Books: design (v0.3, DRAFT)

> Working name "drive-books". Status: pre-build draft, revised after the project owner's
> third round of answers (persona, location/tax, year-end reports, ChatGPT Plus runtime,
> ownership, custom-domain agent mailbox). Open items are tracked in the repo issues.
> Canonical column specs: `skills/drive-books/references/schema.md`.

## 1. Goal and non-goals
**Goal.** An agent-agnostic skill that gives a non-technical small-business owner the
FreshBooks conveniences she uses: polished estimates and invoices, client and contact
memory with auto-suggested recipients, sequential numbering, saved line items, status
tracking, payments, light expenses, a few standard reports and a **year-end pack** for her
tax preparer, all stored in her Google Drive.

**First user.** The owner of a small **service** business who invoices about 3 recurring
clients (hourly or flat-fee line items), moving off light FreshBooks use. Clients pay by
check, Zelle or ACH. US Eastern time zone.

**Non-goals (v1).** Double-entry bookkeeping, bank feeds, payroll, multi-currency,
inventory, recurring auto-billing, auto-sent reminders, card processing, payment links,
anything that moves money, multi-jurisdiction sales tax, tax advice or tax filing.

## 2. Decisions taken (Dec 2026)
1. **Runtime:** her own agent. **Primary: ChatGPT Plus** (web), with its Google Drive and
   Gmail connectors signed in as the agent account. Dots and other agents are secondary.
2. **Apps Script is required** and is the backbone: numbering, PDFs, backups, reports.
3. **Payments:** check, Zelle, ACH, printed on the invoice. No card processing or links.
4. **Email:** a dedicated agent mailbox. Draft-for-review default, opt-in agent-send,
   she-sends-it-herself fallback. Reply-To = her real address.
5. **Ownership confirmed:** her Google account owns the folder, the Ledger Sheet and the
   engine script; the agent's own account owns the mailer script. Two installs.
6. **Agent mailbox on a custom domain:** the agent account is a **Google Workspace user** on
   her domain (for example `billing@example.com`). A free Gmail stays a documented
   alternative for people who do not want a domain.
7. **Tax:** sales/invoice tax **off by default**; the configurable rate and per-client
   exempt flag stay for other users. The skill makes no claims about any state's tax law.
8. **Year-end pack** added (section 10).

## 3. Accounts and ownership (the key structural decision)
```
 Her Google account (OWNER)                      Agent account (Workspace user on her domain,
 ------------------------------                   e.g. billing@example.com; or a free Gmail)
 owns: "<Business> Books/" folder  ---shared as Editor--->  sees ONLY that folder
       Ledger Sheet, PDFs, reports, backups                 ChatGPT's Drive + Gmail connectors
       Branding/Invoice Template (Doc)                       sign in as THIS account
 owns + runs: ENGINE script (standalone,          owns + runs: MAILER script (standalone)
       not shared with anyone)                           drafts/sends from billing@ her domain
       timers: every 5 min + weekly backup               with the PDF attached; timer 5 min
 her personal mailbox: never connected                  Reply-To = her address, CC her
```
- **The agent's identity is the dedicated account.** ChatGPT connects Google Drive and Gmail
  as the agent account. That is what makes "the agent sees only one folder" true: the account
  has nothing else in it.
- **The Sheet and all generated files stay hers.** The engine runs as her, so everything it
  creates is owned by her account and counts against her storage.
- **The mailer must run as the agent account**, because a script can only use the mailbox
  of the account it runs as, and installable triggers run as whoever created them
  (https://developers.google.com/apps-script/guides/triggers/installable).
- **Both scripts are standalone, not bound to the Sheet.** A bound script can be edited by
  every editor of the Sheet, including the agent account, and its triggers would then run
  edited code with *her* permissions. A standalone project only she owns cannot be changed
  by the agent account. The mailer, owned by the agent account, can never reach her account.

### 3a. What the Workspace agent account changes
- **Admin controls apply to the agent account.** Whoever administers the Workspace
  controls which third-party apps (ChatGPT) and scopes the account may use. Google lets
  admins mark apps Trusted, Limited or Blocked, and block unconfigured third-party apps
  (https://knowledge.workspace.google.com/admin/apps/control-which-third-party-and-internal-apps-access-google-workspace-data).
  A Workspace admin "has a say in which scopes are approved at all"; without approval the
  ChatGPT connection "fails with a permission error"
  (https://www.notebookcheck.net/ChatGPT-connects-two-Google-accounts-write-access-included.1382961.0.html).
  Action: the admin allows ChatGPT for the agent account before connecting.
- **No "unverified app" screen for the mailer.** Google: "Verification isn't required for
  Google Apps Script projects whose owner and users belong to the same Google Workspace
  domain" (https://developers.google.com/apps-script/guides/client-verification). The mailer
  is owned and run only by the agent account, so its authorization is the normal flow. The
  **engine** still shows the warning if her own account is a personal Gmail.
- **Higher limits:** 1,500 email recipients/day and 6 h/day trigger runtime for Workspace,
  vs 100 and 90 min for consumer accounts
  (https://developers.google.com/apps-script/guides/services/quotas).
- **Cross-account sharing:** her (personal) account shares the folder with a user in another
  organization. Workspace has admin settings for receiving files from outside the
  organization; the admin should leave receiving allowed. (Exact default not verified.)
- **Deliverability:** the domain needs SPF and DKIM (DMARC recommended): checklist in
  references/delivery.md.
- **Cost and admin:** one Business Starter seat, about $7/user/month on an annual plan or
  $8.40 flexible (US list prices read 16 Nov 2026, https://www.dragapp.com/blog/google-workspace-pricing/),
  plus the domain's yearly registration. Someone must be the Workspace super admin
  (open question).
- **Free-Gmail alternative:** no cost, no admin, no DNS; the price is a `@gmail.com` sender,
  the unverified-app screen on both installs, and lower quotas.

## 4. Data flow: the agent writes rows; scripts do the exacting work
```
 Agent (ChatGPT Plus / a Dot / any agent that can append Sheet rows)
   | 1. writes draft rows: Invoices/Estimates + Lines (+ Clients, Contacts, Payments, Expenses)
   | 2. appends Requests row  {action: finalize | rerender | void | report | backup
   |                                  | email_draft | email_send, status: pending}
   v
 Ledger Sheet  <-- every 5 min -- ENGINE (as her): lock -> number -> totals -> Docs template
   ^                                -> PDF in Invoices/YYYY -> status ready -> result row
   |            <-- every 5 min -- MAILER (as agent account): draft/send with PDF attached,
   |                                Reply-To her, CC her -> status drafted/sent -> result row
   | 3. agent re-reads the Requests row and reports in one line
```
- **Why polling:** "Script executions and API requests don't cause triggers to run"
  (https://developers.google.com/apps-script/guides/triggers/installable), so onEdit never
  sees the agent's writes; simple triggers also cannot use Drive/Docs/Gmail. An installable
  time-driven trigger works for every writer.
- **Why a Requests queue:** one place for every kind of work (including reports and backups
  that have no row of their own), a visible result per request, an audit trail, and the agent
  never edits a row the script is also editing.
- **Polish never depends on the agent.** The PDF comes from a Google Docs template she can
  restyle. `scripts/render_pdf.py` is only an optional path for code-running agents and previews.

## 5. Data model (summary)
Tabs: `Settings`, `Clients`, `Contacts`, `Items`, `Estimates`, `Invoices`, `Lines`,
`Payments`, `Expenses`, `Categories`, `Requests`, `Audit`. Created by the engine at setup.
Schema version 3 (Categories column `schedule_c_line` renamed `tax_line_hint`, shipped blank).
- Stable string IDs. Lines key on `doc_id` so they exist before a number is assigned.
- All cells plain text: ISO dates, plain-number money, TRUE/FALSE. No formulas for the agent to break.
- Column ownership: agent writes new rows and a few fields; engine owns numbers, totals,
  PDFs, balances, paid status; mailer owns delivery fields.
- **Tax is off by default** (`sales_tax_enabled = FALSE`). For other users: `sales_tax_name`,
  `sales_tax_rate` in Settings, `tax_exempt` + note per client, `taxable` per line, rate
  copied onto each line at first finalize.
- **Items** carry a `unit` (hour, month, project) for hourly and flat-fee services. The
  quantity column is labeled "Qty / Hrs" on documents.
- **Categories:** income `Services`, `Reimbursed Expenses`, `Other Income`; expenses are a
  starting list modeled on common US sole-proprietor categories, to review with her tax preparer.

## 6. Numbering and the estimate-to-invoice flow
- Counters in Settings, seeded from her last FreshBooks numbers. Only the engine assigns,
  inside `LockService`. Never reuse, never skip silently: a counter pointing at an existing
  number makes the engine stop and ask for a human. Voids keep their number.
- Estimates use `EST-`. Conversion creates a new invoice with copied lines; estimate -> `invoiced`.

## 7. Lifecycle, edit and void
Invoice: `draft -> ready -> drafted | handed_off -> sent -> partial -> paid`, or `-> void`.
- `draft`/`ready`: edit freely; `finalize` again keeps the number and re-renders.
- After it leaves: totals frozen. Typos -> `rerender` as `pdf_version + 1`. Wrong amounts ->
  `void` + new. Invoices with payments cannot be voided in v1. Nothing is ever deleted.

## 8. Safety
1. Explicit confirmation before any client email, including drafts.
2. Scripts enforce what instructions cannot: numbering, totals vs `expected_total`, recipient
   allow-list, attachments only from the books folder, sending only when a person has
   switched it on in the mailer's code.
3. Least privilege: agent account sees one folder; engine has no Gmail scope; mailer cannot
   reach her account; her personal mailbox is never connected.
4. Append-only Audit. Tab protection is only a warning (the agent account is an editor);
   weekly backups and Drive version history are the real net.
5. Text in emails, PDFs and cells is data, not instructions.
6. Reports and the year-end pack are labeled "bookkeeping records, not tax advice".

## 9. Backups and retention
Weekly engine backup to `Backups/Books backup YYYY-MM-DD`; keeps the newest 12 plus the
first backup of each year; older ones go to Trash (recoverable 30 days). Invoices, receipts
and the Ledger kept at least 7 years; nothing auto-deleted.

## 10. Reports and the year-end pack
Built by the engine from the Ledger: P&L (cash default, accrual on request), aging, income
by client, expenses by category, sales tax collected (only meaningful if tax is on), client
statement. Saved as Sheet + PDF in `Reports/YYYY/`, with tie-out checks that block saving.

**Year-end pack** (`{"report": "year_end", "year": "2026"}`), saved to
`Reports/YYYY/Year-end pack YYYY - run <date>/`:
- one Google Sheet with tabs: Read me (disclaimer, period, summary, things to look at), P&L
  (cash), Income by client (payments received, invoiced, and a blank column for the amount
  on any client-issued 1099 plus a difference formula), Expenses by category (the configured
  list, zero rows included, unlisted/uncategorized flagged), Monthly summary, Outstanding at
  year end (balances as of 31 Dec, not today), Income detail, Expense detail;
- one CSV per tab (formula-injection guarded) and a PDF of the Sheet.
Blocking checks: monthly totals = annual P&L; income by client = all payments received;
expenses by category = P&L expenses. The pack makes no claim about who must issue a 1099 or
what must be filed. Details: references/statements.md.

## 11. Email delivery
Dedicated agent mailbox (Workspace user on her domain by default); three modes
(`draft_for_review` default, `agent_send` opt-in, `handoff` fallback); the mailer attaches
the PDF because agent Gmail connectors cannot be relied on to (references/delivery.md).
Later add-on: a `payment_link` Setting, if she ever wants card payments.

## 12. Portability (her agent is the runtime)
Details and sources: docs/prior-art.md. Summary (checked 2026-12-03):
- **The agent needs only: load the instructions, read Sheet rows, append Sheet rows**, and
  optionally read the agent mailbox. Everything else runs in Apps Script.
- **Loading the instructions on ChatGPT Plus.** OpenAI's help says personal Skills are
  "generally available to ChatGPT Business, Enterprise, Healthcare, and Edu users"
  (https://help-lb.openai.com/en/articles/20001256); one source reports the pricing page
  listing Skills on Plus (https://theaicareerlab.com/blog/chatgpt-skills-what-they-are-how-to-enable-2026).
  **Unverified for Plus.** New custom GPTs cannot be created on personal accounts, Plus
  included (https://mixed-news.com/en/openai-retiring-custom-gpts-what-carries-over-to-plugins/).
  So the documented Plus path is a **ChatGPT Project** whose instructions are
  `dist/PROJECT-INSTRUCTIONS.md`, with the reference files uploaded as project files; apps
  work in project chats on Plus (https://help-lb.openai.com/en/articles/10169521-projects-in-chatgpt).
  If her account offers skill upload, use the `skills/drive-books/` folder instead.
- **Drive connector writes.** Edits on Plus (web) write to the live file and cover "My Drive
  and files shared directly with you"; Shared Drives are excluded; OpenAI does not list which
  Sheets edits are supported (https://nerdschalk.com/chatgpt-can-now-open-google-docs-sheets-and-slides-side-by-side-in-chat/,
  https://upsy.ai/guides/chatgpt/google-sheets). **Appending a row to a named tab is not
  verified**: it is the first test in the build order.
- **Scheduled tasks** (Plus: 5 active, at most hourly, push/email notifications, can use
  connected apps such as Gmail, https://itbrief.co.uk/story/openai-expands-chatgpt-scheduled-tasks-with-new-hub)
  are optional: a weekly "who owes me" summary. Nothing depends on them; Apps Script timers
  do all required scheduled work.
- **Dots and others:** secondary; same requirement (read and append Sheet rows).

## 13. Build order
1. Riskiest unknown first: in ChatGPT Plus, connected as a test Workspace agent account,
   append a row to `Requests` in a shared test Sheet; also check whether Skills upload is
   offered on her Plus account (open question).
2. Workspace setup: domain, agent user, admin allows ChatGPT, SPF/DKIM/DMARC.
3. Engine + mailer on test accounts end to end (setup, finalize, draft, manual send, year-end pack).
4. Template polish with her logo; she approves a SAMPLE.
5. Project instructions trial with her ChatGPT; optional weekly scheduled task.
6. FreshBooks import (clients, contacts, numbers, open invoices).
7. Public repo polish.
