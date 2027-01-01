import { assert, describe, it } from "@effect/vitest";
import {
  MailgunProvider,
  PostmarkProvider,
  SendGridProvider,
  SesProvider,
  SesSetupConfig,
} from "@repo/core";
import type {
  MailgunSettings,
  PostmarkSettings,
  SendGridSettings,
  SesSettings,
} from "@repo/core";
import { Duration, Effect, Fiber, Layer, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { mailgunProviderLayer } from "../src/mailgun.ts";
import { postmarkProviderLayer } from "../src/postmark.ts";
import { sendGridProviderLayer } from "../src/sendgrid.ts";
import { sesProviderLayer } from "../src/ses.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";

const SECRET_SES = "test-ses-key-aaaa";
const SECRET_PM = "test-pm-key-bbbb";
const SECRET_MG = "test-mg-key-cccc";
const SECRET_SG = "test-sg-key-dddd";
const TEST_EMAIL = "suppressed-user@example.com";

const makeSesSettings = (tenantName: string | null) =>
  ({
    account: {
      authMode: "access-key",
      configurationSetName: null,
      region: "us-east-1",
      roleArn: null,
      tenantName,
    },
    credentials: {
      accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
      secretAccessKey: Redacted.make(SECRET_SES),
    },
  }) satisfies SesSettings;

const makePostmarkSettings = () =>
  ({
    account: {
      messageStream: "broadcast",
      streamType: "broadcast",
    },
    credentials: {
      serverToken: Redacted.make(SECRET_PM),
    },
  }) satisfies PostmarkSettings;

const makeMailgunSettings = (region: "us" | "eu" = "us") =>
  ({
    account: {
      domain: "mg.acme.example",
      region,
    },
    credentials: {
      apiKey: Redacted.make(SECRET_MG),
    },
  }) satisfies MailgunSettings;

const makeSendGridSettings = () =>
  ({
    credentials: {
      apiKey: Redacted.make(SECRET_SG),
    },
  }) satisfies SendGridSettings;

const assertNoLeaks = (detail: string, secret: string) => {
  assert.isFalse(detail.includes(secret));
  assert.isFalse(detail.includes(TEST_EMAIL));
};

const bodyText = (
  body: readonly (readonly [string, string])[] | string | null
) => (body === null || Array.isArray(body) ? "" : String(body));

describe("downstream provider suppression sync adapters", () => {
  it.effect(
    "pushes SES suppressions with and without TenantName and classifies 429/500/403 cleanly",
    () =>
      Effect.gen(function* testSesPushSuppression() {
        const fake = yield* FakeHttp;
        const ses = yield* SesProvider;
        const push = ses.pushSuppression;

        if (push === undefined) {
          assert.fail("Expected SesProvider.pushSuppression to be defined");
        }

        yield* push(makeSesSettings("client-acme"), {
          emailAddress: TEST_EMAIL,
          reason: "complaint",
        });

        yield* push(makeSesSettings(null), {
          emailAddress: TEST_EMAIL,
          reason: "hard-bounce",
        });

        const requests = yield* fake.requests;
        assert.strictEqual(requests.length, 2);

        const [tenantReq, accountReq] = requests;
        assert.strictEqual(tenantReq?.method, "PUT");
        assert.strictEqual(
          new URL(tenantReq?.url ?? "").pathname,
          "/v2/email/suppression/addresses"
        );
        assert.deepStrictEqual(JSON.parse(bodyText(tenantReq?.body ?? null)), {
          EmailAddress: TEST_EMAIL,
          Reason: "COMPLAINT",
          TenantName: "client-acme",
        });

        assert.deepStrictEqual(JSON.parse(bodyText(accountReq?.body ?? null)), {
          EmailAddress: TEST_EMAIL,
          Reason: "BOUNCE",
        });

        yield* fake.enqueue({
          body: "too many",
          headers: { "retry-after": "120" },
          status: 429,
        });

        const rateErr = yield* Effect.flip(
          push(makeSesSettings("client-acme"), {
            emailAddress: TEST_EMAIL,
            reason: "hard-bounce",
          })
        );

        assert.strictEqual(rateErr._tag, "ProviderSuppressionSyncError");
        assert.isTrue(rateErr.retryable);
        assert.strictEqual(rateErr.statusCode, 429);
        assert.strictEqual(rateErr.retryAfterSeconds, 120);
        assertNoLeaks(rateErr.detail, SECRET_SES);

        yield* fake.enqueue({ body: "boom", status: 500 });

        const serverErr = yield* Effect.flip(
          push(makeSesSettings(null), {
            emailAddress: TEST_EMAIL,
            reason: "manual",
          })
        );

        assert.isTrue(serverErr.retryable);
        assert.strictEqual(serverErr.statusCode, 500);
        assertNoLeaks(serverErr.detail, SECRET_SES);

        yield* fake.enqueue({ body: "denied", status: 403 });

        const authErr = yield* Effect.flip(
          push(makeSesSettings(null), {
            emailAddress: TEST_EMAIL,
            reason: "hard-bounce",
          })
        );

        assert.isFalse(authErr.retryable);
        assert.strictEqual(authErr.statusCode, 403);
        assertNoLeaks(authErr.detail, SECRET_SES);
      }).pipe(
        Effect.provide(
          sesProviderLayer.pipe(
            Layer.provideMerge(
              makeFakeHttpLayer({
                defaultResponse: () => new Response("{}", { status: 200 }),
                ip: "198.51.100.10",
                leakedSecret: SECRET_SES,
              })
            )
          )
        )
      )
  );

  it.effect(
    "pushes Postmark suppressions to the configured stream and handles 429/500/401/timeout",
    () =>
      Effect.gen(function* testPostmarkPushSuppression() {
        const fake = yield* FakeHttp;
        const postmark = yield* PostmarkProvider;
        const push = postmark.pushSuppression;

        if (push === undefined) {
          assert.fail(
            "Expected PostmarkProvider.pushSuppression to be defined"
          );
        }

        yield* push(makePostmarkSettings(), {
          emailAddress: TEST_EMAIL,
          reason: "hard-bounce",
        });

        const requests = yield* fake.requests;
        assert.strictEqual(requests.length, 1);
        const [req] = requests;
        assert.strictEqual(req?.method, "POST");
        const parsedUrl = new URL(req?.url ?? "");
        assert.strictEqual(parsedUrl.hostname, "api.postmarkapp.com");
        assert.strictEqual(
          parsedUrl.pathname,
          "/message-streams/broadcast/suppressions"
        );
        assert.strictEqual(req?.headers["x-postmark-server-token"], SECRET_PM);
        assert.deepStrictEqual(JSON.parse(bodyText(req?.body ?? null)), {
          Suppressions: [{ EmailAddress: TEST_EMAIL }],
        });

        yield* fake.enqueue({ body: "denied", status: 401 });

        const authErr = yield* Effect.flip(
          push(makePostmarkSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "complaint",
          })
        );

        assert.isFalse(authErr.retryable);
        assert.strictEqual(authErr.statusCode, 401);
        assertNoLeaks(authErr.detail, SECRET_PM);

        yield* fake.enqueue({
          body: "slow",
          headers: { "retry-after": "60" },
          status: 429,
        });

        const rateErr = yield* Effect.flip(
          push(makePostmarkSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "unsubscribe",
          })
        );

        assert.isTrue(rateErr.retryable);
        assert.strictEqual(rateErr.statusCode, 429);
        assert.strictEqual(rateErr.retryAfterSeconds, 60);
        assertNoLeaks(rateErr.detail, SECRET_PM);

        yield* fake.enqueue({
          body: JSON.stringify({
            Suppressions: [
              {
                EmailAddress: TEST_EMAIL,
                Message: `secret-detail-${SECRET_PM}`,
                Status: "Failed",
              },
            ],
          }),
          status: 200,
        });

        const itemFailedErr = yield* Effect.flip(
          push(makePostmarkSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "manual",
          })
        );

        assert.isFalse(itemFailedErr.retryable);
        assert.strictEqual(itemFailedErr.statusCode, 200);
        assertNoLeaks(itemFailedErr.detail, SECRET_PM);

        yield* fake.enqueue("never");

        const fiber = yield* Effect.forkChild(
          Effect.flip(
            push(makePostmarkSettings(), {
              emailAddress: TEST_EMAIL,
              reason: "manual",
            })
          )
        );

        yield* TestClock.adjust(Duration.seconds(11));
        const timedOut = yield* Fiber.join(fiber);
        assert.isTrue(timedOut.retryable);
        assertNoLeaks(timedOut.detail, SECRET_PM);
      }).pipe(
        Effect.provide(
          postmarkProviderLayer.pipe(
            Layer.provideMerge(
              makeFakeHttpLayer({
                defaultResponse: () =>
                  new Response('{"Suppressions":[]}', { status: 200 }),
                ip: "198.51.100.10",
                leakedSecret: SECRET_PM,
              })
            )
          )
        )
      )
  );

  it.effect(
    "routes Mailgun suppressions to bounces, complaints, and unsubscribes endpoints on US and EU hosts",
    () =>
      Effect.gen(function* testMailgunPushSuppression() {
        const fake = yield* FakeHttp;
        const mailgun = yield* MailgunProvider;
        const push = mailgun.pushSuppression;

        if (push === undefined) {
          assert.fail("Expected MailgunProvider.pushSuppression to be defined");
        }

        yield* push(makeMailgunSettings("us"), {
          emailAddress: TEST_EMAIL,
          reason: "hard-bounce",
        });
        yield* push(makeMailgunSettings("eu"), {
          emailAddress: TEST_EMAIL,
          reason: "complaint",
        });
        yield* push(makeMailgunSettings("us"), {
          emailAddress: TEST_EMAIL,
          reason: "unsubscribe",
        });

        const requests = yield* fake.requests;
        assert.strictEqual(requests.length, 3);
        const [bounceReq, complaintReq, unsubReq] = requests;

        const bounceUrl = new URL(bounceReq?.url ?? "");
        assert.strictEqual(bounceUrl.hostname, "api.mailgun.net");
        assert.strictEqual(bounceUrl.pathname, "/v3/mg.acme.example/bounces");
        assert.strictEqual(
          bounceReq?.body,
          `address=${encodeURIComponent(TEST_EMAIL)}`
        );

        const complaintUrl = new URL(complaintReq?.url ?? "");
        assert.strictEqual(complaintUrl.hostname, "api.eu.mailgun.net");
        assert.strictEqual(
          complaintUrl.pathname,
          "/v3/mg.acme.example/complaints"
        );

        const unsubUrl = new URL(unsubReq?.url ?? "");
        assert.strictEqual(unsubUrl.hostname, "api.mailgun.net");
        assert.strictEqual(
          unsubUrl.pathname,
          "/v3/mg.acme.example/unsubscribes"
        );

        yield* fake.enqueue({ body: "err", status: 503 });

        const unavailable = yield* Effect.flip(
          push(makeMailgunSettings("us"), {
            emailAddress: TEST_EMAIL,
            reason: "manual",
          })
        );

        assert.isTrue(unavailable.retryable);
        assert.strictEqual(unavailable.statusCode, 503);
        assertNoLeaks(unavailable.detail, SECRET_MG);
      }).pipe(
        Effect.provide(
          mailgunProviderLayer.pipe(
            Layer.provideMerge(
              makeFakeHttpLayer({
                defaultResponse: () => new Response("{}", { status: 200 }),
                ip: "198.51.100.10",
                leakedSecret: SECRET_MG,
              })
            )
          )
        )
      )
  );

  it.effect(
    "pushes SendGrid global suppressions and handles 429/500/401/403/timeout without leaking PII",
    () =>
      Effect.gen(function* testSendGridPushSuppression() {
        const fake = yield* FakeHttp;
        const sendgrid = yield* SendGridProvider;
        const push = sendgrid.pushSuppression;

        if (push === undefined) {
          assert.fail(
            "Expected SendGridProvider.pushSuppression to be defined"
          );
        }

        yield* push(makeSendGridSettings(), {
          emailAddress: TEST_EMAIL,
          reason: "hard-bounce",
        });

        const requests = yield* fake.requests;
        assert.strictEqual(requests.length, 1);
        const [req] = requests;
        assert.strictEqual(req?.method, "POST");
        const parsedUrl = new URL(req?.url ?? "");
        assert.strictEqual(parsedUrl.hostname, "api.sendgrid.com");
        assert.strictEqual(parsedUrl.pathname, "/v3/asm/suppressions/global");
        assert.strictEqual(req?.headers.authorization, `Bearer ${SECRET_SG}`);
        assert.deepStrictEqual(JSON.parse(bodyText(req?.body ?? null)), {
          recipient_emails: [TEST_EMAIL],
        });

        yield* fake.enqueue({
          body: "rate limited",
          headers: { "retry-after": "90" },
          status: 429,
        });

        const rateErr = yield* Effect.flip(
          push(makeSendGridSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "hard-bounce",
          })
        );

        assert.isTrue(rateErr.retryable);
        assert.strictEqual(rateErr.statusCode, 429);
        assert.strictEqual(rateErr.retryAfterSeconds, 90);
        assertNoLeaks(rateErr.detail, SECRET_SG);

        yield* fake.enqueue({ body: "err", status: 500 });

        const err500 = yield* Effect.flip(
          push(makeSendGridSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "complaint",
          })
        );

        assert.isTrue(err500.retryable);
        assert.strictEqual(err500.statusCode, 500);
        assertNoLeaks(err500.detail, SECRET_SG);

        yield* fake.enqueue({ body: "forbidden", status: 403 });

        const err403 = yield* Effect.flip(
          push(makeSendGridSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "unsubscribe",
          })
        );

        assert.isFalse(err403.retryable);
        assert.strictEqual(err403.statusCode, 403);
        assertNoLeaks(err403.detail, SECRET_SG);

        yield* fake.enqueue({ body: "unauth", status: 401 });

        const err401 = yield* Effect.flip(
          push(makeSendGridSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "manual",
          })
        );

        assert.isFalse(err401.retryable);
        assert.strictEqual(err401.statusCode, 401);
        assertNoLeaks(err401.detail, SECRET_SG);

        yield* fake.enqueue("never");

        const fiber = yield* Effect.forkChild(
          Effect.flip(
            push(makeSendGridSettings(), {
              emailAddress: TEST_EMAIL,
              reason: "hard-bounce",
            })
          )
        );

        yield* TestClock.adjust(Duration.seconds(11));
        const timedOut = yield* Fiber.join(fiber);
        assert.isTrue(timedOut.retryable);
        assertNoLeaks(timedOut.detail, SECRET_SG);
      }).pipe(
        Effect.provide(
          sendGridProviderLayer.pipe(
            Layer.provideMerge(
              makeFakeHttpLayer({
                defaultResponse: () => new Response("{}", { status: 201 }),
                ip: "198.51.100.10",
                leakedSecret: SECRET_SG,
              })
            )
          )
        )
      )
  );

  it.effect(
    "classifies SES STS 429/500 and mid-flight transport errors as retryable while keeping SSRF blocked host non-retryable",
    () =>
      Effect.gen(function* testSesStsAndHostErrors() {
        const fake = yield* FakeHttp;
        const ses = yield* SesProvider;
        const push = ses.pushSuppression;

        if (push === undefined) {
          assert.fail("Expected SesProvider.pushSuppression to be defined");
        }

        const roleSettings: SesSettings = {
          account: {
            authMode: "iam-role",
            configurationSetName: null,
            region: "us-east-1",
            roleArn: "arn:aws:iam::222222222222:role/mailquilt-ses-test",
            tenantName: null,
          },
          credentials: {
            authMode: "iam-role",
            externalId: Redacted.make("ext-id-deterministic-01"),
          },
        };

        yield* fake.enqueue({
          body: "<ErrorResponse><Error><Code>Throttling</Code><Message>Rate exceeded</Message></Error></ErrorResponse>",
          status: 429,
        });

        const sts429 = yield* Effect.flip(
          push(roleSettings, {
            emailAddress: TEST_EMAIL,
            reason: "hard-bounce",
          })
        );

        assert.strictEqual(sts429._tag, "ProviderSuppressionSyncError");
        assert.isTrue(sts429.retryable);
        assertNoLeaks(sts429.detail, SECRET_SES);

        yield* fake.enqueue({
          body: "<ErrorResponse><Error><Code>InternalFailure</Code><Message>STS outage</Message></Error></ErrorResponse>",
          status: 500,
        });

        const sts500 = yield* Effect.flip(
          push(roleSettings, {
            emailAddress: TEST_EMAIL,
            reason: "hard-bounce",
          })
        );

        assert.strictEqual(sts500._tag, "ProviderSuppressionSyncError");
        assert.isTrue(sts500.retryable);
        assertNoLeaks(sts500.detail, SECRET_SES);

        yield* fake.enqueue("read-error");

        const stsDrop = yield* Effect.flip(
          push(roleSettings, {
            emailAddress: TEST_EMAIL,
            reason: "hard-bounce",
          })
        );

        assert.strictEqual(stsDrop._tag, "ProviderSuppressionSyncError");
        assert.isTrue(stsDrop.retryable);
        assertNoLeaks(stsDrop.detail, SECRET_SES);

        yield* fake.failNextHostCheck("blocked");

        const blocked = yield* Effect.flip(
          push(
            {
              ...roleSettings,
              account: { ...roleSettings.account, region: "eu-west-1" },
            },
            {
              emailAddress: TEST_EMAIL,
              reason: "hard-bounce",
            }
          )
        );

        assert.strictEqual(blocked._tag, "ProviderSuppressionSyncError");
        assert.isFalse(blocked.retryable);
        assertNoLeaks(blocked.detail, SECRET_SES);
      }).pipe(
        Effect.provide(
          sesProviderLayer.pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                makeFakeHttpLayer({
                  defaultResponse: () => new Response("{}", { status: 200 }),
                  ip: "198.51.100.10",
                  leakedSecret: SECRET_SES,
                }),
                Layer.succeed(SesSetupConfig, {
                  hostedAwsAccountId: Option.some("111111111111"),
                  hostedAwsCredentials: Option.some({
                    accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                    secretAccessKey: Redacted.make(SECRET_SES),
                  }),
                  roleTemplateUrl: "https://templates.example/role.yaml",
                  userTemplateUrl: "https://templates.example/user.yaml",
                })
              )
            )
          )
        )
      )
  );

  it.effect(
    "fails retryably when Postmark returns a malformed or truncated HTTP 200 suppression response",
    () =>
      Effect.gen(function* testPostmarkMalformed200() {
        const fake = yield* FakeHttp;
        const postmark = yield* PostmarkProvider;
        const push = postmark.pushSuppression;

        if (push === undefined) {
          assert.fail(
            "Expected PostmarkProvider.pushSuppression to be defined"
          );
        }

        yield* fake.enqueue({
          body: '{"Suppressions":[{"Status":"Suppressed"',
          status: 200,
        });

        const truncated = yield* Effect.flip(
          push(makePostmarkSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "hard-bounce",
          })
        );

        assert.strictEqual(truncated._tag, "ProviderSuppressionSyncError");
        assert.isTrue(truncated.retryable);
        assert.strictEqual(truncated.statusCode, 200);
        assertNoLeaks(truncated.detail, SECRET_PM);

        yield* fake.enqueue({
          body: "<html>502 Bad Gateway</html>",
          status: 200,
        });

        const htmlErr = yield* Effect.flip(
          push(makePostmarkSettings(), {
            emailAddress: TEST_EMAIL,
            reason: "complaint",
          })
        );

        assert.strictEqual(htmlErr._tag, "ProviderSuppressionSyncError");
        assert.isTrue(htmlErr.retryable);
        assert.strictEqual(htmlErr.statusCode, 200);
        assertNoLeaks(htmlErr.detail, SECRET_PM);
      }).pipe(
        Effect.provide(
          postmarkProviderLayer.pipe(
            Layer.provideMerge(
              makeFakeHttpLayer({
                defaultResponse: () => new Response("{}", { status: 200 }),
                ip: "198.51.100.10",
                leakedSecret: SECRET_PM,
              })
            )
          )
        )
      )
  );
});
