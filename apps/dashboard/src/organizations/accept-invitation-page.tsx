import { Banner, LinkButton } from "@cloudflare/kumo";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { DateTime } from "effect";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { authClient, useRetryableSession } from "../auth/auth-client.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { AuthHeading, AuthLayout } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PatchLoader } from "../layout/empty-state.tsx";
import { PageLoadFailed } from "../layout/page-states.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useAcceptInvitation, useInvitationPreview } from "./members-api.ts";
import { ROLE_LABELS } from "./roles.tsx";

const formatExpiry = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    DateTime.toDateUtc(dt)
  );

const rememberOrganization = (organizationId: string) => {
  try {
    sessionStorage.setItem("mailquilt.organization", organizationId);
    localStorage.setItem("mailquilt.organization", organizationId);

    return true;
  } catch {
    return false;
  }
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

/**
 * Public/signed-in invitation acceptance page (`/invitations/accept?token=…`).
 * Previews the Organization name and role from the signed token, then lets a
 * signed-in person accept (or points a signed-out person to sign in / sign up).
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
  const preview = useInvitationPreview(token);
  const accept = useAcceptInvitation();

  const signOut = useMutation({
    mutationFn: () => authClient.signOut(),
    onSuccess: () => {
      if (!accept.isPending) {
        accept.reset();
      }

      void session.refetch();
    },
  });

  if (!token) {
    return (
      <AuthLayout>
        <AuthHeading description="This invitation link is missing its token. Ask an organization owner to send a fresh invite.">
          Invitation not found
        </AuthHeading>
        <LinkButton
          className="w-full justify-center max-sm:h-11"
          href="/"
          variant="primary"
        >
          Go to Mailquilt
        </LinkButton>
      </AuthLayout>
    );
  }

  if (loadingFirstTime(preview) || session.isLoadingFirstTime) {
    return (
      <AuthLayout>
        <div className="mq-loader flex flex-col items-center gap-3 py-6">
          <PatchLoader />
          <p className="text-sm text-kumo-subtle">Checking invitation…</p>
        </div>
      </AuthLayout>
    );
  }

  if (failedWithoutRealData(preview) || preview.data === undefined) {
    const expired = isApiErrorTag(preview.error, "InvitationNotFound");

    return (
      <AuthLayout>
        <AuthHeading
          description={
            expired
              ? "This invitation link has expired, was already accepted, or has been revoked. Ask an organization owner for a new one."
              : "Mailquilt couldn’t check this invitation. Check your connection, then try again."
          }
        >
          {expired ? "Invitation expired" : "Couldn’t load invitation"}
        </AuthHeading>
        {expired ? (
          <LinkButton
            className="w-full justify-center max-sm:h-11"
            href="/"
            variant="primary"
          >
            Go to Mailquilt
          </LinkButton>
        ) : (
          <BusyButton
            busy={preview.isFetching || session.isRetrying}
            busyLabel="Trying again…"
            className="w-full justify-center max-sm:h-11"
            onClick={() => {
              void preview.refetch();

              if (session.isFailed) {
                session.retry();
              }
            }}
            type="button"
            variant="primary"
          >
            Try again
          </BusyButton>
        )}
      </AuthLayout>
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

  const invitation = preview.data;

  return (
    <AuthLayout>
      <AuthHeading
        description={`You’ve been invited to join ${invitation.organizationName} as ${ROLE_LABELS[invitation.role]}. This link expires on ${formatExpiry(invitation.expiresAt)}.`}
      >
        Join {invitation.organizationName}
      </AuthHeading>
      {session.data ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-kumo-subtle">
            Signed in as{" "}
            <strong className="font-medium text-kumo-strong">
              {session.data.user.email}
            </strong>
            .
          </p>
          {accept.isError ? (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={acceptErrorMessage(accept.error)}
              variant="error"
            />
          ) : null}
          <div className="flex flex-col gap-2.5">
            <BusyButton
              busy={accept.isPending}
              busyLabel="Joining…"
              className="w-full justify-center max-sm:h-11"
              onClick={() => {
                if (accept.isPending || signOut.isPending) {
                  return;
                }

                accept.mutate(token, {
                  onSuccess: (joined) => {
                    rememberOrganization(joined.id);
                    void queryClient.invalidateQueries({
                      queryKey: ["organizations"],
                    });
                    toasts.add({ title: `Joined ${joined.name}` });
                    navigate({ to: "/" });
                  },
                });
              }}
              type="button"
              variant="primary"
            >
              Accept invitation
            </BusyButton>
            <BusyButton
              busy={signOut.isPending}
              busyLabel="Signing out…"
              className="w-full justify-center max-sm:h-11"
              onClick={() => {
                if (!accept.isPending && !signOut.isPending) {
                  signOut.mutate();
                }
              }}
              type="button"
              variant="secondary"
            >
              Use a different account
            </BusyButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-kumo-subtle">
            Sign in or create an account with the email address this invitation
            was sent to, then return to this link to join.
          </p>
          <div className="flex flex-col gap-2.5">
            <LinkButton
              className="w-full justify-center max-sm:h-11"
              href="/sign-in"
              variant="primary"
            >
              Sign in
            </LinkButton>
            <LinkButton
              className="w-full justify-center max-sm:h-11"
              href="/sign-up?invited=1"
              variant="secondary"
            >
              Create an account
            </LinkButton>
          </div>
        </div>
      )}
    </AuthLayout>
  );
};
