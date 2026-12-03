# Email templates - DRAFT v0.3
Placeholders in `{{ }}`. Keep her voice; she may rewrite these during setup. Emails come
from the agent mailbox with From-name = business name and Reply-To = her real address, so
always sign with her name. `{{payment_instructions}}` = check / Zelle / ACH lines from Settings.
Keep the document number in the subject (the mailer uses it to detect sent drafts).

## Invoice
Subject: Invoice {{number}} from {{business_name}}

Hi {{contact_first_name}},

Attached is invoice {{number}} for {{total}}, due {{due_date_long}}.

How to pay:
{{payment_instructions}}

Thank you!
{{owner_name}}
{{business_name}}

## Estimate
Subject: Estimate {{number}} from {{business_name}}

Hi {{contact_first_name}},

Attached is estimate {{number}} for {{total}}. It is good through {{expiry_date_long}}.
Just reply to this email to go ahead or ask questions.

{{owner_name}}

## Friendly reminder (1-14 days overdue)
Subject: Reminder: invoice {{number}} ({{balance}})

Hi {{contact_first_name}}, a quick note that invoice {{number}} for {{balance}} was due
{{due_date_long}}. A copy is attached. If it is already on its way, thank you and please
ignore this.

How to pay:
{{payment_instructions}}

{{owner_name}}

## Payment received (no attachment)
Subject: Payment received - invoice {{number}}

Thanks, {{contact_first_name}}! We received {{amount}} by {{method}} on {{date_long}}. {{balance_line}}

{{owner_name}}

## First-time heads-up (she sends this herself, once per client)
Subject: Our new billing address

Hi {{contact_first_name}}, from now on invoices from {{business_name}} will come from
{{agent_mailbox}}. Replies still come straight to me. Could you add it to your contacts so
it does not land in spam? Thanks!
