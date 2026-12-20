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
  MILLIONVERIFIER_TIMEOUT,
  millionVerifierAddressVerifierLayer,
} from "../src/millionverifier.ts";

const SECRET_API_KEY = "test-key-mmmm";

type PlannedResponse =
  | {
      readonly body: string | ReadableStream<Uint8Array>;
      readonly status: number;
    }
  | "never"
  | "transport-error";

class FakeMillionVerifier extends Context.Service<
  FakeMillionVerifier,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly lastRequestInit: Effect.Effect<
      Option.Option<globalThis.RequestInit>
    >;
    readonly nextResponse: (response: PlannedResponse) => Effect.Effect<void>;
    readonly requestedUrls: Effect.Effect<readonly string[]>;
  }
>()("test/FakeMillionVerifier") {}

const makeFakeMillionVerifierLayer = () =>
  Layer.effectContext(
    Effect.gen(function* setupFakeMillionVerifier() {
      const requestedUrls = yield* Ref.make<readonly string[]>([]);
      const checkedHosts = yield* Ref.make<readonly string[]>([]);
      const blockedHosts = yield* Ref.make<ReadonlySet<string>>(new Set());

      const lastRequestInit = yield* Ref.make(
        Option.none<globalThis.RequestInit>()
      );

      const planned = yield* Ref.make(Option.none<PlannedResponse>());

      const http = HttpClient.make((request) =>
        Effect.gen(function* handleRequest() {
          yield* Ref.update(requestedUrls, (list) => [...list, request.url]);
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
              "203.0.113.43",
              port
            );
          }),
      });

      const verifier = yield* Layer.build(
        millionVerifierAddressVerifierLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        )
      );

      return verifier.pipe(
        Context.add(FakeMillionVerifier, {
          blockHost: (host) =>
            Ref.update(blockedHosts, (set) => new Set([...set, host])),
          checkedHosts: Ref.get(checkedHosts),
          lastRequestInit: Ref.get(lastRequestInit),
          nextResponse: (response) => Ref.set(planned, Option.some(response)),
          requestedUrls: Ref.get(requestedUrls),
        })
      );
    })
  );

describe("MillionVerifier AddressVerifier adapter", () => {
  it.effect(
    "validates API keys via /api/v3/credits through OutboundGuard with redirect manual",
    () =>
      Effect.gen(function* validCredentials() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeMillionVerifier;

        yield* fake.nextResponse({
          body: JSON.stringify({ credits: 3454 }),
          status: 200,
        });

        yield* verifier.validateCredentials(
          "millionverifier",
          Redacted.make(SECRET_API_KEY)
        );

        const urls = yield* fake.requestedUrls;
        const hosts = yield* fake.checkedHosts;
        const init = yield* fake.lastRequestInit;

        assert.strictEqual(urls.length, 1);
        assert.deepStrictEqual(hosts, ["api.millionverifier.com"]);
        assert.deepStrictEqual(Option.getOrUndefined(init), {
          redirect: "manual",
        });

        const parsedUrl = new URL(urls[0] ?? "");

        assert.strictEqual(parsedUrl.origin, "https://api.millionverifier.com");
        assert.strictEqual(parsedUrl.pathname, "/api/v3/credits");
        assert.strictEqual(parsedUrl.searchParams.get("api"), SECRET_API_KEY);
      }).pipe(Effect.provide(makeFakeMillionVerifierLayer()))
  );

  it.effect(
    "rejects invalid API keys on recorded error payloads and HTTP 401/403 without leaking the key",
    () =>
      Effect.gen(function* rejectedKeys() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeMillionVerifier;

        const rejectionCases: readonly PlannedResponse[] = [
          {
            body: JSON.stringify({
              error: "apikey_not_found",
              result: "error",
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              error: "Apikey not found",
              result: "error",
            }),
            status: 200,
          },
          { body: "Unauthorized", status: 401 },
          { body: "Forbidden", status: 403 },
        ];

        for (const planned of rejectionCases) {
          yield* fake.nextResponse(planned);

          const error = yield* verifier
            .validateCredentials(
              "millionverifier",
              Redacted.make(SECRET_API_KEY)
            )
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "InvalidIntegrationApiKey");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }
      }).pipe(Effect.provide(makeFakeMillionVerifierLayer()))
  );

  it.effect(
    "maps recorded MillionVerifier /api/v3/ verdicts accurately and sends expected query params",
    () =>
      Effect.gen(function* verifyVerdicts() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeMillionVerifier;

        const cases = [
          ["ok", "valid"],
          ["catch_all", "catch-all"],
          ["invalid", "invalid"],
          ["disposable", "invalid"],
          ["unknown", "unknown"],
        ] as const;

        for (const [mvResult, expected] of cases) {
          yield* fake.nextResponse({
            body: JSON.stringify({
              credits: 99,
              email: "ada@example.com",
              error: null,
              result: mvResult,
            }),
            status: 200,
          });

          const verdict = yield* verifier.verify(
            "millionverifier",
            Redacted.make(SECRET_API_KEY),
            "ada@example.com"
          );

          assert.strictEqual(verdict, expected);
        }

        const urls = yield* fake.requestedUrls;

        assert.strictEqual(urls.length, cases.length);

        const parsed = new URL(urls[0] ?? "");

        assert.strictEqual(parsed.origin, "https://api.millionverifier.com");
        assert.strictEqual(parsed.pathname, "/api/v3/");
        assert.strictEqual(parsed.searchParams.get("api"), SECRET_API_KEY);
        assert.strictEqual(parsed.searchParams.get("email"), "ada@example.com");
        assert.strictEqual(parsed.searchParams.get("timeout"), "8");
      }).pipe(Effect.provide(makeFakeMillionVerifierLayer()))
  );

  it.effect(
    "fails verify with InvalidIntegrationApiKey when MillionVerifier reports Apikey not found",
    () =>
      Effect.gen(function* verifyRejectedKey() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeMillionVerifier;

        yield* fake.nextResponse({
          body: JSON.stringify({
            email: "ada@example.com",
            error: "Apikey not found",
            result: "error",
            resultcode: 4,
          }),
          status: 200,
        });

        const error = yield* verifier
          .verify(
            "millionverifier",
            Redacted.make(SECRET_API_KEY),
            "ada@example.com"
          )
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "InvalidIntegrationApiKey");
        assert.isFalse(error.detail.includes(SECRET_API_KEY));
      }).pipe(Effect.provide(makeFakeMillionVerifierLayer()))
  );

  it.effect(
    "refuses requests blocked by OutboundGuard (SSRF) before making any HTTP call",
    () =>
      Effect.gen(function* ssrfBlocked() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeMillionVerifier;

        yield* fake.blockHost("api.millionverifier.com");

        const validateError = yield* verifier
          .validateCredentials("millionverifier", Redacted.make(SECRET_API_KEY))
          .pipe(Effect.flip);

        const verifyError = yield* verifier
          .verify(
            "millionverifier",
            Redacted.make(SECRET_API_KEY),
            "ada@example.com"
          )
          .pipe(Effect.flip);

        assert.strictEqual(
          validateError._tag,
          "AddressVerificationUnavailable"
        );
        assert.strictEqual(verifyError._tag, "AddressVerificationUnavailable");
        assert.deepStrictEqual(yield* fake.requestedUrls, []);
        assert.isFalse(validateError.detail.includes(SECRET_API_KEY));
        assert.isFalse(verifyError.detail.includes(SECRET_API_KEY));
      }).pipe(Effect.provide(makeFakeMillionVerifierLayer()))
  );

  it.effect(
    "fails with AddressVerificationUnavailable on timeout, 302 redirect, 5xx, malformed JSON, error result, oversized body, and transport error without leaking the API key",
    () =>
      Effect.gen(function* resilienceAndRedaction() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeMillionVerifier;

        yield* fake.nextResponse("never");

        const fiber = yield* Effect.forkChild(
          verifier
            .verify(
              "millionverifier",
              Redacted.make(SECRET_API_KEY),
              "slow@example.com"
            )
            .pipe(Effect.flip)
        );

        yield* TestClock.adjust(
          Duration.sum(MILLIONVERIFIER_TIMEOUT, Duration.seconds(1))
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
          { body: "Server Error", status: 503 },
          { body: "{not valid json", status: 200 },
          {
            body: JSON.stringify({
              error: "insufficient_credits",
              result: "error",
            }),
            status: 200,
          },
          { body: JSON.stringify({ result: "error" }), status: 200 },
          { body: "x".repeat(70 * 1024), status: 200 },
          "transport-error",
        ];

        for (const planned of failureCases) {
          yield* fake.nextResponse(planned);

          const error = yield* verifier
            .verify(
              "millionverifier",
              Redacted.make(SECRET_API_KEY),
              "ada@example.com"
            )
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "AddressVerificationUnavailable");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }
      }).pipe(Effect.provide(makeFakeMillionVerifierLayer()))
  );
});
