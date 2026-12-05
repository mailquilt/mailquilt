import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import { useRef, useState } from "react";

import { ArrowSquareOutIcon, XIcon } from "../icons/icons.tsx";
import { useUpdateCheck } from "./instance-api.ts";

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
 * Dismissible notice in the app shell for instance admins when `/api/instance/update`
 * reports a newer Mailquilt release (#40). Remembers dismissal per version.
 */
export const UpdateAvailableBanner = () => {
  const update = useUpdateCheck(true);

  const bannerRef = useRef<HTMLDivElement>(null);

  const [dismissedVersion, setDismissedVersion] = useState<string | null>(
    readDismissedVersion
  );

  const { data } = update;

  if (
    !data ||
    !data.updateAvailable ||
    !data.latestVersion ||
    dismissedVersion === data.latestVersion
  ) {
    return null;
  }

  const latest = data.latestVersion;

  const currentPart = data.currentVersion
    ? ` (you’re running ${data.currentVersion})`
    : "";

  return (
    <div
      className="mx-auto w-full max-w-[96rem] px-(--gutter) pt-4"
      ref={bannerRef}
    >
      <Banner variant="default">
        <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="leading-snug font-medium">Update available</p>
            <p className="text-sm leading-snug break-words text-kumo-subtle">
              Mailquilt {latest} is available{currentPart}. Pull the new release
              or set{" "}
              <code className="font-mono break-all">
                DISABLE_UPDATE_CHECK=true
              </code>{" "}
              to hide update checks.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {data.releaseUrl ? (
              <LinkButton
                href={data.releaseUrl}
                rel="noopener noreferrer"
                size="sm"
                target="_blank"
                variant="secondary"
              >
                Release notes
                <ArrowSquareOutIcon aria-hidden="true" className="size-3.5" />
              </LinkButton>
            ) : null}
            <Button
              aria-label={`Dismiss update notice for ${latest}`}
              onClick={() => {
                if (
                  bannerRef.current &&
                  document.activeElement instanceof Node &&
                  bannerRef.current.contains(document.activeElement)
                ) {
                  const target =
                    document.querySelector<HTMLElement>("#main") ??
                    document.querySelector<HTMLElement>("main") ??
                    document.querySelector<HTMLElement>("h1");

                  target?.focus({ preventScroll: true });
                }

                writeDismissedVersion(latest);
                setDismissedVersion(latest);
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
              Dismiss
            </Button>
          </div>
        </div>
      </Banner>
    </div>
  );
};
