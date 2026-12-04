import {
  RECENT_SIGN_IN_WINDOW_MINUTES,
  RecentSignInRequired,
} from "@repo/domain";
import { DateTime, Duration, Effect } from "effect";

import { CurrentUser } from "./current-user.ts";

const RECENT_SIGN_IN_WINDOW = Duration.minutes(RECENT_SIGN_IN_WINDOW_MINUTES);

/**
 * Fails with `RecentSignInRequired` (403) when the signed-in person's session
 * is older than `RECENT_SIGN_IN_WINDOW_MINUTES` (10 minutes).
 */
export const checkRecentSignIn = Effect.gen(function* verifyRecentSignIn() {
  const user = yield* CurrentUser;
  const now = yield* DateTime.now;

  const freshUntil = DateTime.addDuration(
    user.signedInAt,
    RECENT_SIGN_IN_WINDOW
  );

  if (DateTime.isLessThan(freshUntil, now)) {
    return yield* new RecentSignInRequired();
  }
});

/**
 * Pipeable guard for sensitive actions (Provider Connections, API keys,
 * Contact exports, member invitations and role changes, deleting an
 * Organization). Requires a fresh sign-in within the last 10 minutes before
 * running `effect`.
 */
export const requireRecentSignIn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.andThen(checkRecentSignIn, effect);
