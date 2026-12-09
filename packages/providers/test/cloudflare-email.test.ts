import { assert, layer } from "@effect/vitest";
import { CloudflareEmailProvider } from "@repo/core";
import type {
  CloudflareEmailSettings,
  OutgoingEmail,
  SendDeferred,
} from "@repo/core";
import type { SendFailed } from "@repo/domain";
import {
  Context,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import type { HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { cloudflareEmailProviderLayer } from "../src/cloudflare-email.ts";
import { MAX_FAILURE_DETAIL_LENGTH } from "../src/failure-detail.ts";
import { providerContract } from "./contract.ts";
import type { ReceivedEmail } from "./mailpit.ts";

const ACCOUNT_ID = "023e105f4ecef8ad9ca31a8372d0c353";

const SECOND_ACCOUNT_ID = "1a2b3c4d5e6f708192a3b4c5d6e7f809";

const API_TOKEN = "test-cloudflare-api-token";

const SETTINGS: CloudflareEmailSettings = {
  account: { accountId: ACCOUNT_ID },
  credentials: { apiToken: Redacted.make(API_TOKEN) },
};

const SEND_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/email/sending/send`;

const ACCOUNTS_URL =
  "https://api.cloudflare.com/client/v4/accounts?per_page=50";

const TOKEN_VERIFY_URL =
  "https://api.cloudflare.com/client/v4/user/tokens/verify";

const limitsUrl = (accountId: string) =>
  `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/limits`;

const MESSAGE_ID = "<aB3xK9mP2qR5sT8uV0wX1yZ4cD6fG7hJ9kL0@acme.example>";

interface RecordedResponse {
  readonly status: number;
  readonly body: string;
}

const HUNG_UP = new Error("socket hang up");

const HOST_NOT_FOUND = new TypeError("fetch failed", {
  cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.cloudflare.com"), {
    code: "ENOTFOUND",
  }),
});

const INVALID_HEADER_ERROR = new TypeError(
  'Headers.append: "Bearer secret-cf-token\r\nX-Injected: 1" is an invalid header value.'
);

const sent = (result: {
  readonly delivered?: readonly string[];
  readonly permanent_bounces?: readonly string[];
  readonly suppressed_recipients?: readonly string[];
  readonly message_id?: string;
}) =>
  ({
    body: JSON.stringify({
      errors: [],
      messages: [],
      result: {
        delivered: [],
        permanent_bounces: [],
        queued: [],
        ...result,
      },
      success: true,
    }),
    status: 200,
  }) satisfies RecordedResponse;

const SENT = sent({ delivered: ["ada@example.com"], message_id: MESSAGE_ID });

const refused = (status: number, code: number, message: string) =>
  ({
    body: JSON.stringify({
      errors: [{ code, message }],
      messages: [],
      result: null,
      success: false,
    }),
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
  | "invalid-header"
  | "never";

class CloudflareEndpoint extends Context.Service<
  CloudflareEndpoint,
  {
    readonly requests: Effect.Effect<readonly RecordedRequest[]>;
    readonly answerNextWith: (response: PlannedResponse) => Effect.Effect<void>;
    readonly answerWith: (
      ...responses: readonly PlannedResponse[]
    ) => Effect.Effect<void>;
  }
>()("test/CloudflareEndpoint") {}

const decodeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Unknown)
);

const bodyOf = (request: HttpClientRequest.HttpClientRequest) =>
  request.body._tag === "Uint8Array" && request.body.text !== undefined
    ? decodeJson(request.body.text)
    : undefined;

const CloudflareEndpointLive = Layer.effectContext(
  Effect.gen(function* cloudflareEndpoint() {
    const requests = yield* Ref.make<readonly RecordedRequest[]>([]);

    const queue = yield* Ref.make<readonly PlannedResponse[]>([]);

    const http = HttpClient.make((request) =>
      Effect.gen(function* answer() {
        yield* Ref.update(requests, (earlier) => [
          ...earlier,
          { body: bodyOf(request), request },
        ]);

        const response = Option.getOrElse(
          yield* Ref.modify(queue, (planned) => [
            Option.fromUndefinedOr(planned[0]),
            planned.slice(1),
          ]),
          () => SENT
        );

        if (response === "never") {
          return yield* Effect.never;
        }

        if (
          response === "unanswered" ||
          response === "unreachable" ||
          response === "invalid-header"
        ) {
          const causes = {
            "invalid-header": INVALID_HEADER_ERROR,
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

        return HttpClientResponse.fromWeb(
          request,
          new Response(response.body, {
            headers: { "content-type": "application/json" },
            status: response.status,
          })
        );
      })
    );

    return Context.make(HttpClient.HttpClient, http).pipe(
      Context.add(CloudflareEndpoint, {
        answerNextWith: (response) => Ref.set(queue, [response]),
        answerWith: (...responses) => Ref.set(queue, responses),
        requests: Ref.get(requests),
      })
    );
  })
);

const CloudflareLive = cloudflareEmailProviderLayer.pipe(
  Layer.provideMerge(CloudflareEndpointLive)
);

const Mailbox = Schema.Union([
  Schema.String,
  Schema.Struct({
    address: Schema.String,
    name: Schema.optionalKey(Schema.String),
  }),
]);

const isAddressOnly = Schema.is(Schema.String);

const SendRequest = Schema.Struct({
  from: Mailbox,
  to: Schema.String,
  reply_to: Schema.optionalKey(Schema.String),
  subject: Schema.String,
  html: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

const decodeSendRequest = Schema.decodeUnknownSync(SendRequest);

const asReceived = (email: typeof SendRequest.Type) =>
  ({
    From: isAddressOnly(email.from)
      ? { Address: email.from, Name: "" }
      : { Address: email.from.address, Name: email.from.name ?? "" },
    HTML: email.html ?? "",
    ReplyTo: email.reply_to === undefined ? [] : [{ Address: email.reply_to }],
    Subject: email.subject,
    Text: email.text ?? "",
    To: [{ Address: email.to }],
    headers: Object.fromEntries(
      Object.entries(email.headers ?? {}).map(([name, value]) => [
        name,
        [value],
      ])
    ),
    messageId: MESSAGE_ID,
  }) satisfies ReceivedEmail;

const EMAIL: OutgoingEmail = {
  from: { email: "news@acme.example", name: "Acme News" },
  subject: "This week at Acme",
  text: "Hello Ada",
  to: "ada@example.com",
};

const send = (email: OutgoingEmail = EMAIL) =>
  CloudflareEmailProvider.pipe(
    Effect.flatMap((cloudflare) => cloudflare.send(SETTINGS, email))
  );

const lastRequest = Effect.gen(function* lastRecordedRequest() {
  const requests = yield* (yield* CloudflareEndpoint).requests;
  const last = requests.at(-1);

  return { body: decodeSendRequest(last?.body), request: last?.request };
});

const outcomeOf = (outcome: SendFailed | SendDeferred) =>
  outcome._tag === "SendDeferred"
    ? [
        outcome.everyEmail === true ? "every email deferred" : "deferred",
        outcome.failed.reason,
        outcome.failed.detail,
      ]
    : ["failed", outcome.reason, outcome.detail];

layer(CloudflareLive)("Cloudflare Email Provider", (test) => {
  providerContract(
    test,
    Effect.gen(function* recordedCloudflare() {
      const endpoint = yield* CloudflareEndpoint;
      const cloudflare = yield* CloudflareEmailProvider;

      return {
        received: (to: string) =>
          endpoint.requests.pipe(
            Effect.map((requests) =>
              requests
                .map((recorded) => decodeSendRequest(recorded.body))
                .filter((email) => email.to === to)
                .map(asReceived)
            )
          ),
        send: (email: OutgoingEmail) => cloudflare.send(SETTINGS, email),
      };
    })
  );

  test.effect(
    "sends each email to Cloudflare's API for the connection's account, with its API token, to one recipient",
    () =>
      Effect.gen(function* sentToCloudflare() {
        yield* send();

        const { body, request } = yield* lastRequest;

        assert.strictEqual(request?.method, "POST");
        assert.strictEqual(request?.url, SEND_URL);
        assert.strictEqual(
          request?.headers.authorization,
          `Bearer ${API_TOKEN}`
        );
        assert.strictEqual(body.to, "ada@example.com");
      })
  );

  test.effect(
    "says why Cloudflare refused an email, and tries again later only when Cloudflare shows it didn't take it",
    () =>
      Effect.gen(function* refusals() {
        const endpoint = yield* CloudflareEndpoint;

        const outcomes = yield* Effect.forEach(
          [
            refused(400, 10_001, "email.sending.error.invalid_request_schema"),
            refused(
              403,
              10_102,
              "email.sending.error.authentication.forbidden"
            ),
            refused(
              403,
              10_208,
              "email.sending.error.email.recipient_plan_restricted"
            ),
            refused(429, 10_004, "email.sending.error.throttled"),
            refused(500, 10_002, "email.sending.error.internal_server"),
            { body: "<html>Bad gateway</html>", status: 502 },
            "unanswered" as const,
            "unreachable" as const,
          ],
          (response) =>
            endpoint
              .answerNextWith(response)
              .pipe(Effect.andThen(Effect.flip(send())))
        );

        assert.deepStrictEqual(outcomes.map(outcomeOf), [
          [
            "failed",
            "rejected",
            "10001: email.sending.error.invalid_request_schema",
          ],
          [
            "failed",
            "auth",
            "10102: email.sending.error.authentication.forbidden",
          ],
          [
            "failed",
            "rejected",
            "10208: email.sending.error.email.recipient_plan_restricted",
          ],
          [
            "every email deferred",
            "failed",
            "10004: email.sending.error.throttled",
          ],
          ["failed", "failed", "10002: email.sending.error.internal_server"],
          ["failed", "failed", "Cloudflare answered 502."],
          ["failed", "failed", "Cloudflare didn't answer: socket hang up"],
          [
            "every email deferred",
            "unreachable",
            "Cloudflare didn't answer: getaddrinfo ENOTFOUND api.cloudflare.com",
          ],
        ]);
      })
  );

  test.effect(
    "records an email Cloudflare accepted as failed when it says the address bounced for good or is on its suppression list",
    () =>
      Effect.gen(function* notSent() {
        const endpoint = yield* CloudflareEndpoint;

        const outcomes = yield* Effect.forEach(
          [
            sent({
              message_id: MESSAGE_ID,
              permanent_bounces: ["ada@example.com"],
            }),
            sent({ suppressed_recipients: ["ada@example.com"] }),
          ],
          (response) =>
            endpoint
              .answerNextWith(response)
              .pipe(
                Effect.andThen(
                  Effect.flip(send({ ...EMAIL, to: "Ada@Example.com" }))
                )
              )
        );

        assert.deepStrictEqual(outcomes.map(outcomeOf), [
          [
            "failed",
            "rejected",
            "Cloudflare says the address bounced for good.",
          ],
          [
            "failed",
            "rejected",
            "Cloudflare didn't send it, because the address is on its suppression list.",
          ],
        ]);
      })
  );

  test.effect(
    "sends the sender's name on one line, so it can't start a header of its own",
    () =>
      Effect.gen(function* senderName() {
        yield* send({
          ...EMAIL,
          from: {
            email: "news@acme.example",
            name: "Acme\r\nBcc: everyone@attacker.example",
          },
        });

        const { body } = yield* lastRequest;

        assert.deepStrictEqual(body.from, {
          address: "news@acme.example",
          name: "Acme Bcc: everyone@attacker.example",
        });
      })
  );

  test.effect(
    "redacts API tokens from send failures when a token has invalid characters or fetch rejects the Authorization header",
    () =>
      Effect.gen(function* redactedTokenFailures() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;

        const badToken = "cf_secret_token\r\nX-Injected: 1";

        const invalidCharOutcome = yield* Effect.flip(
          cloudflare.send(
            {
              account: { accountId: ACCOUNT_ID },
              credentials: { apiToken: Redacted.make(badToken) },
            },
            EMAIL
          )
        );

        assert.strictEqual(invalidCharOutcome._tag, "SendFailed");

        if (invalidCharOutcome._tag === "SendFailed") {
          assert.strictEqual(invalidCharOutcome.reason, "auth");
          assert.notInclude(invalidCharOutcome.detail, "cf_secret_token");
          assert.notInclude(invalidCharOutcome.detail, "X-Injected");
        }

        const headerErrorOutcome = yield* endpoint
          .answerNextWith("invalid-header")
          .pipe(Effect.andThen(Effect.flip(send())));

        assert.strictEqual(headerErrorOutcome._tag, "SendFailed");

        if (headerErrorOutcome._tag === "SendFailed") {
          assert.notInclude(headerErrorOutcome.detail, "secret-cf-token");
          assert.notInclude(headerErrorOutcome.detail, "X-Injected");
        }
      })
  );

  test.effect(
    "fails without retrying when Cloudflare doesn't answer within 30 seconds",
    () =>
      Effect.gen(function* cloudflareTimeout() {
        const endpoint = yield* CloudflareEndpoint;

        yield* endpoint.answerNextWith("never");

        const sending = yield* Effect.flip(send()).pipe(Effect.forkChild);

        yield* TestClock.adjust("31 seconds");

        const outcome = yield* Fiber.join(sending);

        assert.deepInclude(outcome, {
          _tag: "SendFailed",
          detail: "Cloudflare didn't answer within 30s.",
          reason: "failed",
        });
      })
  );

  test.effect(
    "fails without retrying when Cloudflare answers 200 with malformed JSON",
    () =>
      Effect.gen(function* malformedJson() {
        const endpoint = yield* CloudflareEndpoint;

        const outcome = yield* endpoint
          .answerNextWith({ body: "not-json{", status: 200 })
          .pipe(Effect.andThen(Effect.flip(send())));

        assert.deepInclude(outcome, {
          _tag: "SendFailed",
          detail: "Cloudflare accepted the email but didn't say its ID.",
          reason: "failed",
        });
      })
  );

  test.effect(
    "strips CR/LF line breaks from email subjects before sending to Cloudflare",
    () =>
      Effect.gen(function* stripsSubjectCrlf() {
        yield* send({
          ...EMAIL,
          subject: "Hello\r\nBcc: attacker@example.com\nWorld",
        });

        const { body } = yield* lastRequest;

        assert.strictEqual(body.subject, "HelloBcc: attacker@example.comWorld");
      })
  );

  test.effect(
    "truncates oversized Cloudflare refusal messages in SendFailed details",
    () =>
      Effect.gen(function* oversizedRefusal() {
        const endpoint = yield* CloudflareEndpoint;

        const outcome = yield* endpoint
          .answerNextWith(
            refused(400, 10_001, `Invalid request: ${"x".repeat(4096)}`)
          )
          .pipe(Effect.andThen(Effect.flip(send())));

        assert.strictEqual(outcome._tag, "SendFailed");

        if (outcome._tag === "SendFailed") {
          assert.strictEqual(outcome.reason, "rejected");
          assert.isAtMost(outcome.detail.length, MAX_FAILURE_DETAIL_LENGTH);
          assert.isTrue(outcome.detail.endsWith("…"));
          assert.isTrue(outcome.detail.startsWith("10001: Invalid request: "));
        }
      })
  );
});

type CloudflareInspectPayload =
  | readonly { readonly id: string; readonly name: string }[]
  | { readonly daily_limit: number }
  | { readonly status: string };

const okJson = (result: CloudflareInspectPayload) =>
  ({
    body: JSON.stringify({
      errors: [],
      messages: [],
      result,
      success: true,
    }),
    status: 200,
  }) satisfies RecordedResponse;

layer(CloudflareLive)("Cloudflare Email Provider inspect", (test) => {
  test.effect(
    "discovers a single valid account and checks Email Sending limits with bearer auth",
    () =>
      Effect.gen(function* discoversSingleAccount() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;
        const before = (yield* endpoint.requests).length;

        yield* endpoint.answerWith(
          okJson([
            { id: ACCOUNT_ID, name: "Acme Account" },
            { id: "not-a-valid-32-hex-id", name: "Ignored Account" },
          ]),
          okJson({ daily_limit: 1000 })
        );

        const result = yield* cloudflare.inspect({
          apiToken: Redacted.make(API_TOKEN),
        });

        assert.deepStrictEqual(result, {
          accountLookupAllowed: true,
          accounts: [{ id: ACCOUNT_ID, name: "Acme Account" }],
          provider: "cloudflare",
          selectedAccountId: ACCOUNT_ID,
          sendingReady: true,
        });

        const recorded = (yield* endpoint.requests).slice(before);

        assert.lengthOf(recorded, 2);
        assert.strictEqual(recorded[0]?.request.method, "GET");
        assert.strictEqual(recorded[0]?.request.url, ACCOUNTS_URL);
        assert.strictEqual(
          recorded[0]?.request.headers.authorization,
          `Bearer ${API_TOKEN}`
        );
        assert.isUndefined(recorded[0]?.body);
        assert.strictEqual(recorded[1]?.request.method, "GET");
        assert.strictEqual(recorded[1]?.request.url, limitsUrl(ACCOUNT_ID));
        assert.strictEqual(
          recorded[1]?.request.headers.authorization,
          `Bearer ${API_TOKEN}`
        );
        assert.isUndefined(recorded[1]?.body);
      })
  );

  test.effect(
    "checks Email Sending limits directly when an explicit account ID is provided",
    () =>
      Effect.gen(function* explicitAccountId() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;
        const before = (yield* endpoint.requests).length;

        yield* endpoint.answerWith(okJson({ daily_limit: 5000 }));

        const result = yield* cloudflare.inspect(
          { apiToken: Redacted.make(API_TOKEN) },
          SECOND_ACCOUNT_ID
        );

        assert.deepStrictEqual(result, {
          accountLookupAllowed: true,
          accounts: [],
          provider: "cloudflare",
          selectedAccountId: SECOND_ACCOUNT_ID,
          sendingReady: true,
        });

        const recorded = (yield* endpoint.requests).slice(before);

        assert.lengthOf(recorded, 1);
        assert.strictEqual(recorded[0]?.request.method, "GET");
        assert.strictEqual(
          recorded[0]?.request.url,
          limitsUrl(SECOND_ACCOUNT_ID)
        );
        assert.strictEqual(
          recorded[0]?.request.headers.authorization,
          `Bearer ${API_TOKEN}`
        );
      })
  );

  test.effect(
    "returns discovered accounts without checking limits when multiple accounts match",
    () =>
      Effect.gen(function* multipleAccounts() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;
        const before = (yield* endpoint.requests).length;

        yield* endpoint.answerWith(
          okJson([
            { id: ACCOUNT_ID, name: "Primary" },
            { id: SECOND_ACCOUNT_ID, name: "Secondary" },
          ])
        );

        const result = yield* cloudflare.inspect({
          apiToken: Redacted.make(API_TOKEN),
        });

        assert.deepStrictEqual(result, {
          accountLookupAllowed: true,
          accounts: [
            { id: ACCOUNT_ID, name: "Primary" },
            { id: SECOND_ACCOUNT_ID, name: "Secondary" },
          ],
          provider: "cloudflare",
          selectedAccountId: null,
          sendingReady: false,
        });

        const recorded = (yield* endpoint.requests).slice(before);

        assert.lengthOf(recorded, 1);
        assert.strictEqual(recorded[0]?.request.url, ACCOUNTS_URL);
      })
  );

  test.effect(
    "degrades gracefully when account lookup is denied but token verification reports active",
    () =>
      Effect.gen(function* narrowActiveToken() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;
        const before = (yield* endpoint.requests).length;

        yield* endpoint.answerWith(
          refused(403, 9109, "Unauthorized to access requested resource"),
          okJson({ status: "active" })
        );

        const result = yield* cloudflare.inspect({
          apiToken: Redacted.make(API_TOKEN),
        });

        assert.deepStrictEqual(result, {
          accountLookupAllowed: false,
          accounts: [],
          provider: "cloudflare",
          selectedAccountId: null,
          sendingReady: false,
        });

        const recorded = (yield* endpoint.requests).slice(before);

        assert.lengthOf(recorded, 2);
        assert.strictEqual(recorded[0]?.request.url, ACCOUNTS_URL);
        assert.strictEqual(recorded[1]?.request.method, "GET");
        assert.strictEqual(recorded[1]?.request.url, TOKEN_VERIFY_URL);
        assert.strictEqual(
          recorded[1]?.request.headers.authorization,
          `Bearer ${API_TOKEN}`
        );
      })
  );

  test.effect(
    "maps invalid tokens, permission denials, rate limits, and transport errors during inspect",
    () =>
      Effect.gen(function* inspectErrors() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;
        const beforeInvalid = (yield* endpoint.requests).length;

        const invalidToken = yield* Effect.flip(
          cloudflare.inspect({
            apiToken: Redacted.make("cf_secret_token\r\nX-Injected: 1"),
          })
        );

        assert.strictEqual(invalidToken._tag, "SendFailed");
        assert.strictEqual(invalidToken.reason, "auth");
        assert.notInclude(invalidToken.detail, "cf_secret_token");
        assert.notInclude(invalidToken.detail, "X-Injected");
        assert.lengthOf((yield* endpoint.requests).slice(beforeInvalid), 0);

        yield* endpoint.answerWith(
          refused(401, 10_000, "Authentication error"),
          okJson({ status: "disabled" })
        );

        const unauthorized = yield* Effect.flip(
          cloudflare.inspect({ apiToken: Redacted.make(API_TOKEN) })
        );

        assert.deepInclude(unauthorized, {
          _tag: "SendFailed",
          detail: "10000: Authentication error",
          reason: "auth",
        });

        yield* endpoint.answerWith(
          refused(403, 10_102, "email.sending.error.authentication.forbidden")
        );

        const missingSendingPermission = yield* Effect.flip(
          cloudflare.inspect({ apiToken: Redacted.make(API_TOKEN) }, ACCOUNT_ID)
        );

        assert.deepInclude(missingSendingPermission, {
          _tag: "SendFailed",
          detail: "10102: email.sending.error.authentication.forbidden",
          reason: "auth",
        });

        yield* endpoint.answerWith(
          refused(429, 10_004, "email.sending.error.throttled")
        );

        const throttled = yield* Effect.flip(
          cloudflare.inspect({ apiToken: Redacted.make(API_TOKEN) }, ACCOUNT_ID)
        );

        assert.deepInclude(throttled, {
          _tag: "SendFailed",
          detail: "10004: email.sending.error.throttled",
          reason: "failed",
        });

        yield* endpoint.answerWith("unreachable");

        const unreachable = yield* Effect.flip(
          cloudflare.inspect({ apiToken: Redacted.make(API_TOKEN) }, ACCOUNT_ID)
        );

        assert.deepInclude(unreachable, {
          _tag: "SendFailed",
          detail:
            "Cloudflare didn't answer: getaddrinfo ENOTFOUND api.cloudflare.com",
          reason: "unreachable",
        });
      })
  );

  test.effect(
    "handles malformed JSON from account discovery and token verification responses",
    () =>
      Effect.gen(function* inspectMalformedJson() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;
        const beforeAccounts = (yield* endpoint.requests).length;

        yield* endpoint.answerWith({ body: "not-json{", status: 200 });

        const malformedAccounts = yield* cloudflare.inspect({
          apiToken: Redacted.make(API_TOKEN),
        });

        assert.deepStrictEqual(malformedAccounts, {
          accountLookupAllowed: false,
          accounts: [],
          provider: "cloudflare",
          selectedAccountId: null,
          sendingReady: false,
        });
        assert.lengthOf((yield* endpoint.requests).slice(beforeAccounts), 1);

        yield* endpoint.answerWith(
          refused(403, 9109, "Unauthorized to access requested resource"),
          { body: "not-json{", status: 200 }
        );

        const malformedVerify = yield* Effect.flip(
          cloudflare.inspect({ apiToken: Redacted.make(API_TOKEN) })
        );

        assert.deepInclude(malformedVerify, {
          _tag: "SendFailed",
          detail: "9109: Unauthorized to access requested resource",
          reason: "auth",
        });
      })
  );

  test.effect(
    "fails without retrying when Cloudflare inspect doesn't answer within 30 seconds",
    () =>
      Effect.gen(function* inspectTimeout() {
        const cloudflare = yield* CloudflareEmailProvider;
        const endpoint = yield* CloudflareEndpoint;
        const before = (yield* endpoint.requests).length;

        yield* endpoint.answerWith("never");

        const inspecting = yield* Effect.flip(
          cloudflare.inspect({ apiToken: Redacted.make(API_TOKEN) })
        ).pipe(Effect.forkChild);

        yield* TestClock.adjust("31 seconds");

        const outcome = yield* Fiber.join(inspecting);

        assert.deepInclude(outcome, {
          _tag: "SendFailed",
          detail: "Cloudflare didn't answer within 30s.",
          reason: "failed",
        });

        const recorded = (yield* endpoint.requests).slice(before);

        assert.lengthOf(recorded, 1);
        assert.strictEqual(recorded[0]?.request.url, ACCOUNTS_URL);
      })
  );
});
