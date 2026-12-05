import { Banner } from "@cloudflare/kumo";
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
        className="mt-1 w-full justify-center"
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
  const both = providers.google && providers.github;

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
      <div className={both ? "grid grid-cols-2 gap-2" : "flex flex-col gap-2"}>
        {providers.google ? (
          <BusyButton
            busy={social.isPending}
            busyLabel={
              activeProvider === "google"
                ? "Continuing…"
                : "Continue with Google"
            }
            className="w-full justify-center"
            onClick={() => startSocial("google")}
            type="button"
            variant="secondary"
          >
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
            className="w-full justify-center"
            onClick={() => startSocial("github")}
            type="button"
            variant="secondary"
          >
            Continue with GitHub
          </BusyButton>
        ) : null}
      </div>
      <div className="flex items-center gap-3 text-xs text-kumo-subtle">
        <span className="h-px flex-1 bg-kumo-hairline" />
        <span>or with email</span>
        <span className="h-px flex-1 bg-kumo-hairline" />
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
          className="mt-1 w-full justify-center"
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
  socialProviders,
  turnstileSiteKey = null,
}: {
  readonly initialError?: SignInCallbackError | undefined;
  readonly initialTwoFactor?: boolean;
  readonly magicLinkEnabled?: boolean;
  readonly socialProviders?: SocialProvidersCapability | undefined;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const [mode, setMode] = useState<"magic-link" | "password" | "two-factor">(
    initialTwoFactor ? "two-factor" : "password"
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
    mutationFn: (input: {
      readonly credentials: typeof Credentials.Type;
      readonly token: string | null;
    }) =>
      authClient.signIn.email({
        ...input.credentials,
        fetchOptions: turnstileFetchOptions(input.token),
      }),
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
    return <TwoFactorStep onBack={() => switchMode("password")} />;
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
            <PasswordField autoComplete="current-password" field={field} />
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
          className="mt-1 w-full justify-center"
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
