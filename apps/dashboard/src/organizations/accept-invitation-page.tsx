import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  NewPassword,
  PersonName,
} from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { DateTime, Schema } from "effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import {
  failedWithoutRealData,
  loadingFirstTime,
  updateQueryData,
} from "../api.ts";
import {
  authClient,
  PASSWORD_COMPROMISED_MESSAGE,
  refreshSession,
  UNREACHABLE_MESSAGE,
  useRetryableSession,
} from "../auth/auth-client.ts";
import {
  CAPTCHA_REQUIRED_MESSAGE,
  CaptchaWidget,
  resolveAuthCaptcha,
} from "../auth/captcha-widget.tsx";
import { clearVerificationEmail } from "../auth/check-inbox.tsx";
import { PasswordField } from "../auth/password-field.tsx";
import { SocialButtons } from "../auth/social-buttons.tsx";
import type { SocialProvidersCapability } from "../auth/social-buttons.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { WarningCircleIcon, WarningIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { AuthHeading, AuthLayout } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PageLoadFailed, PageLoading } from "../layout/page-states.tsx";
import { Redirect } from "../layout/redirect.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useAcceptInvitation,
  useAcceptInvitationWithNewAccount,
  useInvitationPreview,
} from "./members-api.ts";
import {
  clearOrganizationForReauth,
  clearRemembered,
  organizationsQueryKey,
  rememberOrganization,
} from "./organizations.tsx";
import {
  clearPendingInvitationToken,
  readPendingInvitationToken,
  savePendingInvitationToken,
} from "./pending-invitation-token.ts";
import { ROLE_LABELS } from "./roles.ts";

const InviteNewAccount = Schema.Struct({
  name: PersonName,
  password: NewPassword,
});

const formatExpiry = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    DateTime.toDateUtc(dt)
  );

const formatInviteHeadingDescription = (
  invitation: {
    readonly expiresAt: DateTime.Utc;
    readonly role: keyof typeof ROLE_LABELS;
  },
  showCreateAccountHint: boolean
) => {
  const roleLabel = ROLE_LABELS[invitation.role];
  const expiry = formatExpiry(invitation.expiresAt);

  if (showCreateAccountHint) {
    return `You’ve been invited as ${roleLabel}. Create your account below. It uses the email address this link was sent to. Expires ${expiry}.`;
  }

  return `You’ve been invited as ${roleLabel}. Expires ${expiry}.`;
};

const acceptErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t accept this invitation. Check your connection, then try again.",
    overrides: {
      InvitationEmailMismatch:
        "This invitation was sent to a different email address. Sign in with the invited email to accept it.",
      InvitationNotFound: "This invitation link has expired or been revoked.",
      MemberAlreadyExists: "You’re already a member of this organization.",
    },
  });

const newAccountErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback: UNREACHABLE_MESSAGE,
    overrides: {
      CaptchaFailed: CAPTCHA_REQUIRED_MESSAGE,
      InvitationNotFound: "This invitation link has expired or been revoked.",
      PasswordCompromised: PASSWORD_COMPROMISED_MESSAGE,
      RateLimited: "Too many attempts. Try again later.",
    },
  });

const InviteSignUpSection = ({
  acceptNewAccount,
  accountAlreadyExists,
  captchaProvider,
  onGoToSignIn,
  onSubmitNewAccount,
  socialProviders,
  token,
  turnstileSiteKey,
}: {
  readonly acceptNewAccount: ReturnType<
    typeof useAcceptInvitationWithNewAccount
  >;
  readonly accountAlreadyExists: boolean;
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly onGoToSignIn: () => void;
  readonly onSubmitNewAccount: (input: {
    readonly name: string;
    readonly password: string;
    readonly turnstileToken: string | null;
    readonly onErrorReset: () => void;
  }) => void;
  readonly socialProviders: SocialProvidersCapability | undefined;
  readonly token: string;
  readonly turnstileSiteKey: string | null | undefined;
}) => {
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const existingAccountButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (accountAlreadyExists) {
      existingAccountButtonRef.current?.focus();
    }
  }, [accountAlreadyExists]);

  const handleToken = useCallback((nextToken: string | null) => {
    setTurnstileToken(nextToken);

    if (nextToken !== null) {
      setTurnstileError(null);
    }
  }, []);

  const requireTurnstile = useCallback(() => {
    setTurnstileError(CAPTCHA_REQUIRED_MESSAGE);
  }, []);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    setResetSignal((count) => count + 1);
  }, []);

  const form = useForm({
    defaultValues: { name: "", password: "" },
    onSubmit: ({ value }) => {
      if (acceptNewAccount.isPending) {
        return;
      }

      if (turnstileSiteKey && !turnstileToken) {
        requireTurnstile();

        return;
      }

      const decoded = Schema.decodeSync(InviteNewAccount)(value);

      onSubmitNewAccount({
        name: decoded.name,
        onErrorReset: () => {
          if (turnstileSiteKey) {
            resetTurnstile();
          }
        },
        password: decoded.password,
        turnstileToken,
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(InviteNewAccount) },
  });

  if (accountAlreadyExists) {
    return (
      <div className="flex flex-col gap-4">
        <Banner
          description="Sign in with your existing account to accept this invitation. You’ll come right back here."
          icon={<WarningIcon />}
          role="alert"
          title="An account already exists for this email address"
          variant="alert"
        />
        <Button
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          onClick={onGoToSignIn}
          ref={existingAccountButtonRef}
          type="button"
          variant="primary"
        >
          Sign in to accept
        </Button>
      </div>
    );
  }

  const hasSocial =
    socialProviders !== undefined &&
    (socialProviders.google || socialProviders.github);

  const problem = acceptNewAccount.isError
    ? newAccountErrorMessage(acceptNewAccount.error)
    : null;

  return (
    <div className="flex flex-col gap-5">
      {hasSocial ? (
        <SocialButtons
          callbackURL="/invitations/accept"
          dividerLabel="or create with password"
          errorCallbackURL="/sign-in?next=%2Finvitations%2Faccept"
          onRequireTurnstile={requireTurnstile}
          onResetTurnstile={resetTurnstile}
          onStart={() => {
            savePendingInvitationToken(token);
          }}
          providers={socialProviders}
          turnstileSiteKey={turnstileSiteKey}
          turnstileToken={turnstileToken}
        />
      ) : null}
      <form
        className="flex flex-col gap-5"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={problem}
            variant="error"
          />
        ) : null}
        <form.Field name="name">
          {(field) => (
            <FormField
              autoComplete="name"
              field={field}
              label="Your name"
              required
            />
          )}
        </form.Field>
        <form.Field name="password">
          {(field) => (
            <PasswordField
              autoComplete="new-password"
              description={`${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters.`}
              field={field}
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
          busy={acceptNewAccount.isPending}
          busyLabel="Creating account and joining…"
          className="mt-1 w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          type="submit"
          variant="primary"
        >
          Create account and join
        </BusyButton>
      </form>
      <p className="text-center text-sm text-kumo-subtle">
        Already have an account?{" "}
        <button
          className="inline-flex min-h-6 cursor-pointer items-center justify-center rounded-sm font-medium text-kumo-strong underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          onClick={onGoToSignIn}
          type="button"
        >
          Sign in to accept
        </button>
      </p>
    </div>
  );
};

const MissingInvitationToken = ({
  hosted,
  loadingSession,
  signedIn,
}: {
  readonly hosted: boolean;
  readonly loadingSession: boolean;
  readonly signedIn: boolean;
}) => {
  if (loadingSession) {
    return <PageLoading />;
  }

  if (signedIn) {
    return <Redirect replace to="/" />;
  }

  return (
    <AuthLayout hosted={hosted}>
      <AuthHeading description="This invitation link is missing its token. Ask an organization owner to send a new invitation.">
        Invitation not found
      </AuthHeading>
      <LinkButton
        className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
        href="/"
        variant="primary"
      >
        Go to Mailquilt
      </LinkButton>
    </AuthLayout>
  );
};

const InvitationExpired = ({ hosted }: { readonly hosted: boolean }) => (
  <AuthLayout hosted={hosted}>
    <AuthHeading description="This invitation link has expired, was already accepted, or has been revoked. Ask an organization owner for a new one.">
      Invitation expired
    </AuthHeading>
    <LinkButton
      className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
      href="/"
      variant="primary"
    >
      Go to Mailquilt
    </LinkButton>
  </AuthLayout>
);

const SIGN_OUT_FAILED_MESSAGE =
  "Couldn’t sign out. Check your connection, then try again.";

const signedInActionError = (
  accept: ReturnType<typeof useAcceptInvitation>,
  signOutFailed: boolean
) => {
  if (accept.isError) {
    return acceptErrorMessage(accept.error);
  }

  if (signOutFailed) {
    return SIGN_OUT_FAILED_MESSAGE;
  }

  return null;
};

const SignedInInviteActions = ({
  accept,
  email,
  onAccept,
  onSignOut,
  signOutFailed,
  signOutPending,
}: {
  readonly accept: ReturnType<typeof useAcceptInvitation>;
  readonly email: string;
  readonly onAccept: () => void;
  readonly onSignOut: () => void;
  readonly signOutFailed: boolean;
  readonly signOutPending: boolean;
}) => {
  const problem = signedInActionError(accept, signOutFailed);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-kumo-subtle">
        Signed in as{" "}
        <strong className="font-medium wrap-anywhere text-kumo-strong">
          {email}
        </strong>
        .
      </p>
      {problem ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={problem}
          variant="error"
        />
      ) : null}
      <div className="flex flex-col gap-2.5">
        <BusyButton
          busy={accept.isPending}
          busyLabel="Joining…"
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          onClick={onAccept}
          type="button"
          variant="primary"
        >
          Accept invitation
        </BusyButton>
        <BusyButton
          busy={signOutPending}
          busyLabel="Signing out…"
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          onClick={onSignOut}
          type="button"
          variant="secondary"
        >
          Use a different account
        </BusyButton>
      </div>
    </div>
  );
};

const isInvitationPageLoading = ({
  acceptNewAccountSucceeded,
  acceptSucceeded,
  instanceStatusLoading,
  previewLoading,
  sessionLoading,
  signedOut,
  signOutSucceeded,
}: {
  readonly acceptNewAccountSucceeded: boolean;
  readonly acceptSucceeded: boolean;
  readonly instanceStatusLoading: boolean;
  readonly previewLoading: boolean;
  readonly sessionLoading: boolean;
  readonly signedOut: boolean;
  readonly signOutSucceeded: boolean;
}) =>
  acceptSucceeded ||
  acceptNewAccountSucceeded ||
  signOutSucceeded ||
  previewLoading ||
  sessionLoading ||
  (signedOut && instanceStatusLoading);

const isActionLocked = (
  accept: { readonly isPending: boolean; readonly isSuccess: boolean },
  signOut: { readonly isPending: boolean; readonly isSuccess: boolean }
) =>
  accept.isPending ||
  accept.isSuccess ||
  signOut.isPending ||
  signOut.isSuccess;

const captchaForStatus = (
  status: ReturnType<typeof useInstanceStatus>["data"]
) => (status === undefined ? null : resolveAuthCaptcha(status));

const hasSessionLoadError = (
  previewFailed: boolean,
  isInstanceFailed: boolean,
  signedOut: boolean
) => !previewFailed && signedOut && isInstanceFailed;

/**
 * Public/signed-in invitation acceptance page (`/invitations/accept?token=…`).
 * Previews the Organization name and role from the signed token. A signed-out
 * person can create a verified account and join in one step (or sign in and
 * return automatically); a signed-in person accepts with one click.
 */
export const AcceptInvitationPage = ({
  token,
}: {
  readonly token: string | undefined;
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toasts = useConfirmationToast();
  const session = useRetryableSession();
  const instanceStatus = useInstanceStatus();

  const effectiveToken = useMemo(
    () => token ?? readPendingInvitationToken() ?? undefined,
    [token]
  );

  const preview = useInvitationPreview(effectiveToken);
  const accept = useAcceptInvitation();
  const acceptNewAccount = useAcceptInvitationWithNewAccount();

  const previewExpired =
    failedWithoutRealData(preview) &&
    isApiErrorTag(preview.error, "InvitationNotFound");

  useEffect(() => {
    if (previewExpired) {
      clearPendingInvitationToken();
    }
  }, [previewExpired]);

  const signOut = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signOut();

      if (error) {
        throw new Error(error.message ?? "Sign-out failed");
      }

      await refreshSession();
    },
    onSuccess: () => {
      clearRemembered();
      clearOrganizationForReauth();
      clearVerificationEmail();
      queryClient.clear();

      if (!accept.isPending) {
        accept.reset();
      }

      void navigate({
        replace: true,
        search: { next: "/invitations/accept" },
        to: "/sign-in",
      });
    },
  });

  const isHosted = instanceStatus.data?.hosted === true;

  if (!effectiveToken) {
    return (
      <MissingInvitationToken
        hosted={isHosted}
        loadingSession={session.isLoadingFirstTime}
        signedIn={session.data !== null}
      />
    );
  }

  const actionLocked = isActionLocked(accept, signOut);

  if (
    isInvitationPageLoading({
      acceptNewAccountSucceeded: acceptNewAccount.isSuccess,
      acceptSucceeded: accept.isSuccess,
      instanceStatusLoading: loadingFirstTime(instanceStatus),
      previewLoading: loadingFirstTime(preview),
      sessionLoading: session.isLoadingFirstTime,
      signedOut: session.data === null,
      signOutSucceeded: signOut.isSuccess,
    })
  ) {
    return <PageLoading />;
  }

  if (failedWithoutRealData(preview) || preview.data === undefined) {
    if (isApiErrorTag(preview.error, "InvitationNotFound")) {
      return <InvitationExpired hosted={isHosted} />;
    }

    return (
      <PageLoadFailed
        description="Mailquilt couldn’t check this invitation. Check your connection, then try again."
        onRetry={() => {
          void preview.refetch();

          if (session.isFailed) {
            session.retry();
          }
        }}
        retrying={preview.isFetching || session.isRetrying}
        title="Couldn’t load invitation"
      />
    );
  }

  if (session.isFailed) {
    return (
      <PageLoadFailed
        description="Check your connection, then try again."
        onRetry={() => session.retry()}
        retrying={session.isRetrying}
        title="Mailquilt couldn’t check your session"
      />
    );
  }

  if (
    hasSessionLoadError(
      false,
      failedWithoutRealData(instanceStatus),
      session.data === null
    )
  ) {
    return (
      <PageLoadFailed
        description="Check your connection, then try again."
        onRetry={() => {
          void instanceStatus.refetch();
        }}
        retrying={instanceStatus.isFetching}
        title="Mailquilt couldn’t load sign-up settings"
      />
    );
  }

  const invitation = preview.data;
  const authCaptcha = captchaForStatus(instanceStatus.data);

  const goToSignIn = () => {
    savePendingInvitationToken(effectiveToken);
    void navigate({
      search: { next: "/invitations/accept" },
      to: "/sign-in",
    });
  };

  const submitNewAccount = ({
    name,
    onErrorReset,
    password,
    turnstileToken,
  }: {
    readonly name: string;
    readonly onErrorReset: () => void;
    readonly password: string;
    readonly turnstileToken: string | null;
  }) => {
    acceptNewAccount.mutate(
      {
        name,
        password,
        token: effectiveToken,
        turnstileToken,
      },
      {
        onError: (error) => {
          if (isApiErrorTag(error, "InvitationNotFound")) {
            clearPendingInvitationToken();
          }

          onErrorReset();
        },
        onSuccess: async ({ organization, signedIn, userId }) => {
          clearPendingInvitationToken();

          if (userId !== null) {
            rememberOrganization(userId, organization.id);
            await updateQueryData<readonly Organization[]>(
              queryClient,
              organizationsQueryKey(userId),
              (organizations = []) =>
                organizations.some((org) => org.id === organization.id)
                  ? organizations.map((org) =>
                      org.id === organization.id ? organization : org
                    )
                  : [...organizations, organization]
            );
          }

          await Promise.all([
            queryClient.invalidateQueries({
              queryKey:
                userId === null
                  ? ["organizations"]
                  : organizationsQueryKey(userId),
            }),
            queryClient.invalidateQueries({
              queryKey: ["invitations", "pending"],
            }),
          ]);
          toasts.add({ title: `Joined ${organization.name}` });
          void navigate({ to: signedIn ? "/" : "/sign-in" });
        },
      }
    );
  };

  const accountAlreadyExists =
    acceptNewAccount.isError &&
    isApiErrorTag(acceptNewAccount.error, "AccountAlreadyExists");

  const headingDescription = formatInviteHeadingDescription(
    invitation,
    !session.data && !accountAlreadyExists
  );

  return (
    <AuthLayout hosted={isHosted}>
      <AuthHeading description={headingDescription}>
        Join {invitation.organizationName}
      </AuthHeading>
      {session.data ? (
        <SignedInInviteActions
          accept={accept}
          email={session.data.user.email}
          onAccept={() => {
            if (actionLocked) {
              return;
            }

            if (signOut.isError) {
              signOut.reset();
            }

            const currentUserId = session.data?.user.id ?? null;

            accept.mutate(effectiveToken, {
              onError: (error) => {
                if (isApiErrorTag(error, "InvitationNotFound")) {
                  clearPendingInvitationToken();
                }
              },
              onSuccess: async (joined) => {
                clearPendingInvitationToken();

                if (currentUserId !== null) {
                  rememberOrganization(currentUserId, joined.id);
                  await updateQueryData<readonly Organization[]>(
                    queryClient,
                    organizationsQueryKey(currentUserId),
                    (organizations = []) =>
                      organizations.some((org) => org.id === joined.id)
                        ? organizations.map((org) =>
                            org.id === joined.id ? joined : org
                          )
                        : [...organizations, joined]
                  );
                }

                await Promise.all([
                  queryClient.invalidateQueries({
                    queryKey:
                      currentUserId === null
                        ? ["organizations"]
                        : organizationsQueryKey(currentUserId),
                  }),
                  queryClient.invalidateQueries({
                    queryKey: ["invitations", "pending"],
                  }),
                ]);
                toasts.add({ title: `Joined ${joined.name}` });
                void navigate({ to: "/" });
              },
            });
          }}
          onSignOut={() => {
            if (!actionLocked) {
              if (accept.isError) {
                accept.reset();
              }

              savePendingInvitationToken(effectiveToken);
              signOut.mutate();
            }
          }}
          signOutFailed={signOut.isError}
          signOutPending={signOut.isPending}
        />
      ) : (
        <InviteSignUpSection
          acceptNewAccount={acceptNewAccount}
          accountAlreadyExists={accountAlreadyExists}
          captchaProvider={authCaptcha?.provider}
          onGoToSignIn={goToSignIn}
          onSubmitNewAccount={submitNewAccount}
          socialProviders={instanceStatus.data?.socialProviders}
          token={effectiveToken}
          turnstileSiteKey={authCaptcha?.siteKey ?? null}
        />
      )}
    </AuthLayout>
  );
};
