# Setting up your books (plain-language guide) - DRAFT

About an hour, once, plus a day of waiting for email settings to take effect. A helper (for
example a family member who is good with computers) can do Parts 1, 2, 4 and 5 with you.
You never need to look at the code.

**What you are setting up, in one sentence:** a folder in *your* Google Drive holds your
books. A small "engine" that runs in your Google account makes the invoice PDFs, numbers
and reports. A second Google account, made just for your AI assistant (for example
`billing@yourbusiness.com`), can see only that one folder and has its own mailbox for
emailing invoices.

**What you need**
- Your own Google account (the one you use for Gmail/Drive).
- A domain name for your business (for example `yourbusiness.com`), or the free-Gmail
  option in the box under Part 1.
- **ChatGPT Plus** (or higher), used in a web browser on a computer. Other assistants: see
  "Other assistants" at the end.
- From FreshBooks: the number of your last invoice and last estimate, your clients' details,
  and your logo if you have one.

---

## Part 1 - Give the assistant its own account on your domain (helper)
This uses **Google Workspace**, Google's paid email for businesses. One user is enough.
1. Go to workspace.google.com and start a **Business Starter** plan. Use the domain you
   already own, or buy one during sign-up. Cost: about $7 per user per month on a yearly
   plan, or $8.40 month to month (US list prices, November 2026; check the current price).
2. Decide who is the **administrator** (the person who pays, manages settings and can reset
   passwords). Google makes the first account you create an administrator.
   - Best: the administrator is a person (you or your helper) with their own account on the
     domain, and the assistant gets a separate, ordinary user. That is a second paid seat.
   - Cheapest: one seat that is both administrator and assistant. It works, but the
     assistant's account then has administrator rights. Decide this with your helper.
3. Create the assistant's user, for example **billing@yourbusiness.com**. First and last
   name: your business name (for example "Example Business" + "Billing"), so emails show it.
4. Strong password, 2-Step Verification on, recovery phone/email = **yours**. Keep the
   password in your password manager. Do not use this account for anything else.
5. In the Google Admin console (admin.google.com), the administrator checks two things:
   - **Security > Access and data control > API controls:** ChatGPT must be allowed for this
     user (mark it Trusted, or leave unconfigured third-party apps allowed). If ChatGPT is
     blocked here, connecting it in Part 5 fails with a permission error.
   - **Apps > Google Workspace > Drive and Docs > Sharing settings:** users may *receive*
     files from outside the organization (your own account is outside it).

> **No domain? Use a free Gmail instead.** In a private browser window go to
> accounts.google.com > **Create account > For my personal use**, pick something like
> `yourbusiness.billing@gmail.com`, set the name to your business name, recovery = you.
> Skip Part 2. Downsides: clients see an `@gmail.com` sender, Google shows an "unverified
> app" screen when installing the mailer (Part 4), and the daily email limit is lower (still
> plenty for a few clients).

## Part 2 - Make your email trustworthy to other mail servers (helper, 15 minutes + waiting)
Without this, invoices from `billing@yourbusiness.com` may land in spam. Google requires
every sender to have SPF or DKIM; DMARC is strongly recommended. Your helper adds these
records where the domain is registered (its "DNS settings"):

1. **SPF** - one TXT record on the domain itself (host `@`):
   `v=spf1 include:_spf.google.com ~all`
   If the domain already has an SPF record (for example a website or newsletter service
   sends mail for it), add `include:_spf.google.com` to that record instead. Only one SPF
   record is allowed.
2. **DKIM** - in admin.google.com: **Apps > Google Workspace > Gmail > Authenticate email**,
   **Generate new record** (2048-bit), add the TXT record it shows (host `google._domainkey`)
   at your DNS provider, wait an hour or so, then click **Start authentication**.
3. **DMARC** - one TXT record, host `_dmarc`:
   `v=DMARC1; p=none; rua=mailto:admin@yourbusiness.com`
   (use the administrator's address). `p=none` only collects reports. After a few clean
   weeks your helper can change it to `p=quarantine`.
4. **Check:** DNS changes can take up to 48 hours. Then send a test from the billing account
   to any Gmail address, open it, choose **Show original**, and look for SPF, DKIM and DMARC
   all saying **PASS**.
5. Tell your clients once, from your own email, that invoices will now come from
   `billing@yourbusiness.com` (template in the skill's email templates).

## Part 3 - Install the engine in YOUR account (about 10 minutes)
1. Sign in to **your own** Google account (not the billing one).
2. Open the "Drive Books Engine" link your helper sends you, then click **Make a copy**
   (on the Overview page, the icon with two pages). The copy belongs only to you.
   *(No link? Go to script.new, delete what is there, and paste the contents of
   `apps-script/engine/Code.gs`. Then open Project Settings (gear icon), tick "Show
   appsscript.json manifest file in editor", open that file and paste
   `apps-script/engine/appsscript.json`.)*
3. At the top of the code is a box called **SETUP**. Type between the quote marks:
   your business name, the assistant's address from Part 1, and your own email address
   (where clients' replies should go). The time zone is US Eastern; your helper changes
   that line only if you are elsewhere.
4. Save, choose **setup** from the function list, press **Run**.
5. Google asks for permission. Click **Review permissions** and choose your account. If your
   account is a personal Gmail you will see "Google hasn't verified this app". That is normal
   for a private script you own: click **Advanced**, then **Go to ... (unsafe)**, then **Allow**.
   *What you are allowing:* the engine can manage Drive files and Google Sheets/Docs in your
   account, and set its own timers. It cannot read or send your email.
6. When it finishes, the bottom panel shows links to your new **Books** folder and
   **Ledger** spreadsheet, and a **Ledger ID**. Copy the Ledger ID for Part 4.

What just happened: a folder "*Your Business* Books" now exists in your Drive with
Invoices, Estimates, Receipts, Reports, Branding and Backups inside, plus the Ledger and an
"Invoice Template" document. The folder (and only the folder) is shared with the assistant's
account. Two timers are on: one checks for work every 5 minutes, one makes a backup every
Sunday night.

**Make it look like yours:** open Branding > Invoice Template in Google Docs. Change fonts,
colors, add your logo. Keep the words in double curly brackets (like `{{number}}`).

## Part 4 - Install the mailer in the ASSISTANT's account (helper, about 5 minutes)
1. In a private/incognito window, sign in as **billing@yourbusiness.com**.
2. Open the "Drive Books Mailer" link and **Make a copy** (or paste
   `apps-script/mailer/Code.gs` and its `appsscript.json` as above).
3. In the **CONFIG** box, paste the Ledger ID. Leave `ALLOW_AGENT_SEND: false` for now.
4. Save, choose **setupMailer**, press **Run**, allow it. On a Workspace account there is no
   "unverified app" screen, because the script's owner and user are the same organization.
   *What you are allowing:* this script can use the assistant's mailbox (drafts, sending,
   checking Sent), read the books folder and update the Ledger. It has no access to your mailbox.

## Part 5 - Connect ChatGPT
1. In ChatGPT on the web: **Settings > Apps** (older screens say Connectors). Connect
   **Google Drive** and **Gmail**. When Google asks which account, choose
   **billing@yourbusiness.com**, not your own. That keeps your personal Drive and mailbox
   private: the assistant's account can only see the Books folder.
   - ChatGPT now allows more than one Google account for some apps. If your own account is
     also connected for other things, tell the assistant in each request to use the billing
     account, and check which account an answer came from.
2. **Load the instructions.** Use whichever your account offers:
   - **Skills (if you see Skills or "upload a skill"):** upload the `skills/drive-books/`
     folder. As of December 2026 OpenAI lists personal Skills for business plans; Plus
     availability is unconfirmed, so this may not appear.
   - **Project (works on Plus):** create a Project called "Books". Open its instructions and
     paste the whole of `dist/PROJECT-INSTRUCTIONS.md`. Add these files to the project:
     `references/schema.md`, `workflows.md`, `delivery.md`, `statements.md`, `rendering.md`
     and `assets/email-templates.md`. Always talk about the books inside this project.
3. Say: **"Set up my books."** The assistant checks it can see the Ledger, asks a few
   questions (address, how clients pay, last FreshBooks numbers, your clients) and makes a
   SAMPLE invoice for you to approve.

## Part 6 (optional) - A weekly reminder in ChatGPT
ChatGPT Plus can run up to 5 scheduled tasks. Inside the Books project, say:
"Every Monday at 9 am, check my books and tell me which invoices are unpaid or overdue.
Do not change anything or send anything." You get a notification with the list. This is a
convenience only: the engine's own timers do everything the books need.

---

## Everyday use
- "Invoice Sample Client for 12.5 hours of consulting at $65." The assistant checks the
  details with you, the engine makes the PDF within about 5 minutes, and the assistant shows
  you the link.
- **Sending (default):** the assistant prepares the email with the PDF attached in the
  billing mailbox. Open that mailbox (tip: add it as a second account in the Gmail app on
  your phone), go to **Drafts**, check it, tap **Send**. Replies come to your own address;
  you get a copy.
- **If anything is not working:** the assistant gives you the PDF link and a ready-to-paste
  email; you send it from your own Gmail with "Insert from Drive".

## At year end
Say "Make my year-end pack for 2026." The engine saves a folder in Reports/2026 with a
spreadsheet (profit and loss, income by client, expenses by category, month by month,
unpaid invoices at year end, and the detail), a CSV of each part and a PDF. It is a
bookkeeping record for your tax preparer, not tax advice. If a client sends you a 1099, type
its amount into the "Income by client" tab to compare.

## Letting the assistant send (optional, later)
Two switches, both needed:
1. Your helper signs in as the billing account, opens the Mailer script, changes
   `ALLOW_AGENT_SEND: false` to `true`, and saves.
2. Tell the assistant "you can send invoices yourself after I say yes". It still shows you
   every email and waits for your yes.

## Turning things off
- Stop the assistant seeing your books: in Drive, right-click the Books folder > Share >
  remove the billing account.
- Stop the engine: open your engine script > Triggers (clock icon) > delete the triggers.
- Disconnect ChatGPT: ChatGPT Settings > Apps > Google Drive / Gmail > Disconnect.
- Revoke script permissions: myaccount.google.com > Security > Third-party connections.
Nothing is deleted by any of this.

## Other assistants
Anything that can read and add rows to a Google Sheet shared with the billing account can
run the books: a ChatGPT Dot, Claude, or others that load `skills/drive-books/` directly.
Connect its Google tools as the billing account and load the skill or
`dist/PROJECT-INSTRUCTIONS.md`. Only ChatGPT Plus is the documented path today.

## Good to know
- Your Google account owns the books, the PDFs and the backups. If you stop using the
  assistant, everything is still ordinary files in your Drive.
- Every change is written to the Audit tab. Backups are in the Backups folder (12 most
  recent weeks plus one per year). Google Drive also keeps version history.
- Tax on invoices is off. Turn it on only if you know you need it.
