# Mailquilt

Mailquilt is an open-source email platform for newsletters, automations and transactional email. It provides the interface and logic; every email is delivered through a sending service you connect yourself, such as your own SMTP server.

It runs anywhere Docker runs, backed by Postgres with built-in local disk image storage (and optional S3-compatible object storage).

## Status

**v0.9.0** is Mailquilt's latest open-source release (Phase 2b Wave 1: fast-ack provider webhook queues, SES health polling and bounce-loop preflight, tightened `0.08%`/`2.0%` deliverability guardrails, per-ISP Campaign reports and `List-Id` headers, lifted content limits with a 102 KiB Gmail clip meter and preheader, 50 recipient locales with RTL and customizable legal footers, Signup Form v2 with self-hosted ALTCHA and immutable `consent_artifacts`, per-event NHI bot-click filtering with Verified Human CTR, Automations v2, and Segments v2). See [CHANGELOG.md](CHANGELOG.md) for release notes and [ROADMAP.md](ROADMAP.md) for what comes next.

What works today:

- First-run setup, which creates the instance admin. Sign-up is invite-only by default, with email verification, magic links, optional Google/GitHub OAuth, password reset, Have I Been Pwned checks, and optional TOTP two-factor sign-in.
- Organizations with role-based access (`owner`, `admin`, `member`), signed invitations, security event logs, and scoped Bearer API keys (`mq_…`) with a generated OpenAPI 3.1 spec (200 operations).
- Contacts (detail pages, email editing, manual Subscription actions, safe deletion, append-only consent logs, per-Contact GDPR JSON exports, typed custom fields), Lists (detail pages, double opt-in, hosted signup forms), flat Tags with bulk actions, live-SQL Segments (including Event predicates), and Suppressions.
- Switcher file-export importers for Mailchimp (ZIP/CSV), Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk, and standard CSV, plus built-in address checks (MX, throwaway domains, role addresses, signup typo hints) and optional BYO ZeroBounce, MillionVerifier, or Bouncer verification with 90-day result reuse.
- Sending Domains with live DKIM and DMARC verification, guided Tracking Domain CNAME verification (with 1-click Cloudflare DNS push and Caddy on-demand TLS support), plus native Provider Connections for Amazon SES (1-click CloudFormation + SNS webhooks), Mailgun (US/EU + HMAC webhooks), Postmark (Broadcast/Transactional streams + webhooks), SendGrid (Email API v3 + ECDSA Event Webhooks), and SMTP (one-click presets including Resend, Brevo, Microsoft 365, and Cloudflare Email for transactional sending, synchronous `5xx` bounce classification, optional IMAP DSN/ARF bounce polling with VERP, and signed feedback webhooks).
- Visual, MJML, and raw HTML Templates with built-in local disk or S3-compatible image uploads.
- Campaigns targeting Lists and Segments (with exclusions), duplication, immediate or time-zone scheduled sends, Sample-first sending and automatic bounce/complaint pause guardrails, pause/resume/cancel, unsubscribe and preference-center public pages, open/click tracking, delivery reports, and per-link click reporting.
- Contact Events API (`evt_…`), Incoming Webhooks (`whk_…`) with HMAC presets (Typeform, Tally, Cal.com, Calendly, custom) and visual JSON-path mapping, priority Transactional Messages API (`trx_…`), and Core Automations (`aut_…`) with an acyclic visual flowchart builder, immutable versions, and Run reporting.
- Priority `pg-boss` sending queues (`send-transactional`, `send-automation`, `send-campaign-scale`, `send-campaign`) with bounded sliding-window Campaign dispatch (4 batches on the standard lane, 12 on the hosted Scale lane), plus hosted-only Billing Accounts (`bac_…`), Creem billing, monthly send-volume metering, and GDPR DPA/subprocessor pages (completely bypassed when self-hosted).

Next up in Phase 2b (`v0.10.0` → `v0.11.0` → Mailquilt Cloud GA `v1.0.0`): native EU-sovereign Lettermint provider and progressive domain/IP warm-up ramps, remote OAuth MCP server, CLI, SDK & Agent Skills, transactional parity and template versioning (`v0.10.0`), writing-first visual Campaign studio with full `@mailquilt/editor` capability wiring, Command Palette, native Stripe/SaaS billing sync, and human-click Campaign A/B testing (`v0.11.0`), and the Agency Multi-Org Suite (SES Tenant Isolation, Multi-Org Health Dashboard, zero-seat canvas client proofing, locked brand regions) plus global privacy and EU Cloud sovereignty (`v1.0.0`).

## Run it with Docker

You need Docker with Compose. [compose.yaml](compose.yaml) runs the published multi-arch (`linux/amd64`, `linux/arm64`) non-root image from GHCR alongside Postgres.

Download [compose.yaml](compose.yaml) and create a `.env` file next to it:

```sh
# Pin a release tag such as 0.9.0 in production (defaults to latest, Bun JIT;
# append -aot such as latest-aot / 0.9.0-aot for the experimental low-RAM AOT image)
MAILQUILT_VERSION=latest
# At least 32 random characters: openssl rand -base64 32
AUTH_SECRET=
# A key number and 32 random bytes in base64: echo "1:$(openssl rand -base64 32)"
ENCRYPTION_KEYS=
# Letters and digits only: openssl rand -hex 32
POSTGRES_PASSWORD=
# Where you'll open Mailquilt: http://localhost:3000 to try it on your own machine.
APP_URL=http://localhost:3000
```

On a server, set `APP_URL` to an `https` address instead, such as `https://mail.example.com`, and put a reverse proxy in front that serves it over HTTPS and forwards to the app's port (3000, or `PORT`). Compose doesn't provide one; Coolify does. Browsers drop the sign-in cookie over plain http anywhere but localhost.

Then start it:

```sh
docker compose up -d
```

Open `APP_URL` and follow the first-run setup. The header of [compose.yaml](compose.yaml) explains the self-hosting settings, [compose.hosted.yaml](compose.hosted.yaml) layers hosted and operator settings, and the [Configuration Reference](https://mailquilt.com/docs/self-hosting/configuration) documents every variable including advanced overrides.

### Deploy with Coolify

Use [compose.coolify.yaml](compose.coolify.yaml) in Coolify (paste it into a **Docker Compose Empty** resource, or connect this repository with `compose.coolify.yaml` as the compose file path). Before the first deploy, assign a custom `https://` domain to the `mailquilt` service in Coolify so `APP_URL` is HTTPS — without a configured wildcard domain, Coolify generates an `http://…sslip.io` URL and browsers drop Mailquilt's Secure sign-in cookies over plain HTTP. Coolify's magic variables route your domain to port 3000 and generate `AUTH_SECRET`, `ENCRYPTION_KEYS` (32 random bytes in base64), and the Postgres password on first deploy.

Set `CLIENT_IP_HEADER` to `X-Real-IP` behind Coolify's Traefik proxy, or `CF-Connecting-IP` if Cloudflare proxies in front of it.

### Verify a release

Each tagged release publishes multi-arch images to `ghcr.io/mailquilt/mailquilt` with BuildKit OCI SBOM/provenance attestations, keyless [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/) signatures, and per-architecture SPDX SBOMs (`mailquilt-<tag>-linux-{amd64,arm64}.spdx.json` and `mailquilt-<tag>-aot-linux-{amd64,arm64}.spdx.json` with `.sigstore.json` bundles, plus `SHA256SUMS` and `SHA256SUMS.sigstore.json`) on the GitHub Release.

Verify an image digest:

```sh
cosign verify \
  --certificate-identity-regexp='^https://github\.com/mailquilt/mailquilt/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
  ghcr.io/mailquilt/mailquilt@sha256:<digest>
```

Verify a platform image's signed SPDX SBOM attestation:

```sh
cosign verify-attestation \
  --type spdxjson \
  --certificate-identity-regexp='^https://github\.com/mailquilt/mailquilt/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
  ghcr.io/mailquilt/mailquilt@sha256:<platform-digest>
```

## Learn more

- [Documentation](https://mailquilt.com/docs): self-hosting, Provider, DNS, and API guides
- [CHANGELOG.md](CHANGELOG.md): release history
- [ROADMAP.md](ROADMAP.md): what ships now and what comes next
- [GLOSSARY.md](GLOSSARY.md): the terms Mailquilt uses, such as Organization, Contact and Provider Connection
- [docs/architecture.md](docs/architecture.md): how it's built
- [docs/security.md](docs/security.md): the threat model and its controls
- [docs/telemetry.md](docs/telemetry.md): anonymous server-side usage telemetry and how to disable it (`DISABLE_TELEMETRY=true`)
- [CONTRIBUTING.md](CONTRIBUTING.md): setting up the repo and opening a pull request
- [SECURITY.md](SECURITY.md): reporting a vulnerability privately

## License

Mailquilt's core is licensed under the [GNU Affero General Public License v3.0](LICENSE). Contributors sign a [Contributor License Agreement](CLA.md). Use of the Mailquilt name and logo is governed by [TRADEMARK.md](TRADEMARK.md).
