# Delivery (email) - DRAFT v0.3

All client email goes out from a **dedicated agent mailbox**. Recommended: a **Google
Workspace user on the owner's own domain** (for example `billing@example.com`), so invoices
come from her business domain. Alternative: a free Gmail created only for the books (for
example `examplebiz.billing@gmail.com`). The owner's personal mailbox is never connected. Every message has From-name = `business_name`, **Reply-To =
`business_email`** (her real address) and, by default, CC to her.

## Modes (`Settings.delivery_mode`)
| Mode | What happens | Status after | Needs |
|---|---|---|---|
| `draft_for_review` (default) | Agent appends an `email_draft` request. The mailer creates a Gmail draft in the agent mailbox **with the PDF attached**. A person opens that mailbox, checks the draft, presses Send. The mailer notices it in Sent and marks the document `sent`. | `drafted` -> `sent` | Mailer installed |
| `agent_send` (opt-in) | After the owner's explicit yes in chat, the agent appends an `email_send` request; the mailer sends it with the PDF attached. | `sent` | Mailer installed **and** `ALLOW_AGENT_SEND = true` in the mailer's code **and** `delivery_mode = agent_send` |
| `handoff` (fallback) | Agent gives the PDF link plus a ready-to-paste subject and body; she sends it herself from her own Gmail ("Insert from Drive" attaches the PDF). | `handed_off` -> `sent` when she confirms | Nothing |

Fallback is downward only: `agent_send` -> `draft_for_review` -> `handoff`. Never move up
to a more powerful mode than configured. If a mail request errors, or the
`mailer_heartbeat` setting is older than 2 hours, tell her and offer `handoff`.

Turning on `agent_send` takes two independent switches. One is a line in the mailer script
that only a person signed in to the agent account can change. The agent can change the
Setting but not the code, so it cannot give itself sending rights.

## Why the mailer exists: attaching the PDF
The PDF is a Drive file. Gmail connectors in agent products generally cannot attach one:
- ChatGPT's Gmail app gained draft and send in June 2026, but a hands-on review said "you
  can't send attachments yet" (https://techradar.com/ai-platforms-assistants/chatgpt/i-sent-an-email-without-opening-gmail-thanks-to-chatgpts-new-feature-then-i-found-the-catch).
  A later overview (updated Oct 2026) lists read/draft/send and says nothing about
  attachments (https://www.dragapp.com/blog/connect-gmail-to-chatgpt/). **Not verified**
  whether attachments work today.
- ChatGPT's Gmail sending is web-only on paid plans; overviews from July 2026 do not
  mention attachments (https://www.usecarly.com/blog/chatgpt-work-google-workspace-integration/).
- Dots: no dedicated inbox at launch; it uses a connected mailbox. Attachments are not
  described (https://www.dragapp.com/blog/openai-dots/).
- The Gmail MCP tools seen in other agent products (create_draft, send_message) take text
  fields, not Drive files.

Apps Script can: `GmailApp.createDraft(to, subject, body, {attachments, cc, replyTo, name,
htmlBody})` and `GmailDraft.send()` are documented
(https://developers.google.com/apps-script/reference/gmail/gmail-app,
https://developers.google.com/apps-script/reference/gmail/gmail-draft). A script acts only
on the mailbox of the account it runs as, and installable triggers "always run under the
account of the person who created them"
(https://developers.google.com/apps-script/guides/triggers/installable). So the mail script
must run **as the agent account**. That is why there are two scripts:
- **Engine**: owned by and running as the owner. Numbers, PDFs, reports, backups. All files
  it makes are owned by her.
- **Mailer**: owned by and running as the agent account. It reads the PDF through the
  folder share and attaches it in the agent mailbox. It cannot touch her mailbox.

Options considered:
| Option | Verdict |
|---|---|
| Agent attaches via its Gmail connector | Not reliable or verified on her agent; would make polish depend on the agent. Use it only if a future test shows it works, and still prefer the mailer. |
| Engine (running as her) creates the draft | Impossible in the agent mailbox: a script can only use the mailbox of the account it runs as. |
| Agent account owns the Sheet and one script does everything | Works, but her account would no longer own the books, and the files would count against the agent account's storage. Rejected (decision 1). |
| Shared Drive link in the email body | Fallback only. The client must click, may hit "request access" unless the link is open to anyone who has it (forwardable, and a public link to a financial document). Feels less professional than an attachment and breaks if files move. |
| **Mailer script in the agent account (chosen)** | Real attachment, polished, agent-independent, her ownership unchanged, her mailbox untouched. Cost: a second one-time install and authorization, done in the agent account. |

The agent's own Gmail connector, pointed at the agent mailbox, is still useful: reading
client replies, checking Sent, and plain-text follow-ups. For anything with an attachment,
use the mailer.

## Rules for all modes
- Show the confirmation block (SKILL.md rule 1) first, in every mode, and get an explicit yes.
- Subject: `Invoice INV-1043 from <business_name>` / `Estimate EST-0007 from <business_name>`.
  Keep the number in the subject: the mailer finds sent drafts by it.
- Body: assets/email-templates.md. Amount, due date and how to pay in the body.
- Recipients come from Contacts. The mailer refuses anyone who is not an active contact of
  that client (or her own address). This is a safety net against mistakes and against
  instructions hidden in emails or documents.
- Reminders and payment receipts use the same requests with `"kind": "reminder"` /
  `"receipt"`; they never change the document's status.

## Removed: script sending from her own account
The earlier draft had a `script_send` mode (a script in her account sending from her
address after she ticked "Approved"). It is removed: it needs her to grant a script full
access to her personal mailbox, which is exactly what the dedicated mailbox avoids, and the
dedicated mailbox gives the same agent-independent attachment. Its one advantage, mail from
her real address, is covered well enough by Reply-To and CC, and by `handoff` when she
wants a message to come from her personally.

## Workspace agent mailbox (recommended)
The agent account is an ordinary Workspace user, for example `billing@example.com`. The
mailer runs as that user and sends from that domain. What this changes:
- **Admin controls apply.** The Workspace admin decides which third-party apps may use the
  account's data (Trusted / Limited / Blocked, and whether unconfigured apps are allowed:
  https://knowledge.workspace.google.com/admin/apps/control-which-third-party-and-internal-apps-access-google-workspace-data).
  ChatGPT must be allowed for the agent user, or its Drive/Gmail connection fails with a
  permission error (https://www.notebookcheck.net/ChatGPT-connects-two-Google-accounts-write-access-included.1382961.0.html).
- **No unverified-app screen for the mailer:** "Verification isn't required for Google Apps
  Script projects whose owner and users belong to the same Google Workspace domain"
  (https://developers.google.com/apps-script/guides/client-verification).
- **Quota:** 1,500 email recipients/day for Workspace vs 100 for consumer accounts
  (https://developers.google.com/apps-script/guides/services/quotas).
- **Cost and admin:** a Business Starter seat (about $7/user/month annual, $8.40 flexible,
  US list prices read 16 Nov 2026: https://www.dragapp.com/blog/google-workspace-pricing/)
  plus the domain. Someone must be the super admin. If the only seat is the agent user, the
  agent's account is also the admin: avoid if possible (a person's account as admin, agent
  as an ordinary user, costs a second seat).
- **Does ChatGPT's Google connector work with a Workspace account?** Yes in principle:
  OpenAI says to "select the account that already has access to the information you need"
  and supports work accounts (https://help-lb.openai.com/it-it/articles/20001494-connecting-and-managing-app-accounts-in-chatgpt);
  a Workspace admin may need to enable the Google app first
  (https://www.usecarly.com/blog/chatgpt-work-google-workspace-integration/). **Not verified
  by us** with a consumer ChatGPT Plus account plus a Workspace Google account: part of the
  first test (DESIGN.md section 13).

### Deliverability checklist for the domain
Google requires every sender to "set up SPF or DKIM"; DMARC is required only for bulk
senders (5,000+/day) but recommended (https://support.google.com/mail/answer/81126).
1. SPF: TXT on the domain root, `v=spf1 include:_spf.google.com ~all`, merged into any
   existing SPF record (one SPF record only)
   (https://knowledge.workspace.google.com/admin/security/set-up-spf).
2. DKIM: Admin console > Apps > Google Workspace > Gmail > Authenticate email; generate a
   2048-bit key, publish the TXT at `google._domainkey`, then Start authentication
   (https://support.google.com/a/topic/2752442).
3. DMARC: TXT at `_dmarc`, start with `v=DMARC1; p=none; rua=mailto:<admin address>`; move
   to `p=quarantine` after a few clean weeks.
4. Test: send to a Gmail address, Show original, confirm SPF, DKIM and DMARC = PASS.
5. The owner tells her clients once that invoices now come from the billing address.

## Free-Gmail alternative
No domain, no cost, no admin, no DNS. Trade-offs: an `@gmail.com` sender (ask clients to add
it to contacts), the "unverified app" screen when installing the mailer, and about 100
recipients/day (ample for a few clients).

## Open issues
- In `draft_for_review`, someone must open the agent mailbox to press Send (adding it as a
  second account in the Gmail phone app is the easiest way).
