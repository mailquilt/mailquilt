import { assert, describe, it } from "@effect/vitest";
import { BillingProvider, deploymentModeLayer } from "@repo/core";
import { ConfigProvider, Effect, Exit, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";

import {
  BillingProviderFromEnv,
  parseOptionalCreemBillingConfig,
} from "../src/billing.ts";

const FULL_CREEM_ENV = {
  CREEM_API_KEY: "creem_test_key_123",
  CREEM_PRODUCT_AGENCY_ANNUAL: "prod_agency_yr",
  CREEM_PRODUCT_AGENCY_MONTHLY: "prod_agency_mo",
  CREEM_PRODUCT_EXTRA_BURST_ANNUAL: "prod_extra_burst_yr",
  CREEM_PRODUCT_EXTRA_BURST_MONTHLY: "prod_extra_burst_mo",
  CREEM_PRODUCT_EXTRA_ORG_ANNUAL: "prod_extra_org_yr",
  CREEM_PRODUCT_EXTRA_ORG_MONTHLY: "prod_extra_org_mo",
  CREEM_PRODUCT_EXTRA_VOLUME_ANNUAL: "prod_extra_vol_yr",
  CREEM_PRODUCT_EXTRA_VOLUME_MONTHLY: "prod_extra_vol_mo",
  CREEM_PRODUCT_PRO_ANNUAL: "prod_pro_yr",
  CREEM_PRODUCT_PRO_MONTHLY: "prod_pro_mo",
  CREEM_PRODUCT_SCALE_ANNUAL: "prod_scale_yr",
  CREEM_PRODUCT_SCALE_MONTHLY: "prod_scale_mo",
  CREEM_PRODUCT_STARTER_ANNUAL: "prod_starter_yr",
  CREEM_PRODUCT_STARTER_MONTHLY: "prod_starter_mo",
  CREEM_WEBHOOK_SECRET: "whsec_test_123",
} as const;

const buildFromEnv = (env: Readonly<Record<string, string>>) =>
  Effect.gen(function* readProvider() {
    const provider = yield* BillingProvider;

    return provider.configured;
  }).pipe(
    Effect.provide(
      BillingProviderFromEnv.pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(deploymentModeLayer(true))
      )
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))
  );

describe("BillingProviderFromEnv startup validation", () => {
  it.effect(
    "provides BillingProviderUnconfigured when no CREEM_* variables are set",
    () =>
      Effect.gen(function* noneSet() {
        const configured = yield* buildFromEnv({});
        assert.isFalse(configured);

        const parsed = yield* parseOptionalCreemBillingConfig({
          agencyAnnual: undefined,
          agencyMonthly: undefined,
          apiKey: undefined,
          extraBurstAnnual: undefined,
          extraBurstMonthly: undefined,
          extraOrganizationAnnual: undefined,
          extraOrganizationMonthly: undefined,
          extraVolumeAnnual: undefined,
          extraVolumeMonthly: undefined,
          proAnnual: undefined,
          proMonthly: undefined,
          scaleAnnual: undefined,
          scaleMonthly: undefined,
          starterAnnual: undefined,
          starterMonthly: undefined,
          webhookSecret: undefined,
        });

        assert.isTrue(Option.isNone(parsed));
      })
  );

  it.effect(
    "provides a configured Creem BillingProvider when all required CREEM_* variables are set",
    () =>
      Effect.gen(function* allSet() {
        const configured = yield* buildFromEnv(FULL_CREEM_ENV);
        assert.isTrue(configured);
      })
  );

  it.effect(
    "stops startup when CREEM_* variables are partially configured or add-on pairs are incomplete",
    () =>
      Effect.gen(function* partialConfigFails() {
        const missingSecret = { ...FULL_CREEM_ENV };

        const { CREEM_WEBHOOK_SECRET: _secret, ...withoutSecret } =
          missingSecret;

        const { CREEM_PRODUCT_AGENCY_ANNUAL: _agencyYr, ...withoutAgencyYr } =
          FULL_CREEM_ENV;

        const {
          CREEM_PRODUCT_STARTER_MONTHLY: _starterMo,
          ...withoutStarterMo
        } = FULL_CREEM_ENV;

        const { CREEM_PRODUCT_EXTRA_ORG_ANNUAL: _extraOrgYr, ...halfExtraOrg } =
          FULL_CREEM_ENV;

        const {
          CREEM_PRODUCT_EXTRA_BURST_ANNUAL: _extraBurstYr,
          ...halfExtraBurst
        } = FULL_CREEM_ENV;

        const {
          CREEM_PRODUCT_EXTRA_VOLUME_MONTHLY: _extraVolMo,
          ...halfExtraVolume
        } = FULL_CREEM_ENV;

        const cases: readonly Readonly<Record<string, string>>[] = [
          { CREEM_API_KEY: "creem_test_only" },
          withoutSecret,
          withoutAgencyYr,
          withoutStarterMo,
          halfExtraOrg,
          halfExtraBurst,
          halfExtraVolume,
        ];

        for (const env of cases) {
          const exit = yield* Effect.exit(buildFromEnv(env));
          assert.isTrue(Exit.isFailure(exit));
        }
      })
  );
});
