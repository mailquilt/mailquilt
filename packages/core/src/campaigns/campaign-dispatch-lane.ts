import type { OrganizationId } from "@repo/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { BillingAccounts } from "../billing/billing.ts";
import type { BillingPlanStatus } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";

/**
 * Campaign dispatch queue lane (ADR 0027):
 * - `"scale"` routes Campaign dispatch onto `send-campaign-scale` (hosted Scale Plans).
 * - `"standard"` routes Campaign dispatch onto `send-campaign` (Pro, Agency, and self-hosted).
 */
export const CampaignDispatchLaneSchema = Schema.Literals([
  "standard",
  "scale",
]);

export type CampaignDispatchLane = typeof CampaignDispatchLaneSchema.Type;

/**
 * Port: selects the Campaign dispatch queue lane for an Organization (ADR 0027).
 */
export class CampaignDispatchLaneResolver extends Context.Service<
  CampaignDispatchLaneResolver,
  {
    readonly laneFor: (
      organizationId: OrganizationId
    ) => Effect.Effect<CampaignDispatchLane>;
  }
>()("@repo/core/CampaignDispatchLaneResolver") {}

/**
 * Pure lane selection for a hosted Organization's Billing Account (ADR 0027,
 * ADR 0028):
 * - Hosted `scale` Plans in `active` or `past_due` (7-day grace window with
 *   sending preserved) route to `"scale"` (`send-campaign-scale`).
 * - `pro`, `agency`, `trialing`, `beta`, `read_only`, and unlinked Organizations
 *   route to `"standard"` (`send-campaign`).
 */
export const campaignDispatchLaneForBilling = (
  billing: Option.Option<BillingPlanStatus>
) =>
  Option.match(billing, {
    onNone: () => "standard" as const,
    onSome: ({ plan, status }) =>
      plan === "scale" && (status === "active" || status === "past_due")
        ? ("scale" as const)
        : ("standard" as const),
  });

/**
 * Resolves each Organization's Campaign dispatch lane from its hosted Billing
 * Account (ADR 0027, ADR 0028). Completely inert on self-hosted installs
 * (`MAILQUILT_HOSTED=false`), returning `"standard"` without touching the
 * database.
 */
export const BillingCampaignDispatchLaneLive = Layer.effect(
  CampaignDispatchLaneResolver,
  Effect.gen(function* billingCampaignDispatchLane() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return {
        laneFor: () => Effect.succeed("standard" as const),
      };
    }

    const billingAccounts = yield* BillingAccounts;

    return {
      laneFor: (organizationId: OrganizationId) =>
        billingAccounts
          .planStatusForOrganization(organizationId)
          .pipe(Effect.map(campaignDispatchLaneForBilling)),
    };
  })
);

/**
 * Resolves an Organization's Campaign dispatch lane from
 * `CampaignDispatchLaneResolver`, falling back to `fallback` (or `"standard"`)
 * when no resolver is provided.
 */
export const resolveCampaignDispatchLane = (
  organizationId: OrganizationId,
  fallback: CampaignDispatchLane = "standard"
) =>
  Effect.serviceOption(CampaignDispatchLaneResolver).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(fallback),
        onSome: (resolver) => resolver.laneFor(organizationId),
      })
    )
  );
