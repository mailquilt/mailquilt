import { assert, describe, it } from "@effect/vitest";
import {
  InstanceOrganization,
  Member,
  MemberIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { InstanceAdmin } from "../instance/instance-admin.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import {
  makeCampaignDefault,
  ProviderConnections,
} from "../providers/provider-connections.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { Members, updateMemberRole } from "./members.ts";
import {
  suspendOrganization,
  unsuspendOrganization,
} from "./organization-suspension.ts";
import { Organizations } from "./organizations.ts";
import { SecurityEvents } from "./security-events.ts";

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

        const recordedEvents: {
          readonly actorEmail: string | null;
          readonly actorUserId: string | null;
          readonly ipAddress: string | null;
          readonly kind: string;
        }[] = [];

        const recordedKinds = () => recordedEvents.map((event) => event.kind);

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
            addressCheckSettings: Effect.die("unused"),
            create: () => Effect.die("unused"),
            current: Effect.die("unused"),
            isSuspended: Effect.sync(() => suspended),
            isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
            listAll: Effect.succeed([]),
            listFor: () => Effect.succeed([]),
            ownerAlertTargetsForUser: () => Effect.succeed([]),
            ownerEmails: Effect.succeed({
              organizationName: "Acme",
              ownerEmails: ["owner@example.com"],
            }),
            remove: Effect.die("unused"),
            roleOf: () => Effect.succeed(Option.none()),
            saveTrackingDomainCheck: () => Effect.die("unused"),
            sidebarCounts: Effect.die("unused"),
            suspend: () =>
              Effect.sync(() => {
                const changed = !suspended;
                suspended = true;

                return { changed, organization: makeOrg() };
              }),
            trackingDomain: Effect.succeed(
              Option.some({ domain: null, verifiedAt: null })
            ),
            unsuspend: () =>
              Effect.sync(() => {
                const changed = suspended;
                suspended = false;

                return { changed, organization: makeOrg() };
              }),
            updateAddressCheckSettings: () => Effect.die("unused"),
            updateName: () => Effect.die("unused"),
            updateOnboardingGoal: () => Effect.die("unused"),
            updatePostalAddress: () => Effect.die("unused"),
            updateTrackingDomain: () => Effect.die("unused"),
          }),
          Layer.succeed(SecurityEvents, {
            page: () => Effect.die("unused"),
            pruneOlderThan: () => Effect.succeed(0),
            record: (input) =>
              Effect.sync(() => {
                recordedEvents.push({
                  actorEmail: input.actorEmail,
                  actorUserId: input.actorUserId,
                  ipAddress: input.ipAddress,
                  kind: input.kind,
                });
              }),
            recordForEmailOrganizations: () => Effect.void,
            recordForUserOrganizations: () => Effect.void,
            withTransaction: (effect) => effect,
          })
        );

        yield* Effect.gen(function* run() {
          yield* unsuspendOrganization(ORG_ID);
          assert.deepStrictEqual(recordedKinds(), []);

          yield* suspendOrganization(ORG_ID, "Abuse");
          assert.deepStrictEqual(recordedKinds(), ["organization_suspended"]);

          yield* suspendOrganization(ORG_ID, "Abuse");
          assert.deepStrictEqual(recordedKinds(), ["organization_suspended"]);

          yield* unsuspendOrganization(ORG_ID);
          assert.deepStrictEqual(recordedKinds(), [
            "organization_suspended",
            "organization_unsuspended",
          ]);

          yield* unsuspendOrganization(ORG_ID);
          assert.deepStrictEqual(recordedKinds(), [
            "organization_suspended",
            "organization_unsuspended",
          ]);

          assert.strictEqual(recordedEvents.length, 2);

          for (const event of recordedEvents) {
            assert.isNull(event.actorEmail);
            assert.isNull(event.actorUserId);
            assert.isNull(event.ipAddress);
          }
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
            remove: () => Effect.succeed({ email: "member@example.com" }),
            updateRole: (_id, role) =>
              Effect.sync(() => {
                const previousRole = currentRole;
                currentRole = role;

                return {
                  changed: previousRole !== role,
                  member: currentMember(),
                  previousRole,
                };
              }),
          }),
          Layer.succeed(Organizations, {
            addressCheckSettings: Effect.die("unused"),
            create: () => Effect.die("unused"),
            current: Effect.die("unused"),
            isSuspended: Effect.succeed(false),
            isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
            listAll: Effect.succeed([]),
            listFor: () => Effect.succeed([]),
            ownerAlertTargetsForUser: () => Effect.succeed([]),
            ownerEmails: Effect.succeed({
              organizationName: "Acme",
              ownerEmails: ["owner@example.com"],
            }),
            remove: Effect.die("unused"),
            roleOf: () => Effect.succeed(Option.none()),
            saveTrackingDomainCheck: () => Effect.die("unused"),
            sidebarCounts: Effect.die("unused"),
            suspend: () => Effect.die("unused"),
            trackingDomain: Effect.succeed(
              Option.some({ domain: null, verifiedAt: null })
            ),
            unsuspend: () => Effect.die("unused"),
            updateAddressCheckSettings: () => Effect.die("unused"),
            updateName: () => Effect.die("unused"),
            updateOnboardingGoal: () => Effect.die("unused"),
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

  it.effect(
    "skips recording security event and owner alert email when setting a connection that is already campaign default",
    () =>
      Effect.gen(function* testNoOpCampaignDefault() {
        const recordedKinds: string[] = [];
        const sentEmails: string[] = [];

        const connectionId = ProviderConnectionIdSchema.make(
          "pcn_01h455vb4pex5vsknk084sn02q"
        );

        let isDefault = true;

        const makeConnection = () =>
          Schema.decodeUnknownSync(ProviderConnectionSchema)({
            bounceMailbox: null,
            createdAt: NOW,
            defaultForCampaigns: isDefault,
            defaultForTransactional: isDefault,
            emailsPerMinute: null,
            from: {
              email: "news@example.com",
              name: "Acme",
            },
            id: connectionId,
            name: "Primary SMTP",
            provider: "smtp",
            signsIn: false,
            smtp: {
              host: "smtp.example.com",
              port: 587,
              security: "starttls",
            },
            webhookConfigured: false,
          });

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: NOW,
          }),
          Layer.succeed(ProviderConnections, {
            all: Effect.succeed([]),
            create: () => Effect.die("unused"),
            defaultForTransactional: Effect.succeed(Option.none()),
            existsSesConnection: () => Effect.die("unused"),
            get: () => Effect.die("unused"),
            makeCampaignDefault: () =>
              Effect.sync(() => {
                const changed = !isDefault;
                isDefault = true;

                return { changed, connection: makeConnection() };
              }),
            makeTransactionalDefault: () =>
              Effect.sync(() => {
                const changed = !isDefault;
                isDefault = true;

                return { changed, connection: makeConnection() };
              }),
            markSesSnsConfirmed: () => Effect.void,
            remove: () =>
              Effect.succeed({ name: "Primary SMTP", provider: "smtp" }),
            removeSmtpWebhookSecret: () => Effect.die("unused"),
            saveSmtpWebhookSecret: () => Effect.die("unused"),
            takeSendSlot: () => Effect.succeed(Option.none()),
            takeSendSlots: () => Effect.succeed(Option.none()),
            update: () => Effect.die("unused"),
            updateMailgunWebhookConfig: () => Effect.die("unused"),
            updatePostmarkWebhookConfig: () => Effect.die("unused"),
            updateSendGridWebhookConfig: () => Effect.die("unused"),
            withCredentials: () => Effect.die("unused"),
            withSmtpWebhookSecret: () => Effect.die("unused"),
          }),
          Layer.succeed(Organizations, {
            addressCheckSettings: Effect.die("unused"),
            create: () => Effect.die("unused"),
            current: Effect.die("unused"),
            isSuspended: Effect.succeed(false),
            isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
            listAll: Effect.succeed([]),
            listFor: () => Effect.succeed([]),
            ownerAlertTargetsForUser: () => Effect.succeed([]),
            ownerEmails: Effect.succeed({
              organizationName: "Acme",
              ownerEmails: ["owner@example.com"],
            }),
            remove: Effect.die("unused"),
            roleOf: () => Effect.succeed(Option.none()),
            saveTrackingDomainCheck: () => Effect.die("unused"),
            sidebarCounts: Effect.die("unused"),
            suspend: () => Effect.die("unused"),
            trackingDomain: Effect.succeed(
              Option.some({ domain: null, verifiedAt: null })
            ),
            unsuspend: () => Effect.die("unused"),
            updateAddressCheckSettings: () => Effect.die("unused"),
            updateName: () => Effect.die("unused"),
            updateOnboardingGoal: () => Effect.die("unused"),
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
          yield* makeCampaignDefault(connectionId);
          assert.deepStrictEqual(recordedKinds, []);
          assert.deepStrictEqual(sentEmails, []);

          isDefault = false;
          yield* makeCampaignDefault(connectionId);
          assert.deepStrictEqual(recordedKinds, [
            "provider_connection_default_changed",
          ]);
          assert.deepStrictEqual(sentEmails, ["owner@example.com"]);
        }).pipe(Effect.provide(layer));
      })
  );
});
