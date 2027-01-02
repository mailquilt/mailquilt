# Mailquilt

Mailquilt is an open-source, flat-price email platform for SaaS teams, newsletters, and agencies that puts campaigns, visual automations, and transactional email in one workspace. Run it on EU-hosted [Mailquilt Cloud](https://mailquilt.com) or self-host the AGPL-3.0 core on Docker and PostgreSQL 18 with no license key and no send caps, sending through your own provider (**Amazon SES**, **Lettermint (EU)**, **Mailgun**, **Postmark**, **SendGrid**, or **SMTP**) at wholesale rates with zero markup.

Try the visual email builder with no sign-up in the [live playground](https://editor.mailquilt.com/playground), or browse the [documentation](https://mailquilt.com/docs) and [comparisons](https://mailquilt.com/compare).

## What ships in v0.14.0

See [CHANGELOG.md](CHANGELOG.md) for tagged release history and [ROADMAP.md](ROADMAP.md) for upcoming milestones (`v1.0.0` Cloud GA through `v1.4.0`).

| Area | Shipped capabilities (`v0.14.0`) |
| --- | --- |
| **Writing & Templates** | Writing-first visual Campaign Studio (`simple` sheet + `studio` mode) with autosave, Markdown, MJML, and raw HTML editors, living Brand Kit guardrails, locked brand regions, synced reusable blocks, first-class Multilingual Template & Campaign Variants (50 locales, RTL `<bdi>` isolation), Draft/Published versioning, `102 KiB` Gmail clip meter, Apple Intelligence opening lint, and optional bring-your-own-key AI writing. |
| **Campaigns & A/B Tests** | Live-SQL Segments v2, Lists, Tags, Verified-Human-Click A/B testing with auto-winner selection, time-zone scheduling, progressive warm-up ramps, 50 recipient locales (4 RTL), customizable legal footers (`§ 5 DDG`), Growth Analytics, and a sandboxed Public Web Archive with RSS 2.0. |
| **Agency Multi-Org** | Isolated client Organizations under one login, AWS SES Tenant Isolation (SESv2 `TenantName`, per-tenant suppressions), Unified Multi-Org Health Dashboard & per-Org send quotas, zero-seat canvas Client Proofing & signed live Campaign Report links, cross-org Blueprint/Template/Segment/Automation cloning, and self-serve Org ownership transfer. |
| **Deliverability Brakes** | Live DKIM and DMARC send gates, Domain Connect 1-click DNS, custom Tracking Domains and custom Public Pages Domains with Caddy on-demand TLS, Automated Sunset Policies on verified-human engagement, Sample-first sends, `2.0%` hard-bounce / `0.08%` complaint auto-pause, per-ISP reports, and per-event bot-click filtering (Verified Human CTR). |
| **Automations & Events** | Acyclic immutable DAG journeys (`event.*` merge tags, `wait_for_event`, Exit-on-Event Goals, UTM-safe Link Triggers with in-editor picker, A/B splits, dry-run simulator), Contact Events API (`/identify` & `/track`), 13 signed Incoming Webhook provider presets + 3 open standards (including 1-click Stripe sync + SaaS blueprints), and signed Outbound Webhooks with retry UI. |
| **Transactional & SMTP** | Priority `202 Accepted` Transactional Messages API with 24h idempotency, attachments/CID, CC/BCC, batch sends, scheduling, replay, sandbox mode, configurable `0–365 day` body redaction, and an opt-in authenticated STARTTLS SMTP relay. |
| **Providers & Migration** | Native Amazon SES (1-click CloudFormation + SNS + health polling), EU Lettermint, Mailgun, Postmark, SendGrid, and SMTP (RFC 3463 `5xx`, IMAP DSN/ARF, signed feedback webhooks). Importers for Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk, and CSV, plus built-in MX/disposable checks and your own ZeroBounce, MillionVerifier, or Bouncer keys. |
| **Developers & AI Agents** | Scoped `mq_…` API keys, OpenAPI 3.1 spec (311 operations across 240 paths), MIT `@mailquilt/sdk` (17 namespaces), standalone `mailquilt` CLI, four Agent Skills, and a remote OAuth 2.1 CIMD MCP server (`/mcp`) with mandatory human browser approval before sending. |
| **Global Privacy & Security** | Preference Center Snooze, Public Topics & email frequency controls, 6-locale dashboard UI (`en`, `de`, `fr`, `es`, `it`, `pt`), Per-Contact default-off tracking (Quebec Law 25 & CNIL), CASL implied-consent expiry & cookieless `/reconfirm`, India DPDPA readiness (365-day default security/consent logs, Consent Manager withdrawal webhook, notice/grievance disclosures), GDPR keyed-hash Suppressions ([ADR 0049](docs/adr/0049-keyed-hash-suppressions.md)) & downstream SES/Mailgun/Postmark/SendGrid suppression sync, Org-required 2FA, hCaptcha alongside self-hosted ALTCHA & Turnstile, row-bound AES-256-GCM credentials with automatic boot re-sealing, and 1-click Coolify, Dokploy, Openship, Cloudron, Railway, and PikaPods templates. |

## Run it with Docker

You need Docker with Compose. [compose.yaml](compose.yaml) runs the published multi-arch (`linux/amd64`, `linux/arm64`) non-root image from GHCR alongside Postgres.

Download [compose.yaml](compose.yaml) and create a `.env` file next to it:

```sh
# Pin a release tag such as 0.14.0 in production (defaults to latest, Bun JIT;
# append -aot such as latest-aot / 0.14.0-aot for the experimental low-RAM AOT image)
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
