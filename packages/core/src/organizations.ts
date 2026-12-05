import type {
  ImageId,
  InstanceOrganization,
  Organization,
  OrganizationId,
  Role,
  UserId,
} from "@repo/domain";
import {
  hasRole,
  InsufficientRole,
  OrganizationNotFound,
  OrganizationSuspended,
} from "@repo/domain";
import { Context, Effect, Option } from "effect";

import { CurrentMembership } from "./current-membership.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { CurrentUser } from "./current-user.ts";
import { Images } from "./images.ts";
import type { InstanceAdmin } from "./instance-admin.ts";
import { scrubLogText } from "./log-scrub.ts";
import { checkRecentSignIn } from "./recent-sign-in.ts";
import { Storage } from "./storage.ts";
import { sendSecurityAlertEmail } from "./system-mailer.ts";

/** An Organization's name and its owners' email addresses, for security alerts. */
export interface OrganizationOwnerAlertTarget {
  readonly organizationName: string;
  readonly ownerEmails: readonly string[];
}

/** Port: Organizations and who belongs to them. */
export class Organizations extends Context.Service<
  Organizations,
  {
    /** Creates an Organization with `owner` as its first member. */
    readonly create: (
      owner: UserId,
      name: string
    ) => Effect.Effect<Organization>;
    /** Every Organization `user` belongs to, oldest membership first. */
    readonly listFor: (user: UserId) => Effect.Effect<readonly Organization[]>;
    /** `user`'s role in the Organization, if they are a member. */
    readonly roleOf: (
      user: UserId,
      organization: OrganizationId
    ) => Effect.Effect<Option.Option<Role>>;
    /** Saves the postal address every Campaign of the Organization ends with. */
    readonly updatePostalAddress: (
      postalAddress: string
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound,
      CurrentOrganization | CurrentMembership
    >;
    /** Sets or clears the custom hostname used for open and click tracking links. */
    readonly updateTrackingDomain: (
      trackingDomain: string | null
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound,
      CurrentOrganization | CurrentMembership
    >;
    /** The current Organization's configured tracking domain, or `null` when unset. */
    readonly trackingDomain: Effect.Effect<
      string | null,
      never,
      CurrentOrganization
    >;
    /** Whether the current Organization is currently suspended by an instance admin. */
    readonly isSuspended: Effect.Effect<boolean, never, CurrentOrganization>;
    /** Every Organization on this install, newest first, for instance-admin oversight. */
    readonly listAll: Effect.Effect<
      readonly InstanceOrganization[],
      never,
      InstanceAdmin
    >;
    /** Suspends an Organization so it cannot send email until unsuspended, reporting whether it transitioned into suspended state. */
    readonly suspend: (
      organizationId: OrganizationId,
      reason: string
    ) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly organization: InstanceOrganization;
      },
      OrganizationNotFound,
      InstanceAdmin
    >;
    /** Lifts an Organization's suspension so it can send email again, reporting whether it was suspended before the update. */
    readonly unsuspend: (organizationId: OrganizationId) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly organization: InstanceOrganization;
      },
      OrganizationNotFound,
      InstanceAdmin
    >;
    /** The Organization this request acts in, with the signed-in person's role. */
    readonly current: Effect.Effect<
      Organization,
      OrganizationNotFound,
      CurrentOrganization | CurrentMembership
    >;
    /** The current Organization's name and the email addresses of all its owners. */
    readonly ownerEmails: Effect.Effect<
      OrganizationOwnerAlertTarget,
      never,
      CurrentOrganization
    >;
    /** Every Organization `user` belongs to, with its name and owners' email addresses. */
    readonly ownerAlertTargetsForUser: (
      user: UserId
    ) => Effect.Effect<readonly OrganizationOwnerAlertTarget[]>;
    /**
     * Permanently removes the current Organization and all of its tenant data,
     * rechecking that the acting user is still an owner under lock. Returns the
     * deleted Organization's name and its owners' email addresses for alerting.
     */
    readonly remove: Effect.Effect<
      OrganizationOwnerAlertTarget,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
  }
>()("@repo/core/Organizations") {}

/** Fails with `OrganizationSuspended` when the current Organization is suspended. */
export const requireOrganizationNotSuspended = Effect.gen(
  function* checkOrganizationNotSuspended() {
    const organizations = yield* Organizations;

    if (yield* organizations.isSuspended) {
      return yield* new OrganizationSuspended();
    }
  }
);

/** Creates an Organization owned by the signed-in person. */
export const createOrganization = (name: string) =>
  Effect.gen(function* createOwnedOrganization() {
    const user = yield* CurrentUser;
    const organizations = yield* Organizations;

    return yield* organizations.create(user.id, name);
  });

/** Every Organization the signed-in person belongs to. */
export const listOrganizations = Effect.gen(function* listOwnOrganizations() {
  const user = yield* CurrentUser;
  const organizations = yield* Organizations;

  return yield* organizations.listFor(user.id);
});

/** The Organization this request acts in. */
export const getOrganization = Effect.gen(function* currentOrganization() {
  const organizations = yield* Organizations;

  return yield* organizations.current;
});

/**
 * Runs `effect` in the Organization `organizationId`, if the signed-in person
 * is a member of it with at least `minimumRole`. Non-members fail with
 * `OrganizationNotFound` (404, ADR 0007) so an ID never reveals another
 * tenant; members below `minimumRole` fail with `InsufficientRole` (403).
 * This is the only place a request gets `CurrentOrganization` from.
 */
export const asMemberOf =
  <MinRole extends Role>(
    organizationId: OrganizationId,
    minimumRole: MinRole
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const checked = Effect.gen(function* asMember() {
      const user = yield* CurrentUser;
      const organizations = yield* Organizations;
      const role = yield* organizations.roleOf(user.id, organizationId);

      if (Option.isNone(role)) {
        return yield* new OrganizationNotFound();
      }

      if (minimumRole !== "member" && !hasRole(role.value, minimumRole)) {
        return yield* new InsufficientRole({ required: minimumRole });
      }

      return yield* effect.pipe(
        Effect.provideService(CurrentOrganization, { id: organizationId }),
        Effect.provideService(CurrentMembership, { role: role.value })
      );
    });

    // SAFETY: `InsufficientRole` is only yielded when `minimumRole !== "member"`, so the `"member"` branch never produces it.
    return checked as Effect.Effect<
      A,
      | E
      | OrganizationNotFound
      | (MinRole extends "member" ? never : InsufficientRole),
      | Exclude<R, CurrentOrganization | CurrentMembership>
      | CurrentUser
      | Organizations
    >;
  };

/** Saves the postal address every Campaign of the Organization ends with. */
export const updatePostalAddress = (postalAddress: string) =>
  Effect.gen(function* updateOrganizationPostalAddress() {
    const organizations = yield* Organizations;

    return yield* organizations.updatePostalAddress(postalAddress);
  });

/** Sets or clears the custom hostname used for open and click tracking links. */
export const updateTrackingDomain = (trackingDomain: string | null) =>
  Effect.gen(function* updateOrganizationTrackingDomain() {
    const organizations = yield* Organizations;

    return yield* organizations.updateTrackingDomain(trackingDomain);
  });

const collectOrganizationImageKeys = Effect.gen(
  function* listAllOrganizationImageKeys() {
    const images = yield* Images;
    const keys: string[] = [];
    let after: ImageId | undefined;

    for (;;) {
      const page = yield* images.page({ after });

      for (const item of page.items) {
        keys.push(item.storageKey);
      }

      if (page.next === null) {
        return keys;
      }

      after = page.next;
    }
  }
);

/**
 * Deletes the current Organization and all of its tenant data, then removes
 * its uploaded image objects from `Storage` on a best-effort basis. Owner-only,
 * requires a sign-in within the last 10 minutes, and alerts all owners via the
 * System Mailer.
 */
export const deleteOrganization = Effect.gen(
  function* deleteCurrentOrganization() {
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    const organizations = yield* Organizations;
    const storage = yield* Storage;
    const imageKeys = yield* collectOrganizationImageKeys;
    const { organizationName, ownerEmails } = yield* organizations.remove;

    for (const key of imageKeys) {
      yield* storage.delete(key).pipe(
        Effect.catchTag("StorageError", (error) =>
          Effect.logWarning(
            "Failed to delete organization image from storage",
            {
              detail: scrubLogText(error.detail),
              reason: error.reason,
            }
          )
        )
      );
    }

    for (const to of ownerEmails) {
      yield* sendSecurityAlertEmail({
        action: "Organization deleted",
        actorEmail: user.email,
        detail: `The organization "${organizationName}" and all of its data were permanently deleted.`,
        organizationName,
        to,
      });
    }
  }
);
