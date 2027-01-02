# Mailquilt

Mailquilt is an open-source email platform for newsletters, automations and transactional email. It provides the interface and logic; every email is delivered through a sending service the customer connects themselves.

## Language

### Tenancy

**Organization**: The top-level tenant that owns all Contacts, content, Provider Connections and settings; users act inside it as members. _Avoid_: Workspace, account, team, brand, client

**Member**: A user's place in one Organization, with a role: owner, admin or member. Whoever creates an Organization is its owner. _Avoid_: Seat, user (for the membership), teammate

**Instance admin**: The person who runs a Mailquilt install and manages its settings, such as the System Mailer and who may sign up; first-run setup makes them. Being one gives no access to any Organization's data. _Avoid_: Site admin, root

**Billing Account**: The hosted billing owner that holds a Creem customer record, one **Plan**, and one or more Organizations (up to two during `trialing` and `beta`, one on Starter, two on Pro, three on Scale, five or more on Agency). _Avoid_: Customer, workspace group, subscription account

**Plan**: A hosted Billing Account's paid tier (Starter, Pro, Agency or Scale), billing status and monthly email allowance on Mailquilt Cloud. _Avoid_: Subscription, tier, license

### Audience

**Contact**: One person, identified by one email address, within an Organization. _Avoid_: Subscriber, recipient, member, lead

**List**: A named group that Contacts can join and leave, representing what they agreed to receive. _Avoid_: Audience, group, mailing list

**Public Topic**: A List opted into appearing in the Organization's Preference Center (`public_topic_enabled`) so Contacts can subscribe or unsubscribe themselves; private Lists appear only for Contacts who already hold a Subscription on them. _Avoid_: Public channel, newsletter category

**Subscription**: A Contact's membership in one List, carrying its own status (pending, subscribed, unsubscribed). _Avoid_: List membership, opt-in

**Snooze**: A Contact-initiated temporary pause on marketing email until `snoozed_until` (chosen in the Preference Center or as a 30-day alternative on `/unsubscribe`) that leaves List Subscriptions intact and never blocks Transactional Messages. _Avoid_: Mute, quiet hours, soft opt-out

**Sunset Policy**: An Organization's automated rule that unsubscribes, opts out, or tags Contacts inactive past a configured threshold based on verified-human engagement, with dry-run previews and an optional win-back warning window. _Avoid_: List pruning, auto-purge, re-engagement rule

**Opt-out**: A Contact's refusal of all marketing email from the Organization, which blocks every Campaign and Automation but not Transactional Messages, and which only the Contact can lift. _Avoid_: Global unsubscribe, unsubscribe all, do-not-email

**Tag**: A label on a Contact recording something known about them, with no consent meaning. _Avoid_: Label, category, group

**Segment**: A saved rule over Contacts (fields, Tags, Subscriptions, activity) whose members are worked out at the moment it is used. _Avoid_: Filter, view, smart list

**Suppression**: An Organization-wide block on an email address (from a hard bounce, repeated soft bounces, a complaint, a deleted unsubscribed or opted-out Contact, or a manual action) that overrides every Subscription. _Avoid_: Blocklist, blacklist, unsubscribe

**Custom Field**: A typed Organization-defined attribute on Contacts (`text`, `number`, `date`, or `boolean`) used in merge tags, Segments, and Automation conditions. _Avoid_: Attribute, property, metadata field

**Consent Event**: An append-only record on a Contact capturing when and how they subscribed, confirmed, unsubscribed, opted out, or were imported. _Avoid_: Consent log entry, opt-in receipt

### Content and sending

**Campaign**: One email, holding its own copy of its content, sent once to a chosen set of Lists and Segments, immediately or at a scheduled time. _Avoid_: Newsletter, broadcast, blast, issue

**Transactional Message**: One email sent through the API to one Contact from a Template; it ignores Subscriptions but respects bounce and complaint Suppressions. _Avoid_: Transactional email, notification, triggered email

**Template**: A reusable email design that a Campaign or other message starts from. _Avoid_: Layout, theme

**Sample-first sending**: A Campaign guardrail on feedback-capable Provider Connections that sends to a 5% sample (100–1,000 Contacts) first and checks bounces and complaints after 30 minutes before sending the remainder. _Avoid_: Canary send, pilot batch, test slice

**Auto-pause**: Automatic Campaign suspension after 100 sends when hard bounces reach 2.0% or complaints reach 0.08%, alerting Organization owners for manual resume or cancellation. _Avoid_: Circuit breaker, safety stop, reputation halt

### Automations and events

**Automation**: A reusable multi-step flow that enrolls a Contact when a Trigger fires and moves them through ordered Steps. _Avoid_: Workflow, sequence, drip, journey

**Trigger**: The entry rule that starts an Automation Run for a Contact, such as joining a List, a Tag or field change, an Event, or clicking or opening an email. _Avoid_: Entry point, listener, start rule

**Step**: One action, wait or condition branch inside an Automation. _Avoid_: Node, block, action

**Automation Run**: One Contact's single trip through an Automation, tracking their current Step and which send Steps they have already received. _Avoid_: Enrollment, execution, instance

**Event**: A named fact reported about a Contact (such as `signed_up` or `order_placed`) through the API or an Incoming Webhook, carrying optional structured properties, distinct from internal delivery events. _Avoid_: Activity, signal, delivery event

**Incoming Webhook**: A signed Organization endpoint that turns JSON payloads from external tools into Contact updates or Events through saved field mappings. _Avoid_: Catch hook, trigger webhook

### Delivery

**Provider**: A kind of external email sending service Mailquilt can deliver through, such as SES or SMTP. _Avoid_: ESP, integration, mailer, transport

**Provider Connection**: One Organization's configured credentials for a Provider. _Avoid_: Integration, account, sender

**Sending Domain**: A domain an Organization sends email from, whose DNS authentication (SPF, DKIM, DMARC) Mailquilt checks, with the DKIM selectors its Provider signs under and, optionally, the return path its Provider sends bounces to. A Campaign is sent only from an address at one that passes DKIM and DMARC. _Avoid_: Sender domain, verified domain, identity

**Tracking Domain**: An Organization's custom hostname that serves open-tracking pixels and click-tracking redirects so emails never link to a shared hosted domain. _Avoid_: Click domain, branded link domain

**Public Pages Domain**: An Organization's custom hostname—separate from its Tracking Domain—that serves cookieless public pages (`/subscribe/*`, `/preferences`, `/unsubscribe`, `/confirm`, `/reconfirm`, `/archive/*`) with strict host-header tenant isolation. _Avoid_: White-label domain, branded portal domain

**System Mailer**: The sending setup Mailquilt uses for its own account emails (sign-in links, invitations, receipts), separate from every Organization's Provider Connections. _Avoid_: System SMTP, platform sender, internal mailer

**Integration**: A connection to an outside system for anything other than sending email, such as Zapier, Stripe or Ghost. _Avoid_: Plugin, app, connector
