import { DropdownMenu, useSidebar } from "@cloudflare/kumo";
import { useMutation } from "@tanstack/react-query";

import { useT } from "../i18n/i18n-context.tsx";
import {
  CaretUpDownIcon,
  GearSixIcon,
  LockSimpleIcon,
  SignOutIcon,
} from "../icons/icons.tsx";
import { useAvailableUpdate } from "../instance/update-available-banner.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { useProblemToast } from "../layout/toast.tsx";
import { clearOrganizationForReauth } from "../organizations/organizations.tsx";
import { ThemePicker } from "../theme/theme-picker.tsx";
import { authClient, authErrorMessage } from "./auth-client.ts";
import { clearSignInReturnPath } from "./next-path.ts";

class SignOutError extends Error {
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
    this.name = "SignOutError";
    this.authError = authError;
  }
}

const signOutErrorMessage = (error: Error, fallback: string) => {
  if (error instanceof SignOutError) {
    const mapped = authErrorMessage(error.authError);

    if (mapped !== "Something went wrong. Try again.") {
      return mapped;
    }
  }

  return fallback;
};

const COLLAPSED_FOOT_PADDING = 8;

const GAP_FROM_SIDEBAR = 8;

const firstCodePoint = (value: string | undefined) =>
  value ? ([...value][0] ?? "") : "";

const initialsOf = (account: Account) => {
  const words = account.name.trim().split(/\s+/u).filter(Boolean);
  const first = firstCodePoint(words.at(0)) || firstCodePoint(account.email);
  const last = words.length > 1 ? firstCodePoint(words.at(-1)) : "";

  return `${first}${last}`.toUpperCase();
};

const AccountAvatar = ({
  account,
  showUpdatePip = false,
}: {
  account: Account;
  showUpdatePip?: boolean;
}) => (
  <span aria-hidden="true" className="relative inline-flex shrink-0">
    <span className="mq-avatar">{initialsOf(account)}</span>
    {showUpdatePip ? (
      <span
        aria-hidden="true"
        className="absolute -top-0.5 -right-0.5 size-1.5 rounded-quilt bg-(--mq-accent) ring-2 ring-(--mq-frame) group-hover/account:ring-(--mq-frame-active) group-data-[popup-open]/account:ring-(--mq-frame-active)"
        data-update-pip=""
      />
    ) : null}
  </span>
);

const AccountName = ({
  account,
  whole = false,
}: {
  account: Account;
  whole?: boolean;
}) => (
  <span className="flex min-w-0 flex-1 flex-col text-sm leading-4">
    <span
      className={`font-medium text-kumo-strong ${whole ? "break-words" : "truncate"}`}
    >
      {account.name}
    </span>
    <span className={`text-kumo-subtle ${whole ? "break-all" : "truncate"}`}>
      {account.email}
    </span>
  </span>
);

/**
 * Who is signed in, at the foot of the frame. Opens a menu with, for the
 * instance admin, Instance settings, then their appearance setting and, set
 * apart in red, sign-out. The menu is as wide as
 * the sidebar and opens above it. When the sidebar is collapsed to icons, the
 * trigger is only an initial, so the menu opens beside it and starts with the
 * name and email. Signing out ends the session; the app shell then sends them
 * to sign-in.
 */
export const AccountMenu = ({ account }: { account: Account }) => {
  const { isMobile, state } = useSidebar();
  const tShell = useT("shell");
  const besideCollapsedSidebar = !isMobile && state === "collapsed";
  const signOutProblem = useProblemToast("account-sign-out");
  const { available } = useAvailableUpdate(account.instanceAdmin);
  const latestVersion = available?.latestVersion ?? null;

  const triggerLabel =
    latestVersion === null
      ? tShell("accountTriggerAria", {
          email: account.email,
          name: account.name,
        })
      : tShell("accountTriggerWithUpdateAria", {
          email: account.email,
          name: account.name,
          version: latestVersion,
        });

  const signOut = useMutation({
    mutationFn: async () => {
      signOutProblem.clear();
      clearSignInReturnPath();
      clearOrganizationForReauth();
      const { error } = await authClient.signOut();

      if (error) {
        throw new SignOutError(error.message ?? "Sign-out failed", error);
      }
    },
    onError: (error) => {
      signOutProblem.show({
        title: signOutErrorMessage(error, tShell("accountMenuSignOutError")),
      });
    },
  });

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        aria-label={triggerLabel}
        className="mq-frame-button group/account"
      >
        <AccountAvatar
          account={account}
          showUpdatePip={latestVersion !== null}
        />
        {besideCollapsedSidebar ? null : <AccountName account={account} />}
        <CaretUpDownIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-kumo-subtle group-data-[state=collapsed]/sidebar:hidden"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align={besideCollapsedSidebar ? "end" : "start"}
        className={
          besideCollapsedSidebar
            ? "w-60 rounded-xl"
            : "w-(--anchor-width) rounded-xl"
        }
        side={besideCollapsedSidebar ? "right" : "top"}
        sideOffset={
          besideCollapsedSidebar
            ? COLLAPSED_FOOT_PADDING + GAP_FROM_SIDEBAR
            : GAP_FROM_SIDEBAR
        }
      >
        {besideCollapsedSidebar ? (
          <>
            <div
              className="flex items-center gap-2.5 px-2 pt-1.5 pb-2"
              role="presentation"
            >
              <AccountAvatar account={account} />
              <AccountName account={account} whole />
            </div>
            <DropdownMenu.Separator />
          </>
        ) : null}
        <DropdownMenu.Item href="/account" icon={LockSimpleIcon}>
          {tShell("accountMenuSecurity")}
        </DropdownMenu.Item>
        {account.instanceAdmin ? (
          <DropdownMenu.Item
            aria-label={
              latestVersion === null
                ? undefined
                : tShell("accountMenuInstanceSettingsWithUpdateAria", {
                    version: latestVersion,
                  })
            }
            href="/instance"
            icon={GearSixIcon}
          >
            {latestVersion === null ? (
              tShell("accountMenuInstanceSettings")
            ) : (
              <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <span className="truncate">
                  {tShell("accountMenuInstanceSettings")}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-kumo-strong tabular-nums">
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-quilt bg-(--mq-accent)"
                  />
                  {latestVersion}
                </span>
              </span>
            )}
          </DropdownMenu.Item>
        ) : null}
        <DropdownMenu.Separator />
        <ThemePicker opensAbove={isMobile} />
        <DropdownMenu.Separator />
        <DropdownMenu.Item
          closeOnClick={false}
          disabled={signOut.isPending}
          icon={SignOutIcon}
          onClick={() => signOut.mutate()}
          variant="danger"
        >
          {signOut.isPending
            ? tShell("accountMenuSigningOut")
            : tShell("accountMenuSignOut")}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};
