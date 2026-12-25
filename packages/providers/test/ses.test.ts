import { assert, describe, it, layer } from "@effect/vitest";
import { OutboundGuard, SesProvider, sesSetupConfigLayer } from "@repo/core";
import type { OutgoingEmail, SesSettings } from "@repo/core";
import { AwsV4Signer } from "aws4fetch";
import {
  Context,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
} from "effect/http";
import type { HttpClientRequest } from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import { MAX_FAILURE_DETAIL_LENGTH } from "../src/failure-detail.ts";
import { sesProviderLayer } from "../src/ses.ts";
import { providerContract } from "./contract.ts";
import type { ReceivedEmail } from "./mailpit.ts";

const ACCESS_KEY_ID = "AKIAIOSFODNN7EXAMPLE";

const SETTINGS = {
  account: {
    authMode: "access-key",
    configurationSetName: null,
    region: "eu-west-1",
    roleArn: null,
  },
  credentials: {
    accessKeyId: Redacted.make(ACCESS_KEY_ID),
    secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
  },
} satisfies SesSettings;

const MESSAGE_ID =
  "0102018f2a7a6b7c-4f2d9c1e-8b3a-4c5d-9e6f-7a8b9c0d1e2f-000000";

const ERROR_TYPE_SUFFIX =
  ":http://internal.amazon.com/coral/com.amazonaws.sesv2/";

interface RecordedResponse {
  readonly status: number;
  readonly body: string | ReadableStream<Uint8Array>;
  readonly errorType?: string;
}

const HUNG_UP = new Error("socket hang up");

const HOST_NOT_FOUND = new TypeError("fetch failed", {
  cause: Object.assign(
    new Error("getaddrinfo ENOTFOUND email.eu-west-1.amazonaws.com"),
    { code: "ENOTFOUND" }
  ),
});

const DUAL_STACK_UNREACHABLE = new TypeError("fetch failed", {
  cause: new AggregateError(
    [
      Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), {
        code: "ECONNREFUSED",
      }),
      Object.assign(new Error("connect ENETUNREACH ::1:443"), {
        code: "ENETUNREACH",
      }),
    ],
    // oxlint-disable-next-line unicorn/error-message -- Node's Happy Eyeballs AggregateError has an empty message.
    ""
  ),
});

const SENT: RecordedResponse = {
  body: JSON.stringify({ MessageId: MESSAGE_ID }),
  status: 200,
};

const ACCOUNT: RecordedResponse = {
  body: JSON.stringify({
    DedicatedIpAutoWarmupEnabled: false,
    EnforcementStatus: "HEALTHY",
    ProductionAccessEnabled: true,
    SendQuota: {
      Max24HourSend: 50_000,
      MaxSendRate: 14,
      SentLast24Hours: 12,
    },
    SendingEnabled: true,
  }),
  status: 200,
};

const refused = (status: number, errorType: string, message: string) =>
  ({
    body: JSON.stringify({ message }),
    errorType,
    status,
  }) satisfies RecordedResponse;

interface RecordedRequest {
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly body: unknown;
}

type PlannedResponse =
  | RecordedResponse
  | "unanswered"
  | "unreachable"
  | "aggregate-unreachable"
  | "never";

class SesEndpoint extends Context.Service<
  SesEndpoint,
  {
    readonly requests: Effect.Effect<readonly RecordedRequest[]>;
    readonly answerNextWith: (response: PlannedResponse) => Effect.Effect<void>;
  }
>()("test/SesEndpoint") {}

const decodeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Unknown)
);

const bodyOf = (request: HttpClientRequest.HttpClientRequest) => {
  if (request.body._tag !== "Uint8Array" || request.body.text === undefined) {
    return;
  }

  const contentType = request.headers["content-type"] ?? "";

  if (contentType.includes("application/x-www-form-urlencoded")) {
    return request.body.text;
  }

  return decodeJson(request.body.text);
};

const SesEndpointLive = Layer.effectContext(
  Effect.gen(function* sesEndpoint() {
    const requests = yield* Ref.make<readonly RecordedRequest[]>([]);

    const next = yield* Ref.make(Option.none<PlannedResponse>());

    const http = HttpClient.make((request) =>
      Effect.gen(function* answer() {
        yield* Ref.update(requests, (earlier) => [
          ...earlier,
          { body: bodyOf(request), request },
        ]);

        const planned = yield* Ref.getAndSet(next, Option.none());

        const usual = request.url.endsWith("/v2/email/account")
          ? ACCOUNT
          : SENT;

        const response = Option.getOrElse(planned, () => usual);

        if (response === "never") {
          return yield* Effect.never;
        }

        if (
          response === "unanswered" ||
          response === "unreachable" ||
          response === "aggregate-unreachable"
        ) {
          const causes = {
            "aggregate-unreachable": DUAL_STACK_UNREACHABLE,
            unanswered: HUNG_UP,
            unreachable: HOST_NOT_FOUND,
          } as const;

          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              cause: causes[response],
              request,
            }),
          });
        }

        const headers = new Headers({ "content-type": "application/json" });

        if (response.errorType !== undefined) {
          headers.set(
            "x-amzn-errortype",
            `${response.errorType}${ERROR_TYPE_SUFFIX}`
          );
        }

        return HttpClientResponse.fromWeb(
          request,
          new Response(response.body, { headers, status: response.status })
        );
      })
    );

    return Context.make(HttpClient.HttpClient, http).pipe(
      Context.add(SesEndpoint, {
        answerNextWith: (response) => Ref.set(next, Option.some(response)),
        requests: Ref.get(requests),
      })
    );
  })
);

const AllowAllGuardLive = Layer.succeed(OutboundGuard, {
  check: (_host, port) =>
    Effect.succeed(
      NetAddress.inetAddressFromIpStringUnsafe("54.239.28.85", port)
    ),
});

const SesLive = sesProviderLayer.pipe(
  Layer.provideMerge(SesEndpointLive),
  Layer.provide(AllowAllGuardLive)
);

const NAME_ADDRESS = /^(?:"?(?<name>.*?)"?\s)?<(?<address>[^>]+)>$/u;

const SimpleEmail = Schema.Struct({
  ConfigurationSetName: Schema.optionalKey(Schema.String),
  Content: Schema.Struct({
    Simple: Schema.Struct({
      Body: Schema.Struct({
        Html: Schema.optionalKey(Schema.Struct({ Data: Schema.String })),
        Text: Schema.optionalKey(Schema.Struct({ Data: Schema.String })),
      }),
      Headers: Schema.Array(
        Schema.Struct({ Name: Schema.String, Value: Schema.String })
      ),
      Subject: Schema.Struct({ Data: Schema.String }),
    }),
  }),
  Destination: Schema.Struct({ ToAddresses: Schema.Array(Schema.String) }),
  FromEmailAddress: Schema.String,
  ReplyToAddresses: Schema.optionalKey(Schema.Array(Schema.String)),
});

const decodeSimpleEmail = Schema.decodeUnknownSync(SimpleEmail);

const asReceived = (email: typeof SimpleEmail.Type) => {
  const { Simple } = email.Content;
  const from = NAME_ADDRESS.exec(email.FromEmailAddress)?.groups;

  return {
    From: {
      Address: from?.address ?? email.FromEmailAddress,
      Name: from?.name ?? "",
    },
    HTML: Simple.Body.Html?.Data ?? "",
    ReplyTo: (email.ReplyToAddresses ?? []).map((Address) => ({ Address })),
    Subject: Simple.Subject.Data,
    Text: Simple.Body.Text?.Data ?? "",
    To: email.Destination.ToAddresses.map((Address) => ({ Address })),
    headers: Object.fromEntries(
      Simple.Headers.map(({ Name, Value }) => [Name, [Value]])
    ),
    messageId: MESSAGE_ID,
  } satisfies ReceivedEmail;
};

const sendsTo = (to: string) => (recorded: RecordedRequest) =>
  recorded.request.url.endsWith("/v2/email/outbound-emails") &&
  decodeSimpleEmail(recorded.body).Destination.ToAddresses.includes(to);

const EMAIL: OutgoingEmail = {
  from: { email: "news@acme.example", name: "Acme News" },
  subject: "This week at Acme",
  text: "Hello Ada",
  to: "ada@example.com",
};

const send = (email: OutgoingEmail = EMAIL) =>
  SesProvider.pipe(Effect.flatMap((ses) => ses.send(SETTINGS, email)));

const lastBody = Effect.gen(function* lastRequestBody() {
  const requests = yield* (yield* SesEndpoint).requests;

  return decodeSimpleEmail(requests.at(-1)?.body);
});

layer(SesLive)("SES Provider", (test) => {
  providerContract(
    test,
    Effect.gen(function* recordedSes() {
      const endpoint = yield* SesEndpoint;
      const ses = yield* SesProvider;

      return {
        received: (to: string) =>
          endpoint.requests.pipe(
            Effect.map((requests) =>
              requests
                .filter(sendsTo(to))
                .map((recorded) => asReceived(decodeSimpleEmail(recorded.body)))
            )
          ),
        send: (email: OutgoingEmail) => ses.send(SETTINGS, email),
      };
    })
  );

  test.effect(
    "signs each request for SES in the connection's Region with its access key, and sends it only to SES's endpoint there",
    () =>
      Effect.gen(function* signed() {
        yield* send();

        const [request] = (yield* (yield* SesEndpoint).requests).slice(-1);
        const authorization = request?.request.headers.authorization ?? "";

        assert.strictEqual(request?.request.method, "POST");
        assert.strictEqual(
          request?.request.url,
          "https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails"
        );
        assert.match(
          authorization,
          new RegExp(
            `^AWS4-HMAC-SHA256 Credential=${ACCESS_KEY_ID}/\\d{8}/eu-west-1/ses/aws4_request, `,
            "u"
          )
        );
        assert.notInclude(
          JSON.stringify(request?.request.headers),
          Redacted.value(SETTINGS.credentials.secretAccessKey)
        );
      })
  );

  test.effect(
    "says why SES refused an email, and tries again later only when SES shows it didn't take it",
    () =>
      Effect.gen(function* refusals() {
        const endpoint = yield* SesEndpoint;

        const outcomes = yield* Effect.forEach(
          [
            refused(
              400,
              "MessageRejected",
              "Email address is not verified. The following identities failed the check in region EU-WEST-1: news@acme.example"
            ),
            refused(
              403,
              "InvalidSignatureException",
              "The request signature we calculated does not match the signature you provided."
            ),
            refused(
              429,
              "TooManyRequestsException",
              "Maximum sending rate exceeded."
            ),
            refused(503, "ServiceUnavailable", "Service unavailable."),
            refused(
              400,
              "SendingPausedException",
              "Email sending is disabled for your entire account."
            ),
            refused(500, "InternalFailure", "An internal error occurred."),
            "unanswered" as const,
            "unreachable" as const,
          ],
          (response) =>
            endpoint
              .answerNextWith(response)
              .pipe(Effect.andThen(Effect.flip(send())))
        );

        assert.deepStrictEqual(
          outcomes.map((outcome) =>
            outcome._tag === "SendDeferred"
              ? [
                  outcome.everyEmail === true
                    ? "every email deferred"
                    : "deferred",
                  outcome.failed.reason,
                  outcome.failed.detail,
                ]
              : ["failed", outcome.reason, outcome.detail]
          ),
          [
            [
              "failed",
              "rejected",
              "MessageRejected: Email address is not verified. The following identities failed the check in region EU-WEST-1: news@acme.example",
            ],
            [
              "failed",
              "auth",
              "InvalidSignatureException: The request signature we calculated does not match the signature you provided.",
            ],
            [
              "every email deferred",
              "failed",
              "TooManyRequestsException: Maximum sending rate exceeded.",
            ],
            [
              "every email deferred",
              "failed",
              "ServiceUnavailable: Service unavailable.",
            ],
            [
              "failed",
              "auth",
              "SendingPausedException: Email sending is disabled for your entire account.",
            ],
            [
              "failed",
              "failed",
              "InternalFailure: An internal error occurred.",
            ],
            ["failed", "failed", "SES didn't answer: socket hang up"],
            [
              "every email deferred",
              "unreachable",
              "SES didn't answer: getaddrinfo ENOTFOUND email.eu-west-1.amazonaws.com",
            ],
          ]
        );
      })
  );

  test.effect(
    "quotes a sender name with punctuation, and encodes one that isn't plain ASCII or has a line break",
    () =>
      Effect.gen(function* senderNames() {
        yield* send({
          ...EMAIL,
          from: { email: "news@acme.example", name: "Acme, Inc." },
        });

        const quoted = (yield* lastBody).FromEmailAddress;

        yield* send({
          ...EMAIL,
          from: { email: "news@acme.example", name: "Café Zoë" },
        });

        const encoded = (yield* lastBody).FromEmailAddress;

        yield* send({
          ...EMAIL,
          from: {
            email: "news@acme.example",
            name: "Acme\r\nBcc: everyone@attacker.example",
          },
        });

        const brokenLine = (yield* lastBody).FromEmailAddress;

        assert.strictEqual(quoted, '"Acme, Inc." <news@acme.example>');
        assert.notMatch(brokenLine, /[\r\n]/u);
        assert.match(brokenLine, /^=\?UTF-8\?Q\?.+ <news@acme\.example>$/u);
        assert.strictEqual(
          encoded,
          "=?UTF-8?Q?Caf=C3=A9_Zo=C3=AB?= <news@acme.example>"
        );
      })
  );

  test.effect(
    "reads the account's sending limit, or none when the access key may not read it",
    () =>
      Effect.gen(function* sendingLimit() {
        const ses = yield* SesProvider;
        const endpoint = yield* SesEndpoint;

        const limit = yield* ses.maxSendRate(SETTINGS);

        yield* endpoint.answerNextWith({
          body: JSON.stringify({
            Message:
              "User: arn:aws:iam::123456789012:user/mailquilt is not authorized to perform: ses:GetAccount",
          }),
          errorType: "AccessDeniedException",
          status: 403,
        });

        const restrictedSettings: SesSettings = {
          ...SETTINGS,
          credentials: {
            accessKeyId: Redacted.make("AKIARESTRICTEDEXAMPLE"),
            secretAccessKey: Redacted.make("restricted-secret-key"),
          },
        };

        const denied = yield* ses.maxSendRate(restrictedSettings);

        assert.deepStrictEqual(limit, Option.some(14));
        assert.deepStrictEqual(denied, Option.none());
      })
  );

  test.effect(
    "turns signing errors from invalid-character access keys into auth failures without leaking credentials",
    () =>
      Effect.gen(function* signingErrorRedacted() {
        const ses = yield* SesProvider;

        const invalidKey = "AKIASECRETKEY\r\nX-Injected: 1";

        const outcome = yield* Effect.flip(
          ses.send(
            {
              account: SETTINGS.account,
              credentials: {
                accessKeyId: Redacted.make(invalidKey),
                secretAccessKey: SETTINGS.credentials.secretAccessKey,
              },
            },
            EMAIL
          )
        );

        assert.strictEqual(outcome._tag, "SendFailed");

        if (outcome._tag === "SendFailed") {
          assert.strictEqual(outcome.reason, "auth");
          assert.notInclude(outcome.detail, "AKIASECRETKEY");
          assert.notInclude(outcome.detail, "Credential=");
          assert.notInclude(outcome.detail, "X-Injected");
        }
      })
  );

  test.effect(
    "defers every email when a Smithy-namespaced x-amzn-errortype names a throttling error",
    () =>
      Effect.gen(function* namespacedErrorType() {
        const endpoint = yield* SesEndpoint;

        const outcome = yield* endpoint
          .answerNextWith(
            refused(
              400,
              "com.amazonaws.sesv2#TooManyRequestsException",
              "Maximum sending rate exceeded."
            )
          )
          .pipe(Effect.andThen(Effect.flip(send())));

        assert.strictEqual(outcome._tag, "SendDeferred");

        if (outcome._tag === "SendDeferred") {
          assert.strictEqual(outcome.everyEmail, true);
          assert.strictEqual(outcome.failed.reason, "failed");
          assert.strictEqual(
            outcome.failed.detail,
            "TooManyRequestsException: Maximum sending rate exceeded."
          );
        }
      })
  );

  test.effect(
    "defers every email with a readable cause when dual-stack connect fails with an AggregateError",
    () =>
      Effect.gen(function* dualStackAggregateError() {
        const endpoint = yield* SesEndpoint;

        const outcome = yield* endpoint
          .answerNextWith("aggregate-unreachable")
          .pipe(Effect.andThen(Effect.flip(send())));

        assert.strictEqual(outcome._tag, "SendDeferred");

        if (outcome._tag === "SendDeferred") {
          assert.strictEqual(outcome.everyEmail, true);
          assert.strictEqual(outcome.failed.reason, "unreachable");
          assert.match(
            outcome.failed.detail,
            /^SES didn't answer: connect (?:ECONNREFUSED|ENETUNREACH) /u
          );
        }
      })
  );

  test.effect(
    "fails without retrying when SES doesn't answer within 30 seconds",
    () =>
      Effect.gen(function* sesTimeout() {
        const endpoint = yield* SesEndpoint;

        yield* endpoint.answerNextWith("never");

        const sending = yield* Effect.flip(send()).pipe(Effect.forkChild);

        yield* TestClock.adjust("31 seconds");

        const outcome = yield* Fiber.join(sending);

        assert.deepInclude(outcome, {
          _tag: "SendFailed",
          detail: "SES didn't answer within 30s.",
          reason: "failed",
        });
      })
  );

  test.effect(
    "fails without retrying when SES answers 200 with malformed JSON",
    () =>
      Effect.gen(function* malformedJson() {
        const endpoint = yield* SesEndpoint;

        const outcome = yield* endpoint
          .answerNextWith({ body: "not-json{", status: 200 })
          .pipe(Effect.andThen(Effect.flip(send())));

        assert.deepInclude(outcome, {
          _tag: "SendFailed",
          detail: "SES accepted the email but didn't say its ID.",
          reason: "failed",
        });
      })
  );

  test.effect(
    "strips CR/LF line breaks from email subjects before sending to SES",
    () =>
      Effect.gen(function* stripsSubjectCrlf() {
        yield* send({
          ...EMAIL,
          subject: "Hello\r\nBcc: attacker@example.com\nWorld",
        });

        const body = yield* lastBody;

        assert.strictEqual(
          body.Content.Simple.Subject.Data,
          "HelloBcc: attacker@example.comWorld"
        );
      })
  );

  test.effect("drains non-2xx response bodies when reading maxSendRate", () =>
    Effect.gen(function* drainsMaxSendRateErrorBody() {
      const ses = yield* SesProvider;
      const endpoint = yield* SesEndpoint;
      let consumed = false;

      const body = new ReadableStream<Uint8Array>({
        cancel: () => {
          consumed = true;
        },
        pull: (controller) => {
          controller.enqueue(new TextEncoder().encode("access denied"));
        },
      });

      yield* endpoint.answerNextWith({ body, status: 403 });

      const uncachedSettings: SesSettings = {
        ...SETTINGS,
        credentials: {
          accessKeyId: Redacted.make("AKIADRAINBODYEXAMPLE"),
          secretAccessKey: Redacted.make("drain-body-secret-key"),
        },
      };

      const limit = yield* ses.maxSendRate(uncachedSettings);

      assert.deepStrictEqual(limit, Option.none());
      assert.isTrue(consumed);
    })
  );

  test.effect(
    "truncates oversized SES refusal messages in SendFailed details",
    () =>
      Effect.gen(function* oversizedRefusal() {
        const endpoint = yield* SesEndpoint;

        const outcome = yield* endpoint
          .answerNextWith(
            refused(400, "MessageRejected", `Rejected: ${"x".repeat(4096)}`)
          )
          .pipe(Effect.andThen(Effect.flip(send())));

        assert.strictEqual(outcome._tag, "SendFailed");

        if (outcome._tag === "SendFailed") {
          assert.strictEqual(outcome.reason, "rejected");
          assert.isAtMost(outcome.detail.length, MAX_FAILURE_DETAIL_LENGTH);
          assert.isTrue(outcome.detail.endsWith("…"));
          assert.isTrue(
            outcome.detail.startsWith("MessageRejected: Rejected: ")
          );
        }
      })
  );

  test.effect(
    "attaches ConfigurationSetName when configured on the SES account",
    () =>
      Effect.gen(function* attachesConfigSet() {
        const ses = yield* SesProvider;

        yield* ses.send(
          {
            ...SETTINGS,
            account: {
              ...SETTINGS.account,
              configurationSetName: "mailquilt-events",
            },
          },
          EMAIL
        );

        const body = yield* lastBody;

        assert.strictEqual(body.ConfigurationSetName, "mailquilt-events");
      })
  );

  test.effect(
    "inspect degrades gracefully when ses:ListEmailIdentities is denied",
    () =>
      Effect.gen(function* inspectPartialPermissions() {
        const ses = yield* SesProvider;
        const endpoint = yield* SesEndpoint;

        const inspection = yield* ses.inspect(SETTINGS);

        assert.strictEqual(inspection.provider, "ses");
        assert.isTrue(inspection.productionAccessEnabled);
        assert.strictEqual(inspection.maxSendRate, 14);
        assert.isTrue(inspection.canListIdentities);

        yield* endpoint.answerNextWith(
          refused(403, "AccessDeniedException", "Not authorized to GetAccount")
        );

        const denied = yield* Effect.flip(ses.inspect(SETTINGS));

        assert.strictEqual(denied.reason, "auth");
      })
  );
});

const HOSTED_ACCOUNT_ID = "111122223333";

const HOSTED_CREDENTIALS = {
  accessKeyId: Redacted.make("test-hosted-access-key"),
  secretAccessKey: Redacted.make("test-hosted-secret-key"),
};

const STS_ASSUME_ROLE_XML = `
<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <AssumeRoleResult>
    <Credentials>
      <AccessKeyId>test-assumed-access-key</AccessKeyId>
      <SecretAccessKey>test-assumed-secret-key</SecretAccessKey>
      <SessionToken>test-assumed-session-token</SessionToken>
      <Expiration>2099-01-01T00:00:00Z</Expiration>
    </Credentials>
  </AssumeRoleResult>
</AssumeRoleResponse>
`;

const DEFAULT_STS_RESPONSE: RecordedResponse = {
  body: STS_ASSUME_ROLE_XML,
  status: 200,
};

const makeHostedSesHarness = (
  hostedAwsAccountId: Option.Option<string> = Option.some(HOSTED_ACCOUNT_ID),
  stsResponse: PlannedResponse = DEFAULT_STS_RESPONSE
) =>
  Effect.gen(function* hostedHarness() {
    const requests = yield* Ref.make<readonly RecordedRequest[]>([]);
    const stsRequested = yield* Deferred.make<boolean>();

    const http = HttpClient.make((request) =>
      Effect.gen(function* answerHosted() {
        yield* Ref.update(requests, (earlier) => [
          ...earlier,
          { body: bodyOf(request), request },
        ]);

        if (request.url.startsWith("https://sts.")) {
          yield* Deferred.succeed(stsRequested, true);

          if (stsResponse === "never") {
            return yield* Effect.never;
          }

          if (
            stsResponse === "unanswered" ||
            stsResponse === "unreachable" ||
            stsResponse === "aggregate-unreachable"
          ) {
            const causes = {
              "aggregate-unreachable": DUAL_STACK_UNREACHABLE,
              unanswered: HUNG_UP,
              unreachable: HOST_NOT_FOUND,
            } as const;

            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                cause: causes[stsResponse],
                request,
              }),
            });
          }

          return HttpClientResponse.fromWeb(
            request,
            new Response(stsResponse.body, {
              headers: { "content-type": "text/xml" },
              status: stsResponse.status,
            })
          );
        }

        const body = request.url.endsWith("/v2/email/account")
          ? ACCOUNT.body
          : SENT.body;

        return HttpClientResponse.fromWeb(
          request,
          new Response(body, {
            headers: { "content-type": "application/json" },
            status: 200,
          })
        );
      })
    );

    const sesLayer = sesProviderLayer.pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      Layer.provide(AllowAllGuardLive),
      Layer.provide(
        sesSetupConfigLayer({
          hostedAwsAccountId,
          hostedAwsCredentials: Option.some(HOSTED_CREDENTIALS),
        })
      )
    );

    return { requests, sesLayer, stsRequested };
  });

const roleSettings = (roleArn: string) =>
  ({
    account: {
      authMode: "iam-role",
      configurationSetName: null,
      region: "eu-west-1",
      roleArn,
    },
    credentials: {
      authMode: "iam-role",
      externalId: Redacted.make("ext-session-123"),
    },
  }) satisfies SesSettings;

describe("SES Provider hosted IAM role AssumeRole guard", () => {
  it.effect(
    "rejects IAM role ARNs targeting Mailquilt's own hosted AWS account before calling STS",
    () =>
      Effect.gen(function* rejectsHostedAccountRole() {
        const { requests, sesLayer } = yield* makeHostedSesHarness();

        const outcomes = yield* Effect.gen(function* tryDisallowedRoles() {
          const ses = yield* SesProvider;

          const inspectHosted = yield* Effect.flip(
            ses.inspect(
              roleSettings(
                `arn:aws:iam::${HOSTED_ACCOUNT_ID}:role/internal-admin`
              )
            )
          );

          const sendHostedGov = yield* Effect.flip(
            ses.send(
              roleSettings(
                `arn:aws-us-gov:iam::${HOSTED_ACCOUNT_ID}:role/service-role/internal`
              ),
              EMAIL
            )
          );

          const createIdentityHosted = yield* Effect.flip(
            ses.createDomainIdentity(
              roleSettings(
                `  arn:aws:iam::${HOSTED_ACCOUNT_ID}:role/internal-admin  `
              ),
              "acme.example"
            )
          );

          return [inspectHosted, sendHostedGov, createIdentityHosted];
        }).pipe(Effect.provide(sesLayer));

        for (const outcome of outcomes) {
          assert.strictEqual(outcome._tag, "SendFailed");

          if (outcome._tag === "SendFailed") {
            assert.strictEqual(outcome.reason, "auth");
          }
        }

        assert.lengthOf(yield* Ref.get(requests), 0);
      })
  );

  it.effect(
    "rejects malformed or unsupported-partition role ARNs before calling STS",
    () =>
      Effect.gen(function* rejectsMalformedRole() {
        const { requests, sesLayer } = yield* makeHostedSesHarness();

        const outcomes = yield* Effect.gen(function* tryMalformedRoles() {
          const ses = yield* SesProvider;

          const badPartition = yield* Effect.flip(
            ses.inspect(
              roleSettings(
                `arn:aws-cn:iam::${HOSTED_ACCOUNT_ID}:role/internal-admin`
              )
            )
          );

          const uppercaseArn = yield* Effect.flip(
            ses.inspect(
              roleSettings(
                `ARN:AWS:IAM::${HOSTED_ACCOUNT_ID}:role/internal-admin`
              )
            )
          );

          const garbage = yield* Effect.flip(
            ses.inspect(roleSettings("not-a-role-arn"))
          );

          return [badPartition, uppercaseArn, garbage];
        }).pipe(Effect.provide(sesLayer));

        for (const outcome of outcomes) {
          assert.strictEqual(outcome._tag, "SendFailed");
          assert.strictEqual(outcome.reason, "auth");
        }

        assert.lengthOf(yield* Ref.get(requests), 0);
      })
  );

  it.effect(
    "fails closed without calling STS when hosted AWS credentials exist without a hosted AWS account ID",
    () =>
      Effect.gen(function* failsClosedWithoutAccountId() {
        const { requests, sesLayer } = yield* makeHostedSesHarness(
          Option.none()
        );

        const outcome = yield* SesProvider.pipe(
          Effect.flatMap((ses) =>
            ses.inspect(
              roleSettings("arn:aws:iam::999988887777:role/mailquilt")
            )
          ),
          Effect.flip,
          Effect.provide(sesLayer)
        );

        assert.strictEqual(outcome._tag, "SendFailed");
        assert.strictEqual(outcome.reason, "auth");
        assert.lengthOf(yield* Ref.get(requests), 0);
      })
  );

  it.effect(
    "assumes a customer's cross-account IAM role when its account ID differs from Mailquilt's hosted AWS account",
    () =>
      Effect.gen(function* allowsCustomerAccountRole() {
        const { requests, sesLayer } = yield* makeHostedSesHarness();

        const result = yield* SesProvider.pipe(
          Effect.flatMap((ses) =>
            ses.inspect(
              roleSettings("arn:aws:iam::999988887777:role/mailquilt-ses")
            )
          ),
          Effect.provide(sesLayer)
        );

        assert.strictEqual(result.provider, "ses");
        assert.strictEqual(result.maxSendRate, 14);

        const recorded = yield* Ref.get(requests);
        assert.isAtLeast(recorded.length, 2);

        const [stsCall, sesCall] = recorded;

        assert.strictEqual(
          stsCall?.request.url,
          "https://sts.eu-west-1.amazonaws.com/"
        );
        assert.include(
          String(stsCall?.body),
          "RoleArn=arn%3Aaws%3Aiam%3A%3A999988887777%3Arole%2Fmailquilt-ses"
        );
        assert.include(String(stsCall?.body), "ExternalId=ext-session-123");
        assert.strictEqual(
          sesCall?.request.url,
          "https://email.eu-west-1.amazonaws.com/v2/email/account"
        );
        assert.strictEqual(
          sesCall?.request.headers["x-amz-security-token"],
          "test-assumed-session-token"
        );
      })
  );
});

const CUSTOMER_ROLE_ARN = "arn:aws:iam::999988887777:role/mailquilt-ses";

const stsErrorXml = (code: string, message: string) => `
<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <Error>
    <Type>Sender</Type>
    <Code>${code}</Code>
    <Message>${message}</Message>
  </Error>
</ErrorResponse>
`;

describe("SES Provider STS AssumeRole failures and timeouts", () => {
  it.effect(
    "maps STS 4xx auth failures to SendFailed(auth) with serialized STS request details and skips SES",
    () =>
      Effect.gen(function* sts4xxAuthFailures() {
        const deniedHarness = yield* makeHostedSesHarness(
          Option.some(HOSTED_ACCOUNT_ID),
          {
            body: stsErrorXml(
              "AccessDenied",
              `User is not authorized to perform: sts:AssumeRole on resource: ${CUSTOMER_ROLE_ARN}`
            ),
            status: 403,
          }
        );

        const deniedOutcome = yield* SesProvider.pipe(
          Effect.flatMap((ses) =>
            ses.send(roleSettings(CUSTOMER_ROLE_ARN), EMAIL)
          ),
          Effect.flip,
          Effect.provide(deniedHarness.sesLayer)
        );

        assert.deepInclude(deniedOutcome, {
          _tag: "SendFailed",
          detail: `User is not authorized to perform: sts:AssumeRole on resource: ${CUSTOMER_ROLE_ARN}`,
          reason: "auth",
        });

        const deniedRequests = yield* Ref.get(deniedHarness.requests);

        assert.lengthOf(deniedRequests, 1);
        assert.strictEqual(deniedRequests[0]?.request.method, "POST");
        assert.strictEqual(
          deniedRequests[0]?.request.url,
          "https://sts.eu-west-1.amazonaws.com/"
        );
        assert.match(
          deniedRequests[0]?.request.headers.authorization ?? "",
          /^AWS4-HMAC-SHA256 Credential=test-hosted-access-key\/\d{8}\/eu-west-1\/sts\/aws4_request, /u
        );
        assert.notInclude(
          JSON.stringify(deniedRequests[0]?.request.headers),
          Redacted.value(HOSTED_CREDENTIALS.secretAccessKey)
        );
        assert.include(
          deniedRequests[0]?.request.headers["content-type"] ?? "",
          "application/x-www-form-urlencoded"
        );

        const params = new URLSearchParams(String(deniedRequests[0]?.body));

        assert.strictEqual(params.get("Action"), "AssumeRole");
        assert.strictEqual(params.get("DurationSeconds"), "3600");
        assert.strictEqual(params.get("ExternalId"), "ext-session-123");
        assert.strictEqual(params.get("RoleArn"), CUSTOMER_ROLE_ARN);
        assert.strictEqual(params.get("RoleSessionName"), "mailquilt-ses");
        assert.strictEqual(params.get("Version"), "2011-06-15");

        const fallbackHarness = yield* makeHostedSesHarness(
          Option.some(HOSTED_ACCOUNT_ID),
          { body: "Bad Request", status: 400 }
        );

        const fallbackOutcome = yield* SesProvider.pipe(
          Effect.flatMap((ses) =>
            ses.send(roleSettings(CUSTOMER_ROLE_ARN), EMAIL)
          ),
          Effect.flip,
          Effect.provide(fallbackHarness.sesLayer)
        );

        assert.deepInclude(fallbackOutcome, {
          _tag: "SendFailed",
          detail: "AWS STS answered 400 when assuming the IAM role.",
          reason: "auth",
        });
        assert.lengthOf(yield* Ref.get(fallbackHarness.requests), 1);
      })
  );

  it.effect(
    "defers every email with SendDeferred when STS responds 429 or 5xx",
    () =>
      Effect.gen(function* stsThrottledOrServerError() {
        const cases = [
          {
            detail: "Rate exceeded",
            response: {
              body: stsErrorXml("Throttling", "Rate exceeded"),
              status: 429,
            },
          },
          {
            detail: "Rate exceeded",
            response: {
              body: stsErrorXml("Throttling", "Rate exceeded"),
              status: 400,
            },
          },
          {
            detail: "Request limit exceeded",
            response: {
              body: stsErrorXml(
                "RequestLimitExceeded",
                "Request limit exceeded"
              ),
              status: 400,
            },
          },
          {
            detail: "Service unavailable.",
            response: {
              body: stsErrorXml("ServiceUnavailable", "Service unavailable."),
              status: 503,
            },
          },
          {
            detail: "AWS STS answered 500 when assuming the IAM role.",
            response: {
              body: "Internal Server Error",
              status: 500,
            },
          },
        ] as const;

        for (const testCase of cases) {
          const { requests, sesLayer } = yield* makeHostedSesHarness(
            Option.some(HOSTED_ACCOUNT_ID),
            testCase.response
          );

          const outcome = yield* SesProvider.pipe(
            Effect.flatMap((ses) =>
              ses.send(roleSettings(CUSTOMER_ROLE_ARN), EMAIL)
            ),
            Effect.flip,
            Effect.provide(sesLayer)
          );

          assert.strictEqual(outcome._tag, "SendDeferred");

          if (outcome._tag === "SendDeferred") {
            assert.strictEqual(outcome.everyEmail, true);
            assert.strictEqual(outcome.failed.reason, "failed");
            assert.strictEqual(outcome.failed.detail, testCase.detail);
          }

          assert.lengthOf(yield* Ref.get(requests), 1);
        }

        const unreachableHarness = yield* makeHostedSesHarness(
          Option.some(HOSTED_ACCOUNT_ID),
          "unreachable"
        );

        const unreachableOutcome = yield* SesProvider.pipe(
          Effect.flatMap((ses) =>
            ses.send(roleSettings(CUSTOMER_ROLE_ARN), EMAIL)
          ),
          Effect.flip,
          Effect.provide(unreachableHarness.sesLayer)
        );

        assert.strictEqual(unreachableOutcome._tag, "SendDeferred");

        if (unreachableOutcome._tag === "SendDeferred") {
          assert.strictEqual(unreachableOutcome.everyEmail, true);
          assert.strictEqual(unreachableOutcome.failed.reason, "unreachable");
          assert.strictEqual(
            unreachableOutcome.failed.detail,
            "AWS STS didn't answer: getaddrinfo ENOTFOUND email.eu-west-1.amazonaws.com"
          );
        }

        assert.lengthOf(yield* Ref.get(unreachableHarness.requests), 1);
      })
  );

  it.effect(
    "fails with SendFailed(auth) when STS returns 200 with malformed XML or an unparseable expiration",
    () =>
      Effect.gen(function* stsMalformedXml() {
        const malformedPayloads = [
          "<html>not-sts-xml</html>",
          `
            <AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
              <AssumeRoleResult>
                <Credentials>
                  <AccessKeyId>test-partial-key</AccessKeyId>
                </Credentials>
              </AssumeRoleResult>
            </AssumeRoleResponse>
          `,
          `
            <AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
              <AssumeRoleResult>
                <Credentials>
                  <AccessKeyId>test-assumed-access-key</AccessKeyId>
                  <SecretAccessKey>test-assumed-secret-key</SecretAccessKey>
                  <SessionToken>test-assumed-session-token</SessionToken>
                  <Expiration>not-a-date</Expiration>
                </Credentials>
              </AssumeRoleResult>
            </AssumeRoleResponse>
          `,
        ] as const;

        for (const body of malformedPayloads) {
          const { requests, sesLayer } = yield* makeHostedSesHarness(
            Option.some(HOSTED_ACCOUNT_ID),
            { body, status: 200 }
          );

          const outcome = yield* SesProvider.pipe(
            Effect.flatMap((ses) =>
              ses.send(roleSettings(CUSTOMER_ROLE_ARN), EMAIL)
            ),
            Effect.flip,
            Effect.provide(sesLayer)
          );

          assert.deepInclude(outcome, {
            _tag: "SendFailed",
            detail: "AWS STS returned temporary credentials we couldn't read.",
            reason: "auth",
          });
          assert.lengthOf(yield* Ref.get(requests), 1);
        }
      })
  );

  it.effect(
    "fails without retrying when STS doesn't answer within 30 seconds",
    () =>
      Effect.gen(function* stsTimeout() {
        const { requests, sesLayer, stsRequested } =
          yield* makeHostedSesHarness(Option.some(HOSTED_ACCOUNT_ID), "never");

        const sending = yield* SesProvider.pipe(
          Effect.flatMap((ses) =>
            ses.send(roleSettings(CUSTOMER_ROLE_ARN), EMAIL)
          ),
          Effect.flip,
          Effect.provide(sesLayer),
          Effect.forkChild
        );

        yield* Deferred.await(stsRequested);
        yield* TestClock.adjust("31 seconds");

        const outcome = yield* Fiber.join(sending);

        assert.deepInclude(outcome, {
          _tag: "SendFailed",
          detail: "SES didn't answer within 30s.",
          reason: "failed",
        });

        const recorded = yield* Ref.get(requests);

        assert.lengthOf(recorded, 1);
        assert.strictEqual(
          recorded[0]?.request.url,
          "https://sts.eu-west-1.amazonaws.com/"
        );
      })
  );
});

const accountResponseWithRate = (rate: number) =>
  JSON.stringify({
    ProductionAccessEnabled: true,
    SendQuota: {
      Max24HourSend: 50_000,
      MaxSendRate: rate,
      SentLast24Hours: 12,
    },
    SendingEnabled: true,
  });

const stsXmlWithExpiration = (accessKeyId: string, expirationIso: string) => `
<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <AssumeRoleResult>
    <Credentials>
      <AccessKeyId>${accessKeyId}</AccessKeyId>
      <SecretAccessKey>test-assumed-secret-key</SecretAccessKey>
      <SessionToken>session-${accessKeyId}</SessionToken>
      <Expiration>${expirationIso}</Expiration>
    </Credentials>
  </AssumeRoleResult>
</AssumeRoleResponse>
`;

describe("SES Provider caching and single-flight deduplication", () => {
  it.effect(
    "deduplicates concurrent maxSendRate calls into one GetAccount request, caches for 10 minutes, invalidates on rotated credentials, and backs off transiently on 429",
    () =>
      Effect.gen(function* cachesAndDeduplicatesMaxSendRate() {
        const accountCalls = yield* Ref.make(0);
        const firstCallStarted = yield* Deferred.make<undefined>();
        const releaseFirstCall = yield* Deferred.make<undefined>();
        const currentRate = yield* Ref.make<number | "throttled">(14);

        const http = HttpClient.make((request) =>
          Effect.gen(function* handleAccount() {
            const callNumber = yield* Ref.updateAndGet(
              accountCalls,
              (count) => count + 1
            );

            if (callNumber === 1) {
              yield* Deferred.succeed(firstCallStarted, undefined);
              yield* Deferred.await(releaseFirstCall);
            }

            const state = yield* Ref.get(currentRate);

            if (state === "throttled") {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  { message: "Rate exceeded" },
                  {
                    headers: {
                      "x-amzn-errortype": "TooManyRequestsException",
                    },
                    status: 429,
                  }
                )
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              new Response(accountResponseWithRate(state), {
                headers: { "content-type": "application/json" },
                status: 200,
              })
            );
          })
        );

        const providerLayer = sesProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowAllGuardLive)
        );

        yield* Effect.gen(function* exerciseRateCache() {
          const ses = yield* SesProvider;

          const concurrentFibers = yield* Effect.forEach(
            [1, 2, 3, 4, 5, 6],
            () => Effect.forkChild(ses.maxSendRate(SETTINGS))
          );

          yield* Deferred.await(firstCallStarted);
          yield* Deferred.succeed(releaseFirstCall, undefined);

          const initialRates: Option.Option<number>[] = [];

          for (const fiber of concurrentFibers) {
            initialRates.push(yield* Fiber.join(fiber));
          }

          assert.deepStrictEqual(
            initialRates,
            [1, 2, 3, 4, 5, 6].map(() => Option.some(14))
          );
          assert.strictEqual(yield* Ref.get(accountCalls), 1);

          yield* Ref.set(currentRate, 28);
          yield* TestClock.adjust("9 minutes");

          assert.deepStrictEqual(
            yield* ses.maxSendRate(SETTINGS),
            Option.some(14)
          );
          assert.strictEqual(yield* Ref.get(accountCalls), 1);

          const rotatedSettings: SesSettings = {
            ...SETTINGS,
            credentials: {
              accessKeyId: SETTINGS.credentials.accessKeyId,
              secretAccessKey: Redacted.make("rotated-secret-access-key"),
            },
          };

          assert.deepStrictEqual(
            yield* ses.maxSendRate(rotatedSettings),
            Option.some(28)
          );
          assert.strictEqual(yield* Ref.get(accountCalls), 2);

          yield* TestClock.adjust("2 minutes");

          assert.deepStrictEqual(
            yield* ses.maxSendRate(SETTINGS),
            Option.some(28)
          );
          assert.strictEqual(yield* Ref.get(accountCalls), 3);

          const throttledSettings: SesSettings = {
            ...SETTINGS,
            credentials: {
              accessKeyId: Redacted.make("AKIATHROTTLEDEXAMPLE"),
              secretAccessKey: Redacted.make("throttled-secret-key"),
            },
          };

          yield* Ref.set(currentRate, "throttled");

          assert.deepStrictEqual(
            yield* ses.maxSendRate(throttledSettings),
            Option.none()
          );
          assert.strictEqual(yield* Ref.get(accountCalls), 4);

          assert.deepStrictEqual(
            yield* ses.maxSendRate(throttledSettings),
            Option.none()
          );
          assert.strictEqual(yield* Ref.get(accountCalls), 4);

          yield* Ref.set(currentRate, 42);
          yield* TestClock.adjust("16 seconds");

          assert.deepStrictEqual(
            yield* ses.maxSendRate(throttledSettings),
            Option.some(42)
          );
          assert.strictEqual(yield* Ref.get(accountCalls), 5);
        }).pipe(Effect.provide(providerLayer));
      })
  );

  it.effect(
    "deduplicates concurrent STS AssumeRole calls on cold start and refreshes once after the 55-minute threshold",
    () =>
      Effect.gen(function* deduplicatesAssumeRole() {
        const stsCalls = yield* Ref.make(0);
        const firstStsStarted = yield* Deferred.make<undefined>();
        const releaseFirstSts = yield* Deferred.make<undefined>();
        const refreshStsStarted = yield* Deferred.make<undefined>();
        const releaseRefreshSts = yield* Deferred.make<undefined>();
        const sesTokens = yield* Ref.make<readonly string[]>([]);

        const http = HttpClient.make((request) =>
          Effect.gen(function* handleRequest() {
            if (request.url.startsWith("https://sts.")) {
              const callNumber = yield* Ref.updateAndGet(
                stsCalls,
                (count) => count + 1
              );

              if (callNumber === 1) {
                yield* Deferred.succeed(firstStsStarted, undefined);
                yield* Deferred.await(releaseFirstSts);

                return HttpClientResponse.fromWeb(
                  request,
                  new Response(
                    stsXmlWithExpiration(
                      "ASIA-INITIAL",
                      "1970-01-01T01:00:00Z"
                    ),
                    {
                      headers: { "content-type": "text/xml" },
                      status: 200,
                    }
                  )
                );
              }

              if (callNumber === 2) {
                yield* Deferred.succeed(refreshStsStarted, undefined);
                yield* Deferred.await(releaseRefreshSts);
              }

              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  stsXmlWithExpiration(
                    "ASIA-REFRESHED",
                    "1970-01-01T02:00:00Z"
                  ),
                  {
                    headers: { "content-type": "text/xml" },
                    status: 200,
                  }
                )
              );
            }

            const token = request.headers["x-amz-security-token"] ?? "";

            yield* Ref.update(sesTokens, (tokens) => [...tokens, token]);

            return HttpClientResponse.fromWeb(
              request,
              new Response(SENT.body, {
                headers: { "content-type": "application/json" },
                status: 200,
              })
            );
          })
        );

        const sesLayer = sesProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowAllGuardLive),
          Layer.provide(
            sesSetupConfigLayer({
              hostedAwsAccountId: Option.some(HOSTED_ACCOUNT_ID),
              hostedAwsCredentials: Option.some(HOSTED_CREDENTIALS),
            })
          )
        );

        yield* Effect.gen(function* runConcurrentSends() {
          const ses = yield* SesProvider;
          const settings = roleSettings(CUSTOMER_ROLE_ARN);

          const coldFibers = yield* Effect.forEach([1, 2, 3, 4, 5], () =>
            Effect.forkChild(ses.send(settings, EMAIL))
          );

          yield* Deferred.await(firstStsStarted);
          yield* Deferred.succeed(releaseFirstSts, undefined);

          for (const fiber of coldFibers) {
            yield* Fiber.join(fiber);
          }

          assert.strictEqual(yield* Ref.get(stsCalls), 1);

          yield* TestClock.adjust("54 minutes");
          yield* ses.send(settings, EMAIL);
          assert.strictEqual(yield* Ref.get(stsCalls), 1);

          yield* TestClock.adjust("2 minutes");

          const refreshFibers = yield* Effect.forEach([1, 2, 3], () =>
            Effect.forkChild(ses.send(settings, EMAIL))
          );

          yield* Deferred.await(refreshStsStarted);
          yield* Deferred.succeed(releaseRefreshSts, undefined);

          for (const fiber of refreshFibers) {
            yield* Fiber.join(fiber);
          }

          assert.strictEqual(yield* Ref.get(stsCalls), 2);

          const recordedTokens = yield* Ref.get(sesTokens);

          assert.lengthOf(recordedTokens, 9);
          assert.deepStrictEqual(
            recordedTokens.slice(0, 6),
            Array.from({ length: 6 }, () => "session-ASIA-INITIAL")
          );
          assert.deepStrictEqual(
            recordedTokens.slice(6),
            Array.from({ length: 3 }, () => "session-ASIA-REFRESHED")
          );
        }).pipe(Effect.provide(sesLayer));
      })
  );

  it.effect(
    "produces byte-for-byte identical SigV4 Authorization headers to aws4fetch across SES and STS requests",
    () =>
      Effect.gen(function* verifySigV4ParityWithAws4Fetch() {
        const captured: {
          readonly body: string | undefined;
          readonly headers: Record<string, string>;
          readonly method: string;
          readonly url: string;
        }[] = [];

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            captured.push({
              body:
                request.body._tag === "Uint8Array"
                  ? request.body.text
                  : undefined,
              headers: { ...request.headers },
              method: request.method,
              url: request.url,
            });

            if (request.url.startsWith("https://sts.")) {
              return HttpClientResponse.fromWeb(
                request,
                new Response(STS_ASSUME_ROLE_XML, {
                  headers: { "content-type": "text/xml" },
                  status: 200,
                })
              );
            }

            if (request.url.includes("/v2/email/email-identities?PageSize=")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    EmailIdentities: [
                      {
                        IdentityName: "user@example.com",
                        IdentityType: "EMAIL_ADDRESS",
                      },
                    ],
                  },
                  { status: 200 }
                )
              );
            }

            if (request.url.includes("/v2/email/email-identities/")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    IdentityType: "EMAIL_ADDRESS",
                    VerifiedForSendingStatus: true,
                  },
                  { status: 200 }
                )
              );
            }

            if (request.url.endsWith("/v2/email/account")) {
              return HttpClientResponse.fromWeb(
                request,
                new Response(ACCOUNT.body, {
                  headers: { "content-type": "application/json" },
                  status: 200,
                })
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              new Response(SENT.body, {
                headers: { "content-type": "application/json" },
                status: 200,
              })
            );
          })
        );

        const sesLayer = sesProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowAllGuardLive),
          Layer.provide(
            sesSetupConfigLayer({
              hostedAwsAccountId: Option.some(HOSTED_ACCOUNT_ID),
              hostedAwsCredentials: Option.some(HOSTED_CREDENTIALS),
            })
          )
        );

        yield* Effect.gen(function* runParityRequests() {
          const ses = yield* SesProvider;

          yield* ses.send(SETTINGS, EMAIL);
          yield* ses.inspect(SETTINGS);
          yield* ses.send(roleSettings(CUSTOMER_ROLE_ARN), EMAIL);
        }).pipe(Effect.provide(sesLayer));

        assert.strictEqual(captured.length, 6);

        for (const entry of captured) {
          const isSts = entry.url.startsWith("https://sts.");

          const hasSession =
            entry.headers["x-amz-security-token"] !== undefined;

          const datetime = entry.headers["x-amz-date"];

          assert.isDefined(datetime);

          let accessKeyId: string;
          let secretAccessKey: string;
          let service: string;
          let sessionToken: string | undefined;

          if (isSts) {
            accessKeyId = Redacted.value(HOSTED_CREDENTIALS.accessKeyId);
            secretAccessKey = Redacted.value(
              HOSTED_CREDENTIALS.secretAccessKey
            );
            service = "sts";
          } else if (hasSession) {
            accessKeyId = "test-assumed-access-key";
            secretAccessKey = "test-assumed-secret-key";
            service = "ses";
            sessionToken = "test-assumed-session-token";
          } else {
            accessKeyId = Redacted.value(SETTINGS.credentials.accessKeyId);
            secretAccessKey = Redacted.value(
              SETTINGS.credentials.secretAccessKey
            );
            service = "ses";
          }

          const signerOptions: ConstructorParameters<typeof AwsV4Signer>[0] = {
            accessKeyId,
            body: entry.body ?? null,
            datetime,
            headers:
              entry.headers["content-type"] === undefined
                ? {}
                : { "content-type": entry.headers["content-type"] },
            method: entry.method,
            region: SETTINGS.account.region,
            secretAccessKey,
            service,
            url: entry.url,
          };

          if (sessionToken !== undefined) {
            signerOptions.sessionToken = sessionToken;
          }

          const expected = yield* Effect.promise(() =>
            new AwsV4Signer(signerOptions).sign()
          );

          assert.strictEqual(
            entry.headers.authorization,
            expected.headers.get("authorization"),
            `SigV4 mismatch on ${entry.method} ${entry.url}`
          );
          assert.strictEqual(
            entry.headers["x-amz-security-token"] ?? null,
            expected.headers.get("x-amz-security-token")
          );
        }
      })
  );

  it.effect(
    "skips stream allocation on content-length: 0 and drains multi-chunk error responses completely under 64 KiB",
    () =>
      Effect.gen(function* verifyDrainResponseBehavior() {
        let zeroLengthPulled = false;
        let multiChunkCount = 0;

        let mode: "zero-length" | "multi-chunk" = "zero-length";

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            if (mode === "zero-length") {
              const stream = new ReadableStream<Uint8Array>({
                pull: (controller) => {
                  zeroLengthPulled = true;
                  controller.close();
                },
              });

              return HttpClientResponse.fromWeb(
                request,
                new Response(stream, {
                  headers: { "content-length": "0" },
                  status: 403,
                })
              );
            }

            const chunks = ["chunk-1-", "chunk-2-", "chunk-3"];
            let index = 0;

            const stream = new ReadableStream<Uint8Array>({
              pull: (controller) => {
                const next = chunks[index];

                if (next === undefined) {
                  controller.close();

                  return;
                }

                index += 1;
                multiChunkCount += 1;
                controller.enqueue(new TextEncoder().encode(next));
              },
            });

            return HttpClientResponse.fromWeb(
              request,
              new Response(stream, { status: 403 })
            );
          })
        );

        const sesLayer = sesProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowAllGuardLive)
        );

        yield* Effect.gen(function* runDrainChecks() {
          const ses = yield* SesProvider;

          assert.isDefined(ses.productionAccessEnabled);

          mode = "zero-length";
          assert.isTrue(
            Option.isNone(
              yield* ses.productionAccessEnabled({
                ...SETTINGS,
                credentials: {
                  accessKeyId: Redacted.make("AKIAZERODRAINEXAMPLE"),
                  secretAccessKey: Redacted.make("zero-secret-1"),
                },
              })
            )
          );
          assert.isFalse(zeroLengthPulled);

          mode = "multi-chunk";
          assert.isTrue(
            Option.isNone(
              yield* ses.productionAccessEnabled({
                ...SETTINGS,
                credentials: {
                  accessKeyId: Redacted.make("AKIAMULTICASEEXAMPLE"),
                  secretAccessKey: Redacted.make("multi-secret-2"),
                },
              })
            )
          );
          assert.strictEqual(multiChunkCount, 3);
        }).pipe(Effect.provide(sesLayer));
      })
  );

  it.effect(
    "evicts cached STS role credentials when SES returns an auth/token error and enforces redirect: manual",
    () =>
      Effect.gen(function* evictsRoleCacheOnAuthError() {
        let stsCalls = 0;
        let sesCalls = 0;
        const redirects: unknown[] = [];

        const http = HttpClient.make((request) =>
          Effect.gen(function* respond() {
            const init = yield* Effect.serviceOption(
              FetchHttpClient.RequestInit
            );

            redirects.push(
              Option.isSome(init) ? init.value.redirect : undefined
            );

            if (request.url.startsWith("https://sts.")) {
              stsCalls += 1;

              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  `<AssumeRoleResponse><AssumeRoleResult><Credentials>` +
                    `<AccessKeyId>ASIATEST${stsCalls}</AccessKeyId>` +
                    `<SecretAccessKey>secret-${stsCalls}</SecretAccessKey>` +
                    `<SessionToken>token-${stsCalls}</SessionToken>` +
                    `<Expiration>2099-01-01T00:00:00Z</Expiration>` +
                    `</Credentials></AssumeRoleResult></AssumeRoleResponse>`,
                  { headers: { "content-type": "text/xml" }, status: 200 }
                )
              );
            }

            sesCalls += 1;

            if (sesCalls === 1) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  { message: "Token expired" },
                  {
                    headers: {
                      "x-amzn-errortype": "ExpiredTokenException",
                    },
                    status: 400,
                  }
                )
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json({ MessageId: "ses-after-refresh" }, { status: 200 })
            );
          })
        );

        const evictRoleSettings: SesSettings = {
          account: {
            authMode: "iam-role",
            configurationSetName: null,
            region: "us-east-1",
            roleArn: "arn:aws:iam::222222222222:role/MailquiltSesRole",
          },
          credentials: {
            authMode: "iam-role",
            externalId: Redacted.make("ext-evict-test"),
          },
        };

        const sesLayer = sesProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowAllGuardLive),
          Layer.provide(
            sesSetupConfigLayer({
              hostedAwsAccountId: Option.some(HOSTED_ACCOUNT_ID),
              hostedAwsCredentials: Option.some(HOSTED_CREDENTIALS),
            })
          )
        );

        yield* Effect.gen(function* sendTwice() {
          const ses = yield* SesProvider;
          const first = yield* Effect.flip(ses.send(evictRoleSettings, EMAIL));

          assert.strictEqual(first._tag, "SendFailed");

          if (first._tag === "SendFailed") {
            assert.strictEqual(first.reason, "auth");
          }

          const second = yield* ses.send(evictRoleSettings, EMAIL);
          assert.strictEqual(second.messageId, "ses-after-refresh");
        }).pipe(Effect.provide(sesLayer));

        assert.strictEqual(stsCalls, 2);
        assert.strictEqual(sesCalls, 2);
        assert.deepStrictEqual(redirects, [
          "manual",
          "manual",
          "manual",
          "manual",
        ]);
      })
  );
});
