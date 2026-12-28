import { assert, describe, it } from "@effect/vitest";
import { Redacted, Result, Schema } from "effect";

import {
  CreateIncomingWebhookInput,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  IncomingWebhookSafeHeader,
  isSensitiveIncomingWebhookHeader,
  normalizeIncomingWebhookMapping,
  UpdateIncomingWebhookInput,
} from "./incoming-webhook.ts";

const decodeSafeHeader = Schema.decodeUnknownResult(IncomingWebhookSafeHeader);
const decodeCreate = Schema.decodeUnknownResult(CreateIncomingWebhookInput);
const decodeUpdate = Schema.decodeUnknownResult(UpdateIncomingWebhookInput);

describe("incoming webhook v2 domain schemas", () => {
  it("allows safe event/deduplication headers and blocks sensitive auth, cookie, API key, and signature headers", () => {
    const allowed = [
      "webhook-id",
      "X-GitHub-Event",
      "X-GitHub-Delivery",
      "X-Idempotency-Key",
      "svix-id",
    ];

    for (const header of allowed) {
      assert.isTrue(
        Result.isSuccess(decodeSafeHeader(header)),
        `expected ${header} to be allowed`
      );
      assert.isFalse(isSensitiveIncomingWebhookHeader(header));
    }

    const blocked = [
      "Authorization",
      "authorization",
      "Cookie",
      "Set-Cookie",
      "Proxy-Authorization",
      "X-API-Key",
      "apikey",
      "X-ApiKey",
      "X-Shopify-Hmac-Sha256",
      "X-Forwarded-For",
      "X-Forwarded-Proto",
      "Forwarded",
      "X-Real-IP",
      "CF-Connecting-IP",
      "True-Client-IP",
      "svix-signature",
      "webhook-signature",
      "stripe-signature",
      "paddle-signature",
      "Typeform-Signature",
      "Tally-Signature",
      "X-Cal-Signature-256",
      "Calendly-Webhook-Signature",
      "X-Hub-Signature-256",
      "creem-signature",
      "X-Signature",
      "X-Mailquilt-Secret",
      "X-Custom-Token",
      "bad header!",
    ];

    for (const header of blocked) {
      assert.isTrue(
        Result.isFailure(decodeSafeHeader(header)),
        `expected ${header} to be blocked`
      );
    }

    assert.isTrue(
      isSensitiveIncomingWebhookHeader("X-My-Verify", "x-my-verify")
    );
  });

  it("rejects event routing or deduplication headers colliding with the webhook's own custom authHeader", () => {
    const createConflict = decodeCreate({
      authHeader: "X-Custom-Check",
      authMode: "hmac-custom",
      mapping: {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        deduplication: { header: "x-custom-check", source: "header" },
        emailPath: "email",
      },
      name: "Conflict Hook",
      secret: Redacted.make("secret-123"),
    });

    assert.isTrue(Result.isFailure(createConflict));

    const updateConflict = decodeUpdate({
      authHeader: "X-Custom-Check",
      mapping: {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        emailPath: "email",
        eventRouting: {
          header: "X-Custom-Check",
          rules: [],
          source: "header",
        },
      },
    });

    assert.isTrue(Result.isFailure(updateConflict));
  });

  it("validates fallback email paths, event routing rules, and legacy mapping normalization", () => {
    const normalizedLegacy = normalizeIncomingWebhookMapping({
      customFields: {},
      dynamicTagPath: null,
      emailPath: "data.email",
      event: { name: "signed_up", properties: {} },
      listId: null,
      tagIds: [],
    });

    assert.deepStrictEqual(normalizedLegacy, {
      customFields: {},
      deduplication: null,
      dynamicTagPath: null,
      emailPath: "data.email",
      event: { name: "signed_up", properties: {} },
      eventRouting: null,
      fallbackEmailPaths: [],
      listId: null,
      tagIds: [],
    });

    const tooManyFallbacks = decodeCreate({
      authMode: "hmac-stripe",
      mapping: {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        emailPath: "data.object.email",
        fallbackEmailPaths: ["a", "b", "c", "d", "e"],
      },
      name: "Too Many Fallbacks",
      secret: Redacted.make("whsec_abc"),
    });

    assert.isTrue(Result.isFailure(tooManyFallbacks));

    const protoFallback = decodeCreate({
      authMode: "hmac-stripe",
      mapping: {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        emailPath: "data.object.email",
        fallbackEmailPaths: ["data.__proto__.email"],
      },
      name: "Proto Fallback",
      secret: Redacted.make("whsec_abc"),
    });

    assert.isTrue(Result.isFailure(protoFallback));

    const duplicateRules = decodeCreate({
      authMode: "hmac-stripe",
      mapping: {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        emailPath: "data.object.email",
        eventRouting: {
          path: "type",
          rules: [
            {
              incomingEvent: "invoice.paid",
              mailquiltEvent: "invoice_paid",
            },
            {
              incomingEvent: "invoice.paid",
              mailquiltEvent: "payment_ok",
            },
          ],
          source: "body",
        },
      },
      name: "Duplicate Rules",
      secret: Redacted.make("whsec_abc"),
    });

    assert.isTrue(Result.isFailure(duplicateRules));
  });
});
