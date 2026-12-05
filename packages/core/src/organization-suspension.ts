import type { OrganizationId } from "@repo/domain";
import { Effect, Option } from "effect";

import { CurrentOrganization } from "./current-organization.ts";
import { CurrentUser } from "./current-user.ts";
import { Organizations } from "./organizations.ts";
import { SecurityEvents } from "./security-events.ts";

/** Lists every Organization on the install, for instance-admin oversight. */
export const listAllOrganizations = Effect.gen(function* listAllOrgs() {
  const organizations = yield* Organizations;

  return yield* organizations.listAll;
});

/**
 * Suspends an Organization so it cannot send Campaigns or confirmation emails,
 * and records an `organization_suspended` security event in that Organization.
 */
export const suspendOrganization = (
  organizationId: OrganizationId,
  reason: string
) =>
  Effect.gen(function* suspendOrg() {
    const admin = yield* CurrentUser;
    const organizations = yield* Organizations;
    const securityEvents = yield* SecurityEvents;

    return yield* securityEvents.withTransaction(
      Effect.gen(function* suspendAndRecord() {
        const wasSuspended = yield* organizations.isSuspended.pipe(
          Effect.provideService(CurrentOrganization, { id: organizationId })
        );

        const suspended = yield* organizations.suspend(organizationId, reason);

        if (!wasSuspended) {
          yield* securityEvents
            .record({
              actorEmail: admin.email,
              actorUserId: admin.id,
              ipAddress: Option.getOrNull(admin.ipAddress),
              kind: "organization_suspended",
              summary: `Organization suspended by instance admin: ${reason}`,
            })
            .pipe(
              Effect.provideService(CurrentOrganization, { id: organizationId })
            );
        }

        return suspended;
      })
    );
  });

/**
 * Lifts an Organization's suspension so it can send email again, and records
 * an `organization_unsuspended` security event in that Organization.
 */
export const unsuspendOrganization = (organizationId: OrganizationId) =>
  Effect.gen(function* unsuspendOrg() {
    const admin = yield* CurrentUser;
    const organizations = yield* Organizations;
    const securityEvents = yield* SecurityEvents;

    return yield* securityEvents.withTransaction(
      Effect.gen(function* unsuspendAndRecord() {
        const wasSuspended = yield* organizations.isSuspended.pipe(
          Effect.provideService(CurrentOrganization, { id: organizationId })
        );

        const unsuspended = yield* organizations.unsuspend(organizationId);

        if (wasSuspended) {
          yield* securityEvents
            .record({
              actorEmail: admin.email,
              actorUserId: admin.id,
              ipAddress: Option.getOrNull(admin.ipAddress),
              kind: "organization_unsuspended",
              summary: "Organization suspension lifted by instance admin.",
            })
            .pipe(
              Effect.provideService(CurrentOrganization, { id: organizationId })
            );
        }

        return unsuspended;
      })
    );
  });
