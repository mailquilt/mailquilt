import { createContext, useContext, useState } from "react";

import { useRetryableSession } from "../auth/auth-client.ts";
import { QuiltSlot } from "../brand/quilt-block.tsx";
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
  /** Whether TOTP two-factor authentication is enabled on this account. */
  readonly twoFactorEnabled?: boolean | null | undefined;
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
  readonly redirectTo?: "/" | "/invitations/accept";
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

  if (!settledSignedOut && isSignedOut) {
    setSettledSignedOut(true);
  }

  if (session) {
    return <Redirect replace to={redirectTo} />;
  }

  if (!settledSignedOut) {
    if (isLoadingFirstTime) {
      return (
        <div className="flex justify-center py-12">
          <output aria-label="Loading">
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
            <AuthHeading description="Check your connection, then try again.">
              Mailquilt couldn’t check your session
            </AuthHeading>
          </div>
          <BusyButton
            busy={isRetrying}
            busyLabel="Trying again…"
            className="w-full justify-center max-sm:h-11"
            onClick={retry}
            type="button"
            variant="primary"
          >
            Try again
          </BusyButton>
        </>
      );
    }
  }

  return children;
};
