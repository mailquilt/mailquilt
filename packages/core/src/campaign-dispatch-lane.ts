import type { OrganizationId } from "@repo/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";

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
 * Defaults to `"standard"` on self-hosted installs and until Billing Accounts
 * (#501) wire hosted Scale Plans into this resolver.
 */
export class CampaignDispatchLaneResolver extends Context.Service<
  CampaignDispatchLaneResolver,
  {
    readonly laneFor: (
      organizationId: OrganizationId
    ) => Effect.Effect<CampaignDispatchLane>;
  }
>()("@repo/core/CampaignDispatchLaneResolver") {}

/** Default resolver routing every Organization to the standard `send-campaign` lane. */
export const DefaultCampaignDispatchLaneLive = Layer.succeed(
  CampaignDispatchLaneResolver,
  {
    laneFor: () => Effect.succeed("standard" as const),
  }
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
