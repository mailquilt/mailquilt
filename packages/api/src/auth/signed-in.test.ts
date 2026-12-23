import { assert, describe, it } from "@effect/vitest";
import {
  BillingAccounts,
  deploymentModeLayer,
  HoneypotCaptchaLive,
  Instance,
  Invitations,
  OnboardingEmails,
  Organizations,
  passwordBreachCheckerDisabled,
  PublicPagesUrl,
  RateLimiter,
  SecurityEvents,
  SignedTokens,
  SystemMailer,
} from "@repo/core";
import { Effect, Layer, Logger, Option, Redacted, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { SqlClient } from "effect/sql";

import { authConfigLayer } from "./config.ts";
import { signedIn } from "./signed-in.ts";

const CrossOriginLogSchema = Schema.fromJsonString(
  Schema.Struct({
    annotations: Schema.Struct({
      expectedOrigin: Schema.String,
      receivedOrigin: Schema.String,
    }),
    level: Schema.String,
  })
);

const decodeCrossOriginLog = Schema.decodeUnknownSync(CrossOriginLogSchema);

describe("signedIn cross-origin refusal", () => {
  it.effect(
    "returns SignInRequired and logs a structured warning naming expected and received origins",
    () =>
      Effect.gen(function* crossOriginWarning() {
        const logged: string[] = [];

        const captureLogger = Logger.make((options) => {
          logged.push(Logger.formatJson.log(options));
        });

        const request = HttpServerRequest.fromWeb(
          new Request("https://mail.example.com/api/organizations", {
            headers: {
              cookie: "mailquilt.session_token=secret-session-value",
              origin: "https://evil.example",
            },
            method: "POST",
          })
        );

        const unusedServices = Layer.mergeAll(
          // SAFETY: signedIn returns SignInRequired before touching BillingAccounts.
          Layer.succeed(BillingAccounts, {} as typeof BillingAccounts.Service),
          HoneypotCaptchaLive,
          deploymentModeLayer(false),
          // SAFETY: signedIn returns SignInRequired on the origin check before calling Better Auth or any of these ports.
          Layer.succeed(Instance, {} as typeof Instance.Service),
          // SAFETY: signedIn returns SignInRequired before touching Invitations.
          Layer.succeed(Invitations, {} as typeof Invitations.Service),
          // SAFETY: signedIn returns SignInRequired before touching OnboardingEmails.
          Layer.succeed(
            OnboardingEmails,
            {} as typeof OnboardingEmails.Service
          ),
          // SAFETY: signedIn returns SignInRequired before touching Organizations.
          Layer.succeed(Organizations, {} as typeof Organizations.Service),
          passwordBreachCheckerDisabled,
          // SAFETY: signedIn returns SignInRequired before touching PublicPagesUrl.
          Layer.succeed(PublicPagesUrl, {
            origin: "https://mail.example.com",
            separateDomain: false,
          }),
          // SAFETY: signedIn returns SignInRequired before touching RateLimiter.
          Layer.succeed(RateLimiter, {} as typeof RateLimiter.Service),
          // SAFETY: signedIn returns SignInRequired before touching SecurityEvents.
          Layer.succeed(SecurityEvents, {} as typeof SecurityEvents.Service),
          // SAFETY: signedIn returns SignInRequired before touching SignedTokens.
          Layer.succeed(SignedTokens, {} as typeof SignedTokens.Service),
          // SAFETY: signedIn returns SignInRequired before touching SqlClient.
          Layer.succeed(SqlClient.SqlClient, {} as SqlClient.SqlClient),
          // SAFETY: signedIn returns SignInRequired before touching SystemMailer.
          Layer.succeed(SystemMailer, {} as typeof SystemMailer.Service)
        );

        const error = yield* signedIn(Effect.succeed("ok")).pipe(
          Effect.flip,
          Effect.provide(
            Layer.mergeAll(
              authConfigLayer({
                appUrl: "https://mail.example.com",
                clientIpHeader: Option.none(),
                secret: Redacted.make(
                  "test-secret-that-is-at-least-32-characters-long"
                ),
              }),
              Layer.succeed(HttpServerRequest.HttpServerRequest, request),
              unusedServices,
              Logger.layer([captureLogger])
            )
          )
        );

        assert.strictEqual(error._tag, "SignInRequired");
        assert.strictEqual(logged.length, 1);

        const raw = logged[0] ?? "";
        const entry = decodeCrossOriginLog(raw);

        assert.strictEqual(entry.level, "WARN");
        assert.strictEqual(
          entry.annotations.expectedOrigin,
          "https://mail.example.com"
        );
        assert.strictEqual(
          entry.annotations.receivedOrigin,
          "https://evil.example"
        );
        assert.notInclude(raw, "secret-session-value");
        assert.notInclude(raw, "/api/organizations");
      })
  );
});
