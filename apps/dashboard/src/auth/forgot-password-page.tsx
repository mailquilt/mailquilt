import { Banner, Button, Link, LinkButton } from "@cloudflare/kumo";
import { EmailAddress } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";

import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { useInstanceStatusOfGate } from "../instance/setup-gate.tsx";
import { AuthHeading } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SignedOutOnly } from "../layout/session-gates.tsx";
import {
  authClient,
  authErrorMessage,
  turnstileFetchOptions,
  UNREACHABLE_MESSAGE,
} from "./auth-client.ts";
import {
  CAPTCHA_REQUIRED_MESSAGE,
  CaptchaWidget,
  resolveAuthCaptcha,
} from "./captcha-widget.tsx";
import {
  inboxFor,
  RESEND_COOLDOWN_SECONDS,
  useCountdown,
} from "./check-inbox.tsx";

const ResetRequest = Schema.Struct({ email: EmailAddress });

const PasswordResetUnavailable = () => (
  <SignedOutOnly>
    <AuthHeading description="This Mailquilt doesn’t have Account emails configured yet, so it can’t send password reset emails. Ask your instance admin for help.">
      Password reset isn’t set up
    </AuthHeading>
    <p className="text-base text-kumo-subtle">
      Remembered your password?{" "}
      <Link
        className="inline-flex min-h-6 items-center font-medium"
        href="/sign-in"
      >
        Sign in
      </Link>
    </p>
  </SignedOutOnly>
);

const ResetEmailSent = ({
  captchaProvider,
  email,
  onTryDifferentEmail,
  turnstileSiteKey,
}: {
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly email: string;
  readonly onTryDifferentEmail: () => void;
  readonly turnstileSiteKey: string | null;
}) => {
  const countdown = useCountdown(RESEND_COOLDOWN_SECONDS);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const sentOutputRef = useRef<HTMLOutputElement>(null);
  const resendStatusRef = useRef<HTMLOutputElement>(null);

  useEffect(() => {
    sentOutputRef.current?.focus();
  }, []);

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

  const resend = useMutation({
    mutationFn: (token: string | null) =>
      authClient.requestPasswordReset({
        email,
        fetchOptions: turnstileFetchOptions(token),
        redirectTo: `${window.location.origin}/reset-password`,
      }),
    onError: () => {
      if (turnstileSiteKey) {
        resetTurnstile();
      }

      resendStatusRef.current?.focus();
    },
    onSuccess: (result) => {
      if (result.error) {
        if (turnstileSiteKey) {
          resetTurnstile();
        }

        if (result.error.status === 429) {
          countdown.restart();
        }

        resendStatusRef.current?.focus();

        return;
      }

      countdown.restart();

      if (turnstileSiteKey) {
        resetTurnstile();
      }

      resendStatusRef.current?.focus();
    },
  });

  const inbox = inboxFor(email);
  const waiting = countdown.remaining > 0;
  const resendError = resend.data?.error;

  const resendStatusMessage =
    resend.isSuccess && !resendError && !resend.isPending
      ? `We sent another link if an account exists for ${email}.`
      : "";

  let resendProblem: React.ReactNode = null;

  if (resendError) {
    resendProblem = (
      <Banner
        icon={<WarningCircleIcon />}
        key={resend.submittedAt}
        role="alert"
        title={authErrorMessage(resendError)}
        variant="error"
      />
    );
  } else if (resend.isError) {
    resendProblem = (
      <Banner
        icon={<WarningCircleIcon />}
        key={resend.submittedAt}
        role="alert"
        title={UNREACHABLE_MESSAGE}
        variant="error"
      />
    );
  }

  return (
    <>
      <AuthHeading
        description={
          <output className="outline-none" ref={sentOutputRef} tabIndex={-1}>
            If an account exists for{" "}
            <strong className="font-medium wrap-anywhere text-kumo-strong">
              {email}
            </strong>
            , we sent a link to reset your password. The link works for one
            hour.
          </output>
        }
      >
        Check your email
      </AuthHeading>
      <div className="flex flex-col gap-3">
        {inbox ? (
          <LinkButton
            className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
            href={inbox.url}
            rel="noopener noreferrer"
            target="_blank"
            variant="primary"
          >
            Open {inbox.name}
          </LinkButton>
        ) : (
          <LinkButton
            className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
            href="/sign-in"
            variant="primary"
          >
            Back to sign in
          </LinkButton>
        )}
        {resendProblem}
        {turnstileSiteKey ? (
          <CaptchaWidget
            error={turnstileError}
            onToken={handleToken}
            provider={captchaProvider}
            resetSignal={resetSignal}
            siteKey={turnstileSiteKey}
          />
        ) : null}
        <BusyButton
          busy={resend.isPending}
          busyLabel="Sending…"
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          disabled={waiting}
          onClick={() => {
            if (resend.isPending || waiting) {
              return;
            }

            if (turnstileSiteKey && !turnstileToken) {
              setTurnstileError(CAPTCHA_REQUIRED_MESSAGE);

              return;
            }

            resend.mutate(turnstileToken);
          }}
          type="button"
          variant="secondary"
        >
          {waiting
            ? `Resend reset link in ${countdown.remaining}s`
            : "Resend reset link"}
        </BusyButton>
        <output
          className={
            resendStatusMessage === ""
              ? "sr-only outline-none"
              : "block text-sm wrap-anywhere text-kumo-subtle outline-none"
          }
          ref={resendStatusRef}
          tabIndex={-1}
        >
          {resendStatusMessage}
        </output>
        <Button
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          onClick={onTryDifferentEmail}
          type="button"
          variant="secondary"
        >
          Try a different email
        </Button>
      </div>
      <p className="mt-8 border-t border-kumo-hairline pt-5 text-base text-kumo-subtle">
        Not there after a minute? Check your spam and promotions folders.
        {inbox ? (
          <>
            {" "}
            <Link
              className="inline-flex min-h-6 items-center font-medium"
              href="/sign-in"
            >
              Back to sign in
            </Link>
          </>
        ) : null}
      </p>
    </>
  );
};

const ForgotPasswordForm = ({
  captchaProvider,
  turnstileSiteKey,
}: {
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly turnstileSiteKey: string | null;
}) => {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const focusEmailOnReturnRef = useRef(false);

  useEffect(() => {
    if (sentTo !== null) {
      return;
    }

    if (focusEmailOnReturnRef.current) {
      focusEmailOnReturnRef.current = false;
      emailInputRef.current?.focus();
    }
  }, [sentTo]);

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

  const requestReset = useMutation({
    mutationFn: (input: {
      readonly email: string;
      readonly token: string | null;
    }) =>
      authClient.requestPasswordReset({
        email: input.email,
        fetchOptions: turnstileFetchOptions(input.token),
        redirectTo: `${window.location.origin}/reset-password`,
      }),
    onError: () => {
      if (turnstileSiteKey) {
        resetTurnstile();
      }
    },
    onSuccess: (result, variables) => {
      if (result.error) {
        if (turnstileSiteKey) {
          resetTurnstile();
        }

        return;
      }

      setSentTo(variables.email);
    },
  });

  const form = useForm({
    defaultValues: { email: "" },
    onSubmit: ({ value }) => {
      if (requestReset.isPending) {
        return;
      }

      if (turnstileSiteKey && !turnstileToken) {
        setTurnstileError(CAPTCHA_REQUIRED_MESSAGE);

        return;
      }

      requestReset.mutate({ email: value.email, token: turnstileToken });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(ResetRequest) },
  });

  if (sentTo !== null) {
    return (
      <ResetEmailSent
        captchaProvider={captchaProvider}
        email={sentTo}
        onTryDifferentEmail={() => {
          focusEmailOnReturnRef.current = true;
          setSentTo(null);
          requestReset.reset();
          setTurnstileError(null);
          setTurnstileToken(null);
        }}
        turnstileSiteKey={turnstileSiteKey}
      />
    );
  }

  const error = requestReset.data?.error;
  let problem: React.ReactNode = null;

  if (error) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        key={requestReset.submittedAt}
        role="alert"
        title={authErrorMessage(error)}
        variant="error"
      />
    );
  } else if (requestReset.isError) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        key={requestReset.submittedAt}
        role="alert"
        title={UNREACHABLE_MESSAGE}
        variant="error"
      />
    );
  }

  return (
    <>
      <AuthHeading description="Enter your account email and we’ll send you a link to choose a new password.">
        Reset your password
      </AuthHeading>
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
        <CaptchaWidget
          error={turnstileError}
          onToken={handleToken}
          provider={captchaProvider}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
        <BusyButton
          busy={requestReset.isPending}
          busyLabel="Sending link…"
          className="mt-1 w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          type="submit"
          variant="primary"
        >
          Send reset link
        </BusyButton>
      </form>
      <p className="mt-6 text-center text-base text-kumo-subtle">
        <Link
          className="inline-flex min-h-6 items-center font-medium transition-none"
          href="/sign-in"
        >
          Back to sign in
        </Link>
      </p>
    </>
  );
};

/**
 * Request a password reset email when a System Mailer is configured; otherwise
 * explains why password reset isn't available and points back to sign-in.
 */
export const ForgotPasswordPage = () => {
  const {
    authCaptchaProvider,
    hcaptchaSiteKey,
    magicLinkEnabled,
    turnstileSiteKey,
  } = useInstanceStatusOfGate();

  const authCaptcha = resolveAuthCaptcha({
    authCaptchaProvider,
    hcaptchaSiteKey,
    turnstileSiteKey,
  });

  if (!magicLinkEnabled) {
    return <PasswordResetUnavailable />;
  }

  return (
    <SignedOutOnly>
      <ForgotPasswordForm
        captchaProvider={authCaptcha?.provider}
        turnstileSiteKey={authCaptcha?.siteKey ?? null}
      />
    </SignedOutOnly>
  );
};
