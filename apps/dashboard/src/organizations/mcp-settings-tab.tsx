import { Banner, Button, ClipboardText, Input } from "@cloudflare/kumo";
import { hasRole, PlanVolumeLimitReached } from "@repo/domain";
import type {
  McpApprovalRequest,
  McpApprovalRequestId,
  McpOAuthGrant,
  Organization,
} from "@repo/domain";
import { DateTime } from "effect";
import { useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { CheckIcon, WarningCircleIcon, XIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useApproveMcpApproval,
  useMcpApprovals,
  useMcpGrants,
  useRejectMcpApproval,
  useRevokeMcpGrant,
} from "./mcp-api.ts";

const formatTimestamp = (value: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(value));

const approvalActionTitle = (approval: McpApprovalRequest) => {
  if (approval.actionType === "campaign_start") {
    return "Start bulk campaign";
  }

  if (approval.actionType === "campaign_schedule") {
    return "Schedule bulk campaign";
  }

  return "Activate live automation";
};

const approvalTargetName = (approval: McpApprovalRequest) => {
  if (approval.payload.kind === "automation_activate") {
    return approval.payload.automationName;
  }

  return approval.payload.campaignName;
};

const approvalDetailSummary = (approval: McpApprovalRequest) => {
  if (approval.payload.kind === "campaign_start") {
    return `${approval.payload.recipientCount.toLocaleString()} recipients, from ${approval.payload.fromEmail}`;
  }

  if (approval.payload.kind === "campaign_schedule") {
    return `${approval.payload.recipientCount.toLocaleString()} recipients, scheduled ${formatTimestamp(approval.payload.sendAt)} (${approval.payload.timeZone})`;
  }

  return `${approval.payload.stepCount} step${approval.payload.stepCount === 1 ? "" : "s"}, ${approval.payload.triggerSummary}`;
};

const approvalTone = (status: McpApprovalRequest["status"]) => {
  if (status === "pending") {
    return "accent" as const;
  }

  if (status === "approved") {
    return "ink" as const;
  }

  return "grey" as const;
};

const approvalStatusLabel = (status: McpApprovalRequest["status"]) => {
  if (status === "pending") {
    return "Pending review";
  }

  if (status === "approved") {
    return "Approved";
  }

  if (status === "rejected") {
    return "Rejected";
  }

  return "Expired";
};

const decisionErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t complete that action. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "This organization is currently read-only due to billing status.",
      McpApprovalAlreadyDecided:
        "This approval request has already been decided.",
      McpApprovalExpired:
        "This approval request expired before it was reviewed.",
      McpApprovalTargetModified:
        "This campaign or automation changed after the approval request was created. Reject this request or ask the client to submit a new one.",
      NoSubscribedContacts:
        "This campaign has no subscribed, non-suppressed recipients.",
      OrganizationSuspended:
        "This organization is suspended and cannot start campaigns or activate automations.",
      PlanVolumeLimitReached: (err) =>
        err instanceof PlanVolumeLimitReached
          ? planVolumeLimitMessage(err)
          : "Your monthly send cap has been reached. Review Billing to upgrade or add capacity.",
      PostalAddressRequired:
        "Add a postal address in General settings before starting a campaign.",
      ScheduleInPast:
        "The requested send time is already in the past. Reject this request or ask the client for a new time.",
      SendingDomainNotReady:
        "The campaign’s sending domain failed its live DKIM/DMARC check.",
      SendingDomainRequired:
        "Add and verify the campaign’s From domain before starting.",
    },
  });

const McpRestrictedEmptyState = () => (
  <TableRegion label="MCP and agents">
    <EmptyState
      description="Only organization owners and admins can view or manage MCP clients and approval requests."
      icon="slot"
      title="MCP and agents are restricted"
    />
  </TableRegion>
);

const isMcpAccessRestricted = (
  canManage: boolean,
  approvalsError: Error | null,
  grantsError: Error | null
) =>
  !canManage ||
  isApiErrorTag(approvalsError, "InsufficientRole") ||
  isApiErrorTag(grantsError, "InsufficientRole");

export const McpSettingsTab = ({
  highlightedApprovalId,
  organization,
}: {
  readonly highlightedApprovalId?: McpApprovalRequestId | undefined;
  readonly organization: Organization;
}) => {
  const t = useT("settings");
  const canManage = hasRole(organization.role, "admin");
  const approvals = useMcpApprovals(organization.id, canManage);
  const grants = useMcpGrants(organization.id, canManage);
  const approveMutation = useApproveMcpApproval(organization.id);
  const rejectMutation = useRejectMcpApproval(organization.id);
  const revokeMutation = useRevokeMcpGrant(organization.id);
  const toasts = useConfirmationToast();

  const approveDialog = useDialog();
  const rejectDialog = useDialog();
  const revokeDialog = useDialog();

  const approveFormId = useId();
  const approveNoteId = useId();
  const rejectFormId = useId();
  const rejectNoteId = useId();
  const revokeFormId = useId();

  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const approvalsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const grantsHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const [selectedApproval, setSelectedApproval] =
    useState<McpApprovalRequest | null>(null);

  const [selectedGrant, setSelectedGrant] = useState<McpOAuthGrant | null>(
    null
  );

  const [decisionNote, setDecisionNote] = useState("");

  const mcpEndpointUrl =
    globalThis.location === undefined
      ? "https://mailquilt.app/mcp"
      : `${globalThis.location.origin}/mcp`;

  if (isMcpAccessRestricted(canManage, approvals.error, grants.error)) {
    return <McpRestrictedEmptyState />;
  }

  if (loadingFirstTime(approvals) || loadingFirstTime(grants)) {
    return (
      <SettingsSection
        about="Agents with mcp:write can prepare drafts and run diagnostics, but bulk campaign sends and live automation activations always wait for an owner or admin to review and approve here."
        title="Pending human approvals"
      >
        <div className="flex justify-center py-6">
          <output className="inline-flex items-center justify-center">
            <PatchLoader />
            <span className="sr-only">Loading MCP access and approvals</span>
          </output>
        </div>
      </SettingsSection>
    );
  }

  const allApprovals = approvals.data ?? [];

  const pendingApprovals = allApprovals.filter(
    (item) => item.status === "pending"
  );

  const historyApprovals = allApprovals.filter(
    (item) => item.status !== "pending"
  );

  const allGrants = grants.data ?? [];

  const handleConfirmApprove = () => {
    if (selectedApproval === null || approveMutation.isPending) {
      return;
    }

    approveMutation.mutate(
      {
        approvalId: selectedApproval.id,
        note: decisionNote.trim() === "" ? null : decisionNote.trim(),
      },
      {
        onSuccess: () => {
          dialogTriggerRef.current = approvalsHeadingRef.current;
          approveDialog.setOpen(false);
          setDecisionNote("");
          toasts.add({ title: "Approved and executed MCP request" });
        },
      }
    );
  };

  const handleConfirmReject = () => {
    if (selectedApproval === null || rejectMutation.isPending) {
      return;
    }

    rejectMutation.mutate(
      {
        approvalId: selectedApproval.id,
        note: decisionNote.trim() === "" ? null : decisionNote.trim(),
      },
      {
        onSuccess: () => {
          dialogTriggerRef.current = approvalsHeadingRef.current;
          rejectDialog.setOpen(false);
          setDecisionNote("");
          toasts.add({ title: "Rejected MCP request" });
        },
      }
    );
  };

  const handleConfirmRevoke = () => {
    if (selectedGrant === null || revokeMutation.isPending) {
      return;
    }

    revokeMutation.mutate(selectedGrant.id, {
      onSuccess: () => {
        dialogTriggerRef.current = grantsHeadingRef.current;
        revokeDialog.setOpen(false);
        toasts.add({
          title: `Revoked access for ${selectedGrant.clientName}`,
        });
      },
    });
  };

  let pendingApprovalsContent: React.ReactNode;

  if (failedWithoutRealData(approvals) || approvals.data === undefined) {
    pendingApprovalsContent = (
      <TableRegion label="Pending human approvals">
        <LoadFailed
          onRetry={() => {
            void approvals.refetch();
          }}
          retrying={approvals.isFetching}
          title="Approval requests didn’t load"
        />
      </TableRegion>
    );
  } else if (pendingApprovals.length === 0) {
    pendingApprovalsContent = (
      <p className="text-sm text-kumo-subtle">
        No pending approval requests. When an MCP client asks to start a
        campaign or activate an automation, it appears here for review.
      </p>
    );
  } else {
    pendingApprovalsContent = (
      <div className="space-y-3">
        {pendingApprovals.map((item) => {
          const highlighted = highlightedApprovalId === item.id;

          return (
            <article
              aria-label={`${approvalActionTitle(item)}: ${approvalTargetName(item)}`}
              className={`rounded-lg border p-4 ${
                highlighted
                  ? "border-kumo-brand bg-kumo-tint"
                  : "border-kumo-hairline bg-kumo-base"
              }`}
              key={item.id}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <QuiltStatusBlock tone={approvalTone(item.status)} />
                    <h3 className="text-sm font-semibold text-kumo-strong">
                      {approvalActionTitle(item)}
                    </h3>
                    <SquareChip className="mq-inline-mono">
                      {item.clientName}
                    </SquareChip>
                  </div>
                  <p className="mt-1 text-base font-medium text-kumo-strong">
                    {approvalTargetName(item)}
                  </p>
                  <p className="mt-1 text-sm text-kumo-subtle">
                    {approvalDetailSummary(item)}
                  </p>
                </div>
                <span className="text-xs text-kumo-subtle">
                  Expires {formatTimestamp(item.expiresAt)}
                </span>
              </div>

              <p className="mt-3 rounded-md border border-kumo-hairline bg-kumo-recessed px-3 py-2 text-xs text-kumo-subtle">
                {item.payload.preflightSummary}
              </p>

              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
                <Button
                  className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
                  icon={<XIcon />}
                  onClick={(event) => {
                    dialogTriggerRef.current = event.currentTarget;
                    setSelectedApproval(item);
                    setDecisionNote("");
                    rejectMutation.reset();
                    rejectDialog.setOpen(true);
                  }}
                  type="button"
                  variant="secondary"
                >
                  Reject
                </Button>
                <Button
                  className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
                  icon={<CheckIcon />}
                  onClick={(event) => {
                    dialogTriggerRef.current = event.currentTarget;
                    setSelectedApproval(item);
                    setDecisionNote("");
                    approveMutation.reset();
                    approveDialog.setOpen(true);
                  }}
                  type="button"
                  variant="primary"
                >
                  Approve &amp; execute
                </Button>
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  let grantsContent: React.ReactNode;

  if (failedWithoutRealData(grants) || grants.data === undefined) {
    grantsContent = (
      <TableRegion label="Connected MCP clients">
        <LoadFailed
          onRetry={() => {
            void grants.refetch();
          }}
          retrying={grants.isFetching}
          title="Connected MCP clients didn’t load"
        />
      </TableRegion>
    );
  } else if (allGrants.length === 0) {
    grantsContent = (
      <p className="text-sm text-kumo-subtle">
        No MCP clients have been authorized for this organization yet.
      </p>
    );
  } else {
    grantsContent = (
      <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
        {allGrants.map((grant) => {
          const revoked = grant.revokedAt !== null;

          return (
            <li
              className="flex flex-col gap-3 py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
              key={grant.id}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <QuiltStatusBlock tone={revoked ? "grey" : "ink"} />
                  <span className="text-sm font-semibold text-kumo-strong">
                    {grant.clientName}
                  </span>
                  <SquareChip className="mq-inline-mono">
                    {grant.clientHost}
                  </SquareChip>
                  {revoked ? <SquareChip>Revoked</SquareChip> : null}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {grant.scopes.map((scope) => (
                    <SquareChip
                      className="mq-inline-mono"
                      key={scope}
                      tone={scope === "mcp:write" ? "strong" : "default"}
                    >
                      {scope}
                    </SquareChip>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-kumo-subtle">
                  Authorized by {grant.userEmail ?? grant.userId},{" "}
                  {grant.lastUsedAt === null
                    ? `created ${formatTimestamp(grant.createdAt)}`
                    : `last used ${formatTimestamp(grant.lastUsedAt)}`}
                </p>
              </div>

              {revoked ? null : (
                <Button
                  className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                  onClick={(event) => {
                    dialogTriggerRef.current = event.currentTarget;
                    setSelectedGrant(grant);
                    revokeMutation.reset();
                    revokeDialog.setOpen(true);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Revoke
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <>
      <SettingsSection
        about="Agents with mcp:write can prepare drafts and run diagnostics, but bulk campaign sends and live automation activations always wait for an owner or admin to review and approve here."
        headingRef={approvalsHeadingRef}
        title={t("mcpApprovalsTitle")}
      >
        {pendingApprovalsContent}

        {historyApprovals.length > 0 ? (
          <div className="mt-6">
            <h3 className="text-sm font-medium text-kumo-strong">
              Recent decisions
            </h3>
            <ul className="mt-2 divide-y divide-kumo-hairline border-t border-kumo-hairline">
              {historyApprovals.slice(0, 10).map((item) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 py-3 last:border-b-0"
                  key={item.id}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <QuiltStatusBlock tone={approvalTone(item.status)} />
                      <span className="text-sm font-medium text-kumo-strong">
                        {approvalTargetName(item)}
                      </span>
                      <SquareChip>
                        {approvalStatusLabel(item.status)}
                      </SquareChip>
                    </div>
                    <p className="mt-0.5 text-xs text-kumo-subtle">
                      {approvalActionTitle(item)}, requested by{" "}
                      {item.clientName}
                      {item.decisionNote ? ` (${item.decisionNote})` : ""}
                    </p>
                  </div>
                  <span className="text-xs text-kumo-subtle">
                    {formatTimestamp(item.decidedAt ?? item.expiresAt)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection
        about="Connect Claude, Cursor, VS Code, or any OAuth 2.1 CIMD MCP client to this organization’s stateless endpoint. Clients default to read-only mcp:read access."
        headingRef={grantsHeadingRef}
        title={t("mcpClientsTitle")}
      >
        <div className="mb-5">
          <p className="mb-1.5 text-sm font-medium text-kumo-strong">
            {t("mcpEndpointLabel")}
          </p>
          <ClipboardText text={mcpEndpointUrl} />
        </div>

        {grantsContent}
      </SettingsSection>

      <ActionDialog
        actionLabel="Approve & execute"
        busy={approveMutation.isPending}
        description={
          selectedApproval === null
            ? ""
            : `${approvalActionTitle(selectedApproval)} "${approvalTargetName(selectedApproval)}" (${approvalDetailSummary(selectedApproval)}).`
        }
        finalFocus={dialogTriggerRef}
        formId={approveFormId}
        key={approveDialog.key}
        onExited={() => {
          setSelectedApproval(null);
          approveDialog.handleExited();

          if (dialogTriggerRef.current?.isConnected !== true) {
            approvalsHeadingRef.current?.focus();
          }
        }}
        onOpenChange={approveDialog.handleOpenChange}
        open={approveDialog.open}
        title="Approve and execute?"
      >
        <form
          className="space-y-3"
          id={approveFormId}
          onSubmit={(event) => {
            event.preventDefault();
            handleConfirmApprove();
          }}
        >
          {approveMutation.isError ? (
            <Banner icon={<WarningCircleIcon />} variant="error">
              {decisionErrorMessage(approveMutation.error)}
            </Banner>
          ) : null}
          <div>
            <label
              className="mb-1.5 block text-sm font-medium text-kumo-strong"
              htmlFor={approveNoteId}
            >
              Optional audit note
            </label>
            <Input
              aria-label="Optional audit note"
              className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              id={approveNoteId}
              maxLength={500}
              onChange={(event) => {
                setDecisionNote(event.target.value);
              }}
              placeholder="Checked recipients and domain status"
              value={decisionNote}
            />
          </div>
        </form>
      </ActionDialog>

      <ActionDialog
        actionLabel="Reject request"
        busy={rejectMutation.isPending}
        description={
          selectedApproval === null
            ? ""
            : `Reject ${selectedApproval.clientName}’s request to ${approvalActionTitle(selectedApproval).toLowerCase()} "${approvalTargetName(selectedApproval)}". Nothing will be sent or activated.`
        }
        destructive
        finalFocus={dialogTriggerRef}
        formId={rejectFormId}
        key={rejectDialog.key}
        onExited={() => {
          setSelectedApproval(null);
          rejectDialog.handleExited();

          if (dialogTriggerRef.current?.isConnected !== true) {
            approvalsHeadingRef.current?.focus();
          }
        }}
        onOpenChange={rejectDialog.handleOpenChange}
        open={rejectDialog.open}
        title="Reject approval request?"
      >
        <form
          className="space-y-3"
          id={rejectFormId}
          onSubmit={(event) => {
            event.preventDefault();
            handleConfirmReject();
          }}
        >
          {rejectMutation.isError ? (
            <Banner icon={<WarningCircleIcon />} variant="error">
              {decisionErrorMessage(rejectMutation.error)}
            </Banner>
          ) : null}
          <div>
            <label
              className="mb-1.5 block text-sm font-medium text-kumo-strong"
              htmlFor={rejectNoteId}
            >
              Reason (optional)
            </label>
            <Input
              aria-label="Reason (optional)"
              className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              id={rejectNoteId}
              maxLength={500}
              onChange={(event) => {
                setDecisionNote(event.target.value);
              }}
              placeholder="Hold send until tomorrow morning"
              value={decisionNote}
            />
          </div>
        </form>
      </ActionDialog>

      <ActionDialog
        actionLabel="Revoke access"
        busy={revokeMutation.isPending}
        description={
          selectedGrant === null
            ? ""
            : `${selectedGrant.clientName} (${selectedGrant.clientHost}) will immediately lose access to ${organization.name}’s MCP endpoint.`
        }
        destructive
        finalFocus={dialogTriggerRef}
        formId={revokeFormId}
        key={revokeDialog.key}
        onExited={() => {
          setSelectedGrant(null);
          revokeDialog.handleExited();

          if (dialogTriggerRef.current?.isConnected !== true) {
            grantsHeadingRef.current?.focus();
          }
        }}
        onOpenChange={revokeDialog.handleOpenChange}
        open={revokeDialog.open}
        title="Revoke MCP client access?"
      >
        <form
          id={revokeFormId}
          onSubmit={(event) => {
            event.preventDefault();
            handleConfirmRevoke();
          }}
        >
          {revokeMutation.isError ? (
            <Banner icon={<WarningCircleIcon />} variant="error">
              {decisionErrorMessage(revokeMutation.error)}
            </Banner>
          ) : null}
        </form>
      </ActionDialog>
    </>
  );
};
