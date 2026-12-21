import { Banner } from "@cloudflare/kumo";
import { RECENT_SIGN_IN_WINDOW_MINUTES } from "@repo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";

import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { clearRemembered } from "../organizations/organizations.tsx";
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
  const returnPath = safeNextPath(location.href) ?? "/";

  const signOut = useMutation({
    mutationFn: async () => {
      if (returnPath !== "/") {
        saveSignInReturnPath(returnPath);
      }

      let signOutResult: Awaited<ReturnType<typeof authClient.signOut>>;

      try {
        signOutResult = await authClient.signOut();
      } catch (error) {
        clearSignInReturnPath();

        throw error;
      }

      if (signOutResult.error) {
        clearSignInReturnPath();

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

/**
 * Upfront notice explaining that a sensitive action enforces Mailquilt's
 * 10-minute recent sign-in requirement.
 */
export const RecentSignInDisclosure = ({
  action,
  showAction = false,
}: {
  readonly action?: string;
  readonly showAction?: boolean;
}) => {
  const description =
    action === undefined
      ? `Requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes.`
      : `${action} requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes.`;

  return (
    <Banner variant="secondary">
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2.5">
        <p className="text-sm leading-snug">{description}</p>
        {showAction ? <SignOutAndReturnButton size="sm" /> : null}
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
