import { Banner, Button } from "@cloudflare/kumo";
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
      <Banner
        action={
          <div className="flex flex-wrap items-center gap-2">
            {data.releaseUrl ? (
              <a
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-kumo-line bg-kumo-control px-2.5 text-xs font-medium text-kumo-strong hover:bg-kumo-tint"
                href={data.releaseUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                Release notes
                <ArrowSquareOutIcon aria-hidden="true" className="size-3.5" />
              </a>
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
        }
        description={`Mailquilt ${latest} is available${currentPart}. Pull the new release or set DISABLE_UPDATE_CHECK=true to hide update checks.`}
        title="Update available"
        variant="default"
      />
    </div>
  );
};
