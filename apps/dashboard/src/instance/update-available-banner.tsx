import { LinkButton } from "@cloudflare/kumo";
import { useRef, useSyncExternalStore } from "react";

import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { ArrowSquareOutIcon } from "../icons/icons.tsx";
import { NoticeBanner } from "../layout/notice-banner.tsx";
import { useInstanceStatus, useUpdateCheck } from "./instance-api.ts";

const DISMISSED_VERSION_KEY = "mailquilt.dismissedUpdateVersion";

const dismissedVersionListeners = new Set<() => void>();
let fallbackDismissedVersion: string | null = null;

const readDismissedVersion = () => {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY);
  } catch {
    return fallbackDismissedVersion;
  }
};

const notifyDismissedVersionListeners = () => {
  for (const listener of dismissedVersionListeners) {
    listener();
  }
};

const writeDismissedVersion = (version: string) => {
  fallbackDismissedVersion = version;

  try {
    localStorage.setItem(DISMISSED_VERSION_KEY, version);
  } catch {
    // WARNING: restricted storage falls back to in-memory dismissal for this tab.
  }

  notifyDismissedVersionListeners();
};

const subscribeToDismissedVersion = (listener: () => void) => {
  dismissedVersionListeners.add(listener);

  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === DISMISSED_VERSION_KEY) {
      listener();
    }
  };

  window.addEventListener("storage", onStorage);

  return () => {
    dismissedVersionListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

const getServerDismissedVersion = () => null;

interface AvailableUpdate {
  readonly currentVersion: string | null;
  readonly latestVersion: string;
  readonly releaseUrl: string | null;
}

/**
 * Resolves an undismissed newer Mailquilt release for self-hosted instance
 * admins. Dismissal state is shared across the account menu update indicator
 * and the `/instance` banner via `mailquilt.dismissedUpdateVersion`.
 */
export const useAvailableUpdate = (enabled: boolean) => {
  const status = useInstanceStatus({ enabled });
  const isSelfHosted = enabled && status.data?.hosted === false;
  const update = useUpdateCheck(isSelfHosted);

  const dismissedVersion = useSyncExternalStore(
    subscribeToDismissedVersion,
    readDismissedVersion,
    getServerDismissedVersion
  );

  const { data } = update;

  const available: AvailableUpdate | null =
    isSelfHosted &&
    data !== undefined &&
    data.updateAvailable &&
    data.latestVersion !== null &&
    dismissedVersion !== data.latestVersion
      ? {
          currentVersion: data.currentVersion,
          latestVersion: data.latestVersion,
          releaseUrl: data.releaseUrl,
        }
      : null;

  return {
    available,
    dismiss: () => {
      if (available !== null) {
        writeDismissedVersion(available.latestVersion);
      }
    },
  };
};

/**
 * Dismissible rounded update banner rendered at the top of `/instance` for
 * self-hosted instance admins when `/api/instance/update` reports a newer
 * Mailquilt release. Hidden on hosted installs and remembers dismissal per
 * version across both `/instance` and the account menu update indicator.
 */
export const UpdateAvailableBanner = () => {
  const { available, dismiss } = useAvailableUpdate(true);
  const noticeRef = useRef<HTMLDivElement>(null);

  if (available === null) {
    return null;
  }

  const { currentVersion, latestVersion, releaseUrl } = available;

  const description =
    currentVersion === null
      ? "Review breaking changes and container notes before upgrading."
      : `Running ${currentVersion}. Review breaking changes and container notes before upgrading.`;

  return (
    <div className="mb-6 max-sm:mb-5" ref={noticeRef}>
      <NoticeBanner
        actions={
          releaseUrl ? (
            <LinkButton
              className="shrink-0 text-kumo-strong max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              external
              href={releaseUrl}
              size="sm"
              variant="secondary"
            >
              Release notes
              <span className="sr-only"> (opens in a new tab)</span>
              <ArrowSquareOutIcon aria-hidden="true" className="size-3.5" />
            </LinkButton>
          ) : undefined
        }
        description={description}
        dismissLabel={`Dismiss update notice for ${latestVersion}`}
        icon={<QuiltStatusBlock tone="accent" />}
        onDismiss={() => {
          if (
            noticeRef.current &&
            document.activeElement instanceof Node &&
            noticeRef.current.contains(document.activeElement)
          ) {
            const target =
              document.querySelector<HTMLElement>("#main") ??
              document.querySelector<HTMLElement>("main") ??
              document.querySelector<HTMLElement>("h1");

            target?.focus({ preventScroll: true });
          }

          dismiss();
        }}
        title={`Version ${latestVersion} is available`}
        variant="default"
      />
    </div>
  );
};
