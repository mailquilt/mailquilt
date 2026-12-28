import type { Button } from "@cloudflare/kumo";
import { useLayoutEffect, useRef } from "react";

import { failedWithoutRealData } from "../api.ts";
import { BusyButton } from "../layout/busy-button.tsx";

/**
 * Whether the recipient count failed: also while it's asked for again, when
 * TanStack Query clears the error of a query that has no data yet. Shown as
 * failed until it comes, it's never drawn as a count it doesn't have.
 */
export const failedToCount = (count: {
  readonly isError: boolean;
  readonly data: number | undefined;
  readonly errorUpdatedAt: number;
  readonly isPlaceholderData: boolean;
}) => failedWithoutRealData(count) || count.isError;

// WARNING: Try again leaves the page once the count comes; this runs while it's still there, so focus moves to the element around it that takes focus (`tabIndex={-1}`) rather than dropping to the page. Its ref may not be attached yet when this first runs, so it's found in the page.
/** Asks for the recipient count again after it failed; "Trying again…" while it does. */
export const TryAgain = ({
  className,
  onRetry,
  retrying,
  size,
}: {
  className?: string;
  onRetry: () => void;
  retrying: boolean;
  size?: React.ComponentProps<typeof Button>["size"];
}) => {
  const button = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const node = button.current;
    const holder = node?.parentElement?.closest<HTMLElement>('[tabindex="-1"]');

    return () => {
      if (node !== null && node === document.activeElement) {
        holder?.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <BusyButton
      busy={retrying}
      busyLabel="Trying again…"
      className={className}
      onClick={onRetry}
      ref={button}
      size={size}
      type="button"
      variant="secondary"
    >
      Try again
    </BusyButton>
  );
};
