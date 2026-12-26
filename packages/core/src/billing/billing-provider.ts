import type {
  BillingAccountId,
  BillingCheckoutSession,
  BillingInterval,
  BillingPortalSession,
  BillingProviderKind,
  BillingProviderUnavailable,
  Plan,
} from "@repo/domain";
import { BillingNotConfigured } from "@repo/domain";
import type { DateTime } from "effect";
import { Context, Effect, Layer } from "effect";

import type {
  InvalidBillingWebhookPayload,
  InvalidBillingWebhookSignature,
} from "./billing-errors.ts";

/** Parameters for creating a hosted Plan checkout session with the Merchant of Record. */
export interface CreateCheckoutSessionRequest {
  readonly billingAccountId: BillingAccountId;
  readonly billingInterval: BillingInterval;
  readonly customerEmail: string;
  readonly plan: Plan;
  readonly successUrl: string;
}

/** Parameters for updating an existing Merchant of Record subscription's Plan or add-ons. */
export interface UpdateSubscriptionRequest {
  readonly billingAccountId: BillingAccountId;
  readonly billingInterval: BillingInterval;
  readonly extraBurstBlocks: number;
  readonly extraOrganizations: number;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
  readonly providerSubscriptionId: string;
}

/** Vendor-neutral parsed Merchant of Record webhook event (ADR 0028). */
export type BillingWebhookEvent =
  | {
      readonly _tag: "checkout_completed";
      readonly billingAccountId: BillingAccountId | null;
      readonly billingInterval: BillingInterval | null;
      readonly eventId: string;
      readonly extraBurstBlocks: number | null;
      readonly extraOrganizations: number | null;
      readonly extraVolumeBlocks: number | null;
      readonly occurredAt: DateTime.Utc;
      readonly plan: Plan | null;
      readonly provider: BillingProviderKind;
      readonly providerCustomerId: string;
      readonly providerSubscriptionId: string;
    }
  | {
      readonly _tag: "subscription_active";
      readonly billingAccountId: BillingAccountId | null;
      readonly billingInterval: BillingInterval | null;
      readonly eventId: string;
      readonly extraBurstBlocks: number | null;
      readonly extraOrganizations: number | null;
      readonly extraVolumeBlocks: number | null;
      readonly occurredAt: DateTime.Utc;
      readonly plan: Plan | null;
      readonly provider: BillingProviderKind;
      readonly providerCustomerId: string;
      readonly providerSubscriptionId: string;
    }
  | {
      readonly _tag: "subscription_updated";
      readonly billingAccountId: BillingAccountId | null;
      readonly billingInterval: BillingInterval | null;
      readonly eventId: string;
      readonly extraBurstBlocks: number | null;
      readonly extraOrganizations: number | null;
      readonly extraVolumeBlocks: number | null;
      readonly occurredAt: DateTime.Utc;
      readonly plan: Plan | null;
      readonly provider: BillingProviderKind;
      readonly providerCustomerId: string;
      readonly providerSubscriptionId: string;
    }
  | {
      readonly _tag: "subscription_past_due";
      readonly billingAccountId: BillingAccountId | null;
      readonly eventId: string;
      readonly occurredAt: DateTime.Utc;
      readonly provider: BillingProviderKind;
      readonly providerCustomerId: string | null;
      readonly providerSubscriptionId: string | null;
    }
  | {
      readonly _tag: "subscription_canceled";
      readonly billingAccountId: BillingAccountId | null;
      readonly eventId: string;
      readonly occurredAt: DateTime.Utc;
      readonly provider: BillingProviderKind;
      readonly providerCustomerId: string | null;
      readonly providerSubscriptionId: string | null;
    }
  | {
      readonly _tag: "ignored";
      readonly eventId: string;
      readonly eventType: string;
      readonly occurredAt: DateTime.Utc;
      readonly provider: BillingProviderKind;
    };

/**
 * Vendor-neutral Merchant of Record billing port (ADR 0028).
 * Creem implements this port in `@repo/providers/creem`; keeping it behind a
 * port preserves Paddle as a drop-in fallback without changing core lifecycle
 * rules.
 */
export class BillingProvider extends Context.Service<
  BillingProvider,
  {
    readonly configured: boolean;
    readonly provider: BillingProviderKind;
    readonly createCheckoutSession: (
      input: CreateCheckoutSessionRequest
    ) => Effect.Effect<
      BillingCheckoutSession,
      BillingNotConfigured | BillingProviderUnavailable
    >;
    readonly createPortalSession: (input: {
      readonly providerCustomerId: string;
    }) => Effect.Effect<
      BillingPortalSession,
      BillingNotConfigured | BillingProviderUnavailable
    >;
    readonly updateSubscription: (
      input: UpdateSubscriptionRequest
    ) => Effect.Effect<void, BillingNotConfigured | BillingProviderUnavailable>;
    readonly verifyWebhookSignature: (
      rawBody: string,
      signatureHeader: string | undefined
    ) => Effect.Effect<
      void,
      BillingNotConfigured | InvalidBillingWebhookSignature
    >;
    readonly parseWebhookEvent: (
      rawBody: string
    ) => Effect.Effect<
      BillingWebhookEvent,
      BillingNotConfigured | InvalidBillingWebhookPayload
    >;
  }
>()("@repo/core/BillingProvider") {}

/** Default `BillingProvider` Layer when no Merchant of Record credentials are configured. */
export const BillingProviderUnconfigured = Layer.succeed(BillingProvider, {
  configured: false,
  createCheckoutSession: () => Effect.fail(new BillingNotConfigured()),
  createPortalSession: () => Effect.fail(new BillingNotConfigured()),
  parseWebhookEvent: () => Effect.fail(new BillingNotConfigured()),
  provider: "creem",
  updateSubscription: () => Effect.fail(new BillingNotConfigured()),
  verifyWebhookSignature: () => Effect.fail(new BillingNotConfigured()),
});
