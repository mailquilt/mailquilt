import type {
  BillingAccountId,
  BillingAccountReadOnly,
  InsufficientRole,
  Organization,
  OrganizationLimitReached,
  OrganizationNotFound,
  OrganizationSuspended,
  OrganizationTransfer,
  OrganizationTransferAlreadyPending,
  OrganizationTransferId,
  OrganizationTransferNotEligible,
  OrganizationTransferPreview,
  OrganizationTransferTargetUnavailable,
  UserId,
} from "@repo/domain";
import {
  BillingNotConfigured,
  ORGANIZATION_TRANSFER_LIFETIME_DAYS,
  ORGANIZATION_TRANSFER_SEND_LIMIT,
  OrganizationTransferIdSchema,
  OrganizationTransferNotFound,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Schema } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode, PublicUrl } from "../instance/instance-config.ts";
import {
  sendOrganizationTransferCancelledEmail,
  sendOrganizationTransferCompletedEmail,
  sendOrganizationTransferRequestEmail,
} from "../instance/system-mailer.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { requireOrganizationNotSuspended } from "./organizations.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "./security-events.ts";

const decodeTransferId = Schema.decodeUnknownEffect(
  OrganizationTransferIdSchema
);

const ORGANIZATION_TRANSFER_SEND_RULE = {
  max: ORGANIZATION_TRANSFER_SEND_LIMIT.max,
  window: Duration.minutes(ORGANIZATION_TRANSFER_SEND_LIMIT.minutes),
};

/** Outcome of atomically accepting an Organization ownership transfer. */
export interface AcceptedOrganizationTransfer {
  readonly initiatorEmail: string;
  readonly initiatorStaysAsAdmin: boolean;
  readonly organization: Organization;
  readonly sourceBillingAccountId: BillingAccountId;
  readonly targetBillingAccountId: BillingAccountId;
  readonly targetOwnerEmail: string;
}

/** Port: hosted Organization ownership transfers across Billing Accounts. */
export class OrganizationTransfers extends Context.Service<
  OrganizationTransfers,
  {
    /** Verifies the acting user owns the current Organization's Billing Account (`InsufficientRole` otherwise). */
    readonly assertBillingAccountOwner: Effect.Effect<
      void,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Returns the active pending unexpired transfer for the current Organization, or `null`. */
    readonly getPending: Effect.Effect<
      OrganizationTransfer | null,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Creates a pending ownership transfer request under lock after validating source and target eligibility. */
    readonly create: (input: {
      readonly expiresAt: DateTime.Utc;
      readonly initiatorEmail: string;
      readonly initiatorStaysAsAdmin: boolean;
      readonly targetOwnerEmail: string;
    }) => Effect.Effect<
      {
        readonly initiatorName: string | null;
        readonly organizationName: string;
        readonly transfer: OrganizationTransfer;
      },
      | BillingAccountReadOnly
      | InsufficientRole
      | OrganizationNotFound
      | OrganizationSuspended
      | OrganizationTransferAlreadyPending
      | OrganizationTransferNotEligible,
      CurrentOrganization | CurrentUser
    >;
    /** Cancels a pending ownership transfer under lock, rechecking source Billing Account ownership. */
    readonly cancel: (transferId: OrganizationTransferId) => Effect.Effect<
      {
        readonly organizationName: string;
        readonly targetOwnerEmail: string;
      },
      OrganizationTransferNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Returns the authenticated transfer preview for `targetUserId`, or fails with `OrganizationTransferNotFound`. */
    readonly preview: (
      transferId: OrganizationTransferId,
      targetUserId: UserId
    ) => Effect.Effect<
      OrganizationTransferPreview,
      OrganizationTransferNotFound
    >;
    /**
     * Atomically transfers the Organization's `billing_account_id`, clears
     * agency per-Organization send quotas, makes the target Billing Account
     * owner the sole Organization owner (demoting other pre-transfer owners
     * and applying `initiatorStaysAsAdmin`), revokes all pending invitations,
     * marks the transfer accepted, and writes the
     * `organization_transfer_completed` security event in one Postgres
     * transaction.
     */
    readonly accept: (input: {
      readonly ipAddress: string | null;
      readonly targetUserEmail: string;
      readonly targetUserId: UserId;
      readonly transferId: OrganizationTransferId;
    }) => Effect.Effect<
      AcceptedOrganizationTransfer,
      | OrganizationTransferNotFound
      | OrganizationLimitReached
      | OrganizationTransferTargetUnavailable
    >;
  }
>()("@repo/core/OrganizationTransfers") {}

const requireHostedMode = Effect.gen(function* checkHostedForTransfer() {
  const { hosted } = yield* DeploymentMode;

  if (!hosted) {
    return yield* new BillingNotConfigured();
  }
});

const verifyTransferToken = (token: string) =>
  Effect.gen(function* verifyOrganizationTransferToken() {
    const tokens = yield* SignedTokens;

    const payload = yield* tokens
      .verify("organization-transfer", token)
      .pipe(Effect.mapError(() => new OrganizationTransferNotFound()));

    return yield* decodeTransferId(payload).pipe(
      Effect.mapError(() => new OrganizationTransferNotFound())
    );
  });

/** Returns the active pending ownership transfer for the current Organization, or `null` (hosted Billing Account owner only). */
export const getPendingOrganizationTransfer = Effect.gen(
  function* readPendingOrganizationTransfer() {
    yield* requireHostedMode;
    const transfers = yield* OrganizationTransfers;

    return yield* transfers.getPending;
  }
);

/**
 * Initiates an Organization ownership transfer to another Billing Account
 * owner after verifying hosted mode, Billing Account ownership, non-suspension,
 * 10-minute recent sign-in step-up, and non-enumerating target eligibility.
 */
export const initiateOrganizationTransfer = (input: {
  readonly initiatorStaysAsAdmin: boolean;
  readonly targetOwnerEmail: string;
}) =>
  Effect.gen(function* startOrganizationTransfer() {
    yield* requireHostedMode;
    yield* requireOrganizationNotSuspended;
    const transfers = yield* OrganizationTransfers;
    yield* transfers.assertBillingAccountOwner;
    yield* checkRecentSignIn;

    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `organization-transfer:user:${user.id}`,
      ORGANIZATION_TRANSFER_SEND_RULE
    );

    const tokens = yield* SignedTokens;
    const publicUrl = yield* PublicUrl;
    const now = yield* DateTime.now;

    const expiresAt = DateTime.add(now, {
      days: ORGANIZATION_TRANSFER_LIFETIME_DAYS,
    });

    const { detail, initiatorName, organizationName, transfer } =
      yield* withSecurityEventTransaction(
        Effect.gen(function* createAndRecordTransfer() {
          const created = yield* transfers.create({
            expiresAt,
            initiatorEmail: user.email,
            initiatorStaysAsAdmin: input.initiatorStaysAsAdmin,
            targetOwnerEmail: input.targetOwnerEmail,
          });

          const summary = `Requested ownership transfer to ${created.transfer.targetOwnerEmail}.`;
          yield* recordSecurityEvent(
            "organization_transfer_initiated",
            summary
          );

          return {
            detail: summary,
            initiatorName: created.initiatorName,
            organizationName: created.organizationName,
            transfer: created.transfer,
          };
        })
      );

    const token = yield* tokens.sign("organization-transfer", transfer.id, {
      expiresAt: transfer.expiresAt,
    });

    const url = `${publicUrl.origin}/transfers/accept?token=${encodeURIComponent(token)}`;

    yield* sendOrganizationTransferRequestEmail({
      initiatorEmail: user.email,
      initiatorName,
      initiatorStaysAsAdmin: transfer.initiatorStaysAsAdmin,
      organizationName,
      to: transfer.targetOwnerEmail,
      url,
    });

    yield* notifyOrganizationOwners({
      action: "Ownership transfer requested",
      detail,
    });

    return transfer;
  });

/** Cancels a pending Organization ownership transfer (hosted Billing Account owner only). */
export const cancelOrganizationTransfer = (
  transferId: OrganizationTransferId
) =>
  Effect.gen(function* cancelPendingTransfer() {
    yield* requireHostedMode;
    const user = yield* CurrentUser;
    const transfers = yield* OrganizationTransfers;

    const { detail, organizationName, targetOwnerEmail } =
      yield* withSecurityEventTransaction(
        Effect.gen(function* cancelAndRecordTransfer() {
          const cancelled = yield* transfers.cancel(transferId);
          const summary = `Cancelled ownership transfer to ${cancelled.targetOwnerEmail}.`;
          yield* recordSecurityEvent(
            "organization_transfer_cancelled",
            summary
          );

          return {
            detail: summary,
            organizationName: cancelled.organizationName,
            targetOwnerEmail: cancelled.targetOwnerEmail,
          };
        })
      );

    yield* sendOrganizationTransferCancelledEmail({
      cancelledByEmail: user.email,
      organizationName,
      to: targetOwnerEmail,
    });

    yield* notifyOrganizationOwners({
      action: "Ownership transfer cancelled",
      detail,
    });
  });

/** Inspects a signed ownership transfer link for the signed-in receiving Billing Account owner. */
export const previewOrganizationTransfer = (token: string) =>
  Effect.gen(function* inspectTransfer() {
    yield* requireHostedMode;
    const user = yield* CurrentUser;
    const transferId = yield* verifyTransferToken(token);
    const transfers = yield* OrganizationTransfers;

    return yield* transfers.preview(transferId, user.id);
  });

/**
 * Completes a pending Organization ownership transfer for the signed-in
 * receiving Billing Account owner, invalidates Billing Account guard caches
 * for both accounts, and emails both originating and receiving owners.
 */
export const acceptOrganizationTransfer = (token: string) =>
  Effect.gen(function* completeTransfer() {
    yield* requireHostedMode;
    const user = yield* CurrentUser;
    const transferId = yield* verifyTransferToken(token);
    const transfers = yield* OrganizationTransfers;

    const accepted = yield* transfers.accept({
      ipAddress: Option.getOrNull(user.ipAddress),
      targetUserEmail: user.email,
      targetUserId: user.id,
      transferId,
    });

    const billingAccounts = yield* Effect.serviceOption(BillingAccounts);

    if (Option.isSome(billingAccounts)) {
      if (billingAccounts.value.flushUsage !== undefined) {
        yield* billingAccounts.value.flushUsage;
      }

      if (billingAccounts.value.invalidateAccountCache !== undefined) {
        yield* billingAccounts.value.invalidateAccountCache(
          accepted.sourceBillingAccountId
        );
        yield* billingAccounts.value.invalidateAccountCache(
          accepted.targetBillingAccountId
        );
      }
    }

    yield* sendOrganizationTransferCompletedEmail({
      initiatorEmail: accepted.initiatorEmail,
      initiatorStaysAsAdmin: accepted.initiatorStaysAsAdmin,
      organizationName: accepted.organization.name,
      recipientRole: "target",
      targetOwnerEmail: accepted.targetOwnerEmail,
      to: accepted.targetOwnerEmail,
    });

    if (
      accepted.initiatorEmail.toLowerCase() !==
      accepted.targetOwnerEmail.toLowerCase()
    ) {
      yield* sendOrganizationTransferCompletedEmail({
        initiatorEmail: accepted.initiatorEmail,
        initiatorStaysAsAdmin: accepted.initiatorStaysAsAdmin,
        organizationName: accepted.organization.name,
        recipientRole: "initiator",
        targetOwnerEmail: accepted.targetOwnerEmail,
        to: accepted.initiatorEmail,
      });
    }

    return accepted.organization;
  });
