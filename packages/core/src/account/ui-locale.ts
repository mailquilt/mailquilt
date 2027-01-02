import { AccountUiLocalePreference, SignInRequired } from "@repo/domain";
import type { DashboardUiLocale, UserId } from "@repo/domain";
import { Context, DateTime, Effect, Option } from "effect";

import { CurrentUser } from "./current-user.ts";

/** Port: per-user dashboard UI preferences persisted on the `users` table. */
export class AccountPreferences extends Context.Service<
  AccountPreferences,
  {
    readonly getUiLocale: (
      userId: UserId
    ) => Effect.Effect<Option.Option<DashboardUiLocale | null>>;
    readonly setUiLocale: (input: {
      readonly now: DateTime.Utc;
      readonly uiLocale: DashboardUiLocale | null;
      readonly userId: UserId;
    }) => Effect.Effect<boolean>;
  }
>()("@repo/core/AccountPreferences") {}

/** Reads the signed-in user's preferred dashboard UI locale (`null` = browser default). */
export const getMyUiLocale = Effect.gen(function* readMyUiLocale() {
  const user = yield* CurrentUser;
  const preferences = yield* AccountPreferences;
  const stored = yield* preferences.getUiLocale(user.id);

  if (Option.isNone(stored)) {
    return yield* new SignInRequired();
  }

  return new AccountUiLocalePreference({ uiLocale: stored.value });
});

/** Updates the signed-in user's preferred dashboard UI locale (`null` clears to browser default). */
export const updateMyUiLocale = (uiLocale: DashboardUiLocale | null) =>
  Effect.gen(function* writeMyUiLocale() {
    const user = yield* CurrentUser;
    const preferences = yield* AccountPreferences;
    const now = yield* DateTime.now;

    const updated = yield* preferences.setUiLocale({
      now,
      uiLocale,
      userId: user.id,
    });

    if (!updated) {
      return yield* new SignInRequired();
    }

    return new AccountUiLocalePreference({ uiLocale });
  });
