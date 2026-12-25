import { assert, describe, it } from "@effect/vitest";
import {
  AddressVerifier,
  HostLookupFailed,
  HostNotFound,
  OutboundBlocked,
  OutboundGuard,
} from "@repo/core";
import { Effect, Layer, Redacted, Ref } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";

import { addressVerifierLayer } from "../src/address-verifier.ts";

describe("Multi-vendor AddressVerifier dispatcher", () => {
  it.effect(
    "routes zerobounce, millionverifier, and bouncer to their respective fixed hosts and auth formats",
    () =>
      Effect.gen(function* routesAllVendors() {
        const checkedHosts = yield* Ref.make<readonly string[]>([]);
        const requestedUrls = yield* Ref.make<readonly string[]>([]);

        const bouncerHeaders = yield* Ref.make<readonly (string | undefined)[]>(
          []
        );

        const http = HttpClient.make((request) =>
          Effect.gen(function* handleRequest() {
            yield* Ref.update(requestedUrls, (list) => [...list, request.url]);

            const parsed = new URL(request.url);

            if (parsed.host === "api.zerobounce.net") {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  parsed.pathname === "/v2/getcredits"
                    ? { Credits: "50" }
                    : { status: "valid" }
                )
              );
            }

            if (parsed.host === "api.millionverifier.com") {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  parsed.pathname === "/api/v3/credits"
                    ? { credits: 5000 }
                    : { error: "", result: "catch_all" }
                )
              );
            }

            yield* Ref.update(bouncerHeaders, (list) => [
              ...list,
              request.headers["x-api-key"],
            ]);

            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                parsed.pathname === "/v1.1/credits"
                  ? { credits: 250 }
                  : { status: "undeliverable" }
              )
            );
          })
        );

        const guard = OutboundGuard.of({
          check: (host, port) =>
            Ref.update(checkedHosts, (list) => [...list, host]).pipe(
              Effect.as(
                NetAddress.inetAddressFromIpStringUnsafe("203.0.113.50", port)
              )
            ),
        });

        const layer = addressVerifierLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        );

        yield* Effect.gen(function* exerciseVendors() {
          const verifier = yield* AddressVerifier;

          yield* verifier.validateCredentials(
            "zerobounce",
            Redacted.make("zb-key")
          );
          yield* verifier.validateCredentials(
            "millionverifier",
            Redacted.make("mv-key")
          );
          yield* verifier.validateCredentials(
            "bouncer",
            Redacted.make("bnc-key")
          );

          const zbVerdict = yield* verifier.verify(
            "zerobounce",
            Redacted.make("zb-key"),
            "ada@example.com"
          );

          const mvVerdict = yield* verifier.verify(
            "millionverifier",
            Redacted.make("mv-key"),
            "ada@example.com"
          );

          const bncVerdict = yield* verifier.verify(
            "bouncer",
            Redacted.make("bnc-key"),
            "ada@example.com"
          );

          assert.strictEqual(zbVerdict, "valid");
          assert.strictEqual(mvVerdict, "catch-all");
          assert.strictEqual(bncVerdict, "invalid");
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(yield* Ref.get(checkedHosts), [
          "api.zerobounce.net",
          "api.millionverifier.com",
          "api.usebouncer.com",
          "api.zerobounce.net",
          "api.millionverifier.com",
          "api.usebouncer.com",
        ]);
        assert.deepStrictEqual(yield* Ref.get(bouncerHeaders), [
          "bnc-key",
          "bnc-key",
        ]);
        assert.strictEqual((yield* Ref.get(requestedUrls)).length, 6);
      })
  );

  it.effect(
    "distinguishes OutboundBlocked, HostNotFound, and HostLookupFailed in error details",
    () =>
      Effect.gen(function* distinguishesGuardErrors() {
        const cases = [
          {
            error: new OutboundBlocked({ host: "api.zerobounce.net" }),
            expected: "ZeroBounce host was refused by the outbound guard.",
          },
          {
            error: new HostNotFound({ host: "api.zerobounce.net" }),
            expected: "ZeroBounce host has no address.",
          },
          {
            error: new HostLookupFailed({
              detail: "SERVFAIL",
              host: "api.zerobounce.net",
            }),
            expected: "Couldn't look up ZeroBounce host.",
          },
        ] as const;

        for (const testCase of cases) {
          const http = HttpClient.make(() =>
            Effect.die("should not issue HTTP request")
          );

          const guard = OutboundGuard.of({
            check: () => Effect.fail(testCase.error),
          });

          const layer = addressVerifierLayer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
            Layer.provide(Layer.succeed(OutboundGuard, guard))
          );

          const failure = yield* AddressVerifier.pipe(
            Effect.flatMap((verifier) =>
              verifier.validateCredentials("zerobounce", Redacted.make("zb-k"))
            ),
            Effect.flip,
            Effect.provide(layer)
          );

          assert.strictEqual(failure._tag, "AddressVerificationUnavailable");
          assert.strictEqual(failure.detail, testCase.expected);
        }
      })
  );
});
