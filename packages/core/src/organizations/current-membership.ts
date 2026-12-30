import { hasRole } from "@repo/domain";
import type { Role } from "@repo/domain";
import { Context, Effect, Option } from "effect";

/** How the current Organization-scoped request authenticated. */
export type MembershipActor = "api" | "member";

/**
 * The acting caller's role and authentication channel in the
 * `CurrentOrganization`, which `asMemberOf` (`member`) or `asApiKeyOf` (`api`)
 * provides with it. `@repo/core` exports it as a type only, so another package
 * can't provide it without a cast or `Context.makeUnsafe`.
 */
export class CurrentMembership extends Context.Service<
  CurrentMembership,
  { readonly actor: MembershipActor; readonly role: Role }
>()("@repo/core/CurrentMembership") {}

/** The signed-in person's role in the `CurrentOrganization`. */
export const currentRole = CurrentMembership.pipe(
  Effect.map(({ role }) => role)
);

/**
 * Resolves whether the current Organization-scoped action was initiated by an
 * API key (`"api"`) or a signed-in member (`"member"`).
 */
export const currentConsentActor = Effect.serviceOption(CurrentMembership).pipe(
  Effect.map((membership) =>
    Option.isSome(membership) && membership.value.actor === "api"
      ? ("api" as const)
      : ("member" as const)
  )
);

/**
 * Returns `true` only for signed-in `admin` or `owner` sessions, failing closed
 * (`false`) for `member` sessions, API keys (`actor === "api"`), or callers
 * without an active `CurrentMembership`.
 */
export const canBypassContentLocks = Effect.serviceOption(
  CurrentMembership
).pipe(
  Effect.map(
    (membership) =>
      Option.isSome(membership) &&
      membership.value.actor === "member" &&
      hasRole(membership.value.role, "admin")
  )
);
