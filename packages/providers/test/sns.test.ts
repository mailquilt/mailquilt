import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";

import { assert, describe, it as plainIt, layer, vi } from "@effect/vitest";
import { OutboundBlocked, OutboundGuard, SesNotifications } from "@repo/core";
import {
  Context,
  DateTime,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  pipe,
  Ref,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import { publicKeyOfCertificate, sesNotificationsLayer } from "../src/sns.ts";
import { makeSnsSigner, SNS_CERT_URL, sesBounce, sesComplaint } from "./sns.ts";

const SES_MESSAGE_ID =
  "0102018f2a7a6b7c-4f2d9c1e-8b3a-4c5d-9e6f-7a8b9c0d1e2f-000000";

const signer = makeSnsSigner();

const notification = (
  message: string,
  id = "11111111-2222-3333-4444-555555555555"
) => ({
  Message: message,
  MessageId: id,
  Timestamp: "2026-11-27T10:00:01.000Z",
  Type: "Notification" as const,
});

const VALID_CERT_PATH =
  "/SimpleNotificationService-0123456789abcdef0123456789abcdef.pem";

type PlannedSnsResponse =
  | {
      readonly body: string | ReadableStream<Uint8Array>;
      readonly headers?: Record<string, string>;
      readonly status: number;
    }
  | "never";

class SnsHost extends Context.Service<
  SnsHost,
  {
    readonly fetched: Effect.Effect<readonly string[]>;
    readonly lastRequestInit: Effect.Effect<
      Option.Option<globalThis.RequestInit>
    >;
    readonly block: (host: string) => Effect.Effect<void>;
    readonly answerNextWith: (
      response: PlannedSnsResponse
    ) => Effect.Effect<void>;
  }
>()("test/SnsHost") {}

const SnsHostLive = Layer.effectContext(
  Effect.gen(function* snsHost() {
    const fetched = yield* Ref.make<readonly string[]>([]);

    const lastRequestInit = yield* Ref.make(
      Option.none<globalThis.RequestInit>()
    );

    const blocked = yield* Ref.make<ReadonlySet<string>>(new Set());
    const next = yield* Ref.make(Option.none<PlannedSnsResponse>());

    const http = HttpClient.make((request) =>
      Effect.gen(function* answer() {
        yield* Ref.update(fetched, (earlier) => [...earlier, request.url]);
        yield* Ref.set(
          lastRequestInit,
          yield* Effect.serviceOption(FetchHttpClient.RequestInit)
        );

        const planned = yield* Ref.getAndSet(next, Option.none());

        if (Option.isSome(planned)) {
          if (planned.value === "never") {
            return yield* Effect.never;
          }

          const init: ResponseInit =
            planned.value.headers === undefined
              ? { status: planned.value.status }
              : {
                  headers: planned.value.headers,
                  status: planned.value.status,
                };

          return HttpClientResponse.fromWeb(
            request,
            new Response(planned.value.body, init)
          );
        }

        const body =
          request.url === SNS_CERT_URL
            ? signer.certificate
            : "<ConfirmSubscriptionResponse/>";

        return HttpClientResponse.fromWeb(
          request,
          new Response(body, { status: 200 })
        );
      })
    );

    const guard = OutboundGuard.of({
      check: (host, port) =>
        Effect.gen(function* check() {
          if ((yield* Ref.get(blocked)).has(host)) {
            return yield* new OutboundBlocked({ host });
          }

          return NetAddress.inetAddressFromIpStringUnsafe("203.0.113.10", port);
        }),
    });

    const notifications = yield* Layer.build(
      sesNotificationsLayer.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        Layer.provide(Layer.succeed(OutboundGuard, guard))
      )
    );

    return Context.add(
      notifications,
      SnsHost,
      SnsHost.of({
        answerNextWith: (response) => Ref.set(next, Option.some(response)),
        block: (host) =>
          Ref.update(blocked, (hosts) => new Set([...hosts, host])),
        fetched: Ref.get(fetched),
        lastRequestInit: Ref.get(lastRequestInit),
      })
    );
  })
);

layer(SnsHostLive)("SES notifications through SNS", (it) => {
  it.effect("reads a hard bounce from a message SNS signed", () =>
    Effect.gen(function* hardBounce() {
      const notifications = yield* SesNotifications;

      const message = yield* notifications.read(
        JSON.stringify(
          signer.sign(notification(sesBounce(SES_MESSAGE_ID, "Permanent")))
        )
      );

      assert.strictEqual(message.type, "Notification");
      assert.deepStrictEqual(
        message.type === "Notification" ? message.feedback : Option.none(),
        Option.some({ kind: "hard-bounce", providerMessageId: SES_MESSAGE_ID })
      );
    })
  );

  it.effect(
    "emits per-recipient feedbackItems with expectedRecipient for multi-recipient bounces and complaints",
    () =>
      Effect.gen(function* multiRecipientFeedback() {
        const notifications = yield* SesNotifications;

        const bounceMsg = yield* notifications.read(
          JSON.stringify(
            signer.sign(
              notification(
                sesBounce(SES_MESSAGE_ID, "Permanent", [
                  "cc@example.com",
                  "CC@EXAMPLE.COM",
                  "bcc@example.com",
                ])
              )
            )
          )
        );

        assert.strictEqual(bounceMsg.type, "Notification");
        assert.deepStrictEqual(
          bounceMsg.type === "Notification" ? bounceMsg.feedbackItems : [],
          [
            {
              expectedRecipient: "cc@example.com",
              kind: "hard-bounce",
              providerMessageId: SES_MESSAGE_ID,
            },
            {
              expectedRecipient: "bcc@example.com",
              kind: "hard-bounce",
              providerMessageId: SES_MESSAGE_ID,
            },
          ]
        );

        const complaintMsg = yield* notifications.read(
          JSON.stringify(
            signer.sign(
              notification(sesComplaint(SES_MESSAGE_ID, ["bcc@example.com"]))
            )
          )
        );

        assert.strictEqual(complaintMsg.type, "Notification");
        assert.deepStrictEqual(
          complaintMsg.type === "Notification"
            ? complaintMsg.feedbackItems
            : [],
          [
            {
              expectedRecipient: "bcc@example.com",
              kind: "complaint",
              providerMessageId: SES_MESSAGE_ID,
            },
          ]
        );
      })
  );

  it.effect.each([
    {
      expected: Option.some("soft-bounce"),
      message: sesBounce(SES_MESSAGE_ID, "Transient"),
      name: "a transient bounce as soft",
    },
    {
      expected: Option.some("complaint"),
      message: sesComplaint(SES_MESSAGE_ID),
      name: "a complaint",
    },
    {
      expected: Option.some("hard-bounce"),
      message: JSON.stringify({
        bounce: { bounceType: "Permanent" },
        eventType: "Bounce",
        mail: { messageId: SES_MESSAGE_ID },
      }),
      name: "a configuration set's bounce event",
    },
    {
      expected: Option.none(),
      message: JSON.stringify({
        delivery: {},
        mail: { messageId: SES_MESSAGE_ID },
        notificationType: "Delivery",
      }),
      name: "nothing in a delivery",
    },
    {
      expected: Option.none(),
      message: "Hello from another service",
      name: "nothing in a message that isn't SES's",
    },
  ])("reads $name", ({ expected, message }) =>
    Effect.gen(function* feedbackOf() {
      const notifications = yield* SesNotifications;

      const read = yield* notifications.read(
        JSON.stringify(signer.sign(notification(message)))
      );

      assert.strictEqual(read.type, "Notification");
      assert.deepStrictEqual(
        read.type === "Notification"
          ? read.feedback.pipe(Option.map(({ kind }) => kind))
          : Option.none(),
        expected
      );
    })
  );

  it.effect(
    "reads a message signed with SHA-1, SNS's signature version 1",
    () =>
      Effect.gen(function* versionOne() {
        const notifications = yield* SesNotifications;

        const read = yield* notifications.read(
          JSON.stringify(
            signer.sign(notification(sesComplaint(SES_MESSAGE_ID)), {
              version: "1",
            })
          )
        );

        assert.strictEqual(read.type, "Notification");
      })
  );

  it.effect("refuses a message changed after SNS signed it", () =>
    Effect.gen(function* tampered() {
      const notifications = yield* SesNotifications;

      const signed = signer.sign(
        notification(sesBounce(SES_MESSAGE_ID, "Transient"))
      );

      const error = yield* notifications
        .read(
          JSON.stringify({
            ...signed,
            Message: sesBounce(SES_MESSAGE_ID, "Permanent"),
          })
        )
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "InvalidSnsMessage");
    })
  );

  it.effect("refuses a message signed with a key other than SNS's", () =>
    Effect.gen(function* forged() {
      const notifications = yield* SesNotifications;
      const forger = makeSnsSigner();

      const error = yield* notifications
        .read(
          JSON.stringify(
            forger.sign(notification(sesComplaint(SES_MESSAGE_ID)))
          )
        )
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "InvalidSnsMessage");
    })
  );

  it.effect("refuses a body that isn't an SNS message", () =>
    Effect.gen(function* unreadable() {
      const notifications = yield* SesNotifications;

      const error = yield* notifications
        .read('{"Type":"Notification"}')
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "InvalidSnsMessage");
    })
  );

  it.effect.each([
    {
      certUrl:
        "http://sns.eu-west-1.amazonaws.com/SimpleNotificationService-a.pem",
      name: "over plain HTTP",
    },
    {
      certUrl:
        "https://bucket.s3.amazonaws.com/SimpleNotificationService-a.pem",
      name: "on another amazonaws.com host",
    },
    {
      certUrl: `https://sns.eu-west-1.amazonaws.com.example.com${VALID_CERT_PATH}`,
      name: "on a host that only starts like SNS's",
    },
    {
      certUrl: `https://sns.s3.amazonaws.com${VALID_CERT_PATH}`,
      name: "in the S3 bucket named sns",
    },
    {
      certUrl: `https://sns.s3-us-west-2.amazonaws.com${VALID_CERT_PATH}`,
      name: "in an S3 bucket named sns in a Region",
    },
    {
      certUrl: `https://sns.eu-west-1.amazonaws.com:8443${VALID_CERT_PATH}`,
      name: "on another port",
    },
    {
      certUrl: `https://user@sns.eu-west-1.amazonaws.com${VALID_CERT_PATH}`,
      name: "with a user name",
    },
    {
      certUrl: `https://:secret@sns.eu-west-1.amazonaws.com${VALID_CERT_PATH}`,
      name: "with a password",
    },
    {
      certUrl: "https://sns.eu-west-1.amazonaws.com/other.pem",
      name: "with a non-SNS certificate pathname",
    },
    {
      certUrl:
        "https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-nothex.pem",
      name: "with a non-hex certificate identifier",
    },
    {
      certUrl:
        "https://sns.eu-west-1.amazonaws.com/nested/SimpleNotificationService-a.pem",
      name: "in a nested path",
    },
    {
      certUrl:
        "https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-a.pem?foo=bar",
      name: "with a query string",
    },
    {
      certUrl:
        "https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-a.pem#frag",
      name: "with a URL fragment",
    },
    { certUrl: "not a URL", name: "that isn't a URL" },
  ])(
    "refuses a signing certificate $name, without fetching it",
    ({ certUrl }) =>
      Effect.gen(function* certificateHost() {
        const notifications = yield* SesNotifications;
        const host = yield* SnsHost;
        const before = yield* host.fetched;

        const error = yield* notifications
          .read(
            JSON.stringify(
              signer.sign(notification(sesComplaint(SES_MESSAGE_ID)), {
                certUrl,
              })
            )
          )
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "InvalidSnsMessage");
        assert.notInclude(error.detail, certUrl);
        assert.deepStrictEqual(yield* host.fetched, before);
      })
  );

  it.effect(
    "fetches a signing certificate once, and only from a host the outbound guard allows",
    () =>
      Effect.gen(function* throughTheGuard() {
        const notifications = yield* SesNotifications;
        const host = yield* SnsHost;

        const other =
          "https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-b.pem";

        yield* notifications.read(
          JSON.stringify(
            signer.sign(notification(sesComplaint(SES_MESSAGE_ID)))
          )
        );
        yield* notifications.read(
          JSON.stringify(
            signer.sign(notification(sesComplaint(SES_MESSAGE_ID)))
          )
        );
        yield* host.block("sns.ap-south-1.amazonaws.com");

        const error = yield* notifications
          .read(
            JSON.stringify(
              signer.sign(notification(sesComplaint(SES_MESSAGE_ID)), {
                certUrl: other,
              })
            )
          )
          .pipe(Effect.flip);

        const fetched = yield* host.fetched;

        assert.strictEqual(error._tag, "SnsUnreachable");
        assert.strictEqual(
          fetched.filter((url) => url === SNS_CERT_URL).length,
          1
        );
        assert.notInclude(fetched, other);
      })
  );

  it.effect("confirms a subscription by fetching its SNS subscribe URL", () =>
    Effect.gen(function* confirm() {
      const notifications = yield* SesNotifications;
      const host = yield* SnsHost;

      const subscribeUrl =
        "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=arn:aws:sns:eu-west-1:123456789012:ses-feedback&Token=2336412f37";

      const read = yield* notifications.read(
        JSON.stringify(
          signer.sign({
            Message: "You have chosen to subscribe to the topic.",
            MessageId: "22222222-2222-3333-4444-555555555555",
            SubscribeURL: subscribeUrl,
            Timestamp: "2026-11-27T10:00:01.000Z",
            Token: "2336412f37",
            Type: "SubscriptionConfirmation",
          })
        )
      );

      assert.deepStrictEqual(
        read.type === "SubscriptionConfirmation" ? read.subscribeUrl : "",
        subscribeUrl
      );

      yield* notifications.confirmSubscription(subscribeUrl);

      assert.deepStrictEqual(
        yield* host.lastRequestInit,
        Option.some({ redirect: "manual" })
      );

      const refused = yield* notifications
        .confirmSubscription(
          "https://attacker.example.com/?Action=ConfirmSubscription"
        )
        .pipe(Effect.flip);

      const fetched = yield* host.fetched;

      assert.strictEqual(refused._tag, "InvalidSnsMessage");
      assert.notInclude(refused.detail, "attacker.example.com");
      assert.include(fetched, subscribeUrl);
      assert.notInclude(
        fetched,
        "https://attacker.example.com/?Action=ConfirmSubscription"
      );
    })
  );

  it.effect(
    "fails with SnsUnreachable when fetching a signing certificate times out after 10 seconds",
    () =>
      Effect.gen(function* certFetchTimeout() {
        const notifications = yield* SesNotifications;
        const host = yield* SnsHost;

        const certUrl =
          "https://sns.us-east-1.amazonaws.com/SimpleNotificationService-11111111111111111111111111111111.pem";

        yield* host.answerNextWith("never");

        const reading = yield* notifications
          .read(
            JSON.stringify(
              signer.sign(notification(sesComplaint(SES_MESSAGE_ID)), {
                certUrl,
              })
            )
          )
          .pipe(Effect.flip, Effect.forkChild);

        yield* TestClock.adjust("11 seconds");

        const error = yield* Fiber.join(reading);

        assert.strictEqual(error._tag, "SnsUnreachable");
        assert.strictEqual(error.detail, "SNS didn't answer within 10s.");
      })
  );

  it.effect("refuses a signing certificate response larger than 16 KiB", () =>
    Effect.gen(function* oversizedCertificate() {
      const notifications = yield* SesNotifications;
      const host = yield* SnsHost;

      const certUrl =
        "https://sns.us-east-1.amazonaws.com/SimpleNotificationService-22222222222222222222222222222222.pem";

      yield* host.answerNextWith({
        body: "A".repeat(16 * 1024 + 1),
        status: 200,
      });

      const error = yield* notifications
        .read(
          JSON.stringify(
            signer.sign(notification(sesComplaint(SES_MESSAGE_ID)), {
              certUrl,
            })
          )
        )
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "SnsUnreachable");
      assert.include(error.detail, "over 16384 bytes");
    })
  );

  it.effect.each([
    {
      headers: { location: "https://evil.example/cert.pem" },
      name: "3xx redirect",
      status: 302,
    },
    {
      headers: undefined,
      name: "5xx server error",
      status: 503,
    },
  ])(
    "fails with SnsUnreachable and drains the response body on $name",
    ({ headers, status }) =>
      Effect.gen(function* nonOkResponse() {
        const notifications = yield* SesNotifications;
        const host = yield* SnsHost;
        let consumed = false;

        const body = new ReadableStream<Uint8Array>({
          cancel: () => {
            consumed = true;
          },
          pull: (controller) => {
            controller.enqueue(new TextEncoder().encode("error body"));
          },
        });

        const certUrl = `https://sns.us-east-1.amazonaws.com/SimpleNotificationService-33333333333333333333333333333${status}.pem`;

        const planned: PlannedSnsResponse =
          headers === undefined ? { body, status } : { body, headers, status };

        yield* host.answerNextWith(planned);

        const error = yield* notifications
          .read(
            JSON.stringify(
              signer.sign(notification(sesComplaint(SES_MESSAGE_ID)), {
                certUrl,
              })
            )
          )
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "SnsUnreachable");
        assert.isTrue(consumed);
      })
  );

  it.effect.each([
    { body: "not a PEM certificate", name: "missing PEM headers" },
    {
      body: "-----BEGIN CERTIFICATE-----\nZm9v\n-----END CERTIFICATE-----\n",
      name: "invalid DER inside PEM",
    },
  ])("refuses a malformed signing certificate ($name)", ({ body }) =>
    Effect.gen(function* malformedPem() {
      const notifications = yield* SesNotifications;
      const host = yield* SnsHost;
      const suffix = body.startsWith("-----") ? "4444" : "5555";

      const certUrl = `https://sns.us-east-1.amazonaws.com/SimpleNotificationService-${suffix.repeat(8)}.pem`;

      yield* host.answerNextWith({ body, status: 200 });

      const error = yield* notifications
        .read(
          JSON.stringify(
            signer.sign(notification(sesComplaint(SES_MESSAGE_ID)), {
              certUrl,
            })
          )
        )
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "InvalidSnsMessage");
    })
  );

  it.effect(
    "deduplicates concurrent cold certificate fetches with single-flight and reuses the cached CryptoKey",
    () =>
      Effect.gen(function* singleFlightAndCachedKey() {
        const certUrl =
          "https://sns.us-west-2.amazonaws.com/SimpleNotificationService-abcdef0123456789abcdef0123456789.pem";

        const started = yield* Deferred.make<undefined>();
        const release = yield* Deferred.make<undefined>();
        const fetchCount = yield* Ref.make(0);
        const guardCount = yield* Ref.make(0);

        const http = HttpClient.make((request) =>
          Effect.gen(function* gatedCertResponse() {
            const count = yield* Ref.updateAndGet(fetchCount, (n) => n + 1);

            if (count === 1) {
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
            }

            return HttpClientResponse.fromWeb(
              request,
              new Response(signer.certificate, { status: 200 })
            );
          })
        );

        const guard = OutboundGuard.of({
          check: (_host, port) =>
            Ref.update(guardCount, (n) => n + 1).pipe(
              Effect.as(
                NetAddress.inetAddressFromIpStringUnsafe("203.0.113.10", port)
              )
            ),
        });

        const freshLayer = sesNotificationsLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        );

        const importSpy = vi.spyOn(crypto.subtle, "importKey");

        try {
          const results = yield* Effect.gen(function* runConcurrentReads() {
            const notifications = yield* SesNotifications;

            const payloads = Array.from({ length: 20 }, (_, idx) =>
              JSON.stringify(
                signer.sign(
                  notification(
                    sesBounce(SES_MESSAGE_ID, "Permanent"),
                    `msg-sf-${idx}`
                  ),
                  { certUrl }
                )
              )
            );

            const fibers = yield* pipe(
              payloads,
              Effect.forEach((payload) =>
                Effect.forkChild(notifications.read(payload))
              )
            );

            yield* Deferred.await(started);
            yield* Deferred.succeed(release, undefined);

            const batchResults = yield* pipe(
              fibers,
              Effect.forEach((fiber) => Fiber.join(fiber))
            );

            const cachedRead = yield* notifications.read(payloads[0] ?? "");

            return { batchResults, cachedRead };
          }).pipe(Effect.provide(freshLayer));

          assert.strictEqual(results.batchResults.length, 20);
          assert.strictEqual(results.cachedRead.type, "Notification");
          assert.strictEqual(yield* Ref.get(fetchCount), 1);
          assert.strictEqual(yield* Ref.get(guardCount), 1);
          assert.strictEqual(importSpy.mock.calls.length, 1);
        } finally {
          importSpy.mockRestore();
        }
      })
  );
});

describe("An X.509 certificate's public key", () => {
  plainIt("is read from a certificate Amazon issued", () => {
    const pem = readFileSync(
      new URL("fixtures/sns-host-certificate.crt", import.meta.url),
      "utf-8"
    );

    const certificate = new X509Certificate(pem);

    const read = publicKeyOfCertificate(new Uint8Array(certificate.raw));

    assert.deepStrictEqual(
      read.pipe(Option.map((bytes) => Buffer.from(bytes).toString("base64"))),
      Option.some(
        certificate.publicKey
          .export({ format: "der", type: "spki" })
          .toString("base64")
      )
    );
  });

  plainIt("is none in bytes that aren't a certificate", () => {
    assert.isTrue(
      Option.isNone(
        publicKeyOfCertificate(Uint8Array.from([0x30, 0x82, 0xff, 0xff, 0x30]))
      )
    );
  });
});

describe("EventBridge SES tenant status notifications over SNS", () => {
  layer(SnsHostLive)(
    "parses aws.ses Sending Status Disabled and Enabled events",
    (itWithLayer) => {
      itWithLayer.effect(
        "extracts tenant name, status, origin, cause, and lastUpdatedTimestamp from EventBridge SNS notifications",
        () =>
          Effect.gen(function* parseTenantDisabledEvent() {
            const notifications = yield* SesNotifications;

            const disabledEvent = JSON.stringify({
              detail: {
                data: {
                  origin: "AWS_SES",
                  record: {
                    cause: "High bounce rate detected",
                    lastUpdatedTimestamp: 1_767_100_000,
                    status: "DISABLED",
                  },
                },
                version: "1.0.0",
              },
              "detail-type": "Sending Status Disabled",
              resources: [
                "arn:aws:ses:us-east-1:123456789012:tenant/client-acme/tn-001",
              ],
              source: "aws.ses",
            });

            const disabledMsg = yield* notifications.read(
              JSON.stringify(signer.sign(notification(disabledEvent)))
            );

            assert.strictEqual(disabledMsg.type, "Notification");

            if (disabledMsg.type === "Notification") {
              assert.isTrue(Option.isNone(disabledMsg.feedback));

              const tenantEvent = disabledMsg.tenantStatusEvent;

              assert.isDefined(tenantEvent);

              if (tenantEvent !== undefined) {
                assert.isTrue(Option.isSome(tenantEvent));

                if (Option.isSome(tenantEvent)) {
                  assert.strictEqual(
                    tenantEvent.value.tenantName,
                    "client-acme"
                  );
                  assert.strictEqual(tenantEvent.value.region, "us-east-1");
                  assert.strictEqual(tenantEvent.value.status, "DISABLED");
                  assert.strictEqual(tenantEvent.value.origin, "AWS_SES");
                  assert.strictEqual(
                    tenantEvent.value.cause,
                    "High bounce rate detected"
                  );
                  assert.deepStrictEqual(
                    tenantEvent.value.updatedAt,
                    DateTime.makeUnsafe(1_767_100_000 * 1000)
                  );
                }
              }
            }

            const reinstatedEvent = JSON.stringify({
              detail: {
                SendingStatusAggregate: "REINSTATED",
                data: {
                  origin: "CUSTOMER_MANAGED",
                  record: {
                    lastUpdatedTimestamp: "2026-12-30T11:00:00.000Z",
                    status: "REINSTATED",
                  },
                },
              },
              "detail-type": "Sending Status Enabled",
              resources: [
                "arn:aws:ses:eu-west-1:123456789012:tenant/client-acme/tn-001",
              ],
              source: "aws.ses",
            });

            const reinstatedMsg = yield* notifications.read(
              JSON.stringify(signer.sign(notification(reinstatedEvent)))
            );

            assert.strictEqual(reinstatedMsg.type, "Notification");

            if (
              reinstatedMsg.type === "Notification" &&
              reinstatedMsg.tenantStatusEvent !== undefined &&
              Option.isSome(reinstatedMsg.tenantStatusEvent)
            ) {
              assert.strictEqual(
                reinstatedMsg.tenantStatusEvent.value.region,
                "eu-west-1"
              );
              assert.strictEqual(
                reinstatedMsg.tenantStatusEvent.value.status,
                "REINSTATED"
              );
              assert.strictEqual(
                reinstatedMsg.tenantStatusEvent.value.origin,
                "CUSTOMER_MANAGED"
              );
              assert.isNull(reinstatedMsg.tenantStatusEvent.value.cause);
            }

            const disabledPrecedenceEvent = JSON.stringify({
              detail: {
                data: {
                  origin: "AWS_SES",
                  record: {
                    cause: "AWS reputation pause",
                    status: "ENABLED",
                  },
                },
                tenantName: "client-acme",
              },
              "detail-type": "Sending Status Disabled",
              region: "ap-southeast-1",
              source: "aws.ses",
            });

            const disabledPrecedenceMsg = yield* notifications.read(
              JSON.stringify(signer.sign(notification(disabledPrecedenceEvent)))
            );

            assert.strictEqual(disabledPrecedenceMsg.type, "Notification");

            if (
              disabledPrecedenceMsg.type === "Notification" &&
              disabledPrecedenceMsg.tenantStatusEvent !== undefined &&
              Option.isSome(disabledPrecedenceMsg.tenantStatusEvent)
            ) {
              assert.strictEqual(
                disabledPrecedenceMsg.tenantStatusEvent.value.status,
                "DISABLED"
              );
              assert.strictEqual(
                disabledPrecedenceMsg.tenantStatusEvent.value.region,
                "ap-southeast-1"
              );
              assert.strictEqual(
                disabledPrecedenceMsg.tenantStatusEvent.value.tenantName,
                "client-acme"
              );
            } else {
              assert.fail(
                "Expected tenantStatusEvent with DISABLED precedence"
              );
            }

            const unrelatedDetailTypeEvent = JSON.stringify({
              detail: {
                data: {
                  origin: "AWS_SES",
                  record: {
                    status: "DISABLED",
                  },
                },
              },
              "detail-type": "Reputation Metric Updated",
              resources: [
                "arn:aws:ses:us-east-1:123456789012:tenant/client-acme/tn-001",
              ],
              source: "aws.ses",
            });

            const ignoredDetailTypeMsg = yield* notifications.read(
              JSON.stringify(
                signer.sign(notification(unrelatedDetailTypeEvent))
              )
            );

            assert.strictEqual(ignoredDetailTypeMsg.type, "Notification");

            if (ignoredDetailTypeMsg.type === "Notification") {
              assert.isUndefined(ignoredDetailTypeMsg.tenantStatusEvent);
            }

            const nonSesEvent = JSON.stringify({
              detail: { SendingStatusAggregate: "DISABLED" },
              "detail-type": "Sending Status Disabled",
              resources: [
                "arn:aws:ses:us-east-1:123456789012:tenant/client-acme/tn-001",
              ],
              source: "aws.ec2",
            });

            const ignoredMsg = yield* notifications.read(
              JSON.stringify(signer.sign(notification(nonSesEvent)))
            );

            assert.strictEqual(ignoredMsg.type, "Notification");

            if (ignoredMsg.type === "Notification") {
              assert.isUndefined(ignoredMsg.tenantStatusEvent);
            }
          })
      );
    }
  );
});
