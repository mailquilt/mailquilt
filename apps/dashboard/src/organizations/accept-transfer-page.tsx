import { Banner, LinkButton } from "@cloudflare/kumo";
import type {
  BillingStatus,
  Organization,
  OrganizationTransferBlockedReason,
  OrganizationTransferPreview,
  Plan,
} from "@repo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { DateTime } from "effect";
import { useEffect, useMemo } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import {
  failedWithoutRealData,
  loadingFirstTime,
  updateQueryData,
} from "../api.ts";
import {
  authClient,
  refreshSession,
  useRetryableSession,
} from "../auth/auth-client.ts";
import { clearVerificationEmail } from "../auth/check-inbox.tsx";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { AuthHeading, AuthLayout } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SlotArt } from "../layout/empty-state.tsx";
import { PageLoadFailed, PageLoading } from "../layout/page-states.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { OrganizationPatch } from "./organization-patch.tsx";
import {
  useAcceptOrganizationTransfer,
  useOrganizationTransferPreview,
} from "./organization-transfers-api.ts";
import {
  clearOrganizationForReauth,
  clearRemembered,
  organizationsQueryKey,
  rememberOrganization,
} from "./organizations.tsx";
import {
  clearPendingTransferToken,
  readPendingTransferToken,
  savePendingTransferToken,
} from "./pending-transfer-token.ts";

const PLAN_LABELS: Record<Plan, string> = {
  agency: "Agency",
  pro: "Pro",
  scale: "Scale",
  starter: "Starter",
};

const planChipLabel = (plan: Plan, status: BillingStatus) => {
  if (status === "trialing") {
    return "Trial";
  }

  if (status === "beta") {
    return "Beta";
  }

  return PLAN_LABELS[plan];
};

const formatExpiry = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    DateTime.toDateUtc(dt)
  );

const blockedHeadingDescription = (
  preview: OrganizationTransferPreview,
  expiry: string
) => {
  const { blockedReason: reason } = preview;

  if (reason === "organization_limit_reached") {
    return `Your billing account is at its organization limit. Upgrade your plan before accepting. Expires ${expiry}.`;
  }

  if (reason === "billing_account_read_only") {
    return preview.targetStatus === "read_only"
      ? `Your billing account is currently read-only. Reactivate your plan before accepting. Expires ${expiry}.`
      : `The current owner’s billing account is currently read-only. Ask them to reactivate their plan before transferring. Expires ${expiry}.`;
  }

  if (reason === "billing_account_past_due") {
    return `Your billing account has a past-due payment. Update billing before accepting. Expires ${expiry}.`;
  }

  if (reason === "organization_suspended") {
    return `This organization is currently suspended and cannot be transferred. Expires ${expiry}.`;
  }

  if (reason === "two_factor_required") {
    return `This organization requires two-factor authentication. Set up 2FA on your account before accepting. Expires ${expiry}.`;
  }

  return `Review what moves to your billing account before accepting. Expires ${expiry}.`;
};

const blockedBannerCopy = (
  preview: OrganizationTransferPreview,
  reason: OrganizationTransferBlockedReason
) => {
  const planLabel = planChipLabel(preview.targetPlan, preview.targetStatus);

  const orgNoun =
    preview.targetOrganizationLimit === 1 ? "organization" : "organizations";

  if (reason === "organization_limit_reached") {
    return {
      ctaHref: "/billing?tab=plan",
      ctaLabel: "Upgrade plan",
      description: `Your billing account already uses ${preview.targetOrganizationCount} of ${preview.targetOrganizationLimit} ${orgNoun}. Upgrade your plan, then return to this link to accept.`,
      title: `Organization limit reached on ${planLabel}`,
    };
  }

  if (reason === "billing_account_read_only") {
    if (preview.targetStatus !== "read_only") {
      return {
        ctaHref: null,
        ctaLabel: null,
        description:
          "The current owner’s billing account is read-only, so this organization cannot be transferred until they reactivate their plan.",
        title: "Current owner’s billing account is read-only",
      };
    }

    return {
      ctaHref: "/billing?tab=plan",
      ctaLabel: "Go to billing",
      description:
        "Choose or reactivate a plan on your billing account, then return to this link to accept.",
      title: "Billing account is read-only",
    };
  }

  if (reason === "billing_account_past_due") {
    return {
      ctaHref: "/billing?tab=plan",
      ctaLabel: "Update billing",
      description:
        "Resolve the past-due payment on your billing account, then return to this link to accept.",
      title: "Billing account payment is past due",
    };
  }

  if (reason === "two_factor_required") {
    return {
      ctaHref: "/account?tab=two-factor&next=%2Ftransfers%2Faccept",
      ctaLabel: "Set up two-factor authentication",
      description:
        "This organization requires two-factor authentication for all members. Enroll your account in 2FA, then return to this link to accept.",
      title: "Two-factor authentication required",
    };
  }

  return {
    ctaHref: null,
    ctaLabel: null,
    description:
      "Ask an instance administrator to unsuspend this organization before accepting the transfer.",
    title: "Organization is currently suspended",
  };
};

const acceptTransferErrorMessage = (error: Error) => {
  if (
    isApiErrorTag(error, "OrganizationTransferTargetUnavailable") &&
    "reason" in error &&
    error.reason === "two_factor_required"
  ) {
    return "This organization requires two-factor authentication. Set up 2FA in your account settings, then return to accept.";
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t complete this ownership transfer. Check your connection, then try again.",
    overrides: {
      BillingNotConfigured:
        "Organization ownership transfers are only available on hosted Mailquilt Cloud.",
      OrganizationTransferNotFound:
        "This transfer link has expired, was cancelled, or has already been accepted.",
      OrganizationTransferTargetUnavailable:
        "This organization transfer cannot be completed right now because of the billing account or organization status.",
    },
  });
};

const TransferExpiredView = ({
  onUseDifferentAccount,
  signedInEmail,
  signOutFailed = false,
  signingOut = false,
}: {
  readonly onUseDifferentAccount?: (() => void) | undefined;
  readonly signedInEmail?: string | undefined;
  readonly signOutFailed?: boolean | undefined;
  readonly signingOut?: boolean | undefined;
}) => {
  const canSwitchAccount =
    signedInEmail !== undefined && onUseDifferentAccount !== undefined;

  const description = canSwitchAccount
    ? "This transfer link has expired, was cancelled, has already been accepted, or was sent to a different account."
    : "This transfer link has expired, was cancelled by the current owner, or has already been accepted. Ask the organization owner to send a new transfer request.";

  return (
    <AuthLayout>
      <div className="flex flex-col items-start">
        <div className="mb-5">
          <SlotArt size={48} />
        </div>
        <AuthHeading description={description}>
          Transfer link expired or cancelled
        </AuthHeading>
        {canSwitchAccount ? (
          <p className="mb-4 text-sm text-kumo-subtle">
            Signed in as{" "}
            <span className="font-medium wrap-anywhere text-kumo-strong">
              {signedInEmail}
            </span>
          </p>
        ) : null}
        {canSwitchAccount && signOutFailed ? (
          <div className="mb-4 w-full">
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title="Couldn’t sign out. Check your connection, then try again."
              variant="error"
            />
          </div>
        ) : null}
        <div className="flex w-full flex-col gap-2.5">
          <LinkButton
            className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
            href="/"
            onClick={clearPendingTransferToken}
            variant="primary"
          >
            Go to Mailquilt
          </LinkButton>
          {canSwitchAccount ? (
            <BusyButton
              busy={signingOut}
              busyLabel="Signing out…"
              className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
              onClick={onUseDifferentAccount}
              type="button"
              variant="secondary"
            >
              Use a different account
            </BusyButton>
          ) : null}
        </div>
      </div>
    </AuthLayout>
  );
};

const MissingTransferTokenView = ({
  sessionData,
}: {
  readonly sessionData:
    | { readonly user: { readonly email: string } }
    | null
    | undefined;
}) => {
  const signedInEmail = sessionData?.user.email;

  return (
    <AuthLayout>
      <div className="flex flex-col items-start">
        <div className="mb-5">
          <SlotArt size={48} />
        </div>
        <AuthHeading description="This transfer link is missing its token. Ask the current organization owner to send a new transfer request.">
          Transfer link not found
        </AuthHeading>
        {signedInEmail === undefined ? null : (
          <p className="mb-4 text-sm text-kumo-subtle">
            Signed in as{" "}
            <span className="font-medium wrap-anywhere text-kumo-strong">
              {signedInEmail}
            </span>
          </p>
        )}
        <LinkButton
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          href="/"
          variant="primary"
        >
          Go to Mailquilt
        </LinkButton>
      </div>
    </AuthLayout>
  );
};

const SignedOutTransferRedirect = ({ token }: { readonly token: string }) => {
  const navigate = useNavigate();

  useEffect(() => {
    savePendingTransferToken(token);
    void navigate({
      replace: true,
      search: { next: "/transfers/accept" },
      to: "/sign-in",
    });
  }, [navigate, token]);

  return null;
};

const resolveAcceptErrorText = (
  accept: ReturnType<typeof useAcceptOrganizationTransfer>,
  signOutFailed: boolean
) => {
  if (accept.isError) {
    return acceptTransferErrorMessage(accept.error);
  }

  if (signOutFailed) {
    return "Couldn’t sign out. Check your connection, then try again.";
  }

  return null;
};

const TransferPreviewCard = ({
  accept,
  actionLocked,
  onAccept,
  onSaveTokenForBilling,
  onUseDifferentAccount,
  signOutFailed,
  signedInEmail,
  transfer,
}: {
  readonly accept: ReturnType<typeof useAcceptOrganizationTransfer>;
  readonly actionLocked: boolean;
  readonly onAccept: () => void;
  readonly onSaveTokenForBilling: () => void;
  readonly onUseDifferentAccount: () => void;
  readonly signOutFailed: boolean;
  readonly signedInEmail: string;
  readonly transfer: OrganizationTransferPreview;
}) => {
  const expiryText = formatExpiry(transfer.expiresAt);

  const targetPlanChip = planChipLabel(
    transfer.targetPlan,
    transfer.targetStatus
  );

  const { blockedReason } = transfer;

  const blockedDetails =
    blockedReason === null ? null : blockedBannerCopy(transfer, blockedReason);

  const initiatorLabel = transfer.initiatorName ?? transfer.initiatorEmail;

  const initiatorAccessNote = transfer.initiatorStaysAsAdmin
    ? `${initiatorLabel} stays as an admin`
    : `${initiatorLabel} leaves the organization after transfer`;

  const acceptErrorText = resolveAcceptErrorText(accept, signOutFailed);

  const atOrganizationLimit =
    blockedReason === "organization_limit_reached" ||
    transfer.targetOrganizationCount >= transfer.targetOrganizationLimit;

  return (
    <AuthLayout compact>
      <div>
        <AuthHeading
          compact
          description={blockedHeadingDescription(transfer, expiryText)}
        >
          Accept organization transfer
        </AuthHeading>

        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-xl bg-kumo-elevated px-3.5 py-2.5 ring ring-kumo-hairline">
            <OrganizationPatch
              className="mt-0.5 size-9"
              organizationId={transfer.organizationId}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="font-display text-base leading-snug font-semibold wrap-anywhere text-kumo-strong">
                {transfer.organizationName}
              </p>
              <p className="text-sm leading-snug wrap-anywhere text-kumo-subtle">
                From {transfer.sourceBillingAccountName}
              </p>
              <p className="text-xs leading-snug wrap-anywhere text-kumo-subtle">
                {transfer.initiatorEmail}
              </p>
            </div>
          </div>

          <dl className="m-0 divide-y divide-kumo-hairline border-t border-kumo-hairline text-sm">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2 last:border-b-0">
              <dt className="text-kumo-subtle">Signed in as</dt>
              <dd className="font-medium wrap-anywhere text-kumo-strong">
                {signedInEmail}
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 last:border-b-0">
              <dt className="text-kumo-subtle">Receiving account</dt>
              <dd className="inline-flex flex-wrap items-center gap-2 font-medium text-kumo-strong">
                <span>{transfer.targetBillingAccountName}</span>
                <SquareChip>{targetPlanChip}</SquareChip>
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 last:border-b-0">
              <dt className="text-kumo-subtle">Organizations</dt>
              {atOrganizationLimit ? (
                <dd className="inline-flex items-center gap-1.5 font-medium text-kumo-danger tabular-nums">
                  <QuiltStatusBlock tone="slot-danger" />
                  <span>
                    {transfer.targetOrganizationCount} of{" "}
                    {transfer.targetOrganizationLimit} used
                  </span>
                </dd>
              ) : (
                <dd className="inline-flex items-center gap-1.5 font-medium text-kumo-strong tabular-nums">
                  <QuiltStatusBlock tone="ok" />
                  <span>
                    {transfer.targetOrganizationCount} of{" "}
                    {transfer.targetOrganizationLimit} used{" "}
                    <span className="font-normal text-kumo-subtle">
                      ({transfer.targetOrganizationCount + 1} of{" "}
                      {transfer.targetOrganizationLimit} after transfer)
                    </span>
                  </span>
                </dd>
              )}
            </div>
          </dl>

          {acceptErrorText === null ? null : (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={acceptErrorText}
              variant="error"
            />
          )}

          {blockedDetails === null ? (
            <>
              <p className="text-xs leading-relaxed text-pretty text-kumo-subtle">
                All contacts, domains, providers, automations, and existing
                members stay intact ({initiatorAccessNote}). Any
                per-organization send cap is cleared, and future sends bill to{" "}
                {transfer.targetBillingAccountName}
                {transfer.targetBillingAccountName.endsWith(".") ? "" : "."}
              </p>
              <BusyButton
                busy={accept.isPending}
                busyLabel="Accepting organization transfer…"
                className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
                onClick={onAccept}
                type="button"
                variant="primary"
              >
                Accept organization transfer
              </BusyButton>
            </>
          ) : (
            <>
              <Banner
                description={blockedDetails.description}
                icon={<WarningCircleIcon />}
                role="alert"
                title={blockedDetails.title}
                variant="error"
              />
              {blockedDetails.ctaHref === null ||
              blockedDetails.ctaLabel === null ? null : (
                <LinkButton
                  className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
                  href={blockedDetails.ctaHref}
                  onClick={onSaveTokenForBilling}
                  variant="primary"
                >
                  {blockedDetails.ctaLabel}
                </LinkButton>
              )}
            </>
          )}

          <p className="text-center text-sm text-kumo-subtle">
            Wrong account?{" "}
            <button
              className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
              disabled={actionLocked}
              onClick={onUseDifferentAccount}
              type="button"
            >
              Use a different account
            </button>
          </p>
        </div>
      </div>
    </AuthLayout>
  );
};

/**
 * Recipient acceptance page (`/transfers/accept?token=…`) for hosted
 * Organization ownership transfers across Billing Accounts.
 */
export const AcceptTransferPage = ({
  token,
}: {
  readonly token: string | undefined;
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toasts = useConfirmationToast();
  const session = useRetryableSession();

  const effectiveToken = useMemo(
    () => token ?? readPendingTransferToken() ?? undefined,
    [token]
  );

  const isSignedIn = session.data !== null;
  const preview = useOrganizationTransferPreview(effectiveToken, isSignedIn);
  const accept = useAcceptOrganizationTransfer();

  const previewTransferNotFound =
    failedWithoutRealData(preview) &&
    isApiErrorTag(preview.error, "OrganizationTransferNotFound");

  const previewBillingNotConfigured =
    failedWithoutRealData(preview) &&
    isApiErrorTag(preview.error, "BillingNotConfigured");

  const previewNotFound =
    previewTransferNotFound || previewBillingNotConfigured;

  useEffect(() => {
    if (previewBillingNotConfigured) {
      clearPendingTransferToken();
    }
  }, [previewBillingNotConfigured]);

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
        search: { next: "/transfers/accept" },
        to: "/sign-in",
      });
    },
  });

  if (session.isLoadingFirstTime) {
    return <PageLoading />;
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

  if (!effectiveToken) {
    return <MissingTransferTokenView sessionData={session.data} />;
  }

  if (!isSignedIn || session.data === null) {
    return <SignedOutTransferRedirect token={effectiveToken} />;
  }

  if (accept.isSuccess || signOut.isSuccess || loadingFirstTime(preview)) {
    return <PageLoading />;
  }

  const currentUser = session.data.user;

  const actionLocked =
    accept.isPending ||
    accept.isSuccess ||
    signOut.isPending ||
    signOut.isSuccess;

  const handleUseDifferentAccount = () => {
    if (actionLocked) {
      return;
    }

    if (accept.isError) {
      accept.reset();
    }

    savePendingTransferToken(effectiveToken);
    signOut.mutate();
  };

  if (failedWithoutRealData(preview) || preview.data === undefined) {
    if (previewNotFound) {
      return (
        <TransferExpiredView
          onUseDifferentAccount={
            previewTransferNotFound ? handleUseDifferentAccount : undefined
          }
          signedInEmail={
            previewTransferNotFound ? currentUser.email : undefined
          }
          signOutFailed={signOut.isError}
          signingOut={signOut.isPending}
        />
      );
    }

    return (
      <PageLoadFailed
        description="Mailquilt couldn’t check this ownership transfer. Check your connection, then try again."
        onRetry={() => {
          void preview.refetch();
        }}
        retrying={preview.isFetching}
        title="Couldn’t load transfer request"
      />
    );
  }

  const transfer = preview.data;

  const handleAccept = () => {
    if (actionLocked || transfer.blockedReason !== null) {
      return;
    }

    if (signOut.isError) {
      signOut.reset();
    }

    accept.mutate(effectiveToken, {
      onError: (error) => {
        if (isApiErrorTag(error, "OrganizationTransferNotFound")) {
          clearPendingTransferToken();
        }
      },
      onSuccess: async (transferred) => {
        clearPendingTransferToken();
        rememberOrganization(currentUser.id, transferred.id);
        await updateQueryData<readonly Organization[]>(
          queryClient,
          organizationsQueryKey(currentUser.id),
          (organizations = []) =>
            organizations.some((org) => org.id === transferred.id)
              ? organizations.map((org) =>
                  org.id === transferred.id ? transferred : org
                )
              : [...organizations, transferred]
        );
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: organizationsQueryKey(currentUser.id),
          }),
          queryClient.invalidateQueries({
            queryKey: ["organizations", transferred.id],
          }),
          invalidateAllBillingQueries(queryClient),
        ]);
        toasts.add({
          title: `Transferred ${transferred.name} to your billing account`,
        });
        void navigate({ to: "/" });
      },
    });
  };

  return (
    <TransferPreviewCard
      accept={accept}
      actionLocked={actionLocked}
      onAccept={handleAccept}
      onSaveTokenForBilling={() => {
        savePendingTransferToken(effectiveToken);
      }}
      onUseDifferentAccount={handleUseDifferentAccount}
      signedInEmail={currentUser.email}
      signOutFailed={signOut.isError}
      transfer={transfer}
    />
  );
};
