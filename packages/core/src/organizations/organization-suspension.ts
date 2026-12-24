import type { OrganizationId } from "@repo/domain";
import { Effect, Option } from "effect";

import { TrackingDomainCache } from "../delivery/tracking-domain-cache.ts";
import { SignupPageCache } from "../lists/signup-page-cache.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { Organizations } from "./organizations.ts";
import { SecurityEvents } from "./security-events.ts";

/** Lists every Organization on the install, for instance-admin oversight. */
export const listAllOrganizations = Effect.gen(function* listAllOrgs() {
  const organizations = yield* Organizations;

  return yield* organizations.listAll;
});

/**
 * Suspends an Organization so it cannot send Campaigns or confirmation emails,
 * and records an `organization_suspended` security event in that Organization
 * without exposing the instance admin's personal account details or IP.
 */
export const suspendOrganization = (
  organizationId: OrganizationId,
  reason: string
) =>
  Effect.gen(function* suspendOrg() {
    const organizations = yield* Organizations;
    const securityEvents = yield* SecurityEvents;

    const organization = yield* securityEvents.withTransaction(
      Effect.gen(function* suspendAndRecord() {
        const { changed, organization: updated } = yield* organizations.suspend(
          organizationId,
          reason
        );

        if (changed) {
          yield* securityEvents
            .record({
              actorEmail: null,
              actorUserId: null,
              ipAddress: null,
              kind: "organization_suspended",
              summary: `Organization suspended by instance admin: ${reason}`,
            })
            .pipe(
              Effect.provideService(CurrentOrganization, { id: organizationId })
            );
        }

        return updated;
      })
    );

    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      cache.value.invalidateOrganization(organizationId);
    }

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }

    return organization;
  });

/**
 * Lifts an Organization's suspension so it can send email again, and records
 * an `organization_unsuspended` security event in that Organization without
 * exposing the instance admin's personal account details or IP.
 */
export const unsuspendOrganization = (organizationId: OrganizationId) =>
  Effect.gen(function* unsuspendOrg() {
    const organizations = yield* Organizations;
    const securityEvents = yield* SecurityEvents;

    const organization = yield* securityEvents.withTransaction(
      Effect.gen(function* unsuspendAndRecord() {
        const { changed, organization: updated } =
          yield* organizations.unsuspend(organizationId);

        if (changed) {
          yield* securityEvents
            .record({
              actorEmail: null,
              actorUserId: null,
              ipAddress: null,
              kind: "organization_unsuspended",
              summary: "Organization suspension lifted by instance admin.",
            })
            .pipe(
              Effect.provideService(CurrentOrganization, { id: organizationId })
            );
        }

        return updated;
      })
    );

    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      cache.value.invalidateOrganization(organizationId);
    }

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }

    return organization;
  });
