import { Banner } from "@cloudflare/kumo";
import { RECENT_SIGN_IN_WINDOW_MINUTES } from "@repo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { useOptionalAccount } from "../layout/session-gates.tsx";
import {
  clearOrganizationForReauth,
  clearRemembered,
  saveOrganizationForReauth,
  useOptionalActiveOrganizationId,
} from "../organizations/organizations.tsx";
import { authClient, authErrorMessage, refreshSession } from "./auth-client.ts";
import { clearVerificationEmail } from "./check-inbox.tsx";
import {
  clearSignInReturnPath,
  safeNextPath,
  saveSignInReturnPath,
} from "./next-path.ts";

class SignOutAndReturnError extends Error {
  readonly authError: {
    readonly code?: string | undefined;
    readonly status?: number | undefined;
  };

  constructor(
    message: string,
    authError: {
      readonly code?: string | undefined;
      readonly status?: number | undefined;
    }
  ) {
    super(message);
    this.name = "SignOutAndReturnError";
    this.authError = authError;
  }
}

const signOutAndReturnErrorMessage = (error: Error) => {
  if (error instanceof SignOutAndReturnError) {
    const mapped = authErrorMessage(error.authError);

    if (mapped !== "Something went wrong. Try again.") {
      return mapped;
    }
  }

  return "Couldn’t sign out. Check your connection, then try again.";
};

const SignOutAndReturnButton = ({
  size = "sm",
  variant = "secondary",
}: {
  readonly size?: "sm" | "base";
  readonly variant?: "secondary" | "ghost";
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const account = useOptionalAccount();
  const activeOrganizationId = useOptionalActiveOrganizationId();
  const returnPath = safeNextPath(location.href) ?? "/";

  const signOut = useMutation({
    mutationFn: async () => {
      if (returnPath !== "/") {
        saveSignInReturnPath(returnPath);
      }

      if (account !== null && activeOrganizationId !== null) {
        saveOrganizationForReauth(account.id, activeOrganizationId);
      }

      let signOutResult: Awaited<ReturnType<typeof authClient.signOut>>;

      try {
        signOutResult = await authClient.signOut();
      } catch (error) {
        clearSignInReturnPath();
        clearOrganizationForReauth();

        throw error;
      }

      if (signOutResult.error) {
        clearSignInReturnPath();
        clearOrganizationForReauth();

        throw new SignOutAndReturnError(
          signOutResult.error.message ?? "Sign-out failed",
          signOutResult.error
        );
      }

      await refreshSession();
    },
    onSuccess: () => {
      clearRemembered();
      clearVerificationEmail();
      clearSignInReturnPath();
      queryClient.clear();

      void navigate({
        replace: true,
        search: returnPath === "/" ? {} : { next: returnPath },
        to: "/sign-in",
      });
    },
  });

  return (
    <div className="flex flex-col items-start gap-2">
      <BusyButton
        busy={signOut.isPending}
        busyLabel="Signing out…"
        onClick={() => {
          if (!signOut.isPending) {
            signOut.mutate();
          }
        }}
        size={size}
        type="button"
        variant={variant}
      >
        Sign out &amp; return here
      </BusyButton>
      {signOut.isError ? (
        <p className="text-sm text-kumo-danger" role="alert">
          {signOutAndReturnErrorMessage(signOut.error)}
        </p>
      ) : null}
    </div>
  );
};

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

/**
 * Upfront notice explaining that a sensitive action enforces Mailquilt's
 * 10-minute recent sign-in requirement. Hidden while the current session is
 * still fresh, and promoted with `"Sign out & return here"` once stale.
 */
export const RecentSignInDisclosure = ({
  action,
  showAction = false,
}: {
  readonly action?: string;
  readonly showAction?: boolean;
}) => {
  const account = useOptionalAccount();
  const freshness = useSessionFreshness(account?.signedInAt);

  if (freshness === "fresh") {
    return null;
  }

  const isStale = freshness === "stale";

  const requirement =
    action === undefined
      ? `Requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes.`
      : `${action} requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes.`;

  const description = isStale
    ? `Recent sign-in needed. ${requirement}`
    : requirement;

  return (
    <Banner variant={isStale ? "alert" : "secondary"}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2.5">
        <p className="text-sm leading-snug">{description}</p>
        {showAction || isStale ? <SignOutAndReturnButton size="sm" /> : null}
      </div>
    </Banner>
  );
};

/**
 * Error banner rendered when an endpoint returns `RecentSignInRequired`,
 * pairing plain-English guidance with a one-click `"Sign out & return here"`
 * recovery button.
 */
export const RecentSignInErrorBanner = ({
  message,
}: {
  readonly message: string;
}) => (
  <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
    <div className="flex min-w-0 flex-1 flex-col items-start gap-2.5">
      <p className="text-sm leading-snug font-medium">{message}</p>
      <SignOutAndReturnButton size="sm" />
    </div>
  </Banner>
);
