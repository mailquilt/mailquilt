---
name: mailquilt-sdk
description: Use when building TypeScript or JavaScript integrations with the MIT-licensed @mailquilt/sdk, including client setup, all 149 bearerAuth operations across 17 namespaces, binary CSV/image uploads, idempotent retries, sandbox and 0-day redaction, paginateCursor, MailquiltApiError _tag helpers, and verifyWebhookSignature.
---

# Mailquilt TypeScript SDK (`@mailquilt/sdk`)

Use this skill when writing application or worker code that talks to Mailquilt with `@mailquilt/sdk` (MIT licensed, zero runtime dependencies).

## Client Initialization

`@mailquilt/sdk` ships under the **MIT** license with zero external runtime dependencies and runs on Bun, Node 20+, Deno, browsers, and edge runtimes using standard Web APIs.

```bash
npm install @mailquilt/sdk
# or
bun add @mailquilt/sdk
```

```ts
import { createMailquiltClient } from "@mailquilt/sdk";

const mailquilt = createMailquiltClient({
  apiKey: process.env.MAILQUILT_API_KEY,
  baseUrl: process.env.MAILQUILT_URL ?? "https://mail.example.com",
  organizationId: process.env.MAILQUILT_ORG_ID,
  maxRetries: 2,
  timeoutMs: 30_000,
});
```

- `baseUrl` must be `http://` or `https://` with no embedded credentials, query parameters, or fragments.
- Setting `organizationId` binds a default Organization for all tenant-scoped operations; pass `{ organizationId: "org_..." }` on any call to override it.

## Scoped Resource Namespaces (17 Tags, 149 `bearerAuth` Operations)

`@mailquilt/sdk` intentionally generates only the **149 bearer-authenticated operations across 17 namespaces** that accept API keys (cookie-only browser admin routes are excluded):

- Audience & Hygiene: `contacts`, `lists`, `segments`, `tags`, `contactFields`, `contactImports`, `suppressions`, `sunsetPolicies`, `events`
- Authoring & Sending: `templates`, `contentBlocks`, `images`, `campaigns`, `automations`, `transactional`
- Analytics & Webhooks: `analytics`, `outboundWebhooks`

For unauthenticated routes (such as `GET /health`) or future custom endpoints:

- `client.request(operationId, params, options)` — strictly typed by exact bearer `operationId` (for example `"transactional.send"` or `"events.track"`).
- `client.rawRequest({ method, path, query, body, contentType, responseType })` — low-level escape hatch sharing auth, timeouts, error decoding, and safe retry policy.

## Sending Transactional Messages, `sandbox: true`, and 0-Day Redaction

```ts
const message = await mailquilt.transactional.send(
  {
    body: {
      bodyRetentionDays: 0,
      fromEmail: "receipts@example.com",
      sandbox: false,
      templateId: "tpl_01h455vb4pex5vsknk084sn02q",
      to: "ada@example.com",
      variables: { order_number: "1001" },
    },
  },
  { idempotencyKey: "order-1001" }
);
```

- **Idempotency & retry gating:** Mutating `POST`/`PUT`/`PATCH`/`DELETE` calls are **never** retried unless the operation carries its server-enforced deduplication key:
  - Header `{ idempotencyKey }` (`Idempotency-Key`) enables retries **only** on `transactional.send` (the only endpoint whose contract reads that header).
  - Body-level deduplication enables retries on `transactional.sendBatch` (only when every item in `body.messages` sets a non-empty `idempotencyKey`), `events.track` (`body.messageId`), and `events.create` (`body.idempotencyKey`).
  - Passing `{ idempotencyKey }` to other mutating endpoints or `rawRequest` does **not** enable retries.
- Templates with `requiredVariables` validate synchronously against the published version (`422 TemplateVariablesInvalid`). Pass `sandbox: true` to run full preflight validation without calling a Provider.
- **0-day redaction warning:** `bodyRetentionDays: 0` immediately wipes `html`, `text`, and `attachments` upon terminal delivery, **but `subject` is retained in delivery metadata — never put OTPs, password-reset tokens, magic links, or PHI/PII in `subject`!**
- Use Segment-compatible `mailquilt.contacts.identify(...)` (`/identify`) and `mailquilt.events.track(...)` (`/track`) for product analytics and Automation triggers.

## Binary Uploads (`contactImports.upload` & `images.upload`)

Pass raw binary payloads (`Uint8Array | ArrayBuffer | Blob | string`) with an explicit typed `contentType` — the SDK sends raw bytes with that exact `Content-Type` header and never `JSON.stringify`s them:

```ts
await mailquilt.contactImports.upload({
  body: "email,first_name\nada@example.com,Ada\n",
  contentType: "text/csv",
  query: { filename: "subscribers.csv", sourcePlatform: "csv" },
});

await mailquilt.images.upload({
  body: pngUint8Array,
  contentType: "image/png",
  query: { filename: "logo.png" },
});
```

## Cursor Pagination and Typed `_tag` Error Handling

```ts
import {
  hasErrorTag,
  isMailquiltApiError,
  paginateCursor,
} from "@mailquilt/sdk";

for await (const page of paginateCursor((after) =>
  mailquilt.contacts.list({ query: { after } })
)) {
  for (const contact of page.contacts) {
    console.log(contact.id, contact.email);
  }
}

try {
  await mailquilt.templates.publish({
    body: { expectedRevision: 3 },
    templateId: "tpl_01h455vb4pex5vsknk084sn02q",
  });
} catch (error) {
  if (hasErrorTag(error, "TemplateRevisionConflict")) {
    // Re-fetch latest draft before publishing again
  } else if (
    isMailquiltApiError(error) &&
    error.isTag("TemplateVariablesInvalid")
  ) {
    console.error(error.code, error.details, error.requestId);
  }
  throw error;
}
```

`MailquiltApiError` never exposes `apiKey` or `Authorization` headers in its message, properties, or `toJSON()` output.

## Outbound Webhook Verification (`verifyWebhookSignature`)

Always verify over the exact **raw body bytes** (never `JSON.stringify(req.body)`), checking `X-Mailquilt-Signature` (`t=<unix>,v1=<64-hex>`) alongside `X-Mailquilt-Event` and `X-Mailquilt-Delivery-Id`:

```ts
import {
  MAILQUILT_WEBHOOK_HEADERS,
  verifyWebhookSignature,
} from "@mailquilt/sdk";

const rawBody = await request.text();

const result = await verifyWebhookSignature({
  payload: rawBody,
  secret: process.env.MAILQUILT_WEBHOOK_SECRET ?? "",
  signatureHeader: request.headers.get(MAILQUILT_WEBHOOK_HEADERS.signature),
  toleranceSeconds: 300,
});

if (!result.ok) {
  return new Response(`Invalid signature: ${result.reason}`, { status: 401 });
}
```

## Deliverability & Compliance Guardrails (`v0.14.0`)

- **Providers:** Use **Lettermint** for EU-sovereign dual-stream (Broadcast + Transactional) routing; treat **Cloudflare Email**, **Resend**, and **Brevo** SMTP presets as transactional-only.
- **Guardrails & analytics:** Configure progressive warm-up ramps (`warmupRamp`) on Campaigns, evaluate **Verified Human CTR** over raw clicks, respect live auto-pause ceilings (**`0.08%` complaints** / **`2.0%` hard bounces**), stay below Gmail's **`102 KiB` post-tracking clip meter**, follow **Apple Intelligence opening lint**, use **`§ 5 DDG`** legal footers (never repealed `§ 5 TMG`), and preserve immutable **`consent_artifacts`**.
