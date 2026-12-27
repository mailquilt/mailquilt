import { Banner } from "@cloudflare/kumo";
import {
  estimateDeliveredEmailSize,
  GMAIL_CLIP_LIMIT_BYTES,
  postalAddressLine,
} from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useMemo, useState } from "react";
import type { CSSProperties } from "react";

const KIB = 1024;
const LIMIT_KIB = Math.round(GMAIL_CLIP_LIMIT_BYTES / KIB);

/** Formats a byte count as KiB with one decimal place (matching dashboard `KB` copy). */
export const formatClipKiB = (bytes: number) =>
  `${(Math.ceil((bytes / KIB) * 10) / 10).toFixed(1)} KB`;

/** Estimates delivered email size for an Organization using its verified tracking domain when present. */
export const estimateForOrganization = ({
  html,
  organization,
  preheader,
  publicPagesOrigin,
  targetKind = "campaign",
  trackClicks,
  trackOpens,
}: {
  readonly html: string;
  readonly organization: Organization;
  readonly preheader?: string | null;
  readonly publicPagesOrigin?: string | null;
  readonly targetKind?: "automation" | "campaign";
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}) => {
  const addressLine =
    organization.postalAddress === null
      ? null
      : postalAddressLine(organization.name, organization.postalAddress);

  const trackingDomain =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt !== null
      ? organization.trackingDomain
      : null;

  return estimateDeliveredEmailSize({
    addressLine,
    html,
    legalFooter: organization.legalFooter,
    locale: organization.recipientLocale,
    preheader,
    publicPagesOrigin,
    targetKind,
    trackClicks,
    trackingDomain,
    trackOpens,
  });
};

const clipBannerCopy = ({
  clickTrackingDeltaBytes,
  estimatedBytes,
  status,
  trackedLinkCount,
}: {
  readonly clickTrackingDeltaBytes: number;
  readonly estimatedBytes: number;
  readonly status: "clipping" | "warning";
  readonly trackedLinkCount: number;
}) => {
  const sizeLabel = formatClipKiB(estimatedBytes);

  const trackingNote =
    clickTrackingDeltaBytes > 0
      ? ` Click tracking across ${trackedLinkCount} ${trackedLinkCount === 1 ? "link" : "links"} adds about ${formatClipKiB(clickTrackingDeltaBytes)}.`
      : "";

  if (status === "clipping") {
    return {
      description: `Gmail clips messages over ${LIMIT_KIB} KB, hiding footers and unsubscribe links behind a “View entire message” link.${trackingNote} Trim markup or remove unused styles before sending.`,
      title: `Gmail will clip this email (~${sizeLabel})`,
    };
  }

  return {
    description: `Gmail clips messages over ${LIMIT_KIB} KB and hides footers and unsubscribe links.${trackingNote} Keep markup lean so personalization doesn’t push it over the limit.`,
    title: `Approaching Gmail’s ${LIMIT_KIB} KB clip limit (~${sizeLabel})`,
  };
};

const meterStatusLabel = (status: "clipping" | "ok" | "warning") => {
  if (status === "clipping") {
    return `Over ${LIMIT_KIB} KB, Gmail will clip`;
  }

  if (status === "warning") {
    return `Near ${LIMIT_KIB} KB clip limit`;
  }

  return "Within Gmail clip limit";
};

const meterToneClass = (status: "clipping" | "ok" | "warning") => {
  if (status === "clipping") {
    return "font-medium text-kumo-danger";
  }

  if (status === "warning") {
    return "font-medium text-(--mq-warning-text)";
  }

  return "text-kumo-subtle";
};

const meterBarClass = (status: "clipping" | "ok" | "warning") => {
  if (status === "clipping") {
    return "bg-kumo-danger";
  }

  if (status === "warning") {
    return "bg-(--mq-warn)";
  }

  return "bg-(--mq-block-ink)";
};

/**
 * Displays the estimated post-tracking delivered HTML size against Gmail's
 * 102 KiB clipping threshold, including preheader, footer, open pixel, and
 * click-tracking link expansion.
 */
export const EmailClipMeter = ({
  compact = false,
  html,
  organization,
  preheader,
  publicPagesOrigin,
  showBanner = true,
  targetKind = "campaign",
  trackClicks,
  trackOpens,
}: {
  readonly compact?: boolean;
  readonly html: string;
  readonly organization: Organization;
  readonly preheader?: string | null;
  readonly publicPagesOrigin?: string | null;
  readonly showBanner?: boolean;
  readonly targetKind?: "automation" | "campaign";
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}) => {
  const [hasWarned, setHasWarned] = useState(false);

  const estimate = useMemo(
    () =>
      html.trim() === ""
        ? null
        : estimateForOrganization({
            html,
            organization,
            preheader,
            publicPagesOrigin,
            targetKind,
            trackClicks,
            trackOpens,
          }),
    [
      html,
      organization,
      preheader,
      publicPagesOrigin,
      targetKind,
      trackClicks,
      trackOpens,
    ]
  );

  if (estimate !== null && estimate.status !== "ok" && !hasWarned) {
    setHasWarned(true);
  }

  if (estimate === null) {
    return null;
  }

  const ratio = Math.min(
    100,
    Math.round((estimate.totalBytes / GMAIL_CLIP_LIMIT_BYTES) * 100)
  );

  const trackingCaption =
    estimate.clickTrackingDeltaBytes > 0
      ? ` (+${formatClipKiB(estimate.clickTrackingDeltaBytes)} for ${estimate.trackedLinkCount} tracked ${estimate.trackedLinkCount === 1 ? "link" : "links"})`
      : "";

  const alertCopy =
    estimate.status === "ok"
      ? null
      : clipBannerCopy({
          clickTrackingDeltaBytes: estimate.clickTrackingDeltaBytes,
          estimatedBytes: estimate.totalBytes,
          status: estimate.status,
          trackedLinkCount: estimate.trackedLinkCount,
        });

  const liveAnnouncement =
    estimate.status !== "ok" || hasWarned
      ? meterStatusLabel(estimate.status)
      : "";

  // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
  const fillShare = { "--mq-share": `${ratio}%` } as CSSProperties;

  return (
    <div className="flex flex-col gap-2">
      <span aria-atomic="true" aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </span>
      <div className="flex flex-col gap-1.5 rounded-lg border border-kumo-hairline bg-kumo-recessed/50 px-3 py-2">
        <div
          className={
            compact
              ? "flex flex-col gap-0.5 text-xs"
              : "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs"
          }
        >
          <span className="text-kumo-default tabular-nums">
            Est. delivered ~{formatClipKiB(estimate.totalBytes)} / {LIMIT_KIB}{" "}
            KB Gmail limit
            {trackingCaption === "" ? null : (
              <span className="text-kumo-subtle">{trackingCaption}</span>
            )}
          </span>
          <span className={`tabular-nums ${meterToneClass(estimate.status)}`}>
            {meterStatusLabel(estimate.status)}
          </span>
        </div>
        <div
          aria-hidden="true"
          className="h-1.5 w-full overflow-hidden rounded-sm bg-kumo-tint"
        >
          <div
            className={`h-full w-(--mq-share) ${meterBarClass(estimate.status)}`}
            style={fillShare}
          />
        </div>
      </div>

      {showBanner && alertCopy !== null ? (
        <Banner
          description={alertCopy.description}
          title={alertCopy.title}
          variant="alert"
        />
      ) : null}
    </div>
  );
};
