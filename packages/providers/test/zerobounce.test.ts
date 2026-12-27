import { assert, describe, it } from "@effect/vitest";
import { AddressVerifier } from "@repo/core";
import { Effect, Layer, Redacted } from "effect";

import { zeroBounceAddressVerifierLayer } from "../src/zerobounce.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";

const SECRET_API_KEY = "test-key-aaaa";

const makeZeroBounceTestLayer = () =>
  zeroBounceAddressVerifierLayer.pipe(
    Layer.provideMerge(
      makeFakeHttpLayer({
        defaultResponse: () => Response.json({ Credits: "100" }),
        ip: "203.0.113.42",
        leakedSecret: SECRET_API_KEY,
      })
    )
  );

describe("ZeroBounce AddressVerifier adapter", () => {
  it.effect(
    "validates API keys via /v2/getcredits through OutboundGuard with redirect manual",
    () =>
      Effect.gen(function* validCredentials() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        yield* fake.enqueue({
          body: JSON.stringify({ Credits: "250" }),
          status: 200,
        });

        yield* verifier.validateCredentials(
          "zerobounce",
          Redacted.make(SECRET_API_KEY)
        );

        const requests = yield* fake.requests;
        const hosts = yield* fake.checkedHosts;

        assert.strictEqual(requests.length, 1);
        assert.deepStrictEqual(hosts, ["api.zerobounce.net"]);
        assert.strictEqual(requests[0]?.redirect, "manual");

        const parsedUrl = new URL(requests[0]?.url ?? "");

        assert.strictEqual(parsedUrl.origin, "https://api.zerobounce.net");
        assert.strictEqual(parsedUrl.pathname, "/v2/getcredits");
        assert.strictEqual(
          parsedUrl.searchParams.get("api_key"),
          SECRET_API_KEY
        );
      }).pipe(Effect.provide(makeZeroBounceTestLayer()))
  );

  it.effect(
    "rejects invalid API keys on Credits=-1 or ZeroBounce invalid-key error payload without leaking the key",
    () =>
      Effect.gen(function* rejectedKeys() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        const rejectionPayloads = [
          { Credits: "-1" },
          { Error: "Invalid API Key" },
          { Error: "", error: "Invalid API Key" },
          { Error: "   ", error: "Invalid API Key" },
        ];

        for (const payload of rejectionPayloads) {
          yield* fake.enqueue({
            body: JSON.stringify(payload),
            status: 200,
          });

          const error = yield* verifier
            .validateCredentials("zerobounce", Redacted.make(SECRET_API_KEY))
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "InvalidIntegrationApiKey");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }
      }).pipe(Effect.provide(makeZeroBounceTestLayer()))
  );

  it.effect(
    "maps recorded ZeroBounce /v2/validate verdicts accurately and sends expected query params",
    () =>
      Effect.gen(function* verifyVerdicts() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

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
          yield* fake.enqueue({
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

        const requests = yield* fake.requests;

        assert.strictEqual(requests.length, cases.length);

        const parsed = new URL(requests[0]?.url ?? "");

        assert.strictEqual(parsed.origin, "https://api.zerobounce.net");
        assert.strictEqual(parsed.pathname, "/v2/validate");
        assert.strictEqual(parsed.searchParams.get("api_key"), SECRET_API_KEY);
        assert.strictEqual(parsed.searchParams.get("email"), "ada@example.com");
        assert.strictEqual(parsed.searchParams.get("ip_address"), "");
      }).pipe(Effect.provide(makeZeroBounceTestLayer()))
  );

  it.effect(
    "fails with AddressVerificationUnavailable on malformed JSON or non-auth ZeroBounce error payloads",
    () =>
      Effect.gen(function* malformedAndErrorResponses() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        const bodies = [
          "{not valid json",
          JSON.stringify({ error: "Out of credits" }),
        ];

        for (const body of bodies) {
          yield* fake.enqueue({ body, status: 200 });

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
      }).pipe(Effect.provide(makeZeroBounceTestLayer()))
  );
});
