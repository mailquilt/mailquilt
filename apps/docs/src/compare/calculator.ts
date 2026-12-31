/**
 * Pure, client-safe smooth receipt calculator for the 12 volume/subscriber
 * comparison pages. Kept separate from `data.ts` so prose copy never enters
 * the browser JS bundle.
 */

interface CompareBracket {
  readonly altWins?: boolean;
  readonly lineLabel: string;
  readonly max: number;
  readonly planLabel?: string;
  readonly priceDisplay: string;
  readonly sub: string;
}

export interface CompareSliderSpec {
  readonly brackets?: readonly CompareBracket[];
  readonly defaultValue: number;
  readonly mailcoachMode?: boolean;
  readonly max: number;
  readonly maxLabel: string;
  readonly min: number;
  readonly minLabel: string;
  readonly mode: "emails" | "subscribers";
  readonly perEmailEur?: number;
  readonly step: number;
  readonly toolName: string;
  readonly unit?: string;
  readonly useSendMode?: boolean;
}

const formatDollars = (amount: number) => `$${amount.toFixed(2)}`;

/** Compute Mailquilt Cloud or self-hosted (+ optional Amazon SES) monthly receipt breakdown. */
export const calculateMailquiltVolumeReceipt = (
  monthlyEmails: number,
  options?: { includeSes?: boolean; mode?: "cloud" | "selfhost" }
) => {
  const mode = options?.mode ?? "cloud";
  const includeSes = options?.includeSes ?? true;
  const sesRaw = includeSes ? (monthlyEmails / 1000) * 0.1 : 0;
  const sesCost = Math.round(sesRaw * 100) / 100;

  let planName = "Mailquilt Starter";
  let planCost = 19;
  let planCap = "fits up to 100,000 emails";

  if (mode === "selfhost") {
    planName = "Self-hosted core";
    planCost = 0;
    planCap = "AGPL\u20113.0, unlimited workspaces";
  } else if (monthlyEmails > 100_000 && monthlyEmails <= 1_000_000) {
    planName = "Mailquilt Pro";
    planCost = 49;
    planCap = "fits up to 1,000,000 emails";
  } else if (monthlyEmails > 1_000_000) {
    if (monthlyEmails <= 5_000_000) {
      const extraMillions = Math.ceil((monthlyEmails - 1_000_000) / 1_000_000);
      const proWithBurst = 49 + extraMillions * 25;

      planName = `Mailquilt Pro + ${extraMillions}M`;
      planCost = proWithBurst;
      planCap = `fits up to ${1 + extraMillions}M emails`;
    } else {
      planName = "Mailquilt Scale";
      planCost = 249;
      planCap = "fits up to 10,000,000 emails";
    }
  }

  const totalRaw = planCost + sesCost;

  const totalFormatted = Number.isInteger(totalRaw)
    ? `$${totalRaw.toLocaleString("en-US")}`
    : `$${totalRaw.toFixed(2)}`;

  const sesCostFormatted = includeSes
    ? formatDollars(sesCost)
    : "Your provider";

  const sesSub = includeSes
    ? `${monthlyEmails.toLocaleString("en-US")} × $0.10/1k à-la-carte, paid to AWS`
    : "Billed directly by your provider";

  const subheading =
    mode === "selfhost" ? "Self-hosted estimate" : "Monthly Cloud statement";

  const footerNote =
    mode === "selfhost"
      ? "Plus your own Docker + Postgres server"
      : "Or $0 self-hosted (AGPL\u20113.0)";

  return {
    footerNote,
    planCap,
    planCostFormatted: formatDollars(planCost),
    planName,
    sesCostFormatted,
    sesSub,
    subheading,
    totalFormatted,
  };
};

const COMPARE_SLIDER_SPECS = new Map<string, CompareSliderSpec>([
  [
    "plunk",
    {
      defaultValue: 400_000,
      max: 1_000_000,
      maxLabel: "1,000,000",
      min: 5000,
      minLabel: "5,000",
      mode: "emails",
      perEmailEur: 0.001,
      step: 5000,
      toolName: "Plunk Cloud",
    },
  ],
  [
    "usesend",
    {
      defaultValue: 400_000,
      max: 1_000_000,
      maxLabel: "1,000,000",
      min: 25_000,
      minLabel: "25,000",
      mode: "emails",
      step: 25_000,
      toolName: "useSend Cloud",
      useSendMode: true,
    },
  ],
  [
    "mailcoach",
    {
      defaultValue: 100_000,
      mailcoachMode: true,
      max: 1_000_000,
      maxLabel: "1,000,000",
      min: 5000,
      minLabel: "5,000",
      mode: "emails",
      step: 5000,
      toolName: "Mailcoach Cloud",
    },
  ],
  [
    "keila",
    {
      brackets: [
        {
          altWins: true,
          lineLabel: "Keila S",
          max: 5000,
          planLabel: "Keila S",
          priceDisplay: "€16",
          sub: "5,000 emails/mo incl. sending",
        },
        {
          lineLabel: "Keila M",
          max: 15_000,
          planLabel: "Keila M",
          priceDisplay: "€32",
          sub: "15,000 emails/mo incl. sending",
        },
        {
          lineLabel: "Keila L",
          max: 50_000,
          planLabel: "Keila L",
          priceDisplay: "€64",
          sub: "50,000 emails/mo incl. sending",
        },
        {
          lineLabel: "Keila XL",
          max: 100_000,
          planLabel: "Keila XL",
          priceDisplay: "€128",
          sub: "100,000 emails/mo incl. sending",
        },
        {
          lineLabel: "Keila XXL",
          max: 250_000,
          planLabel: "Keila XXL",
          priceDisplay: "€256",
          sub: "250,000 emails/mo incl. sending",
        },
      ],
      defaultValue: 100_000,
      max: 250_000,
      maxLabel: "250,000",
      min: 5000,
      minLabel: "5,000",
      mode: "emails",
      step: 5000,
      toolName: "Keila Cloud",
    },
  ],
  [
    "brevo",
    {
      brackets: [
        {
          altWins: true,
          lineLabel: "Standard plan",
          max: 5000,
          priceDisplay: "$18",
          sub: "5k tier (Starter is $9 with badge)",
        },
        {
          lineLabel: "Standard plan",
          max: 20_000,
          priceDisplay: "≈ $69",
          sub: "Up to 20,000 emails (Starter ≈ $32)",
        },
        {
          lineLabel: "Standard plan",
          max: 40_000,
          priceDisplay: "≈ $89",
          sub: "Up to 40,000 emails",
        },
        {
          lineLabel: "Standard plan",
          max: 60_000,
          priceDisplay: "≈ $99",
          sub: "Up to 60,000 emails",
        },
        {
          lineLabel: "Standard plan",
          max: 100_000,
          priceDisplay: "≈ $139",
          sub: "Up to 100,000 emails (Starter ≈ $82)",
        },
        {
          lineLabel: "Professional plan",
          max: 150_000,
          planLabel: "Brevo Professional",
          priceDisplay: "$499",
          sub: "Starts at 150,000 emails/mo",
        },
      ],
      defaultValue: 100_000,
      max: 150_000,
      maxLabel: "150,000",
      min: 5000,
      minLabel: "5,000",
      mode: "emails",
      step: 5000,
      toolName: "Brevo",
    },
  ],
  [
    "mailchimp",
    {
      brackets: [
        {
          lineLabel: "Standard plan",
          max: 5000,
          priceDisplay: "≈ $100",
          sub: "Up to 5,000 contact tier",
        },
        {
          lineLabel: "Standard plan",
          max: 10_000,
          priceDisplay: "≈ $135",
          sub: "Up to 10,000 contact tier",
        },
        {
          lineLabel: "Standard plan",
          max: 25_000,
          priceDisplay: "≈ $310",
          sub: "Up to 25,000 contact tier",
        },
        {
          lineLabel: "Standard plan",
          max: 50_000,
          priceDisplay: "≈ $450",
          sub: "Up to 50,000 contact tier",
        },
        {
          lineLabel: "Standard plan",
          max: 75_000,
          priceDisplay: "≈ $630",
          sub: "Up to 75,000 contact tier",
        },
        {
          lineLabel: "Standard plan",
          max: 100_000,
          priceDisplay: "≈ $800",
          sub: "Up to 100,000 contact tier",
        },
      ],
      defaultValue: 50_000,
      max: 100_000,
      maxLabel: "100,000 subs",
      min: 5000,
      minLabel: "5,000 subs",
      mode: "subscribers",
      step: 5000,
      toolName: "Mailchimp Standard",
    },
  ],
  [
    "klaviyo",
    {
      brackets: [
        {
          lineLabel: "Email plan",
          max: 5000,
          priceDisplay: "≈ $100",
          sub: "Up to 5,000 active profiles",
        },
        {
          lineLabel: "Email plan",
          max: 10_000,
          priceDisplay: "≈ $150",
          sub: "Up to 10,000 active profiles",
        },
        {
          lineLabel: "Email plan",
          max: 25_000,
          priceDisplay: "≈ $400",
          sub: "Up to 25,000 active profiles",
        },
        {
          lineLabel: "Email plan",
          max: 50_000,
          priceDisplay: "≈ $720",
          sub: "Up to 50,000 active profiles",
        },
        {
          lineLabel: "Email plan",
          max: 100_000,
          priceDisplay: "≈ $1,380",
          sub: "Up to 100,000 active profiles",
        },
      ],
      defaultValue: 50_000,
      max: 100_000,
      maxLabel: "100,000 profiles",
      min: 5000,
      minLabel: "5,000 profiles",
      mode: "subscribers",
      step: 5000,
      toolName: "Klaviyo Email",
      unit: "profiles",
    },
  ],
  [
    "kit",
    {
      brackets: [
        {
          altWins: true,
          lineLabel: "Newsletter plan",
          max: 5000,
          planLabel: "Kit’s Free Newsletter plan (no visual automations)",
          priceDisplay: "$0",
          sub: "Free up to 10k (no automations)",
        },
        {
          lineLabel: "Creator plan",
          max: 10_000,
          planLabel:
            "Kit Creator (required for visual automations; Free covers 10k without them)",
          priceDisplay: "$139",
          sub: "10k Creator for automations (Free to 10k without)",
        },
        {
          lineLabel: "Creator plan",
          max: 25_000,
          priceDisplay: "$199",
          sub: "25k tier ($166/mo billed yearly)",
        },
        {
          lineLabel: "Creator plan",
          max: 55_000,
          priceDisplay: "$379",
          sub: "55k tier (monthly billing)",
        },
        {
          lineLabel: "Creator plan",
          max: 75_000,
          priceDisplay: "≈ $499",
          sub: "75k tier (monthly billing)",
        },
        {
          lineLabel: "Creator plan",
          max: 100_000,
          priceDisplay: "$679",
          sub: "100k tier ($566/mo billed yearly)",
        },
      ],
      defaultValue: 50_000,
      max: 100_000,
      maxLabel: "100,000 subs",
      min: 5000,
      minLabel: "5,000 subs",
      mode: "subscribers",
      step: 5000,
      toolName: "Kit Creator",
    },
  ],
  [
    "beehiiv",
    {
      brackets: [
        {
          altWins: true,
          lineLabel: "Free plan",
          max: 2500,
          planLabel: "Beehiiv’s Free plan",
          priceDisplay: "$0",
          sub: "Up to 2,500 subs, Beehiiv badge",
        },
        {
          lineLabel: "Lite plan",
          max: 10_000,
          priceDisplay: "$139",
          sub: "10k tier ($119/mo billed yearly)",
        },
        {
          lineLabel: "Lite plan",
          max: 25_000,
          priceDisplay: "$199",
          sub: "25k tier ($169/mo billed yearly)",
        },
        {
          lineLabel: "Lite plan",
          max: 50_000,
          priceDisplay: "$299",
          sub: "50k tier ($249/mo billed yearly)",
        },
        {
          lineLabel: "Lite plan",
          max: 75_000,
          priceDisplay: "$389",
          sub: "75k tier ($329/mo billed yearly)",
        },
        {
          lineLabel: "Lite plan",
          max: 100_000,
          priceDisplay: "$469",
          sub: "100k tier ($399/mo billed yearly)",
        },
      ],
      defaultValue: 50_000,
      max: 100_000,
      maxLabel: "100,000 subs",
      min: 2500,
      minLabel: "2,500 subs",
      mode: "subscribers",
      step: 2500,
      toolName: "Beehiiv Lite",
    },
  ],
  [
    "resend",
    {
      brackets: [
        {
          altWins: true,
          lineLabel: "Broadcasts Free",
          max: 1000,
          planLabel: "Resend’s Free plan (1,000 contacts)",
          priceDisplay: "$0",
          sub: "1,000 contacts (tx Free: 3k/mo)",
        },
        {
          lineLabel: "Broadcasts Pro",
          max: 5000,
          priceDisplay: "$40",
          sub: "5,000 contacts (tx billed extra)",
        },
        {
          lineLabel: "Broadcasts Pro",
          max: 10_000,
          priceDisplay: "$80",
          sub: "10,000 contacts (tx billed extra)",
        },
        {
          lineLabel: "Broadcasts Pro",
          max: 15_000,
          priceDisplay: "$120",
          sub: "15,000 contacts (tx billed extra)",
        },
        {
          lineLabel: "Broadcasts Pro",
          max: 25_000,
          priceDisplay: "$180",
          sub: "25,000 contacts (tx billed extra)",
        },
        {
          lineLabel: "Broadcasts Pro",
          max: 50_000,
          priceDisplay: "$250",
          sub: "50,000 contacts (tx billed extra)",
        },
        {
          lineLabel: "Broadcasts Pro",
          max: 100_000,
          priceDisplay: "$450",
          sub: "100,000 contacts (tx billed extra)",
        },
      ],
      defaultValue: 50_000,
      max: 100_000,
      maxLabel: "100,000 contacts",
      min: 1000,
      minLabel: "1,000 contacts",
      mode: "subscribers",
      step: 1000,
      toolName: "Resend Broadcasts Pro (transactional billed separately)",
      unit: "contacts",
    },
  ],
  [
    "loops",
    {
      brackets: [
        {
          altWins: true,
          lineLabel: "Free plan",
          max: 1000,
          planLabel: "Loops’ Free plan (1,000 contacts)",
          priceDisplay: "$0",
          sub: "1,000 contacts, 4k sends/30d",
        },
        {
          lineLabel: "Loops plan",
          max: 5000,
          priceDisplay: "$49",
          sub: "Up to 5,000 contacts, unlimited sends",
        },
        {
          lineLabel: "Loops plan",
          max: 10_000,
          priceDisplay: "$99",
          sub: "Up to 10,000 contacts, unlimited sends",
        },
        {
          lineLabel: "Loops plan",
          max: 15_000,
          priceDisplay: "$149",
          sub: "Up to 15,000 contacts, unlimited sends",
        },
        {
          lineLabel: "Loops plan",
          max: 25_000,
          priceDisplay: "$199",
          sub: "Up to 25,000 contacts, unlimited sends",
        },
        {
          lineLabel: "Loops plan",
          max: 50_000,
          priceDisplay: "$249",
          sub: "Up to 50,000 contacts, unlimited sends",
        },
        {
          lineLabel: "Loops plan",
          max: 100_000,
          priceDisplay: "$399",
          sub: "Up to 100,000 contacts, unlimited sends",
        },
      ],
      defaultValue: 50_000,
      max: 100_000,
      maxLabel: "100,000 contacts",
      min: 1000,
      minLabel: "1,000 contacts",
      mode: "subscribers",
      step: 1000,
      toolName: "Loops",
      unit: "contacts",
    },
  ],
  [
    "mailerlite",
    {
      brackets: [
        {
          lineLabel: "Comfort plan",
          max: 5000,
          priceDisplay: "$49",
          sub: "5,000 subs (Power is $69/mo)",
        },
        {
          lineLabel: "Comfort plan",
          max: 10_000,
          priceDisplay: "$89",
          sub: "10,000 subs (Power is $129/mo)",
        },
        {
          lineLabel: "Comfort plan",
          max: 25_000,
          priceDisplay: "$179",
          sub: "25,000 subs (Power is $239/mo)",
        },
        {
          lineLabel: "Comfort plan",
          max: 50_000,
          priceDisplay: "$319",
          sub: "50,000 subs (Power is $389/mo)",
        },
      ],
      defaultValue: 25_000,
      max: 50_000,
      maxLabel: "50,000 subs",
      min: 5000,
      minLabel: "5,000 subs",
      mode: "subscribers",
      step: 2500,
      toolName: "MailerLite Comfort",
    },
  ],
]);

/** Look up the smooth slider specification for a comparison slug, or null for binary self-hosted comparisons. */
export const getCompareSliderSpec = (slug: string) =>
  COMPARE_SLIDER_SPECS.get(slug) ?? null;

const findBracket = (brackets: readonly CompareBracket[], value: number) =>
  brackets.find((bracket) => value <= bracket.max) ?? brackets.at(-1);

const formatSliderReadout = (spec: CompareSliderSpec, value: number) => {
  const num = value.toLocaleString("en-US");

  if (spec.mode === "emails") {
    return num;
  }

  return `${num} ${spec.unit ?? "subs"}`;
};

const evaluateOther = (
  spec: CompareSliderSpec,
  value: number,
  monthlyEmails: number,
  mqTotal: string
) => {
  const formattedVal = value.toLocaleString("en-US");

  if (spec.perEmailEur !== undefined) {
    const eur = Math.round(monthlyEmails * spec.perEmailEur);
    const priceDisplay = `≈ €${eur.toLocaleString("en-US")}`;
    const altWins = monthlyEmails <= 20_000;

    const note = altWins
      ? `At ${formattedVal} emails a month on managed Cloud, Plunk is cheaper (${priceDisplay}) and needs no Amazon SES setup. Mailquilt’s free option at this volume is self-hosting the AGPL\u20113.0 core.`
      : `At ${formattedVal} emails a month, Mailquilt plus Amazon SES is ${mqTotal} a month compared with ${priceDisplay} on Plunk Cloud.`;

    return {
      altWins,
      lineLabel: "Email volume",
      note,
      priceDisplay,
      sub: `${formattedVal} × €0.001, €0 base`,
    };
  }

  if (spec.mailcoachMode) {
    const extraEmails = Math.max(0, monthlyEmails - 2000);
    const managedCost = 9.99 + extraEmails * 0.002;

    const ownProviderTotal =
      9.99 + extraEmails * 0.001 + (monthlyEmails / 1000) * 0.1;

    const priceDisplay =
      monthlyEmails <= 5000
        ? `$${managedCost.toFixed(2)}`
        : `≈ $${Math.round(managedCost).toLocaleString("en-US")}`;

    const ownProviderDisplay =
      monthlyEmails <= 5000
        ? `$${ownProviderTotal.toFixed(2)}`
        : `≈ $${Math.round(ownProviderTotal).toLocaleString("en-US")}`;

    const altWins = monthlyEmails <= 5000;

    const note = altWins
      ? `At ${formattedVal} emails a month on Cloud, Mailcoach (${priceDisplay} with managed sending, or ${ownProviderDisplay} with your own SES) beats Mailquilt plus SES (${mqTotal}).`
      : `At ${formattedVal} emails a month, Mailquilt plus Amazon SES is ${mqTotal} compared with ${priceDisplay} on Mailcoach Cloud sending (or ${ownProviderDisplay} with your own provider plus SES).`;

    return {
      altWins,
      lineLabel: "Email volume",
      note,
      priceDisplay,
      sub: `${ownProviderDisplay} with your own provider + SES`,
    };
  }

  if (spec.useSendMode) {
    if (monthlyEmails <= 25_000) {
      return {
        altWins: true,
        lineLabel: "useSend Cloud",
        note: `At ${formattedVal} transactional emails a month on Cloud, useSend’s $10 entry plan beats Mailquilt plus SES (${mqTotal}) and needs no AWS setup.`,
        priceDisplay: "$10",
        sub: "25,000 transactional emails",
      };
    }

    const txCost = Math.round((monthlyEmails / 1000) * 0.4);
    const mktgCost = Math.round((monthlyEmails / 1000) * 1);

    const priceDisplay = `$${txCost.toLocaleString("en-US")}–$${mktgCost.toLocaleString("en-US")}`;

    return {
      altWins: false,
      lineLabel: "useSend Cloud",
      note: `At ${formattedVal} emails a month, Mailquilt plus Amazon SES is ${mqTotal} total compared with roughly ${priceDisplay} on useSend Cloud depending on transactional vs marketing mix.`,
      priceDisplay,
      sub: "Approx. $0.40/1k tx or $1.00/1k mktg",
    };
  }

  const bracket = spec.brackets ? findBracket(spec.brackets, value) : undefined;

  if (!bracket) {
    return {
      altWins: false,
      lineLabel: spec.toolName,
      note: "",
      priceDisplay: "",
      sub: "",
    };
  }

  const altWins = Boolean(bracket.altWins);
  const otherLabel = bracket.planLabel ?? spec.toolName;
  const unitLabel = spec.unit ?? "subscribers";

  const note =
    spec.mode === "emails"
      ? `At ${formattedVal} emails a month, Mailquilt plus Amazon SES is ${mqTotal} a month compared with ${bracket.priceDisplay} on ${otherLabel}.`
      : `At ${formattedVal} ${unitLabel} sending weekly (${monthlyEmails.toLocaleString("en-US")} emails), Mailquilt plus Amazon SES is ${mqTotal} a month compared with ${bracket.priceDisplay} on ${otherLabel}.`;

  return {
    altWins,
    lineLabel: bracket.lineLabel,
    note,
    priceDisplay: bracket.priceDisplay,
    sub: bracket.sub,
  };
};

/** Compute full dual-receipt state for any slider position on a continuous/bracketed comparison page. */
export const calculateCompareSliderState = (slug: string, rawValue: number) => {
  const spec = COMPARE_SLIDER_SPECS.get(slug);

  if (!spec) {
    return null;
  }

  const safeValue = Number.isFinite(rawValue) ? rawValue : spec.defaultValue;
  const clamped = Math.min(spec.max, Math.max(spec.min, safeValue));
  const monthlyEmails = spec.mode === "subscribers" ? clamped * 4 : clamped;
  const mq = calculateMailquiltVolumeReceipt(monthlyEmails);
  const other = evaluateOther(spec, clamped, monthlyEmails, mq.totalFormatted);

  return {
    activeLabel: formatSliderReadout(spec, clamped),
    altWins: other.altWins,
    mqFooter: mq.footerNote,
    mqPlanCap: mq.planCap,
    mqPlanCost: mq.planCostFormatted,
    mqPlanName: mq.planName,
    mqSesCost: mq.sesCostFormatted,
    mqSesSub: mq.sesSub,
    mqSubheading: mq.subheading,
    mqTotal: mq.totalFormatted,
    note: other.note,
    otherLineLabel: other.lineLabel,
    otherPriceDisplay: other.priceDisplay,
    otherSub: other.sub,
    value: clamped,
  };
};
