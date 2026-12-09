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
import { TurnstileWidget } from "./turnstile-widget.tsx";

const ResetRequest = Schema.Struct({ email: EmailAddress });

const TURNSTILE_REQUIRED_MESSAGE =
  "Complete the verification challenge and try again.";

const PasswordResetUnavailable = () => (
  <SignedOutOnly>
    <AuthHeading description="This Mailquilt doesn’t have a System Mailer configured yet, so it can’t send password reset emails. Ask your instance admin for help.">
      Password reset isn’t set up
    </AuthHeading>
    <p className="text-base text-kumo-subtle">
      Remembered your password?{" "}
      <Link className="font-medium" href="/sign-in">
        Sign in
      </Link>
    </p>
  </SignedOutOnly>
);

const ForgotPasswordForm = ({
  turnstileSiteKey,
}: {
  readonly turnstileSiteKey: string | null;
}) => {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const sentOutputRef = useRef<HTMLOutputElement>(null);
  const focusEmailOnReturnRef = useRef(false);

  useEffect(() => {
    if (sentTo !== null) {
      sentOutputRef.current?.focus();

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
        setTurnstileError(TURNSTILE_REQUIRED_MESSAGE);

        return;
      }

      requestReset.mutate({ email: value.email, token: turnstileToken });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(ResetRequest) },
  });

  if (sentTo !== null) {
    return (
      <>
        <AuthHeading
          description={
            <output className="outline-none" ref={sentOutputRef} tabIndex={-1}>
              If an account exists for{" "}
              <strong className="font-medium wrap-anywhere text-kumo-strong">
                {sentTo}
              </strong>
              , we sent a link to reset your password. The link works for one
              hour.
            </output>
          }
        >
          Check your email
        </AuthHeading>
        <div className="flex flex-col gap-3">
          <LinkButton
            className="w-full justify-center max-sm:h-11"
            href="/sign-in"
            variant="primary"
          >
            Back to sign in
          </LinkButton>
          <Button
            className="w-full justify-center max-sm:h-11"
            onClick={() => {
              focusEmailOnReturnRef.current = true;
              setSentTo(null);
              requestReset.reset();
              setTurnstileError(null);

              if (turnstileSiteKey) {
                resetTurnstile();
              }
            }}
            type="button"
            variant="secondary"
          >
            Try a different email
          </Button>
        </div>
        <p className="mt-8 border-t border-kumo-hairline pt-5 text-base text-kumo-subtle">
          Not there after a minute? Check your spam and promotions folders.
        </p>
      </>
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
        <TurnstileWidget
          error={turnstileError}
          onToken={handleToken}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
        <BusyButton
          busy={requestReset.isPending}
          busyLabel="Sending link…"
          className="mt-1 w-full justify-center max-sm:h-11"
          type="submit"
          variant="primary"
        >
          Send reset link
        </BusyButton>
      </form>
      <p className="mt-6 text-center text-sm text-kumo-subtle">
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
  const { magicLinkEnabled, turnstileSiteKey } = useInstanceStatusOfGate();

  if (!magicLinkEnabled) {
    return <PasswordResetUnavailable />;
  }

  return (
    <SignedOutOnly>
      <ForgotPasswordForm turnstileSiteKey={turnstileSiteKey} />
    </SignedOutOnly>
  );
};
