import { assert, describe, it } from "@effect/vitest";
import { Duration, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";

import {
  ADDRESS_VERIFICATION_TIMEOUT,
  makeAddressVerifierRequester,
} from "../src/address-verifier-http.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";
import type { PlannedHttpResponse } from "./fake-http.ts";

const VENDOR_HOST = "api.verifier.example";

const SECRET_API_KEY = "test-verifier-key-aaaa";

const SECRET_URL = `https://${VENDOR_HOST}/v1/verify?api_key=${SECRET_API_KEY}&email=ada@example.com`;

describe(makeAddressVerifierRequester, () => {
  it.effect(
    "checks OutboundGuard, disables redirects, forwards headers, and returns response text on 2xx",
    () =>
      Effect.gen(function* sendsGuardedRequest() {
        const fake = yield* FakeHttp;

        const requestVendor = yield* makeAddressVerifierRequester({
          host: VENDOR_HOST,
          vendorLabel: "Verifier",
        });

        yield* fake.enqueue({
          body: JSON.stringify({ ok: true }),
          status: 200,
        });

        const text = yield* requestVendor({
          headers: { "x-api-key": SECRET_API_KEY },
          url: `https://${VENDOR_HOST}/v1/credits`,
        });

        assert.strictEqual(text, JSON.stringify({ ok: true }));
        assert.deepStrictEqual(yield* fake.checkedHosts, [VENDOR_HOST]);

        const requests = yield* fake.requests;
        assert.lengthOf(requests, 1);
        assert.strictEqual(requests[0]?.method, "GET");
        assert.strictEqual(requests[0]?.redirect, "manual");
        assert.strictEqual(requests[0]?.headers.accept, "application/json");
        assert.strictEqual(requests[0]?.headers["x-api-key"], SECRET_API_KEY);
      }).pipe(
        Effect.provide(makeFakeHttpLayer({ leakedSecret: SECRET_API_KEY }))
      )
  );

  it.effect(
    "refuses requests blocked or unresolved by OutboundGuard before calling HttpClient",
    () =>
      Effect.gen(function* enforcesOutboundGuard() {
        const fake = yield* FakeHttp;

        const requestVendor = yield* makeAddressVerifierRequester({
          host: VENDOR_HOST,
          vendorLabel: "Verifier",
        });

        for (const failure of [
          "blocked",
          "not-found",
          "lookup-failed",
        ] as const) {
          yield* fake.failNextHostCheck(failure);

          const error = yield* requestVendor({ url: SECRET_URL }).pipe(
            Effect.flip
          );

          assert.strictEqual(error._tag, "AddressVerificationUnavailable");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }

        assert.deepStrictEqual(yield* fake.requests, []);
      }).pipe(
        Effect.provide(makeFakeHttpLayer({ leakedSecret: SECRET_API_KEY }))
      )
  );

  it.effect(
    "maps 401/403 to InvalidIntegrationApiKey and 302, 402, 5xx, >64 KiB bodies, 10s timeouts, and transport errors to AddressVerificationUnavailable without leaking API keys",
    () =>
      Effect.gen(function* classifiesResponsesAndErrors() {
        const fake = yield* FakeHttp;

        const requestVendor = yield* makeAddressVerifierRequester({
          host: VENDOR_HOST,
          vendorLabel: "Verifier",
        });

        for (const status of [401, 403] as const) {
          yield* fake.enqueue({
            body: `Unauthorized ${SECRET_API_KEY}`,
            status,
          });

          const authError = yield* requestVendor({ url: SECRET_URL }).pipe(
            Effect.flip
          );

          assert.strictEqual(authError._tag, "InvalidIntegrationApiKey");
          assert.isFalse(authError.detail.includes(SECRET_API_KEY));
        }

        const unavailableCases: readonly {
          readonly detailIncludes?: string;
          readonly planned: PlannedHttpResponse;
        }[] = [
          {
            detailIncludes: "HTTP 302",
            planned: { body: "", status: 302 },
          },
          {
            detailIncludes: "no verification credits",
            planned: { body: "Payment Required", status: 402 },
          },
          {
            detailIncludes: "HTTP 503",
            planned: { body: "Service Unavailable", status: 503 },
          },
          {
            detailIncludes: "maximum allowed size",
            planned: { body: "x".repeat(64 * 1024 + 1), status: 200 },
          },
          {
            detailIncludes: "could not be reached",
            planned: "connect-error",
          },
          {
            detailIncludes: "could not be reached",
            planned: "read-error",
          },
        ];

        for (const testCase of unavailableCases) {
          yield* fake.enqueue(testCase.planned);

          const error = yield* requestVendor({ url: SECRET_URL }).pipe(
            Effect.flip
          );

          assert.strictEqual(error._tag, "AddressVerificationUnavailable");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
          assert.isFalse(error.detail.includes("ECONNREFUSED"));
          assert.isFalse(error.detail.includes("ETIMEDOUT"));

          if (testCase.detailIncludes !== undefined) {
            assert.include(error.detail, testCase.detailIncludes);
          }
        }

        yield* fake.enqueue("never");

        const fiber = yield* Effect.forkChild(
          requestVendor({ url: SECRET_URL }).pipe(Effect.flip)
        );

        yield* TestClock.adjust(
          Duration.sum(ADDRESS_VERIFICATION_TIMEOUT, Duration.seconds(1))
        );

        const timeoutExit = yield* Fiber.await(fiber);

        assert.isTrue(Exit.isSuccess(timeoutExit));

        if (Exit.isSuccess(timeoutExit)) {
          assert.strictEqual(
            timeoutExit.value._tag,
            "AddressVerificationUnavailable"
          );
          assert.include(timeoutExit.value.detail, "10s");
          assert.isFalse(timeoutExit.value.detail.includes(SECRET_API_KEY));
        }
      }).pipe(
        Effect.provide(makeFakeHttpLayer({ leakedSecret: SECRET_API_KEY }))
      )
  );
});
