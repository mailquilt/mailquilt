# Security

Mailquilt's threat model and the controls that answer it. Each control ships in the same phase as the feature it protects (see [ROADMAP.md](../ROADMAP.md)). The verification checklist is **OWASP ASVS Level 2**. Capitalized terms are defined in [GLOSSARY.md](../GLOSSARY.md).

A control marked **planned** isn't built yet and names the issue that builds it. Everything else is in place today.

## What we protect

| Asset | Why it matters |
| --- | --- |
| Provider Connection credentials | A stolen SES key sends spam on the customer's bill and burns their domain |
| Contacts and delivery events | Personal data under GDPR, and the customer's business asset |
| Accounts and sessions | A hijacked account can export Contacts or send through the customer's Provider |
| Sending Domains and sender reputation | One abusive send can blocklist a customer's domain, or on hosted a shared Mailquilt domain |
| The hosted service itself | Abuse of one tenant must not hurt the others |

## Who attacks, and how

- **Anonymous internet users:**
  - Credential stuffing and brute force.
  - Signup-form bombing (entering a victim's address into many forms).
  - Forging unsubscribe or tracking links.
  - Open redirects.
  - Denial of service.
- **A signed-in user of another Organization:** reading or changing data across tenants.
- **A malicious hosted customer:**
  - Phishing or malware in archive pages.
  - SSRF through webhooks, RSS, image imports or SMTP hosts.
  - Spam through signup forms.
- **A compromised member account:** adding Provider Connections or API keys, exporting Contacts, sending spam.
- **The supply chain:** malicious npm packages, compromised build or image.

## Controls

### Authentication (Better Auth)

- **Endpoint allow list.** Our router forwards only the Better Auth endpoints we use; everything else returns 404 first. `disabledPaths` is a second layer. Unused plugins are never installed.
- **Sign-in methods:** email and password (with email verification required), magic link (single-use, hashed token at rest, delivered via System Mailer, respecting invite-only rules without revealing account existence), and opt-in Google and GitHub OAuth (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, with `/callback/:id` restricted to `google` and `github`), all behind the Better Auth allow list (#32). Candidate passwords on sign-up and password reset are checked against Have I Been Pwned's k-anonymity SHA-1 prefix API with `Add-Padding: true`; network or API failures fail open with a warning log so an upstream outage or offline self-host never blocks sign-up or resets.
- **Two-factor sign-in:** optional in P1 (authenticator app TOTP plus single-use backup codes, #33). Enrolment requires the account's password and a valid authenticator code before sign-in requires the second factor. TOTP secrets and backup codes are stored encrypted at rest; `/two-factor/get-totp-uri` and the email/SMS OTP endpoints stay disabled and outside the allow list. A sign-in challenge allows 5 tries, and 10 consecutive failed verifications lock the account for 15 minutes. Trusted-device 2FA bypass cookies are disabled (`trustDevice` is stripped on `/two-factor/verify-totp` and `/two-factor/verify-backup-code`, any `trust_device` cookie on `/sign-in/email` is ignored and expired, and legacy `trust-device-*` verification rows are purged on `/two-factor/disable`, `/revoke-other-sessions`, and `/reset-password`). Better Auth's `twoFactor` plugin only intercepts credential sign-ins (`/sign-in/email`), so Mailquilt's after-hooks explicitly enforce 2FA on magic-link verification (`/magic-link/verify`), OAuth callbacks (`/callback/:id`), and direct social ID-token sign-ins (`/sign-in/social`)—deleting the full session and issuing the `two_factor` challenge cookie. OAuth callbacks, and magic-link verification with a `callbackURL`, redirect to `/sign-in?twoFactorRedirect=true`; magic-link verification without a `callbackURL` and direct `/sign-in/social` ID-token sign-ins return JSON `{ "twoFactorMethods": ["totp"], "twoFactorRedirect": true }`. Organizations can require 2FA from P2b.
- **Responses don't reveal whether an account exists.**
- **Cookies:** httpOnly, Secure, SameSite=Lax. Better Auth's origin and CSRF checks are pinned on, because Better Auth turns both off when `NODE_ENV` is `test` or `TEST` is set, and `trustedOrigins` is explicit. API tests show a signed-in change from another site, such as a sign-out, is refused, and so is a sign-in that would send the person to another site (#155).
- **Sessions:** members can list their active sessions (`GET /api/auth/list-sessions`) and sign out individual sessions (`POST /api/auth/revoke-session`) or all other sessions (`POST /api/auth/revoke-other-sessions`), with cross-origin writes refused and revocation scoped to the signed-in user (#32).
- **Client IP header** is set explicitly via `CLIENT_IP_HEADER` (such as `X-Real-IP` behind Traefik or `CF-Connecting-IP` behind a Cloudflare proxy), falling back to the directly connected peer when unset. The default `x-forwarded-for` can be forged by clients, so Better Auth never reads it.
- **Re-confirmation** (#35): sensitive actions require a sign-in within the last 10 minutes (`RecentSignInRequired`, 403), and Organization owners receive a security alert email:
  - adding, changing, setting default on, or deleting a Provider Connection, configuring Provider webhooks, or saving/removing SMTP bounce mailboxes or SMTP webhook signing secrets
  - creating an API key
  - exporting Contacts
  - inviting a member, changing a role, or removing a member
  - turning off 2FA
  - deleting the Organization
- **Hosted** (#38): Turnstile is enforced on sign-up, sign-in, password-reset requests, and verification-email resends (`MAILQUILT_HOSTED=true`).
- **Self-hosted:** invite-only by default; a first-run wizard creates the instance admin.

### Authorization and tenant isolation

- Every Organization-scoped endpoint declares its required role (`owner`, `admin`, or `member`) in `asMemberOf`. A non-member gets 404 (`OrganizationNotFound`); a member below the required role gets 403 (`InsufficientRole`). Owners manage members, roles and invitations (an Organization always keeps at least one owner); admins and owners manage Provider Connections, Sending Domains and the Organization's postal address; all members read the Organization and manage Contacts, Lists, Suppressions and Campaigns (#34).
- Invitations are sent through the System Mailer with an HMAC-signed token (`purpose: "invitation"`, holding only the invitation ID, expiring after 7 days). A first-time invitee can create a verified account and join atomically via `POST /api/invitations/accept-new-account` (rate-limited to 5 per minute per IP, Turnstile-verified on hosted, HIBP-checked, bound server-side to the invitation's email, refusing existing verified accounts with 409 `AccountAlreadyExists`, and immediately consuming the token). Existing users accept via `POST /api/invitations/accept` (requiring a signed-in account whose email matches) or in-app via `GET /api/invitations/pending` and `POST /api/invitations/pending/:invitationId/accept` (requiring a verified signed-in email; foreign IDs return 404). On an invite-only install, OAuth and magic-link sign-up is also permitted only for an email address with a pending, unexpired invitation (#34).
- Every endpoint for one Organization's data names it in the path and checks the caller's membership on every request. A non-member gets the same 404 as for an Organization that doesn't exist ([ADR 0007](adr/0007-tenant-endpoints-name-the-organization-in-the-path.md)). On hosted Agency Plans, a `Billing Account` (`bac_…`) groups 5+ client Organizations solely for billing administration, combined send-volume metering, and expiration lifecycle (ADR 0028); sibling Organizations under the same Billing Account still share zero Contacts, Lists, Tags, Segments, Templates, Campaigns, Automations, Incoming Webhooks, or Provider Credentials, and `organizationBreakdown` in `GET /api/organizations/:organizationId/billing` is strictly scoped to Organizations belonging to that Billing Account that the acting user belongs to (unless the caller is the Billing Account owner). The exceptions to path-scoped membership are unsubscribe, preferences, double opt-in confirmation, public signup pages (`/subscribe/:slug`), and invitation preview, one-step new-account acceptance, token acceptance, and signed-in pending invitations (`/api/invitations/preview`, `/api/invitations/accept-new-account`, `/api/invitations/accept`, `/api/invitations/pending`, `/api/invitations/pending/:invitationId/accept`), which are reached before a caller is a member: for unsubscribe, preferences, confirmation and token-based invitations the signed token governs access (token `accept` also requires a signed-in account whose email matches, `accept-new-account` binds a new verified account to the invited email and immediately consumes the token, and `/api/invitations/pending*` scopes strictly to the signed-in user's verified email with 404 on foreign IDs), and a public signup page acts only on a List whose signup form a member explicitly enabled, never reveals whether an address is already subscribed, opted out or Suppressed, and never re-subscribes opted-out Contacts. An unsubscribe link changes only the named Contact's Subscriptions to that Campaign's Lists (or Automation Trigger List) and their Opt-out; a preferences link changes only that Contact's existing Subscriptions and their Opt-out, and can lift it; a confirmation link expires after 7 days and confirms only a pending Subscription (ADR 0016).
- Every repository method for tenant data requires the Organization from the request context.
- A CI test suite attempts cross-Organization reads and writes, and fails when an endpoint for one Organization's data has no case in it.
- A write that uses the session cookie is refused when its `Origin` is another site.
- **API keys** (#37):
  - shown once and stored as a SHA-256 hash
  - `mq_` prefix, so GitHub secret scanning catches leaks
  - scoped, with last-used time and revocation
  - not usable from browsers (no CORS)

### Rate limiting

One `RateLimiter` port is used everywhere, including by Better Auth through its custom storage. Better Auth's default in-memory store is never used, and limits are on in every environment. All built limits below are hardcoded defaults in code (no environment variable or instance setting tunes them).

| Key | Applies to | Limit (hardcoded) | Status |
| --- | --- | --- | --- |
| IP | Email/password sign-in (`/sign-in/email`) | 5 per minute | Built |
| IP | Magic-link and OAuth sign-in (`/sign-in/magic-link`, `/sign-in/social`) | 3 per 10 seconds | Built |
| Account | Email/password sign-in (`/sign-in/email`) | 20 per hour | Built |
| IP | Password-reset request and token redemption (`/request-password-reset`, `/reset-password`) | 5 per minute | Built |
| IP | Two-factor endpoints | 3 per 10 seconds | Built |
| User | Password step-up confirmation (`POST /api/account/step-up`) | 10 per 15 minutes | Built |
| IP | Password step-up confirmation (`POST /api/account/step-up`) | 20 per 15 minutes | Built |
| User | Test emails through a Provider Connection or Campaign | 10 per 10 minutes | Built |
| User | Pre-save Provider credential inspection (`inspect`), IMAP bounce-mailbox verification, and address-verification integration verification | 20 per 10 minutes each | Built |
| User | Manual SMTP bounce-mailbox poll (`poll`), guided SES setup sessions, SES domain identity creation, SES bounce-loop simulator preflight (`ses-bounce-preflight`), Mailgun/SendGrid webhook setup, Postmark Broadcast stream creation, Postmark webhook setup, and ephemeral Cloudflare DNS pushes | 10 per 10 minutes each | Built |
| User | Organization invitations (create and resend) | 10 per 10 minutes | Built |
| IP | Invitation one-step account creation (`/api/invitations/accept-new-account`) | 5 per minute | Built |
| Email address | Password reset request, magic link, verification email | 3 per hour | Built |
| IP | Public signup form | 10 per minute | Built |
| IP / Token | Public preference saves (`POST /preferences/*`) | 30 per minute per IP, 10 per minute per token | Built |
| IP / Target | Public open and click tracking (`GET /t/o`, `GET /t/c`) | 120 per minute per IP, 10 per minute per target (in-memory zero-SQL `RateLimiter` bounded at 100k keys) | Built |
| Incoming Webhook | Public Incoming Webhook ingestion (`POST /api/webhooks/incoming/:token`) | 120 per minute | Built |
| API key | Public API | 600 per minute | Built |
| User | Dashboard API | 300 per minute | Built |
| Organization | Contact import uploads (`POST /api/organizations/:organizationId/contact-imports`) | 10 per 10 minutes per Organization, max 2 concurrent uploads per Organization, max 5 active imports per Organization, max 4 concurrent uploads process-wide | Built |
| Organization | Image uploads (`POST /api/organizations/:organizationId/images`) | 30 per 10 minutes per Organization, max 2 concurrent uploads per Organization, max 4 concurrent uploads process-wide | Built |
| Organization / Billing Account | Imports and sending | Self-hosted (`MAILQUILT_HOSTED=false`): enforces no hosted Billing Account monthly send-volume quota (only Provider Connection sending rates, #18, per-import structural limits, #28, and the hardcoded API/upload concurrency and rate limits above); Hosted (`MAILQUILT_HOSTED=true`): additionally enforces Billing Account monthly send-volume allowances (10k trial, 100k Starter, 1M Pro + 1M burst packs, 5M Agency shared pool + 1M burst packs / 10M blocks, 10M Scale + 10M blocks), 80%/100% owner alerts, in-flight Campaign completion + 10% soft buffer for Transactional/Automation/confirmations, and `>10M` admin verification (#501, #513) | Built |

Backends are listed in [architecture.md](architecture.md#deployment).

### Public endpoints

- **Signed tokens:** a link in an email or webhook URL carries a token signed with HMAC-SHA-256 under a key derived from `ENCRYPTION_KEYS` by HKDF-SHA-256 for its purpose, so it rotates with that setting (ADR 0016). Its base64url payload is readable (not encrypted); IDs aren't sequential, and all purposes except `track-click` hold IDs only (never an email address). A `track-click` payload also carries the normalized destination URL, so any address embedded in a destination link (for example through a merge tag) is readable from the token. All **16 purposes** are built and verified across an exhaustive 16×16 cross-purpose refusal matrix (`packages/core/src/security/signed-tokens.test.ts`): `altcha-challenge` (ADR 0033, short-lived self-hosted ALTCHA proof-of-work challenge signing), `unsubscribe` (#12, Campaign and Automation Send Steps), `onboarding-unsubscribe`, `preferences` (#13), `confirmation` (#29), `invitation` (#34), `ses-notifications` (#19), `mailgun-notifications`, `postmark-notifications`, `sendgrid-notifications`, `smtp-bounce` (ADR 0030, IDs-only `X-Mailquilt-Feedback` operational header on SMTP sends), `smtp-notifications` (ADR 0030, signed inbound SMTP feedback webhook URL), `smtp-verp` (ADR 0030, compact lowercase HMAC-signed opt-in VERP envelope token binding `organizationId`), `incoming-webhook` (#507), `track-open`, and `track-click` (#23, Campaign and Automation Send Steps). Transactional Messages never emit marketing unsubscribe or tracking tokens (ADR 0025; on SMTP they attach only the operational IDs-only `X-Mailquilt-Feedback` header), and Automation Send Steps reuse the purpose-bound `unsubscribe`, `track-open`, and `track-click` keys with 4-part `(organizationId, automationRunId, automationStepId, contactId)` payloads.
- **Internal reverse-proxy TLS allow endpoint (`GET /api/internal/tls-allow`):** disabled (`404`) when `TLS_ALLOW_SECRET` is unset. When enabled, requires `Authorization: Bearer <secret>` verified by SHA-256 hashing both inputs before `timingSafeEqual` so secret length is never leaked, accepts only a single `domain` query parameter, responds with `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex`, is blocked (`404`) on `PUBLIC_PAGES_URL`, and returns `200` only for `APP_URL`, `PUBLIC_PAGES_URL`, or an active (non-suspended) Organization with a verified custom Tracking Domain (`packages/api/src/tracking/tls-allow.ts`, `packages/api/test/tracking-domain.test.ts`).
- **Click redirects** (#23) go only to the `http:` or `https:` URL inside the signed `track-click` token (re-validated on verification), so they can't be used as open redirects.
- **Unsubscribe (`/unsubscribe` and `/onboarding-unsubscribe`), preferences and confirmation pages** send `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and a Content Security Policy that loads nothing from elsewhere, because the token is in the address. They escape every value they show.
- **Public signup pages (`/subscribe/:slug`)** (#30, #811, [ADR 0033](adr/0033-signup-form-v2-self-hosted-altcha-and-consent-artifacts.md)):
  - Act only on Lists whose signup form a member explicitly enabled; unpublished slugs return 404.
  - Protected by either per-List self-hosted zero-cookie ALTCHA proof-of-work (`spamProtection: "altcha"`, served from Mailquilt at `/public-signup-altcha.<hash>.js` with `GET /subscribe/:slug/challenge` rate-limited to 30/min/IP, `Cache-Control: no-store`, intentional `Access-Control-Allow-Origin: *` so embedded forms on customer websites can fetch cookieless challenges cross-origin, 5-minute expiry, HKDF `altcha-challenge` HMAC signatures, and atomic single-use replay prevention in `altcha_consumed_challenges`, zero third-party network requests) or the `Captcha` port: Cloudflare Turnstile when configured (`TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`, required when `MAILQUILT_HOSTED=true`), and a hidden honeypot field otherwise.
  - Rate-limited to 10 submissions per minute per client IP (read from the configured trusted proxy header or peer address).
  - Double opt-in is on by default for new Lists on hosted installs (`MAILQUILT_HOSTED=true`); members can turn it off per List.
  - Optional post-signup `redirectUrl` strictly requires `https://` with no embedded credentials, whitespace, control characters, or backslashes, re-validated before emitting `303 See Other`. Query-prefilled `GET /subscribe/:slug` responses disable shared caching (`Cache-Control: no-store`) so visitor inputs are never cached across requests.
  - All List, Organization, custom-field, multi-list, and consent content is HTML-escaped, CSP allows `https://challenges.cloudflare.com` only when Turnstile is active (and `connect-src 'self'` for self-hosted ALTCHA), and responses never reveal whether an email is already subscribed, opted out or Suppressed (and never re-subscribe opted-out Contacts). Every public signup and double opt-in confirmation links to an immutable content-addressed SHA-256 `consent_artifacts` snapshot included in per-Contact GDPR exports.
- **Separate public domain on hosted** (#38): `PUBLIC_PAGES_URL` serves public pages and uploaded images from a domain that never receives session cookies.
- **"Report abuse" and Organization suspension** (#38): hosted public pages link to `/abuse` and legal pages (`/legal/terms`, `/legal/privacy`, `/legal/acceptable-use`, `/legal/dpa`, `/legal/subprocessors`), and an instance admin can suspend an Organization. Suspended Organizations are blocked from every outbound send path (Campaigns, schedules, resumes, double opt-in confirmations, Provider Connection test emails, Campaign test sends, and Organization invitations) and their public signup forms are disabled.

Planned, with the features they protect:

- **hCaptcha** as an alternative to Turnstile from P2b. No reCAPTCHA.
- **Archive pages** (P2b): on a single-domain self-host, archive pages will be sent with `Content-Security-Policy: sandbox`.

### Incoming webhooks

- **Amazon SES SNS notifications (`POST /api/webhooks/ses`, #19, [ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md)):**
  - The URL carries a signed token (`purpose: "ses-notifications"`) naming the Organization and connection, since SNS's signature doesn't say whose topic a message came from. It's the only credential, so the URL is a secret.
  - SNS's signature is verified, versions 1 (SHA-1) and 2 (SHA-256). The signing certificate URL must be HTTPS on `sns.<region>.amazonaws.com`, not just any `amazonaws.com` host, which an S3 bucket could be; so must a subscription's `SubscribeURL`.
  - Replay protection: a message SNS first sent more than an hour ago is refused, and each SNS message ID is recorded for that hour, so a copy changes nothing.
  - Verified delivery notifications enqueue onto the durable `webhook-feedback` `pg-boss` queue (`ProcessProviderFeedback`) and return `200 OK` immediately (ADR 0032); workers record each event's replay ID, delivery event, Suppression, and monotonic state transition in one Postgres transaction, so duplicate or out-of-order replays never regress state or double-count metrics.
  - A bounce or complaint acts only on an email the Organization sent (Campaigns, Automations, Transactional Messages, or double opt-in confirmations), found by the message ID SES gave it (or confirms a pending SES bounce-loop preflight probe without polluting Contacts or Suppressions).
- **Mailgun webhooks (`POST /api/webhooks/mailgun`, [ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md)):**
  - The URL carries a signed token (`purpose: "mailgun-notifications"`) naming `(organizationId, providerConnectionId)`; tampered, foreign, deleted-connection, or cross-purpose tokens return `404`.
  - Request bodies are capped at **256 KiB** (`413` if exceeded). Every payload is verified with constant-time HMAC-SHA256 (`timingSafeEqual`) against the connection's sealed `httpSigningKey` (stored inside `provider_connections.credentials` under row-bound AES-256-GCM, ADR 0009) over `${timestamp}${token}`, with a ±15 minute timestamp skew window (`403` on invalid or expired signatures), then enqueued onto the durable `webhook-feedback` `pg-boss` queue (`ProcessProviderFeedback`) for immediate `200 OK` (ADR 0032).
  - Workers namespace each `event-data.id` as `mailgun:<eventId>` inside `sns_messages` so Mailgun event IDs can never collide with Amazon SES SNS message IDs, and record the delivery event, Campaign totals, Contact engagement, Suppression, monotonic state transition, and automatic Campaign pause atomically in one transaction.
- **Postmark webhooks (`POST /api/webhooks/postmark`, [ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md)):**
  - The URL carries a signed token (`purpose: "postmark-notifications"`) naming `(organizationId, providerConnectionId)`; tampered, foreign, deleted-connection, or cross-purpose tokens return `404`.
  - Request bodies are capped at **256 KiB** (`413` if exceeded), and any non-identity `Content-Encoding` header (`gzip`, `deflate`, `br`, `zstd`, etc.) is rejected before reading the body with `415 Unsupported Media Type` JSON (ADR 0032). Every request is verified in constant time (`timingSafeEqual`) against the connection's sealed `X-Mailquilt-Webhook-Secret` header value (stored inside `provider_connections.credentials` under row-bound AES-256-GCM, ADR 0009; `403` on missing or mismatched secrets), then enqueued onto `webhook-feedback` (`ProcessProviderFeedback`) for immediate `200 OK`.
  - Workers namespace each webhook ID as `postmark:<ID>` (or `postmark:<RecordType>:<MessageID>` when `ID` is absent) inside `sns_messages`, recording bounces and spam complaints, Suppressions, monotonic state transitions, and automatic Campaign pauses atomically in one transaction.
- **SendGrid Event Webhooks (`POST /api/webhooks/sendgrid`, [ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md)):**
  - The URL carries a signed token (`purpose: "sendgrid-notifications"`) naming `(organizationId, providerConnectionId)`; tampered, foreign, deleted-connection, or cross-purpose tokens return `404`.
  - Request bodies are capped at **256 KiB** (`413` if exceeded) and read as exact raw bytes (`arrayBuffer`) so ECDSA P-256 verification matches wire bytes byte-for-byte. Every batch is verified using native `node:crypto` `verify("sha256", ...)` against the connection's sealed SPKI ECDSA `webhookPublicKey` (stored inside `provider_connections.credentials` under row-bound AES-256-GCM, ADR 0009) over `timestampHeader + rawBodyBytes` using `X-Twilio-Email-Event-Webhook-Timestamp` and `X-Twilio-Email-Event-Webhook-Signature`, with a ±15 minute timestamp skew window (`403` on invalid, missing, unconfigured, or expired signatures), then enqueued onto `webhook-feedback` (`ProcessProviderFeedback`) for immediate `200 OK` (ADR 0032).
  - Workers namespace each `sg_event_id` as `sendgrid:<sg_event_id>` inside `sns_messages`, normalize `sg_message_id.split(".")[0]` to match stored `x-message-id` headers, and record bounces, complaints, Suppressions, monotonic state transitions, and automatic Campaign pauses atomically per event.
- **SMTP feedback webhooks (`POST /api/webhooks/smtp`, [ADR 0030](adr/0030-smtp-delivery-feedback-and-metrics.md)):**
  - The URL carries a signed token (`purpose: "smtp-notifications"`) naming `(organizationId, providerConnectionId)`; tampered, foreign, deleted-connection, non-SMTP, or cross-purpose tokens return `404`.
  - Request bodies are capped at **256 KiB** (`413` if exceeded) and accept 1–100 validated events (single object, array, or `{ events: [...] }`). Every request is verified with constant-time WebCrypto HMAC-SHA-256 against the connection's sealed signing secret (stored under row-bound AES-256-GCM with AAD `provider_connections_smtp_webhook:<orgId>:<connId>`, separate from SMTP login credentials so unauthenticated relays with `credentials: null` still work) over `${timestamp}.${rawBody}` using `X-Mailquilt-Timestamp` (±15 minute skew window) and `X-Mailquilt-Signature` (optional `v1=` prefix + 64 hex chars; `403` on missing, invalid, expired, or unconfigured signatures), then enqueued onto `webhook-feedback` (`ProcessProviderFeedback`) for immediate `200 OK` (ADR 0032).
  - Workers namespace each `eventId` as `smtp-webhook:<providerConnectionId>:<eventId>` for **24 hours** inside `sns_messages`, correlating via `feedbackToken` (falling back to bracket-normalized `messageId`) with mandatory recipient verification and monotonic state transitions.
  - Managing the notifications URL (`GET .../smtp-notifications-url`) and saving or removing the signing secret (`PUT`/`DELETE .../smtp-webhooks/signing-secret`) are session-only admin+ endpoints; saving or removing the secret requires 10-minute sign-in re-confirmation, records a security event, and alerts Organization owners.
- **Organization Incoming Webhooks (`POST /api/webhooks/incoming/:token`, #507):**
  - The URL carries a signed token (`purpose: "incoming-webhook"`) naming `(organizationId, webhookId)`; tampered, mixed-Organization, or cross-purpose tokens return `404`.
  - Request bodies are capped at **64 KiB** (`413` if exceeded), per-webhook ingestion is rate-limited to **120 requests per minute** (`429` with `Retry-After`), responses send `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and disabled, suspended, or hosted `read_only` Organizations return `404`.
  - Every webhook requires a write-only signing secret sealed with AES-256-GCM bound to its row (ADR 0009) and verified in constant time via WebCrypto HMAC-SHA256 across all **6 auth modes**: `hmac-typeform` (`Typeform-Signature`), `hmac-tally` (`Tally-Signature`), `hmac-calcom` (`X-Cal-Signature-256`), `hmac-calendly` (`Calendly-Webhook-Signature` with ±300s timestamp replay protection), `hmac-custom`, and `shared-secret`. Captured samples (rolling 5-sample / 24-hour buffer) scrub authorization, signature, token, cookie, and key headers before storage (`packages/core/src/incoming-webhooks/incoming-webhook-signatures.ts`, `packages/api/test/incoming-webhooks.test.ts`).
- **Creem billing webhooks (`POST /api/webhooks/creem`, #501, [ADR 0028](adr/0028-hosted-billing-attaches-to-a-billing-account-rather-than-an-organization.md)):**
  - Enabled only when `MAILQUILT_HOSTED=true` and Creem credentials are configured (returns `404` on self-hosted installs).
  - Enforces a **256 KiB** body cap (`413`), verifies the 64-hex `creem-signature` HMAC-SHA256 digest against `CREEM_WEBHOOK_SECRET` using `timingSafeEqual` (`401` on invalid/missing signatures), enforces a **7-day max age / +15-minute future clock skew** freshness window (`400` on missing, stale, or future timestamps), pins state transitions (`subscription.paid`, `subscription.active`, `subscription.update`, `checkout.completed`, `subscription.past_due`, `subscription.canceled`) to the live `provider_subscription_id` while `active` or `past_due`, and atomically inserts `(provider, event_id)` into `billing_webhook_events` in the same Postgres transaction as the Billing Account state transition so replayed deliveries are exact no-ops (`packages/api/src/webhooks/creem.ts`, `packages/providers/src/creem.ts`, `packages/db/src/repositories/billing-accounts/webhook-methods.ts`, `packages/api/test/billing.test.ts`).

### Outbound requests (SSRF)

All of these go through one outbound guard:

- SMTP hosts and IMAP bounce-mailbox hosts (ADR 0010, ADR 0030; zero-dependency RFC 3501 client connecting directly to the `OutboundGuard`-checked IP with SNI, TLS 1.2 minimum, STARTTLS cleartext-fallback refusal, read-only `EXAMINE`, 1 MiB `RFC822.SIZE` + `BODY.PEEK` caps, and row-bound AES-256-GCM credentials under ADR 0009)
- SNS signing certificates and subscription confirmations (#19), which connect by name after the check, since the host is always SNS's own; they follow no redirects, time out after 10 seconds and read at most 16 KB
- Mailgun REST API (`https://api.mailgun.net` for US, `https://api.eu.mailgun.net` for EU), which checks the fixed regional host through `OutboundGuard`, refuses redirects (`redirect: "manual"`), enforces strict timeouts (15 seconds for sends, 10 seconds for domain discovery and webhook setup), bounds response bodies at 64 KiB, seals both `apiKey` and `httpSigningKey` under row-bound AES-256-GCM (ADR 0009), holds them as Effect `Redacted`, and never echoes raw `HttpClientError` messages or keys in returned errors (`packages/providers/src/mailgun.ts`, `packages/providers/test/mailgun.test.ts`, `packages/api/test/mailgun-provider.test.ts`)
- Postmark REST API (`https://api.postmarkapp.com`), which checks `api.postmarkapp.com` through `OutboundGuard`, refuses redirects (`redirect: "manual"`), enforces strict timeouts (15 seconds for sends, 10 seconds for server/stream discovery, Broadcast stream creation, and webhook setup), bounds response bodies at 64 KiB, seals both `serverToken` and `webhookSecret` under row-bound AES-256-GCM (ADR 0009), holds them as Effect `Redacted`, and never echoes raw `HttpClientError` messages or tokens in returned errors (`packages/providers/src/postmark.ts`, `packages/providers/test/postmark.test.ts`, `packages/api/test/postmark-provider.test.ts`)
- SendGrid Email API v3 (`https://api.sendgrid.com`), which checks the fixed host through `OutboundGuard`, refuses redirects (`redirect: "manual"`), enforces strict timeouts (15 seconds for sends, 10 seconds for scope/domain discovery and Event Webhook setup), bounds response bodies at 64 KiB, seals both `apiKey` and `webhookPublicKey` under row-bound AES-256-GCM (ADR 0009), holds them as Effect `Redacted`, and never echoes raw `HttpClientError` messages or keys in returned errors (`packages/providers/src/sendgrid.ts`, `packages/providers/test/sendgrid.test.ts`, `packages/api/test/sendgrid-provider.test.ts`)
- BYO address verification (`https://api.zerobounce.net/v2/*`, `https://api.millionverifier.com/api/v3/*`, `https://api.usebouncer.com/v1.1/*`, #509), which checks each vendor's fixed official host through `OutboundGuard`, refuses redirects (`redirect: "manual"`), times out after 10 seconds, bounds response bodies at 64 KiB, seals each Organization's BYO API key with AES-256-GCM bound to `(organizationId, integrationId)` (ADR 0009), holds it as Effect `Redacted`, passes Bouncer's key via `x-api-key` header only, and never echoes raw `HttpClientError` messages or keys in returned errors (`packages/providers/src/address-verifier.ts`, `packages/providers/src/zerobounce.ts`, `packages/providers/src/millionverifier.ts`, `packages/providers/src/bouncer.ts`, `packages/providers/test/zerobounce.test.ts`, `packages/providers/test/millionverifier.test.ts`, `packages/providers/test/bouncer.test.ts`, `packages/providers/test/address-verifier.test.ts`, `packages/api/test/zerobounce-integration.test.ts`)

- Creem billing API (`https://api.creem.io/v1/*` or `https://test-api.creem.io/v1/*`, #501), which checks the fixed Creem host through `OutboundGuard`, refuses redirects (`redirect: "manual"`), times out after 15 seconds, bounds response bodies at 128 KiB, validates HTTPS checkout/portal URLs, and never leaks `CREEM_API_KEY` or `CREEM_WEBHOOK_SECRET` in error messages (`packages/providers/src/creem.ts`, `packages/providers/test/creem.test.ts`)
- planned, as each is built: outgoing webhooks, RSS fetches, image import from a URL (P2b+)

SES requests go only to SES's own endpoint for the connection's Region, `https://email.<region>.amazonaws.com`, checked through `OutboundGuard` (`SesProviderLive`) as well as validating the Region string to letters, hyphens, and a number before it's saved (#18).

The guard blocks private, link-local, loopback, cloud metadata and reserved addresses. It checks every address after DNS resolution, and outbound SMTP connects to the address it checked, so a second DNS answer can't redirect it ([ADR 0010](adr/0010-outbound-connections-go-to-the-address-the-guard-checked.md), [ADR 0022](adr/0022-mailquilt-runs-on-docker-and-postgres-only.md)). It limits how long a connection may take; HTTP fetches, once there are any, also get limits on redirects and response size.

- **Hosted** (#38): always on (`MAILQUILT_HOSTED=true` forces private-network blocking).
- **Self-hosted:** private networks and loopback are allowed by default (internal SMTP relays are normal), and `BLOCK_PRIVATE_NETWORKS=true` turns the block on. Cloud metadata, link-local and reserved addresses are refused either way.

Outgoing webhooks, once built, are HMAC-signed with a timestamp.

### Content and files

- Email preview iframes use `sandbox="allow-same-origin"` without `allow-scripts` so the dashboard can measure height and block link navigation while preventing script execution.
- The merge-tag language cannot execute code; Contact values are HTML-escaped in HTML bodies, stripped of CR/LF in subjects, and raw in plain text (#26).
- Image uploads are size-limited, magic-byte sniffed for type (PNG, JPEG, GIF, WebP only), with SVG blocked; they are served with `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, and a restrictive CSP (#25). When stored on local disk (single-node self-hosted only, ADR 0031), keys are strictly validated against traversal and dot-segments, paths are contained under the resolved root, intermediate and leaf symlinks are refused (`lstat` + `O_NOFOLLOW`), and writes use atomic sibling temp-file renames.
- CSV imports are size-limited (10 MiB, 100 columns, 100,000 rows) and streamed (#28). CSV exports escape formula-injection cells starting with `=`, `+`, `-`, `@`, tab, or CR (#36).
- ZIP imports (Mailchimp audience exports, #506) validate archive structure up front and stream each entry through `createInflateRaw` (`packages/db/src/helpers/zip-reader.ts`, `packages/db/src/helpers/zip-reader.test.ts`, `packages/api/test/platform-imports.test.ts`): 10 MiB archive cap, max 64 entries, 25 MiB per-entry / 50 MiB total uncompressed limits enforced live across both central-directory headers and inflated output chunks, >100:1 compression-ratio bomb rejection above 64 KiB, zip-slip (`..`), absolute/drive-prefixed/NUL/non-UTF-8 paths, symlinks and special Unix file types, password-protected entries, ZIP64, multi-disk archives, nested archives (`.zip`, `.tar`, `.gz`, `.tgz`, `.rar`, `.7z`, `.bz2`, `.xz`), and exact inflated-size + incremental CRC-32 checks, rejecting any violation with `422 InvalidCsvFile` and rolling back staged rows on failure so zero orphan rows remain.

### Secrets and personal data

- Saved Provider credentials go only to the server they were entered for: changing a connection's host, port or encryption needs them entered again.
- Provider credentials are encrypted with AES-256-GCM under a versioned key from `ENCRYPTION_KEYS`, bound to their row so a copied value doesn't open elsewhere ([ADR 0009](adr/0009-secrets-are-sealed-under-versioned-keys-bound-to-their-row.md)). They are write-only in the API and held as Effect `Redacted` values so they never reach logs.
- **Exception to ADR 0009:** Better Auth's `two_factors` table encrypts TOTP secrets and backup codes at rest under `AUTH_SECRET` rather than `ENCRYPTION_KEYS`.
- Logs never contain email addresses or message content. Better Auth logs request values and SQL errors verbatim unless capped at `error` level and scrubbed, so Mailquilt routes Better Auth logging through `packages/api/src/auth/log-message.ts` at `error` level with scrubbing.
- Anonymous server-side usage telemetry ([ADR 0024](adr/0024-anonymous-usage-telemetry.md)) is strictly server-side (zero browser scripts, no CSP changes, never triggered on public recipient pages aside from the hosted-only `POST /onboarding-unsubscribe` anonymous count event), enforces a compile-time enum/boolean/bucket allowlist with zero PII or tenant strings, sends `$geoip_disable: true` to PostHog US Cloud (`https://us.i.posthog.com/batch/` with client IP discarding enabled), fails open silently on network/timeout errors, and is disabled completely by `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`/`true` (and automatically off when `MAILQUILT_HOSTED=true` without `POSTHOG_API_KEY`).
- Delivery events reference Contacts by ID. Deleting a Contact atomically nulls `campaign_recipients.email`, cascades `subscriptions`, `contact_field_values`, `contact_engagement`, and `confirmation_deliveries`, and preserves a non-removable `unsubscribed` Suppression whenever the Contact had an Opt-out or any unsubscribed Subscription (#494).

### Transport and headers

`SecurityHeadersMiddleware` (`packages/api/src/security-headers.ts`) attaches security headers to every response while preserving stricter per-route overrides:

- `Strict-Transport-Security: max-age=31536000; includeSubDomains` on HTTPS requests (`https:` URL or `x-forwarded-proto: https`)
- `Content-Security-Policy`: `default-src 'none'; frame-ancestors 'none'` on `/api` routes, a strict dashboard CSP with `frame-ancestors 'none'` on the SPA, and a zero-external-origin CSP on token-bearing public pages
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin` (overridden to `no-referrer` on token-bearing public pages)

The server sends no CORS headers on API or authenticated routes, so other origins can't read API responses. The sole intentional exception is the public, unauthenticated, cookieless `GET /subscribe/:slug/challenge` endpoint, which sends `Access-Control-Allow-Origin: *` with `Cache-Control: no-store` so embedded ALTCHA signup forms on external customer sites can fetch fresh proof-of-work challenges.

### Resource limits

- Request body size limits (64 KiB on ordinary JSON APIs, 1 MiB on email content routes for Templates/Campaigns/Automations/Transactional, 10 MiB on CSV imports, 5 MiB on image uploads) and maximum page sizes (#25, #28, #809).
- Postgres `statement_timeout` is set to 30 seconds for the database role in Mailquilt's database, so every pool connecting as it (the Bun 1.5 app and pg-boss) enforces it without connection startup parameters. Boot migrations (`migrateDatabase` and `pg-boss` schema/BAM migration in `migrateOnBoot`) clear `statement_timeout` on their own connection pools so slow migrations or replicas waiting behind one aren't cut short, while the runtime `pg-boss` pool disables automatic migrations and `REINDEX` (`migrate: false`, `reindex: false`) (#154, #405).
- `RATE_LIMITER_BACKEND` selects the rate-limiter storage backend (`postgres` by default, `redis` auto-selected when `REDIS_URL` is configured for fail-closed multi-replica atomic rate limiting, plus opt-in single-replica `memory`).
- Hosted runs behind a reverse proxy for TLS termination and edge protection (#38).

### Visibility

- **Security event log** (#35; core, 90-day retention with daily pruning, visible to Organization owners): records sign-ins, failed sign-ins, 2FA changes, API key and Provider Connection changes, DNS publishing (`sending_domain_dns_published`, `tracking_domain_dns_published`), Incoming Webhook changes (`incoming_webhook_created`, `incoming_webhook_secret_rotated`, `incoming_webhook_deleted`), Contact exports, member/role changes, `invitation_revoked`, `organization_deleted`, and Organization suspension/unsuspension.
- **Internal Prometheus metrics (`GET /api/internal/metrics`):** disabled (`404`) when `METRICS_SECRET` is unset, blocked (`404`) on `PUBLIC_PAGES_URL`, and requires `Authorization: Bearer <secret>` verified in constant time when enabled (also served on the minimal `worker` probe server).
- The full audit log of every change is an `ee/` feature (P4).

### Supply chain and release

- Exact version pins in one Bun `workspaces.catalog`, and a `minimumReleaseAge` of 7 days (`bunfig.toml`).
- Dependencies are updated deliberately by hand. Dependabot alerts and `bun audit` in CI flag vulnerable versions.
- CI runs `bun audit`, CodeQL and secret scanning.
- Multi-arch (`linux/amd64`, `linux/arm64`) Docker images on a minimal Alpine base run as non-root users (`bun` on JIT, `mailquilt` on AOT) and are published to GHCR on each tagged release with SPDX SBOMs and keyless Cosign signatures and attestations.
- **Documented Railway template exception (`infra/paas/railway/template.json`):** Sets `RAILWAY_RUN_UID=0` so single-node 1-click deploys with an attached Railway Volume at `/var/lib/mailquilt/storage` (mounted `root:root` by Railway) pass the startup writability probe out of the box. This overrides the image's non-root uid `1000` user and weakens container isolation; operators wanting strict non-root execution or multi-replica deploys should configure `S3_*` object storage and remove both the Railway Volume and `RAILWAY_RUN_UID` (documented in `apps/docs/docs/self-hosting/railway.mdx`).
- GitHub private vulnerability reporting is on and linked from `SECURITY.md`.

## Verification

- **OWASP ASVS Level 2 (P1 verified under #42):**
  | Area | P1 Status & Evidence |
  | --- | --- |
  | V2 Authentication | Pass — Better Auth allow list, HIBP breach checks, TOTP + backup-code 2FA enforced across password, magic-link, and OAuth callbacks, lockout & rate limits, 10-minute re-confirmation across all 6 sensitive actions |
  | V3 Session Management | Pass — `HttpOnly`/`Secure`/`SameSite=Lax` cookies, pinned CSRF & Origin checks, session list/revocation, cookieless public pages |
  | V4 Access Control | Pass — path-scoped `CurrentOrganization`, `asMemberOf` RBAC, CI cross-Organization & foreign-resource-ID isolation suite, scoped hashed `mq_` API keys, suspension blocking all outbound sends |
  | V5 Validation & Encoding | Pass — Effect Schema decoding, HTML-escaped merge tags & public pages, CSV formula escaping, magic-byte image sniffing with SVG blocked, sandboxed preview iframes |
  | V6 Cryptography | Pass — AES-256-GCM row-bound credential sealing (ADR 0009), HKDF-derived HMAC-SHA-256 tokens across all 16 purposes with cross-purpose refusal and key rotation, `AUTH_SECRET` exception documented for `two_factors` |
  | V7 Error Handling & Logging | Pass — scrubbed Better Auth error-only logging (`packages/api/src/auth/log-message.ts`), redacted credentials, 90-day owner-visible security event log |
  | V8 Data Protection | Pass — no-store/no-referrer headers on token pages, write-only credentials, no PII in logs or ID-only token URLs (`track-click` carries the author's destination URL in its readable payload) |
  | V9 Communications | Pass — HSTS on HTTPS, TLS/STARTTLS enforcement on SMTP connections configured with `tls` or `starttls` (self-hosted connections may opt into `none` for local relays), HTTPS-only SNS cert validation |
  | V10–V12 Files, Business Logic & SSRF | Pass — single DNS-checked outbound guard (ADR 0010), 64 KiB/5 MiB/10 MiB body limits, 30s Postgres `statement_timeout`, strict `http:`/`https:` click-tracking redirect validation |
  | V13–V14 API & Configuration | Pass — strict CSP, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, no CORS, pinned catalog with 7-day release age, CodeQL/audit/SBOM/Cosign |
  - Follow-up non-release-blocking hardening items are tracked in #227; hosted plan send-volume caps and soft buffers (#153) shipped in P2 under #501 and #513.
- **OWASP ASVS Level 2 (P2 delta verified under #514):**
  | P2 Surface | ASVS Areas | Status & Evidence |
  | --- | --- | --- |
  | Incoming Webhooks (`POST /api/webhooks/incoming/:token`) | V4, V6, V12, V13 | Pass — HKDF `incoming-webhook` signed URL token with cross-purpose & mixed-Org refusal (`404`), 6 constant-time signature/shared-secret auth modes (`hmac-typeform`, `hmac-tally`, `hmac-calcom`, `hmac-calendly` ±300s replay window, `hmac-custom`, `shared-secret`), AES-256-GCM row-bound write-only secrets, 64 KiB body cap (`413`), 120 req/min per-webhook rate limit (`429`), sensitive header scrubbing on captured samples, disabled/suspended/read-only blocking (`packages/core/src/incoming-webhooks/incoming-webhook-signatures.ts`, `packages/api/src/webhooks/incoming.ts`, `packages/api/test/incoming-webhooks.test.ts`, `packages/api/test/organization-isolation.test.ts`) |
  | BYO address verification (ZeroBounce, MillionVerifier, Bouncer) | V6, V7, V10, V12 | Pass — fixed hosts (`api.zerobounce.net`, `api.millionverifier.com`, `api.usebouncer.com`) checked through `OutboundGuard`, `redirect: "manual"`, 10s timeout, 64 KiB response cap, Bouncer header-only `x-api-key`, write-only AES-256-GCM row-bound API key (`organizationId` + `integrationId` AAD) held as `Redacted` and never echoed in errors or logs (`packages/providers/src/address-verifier.ts`, `packages/providers/src/zerobounce.ts`, `packages/providers/src/millionverifier.ts`, `packages/providers/src/bouncer.ts`, `packages/providers/test/address-verifier.test.ts`, `packages/api/test/zerobounce-integration.test.ts`) |
  | ZIP platform-export importer | V5, V12 | Pass — 10 MiB upload cap, 64-entry cap, 25 MiB per-entry / 50 MiB total `maxOutputLength` decompression bounds, >100:1 compression-ratio bomb detection, zip-slip / absolute / drive / NUL / non-UTF-8 path rejection, symlink & special-file rejection, encrypted / ZIP64 / multi-disk / nested-archive rejection, CRC-32 & exact-size checks (`packages/db/src/helpers/zip-reader.ts`, `packages/db/src/helpers/zip-reader.test.ts`, `packages/api/test/platform-imports.test.ts`) |
  | `/api/internal/tls-allow` reverse-proxy ask endpoint | V2, V4, V8, V13 | Pass — disabled (`404`) when `TLS_ALLOW_SECRET` is unset, SHA-256 + `timingSafeEqual` Bearer comparison, single `domain` param validation, blocked (`404`) on `PUBLIC_PAGES_URL`, `no-store`/`no-referrer`/`noindex` headers, returns `200` strictly for `APP_URL`, `PUBLIC_PAGES_URL`, or active non-suspended Organizations with verified Tracking Domains (`packages/api/src/tracking/tls-allow.ts`, `packages/api/test/tracking-domain.test.ts`) |
  | Transactional Messages & Automation signed tokens | V4, V6, V8 | Pass — Transactional Messages never emit marketing unsubscribe/tracking links and enforce bounce/complaint Suppressions synchronously; Automation Send Steps use HKDF-derived `unsubscribe`, `track-open`, and `track-click` tokens with 4-part payloads; 15×15 cross-purpose refusal verified (`packages/core/src/security/signed-tokens.test.ts`, `packages/core/src/delivery/tracking.ts`, `packages/core/src/campaigns/unsubscribe.ts`, `packages/api/test/transactional.test.ts`, `packages/api/test/automations.test.ts`, `packages/api/test/tracking.test.ts`) |
  | Creem billing webhooks & API adapter | V6, V7, V12, V13 | Pass — hosted-only `POST /api/webhooks/creem` (`404` when self-hosted/unconfigured), 256 KiB cap (`413`), constant-time HMAC-SHA256 `creem-signature` verification (`401`), atomic `(provider, event_id)` deduplication in `billing_webhook_events` inside state-transition transactions, `OutboundGuard` + `redirect: "manual"` + 15s timeout + 128 KiB cap + HTTPS URL validation + secret redaction on outbound Creem calls (`packages/api/src/webhooks/creem.ts`, `packages/providers/src/creem.ts`, `packages/providers/test/creem.test.ts`, `packages/api/test/billing.test.ts`) |
  | Billing Account multi-Org isolation & hosted metering | V4, V11, V13 | Pass — Agency Billing Accounts preserve strict `CurrentOrganization` repository isolation (ADR 0007) across sibling Organizations; `organizationBreakdown` is scoped to Organizations the caller belongs to (or Billing Account owner); session-only RBAC (`member` read, `owner` mutate, `InstanceAdmin` for `/api/instance/billing-accounts/*`); hosted monthly send-volume allowances, 80%/100% alerts, 110% soft buffers, `read_only` write blocking, and `>10M` admin verification enforced (`packages/db/src/repositories/billing-accounts.ts`, `packages/api/test/billing.test.ts`, `packages/api/test/billing-usage.test.ts`, `packages/api/test/endpoint-auth-matrix.test.ts`, `packages/api/test/organization-isolation.test.ts`) |
- **CI security suites:** tenant isolation covering every tenant endpoint in `MailquiltApi` plus foreign resource IDs and mixed-org signed tokens (`organization-isolation.test.ts`), signed-token tampering and 16×16 cross-purpose refusal across all 16 purposes (`signed-tokens.test.ts` + route suites), rate limits, 10-minute re-confirmation across all 6 sensitive actions, SSRF blocking (SMTP, IMAP, SNS, Mailgun, Postmark, SendGrid, ZeroBounce, MillionVerifier, Bouncer, Creem), ZIP bomb/traversal defenses, `/api/internal/tls-allow` Bearer auth, Better Auth allow list, Creem webhook signatures & replay deduplication, Billing Account isolation & metering, and suspension enforcement across all outbound send paths.
- A security review on every pull request that touches authentication, public endpoints or outbound requests.
- A paid external penetration test once paid revenue can cover it (P4).
