import { Banner, Link } from "@cloudflare/kumo";
import { EmailAddress, Password } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";

import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { WarningCircleIcon, WarningIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  authClient,
  authErrorMessage,
  refreshSession,
  signInCallbackErrorMessage,
  turnstileFetchOptions,
  UNREACHABLE_MESSAGE,
} from "./auth-client.ts";
import type { SignInCallbackError } from "./auth-client.ts";
import { PasswordField } from "./password-field.tsx";
import {
  LINK_NOT_SENT_MESSAGE,
  LINK_SENT_MESSAGE,
  SEND_LINK_LABEL,
  useSendVerificationLink,
} from "./send-verification-link.ts";
import { TurnstileWidget } from "./turnstile-widget.tsx";

const Credentials = Schema.Struct({ email: EmailAddress, password: Password });
const MagicLinkInput = Schema.Struct({ email: EmailAddress });

const TotpCodeInput = Schema.Struct({
  code: Schema.Trim.check(
    Schema.isNonEmpty({ message: "Enter the 6-digit code from your app." }),
    Schema.makeFilter(
      (value) => /^\d{6}$/u.test(value.replaceAll(/\s+/gu, "")),
      {
        message: "Enter a 6-digit verification code.",
      }
    )
  ),
});

const BackupCodeInput = Schema.Struct({
  code: Schema.Trim.check(
    Schema.isNonEmpty({ message: "Enter one of your backup codes." })
  ),
});

const TwoFactorRedirectReply = Schema.Struct({
  twoFactorRedirect: Schema.Literal(true),
});

const isTwoFactorRedirect = Schema.is(TwoFactorRedirectReply);

const TURNSTILE_REQUIRED_MESSAGE =
  "Complete the verification challenge and try again.";

const TEXT_LINK_BUTTON =
  "inline-flex min-h-6 cursor-pointer items-center justify-center rounded-sm py-0.5 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const VerifyFirst = ({ email }: { email: string }) => {
  const send = useSendVerificationLink();
  const sentOutputRef = useRef<HTMLOutputElement>(null);

  useEffect(() => {
    if (send.isSuccess) {
      sentOutputRef.current?.focus();
    }
  }, [send.isSuccess]);

  if (send.isSuccess) {
    return (
      <output className="block outline-none" ref={sentOutputRef} tabIndex={-1}>
        <Banner className="wrap-anywhere" title={LINK_SENT_MESSAGE(email)} />
      </output>
    );
  }

  return (
    <Banner icon={<WarningIcon />} variant="alert">
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5" role="alert">
          <p className="leading-snug font-medium">
            Verify your email address first
          </p>
          <p className="text-sm leading-snug">
            {send.isError
              ? LINK_NOT_SENT_MESSAGE
              : "Open the link we emailed you to finish signing up."}
          </p>
        </div>
        <BusyButton
          busy={send.isPending}
          busyLabel="Sending…"
          onClick={() => send.mutate(email)}
          size="sm"
          type="button"
          variant="secondary"
        >
          {SEND_LINK_LABEL}
        </BusyButton>
      </div>
    </Banner>
  );
};

const TwoFactorStep = ({ onBack }: { readonly onBack: () => void }) => {
  const [method, setMethod] = useState<"backup" | "totp">("totp");
  const codeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    codeInputRef.current?.focus();
  }, []);

  const verify = useMutation({
    mutationFn: async (input: {
      readonly code: string;
      readonly method: "backup" | "totp";
    }) => {
      const normalized =
        input.method === "totp"
          ? input.code.replaceAll(/\s+/gu, "")
          : input.code.trim();

      const result =
        input.method === "totp"
          ? await authClient.twoFactor.verifyTotp({ code: normalized })
          : await authClient.twoFactor.verifyBackupCode({ code: normalized });

      if (!result.error) {
        const refreshed = await refreshSession();

        if (!refreshed.ok) {
          throw new Error("Could not refresh session");
        }
      }

      return result;
    },
  });

  const form = useForm({
    defaultValues: { code: "" },
    onSubmit: ({ value }) => {
      if (!verify.isPending) {
        verify.mutate({ code: value.code, method });
      }
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(
        method === "totp" ? TotpCodeInput : BackupCodeInput
      ),
    },
  });

  const error = verify.data?.error;
  let problem: React.ReactNode = null;

  if (error) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={authErrorMessage(error)}
        variant="error"
      />
    );
  } else if (verify.isError) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={UNREACHABLE_MESSAGE}
        variant="error"
      />
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      {problem}
      <p className="text-sm text-kumo-subtle">
        {method === "totp"
          ? "Enter the 6-digit code from your authenticator app to finish signing in."
          : "Enter one of your unused one-time backup codes to finish signing in."}
      </p>
      <form.Field name="code">
        {(field) => (
          <FormField
            autoComplete="one-time-code"
            className="font-mono"
            field={field}
            inputMode={method === "totp" ? "numeric" : "text"}
            label={method === "totp" ? "Verification code" : "Backup code"}
            placeholder={method === "totp" ? "000000" : "xxxx-xxxx"}
            ref={codeInputRef}
            required
          />
        )}
      </form.Field>
      <BusyButton
        busy={verify.isPending}
        busyLabel="Verifying…"
        className="mt-1 w-full justify-center max-sm:h-11"
        type="submit"
        variant="primary"
      >
        Verify
      </BusyButton>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button
          aria-disabled={verify.isPending || undefined}
          className={`${TEXT_LINK_BUTTON} font-medium text-kumo-default`}
          onClick={() => {
            if (verify.isPending) {
              return;
            }

            verify.reset();
            form.setFieldValue("code", "");
            setMethod((current) => (current === "totp" ? "backup" : "totp"));
            codeInputRef.current?.focus();
          }}
          type="button"
        >
          {method === "totp"
            ? "Use a backup code instead"
            : "Use authenticator app code"}
        </button>
        <button
          aria-disabled={verify.isPending || undefined}
          className={`${TEXT_LINK_BUTTON} text-kumo-subtle`}
          onClick={() => {
            if (!verify.isPending) {
              onBack();
            }
          }}
          type="button"
        >
          Back to sign in
        </button>
      </div>
    </form>
  );
};

interface SocialProvidersCapability {
  readonly github: boolean;
  readonly google: boolean;
}

const GoogleMark = () => (
  <svg
    aria-hidden="true"
    className="size-4.5 shrink-0"
    fill="none"
    viewBox="0 0 24 24"
  >
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1Z"
      fill="var(--mq-google-blue)"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      fill="var(--mq-google-green)"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62Z"
      fill="var(--mq-google-yellow)"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      fill="var(--mq-google-red)"
    />
  </svg>
);

const GitHubMark = () => (
  <svg
    aria-hidden="true"
    className="size-4.5 shrink-0"
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.64 3.01 8.58 7.18 9.97.53.1.72-.23.72-.5 0-.25-.01-1.07-.01-1.94-2.92.63-3.54-1.24-3.54-1.24-.48-1.22-1.17-1.54-1.17-1.54-.95-.65.07-.64.07-.64 1.06.07 1.61 1.09 1.61 1.09.94 1.61 2.46 1.14 3.06.87.1-.68.37-1.14.67-1.41-2.33-.26-4.78-1.17-4.78-5.19 0-1.15.41-2.08 1.08-2.82-.11-.26-.47-1.33.1-2.78 0 0 .88-.28 2.89 1.08a10.03 10.03 0 0 1 5.26 0c2-1.36 2.89-1.08 2.89-1.08.57 1.45.21 2.52.1 2.78.67.74 1.08 1.67 1.08 2.82 0 4.03-2.46 4.92-4.8 5.18.38.33.71.97.71 1.95 0 1.41-.01 2.55-.01 2.9 0 .28.19.61.72.5A10.5 10.5 0 0 0 22.5 12c0-5.8-4.7-10.5-10.5-10.5Z" />
  </svg>
);

const SocialButtons = ({
  onRequireTurnstile,
  onResetTurnstile,
  onStart,
  providers,
  turnstileSiteKey,
  turnstileToken,
}: {
  readonly onRequireTurnstile: () => void;
  readonly onResetTurnstile: () => void;
  readonly onStart: () => void;
  readonly providers: SocialProvidersCapability;
  readonly turnstileSiteKey: string | null | undefined;
  readonly turnstileToken: string | null;
}) => {
  const social = useMutation({
    mutationFn: (input: {
      readonly provider: "github" | "google";
      readonly token: string | null;
    }) =>
      authClient.signIn.social({
        callbackURL: "/",
        errorCallbackURL: "/sign-in",
        fetchOptions: turnstileFetchOptions(input.token),
        provider: input.provider,
      }),
    onError: () => {
      if (turnstileSiteKey) {
        onResetTurnstile();
      }
    },
    onSuccess: (result) => {
      if (result.error && turnstileSiteKey) {
        onResetTurnstile();
      }
    },
  });

  const startSocial = (provider: "github" | "google") => {
    if (social.isPending) {
      return;
    }

    if (turnstileSiteKey && !turnstileToken) {
      onRequireTurnstile();

      return;
    }

    onStart();
    social.mutate({ provider, token: turnstileToken });
  };

  const activeProvider = social.isPending ? social.variables.provider : null;

  return (
    <div className="flex flex-col gap-4">
      {social.data?.error ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={authErrorMessage(social.data.error)}
          variant="error"
        />
      ) : null}
      {social.isError ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={UNREACHABLE_MESSAGE}
          variant="error"
        />
      ) : null}
      <div className="flex flex-col gap-2.5">
        {providers.google ? (
          <BusyButton
            busy={social.isPending}
            busyLabel={
              activeProvider === "google"
                ? "Continuing…"
                : "Continue with Google"
            }
            className="w-full justify-center gap-2.5 max-sm:h-11"
            onClick={() => startSocial("google")}
            type="button"
            variant="secondary"
          >
            <GoogleMark />
            Continue with Google
          </BusyButton>
        ) : null}
        {providers.github ? (
          <BusyButton
            busy={social.isPending}
            busyLabel={
              activeProvider === "github"
                ? "Continuing…"
                : "Continue with GitHub"
            }
            className="w-full justify-center gap-2.5 max-sm:h-11"
            onClick={() => startSocial("github")}
            type="button"
            variant="secondary"
          >
            <GitHubMark />
            Continue with GitHub
          </BusyButton>
        ) : null}
      </div>
      <div className="flex items-center gap-3 text-xs text-kumo-subtle">
        <span className="h-px flex-1 bg-kumo-line" />
        <span>or with email</span>
        <span className="h-px flex-1 bg-kumo-line" />
      </div>
    </div>
  );
};

const MagicLinkStep = ({
  onBackToPassword,
  onRequireTurnstile,
  onResetTurnstile,
  onStart,
  onToken,
  resetSignal,
  socialButtons,
  turnstileError,
  turnstileSiteKey,
  turnstileToken,
}: {
  readonly onBackToPassword: () => void;
  readonly onRequireTurnstile: () => void;
  readonly onResetTurnstile: () => void;
  readonly onStart: () => void;
  readonly onToken: (token: string | null) => void;
  readonly resetSignal: number;
  readonly socialButtons: React.ReactNode;
  readonly turnstileError: string | null;
  readonly turnstileSiteKey: string | null | undefined;
  readonly turnstileToken: string | null;
}) => {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const sentOutputRef = useRef<HTMLOutputElement>(null);

  useEffect(() => {
    if (sentTo === null) {
      emailInputRef.current?.focus();
    } else {
      sentOutputRef.current?.focus();
    }
  }, [sentTo]);

  const sendMagicLink = useMutation({
    mutationFn: (input: {
      readonly email: string;
      readonly token: string | null;
    }) =>
      authClient.signIn.magicLink({
        callbackURL: "/",
        email: input.email,
        errorCallbackURL: "/sign-in",
        fetchOptions: turnstileFetchOptions(input.token),
      }),
    onError: () => {
      if (turnstileSiteKey) {
        onResetTurnstile();
      }
    },
    onSuccess: (result, variables) => {
      if (result.error) {
        if (turnstileSiteKey) {
          onResetTurnstile();
        }

        return;
      }

      setSentTo(variables.email);
    },
  });

  const form = useForm({
    defaultValues: { email: "" },
    onSubmit: ({ value }) => {
      if (sendMagicLink.isPending) {
        return;
      }

      if (turnstileSiteKey && !turnstileToken) {
        onRequireTurnstile();

        return;
      }

      onStart();
      sendMagicLink.mutate({ email: value.email, token: turnstileToken });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(MagicLinkInput) },
  });

  if (sentTo !== null) {
    return (
      <div className="flex flex-col gap-5">
        <output
          className="block outline-none"
          ref={sentOutputRef}
          tabIndex={-1}
        >
          <Banner
            className="wrap-anywhere"
            description="Open the link in your email to sign in. It expires shortly."
            title={`We sent a sign-in link to ${sentTo}.`}
          />
        </output>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <button
            className={`${TEXT_LINK_BUTTON} font-medium text-kumo-default`}
            onClick={() => {
              if (sendMagicLink.isPending) {
                return;
              }

              setSentTo(null);
              sendMagicLink.reset();

              if (turnstileSiteKey) {
                onResetTurnstile();
              }
            }}
            type="button"
          >
            Send another link
          </button>
          <button
            className={`${TEXT_LINK_BUTTON} text-kumo-subtle`}
            onClick={onBackToPassword}
            type="button"
          >
            Sign in with password instead
          </button>
        </div>
      </div>
    );
  }

  const error = sendMagicLink.data?.error;
  let problem: React.ReactNode = null;

  if (error) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={authErrorMessage(error)}
        variant="error"
      />
    );
  } else if (sendMagicLink.isError) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={UNREACHABLE_MESSAGE}
        variant="error"
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {socialButtons}
      <form
        className="flex flex-col gap-5"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem}
        <form.Field name="email">
          {(field) => (
            <FormField
              autoComplete="email"
              field={field}
              label="Email"
              ref={emailInputRef}
              required
              type="email"
            />
          )}
        </form.Field>
        <TurnstileWidget
          error={turnstileError}
          onToken={onToken}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
        <BusyButton
          busy={sendMagicLink.isPending}
          busyLabel="Sending link…"
          className="mt-1 w-full justify-center max-sm:h-11"
          type="submit"
          variant="primary"
        >
          Send sign-in link
        </BusyButton>
        <button
          aria-disabled={sendMagicLink.isPending || undefined}
          className={`${TEXT_LINK_BUTTON} w-full font-medium text-kumo-default`}
          onClick={() => {
            if (!sendMagicLink.isPending) {
              onBackToPassword();
            }
          }}
          type="button"
        >
          Sign in with password instead
        </button>
      </form>
    </div>
  );
};

/**
 * Email and password sign-in, with optional OAuth providers, magic-link
 * sign-in, hosted Turnstile challenge, and two-factor verification (#32, #33, #38).
 */
export const SignInForm = ({
  initialError,
  initialTwoFactor = false,
  magicLinkEnabled = false,
  onTwoFactorChange,
  socialProviders,
  turnstileSiteKey = null,
}: {
  readonly initialError?: SignInCallbackError | undefined;
  readonly initialTwoFactor?: boolean;
  readonly magicLinkEnabled?: boolean;
  readonly onTwoFactorChange?: ((active: boolean) => void) | undefined;
  readonly socialProviders?: SocialProvidersCapability | undefined;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const isMagicLinkCallbackError =
    initialError === "EXPIRED_TOKEN" || initialError === "INVALID_TOKEN";

  const [mode, setMode] = useState<"magic-link" | "password" | "two-factor">(
    () => {
      if (initialTwoFactor) {
        return "two-factor";
      }

      if (isMagicLinkCallbackError && magicLinkEnabled) {
        return "magic-link";
      }

      return "password";
    }
  );

  const [dismissedInitialError, setDismissedInitialError] = useState(false);

  const modeRef = useRef(mode);
  const previousModeRef = useRef(mode);
  const passwordEmailRef = useRef<HTMLInputElement>(null);

  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const switchMode = useCallback(
    (next: "magic-link" | "password" | "two-factor") => {
      setTurnstileToken(null);
      setTurnstileError(null);
      modeRef.current = next;
      setMode(next);
    },
    []
  );

  useEffect(() => {
    modeRef.current = mode;

    if (previousModeRef.current !== "password" && mode === "password") {
      passwordEmailRef.current?.focus();
    }

    previousModeRef.current = mode;
  }, [mode]);

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  const requireTurnstile = useCallback(() => {
    setTurnstileError(TURNSTILE_REQUIRED_MESSAGE);
  }, []);

  const resetTurnstile = useCallback(() => {
    setResetSignal((count) => count + 1);
  }, []);

  const dismissInitialError = useCallback(() => {
    setDismissedInitialError(true);
  }, []);

  const signIn = useMutation({
    mutationFn: async (input: {
      readonly credentials: typeof Credentials.Type;
      readonly token: string | null;
    }) => {
      const result = await authClient.signIn.email({
        ...input.credentials,
        fetchOptions: {
          ...turnstileFetchOptions(input.token),
          disableSignal: true,
        },
      });

      if (!result.error && !isTwoFactorRedirect(result.data)) {
        const refreshed = await refreshSession();

        if (!refreshed.ok) {
          throw new Error("Could not refresh session");
        }
      }

      return result;
    },
    onError: () => {
      if (turnstileSiteKey) {
        resetTurnstile();
      }
    },
    onSuccess: (result) => {
      if (modeRef.current !== "password") {
        return;
      }

      if (result.error) {
        if (turnstileSiteKey) {
          resetTurnstile();
        }

        return;
      }

      if (isTwoFactorRedirect(result.data)) {
        switchMode("two-factor");
        onTwoFactorChange?.(true);
      }
    },
  });

  const form = useForm({
    defaultValues: { email: "", password: "" },
    onSubmit: ({ value }) => {
      if (signIn.isPending) {
        return;
      }

      if (turnstileSiteKey && !turnstileToken) {
        requireTurnstile();

        return;
      }

      dismissInitialError();
      signIn.mutate({ credentials: value, token: turnstileToken });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(Credentials) },
  });

  if (mode === "two-factor") {
    return (
      <TwoFactorStep
        onBack={() => {
          switchMode("password");
          onTwoFactorChange?.(false);
        }}
      />
    );
  }

  const hasSocial =
    socialProviders !== undefined &&
    (socialProviders.google || socialProviders.github);

  const callbackErrorBanner =
    initialError && !dismissedInitialError ? (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={signInCallbackErrorMessage(initialError)}
        variant="error"
      />
    ) : null;

  const socialButtons = hasSocial ? (
    <SocialButtons
      onRequireTurnstile={requireTurnstile}
      onResetTurnstile={resetTurnstile}
      onStart={dismissInitialError}
      providers={socialProviders}
      turnstileSiteKey={turnstileSiteKey}
      turnstileToken={turnstileToken}
    />
  ) : null;

  if (mode === "magic-link") {
    return (
      <div className="flex flex-col gap-5">
        {callbackErrorBanner}
        <MagicLinkStep
          onBackToPassword={() => switchMode("password")}
          onRequireTurnstile={requireTurnstile}
          onResetTurnstile={resetTurnstile}
          onStart={dismissInitialError}
          onToken={handleToken}
          resetSignal={resetSignal}
          socialButtons={socialButtons}
          turnstileError={turnstileError}
          turnstileSiteKey={turnstileSiteKey}
          turnstileToken={turnstileToken}
        />
      </div>
    );
  }

  const error = signIn.data?.error;
  let problem: React.ReactNode = null;

  if (error?.code === "EMAIL_NOT_VERIFIED" && signIn.variables) {
    problem = <VerifyFirst email={signIn.variables.credentials.email} />;
  } else if (error) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={authErrorMessage(error)}
        variant="error"
      />
    );
  } else if (signIn.isError) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={UNREACHABLE_MESSAGE}
        variant="error"
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {callbackErrorBanner}
      {socialButtons}
      <form
        className="flex flex-col gap-5"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem}
        <form.Field name="email">
          {(field) => (
            <FormField
              autoComplete="email"
              field={field}
              label="Email"
              ref={passwordEmailRef}
              required
              type="email"
            />
          )}
        </form.Field>
        <form.Field name="password">
          {(field) => (
            <PasswordField
              autoComplete="current-password"
              field={field}
              labelAction={
                magicLinkEnabled ? (
                  <Link
                    className="inline-flex min-h-6 items-center rounded-sm text-sm text-kumo-subtle underline decoration-kumo-hairline underline-offset-4 transition-none hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                    href="/forgot-password"
                    variant="current"
                  >
                    Forgot password?
                  </Link>
                ) : undefined
              }
            />
          )}
        </form.Field>
        <TurnstileWidget
          error={turnstileError}
          onToken={handleToken}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
        <BusyButton
          busy={signIn.isPending}
          busyLabel="Signing in…"
          className="mt-1 w-full justify-center max-sm:h-11"
          type="submit"
          variant="primary"
        >
          Sign in
        </BusyButton>
        {magicLinkEnabled ? (
          <button
            aria-disabled={signIn.isPending || undefined}
            className={`${TEXT_LINK_BUTTON} w-full font-medium text-kumo-default`}
            onClick={() => {
              if (!signIn.isPending) {
                switchMode("magic-link");
              }
            }}
            type="button"
          >
            Email me a sign-in link instead
          </button>
        ) : null}
      </form>
    </div>
  );
};
