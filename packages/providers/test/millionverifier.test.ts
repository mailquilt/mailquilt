import { assert, describe, it } from "@effect/vitest";
import { AddressVerifier } from "@repo/core";
import { Effect, Layer, Redacted } from "effect";

import { millionVerifierAddressVerifierLayer } from "../src/millionverifier.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";

const SECRET_API_KEY = "test-key-mmmm";

const makeMillionVerifierTestLayer = () =>
  millionVerifierAddressVerifierLayer.pipe(
    Layer.provideMerge(
      makeFakeHttpLayer({
        defaultResponse: () => Response.json({ credits: 100 }),
        ip: "203.0.113.43",
        leakedSecret: SECRET_API_KEY,
      })
    )
  );

describe("MillionVerifier AddressVerifier adapter", () => {
  it.effect(
    "validates API keys via /api/v3/credits through OutboundGuard with redirect manual",
    () =>
      Effect.gen(function* validCredentials() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        yield* fake.enqueue({
          body: JSON.stringify({ credits: 3454 }),
          status: 200,
        });

        yield* verifier.validateCredentials(
          "millionverifier",
          Redacted.make(SECRET_API_KEY)
        );

        const requests = yield* fake.requests;
        const hosts = yield* fake.checkedHosts;

        assert.strictEqual(requests.length, 1);
        assert.deepStrictEqual(hosts, ["api.millionverifier.com"]);
        assert.strictEqual(requests[0]?.redirect, "manual");

        const parsedUrl = new URL(requests[0]?.url ?? "");

        assert.strictEqual(parsedUrl.origin, "https://api.millionverifier.com");
        assert.strictEqual(parsedUrl.pathname, "/api/v3/credits");
        assert.strictEqual(parsedUrl.searchParams.get("api"), SECRET_API_KEY);
      }).pipe(Effect.provide(makeMillionVerifierTestLayer()))
  );

  it.effect(
    "rejects invalid API keys on recorded MillionVerifier JSON error payloads without leaking the key",
    () =>
      Effect.gen(function* rejectedKeys() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        const rejectionPayloads = [
          { error: "apikey_not_found", result: "error" },
          { error: "Apikey not found", result: "error" },
        ];

        for (const payload of rejectionPayloads) {
          yield* fake.enqueue({
            body: JSON.stringify(payload),
            status: 200,
          });

          const error = yield* verifier
            .validateCredentials(
              "millionverifier",
              Redacted.make(SECRET_API_KEY)
            )
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "InvalidIntegrationApiKey");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }

        yield* fake.enqueue({
          body: JSON.stringify({
            email: "ada@example.com",
            error: "Apikey not found",
            result: "error",
            resultcode: 4,
          }),
          status: 200,
        });

        const verifyError = yield* verifier
          .verify(
            "millionverifier",
            Redacted.make(SECRET_API_KEY),
            "ada@example.com"
          )
          .pipe(Effect.flip);

        assert.strictEqual(verifyError._tag, "InvalidIntegrationApiKey");
        assert.isFalse(verifyError.detail.includes(SECRET_API_KEY));
      }).pipe(Effect.provide(makeMillionVerifierTestLayer()))
  );

  it.effect(
    "maps recorded MillionVerifier /api/v3/ verdicts accurately and sends expected query params",
    () =>
      Effect.gen(function* verifyVerdicts() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        const cases = [
          ["ok", "valid"],
          ["catch_all", "catch-all"],
          ["invalid", "invalid"],
          ["disposable", "invalid"],
          ["unknown", "unknown"],
        ] as const;

        for (const [mvResult, expected] of cases) {
          yield* fake.enqueue({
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

        const requests = yield* fake.requests;

        assert.strictEqual(requests.length, cases.length);

        const parsed = new URL(requests[0]?.url ?? "");

        assert.strictEqual(parsed.origin, "https://api.millionverifier.com");
        assert.strictEqual(parsed.pathname, "/api/v3/");
        assert.strictEqual(parsed.searchParams.get("api"), SECRET_API_KEY);
        assert.strictEqual(parsed.searchParams.get("email"), "ada@example.com");
        assert.strictEqual(parsed.searchParams.get("timeout"), "8");
      }).pipe(Effect.provide(makeMillionVerifierTestLayer()))
  );

  it.effect(
    "fails with AddressVerificationUnavailable on malformed JSON or non-auth MillionVerifier error payloads",
    () =>
      Effect.gen(function* malformedAndErrorResponses() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        const bodies = [
          "{not valid json",
          JSON.stringify({ error: "insufficient_credits", result: "error" }),
          JSON.stringify({ result: "error" }),
        ];

        for (const body of bodies) {
          yield* fake.enqueue({ body, status: 200 });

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
      }).pipe(Effect.provide(makeMillionVerifierTestLayer()))
  );
});
