# SMTP delivery feedback uses three channels, three-tier correlation, and non-double-counting bounce metrics

Native API Providers (Amazon SES, Mailgun, Postmark, SendGrid) report bounces and complaints through signed webhooks. SMTP only answers the immediate submission transaction and reports nothing back afterward. To give self-hosted and BYO-SMTP installs real bounce, complaint, and delivery metrics without forcing a separate Cloudflare Email Routing domain ([ADR 0021](0021-a-bounce-address-carries-a-compact-signed-token-naming-the-email.md), superseded by [ADR 0022](0022-mailquilt-runs-on-docker-and-postgres-only.md)), Mailquilt collects SMTP feedback through three channels that all converge on `DeliveryFeedback`.

## Feedback channels

All three channels emit the same `ProviderFeedback` values into `DeliveryFeedback.record` so delivery events, Campaign totals, Suppressions, `contact_engagement`, and automatic pause guardrails behave identically across Providers:

1. **Synchronous SMTP 5xx recipient bounce classification (`SendBounced`).** _(Shipped in PR 1.)_ When an SMTP server rejects a single recipient during submission (`RCPT TO` or `DATA`) with a recognized recipient-level 5xx reply, the SMTP adapter fails with `SendBounced` (wrapping `SendFailed` and `kind: "hard-bounce" | "soft-bounce"`):
   - RFC 3463 enhanced status codes anchored immediately after a 3-digit `5xx` code (so IPv4 addresses or numbers in free text never match): `5.1.1`, `5.1.2`, `5.1.3`, `5.1.6`, and `5.1.10` classify as `hard-bounce`; `5.2.2` and `5.3.1` (mailbox/system full) classify as `soft-bounce`; `5.7.x` policy, authentication, and relay refusals stay plain `SendFailed` so sender or relay misconfiguration is never blamed on the recipient address or turned into an unremovable bounce Suppression.
   - When no RFC 3463 enhanced status code is present on `RCPT TO`, only explicit allowlisted recipient-invalid phrases (e.g. `user unknown`, `mailbox unavailable`, `no such user`) on `550`/`551`/`553` classify as `hard-bounce` and explicit recipient-mailbox quota phrases on `550`/`552` classify as `soft-bounce`; any policy, sender, relay, message-size, or ambiguous refusal stays plain `SendFailed`.
2. **IMAP bounce and ARF complaint mailbox polling.** _(Shipped in PR 2.)_ An optional per-connection IMAP mailbox is polled on a schedule for RFC 3464 Delivery Status Notifications (DSN) and RFC 5965 Abuse Feedback Reporting Format (ARF) messages. The client is zero-dependency and Bun 1.5 AOT-safe ([ADR 0029](0029-mailquilt-runs-on-bun-1-5-aot.md)), connects through `OutboundGuard` ([ADR 0010](0010-outbound-connections-go-to-the-address-the-guard-checked.md)) with explicit SNI and TLS 1.2 minimum, opens folders read-only via `EXAMINE`, and issues bounded `BODY.PEEK` fetches so mailboxes are never mutated destructively and oversized messages cannot exhaust memory.
3. **Optional signed inbound SMTP feedback webhook (`POST /api/webhooks/smtp`).** _(Shipped in PR 3.)_ Follows the signed-token URL pattern from [ADR 0019](0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md) so external MTAs (for example Postal, Stalwart, KumoMTA, Postfix, Exim, or Haraka bounce processors) or relay pipelines can push parsed bounce and complaint feedback directly into Mailquilt without polling:
   - The URL carries a signed token (`purpose: "smtp-notifications"`) naming `(organizationId, providerConnectionId)`.
   - Each SMTP connection stores an optional write-only HMAC-SHA-256 signing secret sealed under row-bound AES-256-GCM with AAD `provider_connections_smtp_webhook:<orgId>:<connId>` (separate from SMTP login credentials, so unauthenticated SMTP relays with `credentials: null` can still enable feedback webhooks).
   - Every request is capped at 256 KiB (`413` if exceeded), verified in constant time over `${timestamp}.${rawBody}` using `X-Mailquilt-Timestamp` (±15-minute skew window) and `X-Mailquilt-Signature` (`v1=` prefix optional, 64 hex chars), accepts 1–100 events (single event, top-level array, or `{ events: [...] }`), and deduplicates each event under `smtp-webhook:<providerConnectionId>:<eventId>` for 24 hours.

## Three-tier message correlation

Because SMTP relays vary widely in which envelope and header fields they preserve or return in DSNs and ARF reports, Mailquilt correlates async SMTP feedback in three ordered tiers:

1. **Opt-in VERP envelope sender (`<local>+<token>@<domain>`).** _(Shipped in PR 2.)_ When enabled on a customer domain that supports plus-addressing, `OutgoingEmail.envelopeFrom` carries a compact lowercase HKDF-signed `smtp-verp` token (80-bit Crockford base32 HMAC binding `organizationId` without exposing it in plaintext) identifying the email without breaking SPF alignment on the customer's own domain.
2. **Automatic signed `X-Mailquilt-Feedback` header.** _(Shipped in PR 1.)_ Every outbound SMTP email (Campaigns, Automations, Transactional Messages, and double opt-in confirmations) automatically carries `X-Mailquilt-Feedback` signed with an HKDF-derived `smtp-bounce` key ([ADR 0016](0016-links-in-emails-carry-tokens-signed-with-keys-derived-from-encryption-keys.md)). For Transactional Messages, this is strictly an operational, IDs-only feedback header and never introduces marketing unsubscribe or open/click tracking tokens ([ADR 0025](0025-transactional-messages-validate-synchronously-and-deliver-on-a-priority-queue.md)). The token carries IDs only — never email addresses or message content:
   - Campaign: `c.<orgId>.<campaignId>.<contactId>`
   - Automation: `a.<orgId>.<automationRunId>.<automationStepId>.<contactId>`
   - Transactional Message: `t.<orgId>.<messageId>`
   - Confirmation: `f.<orgId>.<contactId>`
3. **Bracket-normalized `Message-ID` fallback.** When neither VERP nor `X-Mailquilt-Feedback` survives the remote MTA, correlation falls back to the stored `Message-ID`, matching both bare (`id@domain`) and angle-bracketed (`<id@domain>`) forms.

Every correlated DSN or ARF report must also pass mandatory case-insensitive `Final-Recipient` verification against the recorded recipient address (`expectedRecipient`) before recording feedback. Reports naming a different address (for example an alias target or forwarded destination) are ignored so a bounce or complaint can never suppress an unrelated Contact.

## Synchronous 5xx accounting rule

A synchronous 5xx rejection happens before the SMTP server accepts the message, so it must not be billed or counted as an accepted send — yet it still counts as a bounce for deliverability metrics, Suppressions, and auto-pause protection:

- `campaign_recipients.status` is set to `'failed'` (no hosted billing charge via `recordHostedAcceptedSend`).
- `campaign_totals.sync_bounced` counts distinct recipients who bounced synchronously.
- `delivered` is computed as `Math.max(0, sent - (bounced - syncBounced))` so synchronous bounces are never double-subtracted from `sent`.
- Total `bounced`, `hardBounced`, and `softBounced` include both synchronous and asynchronous bounces.
- Suppressions and `contact_engagement` record the bounce immediately.
- Automatic pause evaluates bounce rate against a denominator of `sent + syncBounced` so an early synchronous hard-bounce spike still triggers owner notification and stops the Campaign atomically.

Automations pass synchronous bounce metadata to `recordSendStepFailed`, Transactional Messages pass `syncBounce` to `recordFailed`, and double opt-in confirmations record synchronous bounces via `Confirmations.recordSyncBounce`.

## Connection-level feedback capability and honest reporting

_(Shipped in PR 3.)_

- **Sample-first sending** is gated per Provider Connection (`isFeedbackCapableConnection`) rather than solely by provider name: Amazon SES qualifies unconditionally (even though `SesAccount.snsConfirmedAt` tracks SNS subscription confirmation, SES remains eligible for backward compatibility with existing connections), Mailgun, Postmark, and SendGrid qualify only when `webhookConfigured` is `true` (#574), and SMTP connections qualify once either an IMAP bounce mailbox or a signed feedback webhook signing secret is configured. This gate is enforced in Campaign `create`, `update`, and `startSending`.
- **`CampaignReport`** exposes `failed` (synchronous failure count) and `feedbackTracked` (stamped at `startSending`; stays `false` on SMTP without an IMAP bounce mailbox or signed feedback webhook and on Mailgun, Postmark, and SendGrid without `webhookConfigured`, even when synchronous 5xx failures occur, unless asynchronous feedback was configured or asynchronous bounces/complaints arrived).

## Considered Options

- **Require a separate `BOUNCE_DOMAIN` and dedicated SMTP listener (ADR 0021 pattern):** works only when operators control DNS and inbound port 25 on a dedicated domain, which rules out most self-hosted Docker installs and conflicts with customer SPF alignment.
- **Treat all SMTP 5xx errors as `SendFailed` without bounce tracking:** simpler, but leaves SMTP Campaigns blind to invalid addresses, keeps sending to known dead recipients, and breaks hard-bounce Suppressions and auto-pause guardrails.
- **Treat `5.7.x` rejections as hard bounces:** inflates hard-bounce rates and permanently suppresses valid subscribers whenever a relay IP hits a blocklist or SPF/DKIM is misconfigured.
- **Increment `sent` for synchronous 5xx rejections to simplify the `delivered` formula:** overstates accepted sends, skews hosted billing if miswired, and misleads operators inspecting Campaign recipient statuses.
- **Rely on unsigned `Message-ID` correlation alone:** exposes feedback forgery to any recipient (or anyone forwarded their email) and fails when a send times out after acceptance before its message ID is stored.

## Consequences

- `Provider<Settings, ExtraError = never>.send` fails with `SendFailed | SendDeferred | ExtraError`; only `SmtpProvider` specializes `ExtraError = SendBounced`, and `sendThrough` unifies the error union. Non-batch paths (test emails, System Mailer) unwrap `SendBounced` to its inner `SendFailed`.
- Adding `"smtp-bounce"`, `"smtp-notifications"`, and `"smtp-verp"` to `TokenPurpose` keeps SMTP feedback header, webhook URL, and VERP tokens cryptographically isolated from unsubscribe, tracking, and other webhook URL tokens ([ADR 0016](0016-links-in-emails-carry-tokens-signed-with-keys-derived-from-encryption-keys.md)).
- Removing a key version from `ENCRYPTION_KEYS` invalidates `X-Mailquilt-Feedback` and VERP tokens signed with that version, falling back to `Message-ID` correlation for still-stored messages.
- **Honest limitations:**
  - Hosted ESPs and managed SMTP relays frequently rewrite `Return-Path`, stripping VERP addresses. Native API adapters (SES, Mailgun, Postmark, SendGrid) remain first-class for those providers.
  - ISP Feedback Loop (FBL) ARF complaints delivered over IMAP generally require a dedicated sending IP and explicit enrollment with each mailbox provider's FBL program. Shared SMTP relays rarely forward FBL reports to a customer mailbox.
