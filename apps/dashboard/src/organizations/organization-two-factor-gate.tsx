import { Banner, Button, DropdownMenu, LinkButton } from "@cloudflare/kumo";
import type { Organization } from "@repo/domain";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useId, useRef } from "react";

import { matchApiError } from "../api-errors.ts";
import { authClient, authErrorMessage } from "../auth/auth-client.ts";
import { clearSignInReturnPath } from "../auth/next-path.ts";
import { MailquiltLogo } from "../brand/logo.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { CaretUpDownIcon, SignOutIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { useLeaveOrganization } from "./members-api.ts";
import { OrganizationPatch } from "./organization-patch.tsx";
import { clearOrganizationForReauth } from "./organizations.tsx";

class GateSignOutError extends Error {
  readonly authError: {
    readonly code?: string | undefined;
    readonly status?: number | undefined;
  };

  constructor(
    message: string,
    authError: {
      readonly code?: string | undefined;
      readonly status?: number | undefined;
    }
  ) {
    super(message);
    this.name = "GateSignOutError";
    this.authError = authError;
  }
}

const signOutErrorMessage = (error: Error) => {
  if (error instanceof GateSignOutError) {
    const mapped = authErrorMessage(error.authError);

    if (mapped !== "Something went wrong. Try again.") {
      return mapped;
    }
  }

  return "Couldn’t sign out. Check your connection, then try again.";
};

const firstCodePoint = (value: string | undefined) =>
  value ? ([...value][0] ?? "") : "";

const initialsOf = (account: Account) => {
  const words = account.name.trim().split(/\s+/u).filter(Boolean);
  const first = firstCodePoint(words.at(0)) || firstCodePoint(account.email);
  const last = words.length > 1 ? firstCodePoint(words.at(-1)) : "";

  return `${first}${last}`.toUpperCase();
};

const leaveOrganizationErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t remove you from this organization. Check your connection, then try again.",
    overrides: {
      LastOwnerRequired:
        "You can’t leave because you’re the last owner or the billing account owner for this organization. Set up 2FA to manage ownership or transfer billing first.",
    },
  });

/**
 * Chromeless full-viewport interstitial shown when a signed-in user without
 * enrolled 2FA selects or loads an Organization that enforces two-factor
 * authentication. Prevents blocked tenant queries from running while giving
 * clear paths to enroll, switch Organizations, or leave cleanly.
 */
export const OrganizationTwoFactorGate = ({
  account,
  onLeftOrganization,
  onSelectOrganization,
  organization,
  organizations,
}: {
  readonly account: Account;
  readonly onLeftOrganization?: () => void;
  readonly onSelectOrganization: (organizationId: Organization["id"]) => void;
  readonly organization: Organization;
  readonly organizations: readonly Organization[];
}) => {
  const location = useLocation();
  const toasts = useConfirmationToast();
  const signOutProblem = useProblemToast("gate-sign-out");
  const leaveDialog = useDialog();
  const leaveButtonRef = useRef<HTMLButtonElement>(null);
  const leaveFormId = useId();
  const leave = useLeaveOrganization(organization.id);

  const signOut = useMutation({
    mutationFn: async () => {
      signOutProblem.clear();
      clearSignInReturnPath();
      clearOrganizationForReauth();
      const { error } = await authClient.signOut();

      if (error) {
        throw new GateSignOutError(error.message ?? "Sign-out failed", error);
      }
    },
    onError: (error) => {
      signOutProblem.show({
        title: signOutErrorMessage(error),
      });
    },
  });

  const otherOrganizations = organizations.filter(
    (candidate) => candidate.id !== organization.id
  );

  const hasAccessibleOtherOrg = otherOrganizations.some(
    (candidate) => !candidate.requireTwoFactor
  );

  const returnPath = location.href || "/";
  const enrollHref = `/account?tab=two-factor&next=${encodeURIComponent(returnPath)}`;

  let otherOrgsSummary = "No other organizations on this account";

  if (otherOrganizations.length > 0) {
    otherOrgsSummary = hasAccessibleOtherOrg
      ? "Still accessible without 2FA"
      : "Also require 2FA";
  }

  return (
    <div className="flex min-h-dvh flex-col bg-(--mq-frame)">
      <header className="mq-frame flex h-14 shrink-0 items-center justify-between gap-4 border-b border-(--mq-frame-line) px-6 max-sm:px-4">
        <MailquiltLogo className="h-6 w-auto" />
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="hidden truncate text-sm text-(--mq-frame-text) sm:inline">
            {account.email}
          </span>
          <span aria-hidden="true" className="mq-avatar">
            {initialsOf(account)}
          </span>
          <Button
            className="shrink-0"
            disabled={signOut.isPending}
            onClick={() => {
              signOut.mutate();
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            Sign out
          </Button>
        </div>
      </header>
      <main
        className="flex flex-1 items-center justify-center p-4 sm:p-8"
        id="main"
        tabIndex={-1}
      >
        <div className="flex w-full max-w-[480px] flex-col gap-6 rounded-2xl border border-kumo-line bg-kumo-base p-6 sm:p-8">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <OrganizationPatch
                className="size-10"
                organizationId={organization.id}
              />
              <span className="min-w-0 font-display text-lg font-medium break-words text-kumo-strong">
                {organization.name}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <h1 className="font-display text-2xl font-semibold text-kumo-strong">
                Two-factor authentication required
              </h1>
              <p className="text-sm text-kumo-subtle">
                This organization requires authenticator app two-factor
                authentication for browser sessions and MCP OAuth grants.
              </p>
            </div>
          </div>

          <dl className="divide-y divide-kumo-hairline border-y border-kumo-hairline text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <dt className="text-kumo-subtle">Signed in as</dt>
              <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere] text-kumo-strong">
                {account.email}
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <dt className="text-kumo-subtle">Your 2FA status</dt>
              <dd>
                <SquareChip>Not enrolled</SquareChip>
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <dt className="text-kumo-subtle">Other organizations</dt>
              <dd className="text-right text-kumo-strong">
                {otherOrgsSummary}
              </dd>
            </div>
          </dl>

          <div className="flex flex-col gap-3">
            <LinkButton
              className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
              href={enrollHref}
              variant="primary"
            >
              Set up two-factor authentication
            </LinkButton>
            <div className="flex flex-wrap items-center justify-between gap-2 max-sm:flex-col max-sm:items-stretch">
              {otherOrganizations.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenu.Trigger
                    render={
                      <Button
                        className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
                        type="button"
                        variant="secondary"
                      >
                        <CaretUpDownIcon
                          aria-hidden="true"
                          className="size-4"
                        />
                        Switch organization
                      </Button>
                    }
                  />
                  <DropdownMenu.Content
                    align="start"
                    className="z-62 max-h-[min(20rem,var(--available-height))] overflow-y-auto"
                    sideOffset={6}
                  >
                    {otherOrganizations.map((candidate) => (
                      <DropdownMenu.Item
                        key={candidate.id}
                        onClick={() => onSelectOrganization(candidate.id)}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <OrganizationPatch
                            className="size-4"
                            organizationId={candidate.id}
                          />
                          <span className="truncate">{candidate.name}</span>
                        </span>
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu>
              ) : null}
              <Button
                className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
                onClick={() => {
                  leave.reset();
                  leaveDialog.setOpen(true);
                }}
                ref={leaveButtonRef}
                type="button"
                variant="secondary-destructive"
              >
                <SignOutIcon aria-hidden="true" className="size-4" />
                Leave organization
              </Button>
            </div>
          </div>
        </div>
      </main>
      <ActionDialog
        actionLabel="Leave organization"
        busy={leave.isPending}
        busyLabel="Leaving…"
        description={`You will lose access to ${organization.name} immediately. An owner will need to invite you again if you want to rejoin.`}
        destructive
        dismissLabel="Stay in organization"
        finalFocus={leaveButtonRef}
        formId={leaveFormId}
        key={leaveDialog.key}
        onExited={leaveDialog.handleExited}
        onOpenChange={(open) => {
          if (!open) {
            leave.reset();
          }

          leaveDialog.handleOpenChange(open);
        }}
        open={leaveDialog.open}
        title={`Leave ${organization.name}?`}
      >
        <form
          id={leaveFormId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();

            if (leave.isPending) {
              return;
            }

            leave.mutate(undefined, {
              onSuccess: () => {
                leaveDialog.setOpen(false);
                toasts.add({ title: `Left ${organization.name}` });
                onLeftOrganization?.();
              },
            });
          }}
        >
          {leave.isError ? (
            <Banner
              role="alert"
              title={leaveOrganizationErrorMessage(leave.error)}
              variant="error"
            />
          ) : null}
        </form>
      </ActionDialog>
    </div>
  );
};
