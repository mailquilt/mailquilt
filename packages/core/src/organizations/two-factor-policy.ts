import { TwoFactorEnrollmentRequired } from "@repo/domain";
import { Effect } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import { Organizations } from "./organizations.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "./security-events.ts";

/** Reads the current Organization's 2FA enforcement policy and member enrollment summary. */
export const getOrganizationTwoFactorPolicy = Effect.gen(
  function* readTwoFactorPolicy() {
    const organizations = yield* Organizations;

    if (organizations.twoFactorPolicy === undefined) {
      return yield* Effect.die(
        new Error("Organizations.twoFactorPolicy is not implemented")
      );
    }

    return yield* organizations.twoFactorPolicy;
  }
);

/**
 * Enables or disables Organization-required two-factor authentication (owner or
 * admin only, requires sign-in within the last 10 minutes). Enabling requires
 * the caller to have 2FA enabled on their own account to prevent self-lockout.
 */
export const updateOrganizationTwoFactorPolicy = (requireTwoFactor: boolean) =>
  Effect.gen(function* saveTwoFactorPolicy() {
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;

    if (requireTwoFactor && user.twoFactorEnabled !== true) {
      return yield* new TwoFactorEnrollmentRequired({
        detail:
          "Enable two-factor authentication on your own account before requiring it for everyone.",
      });
    }

    const organizations = yield* Organizations;

    if (organizations.updateTwoFactorPolicy === undefined) {
      return yield* Effect.die(
        new Error("Organizations.updateTwoFactorPolicy is not implemented")
      );
    }

    const persistPolicy = organizations.updateTwoFactorPolicy;

    const { changed, policy } = yield* withSecurityEventTransaction(
      Effect.gen(function* updateAndRecordTwoFactorPolicy() {
        const result = yield* persistPolicy(requireTwoFactor);

        if (result.changed) {
          yield* recordSecurityEvent(
            requireTwoFactor
              ? "organization_two_factor_required_enabled"
              : "organization_two_factor_required_disabled",
            requireTwoFactor
              ? "Required two-factor authentication for all members."
              : "Disabled required two-factor authentication policy."
          );
        }

        return result;
      })
    );

    if (changed) {
      yield* notifyOrganizationOwners({
        action: requireTwoFactor
          ? "Two-factor requirement enabled"
          : "Two-factor requirement disabled",
        detail: requireTwoFactor
          ? "Browser sessions and MCP OAuth grants now require enrolled two-factor authentication. API keys continue working normally."
          : "Members can now access this organization without two-factor authentication enabled.",
      });
    }

    return policy;
  });
