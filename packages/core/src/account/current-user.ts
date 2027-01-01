import type { OrganizationId, Role, UserId } from "@repo/domain";
import { Context, Effect, Option } from "effect";
import type { DateTime } from "effect";

/** Organization membership and guard state prefetched alongside an active session. */
export interface PrefetchedOrganizationAccess {
  readonly billingReadOnly?: boolean | undefined;
  readonly organizationId: OrganizationId;
  readonly organizationName?: string | undefined;
  readonly requireTwoFactor?: boolean | undefined;
  readonly role: Role | null;
  readonly suspended: boolean;
}

/** The signed-in person resolved from an authenticated session. */
export interface SessionUser {
  readonly id: UserId;
  readonly email: string;
  readonly sessionId?: string | undefined;
  readonly signedInAt: DateTime.Utc;
  readonly ipAddress: Option.Option<string>;
  readonly instanceAdmin?: boolean | undefined;
  readonly twoFactorEnabled?: boolean | undefined;
  readonly organizationAccess?: PrefetchedOrganizationAccess | undefined;
}

/**
 * The signed-in person making this request. Only `asSignedIn` provides it,
 * after verifying the session through the `Sessions` port. `@repo/core`
 * exports it as a type only, so another package can't provide it without a
 * cast or `Context.makeUnsafe`.
 */
export class CurrentUser extends Context.Service<CurrentUser, SessionUser>()(
  "@repo/core/CurrentUser"
) {}

/** The `CurrentUser`'s ID, for repositories that check the acting user. */
export const currentUserId = CurrentUser.pipe(Effect.map(({ id }) => id));

/** The `CurrentUser`'s ID when a request has a signed-in user, or `Option.none()`. */
export const optionalCurrentUserId = Effect.serviceOption(CurrentUser).pipe(
  Effect.map(Option.map(({ id }) => id))
);
