import { assert, describe, it } from "@effect/vitest";
import { InvitationIdSchema } from "@repo/domain";
import { Effect, Layer } from "effect";

import { Captcha } from "../account/captcha.ts";
import type { CaptchaSubmission } from "../account/captcha.ts";
import { PasswordBreachChecker } from "../account/password-breach-check.ts";
import { DeploymentMode, PublicUrl } from "../instance/instance-config.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { Invitations, verifyInvitationForSignUp } from "./invitations.ts";

const INVITATION_ID = InvitationIdSchema.make("inv_01h455vb4pex5vsknk084sn02q");

describe(verifyInvitationForSignUp, () => {
  it.effect(
    "forwards expectedHostname derived from PublicUrl to captcha.verify in hosted mode",
    () =>
      Effect.gen(function* verifiesExpectedHostname() {
        const received: CaptchaSubmission[] = [];

        const env = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
          Layer.mock(RateLimiter, {
            consume: () =>
              Effect.succeed({
                allowed: true,
                limit: 10,
                remaining: 9,
                resetSeconds: 60,
              }),
          }),
          Layer.mock(Captcha, {
            authProvider: "turnstile",
            challenge: { kind: "turnstile", siteKey: "ts-site-key" },
            siteKeys: { hcaptcha: null, turnstile: "ts-site-key" },
            verify: (submission) =>
              Effect.sync(() => {
                received.push(submission);

                return true;
              }),
            verifyProvider: () => Effect.succeed(false),
          }),
          Layer.mock(SignedTokens, {
            verify: () => Effect.succeed(INVITATION_ID),
          }),
          Layer.mock(Invitations, {
            verifyForNewAccount: () => Effect.void,
          }),
          Layer.mock(PasswordBreachChecker, {
            isCompromised: () => Effect.succeed(false),
          })
        );

        const resolvedId = yield* verifyInvitationForSignUp({
          clientIp: "203.0.113.42",
          password: "correct-horse-battery-staple",
          token: "signed-invite-token",
          turnstileToken: "valid-captcha-token",
        }).pipe(Effect.provide(env));

        assert.strictEqual(resolvedId, INVITATION_ID);
        assert.lengthOf(received, 1);
        assert.strictEqual(
          received[0]?.expectedHostname,
          "app.mailquilt.example"
        );
        assert.strictEqual(received[0]?.remoteIp, "203.0.113.42");
        assert.strictEqual(received[0]?.token, "valid-captcha-token");
      })
  );
});
