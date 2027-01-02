import { Banner, Link, LinkButton } from "@cloudflare/kumo";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  NewPassword,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Schema } from "effect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { useInstanceStatusOfGate } from "../instance/setup-gate.tsx";
import { AuthHeading } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { authClient, authErrorMessage, refreshSession } from "./auth-client.ts";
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
  systemMailerAvailable: boolean,
  t: NamespaceTranslator<"homeAuth">
) => {
  if (error === "EXPIRED_TOKEN") {
    return {
      description: systemMailerAvailable
        ? t("authResetLinkExpiredRequestNew")
        : t("authResetLinkExpiredAskAdmin"),
      heading: t("authLinkExpiredHeading"),
    };
  }

  return {
    description: systemMailerAvailable
      ? t("authResetLinkInvalidRequestNew")
      : t("authResetLinkInvalidAskAdmin"),
    heading: t("authLinkDoesNotWorkHeading"),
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
  const t = useT("homeAuth");
  const { magicLinkEnabled } = useInstanceStatusOfGate();

  const normalizedInitialToken =
    initialError === undefined && initialToken !== undefined
      ? initialToken.trim() || null
      : null;

  const [capturedToken, setCapturedToken] = useState<string | null>(
    normalizedInitialToken
  );

  const [seenSearch, setSeenSearch] = useState<{
    readonly error: ResetPasswordLinkError | undefined;
    readonly token: string | null;
  }>({ error: initialError, token: normalizedInitialToken });

  const [phase, setPhase] = useState<ResetPhase>(() => {
    if (initialError !== undefined) {
      return { error: initialError, kind: "link-error" };
    }

    if (normalizedInitialToken === null) {
      return { error: "INVALID_TOKEN", kind: "link-error" };
    }

    return { kind: "form" };
  });

  const [syncVersion, setSyncVersion] = useState(0);

  if (initialError !== undefined && initialError !== seenSearch.error) {
    setSeenSearch({ error: initialError, token: null });
    setCapturedToken(null);
    setPhase({ error: initialError, kind: "link-error" });
    setSyncVersion((version) => version + 1);
  } else if (
    initialError === undefined &&
    normalizedInitialToken !== null &&
    (normalizedInitialToken !== seenSearch.token ||
      seenSearch.error !== undefined)
  ) {
    setSeenSearch({ error: undefined, token: normalizedInitialToken });
    setCapturedToken(normalizedInitialToken);
    setPhase({ kind: "form" });
    setSyncVersion((version) => version + 1);
  }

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

  const syncVersionRef = useRef(syncVersion);

  useLayoutEffect(() => {
    syncVersionRef.current = syncVersion;
  }, [syncVersion]);

  const resetPassword = useMutation({
    mutationFn: async (input: {
      readonly password: string;
      readonly requestVersion: number;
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
    onSuccess: (result, variables) => {
      if (variables.requestVersion !== syncVersionRef.current) {
        return;
      }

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

  const { isPending: resetPending, reset: resetMutation } = resetPassword;
  const lastSyncVersionRef = useRef(syncVersion);

  useEffect(() => {
    if (lastSyncVersionRef.current !== syncVersion) {
      lastSyncVersionRef.current = syncVersion;

      if (!resetPending) {
        resetMutation();
      }
    }
  }, [resetMutation, resetPending, syncVersion]);

  const form = useForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      if (resetPassword.isPending || capturedToken === null) {
        return;
      }

      resetPassword.mutate({
        password: value.password,
        requestVersion: syncVersionRef.current,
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
              {t("authResetPasswordUpdatedDescription")}
            </output>
          }
        >
          {t("authResetPasswordUpdatedHeading")}
        </AuthHeading>
        <LinkButton
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          href="/sign-in"
          variant="primary"
        >
          {t("authSignInButton")}
        </LinkButton>
      </>
    );
  }

  if (phase.kind === "link-error") {
    const copy = invalidLinkCopy(phase.error, magicLinkEnabled, t);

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
              className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
              href="/forgot-password"
              variant="primary"
            >
              {t("authResetLinkRequestNewButton")}
            </LinkButton>
            <p className="mt-6 text-center text-base text-kumo-subtle">
              {t("authRememberedPassword")}{" "}
              <Link
                className="inline-flex min-h-6 items-center font-medium"
                href="/sign-in"
              >
                {t("authSignInButton")}
              </Link>
            </p>
          </>
        ) : (
          <p className="text-base text-kumo-subtle">
            {t("authRememberedPassword")}{" "}
            <Link
              className="inline-flex min-h-6 items-center font-medium"
              href="/sign-in"
            >
              {t("authSignInButton")}
            </Link>
          </p>
        )}
      </>
    );
  }

  const isCurrentAttempt =
    resetPassword.variables?.requestVersion === syncVersion;

  const error = isCurrentAttempt ? resetPassword.data?.error : undefined;
  let problem: React.ReactNode = null;

  if (error) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        key={resetPassword.submittedAt}
        role="alert"
        title={authErrorMessage(error, t)}
        variant="error"
      />
    );
  } else if (isCurrentAttempt && resetPassword.isError) {
    problem = (
      <Banner
        icon={<WarningCircleIcon />}
        key={resetPassword.submittedAt}
        role="alert"
        title={t("authErrorUnreachable")}
        variant="error"
      />
    );
  }

  return (
    <>
      <AuthHeading description={t("authResetPasswordDescription")}>
        {t("authResetPasswordHeading")}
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
              description={t("authPasswordHint", {
                max: MAX_PASSWORD_LENGTH,
                min: MIN_PASSWORD_LENGTH,
              })}
              field={field}
              label={t("authNewPasswordLabel")}
            />
          )}
        </form.Field>
        <BusyButton
          busy={resetPassword.isPending}
          busyLabel={t("authResetPasswordBusy")}
          className="mt-1 w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          type="submit"
          variant="primary"
        >
          {t("authResetPasswordButton")}
        </BusyButton>
      </form>
      <p className="mt-6 text-center text-base text-kumo-subtle">
        <Link
          className="inline-flex min-h-6 items-center font-medium transition-none"
          href="/sign-in"
        >
          {t("authBackToSignIn")}
        </Link>
      </p>
    </>
  );
};
