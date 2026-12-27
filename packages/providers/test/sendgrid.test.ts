import { generateKeyPairSync, sign } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import {
  InvalidSendGridWebhook,
  SendDeferred,
  SendGridProvider,
} from "@repo/core";
import type { OutgoingEmail, SendGridSettings } from "@repo/core";
import { SendFailed } from "@repo/domain";
import { DateTime, Effect, Exit, Fiber, Layer, Redacted } from "effect";
import { TestClock } from "effect/testing";

import {
  normalizeSendGridMessageId,
  SENDGRID_INSPECT_TIMEOUT,
  SENDGRID_SEND_TIMEOUT,
  sendGridProviderLayer,
  verifySendGridWebhook,
} from "../src/sendgrid.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";

const TEST_API_KEY = "test-sg-aaaa";

const SETTINGS: SendGridSettings = {
  credentials: {
    apiKey: Redacted.make(TEST_API_KEY),
  },
};

const SAMPLE_EMAIL: OutgoingEmail = {
  from: { email: "news@example.com", name: "Acme News" },
  headers: {
    "List-Unsubscribe": "<https://mailquilt.test/unsubscribe?token=abc>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  },
  html: "<p>Hello world</p>",
  replyTo: "replies@example.com",
  subject: "Hello\r\nSendGrid",
  text: "Hello world",
  to: "reader@example.com",
};

const makeFakeSendGridLayer = () =>
  sendGridProviderLayer.pipe(
    Layer.provideMerge(
      makeFakeHttpLayer({
        defaultResponse: () =>
          new Response(null, {
            headers: { "x-message-id": "sg_default_id" },
            status: 202,
          }),
        ip: "198.51.100.10",
        leakedSecret: TEST_API_KEY,
      })
    )
  );

const generateEcdsaKeyPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const publicKeyDer = publicKey.export({ format: "der", type: "spki" });
  const publicKeyBase64 = publicKeyDer.toString("base64");

  const publicKeyPem = publicKey
    .export({ format: "pem", type: "spki" })
    .toString();

  return { privateKey, publicKeyBase64, publicKeyPem };
};

const signEventWebhook = (
  privateKey: ReturnType<typeof generateEcdsaKeyPair>["privateKey"],
  timestampHeader: string,
  rawBodyBytes: Uint8Array
) => {
  const payload = Buffer.concat([
    Buffer.from(timestampHeader, "utf-8"),
    rawBodyBytes,
  ]);

  return sign("sha256", payload, privateKey).toString("base64");
};

describe("SendGrid provider adapter", () => {
  it.effect(
    "sends Email API v3 JSON with text before html, Bearer auth, headers, and returns X-Message-Id",
    () =>
      Effect.gen(function* sendSuccess() {
        const provider = yield* SendGridProvider;
        const fake = yield* FakeHttp;

        yield* fake.enqueue(
          {
            body: null,
            headers: { "x-message-id": "sg_msg_abc123" },
            status: 202,
          },
          {
            body: null,
            headers: { "x-message-id": "sg_msg_html_only" },
            status: 202,
          }
        );

        const sent = yield* provider.send(SETTINGS, SAMPLE_EMAIL);

        assert.deepStrictEqual(sent, { messageId: "sg_msg_abc123" });

        const htmlOnlySent = yield* provider.send(SETTINGS, {
          ...SAMPLE_EMAIL,
          text: "",
        });

        assert.deepStrictEqual(htmlOnlySent, { messageId: "sg_msg_html_only" });

        const recorded = yield* fake.requests;
        assert.strictEqual(recorded.length, 2);

        const [req, htmlOnlyReq] = recorded;

        assert.strictEqual(req?.method, "POST");
        assert.strictEqual(req?.url, "https://api.sendgrid.com/v3/mail/send");
        assert.strictEqual(
          req?.headers.authorization,
          `Bearer ${TEST_API_KEY}`
        );
        assert.strictEqual(req?.redirect, "manual");

        assert.deepStrictEqual(JSON.parse(String(req?.body ?? "{}")), {
          content: [
            { type: "text/plain", value: "Hello world" },
            { type: "text/html", value: "<p>Hello world</p>" },
          ],
          from: { email: "news@example.com", name: "Acme News" },
          headers: {
            "List-Unsubscribe":
              "<https://mailquilt.test/unsubscribe?token=abc>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
          personalizations: [{ to: [{ email: "reader@example.com" }] }],
          reply_to: { email: "replies@example.com" },
          subject: "HelloSendGrid",
        });

        assert.deepStrictEqual(
          JSON.parse(String(htmlOnlyReq?.body ?? "{}")).content,
          [{ type: "text/html", value: "<p>Hello world</p>" }]
        );
      }).pipe(Effect.provide(makeFakeSendGridLayer()))
  );

  it.effect("blocks requests when OutboundGuard refuses api.sendgrid.com", () =>
    Effect.gen(function* blockedByGuard() {
      const provider = yield* SendGridProvider;
      const fake = yield* FakeHttp;

      yield* fake.blockHost("api.sendgrid.com");

      const failure = yield* provider
        .send(SETTINGS, SAMPLE_EMAIL)
        .pipe(Effect.flip);

      assert.strictEqual((yield* fake.requests).length, 0);
      assert.instanceOf(failure, SendFailed);

      if (failure instanceof SendFailed) {
        assert.strictEqual(failure.reason, "blocked");
      }
    }).pipe(Effect.provide(makeFakeSendGridLayer()))
  );

  it.effect(
    "wires status classification, connect and non-connect transport errors, and send timeouts without leaking secrets",
    () =>
      Effect.gen(function* sendErrorsAndTimeout() {
        const provider = yield* SendGridProvider;
        const fake = yield* FakeHttp;

        yield* fake.enqueue(
          { body: `unauthorized ${TEST_API_KEY}`, status: 401 },
          { body: `rate limited ${TEST_API_KEY}`, status: 429 },
          { body: `bad request ${TEST_API_KEY}`, status: 400 },
          "connect-error",
          "read-error",
          "never"
        );

        const authErr = yield* provider
          .send(SETTINGS, SAMPLE_EMAIL)
          .pipe(Effect.flip);

        assert.instanceOf(authErr, SendFailed);

        if (authErr instanceof SendFailed) {
          assert.strictEqual(authErr.reason, "auth");
          assert.notInclude(authErr.detail, TEST_API_KEY);
        }

        const deferredErr = yield* provider
          .send(SETTINGS, SAMPLE_EMAIL)
          .pipe(Effect.flip);

        assert.instanceOf(deferredErr, SendDeferred);

        if (deferredErr instanceof SendDeferred) {
          assert.isTrue(deferredErr.everyEmail);
          assert.notInclude(deferredErr.failed.detail, TEST_API_KEY);
        }

        const rejectedErr = yield* provider
          .send(SETTINGS, SAMPLE_EMAIL)
          .pipe(Effect.flip);

        assert.instanceOf(rejectedErr, SendFailed);

        if (rejectedErr instanceof SendFailed) {
          assert.strictEqual(rejectedErr.reason, "rejected");
          assert.notInclude(rejectedErr.detail, TEST_API_KEY);
        }

        const connectErr = yield* provider
          .send(SETTINGS, SAMPLE_EMAIL)
          .pipe(Effect.flip);

        assert.instanceOf(connectErr, SendDeferred);

        if (connectErr instanceof SendDeferred) {
          assert.isTrue(connectErr.everyEmail);
          assert.notInclude(connectErr.failed.detail, TEST_API_KEY);
        }

        const readErr = yield* provider
          .send(SETTINGS, SAMPLE_EMAIL)
          .pipe(Effect.flip);

        assert.instanceOf(readErr, SendFailed);

        if (readErr instanceof SendFailed) {
          assert.strictEqual(readErr.reason, "failed");
          assert.notInclude(readErr.detail, TEST_API_KEY);
          assert.notInclude(readErr.detail, "ETIMEDOUT");
        }

        const fiber = yield* provider
          .send(SETTINGS, SAMPLE_EMAIL)
          .pipe(Effect.flip, Effect.forkChild);

        yield* TestClock.adjust(SENDGRID_SEND_TIMEOUT);
        const timeoutErr = yield* Fiber.join(fiber);

        assert.instanceOf(timeoutErr, SendFailed);

        if (timeoutErr instanceof SendFailed) {
          assert.strictEqual(timeoutErr.reason, "failed");
        }
      }).pipe(Effect.provide(makeFakeSendGridLayer()))
  );

  it.effect(
    "inspects scopes and discovers authenticated domains + DKIM selectors, degrading cleanly for narrow send-only keys",
    () =>
      Effect.gen(function* inspectScopesAndDomains() {
        const provider = yield* SendGridProvider;
        const fake = yield* FakeHttp;

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              scopes: [
                "mail.send",
                "whitelabel.read",
                "user.webhooks.event.settings.read",
                "user.webhooks.event.settings.create",
                "user.webhooks.event.settings.update",
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify([
              {
                dns: {
                  dkim1: { host: "s1._domainkey.acme.test" },
                  dkim2: { host: "s2._domainkey" },
                },
                domain: "acme.test",
                valid: true,
              },
              {
                dns: {
                  dkim: { host: "m1._domainkey.manual.test" },
                },
                domain: "manual.test",
                valid: true,
              },
              {
                dns: {
                  dkim1: { host: "em1._domainkey.pending.test" },
                },
                domain: "pending.test",
                valid: false,
              },
            ]),
            status: 200,
          },
          {
            body: JSON.stringify({
              scopes: ["mail.send", "user.webhooks.event.settings.create"],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({ scopes: ["mail.send"] }),
            status: 200,
          }
        );

        const fullInspection = yield* provider.inspect({
          apiKey: Redacted.make(TEST_API_KEY),
        });

        assert.deepStrictEqual(fullInspection, {
          canConfigureWebhooks: true,
          canListDomains: true,
          canSend: true,
          domains: [
            {
              dkimSelectors: ["s1", "s2"],
              domain: "acme.test",
              verified: true,
            },
            {
              dkimSelectors: ["m1"],
              domain: "manual.test",
              verified: true,
            },
            {
              dkimSelectors: ["em1"],
              domain: "pending.test",
              verified: false,
            },
          ],
          provider: "sendgrid",
        });

        const partialWebhookInspection = yield* provider.inspect({
          apiKey: Redacted.make("test-sg-cccc"),
        });

        assert.isFalse(partialWebhookInspection.canConfigureWebhooks);

        const narrowInspection = yield* provider.inspect({
          apiKey: Redacted.make("test-sg-bbbb"),
        });

        assert.deepStrictEqual(narrowInspection, {
          canConfigureWebhooks: false,
          canListDomains: false,
          canSend: true,
          domains: [],
          provider: "sendgrid",
        });

        const requests = yield* fake.requests;
        assert.strictEqual(requests.length, 4);
        assert.isTrue(requests[0]?.url.endsWith("/v3/scopes"));
        assert.isTrue(
          requests[1]?.url.endsWith("/v3/whitelabel/domains?limit=50&offset=0")
        );
      }).pipe(Effect.provide(makeFakeSendGridLayer()))
  );

  it.effect(
    "fails inspection with auth on 401 and fails on malformed JSON, oversized >64 KiB bodies, and inspect timeout",
    () =>
      Effect.gen(function* inspectFailures() {
        const provider = yield* SendGridProvider;
        const fake = yield* FakeHttp;

        yield* fake.enqueue(
          { body: "unauthorized", status: 401 },
          { body: "not-json", status: 200 },
          { body: "x".repeat(64 * 1024 + 1), status: 200 },
          "never"
        );

        const authErr = yield* provider
          .inspect({ apiKey: Redacted.make(TEST_API_KEY) })
          .pipe(Effect.flip);

        assert.strictEqual(authErr.reason, "auth");

        const malformedErr = yield* provider
          .inspect({ apiKey: Redacted.make(TEST_API_KEY) })
          .pipe(Effect.flip);

        assert.strictEqual(malformedErr.reason, "failed");

        const oversizedErr = yield* provider
          .inspect({ apiKey: Redacted.make(TEST_API_KEY) })
          .pipe(Effect.flip);

        assert.strictEqual(oversizedErr.reason, "failed");
        assert.include(oversizedErr.detail, "maximum allowed size");

        const fiber = yield* provider
          .inspect({ apiKey: Redacted.make(TEST_API_KEY) })
          .pipe(Effect.flip, Effect.forkChild);

        yield* TestClock.adjust(SENDGRID_INSPECT_TIMEOUT);
        const timeoutErr = yield* Fiber.join(fiber);

        assert.strictEqual(timeoutErr.reason, "failed");
      }).pipe(Effect.provide(makeFakeSendGridLayer()))
  );

  it.effect(
    "creates a dedicated Event Webhook without overwriting existing webhooks, enables ECDSA signing, and degrades gracefully on 403/409 limits or unreadable lists",
    () =>
      Effect.gen(function* configureWebhooksFlows() {
        const provider = yield* SendGridProvider;
        const fake = yield* FakeHttp;
        const { publicKeyBase64 } = generateEcdsaKeyPair();

        const targetUrl =
          "https://mailquilt.test/api/webhooks/sendgrid?token=t1";

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              webhooks: [
                {
                  enabled: true,
                  id: "wh_existing_other",
                  url: "https://other.example/hook",
                },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({ id: "wh_mailquilt_new" }),
            status: 201,
          },
          {
            body: JSON.stringify({ public_key: publicKeyBase64 }),
            status: 200,
          }
        );

        const created = yield* provider.configureWebhooks({
          apiKey: Redacted.make(TEST_API_KEY),
          existingWebhookId: null,
          webhookUrl: targetUrl,
        });

        assert.isTrue(created.webhookConfigured);
        assert.strictEqual(created.webhookId, "wh_mailquilt_new");
        assert.strictEqual(created.reason, null);
        assert.strictEqual(
          created.webhookPublicKey === null
            ? null
            : Redacted.value(created.webhookPublicKey),
          publicKeyBase64
        );

        const createReqs = yield* fake.requests;
        assert.lengthOf(createReqs, 3);
        assert.strictEqual(createReqs[1]?.method, "POST");
        assert.isTrue(
          createReqs[1]?.url.endsWith("/v3/user/webhooks/event/settings")
        );
        assert.deepStrictEqual(
          JSON.parse(String(createReqs[1]?.body ?? "{}")),
          {
            bounce: true,
            dropped: true,
            enabled: true,
            friendly_name: "Mailquilt",
            spam_report: true,
            url: targetUrl,
          }
        );
        assert.strictEqual(createReqs[2]?.method, "PATCH");
        assert.isTrue(
          createReqs[2]?.url.endsWith(
            "/v3/user/webhooks/event/settings/signed/wh_mailquilt_new"
          )
        );
        assert.deepStrictEqual(
          JSON.parse(String(createReqs[2]?.body ?? "{}")),
          {
            enabled: true,
          }
        );

        yield* fake.enqueue(
          { body: JSON.stringify({ webhooks: [] }), status: 200 },
          {
            body: JSON.stringify({ errors: [{ message: "limit" }] }),
            status: 409,
          }
        );

        const limited = yield* provider.configureWebhooks({
          apiKey: Redacted.make(TEST_API_KEY),
          existingWebhookId: null,
          webhookUrl: targetUrl,
        });

        assert.isFalse(limited.webhookConfigured);
        assert.isNotNull(limited.reason);

        yield* fake.enqueue({ body: "forbidden", status: 403 });

        const forbidden = yield* provider.configureWebhooks({
          apiKey: Redacted.make("test-sg-bbbb"),
          existingWebhookId: null,
          webhookUrl: targetUrl,
        });

        assert.isFalse(forbidden.webhookConfigured);
        assert.isNotNull(forbidden.reason);

        yield* fake.enqueue(
          { body: JSON.stringify({ webhooks: [] }), status: 200 },
          { body: JSON.stringify({ id: "wh_bad_key" }), status: 201 },
          {
            body: JSON.stringify({ public_key: "AAAAAAAAAAAAAAAA" }),
            status: 200,
          }
        );

        const badKeyResult = yield* provider.configureWebhooks({
          apiKey: Redacted.make(TEST_API_KEY),
          existingWebhookId: null,
          webhookUrl: targetUrl,
        });

        assert.isFalse(badKeyResult.webhookConfigured);
        assert.isNull(badKeyResult.webhookPublicKey);
        assert.isNotNull(badKeyResult.reason);

        const countBeforeUnreadable = (yield* fake.requests).length;

        yield* fake.enqueue({ body: "not-json", status: 200 });

        const unreadableListResult = yield* provider.configureWebhooks({
          apiKey: Redacted.make(TEST_API_KEY),
          existingWebhookId: null,
          webhookUrl: targetUrl,
        });

        assert.isFalse(unreadableListResult.webhookConfigured);
        assert.include(
          unreadableListResult.reason ?? "",
          "unreadable Event Webhook list"
        );
        assert.strictEqual(
          (yield* fake.requests).length,
          countBeforeUnreadable + 1
        );
      }).pipe(Effect.provide(makeFakeSendGridLayer()))
  );

  it.effect(
    "verifies native node:crypto ECDSA P-256 webhook signatures (raw base64 & PEM), maps all feedback types, and rejects stale/tampered signatures",
    () =>
      Effect.gen(function* verifyWebhooks() {
        const { privateKey, publicKeyBase64, publicKeyPem } =
          generateEcdsaKeyPair();

        const now = DateTime.makeUnsafe(1_760_000_000_000);
        const timestampHeader = "1760000000";

        const rawJson = JSON.stringify([
          {
            event: "bounce",
            sg_event_id: "ev_hard",
            sg_message_id: "sg_msg_1.filterdrecv-12345.0",
            status: "5.1.1",
            type: "bounce",
          },
          {
            event: "bounce",
            sg_event_id: "ev_blocked",
            sg_message_id: "sg_msg_2.filterdrecv-12345.0",
            status: "5.7.1",
            type: "blocked",
          },
          {
            event: "bounce",
            sg_event_id: "ev_temp_4xx",
            sg_message_id: "sg_msg_3.filterdrecv-12345.0",
            status: "4.2.2",
            type: "bounce",
          },
          {
            event: "dropped",
            sg_event_id: "ev_drop",
            sg_message_id: "sg_msg_4.recvd-1",
          },
          {
            event: "deferred",
            sg_event_id: "ev_def",
            sg_message_id: "sg_msg_5.recvd-2",
          },
          {
            event: "spamreport",
            sg_event_id: "ev_spam",
            sg_message_id: "sg_msg_6.recvd-3",
          },
          {
            event: "delivered",
            sg_event_id: "ev_ok",
            sg_message_id: "sg_msg_7.recvd-4",
          },
          {
            event: "open",
            sg_event_id: "ev_open",
            sg_message_id: "sg_msg_8.recvd-5",
          },
        ]);

        const rawBodyBytes = new TextEncoder().encode(rawJson);

        const signatureHeader = signEventWebhook(
          privateKey,
          timestampHeader,
          rawBodyBytes
        );

        const verified = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes,
          signatureHeader,
          timestampHeader,
        });

        assert.deepStrictEqual(verified.items, [
          {
            eventId: "ev_hard",
            feedback: { kind: "hard-bounce", providerMessageId: "sg_msg_1" },
          },
          {
            eventId: "ev_blocked",
            feedback: { kind: "soft-bounce", providerMessageId: "sg_msg_2" },
          },
          {
            eventId: "ev_temp_4xx",
            feedback: { kind: "soft-bounce", providerMessageId: "sg_msg_3" },
          },
          {
            eventId: "ev_drop",
            feedback: { kind: "hard-bounce", providerMessageId: "sg_msg_4" },
          },
          {
            eventId: "ev_spam",
            feedback: { kind: "complaint", providerMessageId: "sg_msg_6" },
          },
        ]);

        const verifiedPem = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyPem),
          rawBodyBytes,
          signatureHeader,
          timestampHeader,
        });

        assert.strictEqual(verifiedPem.items.length, 5);

        const staleTimestamp = String(1_760_000_000 - 901);

        const staleSig = signEventWebhook(
          privateKey,
          staleTimestamp,
          rawBodyBytes
        );

        const staleExit = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes,
          signatureHeader: staleSig,
          timestampHeader: staleTimestamp,
        }).pipe(Effect.exit);

        assert.isTrue(
          Exit.isFailure(staleExit) &&
            staleExit.cause.reasons[0]?._tag === "Fail" &&
            staleExit.cause.reasons[0].error instanceof InvalidSendGridWebhook
        );

        const tamperedBytes = new TextEncoder().encode(`${rawJson} `);

        const tamperedExit = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes: tamperedBytes,
          signatureHeader,
          timestampHeader,
        }).pipe(Effect.exit);

        assert.isTrue(
          Exit.isFailure(tamperedExit) &&
            tamperedExit.cause.reasons[0]?._tag === "Fail" &&
            tamperedExit.cause.reasons[0].error instanceof
              InvalidSendGridWebhook
        );

        const malformedKeyExit = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make("not-a-valid-spki-key===="),
          rawBodyBytes,
          signatureHeader,
          timestampHeader,
        }).pipe(Effect.exit);

        assert.isTrue(
          Exit.isFailure(malformedKeyExit) &&
            malformedKeyExit.cause.reasons[0]?._tag === "Fail" &&
            malformedKeyExit.cause.reasons[0].error instanceof
              InvalidSendGridWebhook
        );

        assert.strictEqual(
          normalizeSendGridMessageId("  abc123.filterdrecv-1  "),
          "abc123"
        );

        const targetedJson = JSON.stringify([
          {
            email: "bcc-bounced@example.com",
            event: "bounce",
            sg_event_id: "ev_target_1",
            sg_message_id: "sg_msg_target.recvd-1",
            status: "5.1.1",
            type: "bounce",
          },
        ]);

        const targetedBytes = new TextEncoder().encode(targetedJson);

        const targetedSig = signEventWebhook(
          privateKey,
          timestampHeader,
          targetedBytes
        );

        const targetedVerified = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes: targetedBytes,
          signatureHeader: targetedSig,
          timestampHeader,
        });

        assert.deepStrictEqual(targetedVerified.items, [
          {
            eventId: "ev_target_1",
            feedback: {
              expectedRecipient: "bcc-bounced@example.com",
              kind: "hard-bounce",
              providerMessageId: "sg_msg_target",
            },
          },
        ]);

        const droppedJson = JSON.stringify([
          {
            email: "spam@example.com",
            event: "dropped",
            reason: "Spam Reporting Address",
            sg_event_id: "ev_drop_spam",
            sg_message_id: "sg_msg_drop_1.recvd-1",
          },
          {
            email: "unsub@example.com",
            event: "dropped",
            reason: "Unsubscribed Address",
            sg_event_id: "ev_drop_unsub",
            sg_message_id: "sg_msg_drop_2.recvd-1",
          },
          {
            email: "group-unsub@example.com",
            event: "dropped",
            reason: "Unsubscribed from Group",
            sg_event_id: "ev_drop_group_unsub",
            sg_message_id: "sg_msg_drop_3.recvd-1",
          },
          {
            email: "credits@example.com",
            event: "dropped",
            reason: "Maximum credits exceeded",
            sg_event_id: "ev_drop_credits",
            sg_message_id: "sg_msg_drop_4.recvd-1",
          },
          {
            email: "bounced@example.com",
            event: "dropped",
            reason: "Bounced Address",
            sg_event_id: "ev_drop_bounced",
            sg_message_id: "sg_msg_drop_5.recvd-1",
          },
        ]);

        const droppedBytes = new TextEncoder().encode(droppedJson);

        const droppedVerified = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes: droppedBytes,
          signatureHeader: signEventWebhook(
            privateKey,
            timestampHeader,
            droppedBytes
          ),
          timestampHeader,
        });

        assert.deepStrictEqual(droppedVerified.items, [
          {
            eventId: "ev_drop_spam",
            feedback: {
              expectedRecipient: "spam@example.com",
              kind: "complaint",
              providerMessageId: "sg_msg_drop_1",
            },
          },
          {
            eventId: "ev_drop_bounced",
            feedback: {
              expectedRecipient: "bounced@example.com",
              kind: "hard-bounce",
              providerMessageId: "sg_msg_drop_5",
            },
          },
        ]);
      })
  );

  it.effect("paginates SendGrid whitelabel domains past 50 entries", () =>
    Effect.gen(function* paginatesDomains() {
      const provider = yield* SendGridProvider;
      const fake = yield* FakeHttp;

      const firstPage = Array.from({ length: 50 }, (_, index) => ({
        domain: `d${index}.example.com`,
        valid: true,
      }));

      yield* fake.enqueue(
        {
          body: JSON.stringify({ scopes: ["mail.send", "whitelabel.read"] }),
          status: 200,
        },
        { body: JSON.stringify(firstPage), status: 200 },
        {
          body: JSON.stringify([{ domain: "d50.example.com", valid: true }]),
          status: 200,
        }
      );

      const inspected = yield* provider.inspect({
        apiKey: Redacted.make(TEST_API_KEY),
      });

      assert.strictEqual(inspected.domains.length, 51);
      assert.strictEqual(inspected.domains[50]?.domain, "d50.example.com");

      const requests = yield* fake.requests;
      assert.isTrue(
        requests[1]?.url.endsWith("/v3/whitelabel/domains?limit=50&offset=0")
      );
      assert.isTrue(
        requests[2]?.url.endsWith("/v3/whitelabel/domains?limit=50&offset=50")
      );
    }).pipe(Effect.provide(makeFakeSendGridLayer()))
  );
});
