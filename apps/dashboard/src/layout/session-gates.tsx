import { createContext, useContext, useEffect, useRef, useState } from "react";

import { useRetryableSession } from "../auth/auth-client.ts";
import { safeNextPath } from "../auth/next-path.ts";
import { QuiltSlot } from "../brand/quilt-block.tsx";
import { useI18n, useT } from "../i18n/i18n-context.tsx";
import { AuthHeading } from "./auth-layout.tsx";
import { BusyButton } from "./busy-button.tsx";
import { PatchLoader } from "./empty-state.tsx";
import { Redirect } from "./redirect.tsx";

export interface Account {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  /** Can see and change Instance settings. */
  readonly instanceAdmin: boolean;
  /** When the current session was created, used for 10-minute freshness hints. */
  readonly signedInAt?: Date | string | undefined;
  /** Whether TOTP two-factor authentication is enabled on this account. */
  readonly twoFactorEnabled?: boolean | null | undefined;
  /** Optional preferred dashboard UI locale (`null` follows browser language). */
  readonly uiLocale?: string | null | undefined;
}

/** The signed-in person. `SignedInApp` provides it; tests give it directly. */
export const AccountContext = createContext<Account | null>(null);

/** The signed-in person. Only pages inside `SignedInApp` can ask. */
export const useAccount = () => {
  const account = useContext(AccountContext);

  if (!account) {
    throw new Error("useAccount must be used inside SignedInApp");
  }

  return account;
};

/** Optional signed-in person, returning `null` outside `SignedInApp`. */
export const useOptionalAccount = () => useContext(AccountContext);

/**
 * Renders sign-in and sign-up pages for a signed-out person; sends anyone
 * signed in to the app. A successful sign-in, or a verification finished in
 * another tab, lands here as soon as the session arrives.
 */
export const SignedOutOnly = ({
  children,
  redirectTo = "/",
}: {
  children: React.ReactNode;
  readonly redirectTo?: string;
}) => {
  const {
    data: session,
    isFailed,
    isLoadingFirstTime,
    isRetrying,
    isSignedOut,
    retry,
  } = useRetryableSession();

  const [settledSignedOut, setSettledSignedOut] = useState(() => isSignedOut);
  const wasFailedRef = useRef(isFailed);
  const { syncAccountLocale } = useI18n();
  const tCommon = useT("common");
  const t = useT("homeAuth");

  if (!settledSignedOut && isSignedOut) {
    setSettledSignedOut(true);
  }

  useEffect(() => {
    if (settledSignedOut && !session) {
      syncAccountLocale(null);
    }
  }, [session, settledSignedOut, syncAccountLocale]);

  useEffect(() => {
    if (wasFailedRef.current && settledSignedOut && !session) {
      document
        .querySelector<HTMLElement>(
          "main input, main button, main h1[tabindex], main"
        )
        ?.focus({ preventScroll: true });
    }

    wasFailedRef.current = isFailed;
  }, [isFailed, session, settledSignedOut]);

  if (session) {
    const safeDestination = safeNextPath(redirectTo) ?? "/";

    return safeDestination === "/" ? (
      <Redirect replace to="/" />
    ) : (
      <Redirect href={safeDestination} replace />
    );
  }

  if (!settledSignedOut) {
    if (isLoadingFirstTime) {
      return (
        <div className="flex justify-center py-12">
          <output aria-label={tCommon("loading")}>
            <PatchLoader />
          </output>
        </div>
      );
    }

    if (isFailed) {
      return (
        <>
          <QuiltSlot className="mb-7 size-12" />
          <div role="alert">
            <AuthHeading
              description={t("layoutSessionCheckFailedDescriptionSignedOut")}
            >
              {t("layoutSessionCheckFailedTitle")}
            </AuthHeading>
          </div>
          <BusyButton
            busy={isRetrying}
            busyLabel={t("layoutTryingAgainBusy")}
            className="w-full justify-center max-sm:h-11"
            onClick={retry}
            type="button"
            variant="primary"
          >
            {tCommon("tryAgain")}
          </BusyButton>
        </>
      );
    }
  }

  return children;
};
