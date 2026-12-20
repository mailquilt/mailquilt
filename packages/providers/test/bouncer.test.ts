import { assert, describe, it } from "@effect/vitest";
import { AddressVerifier, OutboundBlocked, OutboundGuard } from "@repo/core";
import {
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
} from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import {
  BOUNCER_TIMEOUT,
  bouncerAddressVerifierLayer,
} from "../src/bouncer.ts";

const SECRET_API_KEY = "test-key-bbbb";

type PlannedResponse =
  | {
      readonly body: string | ReadableStream<Uint8Array>;
      readonly status: number;
    }
  | "never"
  | "transport-error";

interface RecordedRequest {
  readonly apiKeyHeader: string | undefined;
  readonly url: string;
}

class FakeBouncer extends Context.Service<
  FakeBouncer,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly lastRequestInit: Effect.Effect<
      Option.Option<globalThis.RequestInit>
    >;
    readonly nextResponse: (response: PlannedResponse) => Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly RecordedRequest[]>;
  }
>()("test/FakeBouncer") {}

const makeFakeBouncerLayer = () =>
  Layer.effectContext(
    Effect.gen(function* setupFakeBouncer() {
      const requests = yield* Ref.make<readonly RecordedRequest[]>([]);
      const checkedHosts = yield* Ref.make<readonly string[]>([]);
      const blockedHosts = yield* Ref.make<ReadonlySet<string>>(new Set());

      const lastRequestInit = yield* Ref.make(
        Option.none<globalThis.RequestInit>()
      );

      const planned = yield* Ref.make(Option.none<PlannedResponse>());

      const http = HttpClient.make((request) =>
        Effect.gen(function* handleRequest() {
          yield* Ref.update(requests, (list) => [
            ...list,
            {
              apiKeyHeader: request.headers["x-api-key"],
              url: request.url,
            },
          ]);
          yield* Ref.set(
            lastRequestInit,
            yield* Effect.serviceOption(FetchHttpClient.RequestInit)
          );

          const next = yield* Ref.getAndSet(planned, Option.none());

          if (Option.isNone(next)) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({ credits: 100 })
            );
          }

          if (next.value === "never") {
            return yield* Effect.never;
          }

          if (next.value === "transport-error") {
            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                cause: new Error(`connect ECONNREFUSED ${request.url}`),
                request,
              }),
            });
          }

          return HttpClientResponse.fromWeb(
            request,
            new Response(next.value.body, { status: next.value.status })
          );
        })
      );

      const guard = OutboundGuard.of({
        check: (host, port) =>
          Effect.gen(function* checkHost() {
            yield* Ref.update(checkedHosts, (list) => [...list, host]);

            if ((yield* Ref.get(blockedHosts)).has(host)) {
              return yield* new OutboundBlocked({ host });
            }

            return NetAddress.inetAddressFromIpStringUnsafe(
              "203.0.113.44",
              port
            );
          }),
      });

      const verifier = yield* Layer.build(
        bouncerAddressVerifierLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        )
      );

      return verifier.pipe(
        Context.add(FakeBouncer, {
          blockHost: (host) =>
            Ref.update(blockedHosts, (set) => new Set([...set, host])),
          checkedHosts: Ref.get(checkedHosts),
          lastRequestInit: Ref.get(lastRequestInit),
          nextResponse: (response) => Ref.set(planned, Option.some(response)),
          requests: Ref.get(requests),
        })
      );
    })
  );

describe("Bouncer AddressVerifier adapter", () => {
  it.effect(
    "validates API keys via /v1.1/credits with header-only x-api-key auth through OutboundGuard and redirect manual",
    () =>
      Effect.gen(function* validCredentials() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeBouncer;

        yield* fake.nextResponse({
          body: JSON.stringify({ credits: 14_550 }),
          status: 200,
        });

        yield* verifier.validateCredentials(
          "bouncer",
          Redacted.make(SECRET_API_KEY)
        );

        const requests = yield* fake.requests;
        const hosts = yield* fake.checkedHosts;
        const init = yield* fake.lastRequestInit;

        assert.strictEqual(requests.length, 1);
        assert.deepStrictEqual(hosts, ["api.usebouncer.com"]);
        assert.deepStrictEqual(Option.getOrUndefined(init), {
          redirect: "manual",
        });

        const [recorded] = requests;
        const parsedUrl = new URL(recorded?.url ?? "");

        assert.strictEqual(parsedUrl.origin, "https://api.usebouncer.com");
        assert.strictEqual(parsedUrl.pathname, "/v1.1/credits");
        assert.strictEqual(parsedUrl.search, "");
        assert.strictEqual(recorded?.apiKeyHeader, SECRET_API_KEY);
      }).pipe(Effect.provide(makeFakeBouncerLayer()))
  );

  it.effect(
    "rejects invalid API keys on HTTP 401/403 and non-printable header characters without leaking the key",
    () =>
      Effect.gen(function* rejectedKeys() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeBouncer;

        const rejectionCases: readonly PlannedResponse[] = [
          {
            body: JSON.stringify({
              error: "Unauthorized",
              message: "user not found",
              status: 401,
            }),
            status: 401,
          },
          { body: "Forbidden", status: 403 },
        ];

        for (const planned of rejectionCases) {
          yield* fake.nextResponse(planned);

          const error = yield* verifier
            .validateCredentials("bouncer", Redacted.make(SECRET_API_KEY))
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "InvalidIntegrationApiKey");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }

        const badHeaderError = yield* verifier
          .validateCredentials("bouncer", Redacted.make("bad\r\nkey"))
          .pipe(Effect.flip);

        assert.strictEqual(badHeaderError._tag, "InvalidIntegrationApiKey");
      }).pipe(Effect.provide(makeFakeBouncerLayer()))
  );

  it.effect(
    "maps recorded Bouncer /v1.1/email/verify payloads accurately and sends x-api-key header only",
    () =>
      Effect.gen(function* verifyVerdicts() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeBouncer;

        interface BouncerVerifyPayload {
          readonly account?: {
            readonly disabled?: string | boolean | null;
          } | null;
          readonly domain?: {
            readonly acceptAll?: string | boolean | null;
            readonly disposable?: string | boolean | null;
          } | null;
          readonly reason?: string | null;
          readonly status: string;
        }

        const cases: readonly {
          readonly expected: "valid" | "invalid" | "catch-all" | "unknown";
          readonly payload: BouncerVerifyPayload;
        }[] = [
          {
            expected: "valid",
            payload: {
              domain: { acceptAll: "no", disposable: "no" },
              reason: "accepted_email",
              status: "deliverable",
            },
          },
          {
            expected: "invalid",
            payload: {
              reason: "rejected_email",
              status: "undeliverable",
            },
          },
          {
            expected: "catch-all",
            payload: {
              domain: { acceptAll: "yes", disposable: "no" },
              reason: "low_deliverability",
              status: "risky",
            },
          },
          {
            expected: "invalid",
            payload: {
              domain: { acceptAll: "no", disposable: "yes" },
              reason: "low_quality",
              status: "risky",
            },
          },
          {
            expected: "invalid",
            payload: {
              account: { disabled: "yes" },
              domain: { acceptAll: "no", disposable: "no" },
              reason: "low_quality",
              status: "risky",
            },
          },
          {
            expected: "unknown",
            payload: {
              domain: { acceptAll: "no", disposable: "no" },
              reason: "low_quality",
              status: "risky",
            },
          },
          {
            expected: "unknown",
            payload: {
              account: null,
              domain: null,
              reason: null,
              status: "unknown",
            },
          },
          {
            expected: "valid",
            payload: {
              account: { disabled: null },
              domain: { acceptAll: null, disposable: null },
              reason: "accepted_email",
              status: "deliverable",
            },
          },
        ];

        for (const testCase of cases) {
          yield* fake.nextResponse({
            body: JSON.stringify(testCase.payload),
            status: 200,
          });

          const verdict = yield* verifier.verify(
            "bouncer",
            Redacted.make(SECRET_API_KEY),
            "ada@example.com"
          );

          assert.strictEqual(verdict, testCase.expected);
        }

        const requests = yield* fake.requests;

        assert.strictEqual(requests.length, cases.length);

        const [first] = requests;
        const parsed = new URL(first?.url ?? "");

        assert.strictEqual(parsed.origin, "https://api.usebouncer.com");
        assert.strictEqual(parsed.pathname, "/v1.1/email/verify");
        assert.strictEqual(parsed.searchParams.get("email"), "ada@example.com");
        assert.strictEqual(parsed.searchParams.get("timeout"), "8");
        assert.isFalse((first?.url ?? "").includes(SECRET_API_KEY));
        assert.strictEqual(first?.apiKeyHeader, SECRET_API_KEY);
      }).pipe(Effect.provide(makeFakeBouncerLayer()))
  );

  it.effect(
    "refuses requests blocked by OutboundGuard (SSRF) before making any HTTP call",
    () =>
      Effect.gen(function* ssrfBlocked() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeBouncer;

        yield* fake.blockHost("api.usebouncer.com");

        const validateError = yield* verifier
          .validateCredentials("bouncer", Redacted.make(SECRET_API_KEY))
          .pipe(Effect.flip);

        const verifyError = yield* verifier
          .verify("bouncer", Redacted.make(SECRET_API_KEY), "ada@example.com")
          .pipe(Effect.flip);

        assert.strictEqual(
          validateError._tag,
          "AddressVerificationUnavailable"
        );
        assert.strictEqual(verifyError._tag, "AddressVerificationUnavailable");
        assert.deepStrictEqual(yield* fake.requests, []);
        assert.isFalse(validateError.detail.includes(SECRET_API_KEY));
        assert.isFalse(verifyError.detail.includes(SECRET_API_KEY));
      }).pipe(Effect.provide(makeFakeBouncerLayer()))
  );

  it.effect(
    "fails with AddressVerificationUnavailable on timeout, 302 redirect, 402 out-of-credits, 5xx, malformed JSON, oversized body, and transport error without leaking the API key",
    () =>
      Effect.gen(function* resilienceAndRedaction() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeBouncer;

        yield* fake.nextResponse("never");

        const fiber = yield* Effect.forkChild(
          verifier
            .verify(
              "bouncer",
              Redacted.make(SECRET_API_KEY),
              "slow@example.com"
            )
            .pipe(Effect.flip)
        );

        yield* TestClock.adjust(
          Duration.sum(BOUNCER_TIMEOUT, Duration.seconds(1))
        );

        const timeoutExit = yield* Fiber.await(fiber);

        assert.isTrue(Exit.isSuccess(timeoutExit));

        if (Exit.isSuccess(timeoutExit)) {
          assert.strictEqual(
            timeoutExit.value._tag,
            "AddressVerificationUnavailable"
          );
        }

        const failureCases: readonly PlannedResponse[] = [
          { body: "", status: 302 },
          {
            body: JSON.stringify({
              error: "Payment Required",
              message: "0 credits left",
              status: "402",
            }),
            status: 402,
          },
          { body: "Server Error", status: 503 },
          { body: "{not valid json", status: 200 },
          { body: JSON.stringify({}), status: 200 },
          { body: "x".repeat(70 * 1024), status: 200 },
          "transport-error",
        ];

        for (const planned of failureCases) {
          yield* fake.nextResponse(planned);

          const error = yield* verifier
            .verify("bouncer", Redacted.make(SECRET_API_KEY), "ada@example.com")
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "AddressVerificationUnavailable");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }
      }).pipe(Effect.provide(makeFakeBouncerLayer()))
  );
});
