import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Redacted } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Base64, Hex } from "effect/encoding";

import { encodeUtf8 } from "../shared/utf8.ts";
import {
  scrubIncomingWebhookHeaders,
  verifyIncomingWebhookRequest,
  verifyIncomingWebhookSignature,
} from "./incoming-webhook-signatures.ts";

const SECRET = Redacted.make("whsec_test_signing_secret_12345");
const RAW_BODY = '{"event":"submitted","email":"priya@fernhill.example"}';
const NOW = DateTime.makeUnsafe("2026-12-19T12:00:00Z");

const signHmacBytes = (keyBytes: Uint8Array, payload: string) =>
  Effect.gen(function* computeHmacBytes() {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, keyBytes);

    return yield* mac.sign(key, encodeUtf8(payload));
  }).pipe(
    Effect.provide(Mac.layerWebCrypto),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.orDie
  );

const signHmac = (secret: string, payload: string) =>
  signHmacBytes(encodeUtf8(secret), payload);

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
    "verifies Standard Webhooks (Svix) whsec_ base64, bare base64, raw secrets, secret rotation overlap, and ±300s replay window",
    () =>
      Effect.gen(function* verifyStandardWebhooks() {
        const nowSeconds = Math.floor(DateTime.toEpochMillis(NOW) / 1000);
        const webhookId = "msg_2pQx1A8z9B0c";
        const signedPayload = `${webhookId}.${nowSeconds}.${RAW_BODY}`;

        const rawKey = new Uint8Array([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
          21, 22, 23, 24,
        ]);

        const base64Secret = Base64.encode(rawKey);
        const whsecSecret = Redacted.make(`whsec_${base64Secret}`);
        const digest = yield* signHmacBytes(rawKey, signedPayload);
        const validSig = `v1,${Base64.encode(digest)}`;
        const otherSig = `v1,${Base64.encode(new Uint8Array(32).fill(7))}`;

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "Webhook-Id": webhookId,
              "Webhook-Signature": `${otherSig} ${validSig}`,
              "Webhook-Timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": validSig,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: Redacted.make(base64Secret),
          })
        );

        const rawAsciiSecret = "raw-non-base64-secret-value!";

        const rawAsciiDigest = yield* signHmac(rawAsciiSecret, signedPayload);

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": `v1,${Base64.encode(rawAsciiDigest)}`,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: Redacted.make(rawAsciiSecret),
          })
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": validSig,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: Redacted.make("whsec_not!valid!base64"),
          })
        );

        const staleSeconds = nowSeconds - 301;

        const staleDigest = yield* signHmacBytes(
          rawKey,
          `${webhookId}.${staleSeconds}.${RAW_BODY}`
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": `v1,${Base64.encode(staleDigest)}`,
              "webhook-timestamp": String(staleSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          })
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": validSig,
              "webhook-timestamp": "not-an-int",
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "svix-id": webhookId,
              "svix-signature": validSig,
              "svix-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          })
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "svix-signature": validSig,
              "webhook-id": webhookId,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": validSig,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: Redacted.make(`v1,whsec_${base64Secret}`),
          })
        );

        const key32 = new Uint8Array(32).fill(5);
        const unpaddedB64 = Base64.encode(key32).replaceAll("=", "");
        const unpaddedDigest = yield* signHmacBytes(key32, signedPayload);

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": `v1,${Base64.encode(unpaddedDigest)}`,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: Redacted.make(`whsec_${unpaddedB64}`),
          })
        );

        const polarSecret = "polar_whs_test_secret_value_1234";
        const polarDigest = yield* signHmac(polarSecret, signedPayload);

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": `v1,${Base64.encode(polarDigest)}`,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: Redacted.make(polarSecret),
          })
        );

        for (const badTs of [
          `${nowSeconds}.5`,
          "1e9",
          `0${nowSeconds}`,
          `-${nowSeconds}`,
        ]) {
          assert.isFalse(
            yield* verifyIncomingWebhookSignature({
              authHeader: null,
              authMode: "standard-webhooks",
              headers: {
                "webhook-id": webhookId,
                "webhook-signature": validSig,
                "webhook-timestamp": badTs,
              },
              now: NOW,
              rawBody: RAW_BODY,
              secret: whsecSecret,
            })
          );
        }

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": `${"v0,abc ".repeat(40)}${validSig}`,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          })
        );

        assert.deepStrictEqual(
          yield* verifyIncomingWebhookRequest({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "webhook-id": webhookId,
              "webhook-signature": validSig,
              "webhook-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          }),
          { headerFamily: "webhook", valid: true, webhookId }
        );

        assert.deepStrictEqual(
          yield* verifyIncomingWebhookRequest({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "svix-id": webhookId,
              "svix-signature": validSig,
              "svix-timestamp": String(nowSeconds),
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          }),
          { headerFamily: "svix", valid: true, webhookId }
        );

        assert.deepStrictEqual(
          yield* verifyIncomingWebhookRequest({
            authHeader: null,
            authMode: "standard-webhooks",
            headers: {
              "svix-id": webhookId,
              "svix-signature": validSig,
              "svix-timestamp": String(nowSeconds),
              "webhook-id": "msg_forged_other",
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: whsecSecret,
          }),
          { valid: false }
        );
      })
  );

  it.effect(
    "verifies Stripe HMAC-SHA256 signatures with multiple v1 entries and ±300s replay window",
    () =>
      Effect.gen(function* verifyStripe() {
        const nowSeconds = Math.floor(DateTime.toEpochMillis(NOW) / 1000);

        const digest = yield* signHmac(
          Redacted.value(SECRET),
          `${nowSeconds}.${RAW_BODY}`
        );

        const hex = Hex.encode(digest);

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-stripe",
            headers: {
              "Stripe-Signature": `t=${nowSeconds},v1=${"0".repeat(64)},v1=${hex},v0=${"f".repeat(64)}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        const futureSeconds = nowSeconds + 301;

        const futureDigest = yield* signHmac(
          Redacted.value(SECRET),
          `${futureSeconds}.${RAW_BODY}`
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-stripe",
            headers: {
              "stripe-signature": `t=${futureSeconds},v1=${Hex.encode(futureDigest)}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-stripe",
            headers: {
              "stripe-signature": `t=${nowSeconds},t=${nowSeconds - 10},v1=${hex}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-stripe",
            headers: {
              "stripe-signature": `t=${nowSeconds},${"a=b,".repeat(35)}v1=${hex}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );
      })
  );

  it.effect(
    "verifies Paddle Billing HMAC-SHA256 signatures (ts:rawBody) with multiple h1 entries and ±300s replay window",
    () =>
      Effect.gen(function* verifyPaddle() {
        const nowSeconds = Math.floor(DateTime.toEpochMillis(NOW) / 1000);

        const digest = yield* signHmac(
          Redacted.value(SECRET),
          `${nowSeconds}:${RAW_BODY}`
        );

        const hex = Hex.encode(digest);

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-paddle",
            headers: {
              "Paddle-Signature": `ts=${nowSeconds};h1=${"a".repeat(64)};h1=${hex}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        const staleSeconds = nowSeconds - 301;

        const staleDigest = yield* signHmac(
          Redacted.value(SECRET),
          `${staleSeconds}:${RAW_BODY}`
        );

        assert.isFalse(
          yield* verifyIncomingWebhookSignature({
            authHeader: null,
            authMode: "hmac-paddle",
            headers: {
              "paddle-signature": `ts=${staleSeconds};h1=${Hex.encode(staleDigest)}`,
            },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );
      })
  );

  it.effect(
    "verifies Custom HMAC hex signatures for Creem, Lemon Squeezy, and GitHub headers",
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
            authHeader: "creem-signature",
            authMode: "hmac-custom",
            headers: { "Creem-Signature": hex },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: "X-Signature",
            authMode: "hmac-custom",
            headers: { "x-signature": hex },
            now: NOW,
            rawBody: RAW_BODY,
            secret: SECRET,
          })
        );

        assert.isTrue(
          yield* verifyIncomingWebhookSignature({
            authHeader: "X-Hub-Signature-256",
            authMode: "hmac-custom",
            headers: { "x-hub-signature-256": `sha256=${hex}` },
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
        apikey: "sb_secret_123",
        Authorization: "Bearer super-secret",
        "CF-Connecting-IP": "203.0.113.10",
        "Content-Type": "application/json",
        Cookie: "session=abc",
        "Creem-Signature": "abc",
        "Paddle-Signature": "ts=1;h1=abc",
        "Stripe-Signature": "t=1,v1=abc",
        "Svix-Signature": "v1,abc",
        "Typeform-Signature": "sha256=xyz",
        "User-Agent": "Typeform-Webhooks",
        "Webhook-Id": "msg_123",
        "Webhook-Signature": "v1,abc",
        "X-Custom-Verify": "secret-1",
        "X-Delivery-Id": "del_123",
        "X-Forwarded-For": "203.0.113.10",
        "X-Hub-Signature-256": "sha256=abc",
        "X-Shopify-Hmac-Sha256": "abc123",
      },
      "X-Custom-Verify"
    );

    assert.deepStrictEqual(scrubbed, {
      "content-type": "application/json",
      "user-agent": "Typeform-Webhooks",
      "webhook-id": "msg_123",
      "x-delivery-id": "del_123",
    });
  });
});
