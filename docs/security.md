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
- **Sign-in methods:** email and password (with email verification required), magic link (single-use, hashed token at rest, delivered via System Mailer, respecting invite-only rules without revealing account existence), and opt-in Google and GitHub OAuth (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, with `/callback/:id` restricted to `google` and `github`), all behind the Better Auth allow list (#32; dashboard UI follows). Candidate passwords on sign-up and password reset are checked against Have I Been Pwned's k-anonymity SHA-1 prefix API with `Add-Padding: true`; network or API failures fail open with a warning log so an upstream outage or offline self-host never blocks sign-up or resets.
- **Two-factor sign-in:** optional in P1 (authenticator app TOTP plus single-use backup codes, #33; dashboard UI follows). Enrolment requires the account's password and a valid authenticator code before sign-in requires the second factor. TOTP secrets and backup codes are stored encrypted at rest; `/two-factor/get-totp-uri` and the email/SMS OTP endpoints stay disabled and outside the allow list. A sign-in challenge allows 5 tries, and 10 consecutive failed verifications lock the account for 15 minutes. Organizations can require it from P2.
- **Responses don't reveal whether an account exists.**
- **Cookies:** httpOnly, Secure, SameSite=Lax. Better Auth's origin and CSRF checks are pinned on, because Better Auth turns both off when `NODE_ENV` is `test` or `TEST` is set, and `trustedOrigins` is explicit. API tests show a signed-in change from another site, such as a sign-out, is refused, and so is a sign-in that would send the person to another site (#155).
- **Sessions:** members can list their active sessions (`GET /api/auth/list-sessions`) and sign out individual sessions (`POST /api/auth/revoke-session`) or all other sessions (`POST /api/auth/revoke-other-sessions`), with cross-origin writes refused and revocation scoped to the signed-in user (#32; dashboard UI follows).
- **Client IP header** is set explicitly: `cf-connecting-ip` on Cloudflare, the reverse proxy's header (`CLIENT_IP_HEADER`) on Docker, and the directly connected peer when Docker has no proxy. The default `x-forwarded-for` can be forged by clients, so Better Auth never reads it.
- **Re-confirmation** (planned, #35): sensitive actions need a sign-in within the last 10 minutes, and Organization owners get an email:
  - adding or changing a Provider Connection
  - creating an API key
  - exporting Contacts
  - inviting a member or changing a role
  - turning off 2FA
  - deleting the Organization
- **Hosted** (planned, #38): Turnstile on sign-up and sign-in.
- **Self-hosted:** invite-only by default; a first-run wizard creates the instance admin.

### Authorization and tenant isolation

- Every Organization-scoped endpoint declares its required role (`owner`, `admin`, or `member`) in `asMemberOf`. A non-member gets 404 (`OrganizationNotFound`); a member below the required role gets 403 (`InsufficientRole`). Owners manage members, roles and invitations (an Organization always keeps at least one owner); admins and owners manage Provider Connections, Sending Domains and the Organization's postal address; all members read the Organization and manage Contacts, Lists, Suppressions and Campaigns (#34; dashboard UI follows).
- Invitations are sent through the System Mailer with an HMAC-signed token (`purpose: "invitation"`, holding only the invitation ID, expiring after 7 days). Accepting an invitation requires a signed-in account whose email address matches the invitation. On an invite-only install, sign-up is permitted only for an email address with a pending, unexpired invitation (#34).
- Every endpoint for one Organization's data names it in the path and checks the caller's membership on every request. A non-member gets the same 404 as for an Organization that doesn't exist ([ADR 0007](adr/0007-tenant-endpoints-name-the-organization-in-the-path.md)). The exceptions are unsubscribe, preferences, double opt-in confirmation, public signup pages (`/subscribe/:slug`), and invitation preview and acceptance, which are reached before a caller is a member: for unsubscribe, preferences, confirmation and invitations the signed token governs access (accepting an invitation also requires a signed-in account whose email matches the invitation), and a public signup page acts only on a List whose signup form a member explicitly enabled, never reveals whether an address is already subscribed, opted out or Suppressed, and never re-subscribes opted-out Contacts. An unsubscribe link changes only the named Contact's Subscriptions to that Campaign's Lists and their Opt-out; a preferences link changes only that Contact's existing Subscriptions and their Opt-out, and can lift it; a confirmation link expires after 7 days and confirms only a pending Subscription (ADR 0016).
- Every repository method for tenant data requires the Organization from the request context.
- A CI test suite attempts cross-Organization reads and writes, and fails when an endpoint for one Organization's data has no case in it.
- A write that uses the session cookie is refused when its `Origin` is another site.
- **API keys** (planned, #37):
  - shown once and stored as a hash
  - `mq_` prefix, so GitHub secret scanning catches leaks
  - scoped, with last-used time and revocation
  - not usable from browsers (no CORS)

### Rate limiting

One `RateLimiter` port is used everywhere, including by Better Auth through its custom storage. Better Auth's default in-memory store is never used, and limits are on in every environment.

| Key | Applies to | Default (tunable) | Status |
| --- | --- | --- | --- |
| IP | Sign-in | 5 per minute | Built |
| Account | Sign-in | 20 per hour | Built |
| IP | Two-factor endpoints | 3 per 10 seconds | Built |
| User | Test emails through a Provider Connection | 10 per 10 minutes | Built |
| Email address | Password reset, magic link | 3 per hour | Built |
| IP | Public signup form | 10 per minute | Built |
| API key | Public API | 600 per minute | Built |
| User | Dashboard API | 300 per minute | Built |
| Organization | Imports and sending | Self-hosted: Provider Connection sending rate (#18) and per-import limits (#28), no extra cap; hosted fair-use caps wait for hosted plans | Built (self-hosted); hosted plans TBD |

Backends are listed in [architecture.md](architecture.md#deployment-targets).

### Public endpoints

- **Signed tokens:** a link in an email carries a token signed with HMAC-SHA-256 under a key derived from `ENCRYPTION_KEYS` for its purpose, so it rotates with that setting (ADR 0016). Its payload holds IDs only, never an address, and IDs aren't sequential. Unsubscribe, preferences, double opt-in confirmation and Organization invitation links use it now (#12, #13, #29, #34), and so do SES notifications URLs (#19) and bounce addresses (#21), whose compact form is lowercase with an 80-bit tag (ADR 0021); tracking tokens will (#23).
- **Unsubscribe, preferences and confirmation pages** send `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and a Content Security Policy that loads nothing from elsewhere, because the token is in the address. They escape every value they show.
- **Public signup pages (`/subscribe/:slug`)** (#30):
  - Act only on Lists whose signup form a member explicitly enabled; unpublished slugs return 404.
  - Protected by the `Captcha` port: Cloudflare Turnstile when configured (`TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`, required when `MAILQUILT_HOSTED=true`), and a hidden honeypot field otherwise.
  - Rate-limited to 10 submissions per minute per client IP (read from the configured trusted proxy header or peer address).
  - Double opt-in is on by default for new Lists on hosted installs (`MAILQUILT_HOSTED=true`); members can turn it off per List.
  - All List, Organization and form content is HTML-escaped, CSP allows `https://challenges.cloudflare.com` only when Turnstile is active, and responses never reveal whether an email is already subscribed, opted out or Suppressed (and never re-subscribe opted-out Contacts).

Planned, with the features they protect.

- **Click redirects** (#23) go only to the URL inside the signed token, so they can't be used as open redirects.
- **hCaptcha** as an alternative to Turnstile from P2. No reCAPTCHA.
- **Separate public domain on hosted** (#38): public pages are served from a domain that never receives cookies. On a single-domain self-host, archive pages are sent with `Content-Security-Policy: sandbox`.
- **"Report abuse"** (#38) link on hosted public pages; a super-admin can suspend an Organization.

### Incoming webhooks

SES's bounces and complaints arrive through SNS at a URL per SES Provider Connection (#19, [ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md)).

- The URL carries a signed token naming the Organization and the connection, since SNS's signature doesn't say whose topic a message came from. It's the only credential, so the URL is a secret.
- SNS's signature is verified, versions 1 (SHA-1) and 2 (SHA-256). The signing certificate URL must be HTTPS on `sns.<region>.amazonaws.com`, not just any `amazonaws.com` host, which an S3 bucket could be; so must a subscription's `SubscribeURL`.
- Replay protection: a message SNS first sent more than an hour ago is refused, and each SNS message ID is recorded for that hour, so a copy changes nothing.
- A message's ID, delivery event and Suppression are written in one transaction, so a failure leaves nothing and SNS's next try records it whole.
- A bounce or complaint acts only on an email the Organization sent, found by the message ID SES gave it.

Bounces to an SMTP connection's bounce address arrive by email, through Email Routing on `BOUNCE_DOMAIN`, at the Worker's `email()` handler (#21, [ADR 0021](adr/0021-a-bounce-address-carries-a-compact-signed-token-naming-the-email.md)).

- The address's token names the Organization, Campaign and Contact, signed for the purpose `bounce`. It's the only credential: an address that's forged, unsigned or at another domain changes nothing.
- Only a delivery status report saying delivery failed counts, and only for a recipient whose `Final-Recipient` is the address the email went to, so one member of an alias bouncing doesn't Suppress the alias. Auto-replies, delay reports and anything else are ignored, and so is any email over 1 MiB, unread.
- A bounce records one event per email and kind, so a copy changes nothing, and acts only on the email its address names.
- The handler logs what it did with each email, never the address, which holds the token.

### Outbound requests (SSRF)

All of these go through one outbound guard:

- SMTP hosts
- SNS signing certificates and subscription confirmations (#19), which connect by name after the check, since the host is always SNS's own; they follow no redirects, time out after 10 seconds and read at most 16 KB
- planned, as each is built: outgoing webhooks, RSS fetches, image import from a URL (#25)

SES requests don't need it: they go only to SES's own endpoint for the connection's Region, `https://email.<region>.amazonaws.com`, and a Region is checked to be letters, hyphens and a number before it's saved, so a member can't point one at another host (#18). Neither do Cloudflare Email requests: they go only to Cloudflare's API, `https://api.cloudflare.com/client/v4/accounts/<account ID>/email/sending/send`, and an account ID is checked to be 32 hexadecimal characters before it's saved, so it can't change the path (#20).

The guard blocks private, link-local, loopback and cloud metadata addresses. It checks every address after DNS resolution, and the connection goes to the address it checked, so a second DNS answer can't redirect it ([ADR 0010](adr/0010-outbound-connections-go-to-the-address-the-guard-checked.md)). On Workers, SMTP connects by name after the check, because Cloudflare starts TLS only on a socket opened by name; a deployed Worker reaches only the public internet (`wrangler dev` can reach the local network), so a second answer can't lead anywhere the check would have refused. It limits how long a connection may take; HTTP fetches, once there are any, also get limits on redirects and response size.

- **Hosted** (planned, #38): always on.
- **Self-hosted:** private networks and loopback are allowed by default (internal SMTP relays are normal), and `BLOCK_PRIVATE_NETWORKS=true` turns the block on. Cloud metadata, link-local and reserved addresses are refused either way.

Outgoing webhooks, once built, are HMAC-signed with a timestamp.

### Content and files

- Email previews render in a sandboxed iframe with no scripts.
- The merge-tag language cannot execute code, and Contact values are HTML-escaped (planned, #26).
- Uploads are images only, size-limited, sniffed for type, with SVG blocked. They're served with `Content-Disposition` and `nosniff` (planned, #25).
- CSV imports are size-limited and streamed (planned, #28). CSV exports escape cells starting with `=`, `+`, `-` or `@` (planned, #36).

### Secrets and personal data

- Saved Provider credentials go only to the server they were entered for: changing a connection's host, port or encryption needs them entered again.
- Provider credentials are encrypted with AES-256-GCM under a versioned key from `ENCRYPTION_KEYS`, bound to their row so a copied value doesn't open elsewhere ([ADR 0009](adr/0009-secrets-are-sealed-under-versioned-keys-bound-to-their-row.md)). They are write-only in the API and held as Effect `Redacted` values so they never reach logs.
- Logs never contain email addresses or message content.
- Delivery events reference Contacts by ID. Deleting a Contact will anonymize their history; Contacts can't be deleted yet.

### Transport and headers

Planned (#38): HSTS, a strict CSP on the dashboard, `frame-ancestors 'none'` and Referrer-Policy. Neither app sends them yet. Neither sends CORS headers, so other origins can't read API responses.

### Resource limits

- Request body size limits and maximum page sizes. Import size limits are planned (#28).
- Postgres `statement_timeout` is set to 30 seconds for the database role in Mailquilt's database, so every pool connecting as it (Node, pg-boss and Hyperdrive) enforces it without connection startup parameters. Migrations clear it for their own transaction (`SET LOCAL statement_timeout = 0`) so a slow migration or a replica waiting behind one isn't cut short (#154).
- Hosted runs behind Cloudflare (planned, #38).

### Visibility

- **Security event log** (planned, #35; core, 90 days, visible to owners): sign-ins, failed sign-ins, 2FA changes, API key and Provider Connection changes, exports, role changes.
- The full audit log of every change is an `ee/` feature (P4).

### Supply chain and release

- Exact version pins in one pnpm catalog, and a `minimumReleaseAge` of 7 days.
- Dependencies are updated deliberately by hand. Dependabot alerts and `pnpm audit` in CI flag vulnerable versions.
- CI runs `pnpm audit`, CodeQL and secret scanning.
- Multi-arch (`linux/amd64`, `linux/arm64`) Docker images on a minimal Alpine base run as the non-root `node` user and are published to GHCR on each tagged release with SPDX SBOMs and keyless Cosign signatures and attestations.
- GitHub private vulnerability reporting is on and linked from `SECURITY.md`.

## Verification

- OWASP ASVS Level 2 checklist, reviewed at the end of each phase (P1's is #42).
- CI security suites: tenant isolation, rate limits, SSRF blocking, Better Auth endpoints outside the allow list. Token tampering comes with the first signed token (#12).
- A security review on every pull request that touches authentication, public endpoints or outbound requests.
- A paid external penetration test once paid revenue can cover it (P4).
