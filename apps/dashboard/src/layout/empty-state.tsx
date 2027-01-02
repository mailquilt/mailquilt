import { Empty, Text } from "@cloudflare/kumo";
import { useLayoutEffect, useRef } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { BusyButton } from "./busy-button.tsx";

const EmptyArt = () => (
  <svg
    aria-hidden="true"
    focusable="false"
    height="64"
    viewBox="-4 -8 116 116"
    width="64"
  >
    {(
      [
        [1.5, 13.5],
        [1.5, 65.5],
        [53.5, 65.5],
        [53.5, 13.5],
      ] as const
    ).map(([x, y]) => (
      <rect
        className="stroke-(--mq-logo-slot)"
        fill="none"
        height="41"
        key={`${x}-${y}`}
        rx="5"
        strokeDasharray="6 4.36"
        strokeWidth="3"
        width="41"
        x={x}
        y={y}
      />
    ))}
    <rect
      className="fill-(--mq-accent)"
      height="44"
      rx="6"
      width="44"
      x="61"
      y="3"
    />
    <polyline
      className="stroke-white"
      fill="none"
      points="68,11 83,24 98,11"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="4.5"
    />
  </svg>
);

/** One dashed slot: a piece that isn't there. */
export const SlotArt = ({ size = 48 }: { size?: number }) => (
  <svg
    aria-hidden="true"
    focusable="false"
    height={size}
    viewBox="0 0 48 48"
    width={size}
  >
    <rect
      className="stroke-(--mq-logo-slot)"
      fill="none"
      height="41"
      rx="5"
      strokeDasharray="6 4.36"
      strokeWidth="3"
      width="41"
      x="3.5"
      y="3.5"
    />
  </svg>
);

/**
 * Kumo's `Empty` layout with an `<h1>` instead of `<h2>`, for standalone
 * states rendered without a `PageHeader` (such as `PageCrash`,
 * `NeedsOrganization`, and non-admin `InstanceSettingsPage`).
 */
export const PageLevelEmpty = ({
  contents,
  description,
  icon,
  title,
}: {
  contents?: React.ReactNode;
  description: string;
  icon: React.ReactNode;
  title: string;
}) => (
  <div className="flex w-full flex-col items-center gap-6 text-kumo-default">
    {icon}
    <div className="flex flex-col items-center gap-2.5">
      <Text
        DANGEROUS_className="font-display"
        as="h1"
        size="lg"
        variant="heading"
      >
        {title}
      </Text>
      <Text
        DANGEROUS_className="max-w-140 text-center text-balance leading-normal"
        size="base"
        variant="secondary"
      >
        {description}
      </Text>
    </div>
    {contents}
  </div>
);

/**
 * In place of rows or content that isn't there yet, on every page: Kumo's
 * Empty without its own box, the quilt picture, what's missing and at most the
 * actions to fill it, the main one first. On phones the actions stack at one
 * width. Pass `headingLevel="h1"` when rendered standalone without a
 * `PageHeader` above it.
 */
export const EmptyState = ({
  actions,
  description,
  headingLevel = "h2",
  icon = "empty",
  title,
}: {
  actions?: React.ReactNode;
  description: string;
  headingLevel?: "h1" | "h2";
  icon?: "empty" | "slot";
  title: string;
}) => {
  const contents =
    actions === undefined ? undefined : (
      <div className="mq-state-actions">{actions}</div>
    );

  const stateIcon = icon === "slot" ? <SlotArt /> : <EmptyArt />;

  return (
    <div className="mq-state">
      {headingLevel === "h1" ? (
        <PageLevelEmpty
          contents={contents}
          description={description}
          icon={stateIcon}
          title={title}
        />
      ) : (
        <Empty
          contents={contents}
          description={description}
          icon={stateIcon}
          title={title}
        />
      )}
    </div>
  );
};

const resolveRestoreTarget = (
  restoreFocusTo: React.RefObject<HTMLElement | null> | undefined
) =>
  restoreFocusTo === undefined
    ? document.querySelector<HTMLElement>("#main")
    : restoreFocusTo.current;

/**
 * In place of what couldn't be loaded, with Try again. The button keeps
 * keyboard focus while it retries: Kumo's loading Button disables itself,
 * which drops focus to the page, so this one says it's busy and changes its
 * label instead. Once what it stood in for loads, focus on Try again moves
 * to `restoreFocusTo` when provided, or the page area (`#main`) otherwise.
 */
export const LoadFailed = ({
  description,
  headingLevel = "h2",
  onRetry,
  restoreFocusTo,
  retrying,
  title,
}: {
  description?: string;
  headingLevel?: "h1" | "h2";
  onRetry: () => void;
  restoreFocusTo?: React.RefObject<HTMLElement | null>;
  retrying: boolean;
  title: string;
}) => {
  const tCommon = useT("common");
  const t = useT("homeAuth");

  const resolvedDescription =
    description ?? t("layoutLoadFailedDefaultDescription");

  const state = useRef<HTMLDivElement>(null);

  // WARNING: this runs while the button is still in the page; once React removes it, the browser has already dropped its focus to the body.
  useLayoutEffect(() => {
    const node = state.current;

    return () => {
      if (node?.contains(document.activeElement)) {
        resolveRestoreTarget(restoreFocusTo)?.focus({ preventScroll: true });
      }
    };
  }, [restoreFocusTo]);

  const contents = (
    <div className="mq-state-actions">
      <BusyButton
        busy={retrying}
        busyLabel={t("layoutTryingAgainBusy")}
        onClick={onRetry}
        type="button"
        variant="secondary"
      >
        {tCommon("tryAgain")}
      </BusyButton>
    </div>
  );

  return (
    <div className="mq-state" ref={state}>
      <p className="sr-only" role="alert">
        {title}. {resolvedDescription}
      </p>
      {headingLevel === "h1" ? (
        <PageLevelEmpty
          contents={contents}
          description={resolvedDescription}
          icon={<SlotArt />}
          title={title}
        />
      ) : (
        <Empty
          contents={contents}
          description={resolvedDescription}
          icon={<SlotArt />}
          title={title}
        />
      )}
    </div>
  );
};

/**
 * The loader: a patch whose four blocks fill in turn. Page-level loaders
 * (`size="md"`) wait 300ms so quick answers never flash; inline loaders
 * (`size="sm"`) render at 14px in `currentColor` for buttons and status rows.
 */
export const PatchLoader = ({
  immediate = false,
  size = "md",
}: {
  readonly immediate?: boolean;
  readonly size?: "md" | "sm";
} = {}) => {
  let loaderClass = "mq-loader mq-loader-patch";

  if (size === "sm") {
    loaderClass = "mq-loader-patch mq-loader-sm shrink-0";
  } else if (immediate) {
    loaderClass = "mq-loader-patch";
  }

  return (
    <span aria-hidden="true" className={loaderClass}>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
};
