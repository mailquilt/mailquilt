import { useMutation } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import {
  authClient,
  authErrorMessage,
  EMAIL_VERIFIED_PATH,
  turnstileFetchOptions,
} from "./auth-client.ts";
import { CaptchaWidget } from "./captcha-widget.tsx";
import { NewAccountForm } from "./new-account-form.tsx";
import type { NewAccount } from "./new-account-form.tsx";
import { SocialButtons } from "./social-buttons.tsx";
import type { SocialProvidersCapability } from "./social-buttons.tsx";

/**
 * Email and password sign-up. The account can't sign in until the person
 * opens the verification link, so success hands over to "check your inbox".
 * On hosted installs with a Turnstile site key, verifies the widget before
 * submitting and resets it on failure. When hosted with OAuth configured,
 * shares Turnstile state with the social auth buttons.
 */
export const SignUpForm = ({
  captchaProvider = "turnstile",
  hosted = false,
  onSignedUp,
  socialProviders,
  turnstileSiteKey = null,
}: {
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly hosted?: boolean;
  readonly onSignedUp: (email: string) => void;
  readonly socialProviders?: SocialProvidersCapability | undefined;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const t = useT("homeAuth");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [socialPending, setSocialPending] = useState(false);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const turnstileRef = useRef<HTMLDivElement>(null);

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  const requireTurnstile = useCallback(() => {
    setTurnstileError(t("authCaptchaRequired"));
    turnstileRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [t]);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    setResetSignal((count) => count + 1);
  }, []);

  const signUp = useMutation({
    mutationFn: (input: {
      readonly account: typeof NewAccount.Type;
      readonly token: string | null;
    }) =>
      authClient.signUp.email({
        ...input.account,
        callbackURL: EMAIL_VERIFIED_PATH,
        fetchOptions: turnstileFetchOptions(input.token),
      }),
    onSuccess: (result, variables) => {
      if (result.error) {
        if (turnstileSiteKey) {
          resetTurnstile();
        }

        return;
      }

      onSignedUp(variables.account.email);
    },
    onError: () => {
      if (turnstileSiteKey) {
        resetTurnstile();
      }
    },
  });

  const error = signUp.data?.error;
  let problem: string | null = null;

  if (error) {
    problem = authErrorMessage(error, t);
  } else if (signUp.isError) {
    problem = t("authErrorUnreachable");
  }

  const hasSocial =
    hosted &&
    socialProviders !== undefined &&
    (socialProviders.google || socialProviders.github);

  return (
    <div className="flex flex-col gap-3.5">
      {hasSocial ? (
        <SocialButtons
          callbackURL="/"
          compact
          disabled={signUp.isPending}
          errorCallbackURL="/sign-in"
          onPendingChange={setSocialPending}
          onRequireTurnstile={requireTurnstile}
          onResetTurnstile={resetTurnstile}
          onStart={() => {
            signUp.reset();
            setTurnstileToken(null);
          }}
          providers={socialProviders}
          turnstileSiteKey={turnstileSiteKey}
          turnstileToken={turnstileToken}
        />
      ) : null}
      <NewAccountForm
        afterFields={
          turnstileSiteKey ? (
            <div ref={turnstileRef}>
              <CaptchaWidget
                error={turnstileError}
                onToken={handleToken}
                provider={captchaProvider}
                resetSignal={resetSignal}
                siteKey={turnstileSiteKey}
              />
            </div>
          ) : undefined
        }
        busy={signUp.isPending}
        busyLabel={t("authCreatingAccountBusy")}
        compact
        disabled={socialPending}
        onSubmit={(account) => {
          if (socialPending) {
            return;
          }

          if (turnstileSiteKey && !turnstileToken) {
            requireTurnstile();

            return;
          }

          const token = turnstileToken;
          setTurnstileToken(null);
          signUp.mutate({ account, token });
        }}
        problem={problem}
        submitLabel={
          hosted
            ? t("authSignUpStartTrialButton")
            : t("authCreateAccountButton")
        }
      />
    </div>
  );
};
