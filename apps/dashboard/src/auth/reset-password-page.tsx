import { Banner, Link, LinkButton } from "@cloudflare/kumo";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  NewPassword,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Schema } from "effect";
import { useEffect, useRef, useState } from "react";

import { submitForm } from "../forms/submit-form.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { useInstanceStatusOfGate } from "../instance/setup-gate.tsx";
import { AuthHeading } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  authClient,
  authErrorMessage,
  refreshSession,
  UNREACHABLE_MESSAGE,
} from "./auth-client.ts";
import { PasswordField } from "./password-field.tsx";

const ResetPasswordInput = Schema.Struct({
  password: NewPassword,
});

export type ResetPasswordLinkError = "EXPIRED_TOKEN" | "INVALID_TOKEN";

type ResetPhase =
  | { readonly kind: "form" }
  | { readonly kind: "link-error"; readonly error: ResetPasswordLinkError }
  | { readonly kind: "succeeded" };

const invalidLinkCopy = (
  error: ResetPasswordLinkError,
  systemMailerAvailable: boolean
) => {
  const nextStep = systemMailerAvailable
    ? "Request a new link to choose a new password."
    : "Ask your instance admin for help.";

  if (error === "EXPIRED_TOKEN") {
    return {
      description: `Password reset links work for one hour and can only be used once. ${nextStep}`,
      heading: "This link has expired",
    };
  }

  return {
    description: `It may have already been used or copied only in part. ${nextStep}`,
    heading: "This link doesn’t work",
  };
};

/**
 * Redeem a password reset link and choose a new password. Works even when the
 * browser already holds a session cookie, captures the token in state and
 * removes it from the address bar on mount, and refreshes client session state
 * once the reset revokes prior sessions.
 */
export const ResetPasswordPage = ({
  error: initialError,
  onTokenCaptured,
  token: initialToken,
}: {
  readonly error?: ResetPasswordLinkError | undefined;
  readonly onTokenCaptured?: (() => void) | undefined;
  readonly token?: string | undefined;
}) => {
  const { magicLinkEnabled } = useInstanceStatusOfGate();

  const [capturedToken, setCapturedToken] = useState<string | null>(() => {
    if (initialError !== undefined || !initialToken) {
      return null;
    }

    const trimmed = initialToken.trim();

    return trimmed.length > 0 ? trimmed : null;
  });

  if (initialError === undefined && initialToken !== undefined) {
    const trimmed = initialToken.trim();

    if (trimmed.length > 0 && capturedToken !== trimmed) {
      setCapturedToken(trimmed);
    }
  }

  const [phase, setPhase] = useState<ResetPhase>(() => {
    if (initialError !== undefined) {
      return { error: initialError, kind: "link-error" };
    }

    if (capturedToken === null) {
      return { error: "INVALID_TOKEN", kind: "link-error" };
    }

    return { kind: "form" };
  });

  const statusOutputRef = useRef<HTMLOutputElement>(null);
  const focusStatusOnChangeRef = useRef(false);
  const onTokenCapturedRef = useRef(onTokenCaptured);

  useEffect(() => {
    onTokenCapturedRef.current = onTokenCaptured;
  }, [onTokenCaptured]);

  useEffect(() => {
    if (initialToken !== undefined) {
      onTokenCapturedRef.current?.();
    }
  }, [initialToken]);

  useEffect(() => {
    if (phase.kind !== "form" && focusStatusOnChangeRef.current) {
      focusStatusOnChangeRef.current = false;
      statusOutputRef.current?.focus();
    }
  }, [phase]);

  const resetPassword = useMutation({
    mutationFn: async (input: {
      readonly password: string;
      readonly token: string;
    }) => {
      const result = await authClient.resetPassword({
        newPassword: input.password,
        token: input.token,
      });

      if (!result.error) {
        await refreshSession();
      }

      return result;
    },
    onSuccess: (result) => {
      if (!result.error) {
        focusStatusOnChangeRef.current = true;
        setPhase({ kind: "succeeded" });

        return;
      }

      if (
        result.error.code === "EXPIRED_TOKEN" ||
        result.error.code === "INVALID_TOKEN"
      ) {
        focusStatusOnChangeRef.current = true;
        setPhase({ error: result.error.code, kind: "link-error" });
      }
    },
  });

  const form = useForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      if (resetPassword.isPending || capturedToken === null) {
        return;
      }

      resetPassword.mutate({
        password: value.password,
        token: capturedToken,
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(ResetPasswordInput) },
  });

  if (phase.kind === "succeeded") {
    return (
      <>
        <AuthHeading
          description={
            <output
              className="outline-none"
              ref={statusOutputRef}
              tabIndex={-1}
            >
              Your new password is saved and your other sessions have been
              signed out. Sign in with your new password to continue.
            </output>
          }
        >
          Password updated
        </AuthHeading>
        <LinkButton
          className="w-full justify-center max-sm:h-11"
          href="/sign-in"
          variant="primary"
        >
          Sign in
        </LinkButton>
      </>
    );
  }

  if (phase.kind === "link-error") {
    const copy = invalidLinkCopy(phase.error, magicLinkEnabled);

    return (
      <>
        <AuthHeading
          description={
            <output
              className="outline-none"
              ref={statusOutputRef}
              tabIndex={-1}
            >
              {copy.description}
            </output>
          }
        >
          {copy.heading}
        </AuthHeading>
        {magicLinkEnabled ? (
          <>
            <LinkButton
              className="w-full justify-center max-sm:h-11"
              href="/forgot-password"
              variant="primary"
            >
              Request a new link
            </LinkButton>
            <p className="mt-6 text-center text-sm text-kumo-subtle">
              Remembered your password?{" "}
              <Link className="font-medium" href="/sign-in">
                Sign in
              </Link>
            </p>
          </>
        ) : (
          <p className="text-base text-kumo-subtle">
            Remembered your password?{" "}
            <Link className="font-medium" href="/sign-in">
              Sign in
            </Link>
          </p>
        )}
      </>
    );
  }

  const error = resetPassword.data?.error;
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
  } else if (resetPassword.isError) {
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
    <>
      <AuthHeading description="Saving a new password signs out your other sessions.">
        Choose a new password
      </AuthHeading>
      <form
        className="flex flex-col gap-5"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem}
        <form.Field name="password">
          {(field) => (
            <PasswordField
              autoComplete="new-password"
              description={`${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters.`}
              field={field}
              label="New password"
            />
          )}
        </form.Field>
        <BusyButton
          busy={resetPassword.isPending}
          busyLabel="Resetting password…"
          className="mt-1 w-full justify-center max-sm:h-11"
          type="submit"
          variant="primary"
        >
          Reset password
        </BusyButton>
      </form>
      <p className="mt-6 text-center text-sm text-kumo-subtle">
        <Link className="font-medium" href="/sign-in">
          Back to sign in
        </Link>
      </p>
    </>
  );
};
