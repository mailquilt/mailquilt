import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Redacted } from "effect";

import { callApi, retryUnlessSignedOut } from "../api.ts";
import { EN_BASE_CATALOGS } from "../i18n/namespaces.ts";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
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

const STEP_UP_STATUS_QUERY_KEY = ["account", "step-up"] as const;
const STEP_UP_STATUS_STALE_MS = 60_000;

/**
 * Reads which authentication methods the signed-in person can use for in-place
 * step-up re-authentication (`GET /api/account/step-up`).
 */
export const useStepUpStatus = (enabled: boolean) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi((client) => client.account.stepUpStatus(), signal),
    queryKey: STEP_UP_STATUS_QUERY_KEY,
    retry: retryUnlessSignedOut,
    staleTime: STEP_UP_STATUS_STALE_MS,
  });

/** Message shown when step-up succeeded on the server but session refresh failed. */
export const STEP_UP_SESSION_REFRESH_MESSAGE =
  "Your password was confirmed, but Mailquilt couldn’t refresh your session. Refresh the page or try again.";

/**
 * Confirms the signed-in person's current password against
 * `POST /api/account/step-up` without trimming whitespace, then refreshes the
 * Better Auth session atom so `AccountContext.signedInAt` updates in place.
 */
export const useConfirmStepUp = (options?: {
  readonly onError?: (error: Error) => void;
  readonly onSuccess?: () => void;
}) =>
  useMutation({
    mutationFn: async (password: string) => {
      const confirmed = await callApi((client) =>
        client.account.confirmStepUp({
          payload: {
            password: Redacted.make(password),
          },
        })
      );

      const refreshed = await refreshSession();

      if (!refreshed.ok || !refreshed.hasSession) {
        throw new Error(STEP_UP_SESSION_REFRESH_MESSAGE);
      }

      return confirmed;
    },
    onError: options?.onError,
    onSuccess: () => {
      options?.onSuccess?.();
    },
  });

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

/** Maps a sign-out-and-return-here failure to plain-English copy. */
export const signOutAndReturnErrorMessage = (
  error: Error,
  t?: NamespaceTranslator<"homeAuth">
) => {
  const genericFallback = t
    ? t("authErrorFallback")
    : EN_BASE_CATALOGS.homeAuth.authErrorFallback;

  if (error instanceof SignOutAndReturnError) {
    const mapped = authErrorMessage(error.authError, t);

    if (mapped !== genericFallback) {
      return mapped;
    }
  }

  return t
    ? t("authStepUpSignOutError")
    : EN_BASE_CATALOGS.homeAuth.authStepUpSignOutError;
};

/**
 * Signs the current user out while preserving their return path and active
 * organization handoff for `/sign-in?next=...`.
 */
export const useSignOutAndReturn = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const account = useOptionalAccount();
  const activeOrganizationId = useOptionalActiveOrganizationId();
  const returnPath = safeNextPath(location.href) ?? "/";

  return useMutation({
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

      const refreshed = await refreshSession();

      return { refreshed };
    },
    onSuccess: ({ refreshed }) => {
      clearRemembered();
      clearVerificationEmail();
      clearSignInReturnPath();
      queryClient.clear();

      if (!refreshed.ok || refreshed.hasSession) {
        const target =
          returnPath === "/"
            ? "/sign-in"
            : `/sign-in?next=${encodeURIComponent(returnPath)}`;

        window.location.replace(target);

        return;
      }

      void navigate({
        replace: true,
        search: returnPath === "/" ? {} : { next: returnPath },
        to: "/sign-in",
      });
    },
  });
};
