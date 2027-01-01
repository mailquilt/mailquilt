import { Banner, Button } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useId, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { CheckIcon, CopyIcon, LockSimpleIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { CopyableUrlRow } from "../layout/copyable-url-row.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useConsentManagerSecretStatus,
  useRotateConsentManagerSecret,
} from "./consent-manager-api.ts";

const rotateErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t rotate the signing secret. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can rotate the Consent Manager signing secret.",
    },
  });

const withdrawalEndpointUrl = (organizationId: string) => {
  const origin =
    typeof window === "undefined"
      ? "https://app.mailquilt.com"
      : window.location.origin;

  return `${origin}/api/organizations/${organizationId}/consent/withdrawals`;
};

const MaskedSecretDisplay = ({
  configured,
  prefix,
}: {
  readonly configured: boolean;
  readonly prefix: string | null;
}) => {
  if (!configured || prefix === null) {
    return (
      <div className="flex h-9 min-w-0 items-center gap-2 rounded-lg bg-kumo-recessed px-3 text-sm text-kumo-subtle ring ring-kumo-hairline max-sm:h-11 sm:flex-1 pointer-coarse:h-11">
        <LockSimpleIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">Not configured</span>
      </div>
    );
  }

  return (
    <div className="flex h-9 min-w-0 items-center gap-2 rounded-lg bg-kumo-recessed px-3 text-sm text-kumo-subtle ring ring-kumo-hairline max-sm:h-11 sm:flex-1 pointer-coarse:h-11">
      <LockSimpleIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true" className="truncate font-mono">
        {prefix}••••••••••
      </span>
      <span className="sr-only">
        Consent Manager signing secret set ({prefix})
      </span>
    </div>
  );
};

/**
 * Modular Consent Manager withdrawal endpoint & write-only HMAC signing secret
 * controls rendered inside the Security tab's `Consent withdrawal` section
 * (DPDPA Rule 4). Kept cleanly decoupled so tracking privacy controls can sit
 * directly above it in the same section.
 */
export const ConsentWithdrawalSection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const urlLabelId = useId();
  const rotateFormId = useId();
  const toasts = useConfirmationToast();
  const problemToast = useProblemToast("consent-manager-copy");
  const rotateDialog = useDialog();
  const rotateButtonRef = useRef<HTMLButtonElement>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);

  const statusQuery = useConsentManagerSecretStatus(organization.id, canManage);
  const rotate = useRotateConsentManagerSecret(organization.id);

  if (!canManage) {
    return (
      <div className="flex flex-col gap-3">
        <dl className="divide-y divide-kumo-hairline border-y border-kumo-hairline text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 py-3">
            <dt className="text-kumo-subtle">Consent Manager webhook</dt>
            <dd>
              <SquareChip>Admin managed</SquareChip>
            </dd>
          </div>
        </dl>
        <p className="text-sm text-kumo-subtle">
          Only organization owners and admins can view or rotate the Consent
          Manager signing secret.
        </p>
      </div>
    );
  }

  const endpointUrl = withdrawalEndpointUrl(organization.id);

  const copySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      setSecretCopied(true);
      toasts.add({ title: "Copied signing secret" });
    } catch {
      problemToast.show({
        title: "Couldn’t copy the signing secret. Select it manually.",
      });
    }
  };

  let secretContent: React.ReactNode = null;

  if (loadingFirstTime(statusQuery)) {
    secretContent = (
      <div className="flex items-center gap-2 text-sm text-kumo-subtle">
        <output aria-label="Loading Consent Manager webhook status">
          <PatchLoader />
        </output>
        <span>Loading signing secret status…</span>
      </div>
    );
  } else if (failedWithoutRealData(statusQuery)) {
    secretContent = (
      <LoadFailed
        onRetry={() => {
          void statusQuery.refetch();
        }}
        retrying={statusQuery.isFetching}
        title="Signing secret status didn’t load"
      />
    );
  } else {
    secretContent = (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <MaskedSecretDisplay
          configured={statusQuery.data?.configured ?? false}
          prefix={statusQuery.data?.prefix ?? null}
        />
        <Button
          className="shrink-0 whitespace-nowrap max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
          onClick={() => {
            rotate.reset();
            rotateDialog.setOpen(true);
          }}
          ref={rotateButtonRef}
          type="button"
          variant="secondary"
        >
          Rotate secret
        </Button>
      </div>
    );
  }

  const recentSignInBlocked = isApiErrorTag(
    rotate.error,
    "RecentSignInRequired"
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-kumo-strong" id={urlLabelId}>
          Consent Manager withdrawal endpoint
        </span>
        <CopyableUrlRow
          ariaLabelledBy={urlLabelId}
          copyLabel="Copy URL"
          onCopied={() => {
            toasts.add({ title: "Copied withdrawal endpoint URL" });
          }}
          onCopyFailed={() => {
            problemToast.show({
              title: "Couldn’t copy the URL. Select it manually.",
            });
          }}
          url={endpointUrl}
        />
        <p className="text-sm text-kumo-subtle">
          Accepts HMAC-SHA256 signed requests (x-mailquilt-signature and
          x-mailquilt-timestamp) or a scoped contacts:write API key.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-kumo-strong">
          Signing secret
        </span>
        {secretContent}
        <p className="text-sm text-kumo-subtle">
          Secrets are encrypted at rest and shown only once when rotated.
        </p>
      </div>

      {revealedSecret === null ? null : (
        <output className="block">
          <Banner
            description={
              <div className="flex w-full flex-col gap-3">
                <p className="text-sm text-kumo-strong">
                  Copy this signing secret now. Mailquilt won’t show it again.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-kumo-base px-3 py-2 font-mono text-xs text-kumo-strong ring ring-kumo-line select-all">
                    {revealedSecret}
                  </code>
                  <Button
                    className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                    onClick={() => {
                      void copySecret(revealedSecret);
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {secretCopied ? (
                      <CheckIcon aria-hidden="true" className="size-4" />
                    ) : (
                      <CopyIcon aria-hidden="true" className="size-4" />
                    )}
                    <span>{secretCopied ? "Copied" : "Copy secret"}</span>
                  </Button>
                </div>
                <div>
                  <Button
                    className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                    onClick={() => {
                      setRevealedSecret(null);
                      setSecretCopied(false);
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Done
                  </Button>
                </div>
              </div>
            }
            title="New Consent Manager signing secret"
            variant="default"
          />
        </output>
      )}

      <ActionDialog
        actionLabel="Rotate secret"
        busy={rotate.isPending}
        busyLabel="Rotating…"
        description="Rotating generates a new signing secret immediately. Any Consent Manager using the previous secret will receive 401 until updated."
        finalFocus={rotateButtonRef}
        formId={rotateFormId}
        key={rotateDialog.key}
        onExited={rotateDialog.handleExited}
        onOpenChange={rotateDialog.handleOpenChange}
        open={rotateDialog.open}
        title="Rotate Consent Manager signing secret?"
      >
        <form
          className="flex flex-col gap-3"
          id={rotateFormId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();

            if (rotate.isPending) {
              return;
            }

            rotate.reset();
            rotate.mutate(undefined, {
              onSuccess: (rotated) => {
                setRevealedSecret(rotated.secret);
                setSecretCopied(false);
                rotateDialog.setOpen(false);
                toasts.add({
                  title: "Rotated Consent Manager signing secret",
                });
              },
            });
          }}
        >
          <RecentSignInDisclosure action="Rotating the signing secret" />
          {rotate.isError && recentSignInBlocked ? (
            <RecentSignInErrorBanner
              message={recentSignInMessage(
                "Rotating the Consent Manager signing secret"
              )}
            />
          ) : null}
          {rotate.isError && !recentSignInBlocked ? (
            <Banner
              role="alert"
              title={rotateErrorMessage(rotate.error)}
              variant="error"
            />
          ) : null}
        </form>
      </ActionDialog>
    </div>
  );
};
