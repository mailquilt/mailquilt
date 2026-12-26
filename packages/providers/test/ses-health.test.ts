import { assert, describe, it } from "@effect/vitest";
import { OutboundGuard, SesProvider } from "@repo/core";
import type { SesSettings } from "@repo/core";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";

import { sesProviderLayer } from "../src/ses.ts";

const SETTINGS = {
  account: {
    authMode: "access-key",
    configurationSetName: null,
    region: "eu-west-1",
    roleArn: null,
  },
  credentials: {
    accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
    secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
  },
} satisfies SesSettings;

const AllowAllGuardLive = Layer.succeed(OutboundGuard, {
  check: (_host, port) =>
    Effect.succeed(
      NetAddress.inetAddressFromIpStringUnsafe("54.239.28.85", port)
    ),
});

const sesLayerWithAccountResponse = (
  respond: (url: string) => Response | "transport-error"
) => {
  const http = HttpClient.make((request) => {
    const result = respond(request.url);

    if (result === "transport-error") {
      return Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            cause: new Error("socket hang up"),
            request,
          }),
        })
      );
    }

    return Effect.succeed(HttpClientResponse.fromWeb(request, result));
  });

  return sesProviderLayer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    Layer.provide(AllowAllGuardLive)
  );
};

describe("SES GetAccount EnforcementStatus and accountHealth", () => {
  it.effect(
    "parses HEALTHY, PROBATION, SHUTDOWN, and unknown EnforcementStatus values in inspect and accountHealth",
    () =>
      Effect.gen(function* parsesEnforcementStatuses() {
        const cases = [
          {
            expected: "HEALTHY",
            raw: "HEALTHY",
            sendingEnabled: true,
          },
          {
            expected: "PROBATION",
            raw: "PROBATION",
            sendingEnabled: true,
          },
          {
            expected: "SHUTDOWN",
            raw: "SHUTDOWN",
            sendingEnabled: false,
          },
          {
            expected: null,
            raw: "UNKNOWN_FUTURE_STATUS",
            sendingEnabled: true,
          },
          {
            expected: null,
            raw: undefined,
            sendingEnabled: false,
          },
        ] as const;

        for (const testCase of cases) {
          const basePayload = {
            ProductionAccessEnabled: true,
            SendQuota: {
              Max24HourSend: 50_000,
              MaxSendRate: 14,
              SentLast24Hours: 10,
            },
            SendingEnabled: testCase.sendingEnabled,
          };

          const payload =
            testCase.raw === undefined
              ? basePayload
              : { ...basePayload, EnforcementStatus: testCase.raw };

          const layer = sesLayerWithAccountResponse((url) => {
            if (url.endsWith("/v2/email/identities")) {
              return Response.json({ EmailIdentities: [] }, { status: 200 });
            }

            return Response.json(payload, { status: 200 });
          });

          const { health, inspected } = yield* Effect.gen(function* runCase() {
            const ses = yield* SesProvider;
            assert.isDefined(ses.accountHealth);

            const inspectedValue = yield* ses.inspect(SETTINGS);

            const healthValue =
              ses.accountHealth === undefined
                ? Option.none()
                : yield* ses.accountHealth(SETTINGS);

            return { health: healthValue, inspected: inspectedValue };
          }).pipe(Effect.provide(layer));

          assert.strictEqual(inspected.enforcementStatus, testCase.expected);
          assert.strictEqual(inspected.sendingEnabled, testCase.sendingEnabled);
          assert.isTrue(Option.isSome(health));

          if (Option.isSome(health)) {
            assert.strictEqual(
              health.value.enforcementStatus,
              testCase.expected
            );
            assert.strictEqual(
              health.value.sendingEnabled,
              testCase.sendingEnabled
            );
            assert.isTrue(health.value.productionAccessEnabled);
          }
        }
      })
  );

  it.effect(
    "degrades gracefully to Option.none() on narrow send-only IAM credentials lacking ses:GetAccount or on transport errors",
    () =>
      Effect.gen(function* degradesOnAccessDeniedOrError() {
        const deniedLayer = sesLayerWithAccountResponse(() =>
          Response.json(
            {
              message:
                "User is not authorized to perform: ses:GetAccount on resource",
            },
            {
              headers: {
                "x-amzn-errortype":
                  "AccessDeniedException:http://internal.amazon.com/coral/com.amazonaws.sesv2/",
              },
              status: 403,
            }
          )
        );

        const deniedHealth = yield* Effect.gen(function* readHealth() {
          const ses = yield* SesProvider;
          assert.isDefined(ses.accountHealth);

          return ses.accountHealth === undefined
            ? Option.none()
            : yield* ses.accountHealth(SETTINGS);
        }).pipe(Effect.provide(deniedLayer));

        assert.isTrue(Option.isNone(deniedHealth));

        const transportLayer = sesLayerWithAccountResponse(
          () => "transport-error"
        );

        const transportHealth = yield* Effect.gen(function* readHealth() {
          const ses = yield* SesProvider;
          assert.isDefined(ses.accountHealth);

          return ses.accountHealth === undefined
            ? Option.none()
            : yield* ses.accountHealth(SETTINGS);
        }).pipe(Effect.provide(transportLayer));

        assert.isTrue(Option.isNone(transportHealth));
      })
  );

  it.effect(
    "parses SHUTDOWN and SendingEnabled=false even when GetAccount omits SendQuota or MaxSendRate",
    () =>
      Effect.gen(function* parsesWithoutSendQuota() {
        for (const payload of [
          {
            EnforcementStatus: "SHUTDOWN",
            ProductionAccessEnabled: true,
            SendingEnabled: false,
          },
          {
            EnforcementStatus: "SHUTDOWN",
            ProductionAccessEnabled: false,
            SendQuota: {},
            SendingEnabled: false,
          },
        ]) {
          const layer = sesLayerWithAccountResponse((url) => {
            if (url.endsWith("/v2/email/identities")) {
              return Response.json({ EmailIdentities: [] }, { status: 200 });
            }

            return Response.json(payload, { status: 200 });
          });

          const { health, inspected, rate } = yield* Effect.gen(
            function* runCase() {
              const ses = yield* SesProvider;
              assert.isDefined(ses.accountHealth);

              const healthValue =
                ses.accountHealth === undefined
                  ? Option.none()
                  : yield* ses.accountHealth(SETTINGS);

              const inspectedValue = yield* ses.inspect(SETTINGS);
              const rateValue = yield* ses.maxSendRate(SETTINGS);

              return {
                health: healthValue,
                inspected: inspectedValue,
                rate: rateValue,
              };
            }
          ).pipe(Effect.provide(layer));

          assert.isTrue(Option.isSome(health));

          if (Option.isSome(health)) {
            assert.strictEqual(health.value.enforcementStatus, "SHUTDOWN");
            assert.strictEqual(health.value.sendingEnabled, false);
            assert.strictEqual(
              health.value.productionAccessEnabled,
              payload.ProductionAccessEnabled
            );
          }

          assert.strictEqual(inspected.enforcementStatus, "SHUTDOWN");
          assert.strictEqual(inspected.sendingEnabled, false);
          assert.strictEqual(inspected.maxSendRate, 0);
          assert.isTrue(Option.isNone(rate));
        }
      })
  );
});
