import { Banner, Button, Checkbox, LayerCard, Link } from "@cloudflare/kumo";
import {
  API_KEY_SCOPES,
  ApiKeyName,
  DEFAULT_SECURITY_LOG_RETENTION_DAYS,
  InvitationEmail,
  RoleSchema,
  SecurityEventKindSchema,
  hasRole,
} from "@repo/domain";
import type {
  ApiKey,
  ApiKeyScope,
  Member,
  Organization,
  Role,
  SecurityEventId,
  SecurityEventKind,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { DateTime, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { sentenceEnd } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  CaretDownIcon,
  CheckIcon,
  CopyIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useApiKeys,
  useCreateApiKey,
  useRevokeApiKey,
} from "./api-keys-api.ts";
import {
  useCreateInvitation,
  useInvitations,
  useMembers,
  useRemoveMember,
  useResendInvitation,
  useRevokeInvitation,
  useUpdateMemberRole,
} from "./members-api.ts";
import { ROLE_LABELS } from "./roles.ts";
import { useSecurityEvents } from "./security-events-api.ts";
import type { SecurityEventsFilter } from "./security-events-api.ts";

const ActionErrorBanner = ({
  error,
  message,
}: {
  readonly error: Error;
  readonly message: string;
}) =>
  isApiErrorTag(error, "RecentSignInRequired") ? (
    <RecentSignInErrorBanner message={message} />
  ) : (
    <Banner
      icon={<WarningCircleIcon />}
      role="alert"
      title={message}
      variant="error"
    />
  );

interface ApiKeyScopeDescriptor {
  readonly description: string;
  readonly scope: ApiKeyScope;
}

interface ApiKeyScopeGroup {
  readonly label: string;
  readonly scopes: readonly ApiKeyScopeDescriptor[];
}

const API_KEY_SCOPE_GROUPS: readonly ApiKeyScopeGroup[] = [
  {
    label: "Contacts and audience",
    scopes: [
      {
        description: "View contacts, custom fields, and CSV import status.",
        scope: "contacts:read",
      },
      {
        description:
          "Create, update, tag, delete, and import contacts and custom fields.",
        scope: "contacts:write",
      },
      {
        description: "View lists and subscriber counts.",
        scope: "lists:read",
      },
      {
        description:
          "Create, update, delete lists, and add or remove subscribers.",
        scope: "lists:write",
      },
      {
        description: "View segments and matching contact previews.",
        scope: "segments:read",
      },
      {
        description: "Create, update, and delete segments.",
        scope: "segments:write",
      },
      {
        description: "View tags.",
        scope: "tags:read",
      },
      {
        description: "Create, rename, and delete tags.",
        scope: "tags:write",
      },
    ],
  },
  {
    label: "Campaigns and content",
    scopes: [
      {
        description: "View campaigns, reports, templates, and images.",
        scope: "campaigns:read",
      },
      {
        description:
          "Create, edit, schedule, send campaigns, templates, and images.",
        scope: "campaigns:write",
      },
      {
        description:
          "View templates and immutable published template versions.",
        scope: "templates:read",
      },
      {
        description: "Create, edit, publish, roll back, and delete templates.",
        scope: "templates:write",
      },
    ],
  },
  {
    label: "Automations and events",
    scopes: [
      {
        description: "View automations, versions, and run history.",
        scope: "automations:read",
      },
      {
        description: "Create, edit, publish, pause, and archive automations.",
        scope: "automations:write",
      },
      {
        description: "Query ingested custom events.",
        scope: "events:read",
      },
      {
        description: "Send custom events to trigger automations.",
        scope: "events:write",
      },
    ],
  },
  {
    label: "Deliverability and transactional",
    scopes: [
      {
        description: "View suppressed email addresses.",
        scope: "suppressions:read",
      },
      {
        description: "Add or remove manual suppressions.",
        scope: "suppressions:write",
      },
      {
        description: "Send transactional emails via the API.",
        scope: "transactional:send",
      },
      {
        description: "Check transactional email delivery status.",
        scope: "transactional:read",
      },
      {
        description: "View outbound webhook endpoints and delivery logs.",
        scope: "webhooks:read",
      },
      {
        description:
          "Create, edit, delete, test, rotate secrets, and retry outbound webhooks.",
        scope: "webhooks:write",
      },
    ],
  },
];

const READ_ONLY_API_KEY_SCOPES: readonly ApiKeyScope[] = API_KEY_SCOPES.filter(
  (scope) => scope.endsWith(":read")
);

const TRANSACTIONAL_API_KEY_SCOPES: readonly ApiKeyScope[] = [
  "transactional:send",
  "transactional:read",
];

interface ApiKeyPreset {
  readonly label: string;
  readonly scopes: readonly ApiKeyScope[];
}

const API_KEY_PRESETS: readonly ApiKeyPreset[] = [
  { label: "Read-only", scopes: READ_ONLY_API_KEY_SCOPES },
  { label: "Transactional sending", scopes: TRANSACTIONAL_API_KEY_SCOPES },
  { label: "Full access", scopes: API_KEY_SCOPES },
  { label: "Clear all", scopes: [] },
];

const TabLoading = ({ label }: { readonly label: string }) => (
  <div className="mt-8 flex justify-center py-12">
    <output aria-label={label}>
      <PatchLoader />
    </output>
  </div>
);

const InviteFormSchema = Schema.Struct({
  email: InvitationEmail,
  role: RoleSchema,
});

const CreateApiKeySchema = Schema.Struct({
  name: ApiKeyName,
});

const formatDateTime = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(dt));

const formatDate = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    DateTime.toDateUtc(dt)
  );

const apiKeyErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t create the API key. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can create API keys.",
      RecentSignInRequired: recentSignInMessage("Creating an API key"),
    },
  });

const revokeApiKeyErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t revoke this API key. Check your connection, then try again.",
    overrides: {
      ApiKeyNotFound: "That API key no longer exists or was already revoked.",
      InsufficientRole:
        "Only an organization owner or admin can revoke API keys.",
    },
  });

const memberErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      InsufficientRole: "Only an organization owner can manage members.",
      InvitationAlreadyExists:
        "A pending invitation already exists for that email address.",
      InvitationNotFound:
        "That invitation is no longer pending. Refresh to see the current list.",
      LastOwnerRequired: "An organization must keep at least one owner.",
      MemberAlreadyExists:
        "That email address already belongs to a member of this organization.",
      OrganizationSuspended:
        "This organization is suspended, so invitations can’t be sent or resent. Contact your instance administrator.",
      RecentSignInRequired: recentSignInMessage("Changing team membership"),
    },
  });

interface InviteFormValues {
  readonly email: string;
  readonly role: Role;
}

const DEFAULT_INVITE_VALUES: InviteFormValues = {
  email: "",
  role: "member",
};

const AccountEmailsUnconfiguredBanner = ({
  isInstanceAdmin,
  onNavigate,
}: {
  readonly isInstanceAdmin: boolean;
  readonly onNavigate?: () => void;
}) => (
  <Banner
    description={
      isInstanceAdmin ? (
        <>
          <Link
            className="font-medium underline"
            href="/instance"
            onClick={
              onNavigate
                ? (event) => {
                    if (
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey &&
                      event.button === 0
                    ) {
                      onNavigate();
                    }
                  }
                : undefined
            }
          >
            Configure account emails
          </Link>{" "}
          in Instance settings before sending or resending invitations.
        </>
      ) : (
        "Ask an instance administrator to configure Account emails before sending or resending invitations."
      )
    }
    icon={<WarningIcon />}
    title="Account emails aren’t configured, so invitation emails can’t be delivered yet"
    variant="alert"
  />
);

const InviteMemberDialog = ({
  accountEmailsUnconfigured,
  finalFocus,
  isInstanceAdmin,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly accountEmailsUnconfigured: boolean;
  readonly isInstanceAdmin: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly organization: Organization;
}) => {
  const create = useCreateInvitation(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const noFocus = useRef<HTMLElement | null>(null);
  const [leavingToInstance, setLeavingToInstance] = useState(false);

  const form = useForm({
    defaultValues: DEFAULT_INVITE_VALUES,
    onSubmit: ({ value }) => {
      if (accountEmailsUnconfigured || create.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(InviteFormSchema)(value);
      create.mutate(decoded, {
        onSuccess: (created) => {
          toasts.add({ title: `Invited ${created.email}` });
          onOpenChange(false);
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(InviteFormSchema) },
  });

  const description = accountEmailsUnconfigured
    ? `Invitation emails for ${organization.name} can’t be sent until Account emails are configured.`
    : `Invite someone by email to join ${sentenceEnd(organization.name)} Invitations expire in 7 days.`;

  return (
    <ActionDialog
      actionLabel={accountEmailsUnconfigured ? undefined : "Send invitation"}
      busy={create.isPending}
      description={description}
      dismissLabel={accountEmailsUnconfigured ? "Close" : "Cancel"}
      finalFocus={leavingToInstance ? noFocus : finalFocus}
      formId={accountEmailsUnconfigured ? undefined : formId}
      initialFocus={emailRef}
      onExited={() => {
        setLeavingToInstance(false);
        onExited();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title="Invite member"
    >
      {accountEmailsUnconfigured ? (
        <AccountEmailsUnconfiguredBanner
          isInstanceAdmin={isInstanceAdmin}
          onNavigate={() => {
            setLeavingToInstance(true);
            onOpenChange(false);
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>("#main")
                ?.focus({ preventScroll: true })
            );
          }}
        />
      ) : (
        <form
          className="flex flex-col gap-4"
          id={formId}
          noValidate
          onSubmit={(event) => submitForm(event, form)}
        >
          <form.Field name="email">
            {(field) => (
              <FormField
                autoComplete="email"
                field={field}
                label="Email address"
                placeholder="teammate@example.com"
                ref={emailRef}
                required
                type="email"
              />
            )}
          </form.Field>
          <form.Field name="role">
            {(field) => (
              <div className="flex flex-col gap-1.5">
                <span
                  aria-hidden="true"
                  className="text-sm font-medium text-kumo-strong"
                >
                  Role
                </span>
                <CardRadioGroup
                  onValueChange={(value) =>
                    field.handleChange(
                      Schema.decodeUnknownSync(RoleSchema)(value)
                    )
                  }
                  value={field.state.value}
                >
                  <Radio.Legend className="sr-only">Role</Radio.Legend>
                  <Radio.Item
                    description="Can view and work with contacts, lists, and campaigns."
                    label="Member"
                    value="member"
                  />
                  <Radio.Item
                    description="Can also manage provider connections, sending domains, API keys, postal address, and tracking domain."
                    label="Admin"
                    value="admin"
                  />
                  <Radio.Item
                    description="Full access including members, security log, and deleting the organization."
                    label="Owner"
                    value="owner"
                  />
                </CardRadioGroup>
              </div>
            )}
          </form.Field>
          <RecentSignInDisclosure action="Sending an invitation" />
          {create.isError ? (
            <ActionErrorBanner
              error={create.error}
              message={memberErrorMessage(
                create.error,
                "Mailquilt couldn’t send that invitation. Check your connection, then try again."
              )}
            />
          ) : null}
        </form>
      )}
    </ActionDialog>
  );
};

const memberLabel = (member: Member) => member.name ?? member.email;

const RemoveMemberDialog = ({
  finalFocus,
  isSelf,
  member,
  onExited,
  onOpenChange,
  onRemoved,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly onRemoved?: () => void;
  readonly member: Member | null;
  readonly isSelf: boolean;
  readonly organization: Organization;
}) => {
  const remove = useRemoveMember(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const description = (() => {
    if (!member) {
      return "";
    }

    if (isSelf) {
      return `You will lose access to ${organization.name} immediately.`;
    }

    const subject =
      member.name === null ? member.email : `${member.name} (${member.email})`;

    return `${subject} will lose access to ${organization.name} immediately.`;
  })();

  return (
    <ActionDialog
      actionLabel={isSelf ? "Leave organization" : "Remove member"}
      busy={remove.isPending}
      description={description}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={isSelf ? "Leave organization" : "Remove member"}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!member || remove.isPending) {
            return;
          }

          remove.mutate(member.id, {
            onSuccess: () => {
              onRemoved?.();
              toasts.add({
                title: isSelf
                  ? `Left ${organization.name}`
                  : `Removed ${memberLabel(member)}`,
              });
              onOpenChange(false);
            },
          });
        }}
      >
        <RecentSignInDisclosure
          action={isSelf ? "Leaving an organization" : "Removing a member"}
        />
        {remove.isError ? (
          <ActionErrorBanner
            error={remove.error}
            message={memberErrorMessage(
              remove.error,
              "Mailquilt couldn’t remove this member. Check your connection, then try again."
            )}
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const PendingInvitationsSection = ({
  accountEmailsUnconfigured,
  organization,
}: {
  readonly accountEmailsUnconfigured: boolean;
  readonly organization: Organization;
}) => {
  const toasts = useConfirmationToast();

  const invitationProblem = useProblemToast(
    `pending-invitations-action-${organization.id}`,
    organization.id
  );

  const invitationsQuery = useInvitations(organization.id, true);
  const revokeInvitation = useRevokeInvitation(organization.id);
  const resendInvitation = useResendInvitation(organization.id);
  const t = useT("settings");
  const headingRef = useRef<HTMLHeadingElement>(null);

  const invitations = invitationsQuery.data ?? [];
  const mutationError = revokeInvitation.error ?? resendInvitation.error;
  const mutatingAny = resendInvitation.isPending || revokeInvitation.isPending;

  const content = (() => {
    if (loadingFirstTime(invitationsQuery)) {
      return <TabLoading label={t("membersPendingLoading")} />;
    }

    if (
      failedWithoutRealData(invitationsQuery) ||
      invitationsQuery.data === undefined
    ) {
      return (
        <TableRegion label={t("membersPendingHeading")}>
          <LoadFailed
            onRetry={() => {
              void invitationsQuery.refetch();
            }}
            retrying={invitationsQuery.isFetching}
            title={t("membersPendingLoadFailed")}
          />
        </TableRegion>
      );
    }

    if (invitations.length === 0) {
      return (
        <TableRegion label={t("membersPendingHeading")}>
          <EmptyState
            description={t("membersPendingEmptyDescription")}
            title={t("membersPendingEmptyTitle")}
          />
        </TableRegion>
      );
    }

    return (
      <LayerCard className="overflow-hidden">
        <div className="divide-y divide-kumo-hairline">
          {invitations.map((invitation) => {
            const revoking =
              revokeInvitation.isPending &&
              revokeInvitation.variables === invitation.id;

            const resending =
              resendInvitation.isPending &&
              resendInvitation.variables === invitation.id;

            return (
              <div
                className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                key={invitation.id}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium wrap-anywhere text-kumo-strong">
                    {invitation.email}
                  </span>
                  <span className="text-xs break-words text-kumo-subtle">
                    Invited as {ROLE_LABELS[invitation.role]}, expires{" "}
                    {formatDate(invitation.expiresAt)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <BusyButton
                    aria-disabled={
                      (!accountEmailsUnconfigured &&
                        mutatingAny &&
                        !resending) ||
                      undefined
                    }
                    aria-label={
                      resending
                        ? `Resending invitation to ${invitation.email}`
                        : `Resend invitation to ${invitation.email}`
                    }
                    busy={resending}
                    busyLabel="Resending…"
                    className="max-sm:h-9 max-sm:px-3"
                    disabled={accountEmailsUnconfigured}
                    onClick={() => {
                      if (!accountEmailsUnconfigured && !mutatingAny) {
                        invitationProblem.clear();
                        revokeInvitation.reset();
                        resendInvitation.mutate(invitation.id, {
                          onError: (error) => {
                            if (!isApiErrorTag(error, "RecentSignInRequired")) {
                              invitationProblem.show({
                                title: memberErrorMessage(
                                  error,
                                  "Mailquilt couldn’t update that invitation. Check your connection, then try again."
                                ),
                              });
                            }
                          },
                          onSuccess: () => {
                            invitationProblem.clear();
                            toasts.add({
                              description:
                                "The previous invitation link is no longer valid.",
                              title: `Resent invitation to ${invitation.email}`,
                            });
                          },
                        });
                      }
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Resend
                  </BusyButton>
                  <BusyButton
                    aria-disabled={(mutatingAny && !revoking) || undefined}
                    aria-label={
                      revoking
                        ? `Revoking invitation for ${invitation.email}`
                        : `Revoke invite for ${invitation.email}`
                    }
                    busy={revoking}
                    busyLabel="Revoking…"
                    className="max-sm:h-9 max-sm:px-3"
                    onClick={() => {
                      if (!mutatingAny) {
                        invitationProblem.clear();
                        resendInvitation.reset();
                        revokeInvitation.mutate(invitation.id, {
                          onError: (error) => {
                            if (!isApiErrorTag(error, "RecentSignInRequired")) {
                              invitationProblem.show({
                                title: memberErrorMessage(
                                  error,
                                  "Mailquilt couldn’t update that invitation. Check your connection, then try again."
                                ),
                              });
                            }
                          },
                          onSuccess: () => {
                            invitationProblem.clear();
                            headingRef.current?.focus();
                            toasts.add({
                              title: `Revoked invitation to ${invitation.email}`,
                            });
                          },
                        });
                      }
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Revoke invite
                  </BusyButton>
                </div>
              </div>
            );
          })}
        </div>
      </LayerCard>
    );
  })();

  const invitationsLoaded =
    !loadingFirstTime(invitationsQuery) &&
    !failedWithoutRealData(invitationsQuery) &&
    invitationsQuery.data !== undefined;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2
          className="text-sm font-semibold text-kumo-strong"
          ref={headingRef}
          tabIndex={-1}
        >
          {invitationsLoaded
            ? `Pending invitations (${invitations.length})`
            : "Pending invitations"}
        </h2>
        {invitationsLoaded && invitations.length > 0 ? (
          <p className="text-xs text-kumo-subtle">
            Resending sends a new 7-day link and invalidates the previous link.
          </p>
        ) : null}
      </div>
      {mutationError && isApiErrorTag(mutationError, "RecentSignInRequired") ? (
        <RecentSignInErrorBanner
          message={memberErrorMessage(
            mutationError,
            "Mailquilt couldn’t update that invitation. Check your connection, then try again."
          )}
        />
      ) : null}
      {content}
    </div>
  );
};

const ConfirmSelfDemotionDialog = ({
  busy,
  error,
  finalFocus,
  onConfirm,
  onExited,
  onOpenChange,
  open,
  organization,
  targetRole,
}: {
  readonly busy: boolean;
  readonly error: Error | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onConfirm: () => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly targetRole: "admin" | "member" | null;
}) => {
  const formId = useId();
  const roleLabel = targetRole === null ? "" : ROLE_LABELS[targetRole];

  return (
    <ActionDialog
      actionLabel={targetRole === null ? "Confirm" : `Change to ${roleLabel}`}
      busy={busy}
      description={
        targetRole === null
          ? ""
          : `Changing your role from Owner to ${roleLabel} removes owner privileges in ${organization.name}. You will no longer be able to manage members, invitations, billing checkout, the security log, or delete the organization. Another owner would need to restore your access.`
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Step down from owner?"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!busy && targetRole !== null) {
            onConfirm();
          }
        }}
      >
        <RecentSignInDisclosure action="Changing your role" />
        {error ? (
          <ActionErrorBanner
            error={error}
            message={memberErrorMessage(
              error,
              "Mailquilt couldn’t update your role. Check your connection, then try again."
            )}
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const MembersListCard = ({
  accountEmail,
  isOwner,
  members,
  onOpenRemove,
  onSelectRole,
  rolePending,
  selfRoleTriggerRef,
}: {
  readonly accountEmail: string;
  readonly isOwner: boolean;
  readonly members: readonly Member[];
  readonly onOpenRemove: (member: Member, trigger: HTMLElement) => void;
  readonly onSelectRole: (
    member: Member,
    displayName: string,
    isSelf: boolean,
    role: Role
  ) => void;
  readonly rolePending: boolean;
  readonly selfRoleTriggerRef: React.RefObject<HTMLElement | null>;
}) => (
  <LayerCard className="overflow-hidden">
    <div className="divide-y divide-kumo-hairline">
      {members.map((member) => {
        const displayName = memberLabel(member);

        const isSelf =
          member.email.toLowerCase() === accountEmail.toLowerCase();

        return (
          <div
            className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            key={member.id}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium wrap-anywhere text-kumo-strong">
                {displayName}{" "}
                {isSelf ? (
                  <span className="text-xs font-normal text-kumo-subtle">
                    (you)
                  </span>
                ) : null}
              </span>
              {member.name === null ? null : (
                <span className="text-xs wrap-anywhere text-kumo-subtle">
                  {member.email}
                </span>
              )}
            </div>
            <div
              className="flex items-center gap-2"
              ref={
                isSelf
                  ? (node) => {
                      selfRoleTriggerRef.current =
                        node?.querySelector<HTMLElement>("button") ?? null;
                    }
                  : undefined
              }
            >
              {isOwner ? (
                <LabeledSelect
                  aria-busy={rolePending}
                  aria-label={`Role for ${displayName}`}
                  className="w-24 max-sm:h-9 max-sm:w-32 max-sm:px-3"
                  items={ROLE_LABELS}
                  onValueChange={(value) => {
                    if (rolePending || value === null) {
                      return;
                    }

                    onSelectRole(
                      member,
                      displayName,
                      isSelf,
                      Schema.decodeUnknownSync(RoleSchema)(value)
                    );
                  }}
                  size="sm"
                  value={member.role}
                >
                  <LabeledSelect.Option value="owner">
                    Owner
                  </LabeledSelect.Option>
                  <LabeledSelect.Option value="admin">
                    Admin
                  </LabeledSelect.Option>
                  <LabeledSelect.Option value="member">
                    Member
                  </LabeledSelect.Option>
                </LabeledSelect>
              ) : (
                <SquareChip>{ROLE_LABELS[member.role]}</SquareChip>
              )}
              {isOwner ? (
                <Button
                  aria-label={isSelf ? "Leave" : `Remove ${displayName}`}
                  className="max-sm:h-9 max-sm:px-3 sm:min-w-17 sm:justify-center"
                  onClick={(event) => onOpenRemove(member, event.currentTarget)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {isSelf ? "Leave" : "Remove"}
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  </LayerCard>
);

const isSelfMember = (member: Member | null, accountEmail: string) =>
  member !== null && member.email.toLowerCase() === accountEmail.toLowerCase();

const shouldShowInlineRoleRecentSignIn = (
  isError: boolean,
  dialogOpen: boolean,
  error: Error | null
): error is Error =>
  isError &&
  !dialogOpen &&
  error !== null &&
  isApiErrorTag(error, "RecentSignInRequired");

const membersTabInitialContent = ({
  isLoading,
  loadingLabel,
  loadFailedTitle,
  membersFailed,
  onRetry,
  regionLabel,
  retrying,
  statusFailed,
}: {
  readonly isLoading: boolean;
  readonly loadingLabel: string;
  readonly loadFailedTitle: string;
  readonly membersFailed: boolean;
  readonly onRetry: () => void;
  readonly regionLabel: string;
  readonly retrying: boolean;
  readonly statusFailed: boolean;
}) => {
  if (isLoading) {
    return <TabLoading label={loadingLabel} />;
  }

  if (membersFailed || statusFailed) {
    return (
      <div className="mt-8">
        <TableRegion label={regionLabel}>
          <LoadFailed
            onRetry={onRetry}
            retrying={retrying}
            title={loadFailedTitle}
          />
        </TableRegion>
      </div>
    );
  }

  return null;
};

/** Members & pending invitations tab (#34). */
export const MembersTab = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const account = useAccount();
  const navigate = useNavigate();
  const instanceStatus = useInstanceStatus();
  const toasts = useConfirmationToast();
  const t = useT("settings");

  const roleProblem = useProblemToast(
    `member-role-action-${organization.id}`,
    organization.id
  );

  const isOwner = organization.role === "owner";

  const accountEmailsUnconfigured =
    instanceStatus.data?.magicLinkEnabled === false;

  const membersQuery = useMembers(organization.id);
  const updateRole = useUpdateMemberRole(organization.id);

  const [memberToRemove, setMemberToRemove] = useState<Member | null>(null);

  const [pendingDemotion, setPendingDemotion] = useState<{
    readonly displayName: string;
    readonly member: Member;
    readonly role: "admin" | "member";
  } | null>(null);

  const inviteDialog = useDialog();
  const removeDialog = useDialog();
  const demotionDialog = useDialog();
  const inviteButtonRef = useRef<HTMLButtonElement>(null);
  const removeTriggerRef = useRef<HTMLElement | null>(null);
  const selfRoleTriggerRef = useRef<HTMLElement | null>(null);
  const demotionFinalFocusRef = useRef<HTMLElement | null>(null);
  const noFocusRef = useRef<HTMLElement | null>(null);
  const membersHeadingRef = useRef<HTMLHeadingElement>(null);

  const members = membersQuery.data ?? [];

  const membersFailed =
    failedWithoutRealData(membersQuery) || membersQuery.data === undefined;

  const statusFailed =
    isOwner &&
    (failedWithoutRealData(instanceStatus) ||
      instanceStatus.data === undefined);

  const handleSelectRole = (
    member: Member,
    displayName: string,
    isSelf: boolean,
    role: Role
  ) => {
    if (role === member.role) {
      return;
    }

    if (isSelf && member.role === "owner" && role !== "owner") {
      roleProblem.clear();
      updateRole.reset();
      demotionFinalFocusRef.current = selfRoleTriggerRef.current;
      setPendingDemotion({ displayName, member, role });
      demotionDialog.setOpen(true);

      return;
    }

    roleProblem.clear();
    updateRole.mutate(
      { memberId: member.id, role },
      {
        onError: (error) => {
          if (!isApiErrorTag(error, "RecentSignInRequired")) {
            roleProblem.show({
              title: memberErrorMessage(
                error,
                "Mailquilt couldn’t update that role. Check your connection, then try again."
              ),
            });
          }
        },
        onSuccess: () => {
          roleProblem.clear();
          toasts.add({
            title: `Changed ${displayName} to ${ROLE_LABELS[role]}`,
          });
        },
      }
    );
  };

  const handleRemoved = () => {
    if (isSelfMember(memberToRemove, account.email)) {
      removeTriggerRef.current = noFocusRef.current;
      void navigate({ replace: true, to: "/" });
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("#main")?.focus({
          preventScroll: true,
        })
      );

      return;
    }

    removeTriggerRef.current = inviteButtonRef.current;
  };

  const handleConfirmDemotion = () => {
    if (pendingDemotion === null || updateRole.isPending) {
      return;
    }

    const { displayName, member, role } = pendingDemotion;

    updateRole.mutate(
      { memberId: member.id, role },
      {
        onSuccess: () => {
          demotionFinalFocusRef.current = membersHeadingRef.current;
          demotionDialog.setOpen(false);
          toasts.add({
            title: `Changed ${displayName} to ${ROLE_LABELS[role]}`,
          });
        },
      }
    );
  };

  const gateContent = membersTabInitialContent({
    isLoading:
      loadingFirstTime(membersQuery) ||
      (isOwner && loadingFirstTime(instanceStatus)),
    loadFailedTitle: t("membersLoadFailed"),
    loadingLabel: t("membersLoading"),
    membersFailed,
    onRetry: () => {
      if (membersFailed) {
        void membersQuery.refetch();
      }

      if (statusFailed) {
        void instanceStatus.refetch();
      }
    },
    regionLabel: t("orgTabMembers"),
    retrying: membersQuery.isFetching || (isOwner && instanceStatus.isFetching),
    statusFailed,
  });

  const content = gateContent ?? (
    <div className="flex flex-col gap-8">
      {isOwner && accountEmailsUnconfigured ? (
        <AccountEmailsUnconfiguredBanner
          isInstanceAdmin={account.instanceAdmin}
        />
      ) : null}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="text-sm font-semibold text-kumo-strong"
            ref={membersHeadingRef}
            tabIndex={-1}
          >
            {t("membersActiveHeading", { count: members.length })}
          </h2>
          {isOwner ? (
            <Button
              onClick={() => inviteDialog.setOpen(true)}
              ref={inviteButtonRef}
              type="button"
              variant="primary"
            >
              {t("membersInviteAction")}
            </Button>
          ) : null}
        </div>
        {shouldShowInlineRoleRecentSignIn(
          updateRole.isError,
          demotionDialog.open,
          updateRole.error
        ) ? (
          <RecentSignInErrorBanner
            message={memberErrorMessage(
              updateRole.error,
              "Mailquilt couldn’t update that role. Check your connection, then try again."
            )}
          />
        ) : null}
        <MembersListCard
          accountEmail={account.email}
          isOwner={isOwner}
          members={members}
          onOpenRemove={(member, trigger) => {
            removeTriggerRef.current = trigger;
            setMemberToRemove(member);
            removeDialog.setOpen(true);
          }}
          onSelectRole={handleSelectRole}
          rolePending={updateRole.isPending}
          selfRoleTriggerRef={selfRoleTriggerRef}
        />
      </div>

      {isOwner ? (
        <PendingInvitationsSection
          accountEmailsUnconfigured={accountEmailsUnconfigured}
          organization={organization}
        />
      ) : null}
    </div>
  );

  return (
    <>
      {content}
      <InviteMemberDialog
        accountEmailsUnconfigured={accountEmailsUnconfigured}
        finalFocus={inviteButtonRef}
        isInstanceAdmin={account.instanceAdmin}
        key={inviteDialog.key}
        onExited={inviteDialog.handleExited}
        onOpenChange={inviteDialog.handleOpenChange}
        open={inviteDialog.open}
        organization={organization}
      />
      <RemoveMemberDialog
        finalFocus={removeTriggerRef}
        isSelf={isSelfMember(memberToRemove, account.email)}
        key={removeDialog.key}
        member={memberToRemove}
        onExited={() => {
          setMemberToRemove(null);
          removeDialog.handleExited();
        }}
        onOpenChange={removeDialog.handleOpenChange}
        onRemoved={handleRemoved}
        open={removeDialog.open}
        organization={organization}
      />
      <ConfirmSelfDemotionDialog
        busy={updateRole.isPending}
        error={updateRole.isError ? updateRole.error : null}
        finalFocus={demotionFinalFocusRef}
        key={demotionDialog.key}
        onConfirm={handleConfirmDemotion}
        onExited={() => {
          setPendingDemotion(null);
          demotionDialog.handleExited();
        }}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && updateRole.isError) {
            updateRole.reset();
          }

          demotionDialog.handleOpenChange(nextOpen);
        }}
        open={demotionDialog.open}
        organization={organization}
        targetRole={pendingDemotion?.role ?? null}
      />
    </>
  );
};

const CreateApiKeyDialog = ({
  finalFocus,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly organization: Organization;
  readonly onCreated: (token: string, name: string) => void;
}) => {
  const create = useCreateApiKey(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameRef = useRef<HTMLInputElement>(null);

  const [selectedScopes, setSelectedScopes] = useState<readonly ApiKeyScope[]>([
    "contacts:read",
  ]);

  const [scopeError, setScopeError] = useState<string | null>(null);

  const form = useForm({
    defaultValues: { name: "" },
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const [first, ...rest] = selectedScopes;

      if (!first) {
        setScopeError("Choose at least one scope for this API key.");

        return;
      }

      const { name } = Schema.decodeSync(CreateApiKeySchema)(value);

      create.mutate(
        { name, scopes: [first, ...rest] },
        {
          onSuccess: (created) => {
            toasts.add({ title: `Created API key “${created.apiKey.name}”` });
            onCreated(created.token, created.apiKey.name);
            onOpenChange(false);
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(CreateApiKeySchema) },
  });

  const toggleScope = (scope: ApiKeyScope, checked: boolean) => {
    setScopeError(null);
    setSelectedScopes((current) => {
      if (!checked) {
        return current.filter((item) => item !== scope);
      }

      return current.includes(scope) ? current : [...current, scope];
    });
  };

  return (
    <ActionDialog
      actionLabel="Create API key"
      busy={create.isPending}
      description="Scoped bearer tokens (600 req/min) for calling the Mailquilt API. The full token is shown only once."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Create API key"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field name="name">
          {(field) => (
            <FormField
              field={field}
              label="Key name"
              placeholder="Shopify sync"
              ref={nameRef}
              required
            />
          )}
        </form.Field>
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">Scopes</legend>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              aria-hidden="true"
              className="text-base font-medium text-kumo-strong"
            >
              Scopes
            </span>
            <span className="text-xs text-kumo-subtle tabular-nums">
              {selectedScopes.length} of {API_KEY_SCOPES.length} selected
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {API_KEY_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                onClick={() => {
                  setScopeError(null);
                  setSelectedScopes([...preset.scopes]);
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <div className="flex max-h-72 flex-col gap-4 overflow-y-auto rounded-lg border border-kumo-hairline px-3.5 py-2.5">
            {API_KEY_SCOPE_GROUPS.map((group) => (
              <div className="flex flex-col gap-2" key={group.label}>
                <span className="text-xs font-semibold text-kumo-subtle">
                  {group.label}
                </span>
                <div className="grid grid-cols-1 gap-2">
                  {group.scopes.map((entry) => (
                    <div
                      className="flex items-start max-sm:min-h-10 pointer-coarse:min-h-10"
                      key={entry.scope}
                    >
                      <Checkbox
                        checked={selectedScopes.includes(entry.scope)}
                        label={
                          <span className="flex flex-col gap-0.5">
                            <span className="mq-inline-mono text-kumo-strong">
                              {entry.scope}
                            </span>
                            <span className="text-xs leading-snug font-normal text-kumo-subtle">
                              {entry.description}
                            </span>
                          </span>
                        }
                        onCheckedChange={(checked) =>
                          toggleScope(entry.scope, checked === true)
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {scopeError ? (
            <p className="text-sm text-kumo-danger" role="alert">
              {scopeError}
            </p>
          ) : null}
        </fieldset>
        <RecentSignInDisclosure action="Creating an API key" />
        {create.isError ? (
          <ActionErrorBanner
            error={create.error}
            message={apiKeyErrorMessage(create.error)}
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const RevokeApiKeyDialog = ({
  apiKey,
  finalFocus,
  onExited,
  onOpenChange,
  onRevoked,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly onRevoked?: () => void;
  readonly apiKey: ApiKey | null;
  readonly organization: Organization;
}) => {
  const revoke = useRevokeApiKey(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel="Revoke API key"
      busy={revoke.isPending}
      description={
        apiKey
          ? `Requests using “${apiKey.name}” (${apiKey.prefix}…) will immediately fail with 401.`
          : ""
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Revoke API key"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!apiKey || revoke.isPending) {
            return;
          }

          revoke.mutate(apiKey.id, {
            onSuccess: () => {
              onRevoked?.();
              toasts.add({ title: `Revoked API key “${apiKey.name}”` });
              onOpenChange(false);
            },
          });
        }}
      >
        {revoke.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={revokeApiKeyErrorMessage(revoke.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const MAX_INLINE_SCOPE_BADGES = 4;
const PREVIEW_SCOPE_BADGES = 3;

const ApiKeyScopeBadges = ({
  scopes,
}: {
  readonly scopes: readonly ApiKeyScope[];
}) => {
  const [expanded, setExpanded] = useState(false);

  if (scopes.length === API_KEY_SCOPES.length && !expanded) {
    return (
      <>
        <SquareChip className="mq-inline-mono">
          Full access ({API_KEY_SCOPES.length} scopes)
        </SquareChip>
        <button
          aria-expanded={false}
          className="inline-flex min-h-6 cursor-pointer items-center rounded-sm px-1.5 py-0.5 text-xs font-medium text-kumo-subtle underline decoration-kumo-line underline-offset-2 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={() => setExpanded(true)}
          type="button"
        >
          Show scopes
        </button>
      </>
    );
  }

  if (scopes.length > MAX_INLINE_SCOPE_BADGES && !expanded) {
    const remaining = scopes.slice(PREVIEW_SCOPE_BADGES);

    return (
      <>
        {scopes.slice(0, PREVIEW_SCOPE_BADGES).map((scope) => (
          <SquareChip className="mq-inline-mono" key={scope}>
            {scope}
          </SquareChip>
        ))}
        <button
          aria-expanded={false}
          className="inline-flex min-h-6 cursor-pointer items-center rounded-sm px-1.5 py-0.5 text-xs font-medium text-kumo-subtle underline decoration-kumo-line underline-offset-2 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={() => setExpanded(true)}
          type="button"
        >
          +{remaining.length} more
        </button>
      </>
    );
  }

  return (
    <>
      {scopes.map((scope) => (
        <SquareChip className="mq-inline-mono" key={scope}>
          {scope}
        </SquareChip>
      ))}
      {scopes.length > MAX_INLINE_SCOPE_BADGES ? (
        <button
          aria-expanded={true}
          className="inline-flex min-h-6 cursor-pointer items-center rounded-sm px-1.5 py-0.5 text-xs font-medium text-kumo-subtle underline decoration-kumo-line underline-offset-2 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={() => setExpanded(false)}
          type="button"
        >
          Show fewer
        </button>
      ) : null}
    </>
  );
};

const ApiKeyRow = ({
  apiKey,
  onRevoke,
}: {
  readonly apiKey: ApiKey;
  readonly onRevoke?: (apiKey: ApiKey, trigger: HTMLButtonElement) => void;
}) => (
  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-sm font-medium break-words text-kumo-strong">
          {apiKey.name}
        </span>
        <span className="mq-inline-mono text-kumo-subtle">
          {apiKey.prefix}…
        </span>
        {apiKey.revokedAt === null ? null : <SquareChip>Revoked</SquareChip>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <ApiKeyScopeBadges scopes={apiKey.scopes} />
      </div>
      <span className="text-xs text-kumo-subtle">
        {apiKey.lastUsedAt
          ? `Last used ${formatDateTime(apiKey.lastUsedAt)}`
          : "Never used"}
        ,{" "}
        <span className="whitespace-nowrap">
          created {formatDate(apiKey.createdAt)}
        </span>
        {apiKey.revokedAt === null ? null : (
          <>
            ,{" "}
            <span className="whitespace-nowrap">
              revoked {formatDate(apiKey.revokedAt)}
            </span>
          </>
        )}
      </span>
    </div>
    {apiKey.revokedAt === null && onRevoke ? (
      <Button
        aria-label={`Revoke ${apiKey.name}`}
        className="max-sm:h-9 max-sm:px-3"
        onClick={(event) => onRevoke(apiKey, event.currentTarget)}
        size="sm"
        type="button"
        variant="secondary"
      >
        Revoke
      </Button>
    ) : null}
  </div>
);

/** Organization API keys tab (#37). */
export const ApiKeysTab = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const toasts = useConfirmationToast();
  const t = useT("settings");
  const keysQuery = useApiKeys(organization.id, canManage);

  const [revealed, setRevealed] = useState<{
    readonly name: string;
    readonly token: string;
  } | null>(null);

  const [copied, setCopied] = useState(false);
  const [keyToRevoke, setKeyToRevoke] = useState<ApiKey | null>(null);
  const dismissFormId = useId();
  const createDialog = useDialog();
  const revokeDialog = useDialog();
  const dismissConfirmDialog = useDialog();
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const copyKeyButtonRef = useRef<HTMLButtonElement>(null);
  const dismissButtonRef = useRef<HTMLButtonElement>(null);
  const revokeTriggerRef = useRef<HTMLElement | null>(null);
  const dismissFinalFocusRef = useRef<HTMLElement | null>(null);
  const pendingCopyFocusRef = useRef(false);

  useEffect(() => {
    if (
      !pendingCopyFocusRef.current ||
      revealed === null ||
      createDialog.open
    ) {
      return;
    }

    pendingCopyFocusRef.current = false;
    copyKeyButtonRef.current?.focus();
  }, [createDialog.open, revealed]);

  const notAllowed =
    !canManage || isApiErrorTag(keysQuery.error, "InsufficientRole");

  const keys = keysQuery.data ?? [];
  const activeKeys = keys.filter((apiKey) => apiKey.revokedAt === null);
  const revokedKeys = keys.filter((apiKey) => apiKey.revokedAt !== null);

  let content: React.ReactNode;

  if (notAllowed) {
    content = (
      <TableRegion label={t("orgTabApiKeys")}>
        <EmptyState
          description={t("apiKeysRestrictedDescription")}
          icon="slot"
          title={t("apiKeysRestrictedTitle")}
        />
      </TableRegion>
    );
  } else if (loadingFirstTime(keysQuery)) {
    content = <TabLoading label={t("apiKeysLoading")} />;
  } else if (failedWithoutRealData(keysQuery) || keysQuery.data === undefined) {
    content = (
      <TableRegion label={t("orgTabApiKeys")}>
        <LoadFailed
          onRetry={() => {
            void keysQuery.refetch();
          }}
          retrying={keysQuery.isFetching}
          title={t("apiKeysLoadFailed")}
        />
      </TableRegion>
    );
  } else {
    content = (
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-kumo-subtle">{t("apiKeysAbout")}</p>
          <Button
            onClick={() => createDialog.setOpen(true)}
            ref={createButtonRef}
            type="button"
            variant="primary"
          >
            {t("apiKeysCreateAction")}
          </Button>
        </div>

        {revealed ? (
          <section
            aria-label="New API key"
            aria-live="polite"
            className="mq-reveal flex flex-col gap-3 rounded-xl border border-kumo-line bg-kumo-elevated px-4 py-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-kumo-strong">
                Copy your new API key now. It won’t be shown again.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(revealed.token);
                      setCopied(true);
                      toasts.add({ title: "Copied API key" });
                    } catch {
                      toasts.add({
                        description: "Copy the token by hand instead.",
                        title: "Couldn’t reach the clipboard",
                      });
                    }
                  }}
                  ref={copyKeyButtonRef}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {copied ? (
                    <CheckIcon
                      aria-hidden="true"
                      className="mq-copy-mark size-3.5"
                      key="copied"
                    />
                  ) : (
                    <CopyIcon
                      aria-hidden="true"
                      className="size-3.5"
                      key="copy"
                    />
                  )}
                  {t("apiKeysCopyKeyAction")}
                </Button>
                <Button
                  onClick={() => {
                    if (copied) {
                      createButtonRef.current?.focus();
                      setRevealed(null);
                      setCopied(false);

                      return;
                    }

                    dismissFinalFocusRef.current = dismissButtonRef.current;
                    dismissConfirmDialog.setOpen(true);
                  }}
                  ref={dismissButtonRef}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {t("apiKeysDismissAction")}
                </Button>
              </div>
            </div>
            <div className="mq-inline-mono rounded-lg bg-kumo-recessed px-3.5 py-2.5 text-kumo-strong">
              {revealed.token}
            </div>
          </section>
        ) : null}

        {activeKeys.length === 0 ? (
          <TableRegion label={t("orgTabApiKeys")}>
            <EmptyState
              description={t("apiKeysEmptyDescription")}
              title={
                revokedKeys.length > 0
                  ? t("apiKeysEmptyActiveTitle")
                  : t("apiKeysEmptyTitle")
              }
            />
          </TableRegion>
        ) : (
          <LayerCard className="overflow-hidden">
            <div className="divide-y divide-kumo-hairline">
              {activeKeys.map((apiKey) => (
                <ApiKeyRow
                  apiKey={apiKey}
                  key={apiKey.id}
                  onRevoke={(target, trigger) => {
                    revokeTriggerRef.current = trigger;
                    setKeyToRevoke(target);
                    revokeDialog.setOpen(true);
                  }}
                />
              ))}
            </div>
          </LayerCard>
        )}

        {revokedKeys.length > 0 ? (
          <details className="group rounded-xl border border-kumo-hairline bg-kumo-elevated">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm font-medium text-kumo-default select-none hover:text-kumo-strong focus-visible:rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus [&::-webkit-details-marker]:hidden">
              <span>
                {t("apiKeysRevokedSummary", { count: revokedKeys.length })}
              </span>
              <CaretDownIcon
                aria-hidden="true"
                className="size-4 text-kumo-subtle transition-transform group-open:rotate-180 motion-reduce:transition-none"
              />
            </summary>
            <div className="divide-y divide-kumo-hairline border-t border-kumo-hairline bg-kumo-base">
              {revokedKeys.map((apiKey) => (
                <ApiKeyRow apiKey={apiKey} key={apiKey.id} />
              ))}
            </div>
          </details>
        ) : null}
      </div>
    );
  }

  return (
    <>
      {content}
      <CreateApiKeyDialog
        finalFocus={revealed ? copyKeyButtonRef : createButtonRef}
        key={createDialog.key}
        onCreated={(token, name) => {
          pendingCopyFocusRef.current = true;
          setCopied(false);
          setRevealed({ name, token });
        }}
        onExited={createDialog.handleExited}
        onOpenChange={createDialog.handleOpenChange}
        open={createDialog.open}
        organization={organization}
      />
      <ActionDialog
        actionLabel="Dismiss key"
        busy={false}
        description="You haven’t copied this API key yet. Once dismissed, the secret token will never be shown again."
        destructive
        dismissLabel="Go back"
        finalFocus={dismissFinalFocusRef}
        formId={dismissFormId}
        key={dismissConfirmDialog.key}
        onExited={dismissConfirmDialog.handleExited}
        onOpenChange={dismissConfirmDialog.handleOpenChange}
        open={dismissConfirmDialog.open}
        title="Dismiss without copying?"
      >
        <form
          id={dismissFormId}
          onSubmit={(event) => {
            event.preventDefault();
            dismissFinalFocusRef.current = createButtonRef.current;
            setRevealed(null);
            setCopied(false);
            dismissConfirmDialog.setOpen(false);
          }}
        />
      </ActionDialog>
      <RevokeApiKeyDialog
        apiKey={keyToRevoke}
        finalFocus={revokeTriggerRef}
        key={revokeDialog.key}
        onExited={() => {
          setKeyToRevoke(null);
          revokeDialog.handleExited();
        }}
        onOpenChange={revokeDialog.handleOpenChange}
        onRevoked={() => {
          revokeTriggerRef.current = createButtonRef.current;
        }}
        open={revokeDialog.open}
        organization={organization}
      />
    </>
  );
};

const SECURITY_EVENT_KIND_FILTER_ITEMS: Record<
  "all" | SecurityEventKind,
  string
> = {
  all: "All event types",
  api_key_created: "API key created",
  api_key_revoked: "API key revoked",
  consent_manager_secret_rotated: "Consent Manager secret rotated",
  mcp_approval_approved: "MCP approval approved",
  mcp_approval_rejected: "MCP approval rejected",
  mcp_grant_created: "MCP client authorized",
  mcp_grant_revoked: "MCP client revoked",
  contacts_exported: "Contacts exported",
  incoming_webhook_created: "Incoming webhook created",
  incoming_webhook_deleted: "Incoming webhook deleted",
  incoming_webhook_secret_rotated: "Webhook secret rotated",
  invitation_revoked: "Invitation revoked",
  member_invited: "Member invited",
  member_removed: "Member removed",
  member_role_changed: "Member role changed",
  organization_deleted: "Organization deleted",
  organization_suspended: "Organization suspended",
  organization_two_factor_required_disabled: "Two-factor requirement disabled",
  organization_two_factor_required_enabled: "Two-factor requirement enabled",
  organization_transfer_cancelled: "Ownership transfer cancelled",
  organization_transfer_completed: "Ownership transfer completed",
  organization_transfer_initiated: "Ownership transfer requested",
  organization_unsuspended: "Organization unsuspended",
  provider_connection_created: "Provider added",
  provider_connection_default_changed: "Default provider changed",
  provider_connection_deleted: "Provider deleted",
  provider_connection_updated: "Provider updated",
  sending_domain_dns_published: "Sending domain DNS published",
  sign_in: "Sign-in",
  sign_in_failed: "Failed sign-in",
  tracking_domain_dns_published: "Tracking domain DNS published",
  two_factor_backup_codes_generated: "Backup codes generated",
  two_factor_disabled: "Two-factor disabled",
  two_factor_enabled: "Two-factor enabled",
};

const SECURITY_EVENT_KIND_OPTIONS: readonly ("all" | SecurityEventKind)[] = [
  "all",
  ...SecurityEventKindSchema.literals,
];

const isSecurityEventKindFilter = (
  value: unknown
): value is "all" | SecurityEventKind =>
  typeof value === "string" &&
  SECURITY_EVENT_KIND_OPTIONS.some((option) => option === value);

/** Security event log tab (#35, DPDPA Rule 6 retention). */
export const SecurityLogTab = ({
  filter,
  onKindChange,
  onPage,
  organization,
}: {
  readonly organization: Organization;
  readonly filter: SecurityEventsFilter;
  readonly onKindChange?: (kind: SecurityEventKind | undefined) => void;
  readonly onPage: (cursor: PageCursor<SecurityEventId>) => void;
}) => {
  const isOwner = hasRole(organization.role, "owner");
  const statusQuery = useInstanceStatus();
  const t = useT("settings");

  const retentionDays =
    statusQuery.data?.securityLogRetentionDays ??
    DEFAULT_SECURITY_LOG_RETENTION_DAYS;

  const eventsQuery = useSecurityEvents(organization.id, filter, isOwner);
  const filterTriggerRef = useRef<HTMLElement | null>(null);

  const notOwner =
    !isOwner || isApiErrorTag(eventsQuery.error, "InsufficientRole");

  if (notOwner) {
    return (
      <TableRegion label={t("securityLogTitle")}>
        <EmptyState
          description={t("securityLogRestrictedDescription", {
            days: retentionDays,
          })}
          icon="slot"
          title={t("securityLogRestrictedTitle")}
        />
      </TableRegion>
    );
  }

  if (loadingFirstTime(eventsQuery)) {
    return <TabLoading label={t("securityLogLoading")} />;
  }

  if (failedWithoutRealData(eventsQuery) || eventsQuery.data === undefined) {
    return (
      <TableRegion label={t("securityLogTitle")}>
        <LoadFailed
          onRetry={() => {
            void eventsQuery.refetch();
          }}
          retrying={eventsQuery.isFetching}
          title={t("securityLogLoadFailed")}
        />
      </TableRegion>
    );
  }

  const page = eventsQuery.data;
  const activeKind: "all" | SecurityEventKind = filter.kind ?? "all";

  const filterBar = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-kumo-subtle">
        Append-only {retentionDays}-day audit trail of sensitive actions in{" "}
        {sentenceEnd(organization.name)}
      </p>
      {onKindChange ? (
        <div
          className="w-full shrink-0 sm:w-60"
          ref={(node) => {
            filterTriggerRef.current =
              node?.querySelector<HTMLElement>("button") ?? null;
          }}
        >
          <LabeledSelect
            aria-label={t("securityLogFilterLabel")}
            className="w-full"
            items={SECURITY_EVENT_KIND_FILTER_ITEMS}
            onValueChange={(next) => {
              if (!isSecurityEventKindFilter(next)) {
                return;
              }

              onKindChange(next === "all" ? undefined : next);
            }}
            value={activeKind}
          >
            {SECURITY_EVENT_KIND_OPTIONS.map((option) => (
              <LabeledSelect.Option key={option} value={option}>
                {SECURITY_EVENT_KIND_FILTER_ITEMS[option]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
      ) : null}
    </div>
  );

  if (!page || page.events.length === 0) {
    if (filter.kind !== undefined) {
      return (
        <div className="flex flex-col gap-4">
          {filterBar}
          <TableRegion label={t("securityLogTitle")}>
            <EmptyState
              actions={
                onKindChange ? (
                  <Button
                    onClick={() => {
                      filterTriggerRef.current?.focus();
                      onKindChange(undefined);
                    }}
                    type="button"
                    variant="secondary"
                  >
                    {t("securityLogClearFilter")}
                  </Button>
                ) : undefined
              }
              description={`No events of this type were recorded in the last ${retentionDays} days.`}
              title={t("securityLogNoMatchesTitle")}
            />
          </TableRegion>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-4">
        {onKindChange ? filterBar : null}
        <TableRegion label={t("securityLogTitle")}>
          <EmptyState
            description={`Sensitive actions in this organization appear here and are retained for ${retentionDays} days.`}
            title={t("securityLogEmptyTitle")}
          />
        </TableRegion>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {filterBar}
      <TableRegion
        bordered
        busy={eventsQuery.isFetching && !eventsQuery.isPending}
        footer={
          page.previous !== null || page.next !== null ? (
            <CursorPager
              label="Pages of security events"
              loading={eventsQuery.isFetching}
              next={page.next}
              onPage={onPage}
              previous={page.previous}
              shown={page.events.length}
              start={page.start}
              total={page.total}
              totalCapped={page.totalCapped}
            />
          ) : undefined
        }
        label={t("securityLogTitle")}
      >
        <div className="divide-y divide-kumo-hairline">
          {page.events.map((event) => (
            <div
              className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm"
              key={event.id}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium break-words text-kumo-strong">
                  {event.summary}
                </span>
                <span className="text-xs break-words text-kumo-subtle">
                  {[event.actorEmail ?? "System", event.ipAddress]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </div>
              <span className="text-xs text-kumo-subtle tabular-nums">
                {formatDateTime(event.occurredAt)}
              </span>
            </div>
          ))}
        </div>
      </TableRegion>
    </div>
  );
};
