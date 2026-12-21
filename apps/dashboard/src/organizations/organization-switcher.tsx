import { DropdownMenu, useSidebar } from "@cloudflare/kumo";
import type { BillingAccount, Organization } from "@repo/domain";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { CaretUpDownIcon, GearSixIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { CreateOrganizationForm } from "./create-organization-form.tsx";
import {
  useAcceptPendingInvitation,
  usePendingInvitations,
} from "./members-api.ts";
import { NewPatchSlot, OrganizationPatch } from "./organization-patch.tsx";
import { useCreateOrganization, useOrganizations } from "./organizations.tsx";
import { ROLE_LABELS } from "./roles.tsx";

const MENU_ROW = "gap-2.5 py-1";

const BILLING_QUOTA_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  staleTime: 30_000,
} as const;

const selectOwnBillingAccount = ({
  billingData,
  isHosted,
  userId,
}: {
  readonly billingData:
    | {
        readonly billingAccount: BillingAccount | null;
        readonly hosted: boolean;
      }
    | undefined;
  readonly isHosted: boolean;
  readonly userId: string;
}) => {
  if (!isHosted || billingData?.hosted !== true) {
    return null;
  }

  const account = billingData.billingAccount;

  return account?.ownerUserId === userId ? account : null;
};

const NewOrganizationQuota = ({
  account,
}: {
  readonly account: BillingAccount | null;
}) => {
  if (account === null) {
    return null;
  }

  return (
    <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
      {account.status === "read_only" ? (
        <>
          Read-only
          <span className="sr-only"> (billing account)</span>
        </>
      ) : (
        <>
          {formatCount(account.organizationCount)}/
          {formatCount(account.organizationLimit)}
          <span className="sr-only"> organizations used</span>
        </>
      )}
    </span>
  );
};

const ActiveOrganizationSwitcher = ({
  active,
}: {
  readonly active: Organization;
}) => {
  const account = useAccount();
  const { organizations, switchTo } = useOrganizations();
  const { isMobile, setOpenMobile, state } = useSidebar();
  const instanceStatus = useInstanceStatus();
  const isHosted = instanceStatus.data?.hosted === true;

  const billing = useOrganizationBilling(active.id, {
    ...BILLING_QUOTA_QUERY_OPTIONS,
    enabled: isHosted,
  });

  // WARNING: POST /api/organizations checks the signed-in user's own Billing Account, so never display another owner's quota or read-only status.
  const ownBillingAccount = selectOwnBillingAccount({
    billingData: billing.data,
    isHosted,
    userId: account.id,
  });

  const toasts = useConfirmationToast();

  const problemToasts = useProblemToast("pending-invitation-accept", active.id);

  const creating = useDialog();
  const create = useCreateOrganization();
  const pendingInvitations = usePendingInvitations();
  const acceptPending = useAcceptPendingInvitation();
  const formId = useId();
  const switcherButton = useRef<HTMLButtonElement>(null);
  const noFocus = useRef<HTMLElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const [leavingToBilling, setLeavingToBilling] = useState(false);
  const canOpenBilling = ownBillingAccount !== null && active.role === "owner";
  const besideCollapsedSidebar = !isMobile && state === "collapsed";
  const pending = pendingInvitations.data ?? [];
  const pendingCount = pending.length;

  return (
    <>
      <DropdownMenu>
        <DropdownMenu.Trigger
          ref={switcherButton}
          aria-label={
            pendingCount > 0
              ? `Organization: ${active.name}, ${ROLE_LABELS[active.role]}, ${pendingCount} pending ${pendingCount === 1 ? "invitation" : "invitations"}`
              : `Organization: ${active.name}, ${ROLE_LABELS[active.role]}`
          }
          className="mq-frame-button"
        >
          <OrganizationPatch className="size-6" organizationId={active.id} />
          <span className="flex min-w-0 flex-1 flex-col text-sm leading-4 group-data-[state=collapsed]/sidebar:hidden">
            <span className="truncate font-semibold text-kumo-strong">
              {active.name}
            </span>
            <span className="truncate text-xs text-kumo-subtle">
              {ROLE_LABELS[active.role]}
              {pendingCount > 0 ? (
                <>
                  ,{" "}
                  <span className="font-medium text-(--mq-accent-text)">
                    {pendingCount}{" "}
                    {pendingCount === 1 ? "invitation" : "invitations"}
                  </span>
                </>
              ) : null}
            </span>
          </span>
          <CaretUpDownIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-kumo-subtle group-data-[state=collapsed]/sidebar:hidden"
          />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          align="start"
          className={
            besideCollapsedSidebar
              ? "w-64 rounded-xl"
              : "w-(--anchor-width) rounded-xl"
          }
          side={besideCollapsedSidebar ? "right" : "bottom"}
        >
          <DropdownMenu.Group>
            <DropdownMenu.Label className="pt-1 pb-1 font-medium text-kumo-subtle">
              Switch organization
            </DropdownMenu.Label>
            <DropdownMenu.RadioGroup value={active.id}>
              {organizations.map((organization) => (
                <DropdownMenu.RadioItem
                  closeOnClick
                  className={MENU_ROW}
                  key={organization.id}
                  onClick={() => {
                    switchTo(organization.id);

                    if (isMobile) {
                      setOpenMobile(false);
                      requestAnimationFrame(() =>
                        document
                          .querySelector<HTMLElement>("#main")
                          ?.focus({ preventScroll: true })
                      );
                    }
                  }}
                  value={organization.id}
                >
                  <OrganizationPatch
                    className="size-6"
                    organizationId={organization.id}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="leading-4.5 font-medium break-words text-kumo-strong">
                      {organization.name}
                    </span>
                    <span className="text-xs leading-4 text-kumo-subtle">
                      {ROLE_LABELS[organization.role]}
                    </span>
                  </span>
                  <DropdownMenu.RadioItemIndicator />
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Group>
          {pendingCount > 0 ? (
            <>
              <DropdownMenu.Separator />
              <DropdownMenu.Group>
                <DropdownMenu.Label className="flex items-center justify-between pt-1 pb-1 font-medium text-kumo-subtle">
                  <span>Pending invitations</span>
                  <span className="rounded-full bg-kumo-tint px-1.5 py-0.5 text-xs leading-none font-semibold text-kumo-strong">
                    {pendingCount}
                  </span>
                </DropdownMenu.Label>
                {pending.map((invitation) => (
                  <DropdownMenu.Item
                    aria-label={`Accept invitation to ${invitation.organizationName}, ${ROLE_LABELS[invitation.role]}`}
                    className={MENU_ROW}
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
                          switchTo(joined.id);

                          if (isMobile) {
                            setOpenMobile(false);
                            requestAnimationFrame(() =>
                              document
                                .querySelector<HTMLElement>("#main")
                                ?.focus({ preventScroll: true })
                            );
                          }

                          toasts.add({
                            description: "You’re working in it now.",
                            title: `Joined ${joined.name}`,
                          });
                        },
                      });
                    }}
                  >
                    <OrganizationPatch
                      className="size-6"
                      organizationId={invitation.organizationId}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="leading-4.5 font-medium break-words text-kumo-strong">
                        {invitation.organizationName}
                      </span>
                      <span className="text-xs leading-4 text-kumo-subtle">
                        {ROLE_LABELS[invitation.role]}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-xs font-medium text-(--mq-accent-text)"
                    >
                      Accept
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
              if (!create.isPending) {
                create.reset();
              }

              creating.setOpen(true);
            }}
          >
            <NewPatchSlot className="size-6" />
            <span className="min-w-0 flex-1 truncate leading-4.5 font-medium text-kumo-strong">
              New organization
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
              Organization settings
            </span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
      <ActionDialog
        actionLabel="Create organization"
        busy={create.isPending}
        description="Make one for each brand or newsletter you send for. Its contacts, campaigns and sending settings stay separate from your others."
        finalFocus={leavingToBilling ? noFocus : switcherButton}
        formId={formId}
        initialFocus={nameField}
        key={creating.key}
        onExited={() => {
          setLeavingToBilling(false);
          creating.handleExited();
        }}
        onOpenChange={creating.handleOpenChange}
        open={creating.open}
        title="New organization"
      >
        <CreateOrganizationForm
          billingAccount={ownBillingAccount}
          billingAction={canOpenBilling ? "open" : "switch-org"}
          create={create}
          fieldRef={nameField}
          id={formId}
          layout="dialog"
          onCreated={(created) => {
            creating.setOpen(false);

            if (isMobile) {
              setOpenMobile(false);
              requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>("#main")
                  ?.focus({ preventScroll: true })
              );
            }

            toasts.add({
              description: "You’re working in it now.",
              title: `Created ${created.name}`,
            });
          }}
          onOpenBilling={() => {
            setLeavingToBilling(true);
            creating.setOpen(false);

            if (isMobile) {
              setOpenMobile(false);
            }
          }}
        />
      </ActionDialog>
    </>
  );
};

/**
 * The Organization this tab works in, at the top of the frame, with the
 * person's role in it under its name. Its menu switches to another one,
 * creates a new one, or opens this one's settings.
 * Hidden until the person has an Organization: the home page asks them to
 * name their first.
 */
export const OrganizationSwitcher = () => {
  const { active } = useOrganizations();

  if (active === null) {
    return null;
  }

  return <ActiveOrganizationSwitcher active={active} />;
};
