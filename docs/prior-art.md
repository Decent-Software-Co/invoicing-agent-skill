# Prior art and platform notes (checked 2026-12-02, updated 2026-12-03 for ChatGPT Plus and Workspace)

## Existing skills
| Project | What it covers | Borrow | Caveat |
|---|---|---|---|
| superlowburn/skill-invoice-billing (https://skills.sh/superlowburn/skill-invoice-billing/invoice-billing) | Conversational invoice generation, tax, reminder drafts | Required-fields checklist, sensible defaults (INV-001, Net 30), tax only if applicable, invoice + reminder in one flow | No storage, PDF, or email approach visible; license not shown |
| openaccountant/skills (https://github.com/openaccountant/skills) | 44 finance skills incl. profit-loss, invoice-aging, client-profitability, sales-tax-nexus, tax-prep (Schedule C) | Report vocabulary, Schedule C category mapping, repo hygiene (CONTRIBUTING, SECURITY, CODE_OF_CONDUCT); MIT | Works from CSV/DB; no invoicing or Drive store |
| theagentledger financial-tracker (https://skills.sh/theagentledger/agent-skills/financial-tracker) | Plain-text income/expense tracking, monthly P&L, cash-flow flags | Idea: plain files as the ledger, one-paste setup | CC-BY-NC-4.0: do not copy text into an MIT/Apache repo |
| claude-office-skills invoice-organizer (https://www.skills.sh/claude-office-skills/skills/invoice-organizer; full SKILL.md variant: https://raw.githubusercontent.com/davepoon/buildwithclaude/HEAD/plugins/all-skills/skills/invoice-organizer/SKILL.md) | Organizing incoming invoices/receipts | File naming "YYYY-MM-DD Vendor - Invoice - Product.pdf", Year/Category/Vendor folders, CSV columns | Incoming bills only, not outgoing invoicing |
None combines outgoing invoices + client/contact memory + a Drive-only ledger + pluggable delivery. That gap is this project.

## Skill format
- Agent Skills spec (https://agentskills.io/specification): `SKILL.md` with `name` (<=64, lowercase/hyphen, matches dir) and `description` (<=1024); optional `license`, `compatibility`, `metadata`, `allowed-tools`; `scripts/ references/ assets/`; SKILL.md < 500 lines; references one level deep.
- OpenAI (https://learn.chatgpt.com/docs/build-skills): ChatGPT and Codex use SKILL.md directories "on the open agent skills standard". Standalone skills in the ChatGPT desktop app, plugin-bundled skills in Chat/Work on web/desktop/mobile; optional `agents/openai.yaml`; "prefer plugins" for distribution; "prefer instructions over scripts unless you need deterministic behavior". Dots not mentioned on that page.
- Grok (https://grok.com/news/grok-skills): consumer Grok has "Skills" (create by conversation, upload a file, or write one) on grok.com/iOS/Android; file format not stated, SKILL.md compatibility unverified. Not the owner's runtime, so not a design input.

## ChatGPT Plus as the runtime (re-checked 2026-12-03)
OpenAI's help center refused automated fetches (help.openai.com returned errors; one mirror,
help-lb.openai.com, worked for some pages). Claims below are marked by source quality.

| Question | Finding | Status |
|---|---|---|
| Can Plus load a SKILL.md folder as a skill? | OpenAI help: "Personal Skills are generally available to ChatGPT Business, Enterprise, Healthcare, and Edu users"; ZIP upload needs "upload permission or access as an eligible workspace owner or administrator" (https://help-lb.openai.com/en/articles/20001256). A secondary source says the pricing page now lists Skills on Free/Go/Plus/Pro while the help article "still names only the workplace plans" (https://theaicareerlab.com/blog/chatgpt-skills-what-they-are-how-to-enable-2026, reviewed 2 Dec 2026). Another: "Plus, Pro, Go and Free aren't on the list for creating your own skills" (https://www.firecrawl.dev/blog/chatgpt-skills, 30 Oct 2026). Skills bundled in plugins reach Chat on web/desktop/mobile (https://learn.chatgpt.com/docs/build-skills). | **Unverified for Plus; sources conflict.** Check her account. |
| Custom GPT as fallback? | "New GPT creation and publishing are not available on personal accounts, including Free, Go, Plus and Pro"; existing GPTs keep working for now; plugins are the replacement (https://mixed-news.com/en/openai-retiring-custom-gpts-what-carries-over-to-plugins/, https://theaihat.com/custom-gpt-retirement/). Instructions cap reported at 8,000 characters (https://fast.io/resources/custom-gpt-token-limit.md, unofficial). | **Not available for new setups on Plus.** |
| Project instructions as fallback? | Projects: instructions override global custom instructions; Plus 25 files per project; "Apps in projects are available on ChatGPT Free, Go, Plus, Pro ..."; "You can use connected apps in project chats"; Drive app "does not support sync when added within a project" (https://help-lb.openai.com/en/articles/10169521-projects-in-chatgpt). No published instruction length limit found. | **Chosen fallback** (`dist/PROJECT-INSTRUCTIONS.md`, kept under 8,000 chars). |
| Drive connector: edit Sheets, append rows? | Drive edit actions rolled out to Plus, Pro, Business, Enterprise, Edu on the web from 13 Aug 2026; "My Drive and files shared directly with you", not Shared Drives; mobile later (https://nerdschalk.com/chatgpt-can-now-open-google-docs-sheets-and-slides-side-by-side-in-chat/). Since 15 Jun 2026 Drive actions include create/update/copy, and "Docs, Sheets, and Slides each got their own read-write scopes" (https://www.usecarly.com/blog/chatgpt-work-google-workspace-integration/). "OpenAI says some Drive editing features aren't in ChatGPT yet, and doesn't list which Sheets edits the app makes" (https://upsy.ai/guides/chatgpt/google-sheets, 30 Nov 2026). | **Appending a row to a named tab not verified.** First build step. Whether files inside a folder shared with the agent count as "shared directly" is also unverified. |
| Works with a Google Workspace account? | OpenAI: connect "the account that already has access to the information you need"; some apps support several accounts (https://help-lb.openai.com/it-it/articles/20001494-connecting-and-managing-app-accounts-in-chatgpt). Multiple Google accounts for Gmail/Calendar/Contacts on supported Plus, Pro, Business, Enterprise since late Aug 2026; "the Google Workspace administrator also has a say in which scopes are approved"; without approval "the connection fails with a permission error" (https://www.notebookcheck.net/ChatGPT-connects-two-Google-accounts-write-access-included.1382961.0.html). "In a Workspace org an admin may need to enable the Google app" (usecarly, above). | **Expected to work with admin approval; not tested** with consumer Plus + Workspace Google user. |
| Gmail connector | Read, search, draft, send; sending web-only on paid plans (usecarly, above). Attachments: not mentioned in current overviews; June 2026 review said none. | Design does not rely on it (mailer attaches). |
| Scheduled tasks | Plus, Pro, Business, Enterprise on web and mobile, not desktop; Plus 5 active tasks; at most hourly; push and/or email notifications; "can work with connected apps such as Gmail"; "some actions may require approval" (https://itbrief.co.uk/story/openai-expands-chatgpt-scheduled-tasks-with-new-hub, 18 Jun 2026; https://www.engadget.com/2196844/chatgpt-now-has-a-hub-for-scheduled-tasks/). Per-task choice of Google account requested, not promised (https://community.openai.com/t/feature-request-support-multiple-gmail-google-workspace-account-connections-in-chatgpt-with-per-chat-and-per-scheduled-task-account-selection/1391370). Drive in tasks not explicitly confirmed. | Optional weekly "who owes me" summary; read-only. |
| Dots | Search results report Dots expanding to Plus (pages could not be fetched to confirm). | Secondary; not needed. |

## Google Workspace for the agent mailbox (checked 2026-12-03)
- Apps Script verification: "Verification isn't required for Google Apps Script projects whose owner and users belong to the same Google Workspace domain or customer" (https://developers.google.com/apps-script/guides/client-verification).
- Admin app controls: Trusted / Limited / Blocked per app; option to block unconfigured third-party apps (https://knowledge.workspace.google.com/admin/apps/control-which-third-party-and-internal-apps-access-google-workspace-data).
- Quotas: Workspace 1,500 email recipients/day, 6 h/day trigger runtime, 1,500 docs/day; consumer 100, 90 min, 250 (https://developers.google.com/apps-script/guides/services/quotas).
- Price: Business Starter $7 annual / $8.40 flexible per user per month, US list, read 16 Nov 2026 (https://www.dragapp.com/blog/google-workspace-pricing/). Google's own pricing page did not render prices for the fetcher.
- Sender rules: all senders need SPF or DKIM, TLS, valid PTR, spam rate < 0.3%; DMARC and both SPF+DKIM for 5,000+/day (https://support.google.com/mail/answer/81126). SPF for Google-only senders: `v=spf1 include:_spf.google.com ~all` (https://knowledge.workspace.google.com/admin/security/set-up-spf).
- Not verified: the exact name/path of the setting that lets Workspace users receive files shared from outside the organization, its default, and whether a super admin can run without a paid license.

Other: Google published `gws`, a Workspace CLI with an MCP mode, "not an officially
supported Google product" (https://thenextweb.com/news/google-made-gmail-and-drive-easier-for-ai-agents-to-use).
Useful for code-running agents (Claude Desktop, OpenClaw); not for her ChatGPT.

## Apps Script facts the design relies on (checked 2026-12-03)
- Installable triggers "always run under the account of the person who created them";
  "Script executions and API requests don't cause triggers to run"; time-driven triggers can
  run "as frequently as every minute" (https://developers.google.com/apps-script/guides/triggers/installable).
- Simple triggers "can't access services that require authorization" (https://developers.google.com/apps-script/guides/triggers).
- Consumer quotas: 90 min/day trigger runtime, 6 min per execution, 20 triggers per user per
  script, 100 email recipients/day, 250 documents created/day (https://developers.google.com/apps-script/guides/services/quotas).
- `GmailApp.createDraft` options include attachments, cc, bcc, from, htmlBody, inlineImages,
  name, replyTo; scope `https://mail.google.com/` (https://developers.google.com/apps-script/reference/gmail/gmail-app);
  `GmailDraft.send()` returns the sent message (https://developers.google.com/apps-script/reference/gmail/gmail-draft).
- DriveApp needs the full Drive scope; narrowing to `drive.file` means rewriting on the
  Advanced Drive service (https://groups.google.com/g/google-apps-script-community/c/9ZoYty_MkQ0).
  Mitigation used instead: the engine is a standalone project only she can edit.

## Earlier notes (2026-12-02)
## Dots (OpenAI)
- Always-on agent in ChatGPT with its own cloud computer and browser, 4,000+ app plugins, Custom Rules (act / ask / hand off), rolling out to Pro, Business Premium and Enterprise (https://openai.com/index/introducing-dots/).
- "Uses the same plugins as ChatGPT, ChatGPT Work and Codex, with the same permissions"; per-action permissions (read email without sending); skills mentioned only as local skills needing a connected computer (https://flaviocopes.com/openai-dots/).
- Email: cannot have its own address at launch; can draft/send from a connected Gmail. Own inbox is in testing, "soon", no date (https://testingcatalog.com/openai-prepares-dedicated-email-inboxes-for-chatgpt-dots/; https://www.datacamp.com/blog/openai-dots).
- **Not verified:** whether a Dot can load a SKILL.md folder in the cloud, whether its Drive plugin can create files, write Sheet cells, copy Docs or export PDF, and whether it can upload a file it rendered on its cloud computer back to Drive.

## ChatGPT + Google Drive
- Paid users can open and edit Drive files in chat, and edits apply to the original (https://9to5mac.com/2026/08/14/chatgpt-subscribers-can-now-open-and-edit-google-drive-files-from-inside-the-chat/). Creating files, cell-level Sheet writes, Doc copy and PDF export: **not confirmed** (OpenAI help pages could not be fetched).

## Rendering
- Google's documented merge pattern: copy a template Doc with Drive `files.copy`, then `documents.batchUpdate` with `ReplaceAllTextRequest` per `{{tag}}`. Line items need table-row insertion (https://developers.google.com/workspace/docs/api/how-tos/merge). PDF export is a separate Drive export step.
- The engine now does this merge inside Apps Script (copy template, fill tags, insert table rows, `getAs('application/pdf')`).
- Local test: `scripts/render_pdf.py` + WeasyPrint produced a clean one-page Letter PDF from sample JSON (optional path only).
