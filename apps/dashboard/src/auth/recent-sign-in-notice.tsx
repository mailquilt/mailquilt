import { Banner, Button } from "@cloudflare/kumo";
import { RECENT_SIGN_IN_WINDOW_MINUTES } from "@repo/domain";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { useOptionalAccount } from "../layout/session-gates.tsx";
import { StepUpReauthDialog } from "./step-up-dialog.tsx";

const FRESH_SESSION_SAFETY_MS = (RECENT_SIGN_IN_WINDOW_MINUTES - 1) * 60_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

const parseSignedInAtMs = (value: Date | string | undefined) => {
  if (value === undefined) {
    return null;
  }

  const ms = value instanceof Date ? value.getTime() : Date.parse(value);

  return Number.isNaN(ms) ? null : ms;
};

const useSessionFreshness = (signedInAt: Date | string | undefined) => {
  const signedInAtMs = parseSignedInAtMs(signedInAt);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const effectiveNowMs =
    signedInAtMs === null ? nowMs : Math.max(nowMs, signedInAtMs);

  const remainingFreshMs =
    signedInAtMs === null
      ? null
      : signedInAtMs + FRESH_SESSION_SAFETY_MS - effectiveNowMs;

  useEffect(() => {
    if (signedInAtMs === null) {
      return;
    }

    const remaining = signedInAtMs + FRESH_SESSION_SAFETY_MS - Date.now();
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, remaining + 50));

    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, delay);

    return () => clearTimeout(timer);
  }, [signedInAtMs]);

  if (remainingFreshMs === null) {
    return "unknown" as const;
  }

  return remainingFreshMs > 0 ? ("fresh" as const) : ("stale" as const);
};

const PARENT_DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

const FOCUSABLE_IN_DIALOG_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

const pickPostConfirmFocusTarget = (
  parentDialog: HTMLElement | null,
  excludedTrigger: HTMLElement | null,
  fallbackTarget: HTMLElement | null = null
) => {
  if (parentDialog?.isConnected) {
    for (const candidate of parentDialog.querySelectorAll<HTMLElement>(
      FOCUSABLE_IN_DIALOG_SELECTOR
    )) {
      if (candidate !== excludedTrigger && !candidate.closest("[inert]")) {
        return candidate;
      }
    }

    return parentDialog;
  }

  return fallbackTarget?.isConnected ? fallbackTarget : null;
};

/**
 * Upfront notice explaining that a sensitive action enforces Mailquilt's
 * 10-minute recent sign-in requirement. Hidden while the current session is
 * still fresh, and promoted with `"Confirm sign-in"` once stale.
 */
export const RecentSignInDisclosure = ({
  action,
  onConfirmed,
  showAction = false,
}: {
  readonly action?: string;
  readonly onConfirmed?: () => void;
  readonly showAction?: boolean;
}) => {
  const t = useT("homeAuth");
  const account = useOptionalAccount();
  const freshness = useSessionFreshness(account?.signedInAt);
  const dialog = useDialog();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const finalFocusRef = useRef<HTMLElement | null>(null);
  const parentDialogRef = useRef<HTMLElement | null>(null);

  const isFresh = freshness === "fresh";
  const isStale = freshness === "stale";

  const requirement =
    action === undefined
      ? t("authRecentSignInRequiredGeneric", {
          minutes: RECENT_SIGN_IN_WINDOW_MINUTES,
        })
      : t("authRecentSignInRequiredWithAction", {
          action,
          minutes: RECENT_SIGN_IN_WINDOW_MINUTES,
        });

  const description = isStale
    ? t("authRecentSignInNeededPrefix", { requirement })
    : requirement;

  const openStepUp = () => {
    const trigger = triggerRef.current;
    parentDialogRef.current =
      trigger?.closest<HTMLElement>(PARENT_DIALOG_SELECTOR) ?? null;
    finalFocusRef.current = trigger;
    dialog.setOpen(true);
  };

  return (
    <>
      {isFresh ? null : (
        <Banner variant={isStale ? "alert" : "secondary"}>
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2.5">
            <p className="text-sm leading-snug">{description}</p>
            {showAction || isStale ? (
              <Button
                onClick={openStepUp}
                ref={triggerRef}
                size="sm"
                type="button"
                variant="secondary"
              >
                {t("authRecentSignInConfirmAction")}
              </Button>
            ) : null}
          </div>
        </Banner>
      )}
      <StepUpReauthDialog
        action={action}
        finalFocus={finalFocusRef}
        key={dialog.key}
        onConfirmed={() => {
          finalFocusRef.current = pickPostConfirmFocusTarget(
            parentDialogRef.current,
            triggerRef.current
          );
          onConfirmed?.();
        }}
        onExited={dialog.handleExited}
        onOpenChange={dialog.handleOpenChange}
        open={dialog.open}
      />
    </>
  );
};

/**
 * Error banner rendered when an endpoint returns `RecentSignInRequired`,
 * pairing plain-English guidance with an in-place `"Confirm sign-in"` action.
 */
export const RecentSignInErrorBanner = ({
  action,
  message,
  onConfirmed,
}: {
  readonly action?: string;
  readonly message: string;
  readonly onConfirmed?: () => void;
}) => {
  const t = useT("homeAuth");
  const account = useOptionalAccount();
  const freshness = useSessionFreshness(account?.signedInAt);
  const dialog = useDialog();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmedBannerRef = useRef<HTMLOutputElement>(null);
  const finalFocusRef = useRef<HTMLElement | null>(null);
  const parentDialogRef = useRef<HTMLElement | null>(null);

  const [confirmedForMessage, setConfirmedForMessage] = useState<string | null>(
    null
  );

  const [previousFreshness, setPreviousFreshness] = useState(freshness);

  if (previousFreshness !== freshness) {
    setPreviousFreshness(freshness);

    if (previousFreshness === "fresh" && freshness === "stale") {
      setConfirmedForMessage(null);
    }
  }

  const isConfirmed = confirmedForMessage === message;

  useLayoutEffect(() => {
    if (isConfirmed && parentDialogRef.current === null) {
      finalFocusRef.current = confirmedBannerRef.current;
    }
  }, [isConfirmed]);

  const openStepUp = () => {
    const trigger = triggerRef.current;
    parentDialogRef.current =
      trigger?.closest<HTMLElement>(PARENT_DIALOG_SELECTOR) ?? null;
    finalFocusRef.current = trigger;
    dialog.setOpen(true);
  };

  return (
    <>
      {isConfirmed ? (
        <Banner variant="secondary">
          <output
            className="text-sm leading-snug focus:outline-none"
            ref={confirmedBannerRef}
            tabIndex={-1}
          >
            {t("authRecentSignInConfirmed")}
          </output>
        </Banner>
      ) : (
        <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2.5">
            <p className="text-sm leading-snug font-medium">{message}</p>
            <Button
              onClick={openStepUp}
              ref={triggerRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              {t("authRecentSignInConfirmAction")}
            </Button>
          </div>
        </Banner>
      )}
      <StepUpReauthDialog
        action={action}
        finalFocus={finalFocusRef}
        key={dialog.key}
        onConfirmed={() => {
          finalFocusRef.current = pickPostConfirmFocusTarget(
            parentDialogRef.current,
            triggerRef.current,
            confirmedBannerRef.current
          );
          setConfirmedForMessage(message);
          onConfirmed?.();
        }}
        onExited={dialog.handleExited}
        onOpenChange={dialog.handleOpenChange}
        open={dialog.open}
      />
    </>
  );
};
