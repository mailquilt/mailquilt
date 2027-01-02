import { Banner, Link } from "@cloudflare/kumo";
import { EmailAddress, Password } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Schema } from "effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { WarningCircleIcon, WarningIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  authClient,
  authErrorMessage,
  refreshSession,
  signInCallbackErrorMessage,
  turnstileFetchOptions,
} from "./auth-client.ts";
import type { SignInCallbackError } from "./auth-client.ts";
import { CaptchaWidget } from "./captcha-widget.tsx";
import { PasswordField } from "./password-field.tsx";
import {
  useSendVerificationLink,
  verificationLinkErrorMessage,
} from "./send-verification-link.ts";
import { SocialButtons } from "./social-buttons.tsx";
import type { SocialProvidersCapability } from "./social-buttons.tsx";

const Credentials = Schema.Struct({ email: EmailAddress, password: Password });
const MagicLinkInput = Schema.Struct({ email: EmailAddress });

const createTotpCodeInput = (t: NamespaceTranslator<"homeAuth">) =>
  Schema.Struct({
    code: Schema.Trim.check(
      Schema.isNonEmpty({ message: t("authTotpCodeRequired") }),
      Schema.makeFilter(
        (value) => /^\d{6}$/u.test(value.replaceAll(/\s+/gu, "")),
        {
          message: t("authTotpCodeFormat"),
        }
      )
    ),
  });

const createBackupCodeInput = (t: NamespaceTranslator<"homeAuth">) =>
  Schema.Struct({
    code: Schema.Trim.check(
      Schema.isNonEmpty({ message: t("authBackupCodeRequired") })
    ),
  });

const TwoFactorRedirectReply = Schema.Struct({
  twoFactorRedirect: Schema.Literal(true),
});

const isTwoFactorRedirect = Schema.is(TwoFactorRedirectReply);

const signInErrorCallbackUrl = (callbackURL: string) =>
  callbackURL === "/"
    ? "/sign-in"
    : `/sign-in?next=${encodeURIComponent(callbackURL)}`;

const TEXT_LINK_BUTTON =
  "inline-flex min-h-6 cursor-pointer items-center justify-center rounded-sm py-0.5 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const VerifyFirst = ({
  captchaProvider,
  email,
  turnstileSiteKey,
}: {
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly email: string;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const t = useT("homeAuth");
  const send = useSendVerificationLink();
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const sentOutputRef = useRef<HTMLOutputElement>(null);

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    setResetSignal((count) => count + 1);
  }, []);

  useEffect(() => {
    if (send.isSuccess) {
      sentOutputRef.current?.focus();
    }
  }, [send.isSuccess]);

  if (send.isSuccess) {
    return (
      <output className="block outline-none" ref={sentOutputRef} tabIndex={-1}>
        <Banner
          className="wrap-anywhere"
          title={t("authSendVerificationLinkSent", { email })}
        />
      </output>
    );
  }

  return (
    <Banner icon={<WarningIcon />} variant="alert">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5" role="alert">
            <p className="leading-snug font-medium">
              {t("authVerifyEmailFirstTitle")}
            </p>
            <p className="text-sm leading-snug">
              {send.isError
                ? verificationLinkErrorMessage(send.error, t)
                : t("authVerifyEmailFirstDescription")}
            </p>
          </div>
          <BusyButton
            busy={send.isPending}
            busyLabel={t("authSendingBusy")}
            onClick={() => {
              if (send.isPending) {
                return;
              }

              if (turnstileSiteKey && !turnstileToken) {
                setTurnstileError(t("authCaptchaRequired"));

                return;
              }

              send.mutate(
                { email, token: turnstileToken },
                {
                  onError: () => {
                    if (turnstileSiteKey) {
                      resetTurnstile();
                    }
                  },
                  onSuccess: () => {
                    if (turnstileSiteKey) {
                      resetTurnstile();
                    }
                  },
                }
              );
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {t("authSendVerificationLinkButton")}
          </BusyButton>
        </div>
        {turnstileSiteKey ? (
          <CaptchaWidget
            error={turnstileError}
            onToken={handleToken}
            provider={captchaProvider}
            resetSignal={resetSignal}
            siteKey={turnstileSiteKey}
          />
        ) : null}
      </div>
    </Banner>
  );
};

const TwoFactorStep = ({ onBack }: { readonly onBack: () => void }) => {
  const t = useT("homeAuth");
  const [method, setMethod] = useState<"backup" | "totp">("totp");
  const codeInputRef = useRef<HTMLInputElement>(null);

  const codeSchema = useMemo(
    () =>
      method === "totp" ? createTotpCodeInput(t) : createBackupCodeInput(t),
    [method, t]
  );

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

        if (!refreshed.ok || !refreshed.hasSession) {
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
      onSubmit: Schema.toStandardSchemaV1(codeSchema),
    },
  });

  const error = verify.data?.error;
  let problem: React.ReactNode = null;

  if (error) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={authErrorMessage(error, t)}
        variant="error"
      />
    );
  } else if (verify.isError) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={t("authErrorUnreachable")}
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
          ? t("authTwoFactorTotpPrompt")
          : t("authTwoFactorBackupPrompt")}
      </p>
      <form.Field name="code">
        {(field) => (
          <FormField
            autoComplete="one-time-code"
            className="font-mono"
            field={field}
            inputMode={method === "totp" ? "numeric" : "text"}
            label={
              method === "totp"
                ? t("authVerificationCodeLabel")
                : t("authBackupCodeLabel")
            }
            placeholder={method === "totp" ? "000000" : "xxxx-xxxx"}
            ref={codeInputRef}
            required
          />
        )}
      </form.Field>
      <BusyButton
        busy={verify.isPending}
        busyLabel={t("authVerifyingBusy")}
        className="mt-1 w-full justify-center max-sm:h-11 pointer-coarse:h-11"
        type="submit"
        variant="primary"
      >
        {t("authVerifyButton")}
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
            form.reset();
            setMethod((current) => (current === "totp" ? "backup" : "totp"));
            codeInputRef.current?.focus();
          }}
          type="button"
        >
          {method === "totp"
            ? t("authTwoFactorUseBackupCode")
            : t("authTwoFactorUseAppCode")}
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
          {t("authBackToSignIn")}
        </button>
      </div>
    </form>
  );
};

const MagicLinkStep = ({
  callbackURL = "/",
  captchaProvider,
  initialEmail = "",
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
  readonly callbackURL?: string;
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly initialEmail?: string;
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
  const t = useT("homeAuth");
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
        callbackURL,
        email: input.email,
        errorCallbackURL: signInErrorCallbackUrl(callbackURL),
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

      if (turnstileSiteKey) {
        onResetTurnstile();
      }

      setSentTo(variables.email);
    },
  });

  const form = useForm({
    defaultValues: { email: initialEmail },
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
            description={t("authMagicLinkSentDescription")}
            title={t("authMagicLinkSentTitle", { email: sentTo })}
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
            {t("authMagicLinkSendAnother")}
          </button>
          <button
            className={`${TEXT_LINK_BUTTON} text-kumo-subtle`}
            onClick={onBackToPassword}
            type="button"
          >
            {t("authMagicLinkUsePasswordInstead")}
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
        title={authErrorMessage(error, t)}
        variant="error"
      />
    );
  } else if (sendMagicLink.isError) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={t("authErrorUnreachable")}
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
              label={t("authEmailLabel")}
              ref={emailInputRef}
              required
              type="email"
            />
          )}
        </form.Field>
        <CaptchaWidget
          error={turnstileError}
          onToken={onToken}
          provider={captchaProvider}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
        <BusyButton
          busy={sendMagicLink.isPending}
          busyLabel={t("authSendLinkBusy")}
          className="mt-1 w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          type="submit"
          variant="primary"
        >
          {t("authMagicLinkSendButton")}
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
          {t("authMagicLinkUsePasswordInstead")}
        </button>
      </form>
    </div>
  );
};

const signInProblemBanner = ({
  captchaProvider,
  email,
  error,
  isError,
  t,
  turnstileSiteKey,
}: {
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly email: string | undefined;
  readonly error:
    | { readonly code?: string; readonly status?: number }
    | null
    | undefined;
  readonly isError: boolean;
  readonly t: NamespaceTranslator<"homeAuth">;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  if (error?.code === "EMAIL_NOT_VERIFIED" && email !== undefined) {
    return (
      <VerifyFirst
        captchaProvider={captchaProvider}
        email={email}
        turnstileSiteKey={turnstileSiteKey}
      />
    );
  }

  if (error) {
    return (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={authErrorMessage(error, t)}
        variant="error"
      />
    );
  }

  if (isError) {
    return (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={t("authErrorUnreachable")}
        variant="error"
      />
    );
  }

  return null;
};

const reconcileTwoFactorMode = (
  mode: "magic-link" | "password" | "two-factor",
  initialTwoFactor: boolean
) => {
  if (initialTwoFactor && mode !== "two-factor") {
    return "two-factor" as const;
  }

  if (!initialTwoFactor && mode === "two-factor") {
    return "password" as const;
  }

  return null;
};

const hasAnySocialProvider = (
  providers: SocialProvidersCapability | undefined
): providers is SocialProvidersCapability =>
  providers !== undefined && (providers.google || providers.github);

const defaultSignInMode = (
  initialTwoFactor: boolean,
  isMagicLinkCallbackError: boolean,
  magicLinkEnabled: boolean
) => {
  if (initialTwoFactor) {
    return "two-factor" as const;
  }

  if (isMagicLinkCallbackError && magicLinkEnabled) {
    return "magic-link" as const;
  }

  return "password" as const;
};

/**
 * Email and password sign-in, with optional OAuth providers, magic-link
 * sign-in, hosted captcha challenge, and two-factor verification (#32, #33, #38).
 */
export const SignInForm = ({
  callbackURL = "/",
  captchaProvider = "turnstile",
  initialEmail = "",
  initialError,
  initialTwoFactor = false,
  magicLinkEnabled = false,
  onTwoFactorChange,
  socialProviders,
  turnstileSiteKey = null,
}: {
  readonly callbackURL?: string;
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly initialEmail?: string;
  readonly initialError?: SignInCallbackError | undefined;
  readonly initialTwoFactor?: boolean;
  readonly magicLinkEnabled?: boolean;
  readonly onTwoFactorChange?: ((active: boolean) => void) | undefined;
  readonly socialProviders?: SocialProvidersCapability | undefined;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const t = useT("homeAuth");

  const isMagicLinkCallbackError =
    initialError === "EXPIRED_TOKEN" || initialError === "INVALID_TOKEN";

  const [mode, setMode] = useState<"magic-link" | "password" | "two-factor">(
    () =>
      defaultSignInMode(
        initialTwoFactor,
        isMagicLinkCallbackError,
        magicLinkEnabled
      )
  );

  const [prevInitialTwoFactor, setPrevInitialTwoFactor] =
    useState(initialTwoFactor);

  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  if (prevInitialTwoFactor !== initialTwoFactor) {
    setPrevInitialTwoFactor(initialTwoFactor);
    const nextMode = reconcileTwoFactorMode(mode, initialTwoFactor);

    if (nextMode !== null) {
      setMode(nextMode);
      setTurnstileToken(null);
      setTurnstileError(null);
    }
  }

  const [dismissedInitialError, setDismissedInitialError] = useState(false);

  const modeRef = useRef(mode);
  const previousModeRef = useRef(mode);
  const passwordEmailRef = useRef<HTMLInputElement>(null);
  const signInResetRef = useRef<(() => void) | null>(null);

  const switchMode = useCallback(
    (next: "magic-link" | "password" | "two-factor") => {
      setTurnstileToken(null);
      setTurnstileError(null);
      signInResetRef.current?.();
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
    setTurnstileError(t("authCaptchaRequired"));
  }, [t]);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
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

        if (!refreshed.ok || !refreshed.hasSession) {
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

  const { reset: resetSignIn } = signIn;

  useEffect(() => {
    signInResetRef.current = resetSignIn;
  }, [resetSignIn]);

  const handleAuthStart = useCallback(() => {
    dismissInitialError();
    resetSignIn();
  }, [dismissInitialError, resetSignIn]);

  const form = useForm({
    defaultValues: { email: initialEmail, password: "" },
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

  const hasSocial = hasAnySocialProvider(socialProviders);

  const callbackErrorBanner =
    initialError && !dismissedInitialError ? (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={signInCallbackErrorMessage(initialError, t)}
        variant="error"
      />
    ) : null;

  const errorCallbackURL = signInErrorCallbackUrl(callbackURL);

  const socialButtons = hasSocial ? (
    <SocialButtons
      callbackURL={callbackURL}
      errorCallbackURL={errorCallbackURL}
      onRequireTurnstile={requireTurnstile}
      onResetTurnstile={resetTurnstile}
      onStart={handleAuthStart}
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
          callbackURL={callbackURL}
          captchaProvider={captchaProvider}
          initialEmail={initialEmail}
          onBackToPassword={() => switchMode("password")}
          onRequireTurnstile={requireTurnstile}
          onResetTurnstile={resetTurnstile}
          onStart={handleAuthStart}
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

  const problem = signInProblemBanner({
    captchaProvider,
    email: signIn.variables?.credentials.email,
    error: signIn.data?.error,
    isError: signIn.isError,
    t,
    turnstileSiteKey,
  });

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
              label={t("authEmailLabel")}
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
                    {t("authForgotPasswordLink")}
                  </Link>
                ) : undefined
              }
            />
          )}
        </form.Field>
        <CaptchaWidget
          error={turnstileError}
          onToken={handleToken}
          provider={captchaProvider}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
        <BusyButton
          busy={signIn.isPending}
          busyLabel={t("authSigningInBusy")}
          className="mt-1 w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          type="submit"
          variant="primary"
        >
          {t("authSignInButton")}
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
            {t("authEmailSignInLinkInstead")}
          </button>
        ) : null}
      </form>
    </div>
  );
};
