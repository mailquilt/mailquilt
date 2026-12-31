import {
  calculateCompareSliderState,
  getCompareSliderSpec,
} from "../compare/calculator.ts";
import {
  PRICING,
  PROVIDER_RATES,
  estimateTypicalPlatformMonthly,
} from "../facts.ts";

export const COST_PROVIDER_KEYS = [
  "ses",
  "lettermint",
  "postmark",
  "mailgun",
  "sendgrid",
  "smtp",
] as const;

export type CostProviderKey = (typeof COST_PROVIDER_KEYS)[number];

export interface CostProviderMeta {
  readonly billedBy: string;
  readonly id: CostProviderKey;
  readonly name: string;
  readonly ratePerThousand: number | null;
  readonly shortNote: string;
}

export const COST_PROVIDERS: readonly CostProviderMeta[] = [
  {
    billedBy: "paid directly to AWS",
    id: "ses",
    name: "Amazon SES",
    ratePerThousand: PROVIDER_RATES.ses.ratePerThousand,
    shortNote: "$0.10 per 1,000",
  },
  {
    billedBy: "billed directly by Lettermint",
    id: "lettermint",
    name: "Lettermint",
    ratePerThousand: null,
    shortNote: "EU-based",
  },
  {
    billedBy: "billed directly by Postmark",
    id: "postmark",
    name: "Postmark",
    ratePerThousand: null,
    shortNote: "No sandbox",
  },
  {
    billedBy: "billed directly by Mailgun",
    id: "mailgun",
    name: "Mailgun",
    ratePerThousand: null,
    shortNote: "By plan",
  },
  {
    billedBy: "billed directly by SendGrid",
    id: "sendgrid",
    name: "SendGrid",
    ratePerThousand: null,
    shortNote: "By plan",
  },
  {
    billedBy: "billed by your SMTP relay",
    id: "smtp",
    name: "SMTP relay",
    ratePerThousand: null,
    shortNote: "Custom rate",
  },
];

export const SUBSCRIBERS_SLIDER = {
  defaultValue: 50_000,
  max: 250_000,
  min: 1000,
  step: 1000,
} as const;

export const FREQUENCY_OPTIONS = [1, 2, 4, 8, 12] as const;
export const WORKSPACE_OPTIONS = [1, 3, 5, 10, 20] as const;

export interface PlanSelection {
  readonly baseMonthly: number;
  readonly capacityLabel: string;
  readonly extraBurstBlocks: number;
  readonly extraCapacityBlocks: number;
  readonly extraOrgs: number;
  readonly extraOrgsMonthly: number;
  readonly name: string;
  readonly tier: "agency" | "pro" | "scale" | "starter";
  readonly totalMonthly: number;
  readonly volumeAddOnMonthly: number;
}

export interface ComparisonRow {
  readonly detail: string;
  readonly highlight: "cloud" | "none" | "selfhost";
  readonly href: string;
  readonly name: string;
  readonly outOfRange: boolean;
  readonly priceDisplay: string;
  readonly sortMonthly: number | null;
}

export interface EmailCostBreakdown {
  readonly annualSavingsVsTypical: number;
  readonly cloudTotal: number | null;
  readonly cloudTotalFormatted: string;
  readonly comparisons: readonly ComparisonRow[];
  readonly emailsPerSubPerMonth: number;
  readonly monthlyEmails: number;
  readonly plan: PlanSelection;
  readonly provider: CostProviderMeta;
  readonly providerCost: number | null;
  readonly providerCostFormatted: string;
  readonly providerSub: string;
  readonly selfHostedTotalFormatted: string;
  readonly smallListNote: string | null;
  readonly subscribers: number;
  readonly typicalBenchmarkMonthly: number;
  readonly workspaces: number;
}

const formatUsd = (amount: number) =>
  `$${amount.toLocaleString("en-US", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  })}`;

const countAgencyVolumeAddOns = (monthlyEmails: number) => {
  if (monthlyEmails <= PRICING.agencyMaxMonthlyEmails) {
    return {
      extraBurstBlocks: 0,
      extraCapacityBlocks: 0,
      volumeAddOnMonthly: 0,
    };
  }

  const excess = monthlyEmails - PRICING.agencyMaxMonthlyEmails;
  let extraCapacityBlocks = Math.floor(excess / PRICING.scaleExtraBlockEmails);
  const remainder = excess % PRICING.scaleExtraBlockEmails;

  if (remainder === 0) {
    return {
      extraBurstBlocks: 0,
      extraCapacityBlocks,
      volumeAddOnMonthly: extraCapacityBlocks * PRICING.scaleExtraBlockMonthly,
    };
  }

  const burstCount = Math.ceil(remainder / PRICING.extraBurstEmails);

  if (
    burstCount * PRICING.extraBurstMonthly >=
    PRICING.scaleExtraBlockMonthly
  ) {
    extraCapacityBlocks += 1;

    return {
      extraBurstBlocks: 0,
      extraCapacityBlocks,
      volumeAddOnMonthly: extraCapacityBlocks * PRICING.scaleExtraBlockMonthly,
    };
  }

  return {
    extraBurstBlocks: burstCount,
    extraCapacityBlocks,
    volumeAddOnMonthly:
      extraCapacityBlocks * PRICING.scaleExtraBlockMonthly +
      burstCount * PRICING.extraBurstMonthly,
  };
};

const formatCompactCapacity = (emails: number) => {
  if (emails >= 1_000_000) {
    const millions = (emails / 1_000_000).toFixed(1).replace(/\.0$/u, "");

    return `up to ${millions}M emails`;
  }

  return `up to ${emails.toLocaleString("en-US")} emails`;
};

/** Select the cheapest Mailquilt Cloud plan fitting both monthly email volume and workspace count. */
export const pickCheapestMailquiltPlan = (
  monthlyEmails: number,
  workspaces: number
) => {
  const safeEmails = Math.max(0, monthlyEmails);
  const safeOrgs = Math.max(1, workspaces);
  const candidates: PlanSelection[] = [];

  if (
    safeOrgs <= PRICING.starterIncludedOrgs &&
    safeEmails <= PRICING.starterMaxMonthlyEmails
  ) {
    candidates.push({
      baseMonthly: PRICING.starterMonthly,
      capacityLabel: formatCompactCapacity(PRICING.starterMaxMonthlyEmails),
      extraBurstBlocks: 0,
      extraCapacityBlocks: 0,
      extraOrgs: 0,
      extraOrgsMonthly: 0,
      name: "Mailquilt Starter",
      tier: "starter",
      totalMonthly: PRICING.starterMonthly,
      volumeAddOnMonthly: 0,
    });
  }

  if (safeEmails <= 10_000_000) {
    const extraOrgs = Math.max(0, safeOrgs - PRICING.proIncludedOrgs);
    const extraOrgsMonthly = extraOrgs * PRICING.extraOrgMonthly;

    const extraBurstBlocks =
      safeEmails > PRICING.proMaxMonthlyEmails
        ? Math.ceil(
            (safeEmails - PRICING.proMaxMonthlyEmails) /
              PRICING.extraBurstEmails
          )
        : 0;

    const volumeAddOnMonthly = extraBurstBlocks * PRICING.extraBurstMonthly;

    const totalCap =
      PRICING.proMaxMonthlyEmails + extraBurstBlocks * PRICING.extraBurstEmails;

    candidates.push({
      baseMonthly: PRICING.proMonthly,
      capacityLabel: formatCompactCapacity(totalCap),
      extraBurstBlocks,
      extraCapacityBlocks: 0,
      extraOrgs,
      extraOrgsMonthly,
      name: "Mailquilt Pro",
      tier: "pro",
      totalMonthly: PRICING.proMonthly + extraOrgsMonthly + volumeAddOnMonthly,
      volumeAddOnMonthly,
    });
  }

  const agencyExtraOrgs = Math.max(0, safeOrgs - PRICING.agencyIncludedOrgs);

  const agencyExtraOrgsMonthly =
    agencyExtraOrgs * PRICING.agencyExtraOrgMonthly;

  const agencyAddOns = countAgencyVolumeAddOns(safeEmails);

  const agencyCap =
    PRICING.agencyMaxMonthlyEmails +
    agencyAddOns.extraCapacityBlocks * PRICING.scaleExtraBlockEmails +
    agencyAddOns.extraBurstBlocks * PRICING.extraBurstEmails;

  candidates.push({
    baseMonthly: PRICING.agencyMonthly,
    capacityLabel: formatCompactCapacity(agencyCap),
    extraBurstBlocks: agencyAddOns.extraBurstBlocks,
    extraCapacityBlocks: agencyAddOns.extraCapacityBlocks,
    extraOrgs: agencyExtraOrgs,
    extraOrgsMonthly: agencyExtraOrgsMonthly,
    name: "Mailquilt Agency",
    tier: "agency",
    totalMonthly:
      PRICING.agencyMonthly +
      agencyExtraOrgsMonthly +
      agencyAddOns.volumeAddOnMonthly,
    volumeAddOnMonthly: agencyAddOns.volumeAddOnMonthly,
  });

  const scaleExtraOrgs = Math.max(0, safeOrgs - PRICING.scaleIncludedOrgs);
  const scaleExtraOrgsMonthly = scaleExtraOrgs * PRICING.extraOrgMonthly;

  const scaleExtraBlocks =
    safeEmails > PRICING.scaleMaxMonthlyEmails
      ? Math.ceil(
          (safeEmails - PRICING.scaleMaxMonthlyEmails) /
            PRICING.scaleExtraBlockEmails
        )
      : 0;

  const scaleVolumeAddOn = scaleExtraBlocks * PRICING.scaleExtraBlockMonthly;

  const scaleCap =
    PRICING.scaleMaxMonthlyEmails +
    scaleExtraBlocks * PRICING.scaleExtraBlockEmails;

  candidates.push({
    baseMonthly: PRICING.scaleMonthly,
    capacityLabel: formatCompactCapacity(scaleCap),
    extraBurstBlocks: 0,
    extraCapacityBlocks: scaleExtraBlocks,
    extraOrgs: scaleExtraOrgs,
    extraOrgsMonthly: scaleExtraOrgsMonthly,
    name: "Mailquilt Scale",
    tier: "scale",
    totalMonthly:
      PRICING.scaleMonthly + scaleExtraOrgsMonthly + scaleVolumeAddOn,
    volumeAddOnMonthly: scaleVolumeAddOn,
  });

  const sorted = candidates.toSorted(
    (a, b) =>
      a.totalMonthly - b.totalMonthly ||
      a.volumeAddOnMonthly +
        a.extraOrgsMonthly -
        (b.volumeAddOnMonthly + b.extraOrgsMonthly)
  );

  const [cheapest] = sorted;

  if (!cheapest) {
    return {
      baseMonthly: PRICING.scaleMonthly,
      capacityLabel: formatCompactCapacity(PRICING.scaleMaxMonthlyEmails),
      extraBurstBlocks: 0,
      extraCapacityBlocks: 0,
      extraOrgs: 0,
      extraOrgsMonthly: 0,
      name: "Mailquilt Scale",
      tier: "scale",
      totalMonthly: PRICING.scaleMonthly,
      volumeAddOnMonthly: 0,
    };
  }

  return cheapest;
};

const parseApproxDollars = (priceDisplay: string) => {
  const digits = priceDisplay.replaceAll(/[^0-9.]/gu, "");
  const parsed = Number(digits);

  return Number.isFinite(parsed) && digits.length > 0 ? parsed : null;
};

const COMPETITOR_ROWS: readonly {
  readonly name: string;
  readonly slug: "brevo" | "kit" | "klaviyo" | "loops" | "mailchimp";
}[] = [
  { name: "Loops", slug: "loops" },
  { name: "Kit", slug: "kit" },
  { name: "Mailchimp", slug: "mailchimp" },
  { name: "Brevo", slug: "brevo" },
  { name: "Klaviyo", slug: "klaviyo" },
];

const buildCompetitorRow = (
  entry: (typeof COMPETITOR_ROWS)[number],
  subscribers: number,
  monthlyEmails: number
) => {
  const spec = getCompareSliderSpec(entry.slug);

  if (!spec) {
    return {
      detail: "See comparison page",
      highlight: "none",
      href: `/compare/${entry.slug}`,
      name: entry.name,
      outOfRange: true,
      priceDisplay: "Custom",
      sortMonthly: null,
    } satisfies ComparisonRow;
  }

  const metricValue = spec.mode === "emails" ? monthlyEmails : subscribers;
  const state = calculateCompareSliderState(entry.slug, metricValue);

  if (!state) {
    return {
      detail: "See comparison page",
      highlight: "none",
      href: `/compare/${entry.slug}`,
      name: entry.name,
      outOfRange: true,
      priceDisplay: "Custom",
      sortMonthly: null,
    } satisfies ComparisonRow;
  }

  const parsed = parseApproxDollars(state.otherPriceDisplay);

  if (metricValue < spec.min) {
    if (state.altWins && parsed === 0) {
      return {
        detail: state.otherSub,
        highlight: "none",
        href: `/compare/${entry.slug}`,
        name: entry.name,
        outOfRange: false,
        priceDisplay: state.otherPriceDisplay,
        sortMonthly: 0,
      } satisfies ComparisonRow;
    }

    return {
      detail: `Below ${spec.minLabel} comparison tier; see free or starter plan`,
      highlight: "none",
      href: `/compare/${entry.slug}`,
      name: entry.name,
      outOfRange: true,
      priceDisplay: "Free / starter",
      sortMonthly: 0,
    } satisfies ComparisonRow;
  }

  const outOfRange = metricValue > spec.max;

  if (outOfRange) {
    return {
      detail: `Exceeds ${spec.maxLabel} published tier`,
      highlight: "none",
      href: `/compare/${entry.slug}`,
      name: entry.name,
      outOfRange: true,
      priceDisplay: `${state.otherPriceDisplay}+`,
      sortMonthly: parsed === null ? null : parsed + 1,
    } satisfies ComparisonRow;
  }

  return {
    detail: state.otherSub,
    highlight: "none",
    href: `/compare/${entry.slug}`,
    name: entry.name,
    outOfRange: false,
    priceDisplay: state.otherPriceDisplay,
    sortMonthly: parsed,
  } satisfies ComparisonRow;
};

const DEFAULT_COST_PROVIDER: CostProviderMeta = {
  billedBy: "paid directly to AWS",
  id: "ses",
  name: "Amazon SES",
  ratePerThousand: PROVIDER_RATES.ses.ratePerThousand,
  shortNote: "$0.10 per 1,000",
};

const resolveProviderMeta = (providerKey: CostProviderKey) => {
  const found = COST_PROVIDERS.find((item) => item.id === providerKey);

  return found ?? DEFAULT_COST_PROVIDER;
};

/** Compute itemized Mailquilt Cloud, self-hosted, benchmark, and live competitor totals. */
export const calculateEmailCostBreakdown = (input: {
  readonly emailsPerSubPerMonth: number;
  readonly provider: CostProviderKey;
  readonly subscribers: number;
  readonly workspaces: number;
}) => {
  const subscribers = Math.min(
    SUBSCRIBERS_SLIDER.max,
    Math.max(SUBSCRIBERS_SLIDER.min, Math.round(input.subscribers))
  );

  const emailsPerSubPerMonth = Math.max(
    1,
    Math.round(input.emailsPerSubPerMonth)
  );

  const workspaces = Math.max(1, Math.round(input.workspaces));
  const monthlyEmails = subscribers * emailsPerSubPerMonth;
  const provider = resolveProviderMeta(input.provider);
  const plan = pickCheapestMailquiltPlan(monthlyEmails, workspaces);

  const providerCost =
    provider.ratePerThousand === null
      ? null
      : Math.round((monthlyEmails / 1000) * provider.ratePerThousand * 100) /
        100;

  const providerCostFormatted =
    providerCost === null ? "At cost" : formatUsd(providerCost);

  const providerSub =
    providerCost === null
      ? `${monthlyEmails.toLocaleString("en-US")} emails, ${provider.billedBy}`
      : `${monthlyEmails.toLocaleString("en-US")} × $0.10/1k, ${provider.billedBy}`;

  const cloudTotal =
    providerCost === null
      ? null
      : Math.round((plan.totalMonthly + providerCost) * 100) / 100;

  const cloudTotalFormatted =
    cloudTotal === null
      ? `${formatUsd(plan.totalMonthly)} + relay`
      : formatUsd(cloudTotal);

  const selfHostedTotalFormatted =
    providerCost === null ? "$0.00 + relay" : formatUsd(providerCost);

  const typicalBenchmarkMonthly = estimateTypicalPlatformMonthly(
    subscribers / 1000
  );

  const effectiveComparisonTotal = cloudTotal ?? plan.totalMonthly;

  const annualSavingsVsTypical = Math.max(
    0,
    Math.round((typicalBenchmarkMonthly - effectiveComparisonTotal) * 12)
  );

  const smallListNote =
    subscribers < 5000
      ? "Below 5k subs, free hosted plans or $0 self-hosting win."
      : null;

  const selfHostDetail =
    providerCost === null
      ? "AGPL-3.0 core + your server + relay"
      : `AGPL-3.0 core + ${formatUsd(providerCost)} SES (+ server)`;

  const cloudDetail =
    providerCost === null
      ? `${plan.name}, ${workspaces} ${workspaces === 1 ? "workspace" : "workspaces"} + relay`
      : `${plan.name} (${formatUsd(plan.totalMonthly)}) + ${formatUsd(providerCost)} SES`;

  const comparisons: ComparisonRow[] = [
    {
      detail: selfHostDetail,
      highlight: "selfhost",
      href: "/self-host",
      name: "Mailquilt Self-Hosted",
      outOfRange: false,
      priceDisplay: selfHostedTotalFormatted,
      sortMonthly: providerCost ?? 0,
    },
    {
      detail: cloudDetail,
      highlight: "cloud",
      href: "/pricing",
      name: "Mailquilt Cloud",
      outOfRange: false,
      priceDisplay: cloudTotalFormatted,
      sortMonthly: effectiveComparisonTotal,
    },
    ...COMPETITOR_ROWS.map((entry) =>
      buildCompetitorRow(entry, subscribers, monthlyEmails)
    ),
  ];

  return {
    annualSavingsVsTypical,
    cloudTotal,
    cloudTotalFormatted,
    comparisons,
    emailsPerSubPerMonth,
    monthlyEmails,
    plan,
    provider,
    providerCost,
    providerCostFormatted,
    providerSub,
    selfHostedTotalFormatted,
    smallListNote,
    subscribers,
    typicalBenchmarkMonthly,
    workspaces,
  };
};
