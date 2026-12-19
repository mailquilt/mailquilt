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
  ZEROBOUNCE_TIMEOUT,
  zeroBounceAddressVerifierLayer,
} from "../src/zerobounce.ts";

const SECRET_API_KEY = "test-key-aaaa";

type PlannedResponse =
  | {
      readonly body: string | ReadableStream<Uint8Array>;
      readonly status: number;
    }
  | "never"
  | "transport-error";

class FakeZeroBounce extends Context.Service<
  FakeZeroBounce,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly lastRequestInit: Effect.Effect<
      Option.Option<globalThis.RequestInit>
    >;
    readonly nextResponse: (response: PlannedResponse) => Effect.Effect<void>;
    readonly requestedUrls: Effect.Effect<readonly string[]>;
  }
>()("test/FakeZeroBounce") {}

const makeFakeZeroBounceLayer = () =>
  Layer.effectContext(
    Effect.gen(function* setupFakeZeroBounce() {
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
              Response.json({ Credits: "100" })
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
              "203.0.113.42",
              port
            );
          }),
      });

      const verifier = yield* Layer.build(
        zeroBounceAddressVerifierLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        )
      );

      return verifier.pipe(
        Context.add(FakeZeroBounce, {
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

describe("ZeroBounce AddressVerifier adapter", () => {
  it.effect(
    "validates API keys via /v2/getcredits through OutboundGuard with redirect manual",
    () =>
      Effect.gen(function* validCredentials() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeZeroBounce;

        yield* fake.nextResponse({
          body: JSON.stringify({ Credits: "250" }),
          status: 200,
        });

        yield* verifier.validateCredentials(
          "zerobounce",
          Redacted.make(SECRET_API_KEY)
        );

        const urls = yield* fake.requestedUrls;
        const hosts = yield* fake.checkedHosts;
        const init = yield* fake.lastRequestInit;

        assert.strictEqual(urls.length, 1);
        assert.deepStrictEqual(hosts, ["api.zerobounce.net"]);
        assert.deepStrictEqual(Option.getOrUndefined(init), {
          redirect: "manual",
        });

        const parsedUrl = new URL(urls[0] ?? "");

        assert.strictEqual(parsedUrl.origin, "https://api.zerobounce.net");
        assert.strictEqual(parsedUrl.pathname, "/v2/getcredits");
        assert.strictEqual(
          parsedUrl.searchParams.get("api_key"),
          SECRET_API_KEY
        );
      }).pipe(Effect.provide(makeFakeZeroBounceLayer()))
  );

  it.effect(
    "rejects invalid API keys on Credits=-1, HTTP 401/403, or error payload without leaking the key",
    () =>
      Effect.gen(function* rejectedKeys() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeZeroBounce;

        const rejectionCases: readonly PlannedResponse[] = [
          { body: JSON.stringify({ Credits: "-1" }), status: 200 },
          { body: JSON.stringify({ Error: "Invalid API Key" }), status: 200 },
          { body: "Unauthorized", status: 401 },
          { body: "Forbidden", status: 403 },
        ];

        for (const planned of rejectionCases) {
          yield* fake.nextResponse(planned);

          const error = yield* verifier
            .validateCredentials("zerobounce", Redacted.make(SECRET_API_KEY))
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "InvalidIntegrationApiKey");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }
      }).pipe(Effect.provide(makeFakeZeroBounceLayer()))
  );

  it.effect(
    "maps recorded ZeroBounce /v2/validate verdicts accurately and sends expected query params",
    () =>
      Effect.gen(function* verifyVerdicts() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeZeroBounce;

        const cases = [
          ["valid", "valid"],
          ["invalid", "invalid"],
          ["spamtrap", "invalid"],
          ["abuse", "invalid"],
          ["do_not_mail", "invalid"],
          ["catch-all", "catch-all"],
          ["unknown", "unknown"],
        ] as const;

        for (const [zbStatus, expected] of cases) {
          yield* fake.nextResponse({
            body: JSON.stringify({
              address: "ada@example.com",
              status: zbStatus,
              sub_status: "",
            }),
            status: 200,
          });

          const verdict = yield* verifier.verify(
            "zerobounce",
            Redacted.make(SECRET_API_KEY),
            "ada@example.com"
          );

          assert.strictEqual(verdict, expected);
        }

        const urls = yield* fake.requestedUrls;

        assert.strictEqual(urls.length, cases.length);

        const parsed = new URL(urls[0] ?? "");

        assert.strictEqual(parsed.origin, "https://api.zerobounce.net");
        assert.strictEqual(parsed.pathname, "/v2/validate");
        assert.strictEqual(parsed.searchParams.get("api_key"), SECRET_API_KEY);
        assert.strictEqual(parsed.searchParams.get("email"), "ada@example.com");
        assert.strictEqual(parsed.searchParams.get("ip_address"), "");
      }).pipe(Effect.provide(makeFakeZeroBounceLayer()))
  );

  it.effect(
    "refuses requests blocked by OutboundGuard (SSRF) before making any HTTP call",
    () =>
      Effect.gen(function* ssrfBlocked() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeZeroBounce;

        yield* fake.blockHost("api.zerobounce.net");

        const validateError = yield* verifier
          .validateCredentials("zerobounce", Redacted.make(SECRET_API_KEY))
          .pipe(Effect.flip);

        const verifyError = yield* verifier
          .verify(
            "zerobounce",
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
      }).pipe(Effect.provide(makeFakeZeroBounceLayer()))
  );

  it.effect(
    "fails with AddressVerificationUnavailable on timeout, 302 redirect, 5xx, malformed JSON, oversized body, and transport error without leaking the API key",
    () =>
      Effect.gen(function* resilienceAndRedaction() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeZeroBounce;

        yield* fake.nextResponse("never");

        const fiber = yield* Effect.forkChild(
          verifier
            .verify(
              "zerobounce",
              Redacted.make(SECRET_API_KEY),
              "slow@example.com"
            )
            .pipe(Effect.flip)
        );

        yield* TestClock.adjust(
          Duration.sum(ZEROBOUNCE_TIMEOUT, Duration.seconds(1))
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
          { body: JSON.stringify({ error: "Out of credits" }), status: 200 },
          { body: "x".repeat(70 * 1024), status: 200 },
          "transport-error",
        ];

        for (const planned of failureCases) {
          yield* fake.nextResponse(planned);

          const error = yield* verifier
            .verify(
              "zerobounce",
              Redacted.make(SECRET_API_KEY),
              "ada@example.com"
            )
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "AddressVerificationUnavailable");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }
      }).pipe(Effect.provide(makeFakeZeroBounceLayer()))
  );
});
