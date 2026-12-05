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
  TURNSTILE_TOKEN_HEADER,
  UNREACHABLE_MESSAGE,
} from "./auth-client.ts";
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

const turnstileFetchOptions = (token: string | null) =>
  token ? { headers: { [TURNSTILE_TOKEN_HEADER]: token } } : undefined;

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
    <Banner
      action={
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
      }
      description={
        send.isError
          ? LINK_NOT_SENT_MESSAGE
          : "Open the link we emailed you to finish signing up."
      }
      icon={<WarningIcon />}
      role="alert"
      title="Verify your email address first"
      variant="alert"
    />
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
        await authClient.$store.atoms.session?.get().refetch();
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
          className="font-medium text-kumo-default underline"
          onClick={() => {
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
          className="text-kumo-subtle underline"
          onClick={onBack}
          type="button"
        >
          Back to sign in
        </button>
      </div>
    </form>
  );
};

const MagicLinkStep = ({
  onBackToPassword,
  turnstileSiteKey,
}: {
  readonly onBackToPassword: () => void;
  readonly turnstileSiteKey: string | null | undefined;
}) => {
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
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

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  const sendMagicLink = useMutation({
    mutationFn: (input: {
      readonly email: string;
      readonly token: string | null;
    }) =>
      authClient.signIn.magicLink({
        callbackURL: "/",
        email: input.email,
        fetchOptions: turnstileFetchOptions(input.token),
      }),
    onSuccess: (result, variables) => {
      if (result.error) {
        if (turnstileSiteKey) {
          setResetSignal((count) => count + 1);
        }

        return;
      }

      setSentTo(variables.email);
    },
    onError: () => {
      if (turnstileSiteKey) {
        setResetSignal((count) => count + 1);
      }
    },
  });

  const form = useForm({
    defaultValues: { email: "" },
    onSubmit: ({ value }) => {
      if (sendMagicLink.isPending) {
        return;
      }

      if (turnstileSiteKey && !turnstileToken) {
        setTurnstileError("Complete the verification challenge and try again.");

        return;
      }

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
            className="font-medium text-kumo-default underline"
            onClick={() => {
              setSentTo(null);
              sendMagicLink.reset();

              if (turnstileSiteKey) {
                setResetSignal((count) => count + 1);
              }
            }}
            type="button"
          >
            Send another link
          </button>
          <button
            className="text-kumo-subtle underline"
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
        onToken={handleToken}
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
        className="text-center text-sm font-medium text-kumo-default underline"
        onClick={onBackToPassword}
        type="button"
      >
        Sign in with password instead
      </button>
    </form>
  );
};

interface SocialProvidersCapability {
  readonly github: boolean;
  readonly google: boolean;
}

const SocialButtons = ({
  providers,
}: {
  readonly providers: SocialProvidersCapability;
}) => {
  const social = useMutation({
    mutationFn: (provider: "github" | "google") =>
      authClient.signIn.social({ callbackURL: "/", provider }),
  });

  const activeProvider = social.isPending ? social.variables : null;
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
            onClick={() => social.mutate("google")}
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
            onClick={() => social.mutate("github")}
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

/**
 * Email and password sign-in, with optional OAuth providers, magic-link
 * sign-in, hosted Turnstile challenge, and two-factor verification (#32, #33, #38).
 */
export const SignInForm = ({
  initialTwoFactor = false,
  magicLinkEnabled = false,
  socialProviders,
  turnstileSiteKey = null,
}: {
  readonly initialTwoFactor?: boolean;
  readonly magicLinkEnabled?: boolean;
  readonly socialProviders?: SocialProvidersCapability | undefined;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const [mode, setMode] = useState<"magic-link" | "password" | "two-factor">(
    initialTwoFactor ? "two-factor" : "password"
  );

  const modeRef = useRef(mode);
  const previousModeRef = useRef(mode);
  const passwordEmailRef = useRef<HTMLInputElement>(null);

  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const switchMode = useCallback(
    (next: "magic-link" | "password" | "two-factor") => {
      if (next !== "password") {
        setTurnstileToken(null);
        setTurnstileError(null);
      }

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

  const signIn = useMutation({
    mutationFn: (input: {
      readonly credentials: typeof Credentials.Type;
      readonly token: string | null;
    }) =>
      authClient.signIn.email({
        ...input.credentials,
        fetchOptions: turnstileFetchOptions(input.token),
      }),
    onSuccess: (result) => {
      if (modeRef.current !== "password") {
        return;
      }

      if (result.error) {
        if (turnstileSiteKey) {
          setResetSignal((count) => count + 1);
        }

        return;
      }

      if (isTwoFactorRedirect(result.data)) {
        switchMode("two-factor");
      }
    },
    onError: () => {
      if (turnstileSiteKey) {
        setResetSignal((count) => count + 1);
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
        setTurnstileError("Complete the verification challenge and try again.");

        return;
      }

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

  if (mode === "magic-link") {
    return (
      <div className="flex flex-col gap-5">
        {hasSocial ? <SocialButtons providers={socialProviders} /> : null}
        <MagicLinkStep
          onBackToPassword={() => switchMode("password")}
          turnstileSiteKey={turnstileSiteKey}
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
      {hasSocial ? <SocialButtons providers={socialProviders} /> : null}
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
            className="text-center text-sm font-medium text-kumo-default underline aria-disabled:opacity-50"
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
