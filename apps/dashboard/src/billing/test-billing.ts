import {
  BillingAccount,
  BillingAccountIdSchema,
  Organization,
  OrganizationBillingUsage,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Deferred, Effect, Exit } from "effect";

import { BOLT } from "../organizations/test-organizations.tsx";

/** Signed-in test user matching the default billing account owner. */
export const TEST_BILLING_USER = {
  email: "ada@example.com",
  id: "usr_01jq8m4k9v2x7m3n5p8q1r2s3t",
  instanceAdmin: false,
  name: "Ada",
} as const;

/** Default billing endpoint matcher for `BOLT`. */
export const BILLING_URL = `*/api/organizations/${BOLT.id}/billing`;

/** Instance status payload helper for hosted vs self-hosted billing tests. */
export const billingInstanceStatus = (hosted: boolean) => ({
  hosted,
  imageUploadsEnabled: false,
  magicLinkEnabled: hosted,
  publicPagesOrigin: null,
  setUp: true,
  signUp: hosted ? "open" : "invite-only",
  socialProviders: { github: false, google: false },
  telemetryEnvDisabled: false,
  securityLogRetentionDays: 365,
  trackingCnameTarget: null,
  authCaptchaProvider: "none",
  hcaptchaSiteKey: null,
  turnstileSiteKey: null,
});

/** Organization fixtures for owner, admin, and member billing views. */
export const OWNER_ORG = new Organization({
  ...BOLT,
  id: OrganizationIdSchema.make(BOLT.id),
});

export const ADMIN_ORG = new Organization({
  ...BOLT,
  id: OrganizationIdSchema.make(BOLT.id),
  role: "admin",
});

export const MEMBER_ORG = new Organization({
  ...BOLT,
  id: OrganizationIdSchema.make(BOLT.id),
  role: "member",
});

/** Encoded JSON shape for a `BillingAccount` API response. */
export type BillingAccountJson = {
  readonly [
    K in keyof typeof BillingAccount.Encoded
  ]: (typeof BillingAccount.Encoded)[K] extends infer V
    ? V extends DateTime.Utc
      ? string
      : V
    : never;
};

/** Encoded JSON shape for an `OrganizationBillingUsage` API response. */
export type BillingUsageJson = {
  readonly [
    K in keyof typeof OrganizationBillingUsage.Encoded
  ]: (typeof OrganizationBillingUsage.Encoded)[K] extends infer V
    ? V extends DateTime.Utc
      ? string
      : V extends DateTime.Utc | null
        ? string | null
        : V
    : never;
};

/** Base encoded Pro active `BillingAccount` JSON fixture. */
export const BASE_BILLING_ACCOUNT_JSON: BillingAccountJson = {
  betaMonthlyLimit: null,
  billingInterval: "monthly",
  createdAt: "2026-12-01T00:00:00.000Z",
  deleteAfter: null,
  extraBurstBlocks: 0,
  extraOrganizations: 0,
  extraVolumeBlocks: 0,
  firstSendAt: null,
  graceEndsAt: null,
  hasProviderCustomer: true,
  hasProviderSubscription: true,
  highVolumeVerificationRequestedAt: null,
  highVolumeVerifiedAt: null,
  id: "bac_01jq8m4k9v2x7m3n5p8q1r2s3t",
  isBillingAccountOwner: true,
  monthlySendLimit: 1_000_000,
  organizationCount: 1,
  organizationLimit: 2,
  organizationReadOnly: false,
  ownerUserId: "usr_01jq8m4k9v2x7m3n5p8q1r2s3t",
  perOrganizationMonthlySendLimit: null,
  plan: "pro",
  provider: "creem",
  readOnlySince: null,
  status: "active",
  trialEndsAt: null,
  trialExtendedAt: null,
  updatedAt: "2026-12-15T00:00:00.000Z",
};

/** Base encoded `OrganizationBillingUsage` JSON fixture (840k / 1M). */
export const BASE_BILLING_USAGE_JSON: BillingUsageJson = {
  alert80SentAt: null,
  alert100SentAt: null,
  combinedAllowance: null,
  combinedSentCount: null,
  combinedSoftBufferLimit: null,
  highVolumeVerificationRequestedAt: null,
  monthlyAllowance: 1_000_000,
  organizationBreakdown: null,
  periodEnd: "2027-01-01T00:00:00.000Z",
  periodStart: "2026-12-01T00:00:00.000Z",
  sentCount: 840_000,
  softBufferLimit: 1_100_000,
};

/** Builds an `/api/organizations/:id/billing` JSON response payload. */
export const billingPayload = (
  accountOverrides: Partial<BillingAccountJson> = {},
  extra: {
    readonly billingConfigured?: boolean;
    readonly hosted?: boolean;
    readonly usage?: BillingUsageJson | null;
  } = {}
) => ({
  billingAccount: { ...BASE_BILLING_ACCOUNT_JSON, ...accountOverrides },
  billingConfigured: extra.billingConfigured ?? true,
  hosted: extra.hosted ?? true,
  usage: extra.usage ?? null,
});

/** Builds a decoded `BillingAccount` domain instance for pure unit tests. */
export const buildBillingAccount = (
  overrides: Partial<ConstructorParameters<typeof BillingAccount>[0]> = {}
) =>
  new BillingAccount({
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    hasProviderCustomer: true,
    hasProviderSubscription: true,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: BillingAccountIdSchema.make("bac_01jq8m4k9v2x7m3n5p8q1r2s3t"),
    isBillingAccountOwner: true,
    monthlySendLimit: 1_000_000,
    organizationCount: 1,
    organizationLimit: 2,
    organizationReadOnly: false,
    ownerUserId: UserIdSchema.make("usr_01jq8m4k9v2x7m3n5p8q1r2s3t"),
    perOrganizationMonthlySendLimit: null,
    plan: "pro",
    provider: "creem",
    readOnlySince: null,
    status: "active",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-15T00:00:00.000Z"),
    ...overrides,
  });

/** Builds a decoded `OrganizationBillingUsage` domain instance for pure unit tests. */
export const buildBillingUsage = (
  overrides: Partial<
    ConstructorParameters<typeof OrganizationBillingUsage>[0]
  > = {}
) =>
  new OrganizationBillingUsage({
    alert80SentAt: null,
    alert100SentAt: null,
    combinedAllowance: null,
    combinedSentCount: null,
    combinedSoftBufferLimit: null,
    highVolumeVerificationRequestedAt: null,
    monthlyAllowance: 1_000_000,
    organizationBreakdown: null,
    periodEnd: DateTime.makeUnsafe("2027-01-01T00:00:00.000Z"),
    periodStart: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
    sentCount: 840_000,
    softBufferLimit: 1_100_000,
    ...overrides,
  });

/** Deferred promise signal for coordinating MSW requests in billing tests. */
export const makeBillingSignal = <T>() => {
  const deferred = Deferred.makeUnsafe<T>();

  return {
    promise: Effect.runPromise(Deferred.await(deferred)),
    resolve: (value: T) => {
      Deferred.doneUnsafe(deferred, Exit.succeed(value));
    },
  };
};
