import { useRef, useState } from "react";

import { ArrowSquareOutIcon, XIcon } from "../icons/icons.tsx";
import { useInstanceStatus, useUpdateCheck } from "./instance-api.ts";

const DISMISSED_VERSION_KEY = "mailquilt.dismissedUpdateVersion";

const readDismissedVersion = () => {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY);
  } catch {
    return null;
  }
};

const writeDismissedVersion = (version: string) => {
  try {
    localStorage.setItem(DISMISSED_VERSION_KEY, version);

    return true;
  } catch {
    return false;
  }
};

/**
 * Compact, dismissible update notice in the sidebar footer for self-hosted
 * instance admins when `/api/instance/update` reports a newer Mailquilt
 * release (#40). Hidden on hosted installs and remembers dismissal per version.
 */
export const UpdateAvailableBanner = () => {
  const status = useInstanceStatus();
  const isSelfHosted = status.data?.hosted === false;
  const update = useUpdateCheck(isSelfHosted);

  const noticeRef = useRef<HTMLElement>(null);

  const [dismissedVersion, setDismissedVersion] = useState<string | null>(
    readDismissedVersion
  );

  const { data } = update;

  if (
    !isSelfHosted ||
    !data ||
    !data.updateAvailable ||
    !data.latestVersion ||
    dismissedVersion === data.latestVersion
  ) {
    return null;
  }

  const latest = data.latestVersion;

  return (
    <aside
      aria-label="Update available"
      className="mq-frame-notice flex flex-col gap-1.5 rounded-lg border border-(--mq-frame-line) bg-(--mq-frame-hover) px-2.5 py-2 text-xs text-kumo-default"
      ref={noticeRef}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium text-kumo-strong">
          Update available, {latest}
        </span>
        <button
          aria-label={`Dismiss update notice for ${latest}`}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded text-kumo-subtle hover:bg-(--mq-frame-active) hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          onClick={() => {
            if (
              noticeRef.current &&
              document.activeElement instanceof Node &&
              noticeRef.current.contains(document.activeElement)
            ) {
              const mobileDrawer = noticeRef.current.closest(
                '[data-sidebar="sidebar"][data-mobile]'
              );

              const target =
                mobileDrawer?.querySelector<HTMLElement>(
                  '[data-sidebar="close"]'
                ) ??
                document.querySelector<HTMLElement>("#main") ??
                document.querySelector<HTMLElement>("main") ??
                document.querySelector<HTMLElement>("h1");

              target?.focus({ preventScroll: true });
            }

            writeDismissedVersion(latest);
            setDismissedVersion(latest);
          }}
          type="button"
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      </div>
      {data.releaseUrl ? (
        <a
          className="inline-flex w-fit items-center gap-1 text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          href={data.releaseUrl}
          rel="noopener noreferrer"
          target="_blank"
        >
          Release notes
          <span className="sr-only"> (opens in a new tab)</span>
          <ArrowSquareOutIcon aria-hidden="true" className="size-3" />
        </a>
      ) : null}
    </aside>
  );
};
