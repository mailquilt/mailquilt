import { Banner, Popover } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  estimateDeliveredEmailSize,
  GMAIL_CLIP_LIMIT_BYTES,
  postalAddressLine,
} from "@repo/domain";
import type { Organization, RecipientLocale } from "@repo/domain";
import { useMemo, useState } from "react";

import { WarningCircleIcon, XIcon } from "../icons/icons.tsx";
import { MIN_SM_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";

const KIB = 1024;
const LIMIT_KIB = Math.round(GMAIL_CLIP_LIMIT_BYTES / KIB);

const formatClipNumber = (bytes: number) =>
  (Math.ceil((bytes / KIB) * 10) / 10).toFixed(1);

/** Formats a byte count as KiB with one decimal place (matching dashboard `KB` copy). */
export const formatClipKiB = (bytes: number) => `${formatClipNumber(bytes)} KB`;

/** Estimates delivered email size for an Organization using its verified tracking domain when present. */
export const estimateForOrganization = ({
  html,
  locale,
  organization,
  preheader,
  publicPagesOrigin,
  targetKind = "campaign",
  trackClicks,
  trackOpens,
}: {
  readonly html: string;
  readonly locale?: RecipientLocale;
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
    locale: locale ?? organization.recipientLocale,
    preheader,
    publicPagesOrigin,
    targetKind,
    trackClicks,
    trackingDomain,
    trackOpens,
  });
};

const clipBannerTitle = (
  status: "clipping" | "warning",
  estimatedBytes: number
) => {
  const sizeLabel = formatClipKiB(estimatedBytes);

  return status === "clipping"
    ? `Gmail will clip this email (~${sizeLabel})`
    : `Approaching Gmail’s ${LIMIT_KIB} KB clip limit (~${sizeLabel})`;
};

const clipBannerDescription = ({
  clickTrackingDeltaBytes,
  secondaryLabel,
  secondaryOverLimit,
  secondaryTitle,
  status,
  trackedLinkCount,
}: {
  readonly clickTrackingDeltaBytes: number;
  readonly secondaryLabel?: string;
  readonly secondaryOverLimit: boolean;
  readonly secondaryTitle?: string;
  readonly status: "clipping" | "warning";
  readonly trackedLinkCount: number;
}) => {
  const guidance =
    status === "clipping"
      ? `Gmail hides footers and unsubscribe links over ${LIMIT_KIB} KB behind “View entire message”. Trim markup or remove unused styles before sending.`
      : "Trim repeated markup so Gmail keeps the unsubscribe footer visible.";

  const hasTracking = clickTrackingDeltaBytes > 0;

  const trackingPrefix = hasTracking
    ? `Includes ~${formatClipKiB(clickTrackingDeltaBytes)} for ${trackedLinkCount} tracked ${trackedLinkCount === 1 ? "link" : "links"}`
    : null;

  const secondarySpan =
    secondaryLabel === undefined ? null : (
      <span
        data-over-limit={secondaryOverLimit ? "true" : undefined}
        title={secondaryTitle}
      >
        {secondaryLabel}
      </span>
    );

  if (trackingPrefix !== null && secondarySpan !== null) {
    return (
      <>
        {trackingPrefix} ({secondarySpan}). {guidance}
      </>
    );
  }

  if (trackingPrefix !== null) {
    return `${trackingPrefix}. ${guidance}`;
  }

  if (secondarySpan !== null) {
    return (
      <>
        {secondarySpan}. {guidance}
      </>
    );
  }

  return guidance;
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

const EmailClipSecondarySpan = ({
  label,
  overLimit,
  title,
}: {
  readonly label: string;
  readonly overLimit: boolean;
  readonly title?: string;
}) => (
  <>
    {", "}
    <span
      className={overLimit ? "font-medium text-kumo-danger" : undefined}
      data-over-limit={overLimit ? "true" : undefined}
      title={title}
    >
      {label}
    </span>
  </>
);

const EmailClipInlineReadout = ({
  compact,
  secondaryLabel,
  secondaryOverLimit,
  secondaryTitle,
  status,
  totalBytes,
}: {
  readonly compact: boolean;
  readonly secondaryLabel?: string;
  readonly secondaryOverLimit: boolean;
  readonly secondaryTitle?: string;
  readonly status: "clipping" | "ok" | "warning";
  readonly totalBytes: number;
}) => (
  <p
    className={`text-xs leading-snug tabular-nums ${compact ? "break-words" : ""} ${meterToneClass(status)}`.trim()}
  >
    {`Est. ~${formatClipNumber(totalBytes)} / ${LIMIT_KIB} KB Gmail clip`}
    {secondaryLabel === undefined ? null : (
      <EmailClipSecondarySpan
        label={secondaryLabel}
        overLimit={secondaryOverLimit}
        title={secondaryTitle}
      />
    )}
    {status === "ok" ? null : `, ${meterStatusLabel(status)}`}
  </p>
);

/**
 * Displays the estimated post-tracking delivered HTML size against Gmail's
 * 102 KiB clipping threshold, including preheader, footer, open pixel, and
 * click-tracking link expansion. Renders a single quiet tabular line when
 * healthy and escalates to a single `<Banner>` when approaching or exceeding
 * the clip limit (or a compact single-line warning when `showBanner` is false).
 */
export const EmailClipMeter = ({
  className,
  compact = false,
  html,
  locale,
  organization,
  preheader,
  publicPagesOrigin,
  secondaryLabel,
  secondaryOverLimit = false,
  secondaryTitle,
  showBanner = true,
  targetKind = "campaign",
  trackClicks,
  trackOpens,
}: {
  readonly className?: string;
  readonly compact?: boolean;
  readonly html: string;
  readonly locale?: RecipientLocale;
  readonly organization: Organization;
  readonly preheader?: string | null;
  readonly publicPagesOrigin?: string | null;
  readonly secondaryLabel?: string;
  readonly secondaryOverLimit?: boolean;
  readonly secondaryTitle?: string;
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
            locale,
            organization,
            preheader,
            publicPagesOrigin,
            targetKind,
            trackClicks,
            trackOpens,
          }),
    [
      html,
      locale,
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
    return secondaryLabel === undefined ? null : (
      <p
        className={`text-xs tabular-nums ${secondaryOverLimit ? "font-medium text-kumo-danger" : "text-kumo-subtle"} ${className ?? ""}`.trim()}
        data-over-limit={secondaryOverLimit ? "true" : undefined}
        title={secondaryTitle}
      >
        {secondaryLabel}
      </p>
    );
  }

  const liveAnnouncement =
    estimate.status !== "ok" || hasWarned
      ? meterStatusLabel(estimate.status)
      : "";

  return (
    <div className={className}>
      <span aria-atomic="true" aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </span>
      {estimate.status !== "ok" && showBanner ? (
        <Banner
          description={clipBannerDescription({
            clickTrackingDeltaBytes: estimate.clickTrackingDeltaBytes,
            secondaryLabel,
            secondaryOverLimit,
            secondaryTitle,
            status: estimate.status,
            trackedLinkCount: estimate.trackedLinkCount,
          })}
          title={clipBannerTitle(estimate.status, estimate.totalBytes)}
          variant={estimate.status === "clipping" ? "error" : "alert"}
        />
      ) : (
        <EmailClipInlineReadout
          compact={compact}
          secondaryLabel={secondaryLabel}
          secondaryOverLimit={secondaryOverLimit}
          secondaryTitle={secondaryTitle}
          status={estimate.status}
          totalBytes={estimate.totalBytes}
        />
      )}
    </div>
  );
};

/**
 * Single-surface Gmail clip readout for Campaign Studio's top bar:
 * renders quiet tabular text (`~14.2 KB`) when healthy and escalates in place
 * to a compact alert/danger trigger button (`! ~108.4 KB (clips in Gmail)`)
 * with an anchored Kumo `Popover` showing tracked-link overhead and guidance —
 * 0px layout shift while typing.
 */
export const StudioEmailClipMeter = ({
  html,
  locale,
  organization,
  preheader,
  publicPagesOrigin,
  trackClicks,
  trackOpens,
}: {
  readonly html: string;
  readonly locale?: RecipientLocale;
  readonly organization: Organization;
  readonly preheader?: string | null;
  readonly publicPagesOrigin?: string | null;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const isDesktop = useMediaQuery(MIN_SM_QUERY, true);

  const estimate = useMemo(
    () =>
      html.trim() === ""
        ? null
        : estimateForOrganization({
            html,
            locale,
            organization,
            preheader,
            publicPagesOrigin,
            targetKind: "campaign",
            trackClicks,
            trackOpens,
          }),
    [
      html,
      locale,
      organization,
      preheader,
      publicPagesOrigin,
      trackClicks,
      trackOpens,
    ]
  );

  if (estimate === null) {
    return null;
  }

  const sizeLabel = `~${formatClipKiB(estimate.totalBytes)}`;

  if (estimate.status === "ok") {
    return (
      <span
        className="shrink-0 text-xs text-kumo-subtle tabular-nums"
        title={`Estimated delivered size (${LIMIT_KIB} KB Gmail clip limit)`}
      >
        {sizeLabel}
      </span>
    );
  }

  const isClipping = estimate.status === "clipping";

  const triggerSuffix = isClipping
    ? " (clips in Gmail)"
    : " (near Gmail limit)";

  const triggerClasses = isClipping
    ? "border-kumo-danger/40 bg-kumo-danger-tint text-kumo-danger hover:bg-kumo-danger-tint"
    : "border-(--mq-warning-border) bg-(--mq-warning-tint) text-(--mq-warning-text)";

  const trackingSummary =
    estimate.clickTrackingDeltaBytes > 0
      ? `Includes ~${formatClipKiB(estimate.clickTrackingDeltaBytes)} for ${estimate.trackedLinkCount} tracked ${estimate.trackedLinkCount === 1 ? "link" : "links"}. `
      : "";

  const detailTitle = clipBannerTitle(estimate.status, estimate.totalBytes);
  const detailDescription = `${trackingSummary}Gmail hides footers over ${LIMIT_KIB} KB. Full preflight details also appear in Review & send.`;

  if (!isDesktop) {
    return (
      <Drawer.Root onOpenChange={setOpen} open={open} swipeDirection="down">
        <button
          aria-expanded={open}
          aria-label={detailTitle}
          className={`mq-press inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-xs font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus ${triggerClasses}`}
          onClick={() => setOpen(true)}
          type="button"
        >
          <WarningCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{sizeLabel}</span>
        </button>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 z-55 bg-(--mq-scrim) opacity-100 transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
          <Drawer.Viewport className="fixed inset-0 z-56 flex items-end">
            <Drawer.Popup className="mq-sheet-popup flex w-full flex-col rounded-t-2xl border-t border-kumo-line bg-kumo-base pb-2 shadow-2xl transition-transform duration-200 ease-out outline-none data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full">
              <div className="flex justify-center pt-2.5 pb-1">
                <span
                  aria-hidden="true"
                  className="h-1 w-9 rounded-full bg-kumo-line"
                />
              </div>
              <div className="flex items-start justify-between gap-3 px-5 pt-2 pb-5">
                <div className="min-w-0 flex-1">
                  <Drawer.Title
                    className={`text-base font-semibold ${isClipping ? "text-kumo-danger" : "text-(--mq-warning-text)"}`}
                  >
                    {detailTitle}
                  </Drawer.Title>
                  <Drawer.Description className="mt-1.5 text-sm leading-relaxed text-kumo-subtle">
                    {detailDescription}
                  </Drawer.Description>
                </div>
                <Drawer.Close
                  aria-label="Close message size details"
                  className="mq-press -mt-1 -mr-1.5 inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </Drawer.Close>
              </div>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    );
  }

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Popover.Trigger
        aria-label={detailTitle}
        className={`mq-press inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus ${triggerClasses}`}
        type="button"
      >
        <WarningCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span>
          {sizeLabel}
          <span className="hidden sm:inline">{triggerSuffix}</span>
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" side="bottom" sideOffset={6}>
          <Popover.Popup className="z-62 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-kumo-line bg-kumo-base p-3.5 shadow-lg outline-none">
            <p
              className={`text-sm font-semibold ${isClipping ? "text-kumo-danger" : "text-(--mq-warning-text)"}`}
            >
              {detailTitle}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-kumo-subtle">
              {detailDescription}
            </p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover>
  );
};
