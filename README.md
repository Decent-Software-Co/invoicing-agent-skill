# Drive Books: an invoicing skill for AI assistants, stored entirely in Google Drive

> **Status: early draft (v0.0.3).** The design and code are written and unit-tested, but
> the Apps Script engine and mailer have **not yet been run on real Google accounts**. See
> [What is verified](#what-is-verified) before you rely on it.

Drive Books gives an AI assistant FreshBooks-style invoicing and light bookkeeping with no
accounting subscription. Your data lives in your own Google Drive as ordinary files: one
Google Sheet (the *Ledger*) and folders of PDFs.

It is aimed at freelancers and small service businesses with a handful of clients who bill
hourly or by flat fee, want nice-looking estimates and invoices, and already use Google
Drive.

## What it does

- Clients and contacts that the assistant remembers and suggests when you invoice.
- Estimates and invoices with sequential numbers, saved line items, and polished PDFs from a
  Google Docs template you can restyle.
- Payments and expenses, with balances kept in step automatically.
- Reports on request, saved to Drive: profit and loss, invoice aging, income by client,
  expenses by category, and a **year-end pack** (Sheet, one CSV per tab, and a PDF) for a tax
  preparer.
- Email delivery of the PDF as a draft for review (default), sent by the assistant
  (opt-in), or handed back to you to send yourself.
- Payment instructions (check, Zelle, ACH) printed on each invoice.

**Not goals:** card processing or payment links, double-entry accounting, tax advice. Tax on
invoices is off by default and configurable. Reports are bookkeeping records, not tax advice.

## How it works

```
 you  <->  your AI assistant  --(own Google account, sees one shared folder)-->  Ledger Sheet
                                                                                   |
        engine script (runs as you)  <-- Requests tab --  assistant writes a request row
        numbers, totals, PDFs, reports, backups
        mailer script (runs as the assistant's account)  -> Gmail draft/send with PDF attached
```

- The assistant only **writes rows and requests, then reads results**. It never assigns
  invoice numbers or writes totals, so a polished, correct invoice does not depend on any
  particular assistant's PDF or arithmetic abilities.
- Two small Google Apps Scripts do the exacting work: the **engine** (owned by you) and the
  **mailer** (owned by the assistant's dedicated account, because a script can only use the
  mailbox of the account it runs as).
- The assistant gets its **own Google account** (ideally `billing@yourdomain` on Google
  Workspace, or a free Gmail) and can see only the shared books folder, never your personal
  Drive or mailbox.
- Safety rules enforced in code: totals are checked against the assistant's preview, sent
  documents are frozen (void and reissue), nothing is deleted, every change is audit-logged,
  the Sheet is backed up weekly, and the mailer only emails saved contacts of that client.

Full design: [DESIGN.md](DESIGN.md).

## Repository layout

| Path | What it is |
|---|---|
| `skills/drive-books/` | The skill (Agent Skills format): `SKILL.md`, `references/`, `assets/`, optional `scripts/render_pdf.py` |
| `apps-script/engine/` | Apps Script that runs as the owner: numbering, PDFs, reports, backups |
| `apps-script/mailer/` | Apps Script that runs as the assistant's account: drafts and sends with the PDF attached |
| `dist/PROJECT-INSTRUCTIONS.md` | One pasteable file for assistants that cannot load a skill folder (for example a ChatGPT Project) |
| `docs/install-guide.md` | Plain-language setup guide |
| `docs/prior-art.md` | Related projects and what each assistant can and cannot do |
| `examples/` | Sample invoice JSON and PDF |
| `tests/` | `node --test tests/apps-script.test.js` |

## Getting started

1. Read [docs/install-guide.md](docs/install-guide.md). It covers creating the assistant's
   account, email authentication (SPF, DKIM, DMARC) for your domain, installing the two
   scripts, and connecting your assistant.
2. Give your assistant the skill: upload `skills/drive-books/` if your assistant supports
   skills, otherwise paste [dist/PROJECT-INSTRUCTIONS.md](dist/PROJECT-INSTRUCTIONS.md)
   into a ChatGPT Project's instructions.
3. Say "set up my books".

Developers: run the tests with `node --test tests/apps-script.test.js` (Node 20+).

## Assistant compatibility

The only hard requirement is that the assistant can **read and append rows in a Google Sheet
shared with its account**.

| Assistant | Status |
|---|---|
| ChatGPT Plus (web), Google Drive connector signed in as a Workspace user | Read and append to a shared Sheet **verified** on 2026-12-03; skill upload available on the tested account |
| ChatGPT Dots | Reported, not tested |
| Claude and other SKILL.md-aware agents | Not tested for this skill |

## What is verified

- Verified by unit tests (32 passing): totals and rounding, numbering, payment
  reconciliation, all reports and the year-end pack, CSV export, request validation, the
  mailer's recipient check.
- Verified by hand: a ChatGPT Plus account could find a Sheet shared with a Google Workspace
  agent user, read its headers, and append a row without altering existing rows.
- **Not yet verified:** the Apps Script engine and mailer on real accounts (Google Docs
  template building and filling is the riskiest part), PDF attachment through the mailer,
  email deliverability from a custom domain, and whether every assistant's Drive connector
  can write to every Sheet layout.

## Contributing

Issues and pull requests are welcome while the project is in draft. Please do not include
real client data in issues or examples.

## License

[MIT](LICENSE). Made by Decent Software Co.
