import { BillingProviderUnconfigured } from "@repo/core";
import { creemBillingProviderLayer } from "@repo/providers/creem";
import type { CreemBillingConfig } from "@repo/providers/creem";
import { Config, Effect, Layer, Option, Redacted } from "effect";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/** Raw environment inputs parsed by `parseOptionalCreemBillingConfig`. */
export interface CreemBillingEnv {
  readonly agencyAnnual: string | undefined;
  readonly agencyMonthly: string | undefined;
  readonly apiKey: string | undefined;
  readonly extraBurstAnnual: string | undefined;
  readonly extraBurstMonthly: string | undefined;
  readonly extraOrganizationAnnual: string | undefined;
  readonly extraOrganizationMonthly: string | undefined;
  readonly extraVolumeAnnual: string | undefined;
  readonly extraVolumeMonthly: string | undefined;
  readonly proAnnual: string | undefined;
  readonly proMonthly: string | undefined;
  readonly scaleAnnual: string | undefined;
  readonly scaleMonthly: string | undefined;
  readonly starterAnnual: string | undefined;
  readonly starterMonthly: string | undefined;
  readonly webhookSecret: string | undefined;
}

const trimOptional = (value: string | undefined) => {
  const trimmed = value?.trim() ?? "";

  return trimmed === "" ? undefined : trimmed;
};

interface AddOnPair {
  readonly annual: string | undefined;
  readonly annualName: string;
  readonly monthly: string | undefined;
  readonly monthlyName: string;
}

const findPartialAddOnError = (pairs: readonly AddOnPair[]) => {
  for (const pair of pairs) {
    if ((pair.monthly === undefined) !== (pair.annual === undefined)) {
      return `Set both ${pair.monthlyName} and ${pair.annualName}, or neither.`;
    }
  }

  return null;
};

/**
 * Validates optional Creem billing environment variables (`CREEM_*`).
 * Returns `Option.none()` when none are set, or dies on startup if only a
 * subset of required credentials/plan product IDs or half of an add-on pair is set.
 */
export const parseOptionalCreemBillingConfig = (env: CreemBillingEnv) => {
  const required = [
    ["CREEM_API_KEY", trimOptional(env.apiKey)],
    ["CREEM_WEBHOOK_SECRET", trimOptional(env.webhookSecret)],
    ["CREEM_PRODUCT_STARTER_MONTHLY", trimOptional(env.starterMonthly)],
    ["CREEM_PRODUCT_STARTER_ANNUAL", trimOptional(env.starterAnnual)],
    ["CREEM_PRODUCT_PRO_MONTHLY", trimOptional(env.proMonthly)],
    ["CREEM_PRODUCT_PRO_ANNUAL", trimOptional(env.proAnnual)],
    ["CREEM_PRODUCT_SCALE_MONTHLY", trimOptional(env.scaleMonthly)],
    ["CREEM_PRODUCT_SCALE_ANNUAL", trimOptional(env.scaleAnnual)],
    ["CREEM_PRODUCT_AGENCY_MONTHLY", trimOptional(env.agencyMonthly)],
    ["CREEM_PRODUCT_AGENCY_ANNUAL", trimOptional(env.agencyAnnual)],
  ] as const;

  const extraOrgMonthly = trimOptional(env.extraOrganizationMonthly);
  const extraOrgAnnual = trimOptional(env.extraOrganizationAnnual);
  const extraBurstMonthly = trimOptional(env.extraBurstMonthly);
  const extraBurstAnnual = trimOptional(env.extraBurstAnnual);
  const extraVolumeMonthly = trimOptional(env.extraVolumeMonthly);
  const extraVolumeAnnual = trimOptional(env.extraVolumeAnnual);

  const addOnPairs: readonly AddOnPair[] = [
    {
      annual: extraOrgAnnual,
      annualName: "CREEM_PRODUCT_EXTRA_ORG_ANNUAL",
      monthly: extraOrgMonthly,
      monthlyName: "CREEM_PRODUCT_EXTRA_ORG_MONTHLY",
    },
    {
      annual: extraBurstAnnual,
      annualName: "CREEM_PRODUCT_EXTRA_BURST_ANNUAL",
      monthly: extraBurstMonthly,
      monthlyName: "CREEM_PRODUCT_EXTRA_BURST_MONTHLY",
    },
    {
      annual: extraVolumeAnnual,
      annualName: "CREEM_PRODUCT_EXTRA_VOLUME_ANNUAL",
      monthly: extraVolumeMonthly,
      monthlyName: "CREEM_PRODUCT_EXTRA_VOLUME_MONTHLY",
    },
  ];

  const anySet =
    required.some(([, value]) => value !== undefined) ||
    addOnPairs.some(
      (pair) => pair.monthly !== undefined || pair.annual !== undefined
    );

  if (!anySet) {
    return Effect.succeed(Option.none<CreemBillingConfig>());
  }

  const missing = required.flatMap(([name, value]) =>
    value === undefined ? [name] : []
  );

  if (missing.length > 0) {
    return Effect.die(
      new Error(
        `Creem billing is partially configured; missing ${missing.join(", ")}. Set all required CREEM_* variables or none.`
      )
    );
  }

  const partialAddOnError = findPartialAddOnError(addOnPairs);

  if (partialAddOnError !== null) {
    return Effect.die(new Error(partialAddOnError));
  }

  return Effect.succeed(
    Option.some({
      addOns: {
        extraBurstAnnual,
        extraBurstMonthly,
        extraOrganizationAnnual: extraOrgAnnual,
        extraOrganizationMonthly: extraOrgMonthly,
        extraVolumeAnnual,
        extraVolumeMonthly,
      },
      apiKey: Redacted.make(required[0][1] ?? ""),
      products: {
        agencyAnnual: required[9][1] ?? "",
        agencyMonthly: required[8][1] ?? "",
        proAnnual: required[5][1] ?? "",
        proMonthly: required[4][1] ?? "",
        scaleAnnual: required[7][1] ?? "",
        scaleMonthly: required[6][1] ?? "",
        starterAnnual: required[3][1] ?? "",
        starterMonthly: required[2][1] ?? "",
      },
      webhookSecret: Redacted.make(required[1][1] ?? ""),
    } satisfies CreemBillingConfig)
  );
};

/**
 * Builds `BillingProvider` from `CREEM_*` environment variables. When none are
 * set, provides `BillingProviderUnconfigured`; when partially set, stops
 * startup cleanly before migrations or HTTP serving begin.
 */
export const BillingProviderFromEnv = Layer.unwrap(
  Effect.gen(function* billingProviderFromEnv() {
    const apiKey = yield* Config.option(Config.Redacted("CREEM_API_KEY")).pipe(
      Effect.orDie
    );

    const webhookSecret = yield* Config.option(
      Config.Redacted("CREEM_WEBHOOK_SECRET")
    ).pipe(Effect.orDie);

    const starterMonthly = yield* Config.option(
      Config.String("CREEM_PRODUCT_STARTER_MONTHLY")
    ).pipe(Effect.orDie);

    const starterAnnual = yield* Config.option(
      Config.String("CREEM_PRODUCT_STARTER_ANNUAL")
    ).pipe(Effect.orDie);

    const proMonthly = yield* Config.option(
      Config.String("CREEM_PRODUCT_PRO_MONTHLY")
    ).pipe(Effect.orDie);

    const proAnnual = yield* Config.option(
      Config.String("CREEM_PRODUCT_PRO_ANNUAL")
    ).pipe(Effect.orDie);

    const scaleMonthly = yield* Config.option(
      Config.String("CREEM_PRODUCT_SCALE_MONTHLY")
    ).pipe(Effect.orDie);

    const scaleAnnual = yield* Config.option(
      Config.String("CREEM_PRODUCT_SCALE_ANNUAL")
    ).pipe(Effect.orDie);

    const agencyMonthly = yield* Config.option(
      Config.String("CREEM_PRODUCT_AGENCY_MONTHLY")
    ).pipe(Effect.orDie);

    const agencyAnnual = yield* Config.option(
      Config.String("CREEM_PRODUCT_AGENCY_ANNUAL")
    ).pipe(Effect.orDie);

    const extraOrganizationMonthly = yield* Config.option(
      Config.String("CREEM_PRODUCT_EXTRA_ORG_MONTHLY")
    ).pipe(Effect.orDie);

    const extraOrganizationAnnual = yield* Config.option(
      Config.String("CREEM_PRODUCT_EXTRA_ORG_ANNUAL")
    ).pipe(Effect.orDie);

    const extraBurstMonthly = yield* Config.option(
      Config.String("CREEM_PRODUCT_EXTRA_BURST_MONTHLY")
    ).pipe(Effect.orDie);

    const extraBurstAnnual = yield* Config.option(
      Config.String("CREEM_PRODUCT_EXTRA_BURST_ANNUAL")
    ).pipe(Effect.orDie);

    const extraVolumeMonthly = yield* Config.option(
      Config.String("CREEM_PRODUCT_EXTRA_VOLUME_MONTHLY")
    ).pipe(Effect.orDie);

    const extraVolumeAnnual = yield* Config.option(
      Config.String("CREEM_PRODUCT_EXTRA_VOLUME_ANNUAL")
    ).pipe(Effect.orDie);

    const parsed = yield* parseOptionalCreemBillingConfig({
      agencyAnnual: Option.getOrUndefined(agencyAnnual),
      agencyMonthly: Option.getOrUndefined(agencyMonthly),
      apiKey: apiKey.pipe(Option.map(Redacted.value), Option.getOrUndefined),
      extraBurstAnnual: Option.getOrUndefined(extraBurstAnnual),
      extraBurstMonthly: Option.getOrUndefined(extraBurstMonthly),
      extraOrganizationAnnual: Option.getOrUndefined(extraOrganizationAnnual),
      extraOrganizationMonthly: Option.getOrUndefined(extraOrganizationMonthly),
      extraVolumeAnnual: Option.getOrUndefined(extraVolumeAnnual),
      extraVolumeMonthly: Option.getOrUndefined(extraVolumeMonthly),
      proAnnual: Option.getOrUndefined(proAnnual),
      proMonthly: Option.getOrUndefined(proMonthly),
      scaleAnnual: Option.getOrUndefined(scaleAnnual),
      scaleMonthly: Option.getOrUndefined(scaleMonthly),
      starterAnnual: Option.getOrUndefined(starterAnnual),
      starterMonthly: Option.getOrUndefined(starterMonthly),
      webhookSecret: webhookSecret.pipe(
        Option.map(Redacted.value),
        Option.getOrUndefined
      ),
    });

    return Option.match(parsed, {
      onNone: () => BillingProviderUnconfigured,
      onSome: (config) =>
        creemBillingProviderLayer(config).pipe(
          Layer.provide(OutboundGuardFromEnv)
        ),
    });
  })
);
