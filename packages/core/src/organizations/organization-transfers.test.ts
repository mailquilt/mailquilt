import { assert, describe, it } from "@effect/vitest";
import {
  BillingAccountIdSchema,
  EmailAddress,
  Organization,
  OrganizationIdSchema,
  OrganizationName,
  OrganizationTransfer,
  OrganizationTransferIdSchema,
  OrganizationTransferNotFound,
  OrganizationTransferPreview,
  PersonName,
  RECENT_SIGN_IN_WINDOW_MINUTES,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { deploymentModeLayer, PublicUrl } from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import type { SystemEmail } from "../instance/system-mailer.ts";
import { RateLimiterMemoryLive } from "../security/rate-limiter.ts";
import { SignedTokens, signedTokensLayer } from "../security/signed-tokens.ts";
import { CurrentOrganization } from "./current-organization.ts";
import {
  acceptOrganizationTransfer,
  cancelOrganizationTransfer,
  getPendingOrganizationTransfer,
  initiateOrganizationTransfer,
  OrganizationTransfers,
  previewOrganizationTransfer,
} from "./organization-transfers.ts";
import { Organizations } from "./organizations.ts";
import { SecurityEvents } from "./security-events.ts";
import type { NewSecurityEvent } from "./security-events.ts";

const ENCRYPTION_KEY = Redacted.make(
  `1:${Base64.encode(new Uint8Array(32).fill(7))}`
);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const TRANSFER_ID = OrganizationTransferIdSchema.make(
  "otr_01h455vb4pex5vsknk084sn02r"
);

const SOURCE_BA_ID = BillingAccountIdSchema.make(
  "bac_01h455vb4pex5vsknk084sn02s"
);

const TARGET_BA_ID = BillingAccountIdSchema.make(
  "bac_01h455vb4pex5vsknk084sn02t"
);

const INITIATOR_USER_ID = UserIdSchema.make("usr_initiator");
const TARGET_USER_ID = UserIdSchema.make("usr_target");

const makeOrganization = () =>
  new Organization({
    brandKit: null,
    id: ORG_ID,
    grievanceOfficerContact: null,
    legalFooter: null,
    privacyNoticeUrl: null,
    name: OrganizationName.make("Northbound Roasters"),
    onboardingGoal: null,
    ownBillingAccount: true,
    requireTwoFactor: false,
    trackingPrivacyProfile: "standard",
    postalAddress: null,
    preferenceCenterShowBrandLogo: true,
    preferenceCenterShowFrequency: true,
    publicArchiveDescription: null,
    publicArchiveEnabled: false,
    publicArchiveSlug: null,
    publicArchiveTitle: null,
    publicPagesDomain: null,
    publicPagesDomainLastCheck: null,
    publicPagesDomainVerifiedAt: null,
    recipientLocale: "en",
    role: "owner",
    snoozePresetsDays: [7, 30, 60],
    suspendedAt: null,
    suspendedReason: null,
    trackingDomain: null,
    trackingDomainLastCheck: null,
    trackingDomainVerifiedAt: null,
    transactionalBodyRetentionDays: 30,
  });

const makeHarness = (options?: {
  readonly hosted?: boolean;
  readonly signedInAgoMinutes?: number;
  readonly suspended?: boolean;
}) =>
  Effect.gen(function* buildHarness() {
    const now = yield* DateTime.now;
    const hosted = options?.hosted ?? true;

    const signedInAt = DateTime.subtractDuration(
      now,
      Duration.minutes(options?.signedInAgoMinutes ?? 1)
    );

    const emails: SystemEmail[] = [];
    const securityLog: NewSecurityEvent[] = [];
    const invalidatedAccounts: string[] = [];
    let flushCount = 0;

    const transfer = new OrganizationTransfer({
      createdAt: now,
      expiresAt: DateTime.add(now, { days: 7 }),
      id: TRANSFER_ID,
      initiatorStaysAsAdmin: true,
      organizationId: ORG_ID,
      sourceBillingAccountId: SOURCE_BA_ID,
      status: "pending",
      targetBillingAccountId: TARGET_BA_ID,
      targetOwnerEmail: EmailAddress.make("clara@northbound.example"),
    });

    const preview = new OrganizationTransferPreview({
      blockedReason: null,
      expiresAt: transfer.expiresAt,
      initiatorEmail: EmailAddress.make("maya@harbor.example"),
      initiatorName: PersonName.make("Maya Lin"),
      initiatorStaysAsAdmin: true,
      organizationId: ORG_ID,
      organizationName: OrganizationName.make("Northbound Roasters"),
      sourceBillingAccountName: "Harbor Digital Agency",
      targetBillingAccountName: "Northbound Coffee Co.",
      targetOrganizationCount: 2,
      targetOrganizationLimit: 5,
      targetPlan: "agency",
      targetStatus: "active",
      transferId: TRANSFER_ID,
    });

    const layer = Layer.mergeAll(
      deploymentModeLayer(hosted),
      Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
      signedTokensLayer(ENCRYPTION_KEY),
      RateLimiterMemoryLive,
      Layer.succeed(SystemMailer, {
        send: (email) =>
          Effect.sync(() => {
            emails.push(email);
          }),
      }),
      Layer.succeed(SecurityEvents, {
        page: () => Effect.die(new Error("unused")),
        pruneOlderThan: () => Effect.succeed(0),
        record: (event) =>
          Effect.sync(() => {
            securityLog.push(event);
          }),
        recordForEmailOrganizations: () => Effect.void,
        recordForUserOrganizations: () => Effect.void,
        withTransaction: (effect) => effect,
      }),
      Layer.succeed(Organizations, {
        addressCheckSettings: Effect.die(new Error("unused")),
        create: () => Effect.die(new Error("unused")),
        current: Effect.die(new Error("unused")),
        isSuspended: Effect.succeed(options?.suspended ?? false),
        isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
        listAll: Effect.succeed([]),
        listFor: () => Effect.succeed([]),
        ownerAlertTargetsForUser: () => Effect.succeed([]),
        ownerEmails: Effect.succeed({
          organizationName: "Northbound Roasters",
          ownerEmails: ["maya@harbor.example"],
        }),
        remove: Effect.die(new Error("unused")),
        roleOf: () => Effect.succeed(Option.none()),
        saveTrackingDomainCheck: () => Effect.die(new Error("unused")),
        sidebarCounts: Effect.die(new Error("unused")),
        suspend: () => Effect.die(new Error("unused")),
        trackingDomain: Effect.succeed(Option.none()),
        unsuspend: () => Effect.die(new Error("unused")),
        updateAddressCheckSettings: () => Effect.die(new Error("unused")),
        updateName: () => Effect.die(new Error("unused")),
        updateOnboardingGoal: () => Effect.die(new Error("unused")),
        updatePostalAddress: () => Effect.die(new Error("unused")),
        updateTrackingDomain: () => Effect.die(new Error("unused")),
      }),
      Layer.succeed(BillingAccounts, {
        applyWebhookEvent: () => Effect.die(new Error("unused")),
        checkSendVolume: () => Effect.void,
        claimDueReadOnlyReminders: () => Effect.succeed([]),
        createHostedOrganization: () => Effect.die(new Error("unused")),
        expireTrialsAndGracePeriods: () =>
          Effect.succeed({ expiredGraceCount: 0, expiredTrials: [] }),
        extendTrial: () => Effect.succeed(Option.none()),
        flushUsage: Effect.sync(() => {
          flushCount += 1;
        }),
        forCurrentOrganization: () => Effect.succeed(Option.none()),
        invalidateAccountCache: (id) =>
          Effect.sync(() => {
            invalidatedAccounts.push(id);
          }),
        isCurrentOrganizationReadOnly: Effect.succeed(false),
        isOrganizationReadOnly: () => Effect.succeed(false),
        listAll: () => Effect.die(new Error("unused")),
        organizationsHealthForCurrentBillingAccount: () =>
          Effect.succeed(Option.none()),
        planStatusForOrganization: () => Effect.succeed(Option.none()),
        purgeExpiredOrganizations: () => Effect.succeed([]),
        recordAcceptedSend: () => Effect.succeed(Option.none()),
        recordAcceptedSends: () => Effect.succeed(Option.none()),
        requestHighVolumeVerification: () => Effect.succeed(false),
        setBeta: () => Effect.die(new Error("unused")),
        setHighVolumeVerified: () => Effect.die(new Error("unused")),
        setOrganizationSendQuota: () => Effect.succeed(Option.none()),
        updateSubscriptionPlan: () => Effect.die(new Error("unused")),
      }),
      Layer.succeed(OrganizationTransfers, {
        accept: ({ targetUserId, transferId }) =>
          transferId === TRANSFER_ID && targetUserId === TARGET_USER_ID
            ? Effect.succeed({
                initiatorEmail: "maya@harbor.example",
                initiatorStaysAsAdmin: true,
                organization: makeOrganization(),
                sourceBillingAccountId: SOURCE_BA_ID,
                targetBillingAccountId: TARGET_BA_ID,
                targetOwnerEmail: "clara@northbound.example",
              })
            : Effect.fail(new OrganizationTransferNotFound()),
        assertBillingAccountOwner: Effect.void,
        cancel: (transferId) =>
          transferId === TRANSFER_ID
            ? Effect.succeed({
                organizationName: "Northbound Roasters",
                targetOwnerEmail: "clara@northbound.example",
              })
            : Effect.fail(new OrganizationTransferNotFound()),
        create: () =>
          Effect.succeed({
            initiatorName: "Maya Lin",
            organizationName: "Northbound Roasters",
            transfer,
          }),
        getPending: Effect.succeed(transfer),
        preview: (transferId, targetUserId) =>
          transferId === TRANSFER_ID && targetUserId === TARGET_USER_ID
            ? Effect.succeed(preview)
            : Effect.fail(new OrganizationTransferNotFound()),
      }),
      Layer.succeed(CurrentOrganization, {
        id: ORG_ID,
        suspended: options?.suspended ?? false,
      }),
      Layer.succeed(CurrentUser, {
        email: "maya@harbor.example",
        id: INITIATOR_USER_ID,
        ipAddress: Option.some("203.0.113.10"),
        signedInAt,
      })
    );

    return {
      emails,
      getFlushCount: () => flushCount,
      invalidatedAccounts,
      layer,
      securityLog,
      signedInAt,
    };
  });

describe("Organization ownership transfers use cases", () => {
  it.effect(
    "refuses every transfer operation with BillingNotConfigured on self-hosted installs",
    () =>
      Effect.gen(function* testSelfHostedGate() {
        const { layer } = yield* makeHarness({ hosted: false });

        const [pendingErr, createErr, cancelErr, previewErr, acceptErr] =
          yield* Effect.all([
            getPendingOrganizationTransfer.pipe(Effect.flip),
            initiateOrganizationTransfer({
              initiatorStaysAsAdmin: true,
              targetOwnerEmail: "clara@northbound.example",
            }).pipe(Effect.flip),
            cancelOrganizationTransfer(TRANSFER_ID).pipe(Effect.flip),
            previewOrganizationTransfer("tok").pipe(Effect.flip),
            acceptOrganizationTransfer("tok").pipe(Effect.flip),
          ]).pipe(Effect.provide(layer));

        assert.strictEqual(pendingErr._tag, "BillingNotConfigured");
        assert.strictEqual(createErr._tag, "BillingNotConfigured");
        assert.strictEqual(cancelErr._tag, "BillingNotConfigured");
        assert.strictEqual(previewErr._tag, "BillingNotConfigured");
        assert.strictEqual(acceptErr._tag, "BillingNotConfigured");
      })
  );

  it.effect(
    "enforces 10-minute recent sign-in step-up and records security events + emails on initiate and cancel",
    () =>
      Effect.gen(function* testInitiateAndCancel() {
        const stale = yield* makeHarness({
          signedInAgoMinutes: RECENT_SIGN_IN_WINDOW_MINUTES + 1,
        });

        const stepUpErr = yield* initiateOrganizationTransfer({
          initiatorStaysAsAdmin: true,
          targetOwnerEmail: "clara@northbound.example",
        }).pipe(Effect.flip, Effect.provide(stale.layer));

        assert.strictEqual(stepUpErr._tag, "RecentSignInRequired");
        assert.strictEqual(stale.emails.length, 0);

        const fresh = yield* makeHarness({ signedInAgoMinutes: 1 });

        const created = yield* initiateOrganizationTransfer({
          initiatorStaysAsAdmin: true,
          targetOwnerEmail: "clara@northbound.example",
        }).pipe(Effect.provide(fresh.layer));

        assert.strictEqual(created.id, TRANSFER_ID);
        assert.strictEqual(fresh.securityLog.length, 1);
        assert.strictEqual(
          fresh.securityLog[0]?.kind,
          "organization_transfer_initiated"
        );
        assert.strictEqual(fresh.emails.length, 2);
        assert.strictEqual(fresh.emails[0]?.to, "clara@northbound.example");
        assert.include(fresh.emails[0]?.text ?? "", "/transfers/accept?token=");
        assert.strictEqual(fresh.emails[1]?.to, "maya@harbor.example");

        yield* cancelOrganizationTransfer(TRANSFER_ID).pipe(
          Effect.provide(fresh.layer)
        );

        assert.strictEqual(fresh.securityLog.length, 2);
        assert.strictEqual(
          fresh.securityLog[1]?.kind,
          "organization_transfer_cancelled"
        );
        assert.strictEqual(fresh.emails.length, 4);
        assert.strictEqual(fresh.emails[2]?.to, "clara@northbound.example");
        assert.strictEqual(fresh.emails[3]?.to, "maya@harbor.example");
      })
  );

  it.effect(
    "refuses cross-purpose and expired transfer tokens, invalidates both Billing Account caches on accept, and notifies both owners",
    () =>
      Effect.gen(function* testTokenVerificationAndAccept() {
        const harness = yield* makeHarness({ signedInAgoMinutes: 1 });

        const targetUserLayer = Layer.succeed(CurrentUser, {
          email: "clara@northbound.example",
          id: TARGET_USER_ID,
          ipAddress: Option.some("198.51.100.7"),
          signedInAt: harness.signedInAt,
        });

        const { invitationToken, transferToken } = yield* Effect.gen(
          function* signTokens() {
            const tokens = yield* SignedTokens;
            const now = yield* DateTime.now;
            const expiresAt = DateTime.add(now, { days: 7 });

            return {
              invitationToken: yield* tokens.sign("invitation", TRANSFER_ID, {
                expiresAt,
              }),
              transferToken: yield* tokens.sign(
                "organization-transfer",
                TRANSFER_ID,
                { expiresAt }
              ),
            };
          }
        ).pipe(Effect.provide(harness.layer));

        const crossPurposeErr = yield* previewOrganizationTransfer(
          invitationToken
        ).pipe(
          Effect.flip,
          Effect.provide(Layer.merge(harness.layer, targetUserLayer))
        );

        assert.strictEqual(
          crossPurposeErr._tag,
          "OrganizationTransferNotFound"
        );

        const wrongUserErr = yield* previewOrganizationTransfer(
          transferToken
        ).pipe(Effect.flip, Effect.provide(harness.layer));

        assert.strictEqual(wrongUserErr._tag, "OrganizationTransferNotFound");

        const preview = yield* previewOrganizationTransfer(transferToken).pipe(
          Effect.provide(Layer.merge(harness.layer, targetUserLayer))
        );

        assert.strictEqual(preview.organizationName, "Northbound Roasters");

        const acceptedOrg = yield* acceptOrganizationTransfer(
          transferToken
        ).pipe(Effect.provide(Layer.merge(harness.layer, targetUserLayer)));

        assert.strictEqual(acceptedOrg.id, ORG_ID);
        assert.strictEqual(harness.getFlushCount(), 1);
        assert.deepStrictEqual(harness.invalidatedAccounts, [
          SOURCE_BA_ID,
          TARGET_BA_ID,
        ]);
        assert.strictEqual(harness.emails.length, 2);
        assert.strictEqual(harness.emails[0]?.to, "clara@northbound.example");
        assert.strictEqual(harness.emails[1]?.to, "maya@harbor.example");

        yield* TestClock.adjust("7 days");

        const expiredErr = yield* previewOrganizationTransfer(
          transferToken
        ).pipe(
          Effect.flip,
          Effect.provide(Layer.merge(harness.layer, targetUserLayer))
        );

        assert.strictEqual(expiredErr._tag, "OrganizationTransferNotFound");
      })
  );
});
