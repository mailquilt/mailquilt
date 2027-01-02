import { Banner, Button, Input } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  computeAbTestSplit,
  isFeedbackCapableConnection,
  RECIPIENT_LOCALE_INFO,
  MailAddress,
  minimumRecipientsForAbTest,
  RateLimited,
  SendFailed,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import type {
  Campaign,
  CampaignAbTest,
  List,
  Organization,
  OrganizationBilling,
  ProviderConnection,
  RecipientLocale,
  Segment,
  SendingDomain,
} from "@repo/domain";
import { Predicate, Result, Schema } from "effect";
import { useRef, useState, useSyncExternalStore } from "react";

import { matchApiError } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { domainOf } from "../domains/dns-records.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  BdiLocaleName,
  formatLocalePlainLabel,
  LocaleCodeChips,
  parseRecipientLocaleOption,
} from "../i18n/locale-ui.tsx";
import { XIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { useAccount } from "../layout/session-gates.tsx";
import { audienceNamesOf, listsInWords } from "./campaign-lists.tsx";
import {
  CampaignPreflight,
  hasMissedTrackingProblem,
  resolveTrialCap,
  worstVariantClipEstimate,
} from "./campaign-preflight.tsx";
import type { Problem } from "./campaign-preflight.tsx";
import { shouldBlockDrawerDismiss } from "./campaign-studio-settings-drawer.tsx";
import { formatAbHoldoutSummary } from "./campaign-studio-state.ts";
import type { useRecipientCount } from "./campaigns-api.ts";
import {
  useCampaignPreflight,
  useRecipientSnoozedExcluded,
  useSendCampaignTest,
} from "./campaigns-api.ts";
import {
  EmailClipMeter,
  estimateForOrganization,
  formatClipKiB,
} from "./email-clip-meter.tsx";
import type { SendRefusal } from "./send-campaign-dialog.tsx";

const SHEET_MOTION = "mq-sheet-motion";
const SECONDS_PER_MINUTE = 60;

const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const decodeMailAddress = Schema.decodeUnknownResult(MailAddress);

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const reviewDeliveryProblemOf = ({
  campaign,
  connection,
  organization,
  refusal,
  trackingDomainRequired,
}: {
  readonly campaign: Campaign;
  readonly connection: ProviderConnection | undefined;
  readonly organization: Organization;
  readonly refusal: SendRefusal | undefined;
  readonly trackingDomainRequired: boolean;
}) => {
  if (refusal === "already") {
    return "already" satisfies Problem;
  }

  if (organization.suspendedAt !== null || refusal === "suspended") {
    return "suspended" satisfies Problem;
  }

  const tracked = campaign.trackOpens || campaign.trackClicks;

  const hasVerifiedTracking =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt !== null;

  if (
    refusal === "tracking-domain" ||
    hasMissedTrackingProblem(campaign, organization) ||
    (trackingDomainRequired && tracked && !hasVerifiedTracking)
  ) {
    return "tracking-domain" satisfies Problem;
  }

  if (connection === undefined || refusal === "connection") {
    return "connection" satisfies Problem;
  }

  if (
    connection.provider === "lettermint" &&
    connection.lettermint.broadcastRoute === null
  ) {
    return "lettermint-broadcast-route" satisfies Problem;
  }

  if (organization.postalAddress === null || refusal === "address") {
    return "address" satisfies Problem;
  }
};

const abReviewProblemOf = (
  campaign: Campaign,
  counted: number | undefined,
  refusal: SendRefusal | undefined
) => {
  if (refusal === "ab-too-small") {
    return "ab-too-small" satisfies Problem;
  }

  if (refusal === "ab-clicks-required") {
    return "ab-clicks-required" satisfies Problem;
  }

  if (campaign.abTest === null) {
    return;
  }

  const minNeeded = minimumRecipientsForAbTest(
    campaign.abTest.samplePercent,
    campaign.abTest.variants.length
  );

  if (counted !== undefined && counted < minNeeded) {
    return "ab-too-small" satisfies Problem;
  }

  if (
    campaign.abTest.winningMetric === "verified_human_ctr" &&
    !campaign.trackClicks
  ) {
    return "ab-clicks-required" satisfies Problem;
  }
};

const reviewProblemOf = ({
  campaign,
  connection,
  counted,
  domain,
  organization,
  refusal,
  trackingDomainRequired,
  trialCap,
}: {
  readonly campaign: Campaign;
  readonly connection: ProviderConnection | undefined;
  readonly counted: number | undefined;
  readonly domain: SendingDomain | undefined;
  readonly organization: Organization;
  readonly refusal: SendRefusal | undefined;
  readonly trackingDomainRequired: boolean;
  readonly trialCap: ReturnType<typeof resolveTrialCap>;
}) => {
  const deliveryProblem = reviewDeliveryProblemOf({
    campaign,
    connection,
    organization,
    refusal,
    trackingDomainRequired,
  });

  if (deliveryProblem !== undefined) {
    return deliveryProblem;
  }

  if (campaign.from === null || refusal === "sender") {
    return "sender" satisfies Problem;
  }

  if (domain === undefined || refusal === "domain") {
    return "domain" satisfies Problem;
  }

  if (refusal === "domain-held") {
    return "domain-held" satisfies Problem;
  }

  if (
    (campaign.listIds.length === 0 && campaign.segmentIds.length === 0) ||
    refusal === "audience"
  ) {
    return "audience" satisfies Problem;
  }

  if (counted === 0 || refusal === "nobody") {
    return "nobody" satisfies Problem;
  }

  const abProblem = abReviewProblemOf(campaign, counted, refusal);

  if (abProblem !== undefined) {
    return abProblem;
  }

  if (
    trialCap !== undefined &&
    counted !== undefined &&
    counted > trialCap.remaining
  ) {
    return "trial-cap" satisfies Problem;
  }
};

const formatClipSizeSummary = (
  worstClip: ReturnType<typeof worstVariantClipEstimate>
) => {
  if (worstClip === null) {
    return "—";
  }

  const size = `~${formatClipKiB(worstClip.estimate.totalBytes)}`;

  let prefix = "";

  if (worstClip.kind === "locale") {
    prefix = `${RECIPIENT_LOCALE_INFO[worstClip.locale].englishName} (${worstClip.locale.toUpperCase()}) `;
  } else if (worstClip.variantId !== null) {
    prefix = `Variant ${worstClip.variantId} `;
  }

  if (worstClip.estimate.status === "ok") {
    return `${size} (within 102 KB Gmail limit)`;
  }

  if (worstClip.estimate.status === "warning") {
    return `${size} (${prefix}near 102 KB Gmail limit)`;
  }

  return `${size} (${prefix}clips in Gmail)`;
};

const formatFromSummary = (campaign: Campaign | null) => {
  if (campaign?.from === null || campaign?.from === undefined) {
    return "Not set yet";
  }

  if (campaign.from.name === null || campaign.from.name.trim() === "") {
    return campaign.from.email;
  }

  return `${campaign.from.name} <${campaign.from.email}>`;
};

const formatAudienceSummary = ({
  campaign,
  counted,
  lists,
  segments,
}: {
  readonly campaign: Campaign | null;
  readonly counted: number | undefined;
  readonly lists: readonly List[];
  readonly segments: readonly Segment[];
}) => {
  if (campaign === null) {
    return "Not chosen yet";
  }

  const names = audienceNamesOf(
    campaign.listIds,
    campaign.segmentIds,
    lists,
    segments
  );

  if (names.length === 0) {
    return "Not chosen yet";
  }

  const label = listsInWords(names);

  if (counted === undefined) {
    return label;
  }

  return `${label} (${formatCount(counted)} ${counted === 1 ? "recipient" : "recipients"})`;
};

const formatDeliveryParts = (
  campaign: Campaign | null,
  connection: ProviderConnection | undefined
) => {
  if (campaign === null) {
    return [];
  }

  const parts: string[] = [];

  if (
    campaign.sampleFirst &&
    connection !== undefined &&
    isFeedbackCapableConnection(connection)
  ) {
    parts.push("5% sample first");
  }

  if (campaign.warmupRamp !== null) {
    parts.push("Warm-up ramp");
  }

  if (campaign.trackOpens) {
    parts.push("Opens");
  }

  if (campaign.trackClicks) {
    parts.push("Clicks");
  }

  if (campaign.utmConfig?.enabled === true) {
    parts.push("UTM tags");
  }

  return parts;
};

const canSendReviewTest = ({
  campaign,
  connection,
  domain,
  organization,
  savingBeforeReview,
}: {
  readonly campaign: Campaign | null;
  readonly connection: ProviderConnection | undefined;
  readonly domain: SendingDomain | undefined;
  readonly organization: Organization;
  readonly savingBeforeReview: boolean;
}) => {
  if (campaign === null || savingBeforeReview) {
    return false;
  }

  if (organization.suspendedAt !== null || connection === undefined) {
    return false;
  }

  if (
    connection.provider === "lettermint" &&
    connection.lettermint.broadcastRoute === null
  ) {
    return false;
  }

  return campaign.from !== null && domain !== undefined;
};

const testSendErrorText = (error: Error, campaign: Campaign) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t send that test email. Check your connection and try again.",
    overrides: {
      CampaignNotFound: "This draft was deleted.",
      CampaignSenderRequired:
        "Choose a From email address in Settings before sending a test.",
      OrganizationSuspended:
        "Sending for this organization is suspended by an administrator.",
      ProviderConnectionNotFound:
        "Choose a provider connection in Settings before sending a test.",
      RateLimited: (failure) => {
        if (failure instanceof RateLimited) {
          const minutes = Math.max(
            1,
            Math.ceil(failure.retryAfterSeconds / SECONDS_PER_MINUTE)
          );

          return `You’ve sent ${TEST_EMAIL_LIMIT.max} test emails in the last ${TEST_EMAIL_LIMIT.minutes} minutes. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
        }

        return "Too many test emails sent recently. Wait a moment and try again.";
      },
      SendFailed: (failure) =>
        failure instanceof SendFailed
          ? failure.detail
          : "The provider rejected the test email.",
      SendingDomainNotReady:
        campaign.from === null
          ? "Verify your sending domain’s DKIM and DMARC records first."
          : `${domainOf(campaign.from.email)} hasn’t passed DKIM and DMARC checks yet.`,
      SendingDomainRequired:
        campaign.from === null
          ? "Add a sending domain first."
          : `Add ${domainOf(campaign.from.email)} as a sending domain first.`,
    },
  });

const InlineTestSend = ({
  campaign,
  canSendTest,
  organization,
}: {
  readonly campaign: Campaign;
  readonly canSendTest: boolean;
  readonly organization: Organization;
}) => {
  const account = useAccount();
  const [recipient, setRecipient] = useState(account?.email ?? "");

  const [selectedLocale, setSelectedLocale] = useState<RecipientLocale>(
    campaign.defaultLocale
  );

  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const sendTest = useSendCampaignTest(organization.id, campaign.id);

  const configuredLocales: readonly RecipientLocale[] = [
    campaign.defaultLocale,
    ...campaign.localeVariants.map((variant) => variant.locale),
  ];

  const activeTestLocale = configuredLocales.includes(selectedLocale)
    ? selectedLocale
    : campaign.defaultLocale;

  const localeItems = Object.fromEntries(
    configuredLocales.map((code) => [
      code,
      code === campaign.defaultLocale
        ? `${formatLocalePlainLabel(code)} · Default`
        : formatLocalePlainLabel(code),
    ])
  );

  const handleSendTest = (event: React.FormEvent) => {
    event.preventDefault();

    if (sendTest.isPending || !canSendTest) {
      return;
    }

    const trimmed = recipient.trim();
    const decoded = decodeMailAddress(trimmed);

    if (Result.isFailure(decoded)) {
      setRecipientError("Enter a valid email address.");

      return;
    }

    setRecipientError(null);
    setSentTo(null);

    sendTest.mutate(
      campaign.localeVariants.length > 0
        ? { locale: activeTestLocale, to: decoded.success }
        : { to: decoded.success },
      {
        onSuccess: () => {
          setSentTo(decoded.success);
        },
      }
    );
  };

  return (
    <form className="flex flex-col gap-2" noValidate onSubmit={handleSendTest}>
      <label
        className="text-sm font-medium text-kumo-strong"
        htmlFor="review-test-email"
      >
        Send a test email
      </label>
      {campaign.localeVariants.length > 0 ? (
        <LabeledSelect
          className="w-full"
          disabled={!canSendTest}
          items={localeItems}
          label="Test language"
          onValueChange={(value) => {
            if (Predicate.isString(value)) {
              const parsed = parseRecipientLocaleOption(value);

              if (parsed !== undefined) {
                setSelectedLocale(parsed);
              }
            }
          }}
          touchTall
          value={activeTestLocale}
        >
          {configuredLocales.map((code) => (
            <LabeledSelect.Option key={code} value={code}>
              {localeItems[code]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      ) : null}
      <div className="flex items-start gap-2 max-sm:flex-col">
        <div className="min-w-0 flex-1 max-sm:w-full">
          <Input
            aria-invalid={recipientError === null ? undefined : true}
            aria-label="Send a test email"
            className={FIELD}
            disabled={!canSendTest}
            id="review-test-email"
            inputMode="email"
            onChange={(event) => {
              setRecipient(event.target.value);
              setRecipientError(null);
            }}
            placeholder="you@example.com"
            type="email"
            value={recipient}
          />
        </div>
        <BusyButton
          busy={sendTest.isPending}
          busyLabel="Sending test…"
          className="h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          disabled={!canSendTest}
          type="submit"
          variant="secondary"
        >
          Send test
        </BusyButton>
      </div>
      {recipientError === null ? null : (
        <p className="text-xs text-kumo-danger" role="alert">
          {recipientError}
        </p>
      )}
      {sendTest.error === null ? null : (
        <p className="text-xs text-kumo-danger" role="alert">
          {testSendErrorText(sendTest.error, campaign)}
        </p>
      )}
      {sentTo === null ? null : (
        <output className="block text-xs text-kumo-subtle">
          Test email sent to {sentTo}.
        </output>
      )}
    </form>
  );
};

const AbTestReviewSummaryRows = ({
  ab,
  counted,
}: {
  readonly ab: CampaignAbTest;
  readonly counted: number | undefined;
}) => {
  const holdoutClause = formatAbHoldoutSummary({
    evaluationWindowHours: ab.evaluationWindowHours,
    winningMetric: ab.winningMetric,
  });

  const variantLabels = ab.variants.map((variant) => `Variant ${variant.id}`);
  const perVariantPct = Math.round(ab.samplePercent / ab.variants.length);
  const holdoutPct = 100 - ab.samplePercent;

  let splitLabel = `${variantLabels.map((label) => `${perVariantPct}% ${label}`).join(", ")}, ${holdoutPct}% ${holdoutClause}`;

  if (counted !== undefined) {
    const split = computeAbTestSplit(
      counted,
      ab.samplePercent,
      ab.variants.length
    );

    if (split.valid) {
      splitLabel = `${variantLabels.map((label) => `${formatCount(split.perVariant)} ${label}`).join(", ")}, ${formatCount(split.holdoutCount)} ${holdoutClause}`;
    }
  }

  const axisLabel =
    ab.axis === "subject_preheader" ? "Subject & preheader" : "Email content";

  return (
    <>
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
        <dt className="text-kumo-subtle">A/B test</dt>
        <dd className="break-words text-kumo-strong">
          {`${axisLabel} (${variantLabels.join(" vs. ")})`}
        </dd>
      </div>
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
        <dt className="text-kumo-subtle">Split plan</dt>
        <dd className="break-words text-kumo-strong tabular-nums">
          {splitLabel}
        </dd>
      </div>
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
        <dt className="text-kumo-subtle">Winner rule</dt>
        <dd className="break-words text-kumo-strong">
          {ab.winningMetric === "verified_human_ctr"
            ? "Verified human clicks (automatic)"
            : "Manual winner selection"}
        </dd>
      </div>
    </>
  );
};

const ReviewSummaryList = ({
  audienceSummary,
  campaign,
  connection,
  counted,
  deliveryParts,
  fromSummary,
  sizeSummary,
}: {
  readonly audienceSummary: string;
  readonly campaign: Campaign;
  readonly connection: ProviderConnection | undefined;
  readonly counted: number | undefined;
  readonly deliveryParts: readonly string[];
  readonly fromSummary: string;
  readonly sizeSummary: string;
}) => (
  <dl className="divide-y divide-kumo-hairline text-sm">
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 first:pt-0 max-sm:grid-cols-1 max-sm:gap-0.5">
      <dt className="text-kumo-subtle">Subject</dt>
      <dd className="font-medium break-words text-kumo-strong">
        {campaign.subject}
      </dd>
    </div>
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
      <dt className="text-kumo-subtle">From</dt>
      <dd className="break-words text-kumo-strong">{fromSummary}</dd>
    </div>
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
      <dt className="text-kumo-subtle">Audience</dt>
      <dd className="break-words text-kumo-strong">{audienceSummary}</dd>
    </div>
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
      <dt className="text-kumo-subtle">Provider</dt>
      <dd className="break-words text-kumo-strong">
        {connection?.name ?? "Not chosen yet"}
      </dd>
    </div>
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
      <dt className="text-kumo-subtle">Message size</dt>
      <dd className="text-kumo-strong tabular-nums">{sizeSummary}</dd>
    </div>
    {campaign.localeVariants.length === 0 ? null : (
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
        <dt className="text-kumo-subtle">Languages</dt>
        <dd className="break-words text-kumo-strong">
          {1 + campaign.localeVariants.length} languages · Default:{" "}
          {RECIPIENT_LOCALE_INFO[campaign.defaultLocale].englishName} (
          {campaign.defaultLocale})
        </dd>
      </div>
    )}
    {campaign.abTest === null ? null : (
      <AbTestReviewSummaryRows ab={campaign.abTest} counted={counted} />
    )}
    {deliveryParts.length === 0 ? null : (
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2.5 max-sm:grid-cols-1 max-sm:gap-0.5">
        <dt className="text-kumo-subtle">Delivery</dt>
        <dd className="break-words text-kumo-strong">
          {deliveryParts.join(", ")}
        </dd>
      </div>
    )}
  </dl>
);

interface LocalePreflightRowData {
  readonly html: string;
  readonly isDefault: boolean;
  readonly locale: RecipientLocale;
  readonly preheader: string | null;
  readonly subject: string;
}

type PreflightBreakdownEntry = NonNullable<
  NonNullable<
    ReturnType<typeof useCampaignPreflight>["data"]
  >["localeBreakdown"]
>[number];

type PreflightLocaleCheckEntry = NonNullable<
  NonNullable<ReturnType<typeof useCampaignPreflight>["data"]>["localeChecks"]
>[number];

const formatRecipientDetails = (
  breakdown: PreflightBreakdownEntry | undefined
) => {
  if (breakdown === undefined) {
    return [];
  }

  const parts: string[] = [];

  if (breakdown.prefixCount > 0) {
    const sampleSuffix =
      breakdown.samplePrefixLocale === null
        ? ""
        : `, e.g. ${breakdown.samplePrefixLocale}`;

    parts.push(`${formatCount(breakdown.prefixCount)} regional${sampleSuffix}`);
  }

  if (breakdown.fallbackCount > 0) {
    parts.push(`${formatCount(breakdown.fallbackCount)} fallback`);
  }

  return parts;
};

const resolveLocaleRowMetrics = ({
  campaign,
  organization,
  publicPagesOrigin,
  row,
  serverCheck,
}: {
  readonly campaign: Campaign;
  readonly organization: Organization;
  readonly publicPagesOrigin: string | null | undefined;
  readonly row: LocalePreflightRowData;
  readonly serverCheck: PreflightLocaleCheckEntry | undefined;
}) => {
  const fallbackEstimate =
    serverCheck === undefined
      ? estimateForOrganization({
          html: row.html,
          locale: row.locale,
          organization,
          preheader: row.preheader,
          publicPagesOrigin,
          targetKind: "campaign",
          trackClicks: campaign.trackClicks,
          trackOpens: campaign.trackOpens,
        })
      : undefined;

  const clipStatus =
    serverCheck?.clipStatus ?? fallbackEstimate?.status ?? "ok";

  const totalBytes =
    serverCheck?.estimatedDeliveredBytes ?? fallbackEstimate?.totalBytes ?? 0;

  const missingSubject =
    serverCheck === undefined
      ? row.subject.trim() === ""
      : !serverCheck.hasSubject;

  let tone: "danger" | "ok" | "warn" = "ok";

  if (missingSubject || clipStatus === "clipping") {
    tone = "danger";
  } else if (clipStatus === "warning") {
    tone = "warn";
  }

  let sizeSubtext: string | null = null;

  if (!missingSubject && clipStatus === "clipping") {
    sizeSubtext = "Clips in Gmail";
  } else if (!missingSubject && clipStatus === "warning") {
    sizeSubtext = "Near 102 KB";
  }

  return {
    clipStatus,
    missingSubject,
    sizeSubtext,
    tone,
    totalBytes,
  };
};

const LocalePreflightTableRow = ({
  breakdown,
  campaign,
  organization,
  publicPagesOrigin,
  row,
  serverCheck,
}: {
  readonly breakdown: PreflightBreakdownEntry | undefined;
  readonly campaign: Campaign;
  readonly organization: Organization;
  readonly publicPagesOrigin: string | null | undefined;
  readonly row: LocalePreflightRowData;
  readonly serverCheck: PreflightLocaleCheckEntry | undefined;
}) => {
  const { clipStatus, missingSubject, sizeSubtext, tone, totalBytes } =
    resolveLocaleRowMetrics({
      campaign,
      organization,
      publicPagesOrigin,
      row,
      serverCheck,
    });

  const detailParts = formatRecipientDetails(breakdown);

  const sizeToneClass =
    clipStatus === "clipping" ? "text-kumo-danger" : "text-(--mq-warning-text)";

  return (
    <tr>
      <td className="px-3 py-2.5 align-top">
        <div className="flex flex-wrap items-center gap-1.5">
          <QuiltStatusBlock className="size-2.5!" tone={tone} />
          <LocaleCodeChips isDefault={row.isDefault} locale={row.locale} />
          <span className="truncate font-medium text-kumo-strong">
            <BdiLocaleName locale={row.locale} />
          </span>
        </div>
      </td>
      <td className="px-3 py-2.5 text-right align-top tabular-nums">
        <span className="font-medium text-kumo-strong">
          {breakdown === undefined ? "—" : formatCount(breakdown.totalCount)}
        </span>
        {detailParts.length > 0 ? (
          <div className="mt-0.5 text-xs text-kumo-subtle">
            {detailParts.join(" · ")}
          </div>
        ) : null}
      </td>
      <td className="px-3 py-2.5 text-right align-top tabular-nums">
        {missingSubject ? (
          <span className="text-xs font-medium text-kumo-danger">
            Missing subject
          </span>
        ) : (
          <>
            <span className="text-kumo-strong">{`~${formatClipKiB(totalBytes)}`}</span>
            {sizeSubtext === null ? null : (
              <div className={`mt-0.5 text-xs ${sizeToneClass}`}>
                {sizeSubtext}
              </div>
            )}
          </>
        )}
      </td>
    </tr>
  );
};

const LocalePreflightBreakdownSection = ({
  campaign,
  organization,
  preflightData,
  preflightPending,
  publicPagesOrigin,
}: {
  readonly campaign: Campaign;
  readonly organization: Organization;
  readonly preflightData:
    | ReturnType<typeof useCampaignPreflight>["data"]
    | undefined;
  readonly preflightPending: boolean;
  readonly publicPagesOrigin: string | null | undefined;
}) => {
  if (campaign.localeVariants.length === 0) {
    return null;
  }

  const breakdownByLocale = new Map(
    (preflightData?.localeBreakdown ?? []).map((entry) => [entry.locale, entry])
  );

  const serverChecksByLocale = new Map(
    (preflightData?.localeChecks ?? []).map((entry) => [entry.locale, entry])
  );

  const rows = [
    {
      html: campaign.html,
      isDefault: true,
      locale: campaign.defaultLocale,
      preheader: campaign.preheader,
      subject: campaign.subject,
    },
    ...campaign.localeVariants.map((variant) => ({
      html: variant.html,
      isDefault: false,
      locale: variant.locale,
      preheader: variant.preheader,
      subject: variant.subject,
    })),
  ];

  const hasBreakdown = breakdownByLocale.size > 0;

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-kumo-strong">
          {`Languages (${rows.length})`}
        </h3>
        {preflightPending && !hasBreakdown ? (
          <span className="text-xs text-kumo-subtle">Counting recipients…</span>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-xl border border-kumo-hairline bg-kumo-base">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-kumo-hairline bg-kumo-elevated/60 text-xs font-medium text-kumo-subtle">
              <th className="px-3 py-2 font-medium" scope="col">
                Language
              </th>
              <th className="px-3 py-2 text-right font-medium" scope="col">
                Recipients
              </th>
              <th className="px-3 py-2 text-right font-medium" scope="col">
                Size
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-kumo-hairline">
            {rows.map((row) => (
              <LocalePreflightTableRow
                breakdown={breakdownByLocale.get(row.locale)}
                campaign={campaign}
                key={row.locale}
                organization={organization}
                publicPagesOrigin={publicPagesOrigin}
                row={row}
                serverCheck={serverChecksByLocale.get(row.locale)}
              />
            ))}
          </tbody>
        </table>
      </div>

      {!preflightPending && !hasBreakdown ? (
        <p className="text-xs text-kumo-subtle">
          Contacts receive their matching language variant or fall back to{" "}
          {RECIPIENT_LOCALE_INFO[campaign.defaultLocale].englishName} (
          {campaign.defaultLocale}).
        </p>
      ) : null}
    </section>
  );
};

const ReviewDrawerStatusBanners = ({
  isGone,
  problem,
}: {
  readonly isGone: boolean;
  readonly problem: Problem | undefined;
}) => {
  if (isGone) {
    return (
      <Banner
        description="It can’t be sent or scheduled because it no longer exists."
        role="alert"
        title="This campaign was deleted"
        variant="error"
      />
    );
  }

  if (problem === "already") {
    return (
      <Banner
        description="It was scheduled, sent, or cancelled outside this editor."
        role="alert"
        title="This campaign can’t be sent again"
        variant="error"
      />
    );
  }

  return null;
};

const ReviewDrawerFooter = ({
  canDeliver,
  isAbTest,
  onOpenSchedule,
  onOpenSend,
  scheduleButtonRef,
  sendButtonRef,
}: {
  readonly canDeliver: boolean;
  readonly isAbTest: boolean;
  readonly onOpenSchedule: () => void;
  readonly onOpenSend: () => void;
  readonly scheduleButtonRef?: React.RefObject<HTMLButtonElement | null>;
  readonly sendButtonRef?: React.RefObject<HTMLButtonElement | null>;
}) => (
  <div className="flex shrink-0 items-center justify-end gap-2 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-sm:flex-col-reverse max-sm:items-stretch max-sm:px-4 max-sm:pt-3 max-sm:pb-sheet-bottom">
    <Button
      className="h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
      disabled={!canDeliver}
      onClick={onOpenSchedule}
      ref={scheduleButtonRef}
      type="button"
      variant="secondary"
    >
      Schedule
    </Button>
    <Button
      className="h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
      disabled={!canDeliver}
      onClick={onOpenSend}
      ref={sendButtonRef}
      type="button"
      variant="primary"
    >
      {isAbTest ? "Start A/B test" : "Send now"}
    </Button>
  </div>
);

const computeReviewDrawerDerived = ({
  billing,
  campaign,
  connections,
  domains,
  lists,
  organization,
  publicPagesOrigin,
  recipientCount,
  refusal,
  savingBeforeReview,
  segments,
  trackingDomainRequired,
}: {
  readonly billing: OrganizationBilling | undefined;
  readonly campaign: Campaign | null;
  readonly connections: readonly ProviderConnection[];
  readonly domains: readonly SendingDomain[];
  readonly lists: readonly List[];
  readonly organization: Organization;
  readonly publicPagesOrigin: string | null | undefined;
  readonly recipientCount: ReturnType<typeof useRecipientCount>;
  readonly refusal: SendRefusal | undefined;
  readonly savingBeforeReview: boolean;
  readonly segments: readonly Segment[];
  readonly trackingDomainRequired: boolean;
}) => {
  const connection =
    campaign === null
      ? undefined
      : connections.find((item) => item.id === campaign.providerConnectionId);

  const transactionalDefault = connections.find(
    (item) => item.defaultForTransactional
  );

  const fromEmail = campaign?.from?.email;

  const domain =
    fromEmail === undefined
      ? undefined
      : domains.find((item) => item.domain === domainOf(fromEmail));

  const trialCap = resolveTrialCap(billing);

  const counted =
    recipientCount.isPlaceholderData || recipientCount.isError
      ? undefined
      : recipientCount.data;

  const problem: Problem | undefined =
    campaign === null
      ? undefined
      : reviewProblemOf({
          campaign,
          connection,
          counted,
          domain,
          organization,
          refusal,
          trackingDomainRequired,
          trialCap,
        });

  const isGone = refusal === "gone";

  const worstClip =
    campaign === null
      ? null
      : worstVariantClipEstimate({
          campaign,
          organization,
          publicPagesOrigin,
        });

  return {
    audienceSummary: formatAudienceSummary({
      campaign,
      counted,
      lists,
      segments,
    }),
    canDeliver:
      campaign !== null &&
      !savingBeforeReview &&
      problem === undefined &&
      !isGone,
    canSendTest:
      !isGone &&
      canSendReviewTest({
        campaign,
        connection,
        domain,
        organization,
        savingBeforeReview,
      }),
    connection,
    counted,
    deliveryParts: formatDeliveryParts(campaign, connection),
    domain,
    fromSummary: formatFromSummary(campaign),
    isGone,
    problem,
    sizeSummary: formatClipSizeSummary(worstClip),
    transactionalDefault,
    trialCap,
    worstClip,
  };
};

const shouldFetchMultilingualPreflight = (
  open: boolean,
  campaign: Campaign | null,
  refusal: SendRefusal | undefined,
  savingBeforeReview: boolean
) =>
  open &&
  campaign !== null &&
  campaign.localeVariants.length > 0 &&
  refusal !== "gone" &&
  !savingBeforeReview;

const reviewDrawerAudienceOf = (campaign: Campaign | null) => ({
  excludedListIds: campaign?.excludedListIds ?? [],
  excludedSegmentIds: campaign?.excludedSegmentIds ?? [],
  listIds: campaign?.listIds ?? [],
  segmentIds: campaign?.segmentIds ?? [],
});

const useReviewDrawerSnoozedExcluded = (
  organizationId: Organization["id"],
  campaign: Campaign | null,
  serverSnoozedExcluded: number | undefined
) => {
  const cached = useRecipientSnoozedExcluded(
    organizationId,
    reviewDrawerAudienceOf(campaign)
  );

  return serverSnoozedExcluded ?? cached.data;
};

export const CampaignReviewDrawer = ({
  billing,
  blockedByDialog = false,
  campaign,
  connections,
  domains,
  lists,
  onOpenChange,
  onOpenSchedule,
  onOpenSend,
  onOpenSettings,
  open,
  organization,
  publicPagesOrigin,
  recipientCount,
  refusal,
  savingBeforeReview,
  scheduleButtonRef,
  segments,
  sendButtonRef,
  trackingDomainRequired,
  triggerRef,
}: {
  readonly billing: OrganizationBilling | undefined;
  readonly blockedByDialog?: boolean;
  readonly campaign: Campaign | null;
  readonly connections: readonly ProviderConnection[];
  readonly domains: readonly SendingDomain[];
  readonly lists: readonly List[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenSchedule: () => void;
  readonly onOpenSend: () => void;
  readonly onOpenSettings: () => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly publicPagesOrigin: string | null | undefined;
  readonly recipientCount: ReturnType<typeof useRecipientCount>;
  readonly refusal: SendRefusal | undefined;
  readonly savingBeforeReview: boolean;
  readonly scheduleButtonRef?: React.RefObject<HTMLButtonElement | null>;
  readonly segments: readonly Segment[];
  readonly sendButtonRef?: React.RefObject<HTMLButtonElement | null>;
  readonly trackingDomainRequired: boolean;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");

  const isDesktopMedia = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopMedia);
  }

  const isDesktop = openedOnDesktop ?? isDesktopMedia;

  const preflightEnabled = shouldFetchMultilingualPreflight(
    open,
    campaign,
    refusal,
    savingBeforeReview
  );

  const serverPreflight = useCampaignPreflight(
    organization.id,
    campaign?.id,
    {},
    preflightEnabled
  );

  const snoozedExcluded = useReviewDrawerSnoozedExcluded(
    organization.id,
    campaign,
    serverPreflight.data?.snoozedExcluded
  );

  const {
    audienceSummary,
    canDeliver,
    canSendTest,
    connection,
    counted,
    deliveryParts,
    domain,
    fromSummary,
    isGone,
    problem,
    sizeSummary,
    transactionalDefault,
    trialCap,
    worstClip,
  } = computeReviewDrawerDerived({
    billing,
    campaign,
    connections,
    domains,
    lists,
    organization,
    publicPagesOrigin,
    recipientCount,
    refusal,
    savingBeforeReview,
    segments,
    trackingDomainRequired,
  });

  const handleDrawerOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    if (
      !nextOpen &&
      shouldBlockDrawerDismiss({
        blockedByDialog,
        details,
        popup: popupRef.current,
      })
    ) {
      details.cancel();

      return;
    }

    onOpenChange(nextOpen);
  };

  return (
    <Drawer.Root
      onOpenChange={handleDrawerOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setOpenedOnDesktop(null);
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className={
            isDesktop
              ? "fixed inset-0 z-56 flex justify-end"
              : "fixed inset-0 z-56 flex items-end"
          }
        >
          <Drawer.Popup
            className={
              isDesktop
                ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(480px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
            }
            finalFocus={() => resolveFinalFocus(triggerRef.current)}
            initialFocus={() => (isDesktop ? true : popupRef.current)}
            ref={popupRef}
          >
            {isDesktop ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}

            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
              <div className="min-w-0 flex-1">
                <Drawer.Title className="font-display text-display-xs font-semibold text-kumo-strong">
                  {tSending("campaignsStudioReviewAndSend")}
                </Drawer.Title>
                <Drawer.Description className="mt-0.5 text-xs leading-snug text-kumo-subtle">
                  {tSending("campaignsStudioReviewDescription")}
                </Drawer.Description>
              </div>
              <Drawer.Close
                aria-label={tCommon("close")}
                className="mq-press -mt-0.5 -mr-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Drawer.Close>
            </div>

            <Drawer.Content className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-5 pt-4 pb-6 max-sm:px-4 max-sm:pt-3.5 max-sm:pb-6">
              {campaign === null ? (
                <Banner
                  description={tSending(
                    "campaignsStudioReviewDraftNotSavedDescription"
                  )}
                  title={tSending("campaignsStudioReviewDraftNotSavedTitle")}
                  variant="default"
                />
              ) : (
                <>
                  <ReviewDrawerStatusBanners
                    isGone={isGone}
                    problem={problem}
                  />

                  {isGone ? null : (
                    <CampaignPreflight
                      campaign={campaign}
                      connection={connection}
                      connectionsCount={connections.length}
                      count={recipientCount}
                      counted={counted}
                      domain={domain}
                      editHref={`/campaigns/${campaign.id}/edit`}
                      lists={lists}
                      onEditEmail={() => onOpenChange(false)}
                      onOpenSettings={() => {
                        onOpenChange(false);
                        onOpenSettings();
                      }}
                      organization={organization}
                      problem={problem}
                      publicPagesOrigin={publicPagesOrigin}
                      refusal={refusal}
                      segments={segments}
                      snoozedExcluded={snoozedExcluded}
                      trackingDomainRequired={trackingDomainRequired}
                      transactionalDefault={transactionalDefault}
                      trialCap={trialCap}
                    />
                  )}

                  <ReviewSummaryList
                    audienceSummary={audienceSummary}
                    campaign={campaign}
                    connection={connection}
                    counted={counted}
                    deliveryParts={deliveryParts}
                    fromSummary={fromSummary}
                    sizeSummary={sizeSummary}
                  />

                  <LocalePreflightBreakdownSection
                    campaign={campaign}
                    organization={organization}
                    preflightData={
                      serverPreflight.isPlaceholderData
                        ? undefined
                        : serverPreflight.data
                    }
                    preflightPending={
                      serverPreflight.isPending ||
                      serverPreflight.isPlaceholderData
                    }
                    publicPagesOrigin={publicPagesOrigin}
                  />

                  {worstClip !== null && worstClip.estimate.status !== "ok" ? (
                    <EmailClipMeter
                      html={worstClip.html}
                      locale={worstClip.locale}
                      organization={organization}
                      preheader={worstClip.preheader}
                      publicPagesOrigin={publicPagesOrigin}
                      trackClicks={campaign.trackClicks}
                      trackOpens={campaign.trackOpens}
                    />
                  ) : null}

                  <InlineTestSend
                    campaign={campaign}
                    canSendTest={canSendTest}
                    organization={organization}
                  />
                </>
              )}
            </Drawer.Content>

            <ReviewDrawerFooter
              canDeliver={canDeliver}
              isAbTest={
                campaign?.abTest !== null && campaign?.abTest !== undefined
              }
              onOpenSchedule={onOpenSchedule}
              onOpenSend={onOpenSend}
              scheduleButtonRef={scheduleButtonRef}
              sendButtonRef={sendButtonRef}
            />
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
