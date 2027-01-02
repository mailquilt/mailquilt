# `@mailquilt/sdk`

Zero-dependency TypeScript SDK generated deterministically from Mailquilt's OpenAPI 3.1 contract (`apps/docs/public/specs/openapi.json`).

**License:** MIT (free to install and bundle inside commercial applications and proprietary services).

## Features

- **MIT licensed & zero runtime dependencies:** Uses standard Web APIs only (`fetch`, `URL`, `URLSearchParams`, `AbortController`, `Headers`, `Blob`, `crypto.subtle`), running cleanly on Bun, Node 20+, Deno, browsers, and edge runtimes.
- **Scoped strictly to `bearerAuth` operations:** Generates typed methods for all **149 bearer-authenticated operations across 17 resource namespaces** (`analytics`, `automations`, `campaigns`, `contactFields`, `contactImports`, `contacts`, `contentBlocks`, `events`, `images`, `lists`, `outboundWebhooks`, `segments`, `sunsetPolicies`, `suppressions`, `tags`, `templates`, `transactional`) and their **329 exported types and schemas** — keeping cookie-only browser admin routes out of the API-key client, while exposing `client.request(operationId, ...)` and `client.rawRequest(...)` escape hatches.
- **First-class binary upload support:** `contactImports.upload` (`text/csv`, `text/plain`, `application/zip`, `application/x-zip-compressed`, `application/octet-stream`) and `images.upload` (`image/png`, `image/jpeg`, `image/gif`, `image/webp`, `application/octet-stream`) accept raw `Uint8Array | ArrayBuffer | Blob | string` payloads with explicit typed `contentType` headers (never `JSON.stringify`ing binary bytes).
- **Default Organization binding & transport safety:** Configure `organizationId` once on the client (override per call), reject header injection and path traversal/origin override before fetch, and scrub API keys from error objects.
- **Safe idempotency-gated retries:** Retries transient `408`/`429`/`502`/`503`/`504` and network errors only on idempotent methods (`GET`, `HEAD`, `OPTIONS`) or mutating operations with a server-enforced deduplication key: the `Idempotency-Key` header on `transactional.send`, per-item `messages[].idempotencyKey` on `transactional.sendBatch`, `body.messageId` on `events.track`, or `body.idempotencyKey` on `events.create` (respecting clamped `Retry-After` and caller `AbortSignal` with zero lingering timers).
- **Typed `_tag` error helpers, cursor pagination & webhook verification:** Includes `isMailquiltApiError`, `err.isTag(...)`, `hasErrorTag(...)`, `paginateCursor` (supporting both `next` and `nextCursor`), and Web Crypto `verifyWebhookSignature` (plus `verifyOutboundWebhookSignature` alias) for `X-Mailquilt-Signature` (`t=<unix>,v1=<64-hex>`).

## Installation

```bash
npm install @mailquilt/sdk
# or
bun add @mailquilt/sdk
```

## Quickstart

```ts
import {
  createMailquiltClient,
  hasErrorTag,
  isMailquiltApiError,
  MAILQUILT_WEBHOOK_HEADERS,
  paginateCursor,
  verifyWebhookSignature,
} from "@mailquilt/sdk";

const mailquilt = createMailquiltClient({
  apiKey: process.env.MAILQUILT_API_KEY,
  baseUrl: process.env.MAILQUILT_URL ?? "https://mail.example.com",
  organizationId: process.env.MAILQUILT_ORG_ID,
});

// Send a transactional email with 24-hour idempotency
const sent = await mailquilt.transactional.send(
  {
    body: {
      fromEmail: "receipts@example.com",
      html: "<p>Thanks for your order.</p>",
      subject: "Order #1042 confirmed",
      to: "ada@example.com",
    },
  },
  { idempotencyKey: "order-1042" }
);

// Upload raw CSV or image bytes with explicit typed Content-Type
await mailquilt.contactImports.upload({
  body: "email,first_name\nada@example.com,Ada\n",
  contentType: "text/csv",
  query: { filename: "subscribers.csv", sourcePlatform: "csv" },
});

// Stream through cursor-paginated contacts
for await (const page of paginateCursor((after) =>
  mailquilt.contacts.list({ query: { after } })
)) {
  for (const contact of page.contacts) {
    console.log(contact.email);
  }
}

// Discriminate typed Mailquilt error tags
try {
  await mailquilt.templates.publish({
    body: { expectedRevision: 3 },
    templateId: "tpl_01h455vb4pex5vsknk084sn02q",
  });
} catch (error) {
  if (hasErrorTag(error, "TemplateRevisionConflict")) {
    console.error("Pull the latest draft revision before publishing.");
  } else if (isMailquiltApiError(error)) {
    console.error(error.status, error.code, error.requestId);
  }
}

// Verify an inbound Mailquilt Outbound Webhook delivery over raw body bytes
const verified = await verifyWebhookSignature({
  payload: rawBody,
  secret: process.env.MAILQUILT_WEBHOOK_SECRET ?? "",
  signatureHeader: request.headers.get(MAILQUILT_WEBHOOK_HEADERS.signature),
});

if (!verified.ok) {
  throw new Error(`Invalid webhook signature: ${verified.reason}`);
}
```

## Regenerating from OpenAPI

Whenever Mailquilt's OpenAPI contract changes, regenerate the SDK types and operation descriptors deterministically:

```bash
bun --filter @mailquilt/sdk generate
bun --filter @mailquilt/sdk build
bun --filter @mailquilt/sdk test
```
