import { assert, describe, it } from "@effect/vitest";
import { OutboundGuard, SesProvider } from "@repo/core";
import type { SesSettings } from "@repo/core";
import { Effect, Layer, Redacted } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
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

describe("SES inspect identity prioritization", () => {
  it.effect(
    "prioritizes verified DOMAIN identities ahead of EMAIL_ADDRESS identities when inspecting more than 10",
    () =>
      Effect.gen(function* prioritizesDomainIdentities() {
        const requestedIdentities: string[] = [];

        const http = HttpClient.make((request) => {
          if (request.url.endsWith("/v2/email/account")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  ProductionAccessEnabled: true,
                  SendQuota: { MaxSendRate: 14 },
                  SendingEnabled: true,
                })
              )
            );
          }

          if (request.url.includes("/v2/email/email-identities?PageSize=")) {
            const emailIdentities = [
              ...Array.from({ length: 12 }, (_, index) => ({
                IdentityName: `user${index}@example.com`,
                IdentityType: "EMAIL_ADDRESS",
                SendingEnabled: true,
              })),
              {
                IdentityName: "priority.example.com",
                IdentityType: "DOMAIN",
                SendingEnabled: true,
              },
            ];

            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ EmailIdentities: emailIdentities })
              )
            );
          }

          const identityName = decodeURIComponent(
            request.url.split("/v2/email/email-identities/")[1] ?? ""
          );

          requestedIdentities.push(identityName);

          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                IdentityType:
                  identityName === "priority.example.com"
                    ? "DOMAIN"
                    : "EMAIL_ADDRESS",
                VerifiedForSendingStatus: true,
              })
            )
          );
        });

        const sesLayer = sesProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowAllGuardLive)
        );

        const inspected = yield* Effect.gen(function* inspectAccount() {
          const ses = yield* SesProvider;

          return yield* ses.inspect(SETTINGS);
        }).pipe(Effect.provide(sesLayer));

        assert.strictEqual(requestedIdentities.length, 10);
        assert.strictEqual(requestedIdentities[0], "priority.example.com");
        assert.strictEqual(
          inspected.identities[0]?.identity,
          "priority.example.com"
        );
      })
  );
});
