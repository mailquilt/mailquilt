import { assert, describe, it } from "@effect/vitest";
import { RECENT_SIGN_IN_WINDOW_MINUTES, UserIdSchema } from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { CurrentUser } from "./current-user.ts";
import { checkRecentSignIn, requireRecentSignIn } from "./recent-sign-in.ts";

const SIGNED_IN_AT = DateTime.makeUnsafe("2026-12-04T12:00:00.000Z");

const windowMs = RECENT_SIGN_IN_WINDOW_MINUTES * 60 * 1000;

const userLayer = Layer.succeed(CurrentUser, {
  email: "owner@acme.example",
  id: UserIdSchema.make("usr_test"),
  ipAddress: Option.none(),
  signedInAt: SIGNED_IN_AT,
});

describe("recent sign-in window", () => {
  it.effect(
    "allows sessions just below and exactly at 10 minutes, and refuses 1 ms past 10 minutes",
    () =>
      Effect.gen(function* verifyCutoff() {
        const signedInMs = DateTime.toEpochMillis(SIGNED_IN_AT);

        yield* TestClock.setTime(signedInMs + windowMs - 1);
        yield* checkRecentSignIn;

        const belowResult = yield* requireRecentSignIn(Effect.succeed("ok"));
        assert.strictEqual(belowResult, "ok");

        yield* TestClock.setTime(signedInMs + windowMs);
        yield* checkRecentSignIn;

        yield* TestClock.adjust(Duration.millis(1));
        const expired = yield* checkRecentSignIn.pipe(Effect.flip);
        assert.strictEqual(expired._tag, "RecentSignInRequired");

        const wrappedExpired = yield* requireRecentSignIn(
          Effect.succeed("ok")
        ).pipe(Effect.flip);

        assert.strictEqual(wrappedExpired._tag, "RecentSignInRequired");
      }).pipe(Effect.provide(userLayer))
  );
});
