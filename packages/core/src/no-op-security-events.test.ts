import { assert, describe, it } from "@effect/vitest";
import {
  InstanceOrganization,
  Member,
  MemberIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { CurrentOrganization } from "./current-organization.ts";
import { CurrentUser } from "./current-user.ts";
import { InstanceAdmin } from "./instance-admin.ts";
import { Members, updateMemberRole } from "./members.ts";
import {
  suspendOrganization,
  unsuspendOrganization,
} from "./organization-suspension.ts";
import { Organizations } from "./organizations.ts";
import { SecurityEvents } from "./security-events.ts";
import { SystemMailer } from "./system-mailer.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const MEMBER_ID = MemberIdSchema.make("mem_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_1");
const NOW = DateTime.makeUnsafe("2026-12-05T10:00:00Z");

describe("no-op state changes skip duplicate security events and alert emails", () => {
  it.effect(
    "skips recording duplicate events when suspending an already-suspended org or unsuspending an active org",
    () =>
      Effect.gen(function* testNoOpSuspension() {
        let suspended = false;
        const recordedKinds: string[] = [];

        const makeOrg = () =>
          new InstanceOrganization({
            createdAt: NOW,
            id: ORG_ID,
            name: "Acme",
            postalAddress: null,
            suspendedAt: suspended ? NOW : null,
            suspendedReason: suspended ? "Abuse" : null,
            trackingDomain: null,
          });

        const layer = Layer.mergeAll(
          Layer.succeed(InstanceAdmin, { id: USER_ID }),
          Layer.succeed(CurrentUser, {
            email: "admin@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: NOW,
          }),
          Layer.succeed(Organizations, {
            create: () => Effect.die("unused"),
            current: Effect.die("unused"),
            isSuspended: Effect.sync(() => suspended),
            listAll: Effect.succeed([]),
            listFor: () => Effect.succeed([]),
            ownerAlertTargetsForUser: () => Effect.succeed([]),
            ownerEmails: Effect.succeed({
              organizationName: "Acme",
              ownerEmails: ["owner@example.com"],
            }),
            remove: Effect.die("unused"),
            roleOf: () => Effect.succeed(Option.none()),
            suspend: () =>
              Effect.sync(() => {
                suspended = true;

                return makeOrg();
              }),
            trackingDomain: Effect.succeed(null),
            unsuspend: () =>
              Effect.sync(() => {
                suspended = false;

                return makeOrg();
              }),
            updatePostalAddress: () => Effect.die("unused"),
            updateTrackingDomain: () => Effect.die("unused"),
          }),
          Layer.succeed(SecurityEvents, {
            page: () => Effect.die("unused"),
            pruneOlderThan: () => Effect.succeed(0),
            record: (input) =>
              Effect.sync(() => {
                recordedKinds.push(input.kind);
              }),
            recordForEmailOrganizations: () => Effect.void,
            recordForUserOrganizations: () => Effect.void,
            withTransaction: (effect) => effect,
          })
        );

        yield* Effect.gen(function* run() {
          yield* unsuspendOrganization(ORG_ID);
          assert.deepStrictEqual(recordedKinds, []);

          yield* suspendOrganization(ORG_ID, "Abuse");
          assert.deepStrictEqual(recordedKinds, ["organization_suspended"]);

          yield* suspendOrganization(ORG_ID, "Abuse");
          assert.deepStrictEqual(recordedKinds, ["organization_suspended"]);

          yield* unsuspendOrganization(ORG_ID);
          assert.deepStrictEqual(recordedKinds, [
            "organization_suspended",
            "organization_unsuspended",
          ]);

          yield* unsuspendOrganization(ORG_ID);
          assert.deepStrictEqual(recordedKinds, [
            "organization_suspended",
            "organization_unsuspended",
          ]);
        }).pipe(Effect.provide(layer));
      })
  );

  it.effect(
    "skips recording security event and owner alert email when setting a member to their existing role",
    () =>
      Effect.gen(function* testNoOpRoleUpdate() {
        const recordedKinds: string[] = [];
        const sentEmails: string[] = [];

        let currentRole: "member" | "admin" | "owner" = "admin";

        const currentMember = () =>
          new Member({
            createdAt: NOW,
            email: "member@example.com",
            id: MEMBER_ID,
            name: "Member",
            role: currentRole,
          });

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: NOW,
          }),
          Layer.succeed(Members, {
            list: Effect.sync(() => [currentMember()]),
            remove: () => Effect.void,
            updateRole: (_id, role) =>
              Effect.sync(() => {
                currentRole = role;

                return currentMember();
              }),
          }),
          Layer.succeed(Organizations, {
            create: () => Effect.die("unused"),
            current: Effect.die("unused"),
            isSuspended: Effect.succeed(false),
            listAll: Effect.succeed([]),
            listFor: () => Effect.succeed([]),
            ownerAlertTargetsForUser: () => Effect.succeed([]),
            ownerEmails: Effect.succeed({
              organizationName: "Acme",
              ownerEmails: ["owner@example.com"],
            }),
            remove: Effect.die("unused"),
            roleOf: () => Effect.succeed(Option.none()),
            suspend: () => Effect.die("unused"),
            trackingDomain: Effect.succeed(null),
            unsuspend: () => Effect.die("unused"),
            updatePostalAddress: () => Effect.die("unused"),
            updateTrackingDomain: () => Effect.die("unused"),
          }),
          Layer.succeed(SecurityEvents, {
            page: () => Effect.die("unused"),
            pruneOlderThan: () => Effect.succeed(0),
            record: (input) =>
              Effect.sync(() => {
                recordedKinds.push(input.kind);
              }),
            recordForEmailOrganizations: () => Effect.void,
            recordForUserOrganizations: () => Effect.void,
            withTransaction: (effect) => effect,
          }),
          Layer.succeed(SystemMailer, {
            send: (email) =>
              Effect.sync(() => {
                sentEmails.push(email.to);
              }),
          })
        );

        yield* Effect.gen(function* run() {
          yield* updateMemberRole(MEMBER_ID, "admin");
          assert.deepStrictEqual(recordedKinds, []);
          assert.deepStrictEqual(sentEmails, []);

          yield* updateMemberRole(MEMBER_ID, "member");
          assert.deepStrictEqual(recordedKinds, ["member_role_changed"]);
          assert.deepStrictEqual(sentEmails, ["owner@example.com"]);
        }).pipe(Effect.provide(layer));
      })
  );
});
