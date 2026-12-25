import { assert, describe, it } from "@effect/vitest";
import { AddressVerifier } from "@repo/core";
import { Effect, Layer, Redacted } from "effect";

import { bouncerAddressVerifierLayer } from "../src/bouncer.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";

const SECRET_API_KEY = "test-key-bbbb";

const makeBouncerTestLayer = () =>
  bouncerAddressVerifierLayer.pipe(
    Layer.provideMerge(
      makeFakeHttpLayer({
        defaultResponse: () => Response.json({ credits: 100 }),
        ip: "203.0.113.44",
        leakedSecret: SECRET_API_KEY,
      })
    )
  );

describe("Bouncer AddressVerifier adapter", () => {
  it.effect(
    "validates API keys via /v1.1/credits with header-only x-api-key auth and rejects non-printable header characters",
    () =>
      Effect.gen(function* validAndInvalidHeaderCredentials() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        yield* fake.enqueue({
          body: JSON.stringify({ credits: 14_550 }),
          status: 200,
        });

        yield* verifier.validateCredentials(
          "bouncer",
          Redacted.make(SECRET_API_KEY)
        );

        const requests = yield* fake.requests;
        const hosts = yield* fake.checkedHosts;

        assert.strictEqual(requests.length, 1);
        assert.deepStrictEqual(hosts, ["api.usebouncer.com"]);

        const [recorded] = requests;
        const parsedUrl = new URL(recorded?.url ?? "");

        assert.strictEqual(parsedUrl.origin, "https://api.usebouncer.com");
        assert.strictEqual(parsedUrl.pathname, "/v1.1/credits");
        assert.strictEqual(parsedUrl.search, "");
        assert.strictEqual(recorded?.headers["x-api-key"], SECRET_API_KEY);
        assert.strictEqual(recorded?.redirect, "manual");

        const badHeaderError = yield* verifier
          .validateCredentials("bouncer", Redacted.make("bad\r\nkey"))
          .pipe(Effect.flip);

        assert.strictEqual(badHeaderError._tag, "InvalidIntegrationApiKey");
        assert.strictEqual((yield* fake.requests).length, 1);
      }).pipe(Effect.provide(makeBouncerTestLayer()))
  );

  it.effect(
    "maps recorded Bouncer /v1.1/email/verify payloads accurately and sends x-api-key header only",
    () =>
      Effect.gen(function* verifyVerdicts() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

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
          yield* fake.enqueue({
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
        assert.strictEqual(first?.headers["x-api-key"], SECRET_API_KEY);
      }).pipe(Effect.provide(makeBouncerTestLayer()))
  );

  it.effect(
    "fails with AddressVerificationUnavailable on malformed or incomplete Bouncer JSON payloads",
    () =>
      Effect.gen(function* malformedResponses() {
        const verifier = yield* AddressVerifier;
        const fake = yield* FakeHttp;

        for (const body of ["{not valid json", JSON.stringify({})]) {
          yield* fake.enqueue({ body, status: 200 });

          const error = yield* verifier
            .verify("bouncer", Redacted.make(SECRET_API_KEY), "ada@example.com")
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "AddressVerificationUnavailable");
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }

        yield* fake.enqueue({ body: JSON.stringify({}), status: 200 });

        const creditsError = yield* verifier
          .validateCredentials("bouncer", Redacted.make(SECRET_API_KEY))
          .pipe(Effect.flip);

        assert.strictEqual(creditsError._tag, "AddressVerificationUnavailable");
      }).pipe(Effect.provide(makeBouncerTestLayer()))
  );
});
