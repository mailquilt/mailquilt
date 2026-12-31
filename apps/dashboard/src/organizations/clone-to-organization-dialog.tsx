import { Banner, Input } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type {
  AutomationId,
  CloneResolutionSummary,
  Organization,
  OrganizationId,
  Role,
  SegmentId,
  TemplateId,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { Predicate } from "effect";
import { useId, useMemo, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { useCloneSegment } from "../audience/audience-api.ts";
import { useCloneAutomation } from "../automations/automations-api.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { CheckIcon, MagnifyingGlassIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { requestLeaveWithUnsavedChanges } from "../layout/leave-guard-registry.ts";
import { useCloneTemplate } from "../templates/templates-api.ts";
import { OrganizationPatch } from "./organization-patch.tsx";
import { useOrganizations } from "./organizations.tsx";

export type CloneTargetItem =
  | {
      readonly id: TemplateId;
      readonly kind: "template";
      readonly name: string;
      readonly subtitle: string;
    }
  | {
      readonly id: SegmentId;
      readonly kind: "segment";
      readonly name: string;
      readonly subtitle: string;
    }
  | {
      readonly id: AutomationId;
      readonly kind: "automation";
      readonly name: string;
      readonly subtitle: string;
    };

interface CloneCompletedState {
  readonly clonedId: string;
  readonly kind: CloneTargetItem["kind"];
  readonly summary: CloneResolutionSummary;
  readonly targetOrganization: Organization;
}

const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  member: "Member",
  owner: "Owner",
};

const MATCHED_STATUS_LABELS = {
  copied: "Copied",
  preserved: "Preserved",
  remapped: "Remapped",
} as const;

const KIND_COPY = {
  automation: {
    actionLabel: "Clone automation",
    busyLabel: "Cloning automation…",
    chipLabel: "Automation",
    description:
      "Create a draft copy of this automation in another organization you manage.",
    helperNote:
      "Clones as a draft with zero active runs. Matching lists, tags, and fields remap automatically; images copy to the destination organization.",
  },
  segment: {
    actionLabel: "Clone segment",
    busyLabel: "Cloning segment…",
    chipLabel: "Segment",
    description:
      "Create a copy of this segment in another organization you manage.",
    helperNote:
      "Matching lists, tags, and custom fields remap automatically. Unmatched rules clear to safe placeholders for review.",
  },
  template: {
    actionLabel: "Clone template",
    busyLabel: "Cloning template…",
    chipLabel: "Template",
    description:
      "Create a draft copy of this template in another organization you manage.",
    helperNote:
      "Clones as an unpublished draft. Locked brand regions stay preserved and internal images copy to the destination organization.",
  },
} as const;

const checklistDescription = (
  item: CloneTargetItem,
  completed: CloneCompletedState
) => {
  const hasAttention = completed.summary.unresolved.length > 0;

  if (item.kind === "automation") {
    return hasAttention
      ? `“${item.name}” was saved as a draft with zero active runs. Review the items below before turning it on.`
      : `“${item.name}” was saved as a draft with zero active runs. No references need attention.`;
  }

  if (item.kind === "segment") {
    return hasAttention
      ? `“${item.name}” was copied to ${completed.targetOrganization.name}. Review the rules below before using it in a campaign.`
      : `“${item.name}” was copied and is ready to use. No references need attention.`;
  }

  return hasAttention
    ? `“${item.name}” was saved as a draft template. Review the items below before publishing.`
    : `“${item.name}” was saved as a draft template and is ready to edit. No references need attention.`;
};

const cloneErrorMessage = (error: Error, targetName: string) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t clone this item right now. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly: `${targetName} is read-only due to billing status. Update billing before cloning here.`,
      InsufficientRole: `Your role in ${targetName} changed. Admin or owner access is required to clone here.`,
      OrganizationNotFound: `${targetName} is no longer accessible. Choose another organization.`,
      OrganizationSuspended: `${targetName} is suspended and cannot receive cloned items.`,
      StorageUnavailable:
        "Image storage is temporarily unavailable. Try cloning again shortly.",
    },
  });

const CloneChecklistView = ({
  summary,
}: {
  readonly summary: CloneResolutionSummary;
}) => {
  const hasAttention = summary.unresolved.length > 0;

  return (
    <div className="flex flex-col gap-5">
      {hasAttention ? (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs font-medium text-kumo-subtle">
            {`Needs attention (${summary.unresolved.length})`}
          </div>
          <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
            {summary.unresolved.map((entry, index) => (
              <li
                className="flex items-center justify-between gap-3 py-2.5"
                key={`${entry.kind}-${entry.label}-${index}`}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <QuiltStatusBlock className="mt-1" tone="slot-warn" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-kumo-strong">
                      {entry.label}
                    </div>
                    <div className="text-xs leading-snug text-kumo-subtle">
                      {entry.detail}
                    </div>
                  </div>
                </div>
                <SquareChip className="shrink-0" tone="warn">
                  {entry.actionLabel}
                </SquareChip>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {summary.matched.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs font-medium text-kumo-subtle">
            {hasAttention
              ? `Matched automatically (${summary.matched.length})`
              : `Copied to destination (${summary.matched.length})`}
          </div>
          <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
            {summary.matched.map((entry, index) => (
              <li
                className="flex items-center justify-between gap-3 py-2.5"
                key={`${entry.kind}-${entry.label}-${index}`}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <QuiltStatusBlock className="mt-1" tone="ok" />
                  <div className="min-w-0">
                    <div className="text-sm text-kumo-default">
                      {entry.label}
                    </div>
                    <div className="text-xs leading-snug text-kumo-subtle">
                      {entry.detail}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 text-xs font-medium text-kumo-subtle">
                  {MATCHED_STATUS_LABELS[entry.status]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
};

type DestinationDenialReason =
  | "different_billing_account"
  | "insufficient_role"
  | "not_eligible";

const isDestinationEligible = (
  org: Organization,
  ineligibleOrgs: ReadonlyMap<OrganizationId, DestinationDenialReason>
) => hasRole(org.role, "admin") && !ineligibleOrgs.has(org.id);

const ineligibleChipFor = (reason: DestinationDenialReason | undefined) => {
  if (reason === "different_billing_account") {
    return { label: "Different account", tone: "default" as const };
  }

  if (reason === "not_eligible") {
    return { label: "Not eligible", tone: "default" as const };
  }

  return { label: "Admin required", tone: "danger" as const };
};

const EmptyDestinationOrganizations = () => (
  <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
    <span
      aria-hidden="true"
      className="flex size-9 items-center justify-center rounded-lg bg-kumo-elevated ring-1 ring-kumo-hairline"
    >
      <QuiltStatusBlock tone="slot" />
    </span>
    <div className="flex flex-col items-center gap-1.5">
      <p className="text-sm font-semibold text-kumo-strong">
        No eligible destination organizations
      </p>
      <p className="max-w-sm text-sm leading-relaxed text-pretty text-kumo-subtle">
        You need an Admin or Owner role in at least one other organization to
        clone here. Create another organization or ask an owner to update your
        role.
      </p>
    </div>
  </div>
);

/**
 * Shared `ActionDialog` for cloning a Template, Segment, or Automation to
 * another Organization owned/administered by the signed-in user, transitioning
 * in-place to the post-clone resolution checklist.
 */
export const CloneToOrganizationDialog = ({
  finalFocus,
  hasUnsavedChanges = false,
  item,
  onExited,
  onOpenChange,
  open,
  sourceOrganization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly hasUnsavedChanges?: boolean;
  readonly item: CloneTargetItem | null;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly sourceOrganization: Organization;
}) => {
  const { organizations, switchTo } = useOrganizations();
  const navigate = useNavigate();
  const filterId = useId();
  const formId = useId();

  const cloneTemplate = useCloneTemplate(sourceOrganization.id);
  const cloneSegment = useCloneSegment(sourceOrganization.id);
  const cloneAutomation = useCloneAutomation(sourceOrganization.id);

  const [filter, setFilter] = useState("");

  const [selectedOrgId, setSelectedOrgId] = useState<OrganizationId | null>(
    null
  );

  const [ineligibleOrgs, setIneligibleOrgs] = useState<
    ReadonlyMap<OrganizationId, DestinationDenialReason>
  >(() => new Map());

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [completed, setCompleted] = useState<CloneCompletedState | null>(null);

  const otherOrganizations = useMemo(
    () => organizations.filter((org) => org.id !== sourceOrganization.id),
    [organizations, sourceOrganization.id]
  );

  const eligibleOrganizations = useMemo(
    () =>
      otherOrganizations.filter((org) =>
        isDestinationEligible(org, ineligibleOrgs)
      ),
    [ineligibleOrgs, otherOrganizations]
  );

  const normalizedFilter = filter.trim().toLowerCase();

  const filteredOrganizations = useMemo(() => {
    if (normalizedFilter === "") {
      return otherOrganizations;
    }

    return otherOrganizations.filter((org) =>
      org.name.toLowerCase().includes(normalizedFilter)
    );
  }, [normalizedFilter, otherOrganizations]);

  const eligibleFilteredOrganizations = useMemo(
    () =>
      filteredOrganizations.filter((org) =>
        isDestinationEligible(org, ineligibleOrgs)
      ),
    [filteredOrganizations, ineligibleOrgs]
  );

  const effectiveSelectedId = useMemo(() => {
    if (
      selectedOrgId !== null &&
      eligibleFilteredOrganizations.some((org) => org.id === selectedOrgId)
    ) {
      return selectedOrgId;
    }

    return eligibleFilteredOrganizations[0]?.id ?? null;
  }, [eligibleFilteredOrganizations, selectedOrgId]);

  const busy =
    cloneTemplate.isPending ||
    cloneSegment.isPending ||
    cloneAutomation.isPending;

  const copy = item === null ? KIND_COPY.template : KIND_COPY[item.kind];

  const handleOpenDestination = () => {
    if (completed === null) {
      return;
    }

    const destination = completed;

    onOpenChange(false);

    requestLeaveWithUnsavedChanges(() => {
      switchTo(destination.targetOrganization.id);

      if (destination.kind === "template") {
        void navigate({
          params: { templateId: destination.clonedId },
          to: "/templates/$templateId",
        });

        return;
      }

      if (destination.kind === "segment") {
        void navigate({
          params: { segmentId: destination.clonedId },
          to: "/segments/$segmentId",
        });

        return;
      }

      void navigate({
        params: { automationId: destination.clonedId },
        to: "/automations/$automationId",
      });
    });
  };

  const handleSubmit = () => {
    if (item === null || busy) {
      return;
    }

    if (completed !== null) {
      handleOpenDestination();

      return;
    }

    if (effectiveSelectedId === null) {
      return;
    }

    const targetOrg = otherOrganizations.find(
      (org) => org.id === effectiveSelectedId
    );

    if (targetOrg === undefined) {
      return;
    }

    setErrorMessage(null);

    const handleError = (error: Error) => {
      if (isApiErrorTag(error, "InsufficientRole")) {
        setIneligibleOrgs((prev) => {
          const next = new Map(prev);
          next.set(targetOrg.id, "insufficient_role");

          return next;
        });

        if (selectedOrgId === targetOrg.id) {
          setSelectedOrgId(null);
        }
      } else if (isApiErrorTag(error, "CrossOrganizationCloneNotAllowed")) {
        const reason: DestinationDenialReason =
          Predicate.hasProperty(error, "reason") &&
          error.reason === "different_billing_account"
            ? "different_billing_account"
            : "not_eligible";

        setIneligibleOrgs((prev) => {
          const next = new Map(prev);
          next.set(targetOrg.id, reason);

          return next;
        });

        if (selectedOrgId === targetOrg.id) {
          setSelectedOrgId(null);
        }
      }

      setErrorMessage(cloneErrorMessage(error, targetOrg.name));
    };

    if (item.kind === "template") {
      cloneTemplate.mutate(
        { targetOrganizationId: targetOrg.id, templateId: item.id },
        {
          onError: handleError,
          onSuccess: (result) => {
            setCompleted({
              clonedId: result.template.id,
              kind: "template",
              summary: result.summary,
              targetOrganization: targetOrg,
            });
          },
        }
      );

      return;
    }

    if (item.kind === "segment") {
      cloneSegment.mutate(
        { segmentId: item.id, targetOrganizationId: targetOrg.id },
        {
          onError: handleError,
          onSuccess: (result) => {
            setCompleted({
              clonedId: result.segment.id,
              kind: "segment",
              summary: result.summary,
              targetOrganization: targetOrg,
            });
          },
        }
      );

      return;
    }

    cloneAutomation.mutate(
      { automationId: item.id, targetOrganizationId: targetOrg.id },
      {
        onError: handleError,
        onSuccess: (result) => {
          setCompleted({
            clonedId: result.automation.id,
            kind: "automation",
            summary: result.summary,
            targetOrganization: targetOrg,
          });
        },
      }
    );
  };

  const hasEligibleOrganizations = eligibleOrganizations.length > 0;

  const showPicker =
    otherOrganizations.length > 0 &&
    (hasEligibleOrganizations || errorMessage !== null);

  const isChecklist = completed !== null;

  return (
    <ActionDialog
      actionDisabled={!isChecklist && effectiveSelectedId === null}
      actionLabel={
        isChecklist
          ? `Open in ${completed.targetOrganization.name}`
          : copy.actionLabel
      }
      busy={busy}
      busyLabel={copy.busyLabel}
      description={
        isChecklist && item !== null
          ? checklistDescription(item, completed)
          : copy.description
      }
      dismissLabel={isChecklist ? "Stay here" : "Cancel"}
      finalFocus={finalFocus}
      formId={formId}
      keepRootMounted
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        isChecklist
          ? `Cloned to ${completed.targetOrganization.name}`
          : "Clone to another organization"
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        {isChecklist ? (
          <CloneChecklistView summary={completed.summary} />
        ) : (
          <div className="flex flex-col gap-4">
            {item === null ? null : (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-kumo-hairline bg-kumo-elevated px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-kumo-strong">
                    {item.name}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-kumo-subtle">
                    {item.subtitle}
                  </div>
                </div>
                <SquareChip className="shrink-0">{copy.chipLabel}</SquareChip>
              </div>
            )}

            {hasUnsavedChanges ? (
              <p className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-3 py-2 text-xs text-kumo-subtle">
                Clones the last saved version. Save first to include unsaved
                edits.
              </p>
            ) : null}

            {errorMessage === null ? null : (
              <Banner role="alert" title={errorMessage} variant="error" />
            )}

            {showPicker ? (
              <div className="flex flex-col gap-2">
                <label
                  className="text-sm font-medium text-kumo-strong"
                  htmlFor={filterId}
                >
                  Destination organization
                </label>
                <div className="relative flex items-center">
                  <MagnifyingGlassIcon
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 size-4 text-kumo-subtle"
                  />
                  <Input
                    aria-label="Filter organizations"
                    className="h-9 w-full pl-9 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                    disabled={busy}
                    id={filterId}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                      }
                    }}
                    onValueChange={setFilter}
                    placeholder="Filter organizations…"
                    value={filter}
                  />
                </div>

                <ul
                  aria-label="Destination organizations"
                  className="max-h-60 divide-y divide-kumo-hairline overflow-y-auto rounded-lg border border-kumo-line bg-kumo-base"
                >
                  {filteredOrganizations.length === 0 ? (
                    <li className="px-3.5 py-4 text-center text-sm text-kumo-subtle">
                      No organizations match your filter.
                    </li>
                  ) : (
                    filteredOrganizations.map((org) => {
                      const eligible = isDestinationEligible(
                        org,
                        ineligibleOrgs
                      );

                      const selected =
                        eligible && effectiveSelectedId === org.id;

                      if (!eligible) {
                        const denialReason = ineligibleOrgs.get(org.id);
                        const chip = ineligibleChipFor(denialReason);

                        return (
                          <li
                            className="flex w-full cursor-not-allowed items-center justify-between gap-3 bg-kumo-base px-3.5 py-2.5 text-left"
                            key={org.id}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="opacity-50">
                                <OrganizationPatch
                                  className="size-6"
                                  organizationId={org.id}
                                />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium text-kumo-subtle">
                                  {org.name}
                                </div>
                                <div className="text-xs text-kumo-subtle">
                                  {denialReason === "insufficient_role"
                                    ? "Member"
                                    : ROLE_LABELS[org.role]}
                                </div>
                              </div>
                            </div>
                            <SquareChip className="shrink-0" tone={chip.tone}>
                              {chip.label}
                            </SquareChip>
                          </li>
                        );
                      }

                      return (
                        <li key={org.id}>
                          <button
                            aria-pressed={selected}
                            className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus ${
                              selected
                                ? "bg-kumo-tint ring-1 ring-kumo-line ring-inset"
                                : "bg-kumo-base hover:bg-kumo-tint/60"
                            } ${busy ? "cursor-not-allowed" : "cursor-pointer"}`}
                            disabled={busy}
                            onClick={() => {
                              setSelectedOrgId(org.id);
                              setErrorMessage(null);
                            }}
                            type="button"
                          >
                            <div
                              className={`flex min-w-0 items-center gap-2.5 ${busy ? "opacity-75" : ""}`}
                            >
                              <OrganizationPatch
                                className="size-6"
                                organizationId={org.id}
                              />
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium text-kumo-strong">
                                  {org.name}
                                </div>
                                <div className="text-xs text-kumo-subtle">
                                  {ROLE_LABELS[org.role]}
                                </div>
                              </div>
                            </div>
                            {selected ? (
                              <CheckIcon
                                aria-hidden="true"
                                className="size-4 shrink-0 text-kumo-strong"
                              />
                            ) : null}
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>

                <p className="text-xs leading-relaxed text-kumo-subtle">
                  {copy.helperNote}
                </p>
              </div>
            ) : (
              <EmptyDestinationOrganizations />
            )}
          </div>
        )}
      </form>
    </ActionDialog>
  );
};
