import { Button } from "@cloudflare/kumo";
import { Navigate } from "@tanstack/react-router";
import { createContext, useContext } from "react";

import { authClient } from "../auth/auth-client.ts";
import { QuiltSlot } from "../brand/quilt-block.tsx";
import { AuthHeading } from "./auth-layout.tsx";
import { PageLoading } from "./page-states.tsx";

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
export const SignedOutOnly = ({ children }: { children: React.ReactNode }) => {
  const {
    data: session,
    error: sessionError,
    isPending,
    refetch,
  } = authClient.useSession();

  if (isPending) {
    return <PageLoading />;
  }

  if (!session && sessionError) {
    return (
      <>
        <QuiltSlot className="mb-7 size-12" />
        <AuthHeading description="Check your connection, then try again.">
          Mailquilt couldn’t check your session
        </AuthHeading>
        <Button
          className="w-full justify-center"
          onClick={() => {
            void refetch();
          }}
          type="button"
          variant="primary"
        >
          Try again
        </Button>
      </>
    );
  }

  if (session) {
    return <Navigate replace to="/" />;
  }

  return children;
};
