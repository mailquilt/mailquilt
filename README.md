# Mailquilt

Mailquilt is an open-source email platform for newsletters, automations and transactional email. It provides the interface and logic; every email is delivered through a sending service you connect yourself, such as your own SMTP server.

It runs anywhere Docker runs, backed by Postgres with built-in local disk image storage (and optional S3-compatible object storage).

## Status

**v0.11.0** is Mailquilt's latest open-source release (Phase 2b Studio & SaaS UX: writing-first visual Campaign Studio with flexible drafts and autosave, living Brand Kit guardrails, synced visual blocks, Check Mode, optional BYO-API-key AI writing assistant, `Cmd/Ctrl+K` Command Palette and Contact quick-inspect drawers, 1-click Stripe & universal billing webhooks v2 with SaaS automation blueprints, Verified-Human-Click Campaign A/B testing with auto-winner selection, `114×–163×` hot-path Postgres & rate-limit speedups, and official Openship 1-click deployment — on top of native EU-sovereign Lettermint, remote OAuth 2.1 CIMD MCP server, standalone `mailquilt` CLI, MIT-licensed `@mailquilt/sdk` and Agent Skills, transactional parity with 0-day body redaction and SMTP relay, and Domain Connect 1-click DNS). See [CHANGELOG.md](CHANGELOG.md) for release notes and [ROADMAP.md](ROADMAP.md) for what comes next.

What works today:

- First-run setup, which creates the instance admin. Sign-up is invite-only by default, with email verification, magic links, optional Google/GitHub OAuth, password reset, Have I Been Pwned checks, and optional TOTP two-factor sign-in.
- Organizations with role-based access (`owner`, `admin`, `member`), signed invitations, security event logs, scoped Bearer API keys (`mq_…`) with a generated OpenAPI 3.1 spec (266 operations), MIT-licensed `@mailquilt/sdk`, standalone `mailquilt` CLI, and a remote OAuth 2.1 CIMD MCP server (`/mcp`) with mandatory human approval gates.
- Contacts (detail pages, unified Activity Timeline, email editing, manual Subscription actions, safe deletion, append-only consent logs, immutable `consent_artifacts`, per-Contact GDPR JSON exports, typed custom fields), Lists (detail pages, double opt-in, Signup Form v2 with self-hosted ALTCHA), flat Tags with bulk actions, live-SQL Segments v2, and Suppressions (with streamed CSV export).
- Switcher file-export importers for Mailchimp (ZIP/CSV), Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk, and standard CSV, ephemeral live-API importers (Mailchimp, Kit, listmonk), HTML/MJML template migration importer, plus built-in address checks (MX, throwaway domains, role addresses, signup typo hints) and optional BYO ZeroBounce, MillionVerifier, or Bouncer verification with 90-day result reuse.
- Sending Domains with live DKIM and DMARC verification, guided Tracking Domain CNAME verification (with Domain Connect 1-click DNS setup, ephemeral Cloudflare DNS push, and Caddy on-demand TLS support), plus native Provider Connections for Amazon SES (1-click CloudFormation + SNS webhooks + health polling & bounce-loop preflight), EU-sovereign Lettermint (Broadcast + Transactional routes + HMAC webhooks), Mailgun (US/EU + HMAC webhooks), Postmark (Broadcast/Transactional streams + webhooks), SendGrid (Email API v3 + ECDSA Event Webhooks), and SMTP (one-click presets including Microsoft 365 and transactional-only presets for Resend, Brevo, and Cloudflare Email, synchronous `5xx` bounce classification, optional IMAP DSN/ARF bounce polling with VERP, and signed feedback webhooks).
- Visual, Markdown, MJML, and raw HTML Templates with Draft/Published versioning, safe bounded Liquid loops/conditionals, Brand Kit, Saved Reusable Blocks, 102 KiB Gmail clip meter, Apple Intelligence lint, and automatic image compression/resizing stored on local disk or S3-compatible object storage.
- Campaigns authored in the writing-first visual Campaign Studio (`simple` writing sheet or `studio`, Markdown, or HTML with flexible drafts, autosave, living Brand Kit defaults, synced visual blocks, Check Mode, and optional BYO-API-key AI writing), targeting Lists and Segments (with exclusions), Verified-Human-Click A/B testing with auto-winner selection, duplication, immediate or time-zone scheduled sends, progressive multi-day warm-up send ramps, Preflight Checker, Auto UTM tagging, Sample-first sending and `2.0%`/`0.08%` Auto-pause guardrails, pause/resume/cancel, 50 recipient locales (4 RTL) with customizable legal footers, Verified Human CTR (per-event NHI bot-click filtering), per-ISP and per-link click reports, Growth Analytics, and a sandboxed Public Web Archive with RSS 2.0.
- Contact Events API (`evt_…`) with Segment-compatible `/identify` and `/track` aliases, signed Incoming Webhooks v2 (`whk_…`, including 1-click Stripe & SaaS billing sync + automation blueprints) and Outbound (`owh_…`) Webhooks with delivery/failed-job retry UI, `Cmd/Ctrl+K` Command Palette and Contact quick-inspect drawers, priority Transactional Messages API (`trx_…`, with attachments/CID, CC/BCC, batch, scheduling, replay, sandbox, 0-day body redaction, analytics, and an opt-in authenticated SMTP submission relay), and Automations v2 (`aut_…`, with `event.*` merge tags, `wait_for_event`, Exit-on-Event Goals, list and A/B split steps, Markdown send steps, and dry-run simulation).
- Priority `pg-boss` sending queues (`send-transactional`, `send-automation`, `send-campaign-scale`, `send-campaign`) with `LISTEN`/`NOTIFY`, bounded sliding-window Campaign dispatch, optional horizontal `api`/`worker` split with Redis and PgBouncer, plus hosted-only Billing Accounts (`bac_…`), Creem billing, monthly send-volume metering, and GDPR DPA/subprocessor pages (completely bypassed when self-hosted).

Next up in Phase 2b (`v0.12.0` → `v0.13.0` → `v0.14.0` → Mailquilt Cloud GA `v1.0.0`): Agency Multi-Org Suite (`v0.12.0`), Global Privacy & Statutory Compliance (`v0.13.0`), Preference Retention, Custom Public Domains & Dashboard i18n (`v0.14.0`), and EU Cloud sovereignty & Cloud GA (`v1.0.0`).

## Run it with Docker

You need Docker with Compose. [compose.yaml](compose.yaml) runs the published multi-arch (`linux/amd64`, `linux/arm64`) non-root image from GHCR alongside Postgres.

Download [compose.yaml](compose.yaml) and create a `.env` file next to it:

```sh
# Pin a release tag such as 0.11.0 in production (defaults to latest, Bun JIT;
# append -aot such as latest-aot / 0.11.0-aot for the experimental low-RAM AOT image)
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
