import { createHmac } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { MailgunProvider } from "@repo/core";
import {
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { TestClock } from "effect/testing";

import {
  MAILGUN_INSPECT_TIMEOUT,
  MAILGUN_SEND_TIMEOUT,
  mailgunProviderLayer,
  normalizeMailgunMessageId,
  verifyMailgunWebhook,
} from "../src/mailgun.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";

const SECRET_API_KEY = "test-key-aaaa";

const SIGNING_KEY = "test-sign-aaaa";

interface MailgunTestEventData {
  readonly event: string;
  readonly id: string;
  readonly message?: {
    readonly headers?: {
      readonly "message-id"?: string;
    };
  };
  readonly recipient?: string;
  readonly severity?: string;
}

const makeFakeMailgunLayer = () =>
  mailgunProviderLayer.pipe(
    Layer.provideMerge(
      makeFakeHttpLayer({
        defaultResponse: () =>
          Response.json({ id: "<20261220.default@mg.example.com>" }),
        ip: "34.160.63.108",
        leakedSecret: `api:${SECRET_API_KEY}`,
      })
    )
  );

const signPayload = (
  signingKey: string,
  timestamp: number | string,
  token: string,
  eventData: MailgunTestEventData
) => {
  const sig = createHmac("sha256", signingKey)
    .update(`${timestamp}${token}`)
    .digest("hex");

  return JSON.stringify({
    "event-data": eventData,
    signature: {
      signature: sig,
      timestamp: String(timestamp),
      token,
    },
  });
};

describe("Mailgun provider adapter", () => {
  it.effect(
    "sends multipart form data to fixed US and EU hosts with Basic auth, strips angle brackets, checks OutboundGuard, and disables redirects",
    () =>
      Effect.gen(function* sendsMultipartWithFixedHost() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeHttp;

        yield* fake.enqueue(
          {
            body: JSON.stringify({ id: "  <20261220.abc@mg.example.com>  " }),
            status: 200,
          },
          {
            body: JSON.stringify({ id: "20261220.eu@eu.example.com" }),
            status: 200,
          }
        );

        const usSent = yield* provider.send(
          {
            account: {
              domain: "mg.example.com",
              region: "us",
            },
            credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
          },
          {
            from: { email: "news@mg.example.com", name: "Acme News" },
            headers: {
              "List-Unsubscribe": "<https://mailquilt.test/u/1>",
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
            html: "<p>Hello</p>",
            replyTo: "reply@mg.example.com",
            subject: "Weekly\r\nUpdate",
            text: "Hello",
            to: "alice@example.com",
          }
        );

        assert.strictEqual(usSent.messageId, "20261220.abc@mg.example.com");

        const euSent = yield* provider.send(
          {
            account: {
              domain: "eu.example.com",
              region: "eu",
            },
            credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
          },
          {
            from: { email: "news@eu.example.com", name: null },
            subject: "EU Update",
            text: "Hi",
            to: "bob@example.com",
          }
        );

        assert.strictEqual(euSent.messageId, "20261220.eu@eu.example.com");
        assert.deepStrictEqual(yield* fake.checkedHosts, [
          "api.mailgun.net",
          "api.eu.mailgun.net",
        ]);

        const recorded = yield* fake.requests;
        assert.lengthOf(recorded, 2);

        const expectedAuth = `Basic ${Buffer.from(`api:${SECRET_API_KEY}`, "utf-8").toString("base64")}`;

        assert.strictEqual(
          recorded[0]?.url,
          "https://api.mailgun.net/v3/mg.example.com/messages"
        );
        assert.strictEqual(recorded[0]?.headers.authorization, expectedAuth);
        assert.strictEqual(recorded[0]?.redirect, "manual");
        assert.deepStrictEqual(recorded[0]?.body, [
          ["from", "Acme News <news@mg.example.com>"],
          ["to", "alice@example.com"],
          ["subject", "WeeklyUpdate"],
          ["html", "<p>Hello</p>"],
          ["text", "Hello"],
          ["h:Reply-To", "reply@mg.example.com"],
          ["h:List-Unsubscribe", "<https://mailquilt.test/u/1>"],
          ["h:List-Unsubscribe-Post", "List-Unsubscribe=One-Click"],
        ]);

        assert.strictEqual(
          recorded[1]?.url,
          "https://api.eu.mailgun.net/v3/eu.example.com/messages"
        );
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "blocks outbound requests before calling HttpClient when OutboundGuard refuses the host",
    () =>
      Effect.gen(function* refusesBlockedHost() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeHttp;

        yield* fake.blockHost("api.mailgun.net");

        const error = yield* provider
          .send(
            {
              account: {
                domain: "mg.example.com",
                region: "us",
              },
              credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
            },
            {
              from: { email: "news@mg.example.com", name: null },
              subject: "Test",
              text: "Hi",
              to: "alice@example.com",
            }
          )
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "SendFailed");

        if (error._tag === "SendFailed") {
          assert.strictEqual(error.reason, "blocked");
        }

        assert.deepStrictEqual(yield* fake.requests, []);
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "wires status classification, redacts transport errors, rejects malformed responses, and enforces 15s send timeouts",
    () =>
      Effect.gen(function* verifiesErrorMapping() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeHttp;

        const settings = {
          account: {
            domain: "mg.example.com",
            region: "us" as const,
          },
          credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
        };

        const email = {
          from: { email: "news@mg.example.com", name: null },
          subject: "Hello",
          text: "Body",
          to: "alice@example.com",
        };

        yield* fake.enqueue(
          { body: "unauthorized", status: 401 },
          { body: "rate limited", status: 429 }
        );

        const authErr = yield* provider.send(settings, email).pipe(Effect.flip);

        assert.strictEqual(authErr._tag, "SendFailed");

        if (authErr._tag === "SendFailed") {
          assert.strictEqual(authErr.reason, "auth");
        }

        const deferredErr = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(deferredErr._tag, "SendDeferred");

        yield* fake.enqueue("read-error");
        const readErr = yield* provider.send(settings, email).pipe(Effect.flip);
        assert.strictEqual(readErr._tag, "SendFailed");

        if (readErr._tag === "SendFailed") {
          assert.strictEqual(readErr.reason, "failed");
          assert.isFalse(readErr.detail.includes(SECRET_API_KEY));
          assert.isFalse(readErr.detail.includes("ETIMEDOUT"));
        }

        yield* fake.enqueue({ body: "not-json", status: 200 });

        const unreadableErr = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(unreadableErr._tag, "SendFailed");

        yield* fake.enqueue("never");

        const fiber = yield* provider
          .send(settings, email)
          .pipe(Effect.flip, Effect.forkChild);

        yield* TestClock.adjust(
          Duration.sum(MAILGUN_SEND_TIMEOUT, Duration.seconds(1))
        );
        const timeoutErr = yield* Fiber.join(fiber);
        assert.strictEqual(timeoutErr._tag, "SendFailed");

        if (timeoutErr._tag === "SendFailed") {
          assert.strictEqual(timeoutErr.reason, "failed");
        }
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "inspects Account API keys, extracts DKIM selectors, rejects 401 invalid keys, and degrades gracefully for narrow Domain Sending Keys",
    () =>
      Effect.gen(function* inspectsKeys() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeHttp;

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              items: [
                { name: "mg.example.com", state: "active" },
                { name: "pending.example.com", state: "unverified" },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              domain: { name: "mg.example.com", state: "active" },
              sending_dns_records: [
                {
                  name: "k1._domainkey.mg.example.com",
                  record_type: "TXT",
                },
                {
                  name: "pic._domainkey.mg.example.com",
                  record_type: "TXT",
                },
                {
                  name: "email.mg.example.com",
                  record_type: "CNAME",
                },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          }
        );

        const accountResult = yield* provider.inspect({
          apiKey: Redacted.make(SECRET_API_KEY),
          region: "us",
        });

        assert.deepStrictEqual(accountResult, {
          canConfigureWebhooks: true,
          canListDomains: true,
          domains: [
            {
              dkimSelectors: ["k1", "pic"],
              domain: "mg.example.com",
              state: "active",
              verified: true,
            },
            {
              dkimSelectors: [],
              domain: "pending.example.com",
              state: "unverified",
              verified: false,
            },
          ],
          provider: "mailgun",
          region: "us",
        });

        yield* fake.enqueue({ body: "Unauthorized", status: 401 });

        const invalidErr = yield* provider
          .inspect({
            apiKey: Redacted.make("bad-key"),
            region: "us",
          })
          .pipe(Effect.flip);

        assert.strictEqual(invalidErr.reason, "auth");

        yield* fake.enqueue(
          { body: "Forbidden", status: 403 },
          { body: "Forbidden", status: 403 }
        );

        const sendOnlyResult = yield* provider.inspect({
          apiKey: Redacted.make("domain-send-only-key"),
          domain: "mg.example.com",
          region: "eu",
        });

        assert.deepStrictEqual(sendOnlyResult, {
          canConfigureWebhooks: false,
          canListDomains: false,
          domains: [],
          provider: "mailgun",
          region: "eu",
        });

        yield* fake.enqueue("never");

        const fiber = yield* provider
          .inspect({
            apiKey: Redacted.make(SECRET_API_KEY),
            region: "us",
          })
          .pipe(Effect.flip, Effect.forkChild);

        yield* TestClock.adjust(
          Duration.sum(MAILGUN_INSPECT_TIMEOUT, Duration.seconds(1))
        );
        const timeoutErr = yield* Fiber.join(fiber);
        assert.strictEqual(timeoutErr.reason, "failed");
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "configures webhooks without overwriting existing URLs and degrades cleanly on 3-URL cap or narrow keys",
    () =>
      Effect.gen(function* configuresWebhooks() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeHttp;

        const targetUrl =
          "https://mailquilt.test/api/webhooks/mailgun?token=1.abc.def";

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          {
            body: JSON.stringify({
              webhooks: {
                complained: { urls: [targetUrl] },
                permanent_fail: { urls: ["https://existing.example/hook"] },
              },
            }),
            status: 200,
          },
          { body: JSON.stringify({ message: "updated" }), status: 200 },
          { body: JSON.stringify({ message: "created" }), status: 200 }
        );

        const configured = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isTrue(configured.webhookConfigured);
        assert.isNull(configured.reason);
        assert.strictEqual(
          Redacted.value(configured.httpSigningKey ?? Redacted.make("")),
          SIGNING_KEY
        );
        assert.deepStrictEqual(configured.eventsConfigured, [
          "permanent_fail",
          "temporary_fail",
          "complained",
        ]);

        const reqs = yield* fake.requests;
        const putReq = reqs.find((req) => req.method === "PUT");
        const postReq = reqs.find((req) => req.method === "POST");

        assert.strictEqual(
          putReq?.url,
          "https://api.mailgun.net/v3/domains/mg.example.com/webhooks/permanent_fail"
        );
        const putParams = new URLSearchParams(String(putReq?.body ?? ""));
        assert.deepStrictEqual(putParams.getAll("url"), [
          "https://existing.example/hook",
          targetUrl,
        ]);

        assert.strictEqual(
          postReq?.url,
          "https://api.mailgun.net/v3/domains/mg.example.com/webhooks"
        );
        const postParams = new URLSearchParams(String(postReq?.body ?? ""));
        assert.strictEqual(postParams.get("id"), "temporary_fail");
        assert.strictEqual(postParams.get("url"), targetUrl);

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          {
            body: JSON.stringify({
              webhooks: {
                permanent_fail: {
                  urls: [
                    "https://a.example/1",
                    "https://b.example/2",
                    "https://c.example/3",
                  ],
                },
              },
            }),
            status: 200,
          }
        );

        const capped = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isFalse(capped.webhookConfigured);
        assert.isNull(capped.httpSigningKey);
        assert.include(capped.reason ?? "", "3 webhook URLs");

        yield* fake.enqueue({ body: "Forbidden", status: 403 });

        const forbidden = yield* provider.configureWebhooks({
          apiKey: Redacted.make("send-only"),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isFalse(forbidden.webhookConfigured);
        assert.isNull(forbidden.httpSigningKey);
        assert.isNotNull(forbidden.reason);

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          { body: "not valid json", status: 200 }
        );

        const unreadableList = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isFalse(unreadableList.webhookConfigured);
        assert.isNull(unreadableList.httpSigningKey);
        assert.include(unreadableList.reason ?? "", "unreadable webhook list");

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          {
            body: JSON.stringify({
              webhooks: {
                complained: { urls: [targetUrl] },
                delivered: null,
                permanent_fail: { urls: [targetUrl] },
                temporary_fail: { urls: [targetUrl] },
              },
            }),
            status: 200,
          }
        );

        const toleratesNullUnrelated = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isTrue(toleratesNullUnrelated.webhookConfigured);
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "verifies Mailgun HMAC-SHA256 webhooks, maps events, strips angle brackets, and rejects tampered or stale signatures",
    () =>
      Effect.gen(function* verifiesWebhooks() {
        const now = DateTime.makeUnsafe("2026-12-20T12:00:00Z");
        const nowSec = Math.floor(DateTime.toEpochMillis(now) / 1000);
        const key = Redacted.make(SIGNING_KEY);

        assert.strictEqual(
          normalizeMailgunMessageId(" <abc@mg.example.com> "),
          "abc@mg.example.com"
        );

        const hardBounce = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec, "tok-1", {
            event: "failed",
            id: "evt-hard-1",
            message: { headers: { "message-id": "<msg-1@mg.example.com>" } },
            severity: "permanent",
          }),
          httpSigningKey: key,
          now,
        });

        assert.strictEqual(hardBounce.eventId, "evt-hard-1");
        assert.deepStrictEqual(
          hardBounce.feedback,
          Option.some({
            kind: "hard-bounce",
            providerMessageId: "msg-1@mg.example.com",
          })
        );

        const softBounce = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec - 60, "tok-2", {
            event: "failed",
            id: "evt-soft-1",
            message: { headers: { "message-id": "msg-2@mg.example.com" } },
            severity: "temporary",
          }),
          httpSigningKey: key,
          now,
        });

        assert.deepStrictEqual(
          softBounce.feedback,
          Option.some({
            kind: "soft-bounce",
            providerMessageId: "msg-2@mg.example.com",
          })
        );

        const complaint = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec + 60, "tok-3", {
            event: "complained",
            id: "evt-comp-1",
            message: { headers: { "message-id": "<msg-3@mg.example.com>" } },
          }),
          httpSigningKey: key,
          now,
        });

        assert.deepStrictEqual(
          complaint.feedback,
          Option.some({
            kind: "complaint",
            providerMessageId: "msg-3@mg.example.com",
          })
        );

        const delivered = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec, "tok-4", {
            event: "delivered",
            id: "evt-deliv-1",
            message: { headers: { "message-id": "<msg-4@mg.example.com>" } },
          }),
          httpSigningKey: key,
          now,
        });

        assert.isTrue(Option.isNone(delivered.feedback));

        const wrongSig = yield* Effect.exit(
          verifyMailgunWebhook({
            body: signPayload("wrong-signing-key", nowSec, "tok-5", {
              event: "complained",
              id: "evt-bad-sig",
            }),
            httpSigningKey: key,
            now,
          })
        );

        assert.isTrue(Exit.isFailure(wrongSig));

        const stale = yield* Effect.exit(
          verifyMailgunWebhook({
            body: signPayload(SIGNING_KEY, nowSec - 901, "tok-6", {
              event: "complained",
              id: "evt-stale",
            }),
            httpSigningKey: key,
            now,
          })
        );

        assert.isTrue(Exit.isFailure(stale));

        const malformed = yield* Effect.exit(
          verifyMailgunWebhook({
            body: "{not-json",
            httpSigningKey: key,
            now,
          })
        );

        assert.isTrue(Exit.isFailure(malformed));

        const verified = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec, "tok-returned", {
            event: "delivered",
            id: "evt-delivered-token",
          }),
          httpSigningKey: key,
          now,
        });

        assert.strictEqual(verified.token, "tok-returned");

        const targetedBounce = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec, "tok-recipient", {
            event: "failed",
            id: "evt-recipient-1",
            message: { headers: { "message-id": "<msg-5@mg.example.com>" } },
            recipient: "cc-bounced@example.com",
            severity: "permanent",
          }),
          httpSigningKey: key,
          now,
        });

        assert.deepStrictEqual(
          targetedBounce.feedback,
          Option.some({
            expectedRecipient: "cc-bounced@example.com",
            kind: "hard-bounce",
            providerMessageId: "msg-5@mg.example.com",
          })
        );
      })
  );
});
