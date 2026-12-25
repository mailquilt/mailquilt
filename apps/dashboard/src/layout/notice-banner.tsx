import { Banner, Button } from "@cloudflare/kumo";

import { WarningCircleIcon, WarningIcon, XIcon } from "../icons/icons.tsx";

/** Responsive class for multiple action buttons inside a `NoticeBanner`. */
export const BANNER_ACTION_CLASS =
  "max-sm:h-10 max-sm:min-w-fit max-sm:flex-1 max-sm:justify-center max-sm:text-base max-sm:whitespace-nowrap";

/** Responsive class for a single action button inside a `NoticeBanner`. */
export const BANNER_SINGLE_ACTION_CLASS =
  "shrink-0 max-sm:h-10 max-sm:w-full max-sm:justify-center max-sm:text-base";

interface NoticeBannerProps {
  readonly actions?: React.ReactNode;
  readonly description?: React.ReactNode;
  readonly dismissLabel?: string;
  readonly onDismiss?: () => void;
  readonly role?: "alert" | "status";
  readonly title: React.ReactNode;
  readonly variant: "alert" | "error";
}

/**
 * Shared rounded alert/error banner wrapping Kumo's `Banner` with a single-DOM
 * CSS Grid layout: full-width description and actions beneath the header row on
 * phones, and centered trailing controls beside the copy on `sm:` and wider.
 */
export const NoticeBanner = ({
  actions,
  description,
  dismissLabel = "Dismiss",
  onDismiss,
  role,
  title,
  variant,
}: NoticeBannerProps) => {
  const hasDescription = description !== undefined;
  const hasActions = actions !== undefined;
  const hasDismiss = onDismiss !== undefined;

  const mobileCols = hasDismiss
    ? "grid-cols-[1rem_minmax(0,1fr)_auto]"
    : "grid-cols-[1rem_minmax(0,1fr)]";

  let desktopCols = "sm:grid-cols-[1rem_minmax(0,1fr)]";

  if (hasActions && hasDismiss) {
    desktopCols = "sm:grid-cols-[1rem_minmax(0,1fr)_auto_auto]";
  } else if (hasActions || hasDismiss) {
    desktopCols = "sm:grid-cols-[1rem_minmax(0,1fr)_auto]";
  }

  const iconClass = hasDescription
    ? "col-start-1 row-start-1 mt-0.5 size-4 shrink-0 sm:row-span-2 sm:self-start"
    : "col-start-1 row-start-1 mt-0.5 size-4 shrink-0 sm:mt-0 sm:row-span-2 sm:self-center";

  const titleClass = hasDescription
    ? "col-start-2 row-start-1 text-base leading-snug font-semibold wrap-anywhere sm:col-start-2 sm:row-start-1"
    : "col-start-2 row-start-1 text-base leading-snug font-semibold wrap-anywhere sm:col-start-2 sm:row-start-1 sm:row-span-2 sm:self-center";

  const dismissColClass = hasActions
    ? "sm:col-start-4 sm:ml-1.5"
    : "sm:col-start-3 sm:ml-4";

  return (
    <Banner role={role} variant={variant}>
      <div
        className={`grid min-w-0 flex-1 ${mobileCols} items-start gap-x-2.5 ${desktopCols}${hasDescription ? "" : " sm:items-center"}`}
      >
        {variant === "error" ? (
          <WarningCircleIcon aria-hidden="true" className={iconClass} />
        ) : (
          <WarningIcon aria-hidden="true" className={iconClass} />
        )}
        <p className={titleClass}>{title}</p>
        {hasDescription ? (
          <p className="col-start-2 -col-end-1 row-start-2 mt-0.5 text-sm leading-snug text-pretty wrap-anywhere sm:col-span-1 sm:col-start-2 sm:row-start-2">
            {description}
          </p>
        ) : null}
        {hasActions ? (
          <div
            className={`col-span-full ${hasDescription ? "row-start-3" : "row-start-2"} mt-3 flex flex-wrap items-center gap-2 sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:ml-4 sm:self-center`}
          >
            {actions}
          </div>
        ) : null}
        {hasDismiss ? (
          <div
            className={`col-start-3 row-start-1 -mt-1 -mr-1.5 ${dismissColClass} sm:row-span-2 sm:row-start-1 sm:mt-0 sm:mr-0 sm:self-center`}
          >
            <Button
              aria-label={dismissLabel}
              className="size-8 shrink-0 justify-center px-0 text-current max-sm:size-9"
              onClick={onDismiss}
              size="xs"
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        ) : null}
      </div>
    </Banner>
  );
};

/**
 * Shell-level `NoticeBanner` aligned to `.mq-page` gutters and width caps
 * (`44rem` on Setup, `54rem` on `.mq-capped`, full width on wide pages).
 */
export const ShellBanner = (props: NoticeBannerProps) => (
  <div className="mq-shell-banner mx-auto w-full max-w-[96rem] px-(--gutter) pt-5 max-sm:pt-4">
    <NoticeBanner {...props} />
  </div>
);
