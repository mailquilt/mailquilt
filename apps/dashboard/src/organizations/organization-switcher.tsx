import { DropdownMenu, Input, useSidebar } from "@cloudflare/kumo";
import type { BillingAccount, Organization } from "@repo/domain";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { CaretUpDownIcon, GearSixIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import {
  allowNextLeaveNavigation,
  requestLeaveWithUnsavedChanges,
} from "../layout/leave-guard-registry.ts";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useAcceptPendingInvitation,
  usePendingInvitations,
} from "./members-api.ts";
import { NewPatchSlot, OrganizationPatch } from "./organization-patch.tsx";
import {
  parentRouteForOrganizationSwitch,
  useOrganizations,
} from "./organizations.tsx";
import { ROLE_LABELS } from "./roles.ts";

const NewOrganizationDialog = lazy(
  () => import("./new-organization-dialog.tsx")
);

const MENU_ROW = "gap-2.5 py-1";
const SEARCH_THRESHOLD = 6;

const ENABLED_MENU_ITEM_SELECTOR =
  '[role="menuitemradio"]:not([aria-disabled="true"]):not([data-disabled]), [role="menuitem"]:not([aria-disabled="true"]):not([data-disabled])';

const BILLING_QUOTA_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  staleTime: 30_000,
} as const;

const selectOwnBillingAccount = ({
  billingData,
  isHosted,
}: {
  readonly billingData:
    | {
        readonly billingAccount: BillingAccount | null;
        readonly hosted: boolean;
      }
    | undefined;
  readonly isHosted: boolean;
}) => {
  if (!isHosted || billingData?.hosted !== true) {
    return null;
  }

  const account = billingData.billingAccount;

  return account?.isBillingAccountOwner === true ? account : null;
};

const selectOwnBillingOrg = ({
  activeId,
  canOpenBilling,
  organizations,
}: {
  readonly activeId: string;
  readonly canOpenBilling: boolean;
  readonly organizations: readonly Organization[];
}) => {
  if (canOpenBilling) {
    return null;
  }

  return (
    organizations.find(
      (org) =>
        org.ownBillingAccount === true &&
        org.role === "owner" &&
        org.id !== activeId
    ) ?? null
  );
};

const ROLE_LABEL_KEYS = {
  admin: "orgRoleAdmin",
  member: "orgRoleMember",
  owner: "orgRoleOwner",
} as const satisfies Record<
  Organization["role"],
  "orgRoleAdmin" | "orgRoleMember" | "orgRoleOwner"
>;

const translatedRole = (
  role: Organization["role"],
  tShell: NamespaceTranslator<"shell">
) => tShell(ROLE_LABEL_KEYS[role]);

const NewOrganizationQuota = ({
  account,
}: {
  readonly account: BillingAccount | null;
}) => {
  const tShell = useT("shell");

  if (account === null) {
    return null;
  }

  return (
    <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
      {account.status === "read_only" ? (
        <>
          {tShell("orgSwitcherReadOnly")}
          <span className="sr-only">
            {tShell("orgSwitcherBillingAccountSr")}
          </span>
        </>
      ) : (
        <>
          {formatCount(account.organizationCount)}/
          {formatCount(account.organizationLimit)}
          <span className="sr-only">{tShell("orgSwitcherOrgsUsedSr")}</span>
        </>
      )}
    </span>
  );
};

const switcherAriaLabel = ({
  active,
  pendingCount,
  tShell,
  variant,
}: {
  readonly active: Organization;
  readonly pendingCount: number;
  readonly tShell: NamespaceTranslator<"shell">;
  readonly variant: "sidebar" | "topbar";
}) => {
  const prefix =
    variant === "topbar"
      ? tShell("orgSwitcherPrefixTopbar")
      : tShell("orgSwitcherPrefixSidebar");

  const parts = [
    `${prefix}: ${active.name}`,
    translatedRole(active.role, tShell),
  ];

  if (active.suspendedAt !== null) {
    parts.push(tShell("orgSwitcherSuspended").toLowerCase());
  }

  if (pendingCount > 0) {
    parts.push(
      pendingCount === 1
        ? tShell("orgSwitcherPendingInvitationOne", { count: pendingCount })
        : tShell("orgSwitcherPendingInvitationMany", { count: pendingCount })
    );
  }

  return parts.join(", ");
};

const menuPlacement = ({
  besideCollapsedSidebar,
  isTopbar,
}: {
  readonly besideCollapsedSidebar: boolean;
  readonly isTopbar: boolean;
}) => {
  if (isTopbar) {
    return {
      align: "end" as const,
      className: "w-72 max-w-[calc(100vw-1rem)] rounded-xl",
      side: "bottom" as const,
    };
  }

  if (besideCollapsedSidebar) {
    return {
      align: "start" as const,
      className: "w-64 rounded-xl",
      side: "right" as const,
    };
  }

  return {
    align: "start" as const,
    className: "w-(--anchor-width) rounded-xl",
    side: "bottom" as const,
  };
};

const SidebarTriggerContent = ({
  active,
  pendingCount,
}: {
  readonly active: Organization;
  readonly pendingCount: number;
}) => {
  const tShell = useT("shell");

  return (
    <>
      <OrganizationPatch className="size-6" organizationId={active.id} />
      <span className="flex min-w-0 flex-1 flex-col text-sm leading-4 group-data-[state=collapsed]/sidebar:hidden">
        <span className="truncate font-semibold text-kumo-strong">
          {active.name}
        </span>
        <span className="truncate text-xs text-kumo-subtle">
          {translatedRole(active.role, tShell)}
          {active.suspendedAt === null ? null : (
            <>
              ,{" "}
              <span className="font-medium text-kumo-danger">
                {tShell("orgSwitcherSuspended")}
              </span>
            </>
          )}
          {pendingCount > 0 ? (
            <>
              ,{" "}
              <span className="font-medium text-(--mq-accent-text)">
                {pendingCount === 1
                  ? tShell("orgSwitcherInvitationOne", { count: pendingCount })
                  : tShell("orgSwitcherInvitationMany", {
                      count: pendingCount,
                    })}
              </span>
            </>
          ) : null}
        </span>
      </span>
      <CaretUpDownIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-kumo-subtle group-data-[state=collapsed]/sidebar:hidden"
      />
    </>
  );
};

const TopbarTriggerContent = ({
  active,
}: {
  readonly active: Organization;
}) => (
  <>
    <OrganizationPatch
      className="size-4.5 shrink-0"
      organizationId={active.id}
    />
    <span className="truncate">{active.name}</span>
    <CaretUpDownIcon
      aria-hidden="true"
      className="size-3.5 shrink-0 text-kumo-subtle"
    />
  </>
);

const filterOrganizations = (
  organizations: readonly Organization[],
  query: string
) => {
  const normalized = query.trim().toLowerCase();

  if (organizations.length < SEARCH_THRESHOLD || normalized === "") {
    return organizations;
  }

  return organizations.filter((organization) =>
    organization.name.toLowerCase().includes(normalized)
  );
};

const ActiveOrganizationSwitcher = ({
  active,
  billingEnabled,
  variant,
}: {
  readonly active: Organization;
  readonly billingEnabled: boolean;
  readonly variant: "sidebar" | "topbar";
}) => {
  const { organizations, switchTo } = useOrganizations();
  const { isMobile, setOpenMobile, state } = useSidebar();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const instanceStatus = useInstanceStatus();
  const tShell = useT("shell");
  const isHosted = instanceStatus.data?.hosted === true;
  const isTopbar = variant === "topbar";
  const closeDrawerOnSelect = !isTopbar && isMobile;

  const billing = useOrganizationBilling(active.id, {
    ...BILLING_QUOTA_QUERY_OPTIONS,
    enabled: isHosted && billingEnabled,
  });

  // WARNING: POST /api/organizations checks the signed-in user's own Billing Account, so never display another owner's quota or read-only status.
  const ownBillingAccount = selectOwnBillingAccount({
    billingData: billing.data,
    isHosted,
  });

  const toasts = useConfirmationToast();

  const problemToasts = useProblemToast("pending-invitation-accept", active.id);

  const pendingInvitations = usePendingInvitations();
  const acceptPending = useAcceptPendingInvitation();
  const switcherButton = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [dialogMounted, setDialogMounted] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogSession, setDialogSession] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const canOpenBilling = ownBillingAccount !== null && active.role === "owner";

  const ownBillingOrg = selectOwnBillingOrg({
    activeId: active.id,
    canOpenBilling,
    organizations,
  });

  const leaveToBilling = (targetOrgId?: string) => {
    setDialogOpen(false);

    if (pathname !== "/billing") {
      allowNextLeaveNavigation();
    }

    if (targetOrgId !== undefined) {
      switchTo(targetOrgId);
      void navigate({ to: "/billing" });
    }

    if (closeDrawerOnSelect) {
      setOpenMobile(false);
    }
  };

  const besideCollapsedSidebar =
    !isTopbar && !isMobile && state === "collapsed";

  const pending = pendingInvitations.data ?? [];
  const pendingCount = pending.length;
  const showSearch = organizations.length >= SEARCH_THRESHOLD;
  const filteredOrganizations = filterOrganizations(organizations, searchQuery);

  const focusMainAfterDrawerClose = () => {
    if (!closeDrawerOnSelect) {
      return;
    }

    setOpenMobile(false);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>("#main")
        ?.focus({ preventScroll: true })
    );
  };

  const selectOrganization = (
    organizationId: string,
    onSwitched?: () => void,
    onCancel?: () => void
  ) => {
    if (organizationId === active.id) {
      onSwitched?.();
      focusMainAfterDrawerClose();

      return;
    }

    const redirectTarget = parentRouteForOrganizationSwitch(pathname);

    requestLeaveWithUnsavedChanges(
      () => {
        switchTo(organizationId);

        if (redirectTarget !== null) {
          void navigate(redirectTarget);
        }

        onSwitched?.();
        focusMainAfterDrawerClose();
      },
      { onCancel }
    );
  };

  const handleMenuOpenChange = (nextOpen: boolean) => {
    setMenuOpen(nextOpen);

    if (!nextOpen) {
      setSearchQuery("");
    }
  };

  const handleSearchKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (event.key === "Escape" || event.key === "Tab") {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      popupRef.current
        ?.querySelector<HTMLElement>(ENABLED_MENU_ITEM_SELECTOR)
        ?.focus();

      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();

      if (filteredOrganizations.length === 1 && filteredOrganizations[0]) {
        selectOrganization(filteredOrganizations[0].id);
        handleMenuOpenChange(false);
      }

      return;
    }

    event.stopPropagation();
  };

  const handlePopupKeyDownCapture = (
    event: React.KeyboardEvent<HTMLDivElement>
  ) => {
    if (!showSearch || event.key !== "ArrowUp") {
      return;
    }

    const firstItem = popupRef.current?.querySelector<HTMLElement>(
      ENABLED_MENU_ITEM_SELECTOR
    );

    if (
      firstItem !== null &&
      firstItem !== undefined &&
      document.activeElement === firstItem
    ) {
      event.preventDefault();
      event.stopPropagation();
      searchInputRef.current?.focus();
    }
  };

  // SAFETY: @base-ui/react 1.9.0 MenuPopup forwards `initialFocus` to FloatingFocusManager at runtime, though MenuPopupProps omits it in its typings.
  const popupInitialFocusProps = showSearch
    ? ({ initialFocus: searchInputRef } as Partial<
        React.ComponentProps<typeof DropdownMenu.Popup>
      >)
    : undefined;

  const placement = menuPlacement({ besideCollapsedSidebar, isTopbar });

  return (
    <>
      <DropdownMenu
        highlightItemOnHover={!showSearch}
        onOpenChange={handleMenuOpenChange}
        open={menuOpen}
      >
        <DropdownMenu.Trigger
          aria-label={switcherAriaLabel({
            active,
            pendingCount,
            tShell,
            variant,
          })}
          className={
            isTopbar ? "mq-frame-bar-switcher ml-auto" : "mq-frame-button"
          }
          ref={switcherButton}
          render={
            <button type="button">
              {isTopbar ? (
                <TopbarTriggerContent active={active} />
              ) : (
                <SidebarTriggerContent
                  active={active}
                  pendingCount={pendingCount}
                />
              )}
            </button>
          }
        />
        <DropdownMenu.Portal>
          <DropdownMenu.Positioner
            align={placement.align}
            side={placement.side}
          >
            <DropdownMenu.Popup
              className={`${placement.className} mq-org-switcher-popup`}
              onKeyDownCapture={handlePopupKeyDownCapture}
              ref={popupRef}
              {...popupInitialFocusProps}
            >
              <DropdownMenu.Group>
                <DropdownMenu.Label className="pt-1 pb-1 font-medium text-kumo-subtle">
                  {tShell("orgSwitcherHeading")}
                </DropdownMenu.Label>
                {showSearch ? (
                  <div className="px-1.5 pt-0.5 pb-1.5" role="presentation">
                    <Input
                      aria-label={tShell("orgSwitcherSearchLabel")}
                      className="h-8 w-full text-sm max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                      onChange={(event) => setSearchQuery(event.target.value)}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={handleSearchKeyDown}
                      placeholder={tShell("orgSwitcherSearchPlaceholder")}
                      ref={searchInputRef}
                      size="sm"
                      type="search"
                      value={searchQuery}
                    />
                  </div>
                ) : null}
                <div
                  className={
                    showSearch ? "max-h-64 overflow-y-auto" : undefined
                  }
                  role="presentation"
                >
                  {showSearch && filteredOrganizations.length === 0 ? (
                    <output className="block px-2 py-3 text-center text-sm text-kumo-subtle">
                      {tShell("orgSwitcherNoMatches", {
                        query: searchQuery.trim(),
                      })}
                    </output>
                  ) : (
                    <DropdownMenu.RadioGroup value={active.id}>
                      {filteredOrganizations.map((organization) => (
                        <DropdownMenu.RadioItem
                          closeOnClick
                          className={`${MENU_ROW} items-start`}
                          key={organization.id}
                          onClick={() => selectOrganization(organization.id)}
                          value={organization.id}
                        >
                          <span className="flex h-lh shrink-0 items-center">
                            <OrganizationPatch
                              className="size-6"
                              organizationId={organization.id}
                            />
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="leading-4.5 font-medium break-words text-kumo-strong">
                                {organization.name}
                              </span>
                              {organization.suspendedAt === null ? null : (
                                <SquareChip className="shrink-0" tone="danger">
                                  {tShell("orgSwitcherSuspended")}
                                </SquareChip>
                              )}
                            </span>
                            <span className="text-xs leading-4 text-kumo-subtle">
                              {translatedRole(organization.role, tShell)}
                            </span>
                          </span>
                          <DropdownMenu.RadioItemIndicator />
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  )}
                </div>
              </DropdownMenu.Group>
              {pendingCount > 0 ? (
                <>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Group>
                    <DropdownMenu.Label className="flex items-center justify-between pt-1 pb-1 font-medium text-kumo-subtle">
                      <span>{tShell("orgSwitcherPendingInvitations")}</span>
                      <span className="text-xs font-medium text-kumo-subtle tabular-nums">
                        {pendingCount}
                      </span>
                    </DropdownMenu.Label>
                    {pending.map((invitation) => (
                      <DropdownMenu.Item
                        aria-label={`Accept invitation to ${invitation.organizationName}, ${ROLE_LABELS[invitation.role]}`}
                        className={`${MENU_ROW} items-start`}
                        disabled={acceptPending.isPending}
                        key={invitation.id}
                        onClick={() => {
                          if (acceptPending.isPending) {
                            return;
                          }

                          acceptPending.mutate(invitation.id, {
                            onError: (error) => {
                              problemToasts.show({
                                description: matchApiError(error, {
                                  fallback:
                                    "Check your connection, then try again.",
                                  overrides: {
                                    InvitationNotFound:
                                      "This invitation has expired or been revoked.",
                                    MemberAlreadyExists:
                                      "You’re already a member of this organization.",
                                  },
                                }),
                                title: `Couldn’t join ${invitation.organizationName}`,
                              });
                            },
                            onSuccess: (joined) => {
                              problemToasts.clear();

                              selectOrganization(
                                joined.id,
                                () => {
                                  toasts.add({
                                    description: "You’re working in it now.",
                                    title: `Joined ${joined.name}`,
                                  });
                                },
                                () => {
                                  toasts.add({
                                    title: `Joined ${joined.name}`,
                                  });
                                }
                              );
                            },
                          });
                        }}
                      >
                        <span className="flex h-lh shrink-0 items-center">
                          <OrganizationPatch
                            className="size-6"
                            organizationId={invitation.organizationId}
                          />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="leading-4.5 font-medium break-words text-kumo-strong">
                            {invitation.organizationName}
                          </span>
                          <span className="text-xs leading-4 text-kumo-subtle">
                            {translatedRole(invitation.role, tShell)}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="shrink-0 text-xs font-medium text-(--mq-accent-text)"
                        >
                          {tShell("orgSwitcherAccept")}
                        </span>
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Group>
                </>
              ) : null}
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                className={MENU_ROW}
                onClick={() => {
                  requestLeaveWithUnsavedChanges(
                    () => {
                      setDialogMounted(true);
                      setDialogOpen(true);
                    },
                    { allowNavigation: false }
                  );
                }}
              >
                <NewPatchSlot className="size-6" />
                <span className="min-w-0 flex-1 truncate leading-4.5 font-medium text-kumo-strong">
                  {tShell("orgSwitcherNewOrganization")}
                </span>
                <NewOrganizationQuota account={ownBillingAccount} />
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item className={MENU_ROW} href="/settings">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center text-kumo-subtle"
                >
                  <GearSixIcon className="size-4.5" />
                </span>
                <span className="leading-4.5 font-medium text-kumo-strong">
                  {tShell("orgSwitcherSettings")}
                </span>
              </DropdownMenu.Item>
            </DropdownMenu.Popup>
          </DropdownMenu.Positioner>
        </DropdownMenu.Portal>
      </DropdownMenu>
      {dialogMounted ? (
        <Suspense fallback={null}>
          <NewOrganizationDialog
            billingAccount={ownBillingAccount}
            canOpenBilling={canOpenBilling}
            key={dialogSession}
            onCreated={(created) => {
              const redirectTarget = parentRouteForOrganizationSwitch(pathname);

              setDialogOpen(false);

              if (redirectTarget !== null) {
                allowNextLeaveNavigation();
                void navigate(redirectTarget);
              }

              focusMainAfterDrawerClose();

              toasts.add({
                description: "You’re working in it now.",
                title: `Created ${created.name}`,
              });
            }}
            onExited={() => {
              setDialogSession((current) => current + 1);
              setDialogMounted(false);
            }}
            onLeaveToBilling={leaveToBilling}
            onOpenChange={setDialogOpen}
            open={dialogOpen}
            ownBillingOrg={ownBillingOrg}
            switcherButton={switcherButton}
          />
        </Suspense>
      ) : null}
    </>
  );
};

/**
 * The Organization this tab works in, at the top of the frame (or in the
 * mobile top bar when `variant="topbar"`), with the person's role in it under
 * its name. Its menu switches to another one, creates a new one, or opens this
 * one's settings. Hidden until the person has an Organization: the home page
 * asks them to name their first.
 */
export const OrganizationSwitcher = ({
  billingEnabled = true,
  variant = "sidebar",
}: {
  readonly billingEnabled?: boolean;
  readonly variant?: "sidebar" | "topbar";
} = {}) => {
  const { active } = useOrganizations();

  if (active === null) {
    return null;
  }

  return (
    <ActiveOrganizationSwitcher
      active={active}
      billingEnabled={billingEnabled}
      variant={variant}
    />
  );
};
