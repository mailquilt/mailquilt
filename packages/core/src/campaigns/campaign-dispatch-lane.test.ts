import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import type { BillingStatus, Plan } from "@repo/domain";
import { Effect, Layer, Option } from "effect";

import { BillingAccounts } from "../billing/billing.ts";
import { deploymentModeLayer } from "../instance/deployment-mode.ts";
import {
  BillingCampaignDispatchLaneLive,
  campaignDispatchLaneForBilling,
  CampaignDispatchLaneResolver,
} from "./campaign-dispatch-lane.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

describe("campaign dispatch lane resolver", () => {
  it("routes hosted Scale active/past_due to scale and every other plan/status to standard", () => {
    const plans: readonly Plan[] = ["pro", "scale", "agency"];

    const statuses: readonly BillingStatus[] = [
      "trialing",
      "beta",
      "active",
      "past_due",
      "read_only",
    ];

    assert.strictEqual(
      campaignDispatchLaneForBilling(Option.none()),
      "standard"
    );

    for (const plan of plans) {
      for (const status of statuses) {
        const expected =
          plan === "scale" && (status === "active" || status === "past_due")
            ? "scale"
            : "standard";

        assert.strictEqual(
          campaignDispatchLaneForBilling(Option.some({ plan, status })),
          expected,
          `expected ${plan}/${status} to resolve to ${expected}`
        );
      }
    }
  });

  it.effect(
    "returns standard without querying BillingAccounts when MAILQUILT_HOSTED=false",
    () => {
      let lookups = 0;

      const billingAccounts = Layer.mock(BillingAccounts, {
        planStatusForOrganization: () => {
          lookups += 1;

          return Effect.succeed(
            Option.some({ plan: "scale" as const, status: "active" as const })
          );
        },
      });

      const layer = BillingCampaignDispatchLaneLive.pipe(
        Layer.provide(deploymentModeLayer(false)),
        Layer.provide(billingAccounts)
      );

      return Effect.gen(function* checkSelfHostedLane() {
        const resolver = yield* CampaignDispatchLaneResolver;
        const lane = yield* resolver.laneFor(ORG_ID);
        assert.strictEqual(lane, "standard");
        assert.strictEqual(lookups, 0);
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "resolves hosted Scale Billing Accounts to scale and Pro to standard",
    () => {
      const scaleLayer = BillingCampaignDispatchLaneLive.pipe(
        Layer.provide(deploymentModeLayer(true)),
        Layer.provide(
          Layer.mock(BillingAccounts, {
            planStatusForOrganization: () =>
              Effect.succeed(
                Option.some({
                  plan: "scale" as const,
                  status: "active" as const,
                })
              ),
          })
        )
      );

      const proLayer = BillingCampaignDispatchLaneLive.pipe(
        Layer.provide(deploymentModeLayer(true)),
        Layer.provide(
          Layer.mock(BillingAccounts, {
            planStatusForOrganization: () =>
              Effect.succeed(
                Option.some({
                  plan: "pro" as const,
                  status: "active" as const,
                })
              ),
          })
        )
      );

      const resolveLane = Effect.gen(function* lookupLane() {
        const resolver = yield* CampaignDispatchLaneResolver;

        return yield* resolver.laneFor(ORG_ID);
      });

      return Effect.gen(function* checkHostedLanes() {
        const scaleLane = yield* resolveLane.pipe(Effect.provide(scaleLayer));
        const proLane = yield* resolveLane.pipe(Effect.provide(proLayer));

        assert.strictEqual(scaleLane, "scale");
        assert.strictEqual(proLane, "standard");
      });
    }
  );
});
