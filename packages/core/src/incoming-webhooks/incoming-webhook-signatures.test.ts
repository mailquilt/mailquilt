import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Redacted } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Base64, Hex } from "effect/encoding";

import { encodeUtf8 } from "../shared/utf8.ts";
import {
  scrubIncomingWebhookHeaders,
  verifyIncomingWebhookSignature,
} from "./incoming-webhook-signatures.ts";

const SECRET = Redacted.make("whsec_test_signing_secret_12345");
const RAW_BODY = '{"event":"submitted","email":"priya@fernhill.example"}';
const NOW = DateTime.makeUnsafe("2026-12-19T12:00:00Z");

const signHmac = (secret: string, payload: string) =>
  Effect.gen(function* computeHmac() {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, encodeUtf8(secret));

    return yield* mac.sign(key, encodeUtf8(payload));
  }).pipe(
    Effect.provide(Mac.layerWebCrypto),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.orDie
  );

describe("incoming webhook signature verification", () => {
  it.effect("verifies Typeform HMAC-SHA256 base64 signatures", () =>
    Effect.gen(function* verifyTypeform() {
      const digest = yield* signHmac(Redacted.value(SECRET), RAW_BODY);
      const validHeader = `sha256=${Base64.encode(digest)}`;

      assert.isTrue(
        yield* verifyIncomingWebhookSignature({
          authHeader: null,
          authMode: "hmac-typeform",
          headers: { "Typeform-Signature": validHeader },
          now: NOW,
          rawBody: RAW_BODY,
          secret: SECRET,
        })
      );

      assert.isFalse(
        yield* verifyIncomingWebhookSignature({
          authHeader: null,
          authMode: "hmac-typeform",
          headers: { "Typeform-Signature": Base64.encode(digest) },
          now: NOW,
          rawBody: RAW_BODY,
          secret: SECRET,
        })
      );

      assert.isFalse(
        yield* verifyIncomingWebhookSignature({
          authHeader: null,
          authMode: "hmac-typeform",
          headers: { "Typeform-Signature": validHeader },
          now: NOW,
          rawBody: `${RAW_BODY} `,
          secret: SECRET,
        })
      );
    })
  );

  it.effect("verifies Tally HMAC-SHA256 base64 signatures", () =>
    Effect.gen(function* verifyTally() {
      const digest = yield* signHmac(Redacted.value(SECRET), RAW_BODY);
      const validHeader = Base64.encode(digest);

      assert.isTrue(
        yield* verifyIncomingWebhookSignature({
          authHeader: null,
          authMode: "hmac-tally",
          headers: { "Tally-Signature": validHeader },
          now: NOW,
          rawBody: RAW_BODY,
          secret: SECRET,
        })
      );

      assert.isFalse(
        yield* verifyIncomingWebhookSignature({
          authHeader: null,
          authMode: "hmac-tally",
          headers: { "Tally-Signature": "not-valid-base64!" },
          now: NOW,
          rawBody: RAW_BODY,
          secret: SECRET,
        })
      );
    })
  );

  it.effect("verifies Cal.com HMAC-SHA256 hex signatures", () =>
    Effect.gen(function* verifyCalcom() {
      const digest = yield* signHmac(Redacted.value(SECRET), RAW_BODY);
      const validHeader = Hex.encode(digest);

      assert.isTrue(
        yield* verifyIncomingWebhookSignature({
          authHeader: null,
          authMode: "hmac-calcom",
          headers: { "X-Cal-Signature-256": validHeader },
          now: NOW,
          rawBody: RAW_BODY,
          secret: SECRET,
        })
      );

      assert.isFalse(
        yield* verifyIncomingWebhookSignature({
          authHeader: null,
          authMode: "hmac-calcom",
          headers: { "X-Cal-Signature-256": "0".repeat(64) },
          now: NOW,
          rawBody: RAW_BODY,
          secret: SECRET,
        })
      );
    })
  );

  it.effect(
    "verifies Calendly HMAC-SHA256 signatures and enforces the 5-minute replay window",
    () =>
      Effect.gen(function* verifyCalendly() {
        const nowSeconds = Math.floor(DateTime.toEpochMillis(NOW) / 1000);

        const freshDigest = yield* signHmac(
          Redacted.value(SECRET),
          `${nowSeconds}.${RAW_BODY}`
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-calendly",
            headers: {
              "Calendly-Webhook-Signature": `t=${nowSeconds},v1=${Hex.encode(freshDigest)}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        const staleSeconds = nowSeconds - 301;

        const staleDigest = yield* signHmac(
          Redacted.value(SECRET),
          `${staleSeconds}.${RAW_BODY}`
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-calendly",
            headers: {
              "Calendly-Webhook-Signature": `t=${staleSeconds},v1=${Hex.encode(staleDigest)}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );
      })
  );

  it.effect(
    "verifies Custom HMAC hex signatures with optional sha256= prefix and custom header",
    () =>
      Effect.gen(function* verifyCustom() {
        const digest = yield* signHmac(Redacted.value(SECRET), RAW_BODY);
        const hex = Hex.encode(digest);

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-custom",
            headers: { "X-Webhook-Signature": hex },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: "X-Shop-Hmac",
            authMode: "hmac-custom",
            headers: { "x-shop-hmac": `sha256=${hex}` },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: "X-Shop-Hmac",
            authMode: "hmac-custom",
            headers: { "X-Webhook-Signature": hex },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );
      })
  );

  it.effect(
    "verifies Shared Secret via default header, custom header, and Authorization Bearer",
    () =>
      Effect.gen(function* verifySharedSecret() {
        const secretValue = Redacted.value(SECRET);

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "shared-secret",
            headers: { "X-Mailquilt-Secret": secretValue },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "shared-secret",
            headers: { Authorization: `Bearer ${secretValue}` },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: "X-Custom-Secret",
            authMode: "shared-secret",
            headers: { "X-Custom-Secret": secretValue },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "shared-secret",
            headers: { "X-Mailquilt-Secret": "wrong-secret" },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );
      })
  );

  it("scrubs auth, signature, secret, and cookie headers before storing samples", () => {
    const scrubbed = scrubIncomingWebhookHeaders(
      {
        Authorization: "Bearer super-secret",
        "Content-Type": "application/json",
        Cookie: "session=abc",
        "Typeform-Signature": "sha256=xyz",
        "User-Agent": "Typeform-Webhooks",
        "X-Custom-Verify": "secret-1",
        "X-Delivery-Id": "del_123",
      },
      "X-Custom-Verify"
    );

    assert.deepStrictEqual(scrubbed, {
      "content-type": "application/json",
      "user-agent": "Typeform-Webhooks",
      "x-delivery-id": "del_123",
    });
  });
});
