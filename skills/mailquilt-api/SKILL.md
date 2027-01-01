---
name: mailquilt-api
description: Use when calling Mailquilt's OpenAPI 3.1 REST API directly over HTTP for Contacts, Lists, Segments, Tags, Events, Templates, Campaigns, Automations, Transactional Messages, Suppressions, Images, Contact Imports, or Outbound Webhooks. Covers bearer auth, scopes, binary uploads, 0-day redaction, deliverability guardrails, and webhook verification.
---

# Mailquilt REST API

Use this skill when making direct HTTP requests against a Mailquilt Cloud or self-hosted Mailquilt instance.

## Base URL and Tenant Scoping

- All **143 bearer-authenticated operations across 16 tags** live under `/api/organizations/{organizationId}/...` where `organizationId` is a TypeID (`org_...`).
- Unauthenticated health checks live at `GET /health`.
- The canonical OpenAPI 3.1 specification is published at `https://mailquilt.com/specs/openapi.json` (checked into `apps/docs/public/specs/openapi.json`).

## Authentication and Scopes

- Server-to-server requests authenticate with a scoped Organization API key via: `Authorization: Bearer $MAILQUILT_API_KEY`
- API keys are rate-limited to **600 requests per minute per key**, and CORS is disabled on API-key requests.
- Never hardcode raw API keys in source files, docs, or shell history; always reference `$MAILQUILT_API_KEY`.
- Cookie/session-only admin endpoints (Account, Organization admin and Ownership Transfers, Cross-Organization Cloning, Billing and Multi-Org Health/Quotas, Members, Invitations, API Keys, Incoming Webhooks, Operations, MCP approvals/grants, Provider Connections, Integrations, Sending Domains, Security Events, Instance admin, `contacts.export`, `contactImports.liveLists`/`livePull`, `templates.checkLinks`, and `campaigns.testSend`) reject API keys with `401 SignInRequired`.

### Valid API Key Scopes

Grant the minimum scopes required for each integration:

| Resource               | Read scope           | Write / action scope |
| ---------------------- | -------------------- | -------------------- |
| Contacts               | `contacts:read`      | `contacts:write`     |
| Lists                  | `lists:read`         | `lists:write`        |
| Segments               | `segments:read`      | `segments:write`     |
| Tags                   | `tags:read`          | `tags:write`         |
| Events                 | `events:read`        | `events:write`       |
| Campaigns              | `campaigns:read`     | `campaigns:write`    |
| Templates              | `templates:read`     | `templates:write`    |
| Suppressions           | `suppressions:read`  | `suppressions:write` |
| Transactional Messages | `transactional:read` | `transactional:send` |
| Automations            | `automations:read`   | `automations:write`  |
| Outbound Webhooks      | `webhooks:read`      | `webhooks:write`     |

## Transactional Messages, `sandbox: true`, and 0-Day Redaction

```bash
curl -X POST "$MAILQUILT_URL/api/organizations/$MAILQUILT_ORG_ID/transactional/send" \
  -H "Authorization: Bearer $MAILQUILT_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1042" \
  -d '{
    "fromEmail": "receipts@example.com",
    "to": "ada@example.com",
    "templateId": "tpl_01h455vb4pex5vsknk084sn02q",
    "variables": { "order_number": "1042" },
    "bodyRetentionDays": 0,
    "sandbox": false
  }'
```

- Provide either `templateId` (with `variables`) or inline `html` + `subject`, never both.
- Templates with `requiredVariables` validate synchronously against the published version (`422 TemplateVariablesInvalid` on missing/invalid keys).
- Pass `"sandbox": true` for zero-cost dry-run validation (executes DNS, Suppression, attachment, and variable checks without calling a Provider or consuming billing quota).
- **0-day body redaction (`bodyRetentionDays: 0`):** Immediately wipes `html`, `text`, and `attachments` upon terminal delivery (`sent`, `failed`, `cancelled`, `sandbox`). **WARNING: Never put OTPs, password-reset tokens, magic links, or PHI/PII in `subject` — `subject` is retained in delivery metadata even under 0-day body redaction.**
- Use `POST /api/organizations/{organizationId}/transactional/send-batch` for atomic 1–100 message batches with per-item `idempotencyKey`.

## Segment-Compatible `/identify` & `/track` and Events

- `POST /api/organizations/{organizationId}/identify` — Segment-compatible Contact upsert and trait sync (`contacts:write`).
- `POST /api/organizations/{organizationId}/track` — Segment-compatible Event ingestion with 24-hour `messageId` deduplication (`events:write`).
- `POST /api/organizations/{organizationId}/events` — native Mailquilt Event ingestion with 24-hour `idempotencyKey` deduplication (`events:write`).

## Binary Upload Routes (Non-JSON Bodies)

Two bearer-authenticated endpoints accept raw binary request bodies (never `JSON.stringify` their payload):

- `POST /api/organizations/{organizationId}/contact-imports` (`contacts:write`) — accepts `text/csv`, `text/plain`, `application/zip`, `application/x-zip-compressed`, or `application/octet-stream` with optional `?filename=` and `?sourcePlatform=` query params.
- `POST /api/organizations/{organizationId}/images` (`campaigns:write`) — accepts `image/png`, `image/jpeg`, `image/gif`, `image/webp`, or `application/octet-stream` (up to 5 MiB, magic-byte validated; SVG rejected) with optional `?filename=`.

## Providers, Deliverability Guardrails, and Compliance

- **Provider routing:** **Lettermint** provides EU-sovereign dual-stream routing (isolated Broadcast + Transactional routes on one connection). By contrast, hosted SMTP presets for **Cloudflare Email**, **Resend**, and **Brevo** are transactional-only relays and should not be used as Campaigns defaults.
- **Warm-up & engagement:** Use progressive multi-day warm-up ramps (`warmupRamp`) for new domains/IPs, and prefer **Verified Human CTR** (`humanClicked` / `uniqueHumanClicks`) over raw clicks to filter security-scanner NHI bursts.
- **Auto-pause & preflight ceilings:** Live auto-pause halts sending Campaigns (`>= 100` sends) at **`0.08%` complaint rate** or **`2.0%` hard-bounce rate**. Keep post-tracking rendered HTML below Gmail's **`102 KiB` clip meter** (`90 KiB` warning) and honor **Apple Intelligence opening lint** (avoid image-only heroes without live text or "View in browser" openers).
- **Legal & consent:** Configure recipient-facing legal footers under **`§ 5 DDG`** (never the repealed `§ 5 TMG`). Public signups and double opt-in confirmations record immutable content-addressed **`consent_artifacts`** (`art_...`) included in GDPR exports.

## Cursor Pagination, Retries, and Error Shape

- List endpoints accept `?after=<cursor>` and return `{ ..., next: string | null }` (or `nextCursor: string | null` on delivery logs and Contact timelines). Never assume offset pagination.
- Errors return structured JSON with `_tag` (machine code) and optional `detail` / `retryAfterSeconds`. `429 RateLimited` includes `Retry-After` and `RateLimit-*` headers.
- Retry only on `408`, `429`, `502`, `503`, `504`, or transient network errors, and only on `GET`/`HEAD`/`OPTIONS` or mutating calls carrying their server-enforced deduplication key (`Idempotency-Key` header on `POST .../transactional/send`, per-item `messages[].idempotencyKey` on every message of `POST .../transactional/send-batch`, `body.messageId` on `POST .../track`, or `body.idempotencyKey` on `POST .../events`).

## Outbound Webhook Verification

Mailquilt signs outbound webhook deliveries with HMAC-SHA256 using your endpoint's signing secret (`whsec_...`):

- `X-Mailquilt-Delivery-Id`: delivery ID (`owd_...`)
- `X-Mailquilt-Event`: event type (for example `contact.subscribed`, `transactional.bounced`)
- `X-Mailquilt-Signature`: `t=<unix-seconds>,v1=<64-char-hex>`

Verify `HMAC-SHA256(secret, "${timestamp}.${rawBody}")` over the exact **raw body bytes** as received over the wire (never re-serialize parsed JSON with `JSON.stringify(req.body)`), compare in constant time, and enforce a replay-window tolerance (for example ±300 seconds, rejecting both stale and future-skewed timestamps).
