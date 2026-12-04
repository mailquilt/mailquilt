import { useMutation } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import {
  authClient,
  authErrorMessage,
  EMAIL_VERIFIED_PATH,
  TURNSTILE_TOKEN_HEADER,
  UNREACHABLE_MESSAGE,
} from "./auth-client.ts";
import { NewAccountForm } from "./new-account-form.tsx";
import type { NewAccount } from "./new-account-form.tsx";
import { TurnstileWidget } from "./turnstile-widget.tsx";

/**
 * Email and password sign-up. The account can't sign in until the person
 * opens the verification link, so success hands over to "check your inbox".
 * On hosted installs with a Turnstile site key, verifies the widget before
 * submitting and resets it on failure.
 */
export const SignUpForm = ({
  onSignedUp,
  turnstileSiteKey = null,
}: {
  readonly onSignedUp: (email: string) => void;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  const signUp = useMutation({
    mutationFn: (input: {
      readonly account: typeof NewAccount.Type;
      readonly token: string | null;
    }) =>
      authClient.signUp.email({
        ...input.account,
        callbackURL: EMAIL_VERIFIED_PATH,
        fetchOptions: input.token
          ? { headers: { [TURNSTILE_TOKEN_HEADER]: input.token } }
          : undefined,
      }),
    onSuccess: (result, variables) => {
      if (result.error) {
        if (turnstileSiteKey) {
          setResetSignal((count) => count + 1);
        }

        return;
      }

      onSignedUp(variables.account.email);
    },
    onError: () => {
      if (turnstileSiteKey) {
        setResetSignal((count) => count + 1);
      }
    },
  });

  const error = signUp.data?.error;
  let problem: string | null = null;

  if (error) {
    problem = authErrorMessage(error);
  } else if (signUp.isError) {
    problem = UNREACHABLE_MESSAGE;
  }

  return (
    <NewAccountForm
      afterFields={
        <TurnstileWidget
          error={turnstileError}
          onToken={handleToken}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
      }
      busy={signUp.isPending}
      busyLabel="Creating account…"
      onSubmit={(account) => {
        if (turnstileSiteKey && !turnstileToken) {
          setTurnstileError(
            "Complete the verification challenge and try again."
          );

          return;
        }

        signUp.mutate({ account, token: turnstileToken });
      }}
      problem={problem}
      submitLabel="Create account"
    />
  );
};
