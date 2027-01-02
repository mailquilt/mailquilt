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

import {
  detailFromError,
  isApiErrorTag,
  matchApiError,
} from "../api-errors.ts";
import { useCloneSegment } from "../audience/audience-api.ts";
import { useCloneAutomation } from "../automations/automations-api.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { CheckIcon, MagnifyingGlassIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { SlotArt } from "../layout/empty-state.tsx";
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

const ROLE_LABEL_KEYS: Record<Role, "roleAdmin" | "roleMember" | "roleOwner"> =
  {
    admin: "roleAdmin",
    member: "roleMember",
    owner: "roleOwner",
  };

const MATCHED_STATUS_KEYS = {
  copied: "cloneStatusCopied",
  preserved: "cloneStatusPreserved",
  remapped: "cloneStatusRemapped",
} as const;

const KIND_COPY_KEYS = {
  automation: {
    actionLabel: "cloneAutomationAction",
    busyLabel: "cloneAutomationBusy",
    description: "cloneAutomationDesc",
    helperNote: "cloneAutomationHelper",
  },
  segment: {
    actionLabel: "cloneSegmentAction",
    busyLabel: "cloneSegmentBusy",
    description: "cloneSegmentDesc",
    helperNote: "cloneSegmentHelper",
  },
  template: {
    actionLabel: "cloneTemplateAction",
    busyLabel: "cloneTemplateBusy",
    description: "cloneTemplateDesc",
    helperNote: "cloneTemplateHelper",
  },
} as const;

const checklistDescription = (
  item: CloneTargetItem,
  completed: CloneCompletedState,
  t: NamespaceTranslator<"settings">
) => {
  const hasAttention = completed.summary.unresolved.length > 0;

  if (item.kind === "automation") {
    return hasAttention
      ? t("cloneDoneAutomationAttention", { name: item.name })
      : t("cloneDoneAutomationClean", { name: item.name });
  }

  if (item.kind === "segment") {
    return hasAttention
      ? t("cloneDoneSegmentAttention", {
          name: item.name,
          organization: completed.targetOrganization.name,
        })
      : t("cloneDoneSegmentClean", { name: item.name });
  }

  return hasAttention
    ? t("cloneDoneTemplateAttention", { name: item.name })
    : t("cloneDoneTemplateClean", { name: item.name });
};

const GENERIC_TWO_FACTOR_DETAIL =
  "This organization requires two-factor authentication. Set up 2FA on your account to continue.";

const cloneErrorMessage = (
  error: Error,
  targetName: string,
  t: NamespaceTranslator<"settings">
) =>
  matchApiError(error, {
    fallback: t("cloneErrorFallback"),
    overrides: {
      BillingAccountReadOnly: t("cloneErrorReadOnly", { target: targetName }),
      InsufficientRole: t("cloneErrorRole", { target: targetName }),
      OrganizationNotFound: t("cloneErrorNotFound", { target: targetName }),
      OrganizationSuspended: t("cloneErrorSuspended", { target: targetName }),
      OrganizationTwoFactorRequired: (err) => {
        const detail = detailFromError(err, "");

        if (detail === "" || detail === GENERIC_TWO_FACTOR_DETAIL) {
          return t("cloneErrorTwoFactor", { target: targetName });
        }

        return detail.includes(targetName)
          ? detail
          : `${targetName}: ${detail}`;
      },
      StorageUnavailable: t("cloneErrorStorage"),
    },
  });

const cloneDialogTitle = (
  item: CloneTargetItem | null,
  completed: CloneCompletedState | null,
  t: NamespaceTranslator<"settings">
) => {
  if (completed !== null) {
    return t("cloneTitleDone", {
      organization: completed.targetOrganization.name,
    });
  }

  if (item !== null) {
    return t("cloneTitleItem", { name: item.name });
  }

  return t("cloneTitleFallback");
};

const cloneDialogActions = ({
  completed,
  defaultActionLabel,
  showPicker,
  t,
  tCommon,
}: {
  readonly completed: CloneCompletedState | null;
  readonly defaultActionLabel: string;
  readonly showPicker: boolean;
  readonly t: NamespaceTranslator<"settings">;
  readonly tCommon: NamespaceTranslator<"common">;
}) => {
  if (completed !== null) {
    return {
      actionLabel: t("cloneOpenInOrgAction", {
        organization: completed.targetOrganization.name,
      }),
      dismissLabel: t("cloneStayHereAction"),
    };
  }

  if (!showPicker) {
    return {
      actionLabel: undefined,
      dismissLabel: tCommon("close"),
    };
  }

  return {
    actionLabel: defaultActionLabel,
    dismissLabel: tCommon("cancel"),
  };
};

const cloneDialogDescription = (
  item: CloneTargetItem | null,
  completed: CloneCompletedState | null,
  fallbackDescription: string,
  t: NamespaceTranslator<"settings">
) => {
  if (completed !== null && item !== null) {
    return checklistDescription(item, completed, t);
  }

  if (item !== null) {
    return (
      <>
        <span>{item.subtitle}</span>. {fallbackDescription}
      </>
    );
  }

  return fallbackDescription;
};

const INELIGIBLE_ERROR_TAGS = new Set([
  "BillingAccountReadOnly",
  "CrossOrganizationCloneNotAllowed",
  "InsufficientRole",
  "OrganizationNotFound",
  "OrganizationSuspended",
]);

const isIneligibleError = (error: Error) => {
  for (const tag of INELIGIBLE_ERROR_TAGS) {
    if (isApiErrorTag(error, tag)) {
      return true;
    }
  }

  return false;
};

const CloneChecklistView = ({
  summary,
}: {
  readonly summary: CloneResolutionSummary;
}) => {
  const t = useT("settings");
  const hasAttention = summary.unresolved.length > 0;

  return (
    <div className="flex flex-col gap-5">
      {hasAttention ? (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs font-medium text-kumo-subtle">
            {t("cloneNeedsAttentionHeading", {
              count: summary.unresolved.length,
            })}
          </div>
          <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
            {summary.unresolved.map((entry, index) => (
              <li
                className="flex items-start justify-between gap-3 py-2.5"
                key={`${entry.kind}-${entry.label}-${index}`}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="flex h-5 shrink-0 items-center">
                    <QuiltStatusBlock tone="slot-warn" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm leading-5 font-medium text-kumo-strong">
                      {entry.label}
                    </div>
                    <div className="text-xs leading-snug text-kumo-subtle">
                      {entry.detail}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 text-xs leading-5 font-medium text-(--mq-warning-text)">
                  {entry.actionLabel}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {summary.matched.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs font-medium text-kumo-subtle">
            {hasAttention
              ? t("cloneMatchedAutoHeading", { count: summary.matched.length })
              : t("cloneCopiedHeading", { count: summary.matched.length })}
          </div>
          <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
            {summary.matched.map((entry, index) => (
              <li
                className="flex items-start justify-between gap-3 py-2.5"
                key={`${entry.kind}-${entry.label}-${index}`}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="flex h-5 shrink-0 items-center">
                    <QuiltStatusBlock tone="ok" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm leading-5 text-kumo-default">
                      {entry.label}
                    </div>
                    <div className="text-xs leading-snug text-kumo-subtle">
                      {entry.detail}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 text-xs leading-5 font-medium text-kumo-subtle">
                  {t(MATCHED_STATUS_KEYS[entry.status])}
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

const ineligibleChipFor = (
  reason: DestinationDenialReason | undefined,
  t: NamespaceTranslator<"settings">
) => {
  if (reason === "different_billing_account") {
    return {
      label: t("cloneChipDifferentAccount"),
      tone: "default" as const,
    };
  }

  if (reason === "not_eligible") {
    return { label: t("cloneChipNotEligible"), tone: "default" as const };
  }

  return { label: t("cloneChipAdminRequired"), tone: "danger" as const };
};

const EmptyDestinationOrganizations = () => {
  const t = useT("settings");

  return (
    <div className="flex flex-col items-center gap-3 px-4 py-4 text-center">
      <SlotArt size={44} />
      <div className="flex flex-col items-center gap-1">
        <p className="text-sm font-semibold text-kumo-strong">
          {t("cloneEmptyTitle")}
        </p>
        <p className="max-w-sm text-sm leading-relaxed text-pretty text-kumo-subtle">
          {t("cloneEmptyDescription")}
        </p>
      </div>
    </div>
  );
};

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
  const t = useT("settings");
  const tCommon = useT("common");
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
  const [ineligibleErrorActive, setIneligibleErrorActive] = useState(false);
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

  const copyKeys =
    item === null ? KIND_COPY_KEYS.template : KIND_COPY_KEYS[item.kind];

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
    setIneligibleErrorActive(false);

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

      setIneligibleErrorActive(isIneligibleError(error));
      setErrorMessage(cloneErrorMessage(error, targetOrg.name, t));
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
  const hasMultipleDestinations = otherOrganizations.length > 1;

  const { actionLabel, dismissLabel } = cloneDialogActions({
    completed,
    defaultActionLabel: t(copyKeys.actionLabel),
    showPicker,
    t,
    tCommon,
  });

  return (
    <ActionDialog
      actionDisabled={
        !isChecklist && (effectiveSelectedId === null || ineligibleErrorActive)
      }
      actionLabel={actionLabel}
      busy={busy}
      busyLabel={t(copyKeys.busyLabel)}
      description={cloneDialogDescription(
        item,
        completed,
        t(copyKeys.description),
        t
      )}
      dismissLabel={dismissLabel}
      finalFocus={finalFocus}
      formId={formId}
      keepRootMounted
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={cloneDialogTitle(item, completed, t)}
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
            {hasUnsavedChanges ? (
              <p className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-3 py-2 text-xs text-kumo-subtle">
                {t("cloneUnsavedNotice")}
              </p>
            ) : null}

            {errorMessage === null ? null : (
              <Banner role="alert" title={errorMessage} variant="error" />
            )}

            {showPicker ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  {hasMultipleDestinations ? (
                    <label
                      className="text-sm font-medium text-kumo-strong"
                      htmlFor={filterId}
                    >
                      {t("cloneDestinationLabel")}
                    </label>
                  ) : (
                    <span className="text-sm font-medium text-kumo-strong">
                      {t("cloneDestinationLabel")}
                    </span>
                  )}
                  {hasMultipleDestinations ? (
                    <span className="text-xs text-kumo-subtle tabular-nums">
                      {normalizedFilter === ""
                        ? t("cloneDestinationCount", {
                            count: otherOrganizations.length,
                          })
                        : t("cloneDestinationFilteredCount", {
                            filtered: filteredOrganizations.length,
                            total: otherOrganizations.length,
                          })}
                    </span>
                  ) : null}
                </div>
                {hasMultipleDestinations ? (
                  <div className="relative flex items-center">
                    <MagnifyingGlassIcon
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 size-4 text-kumo-subtle"
                    />
                    <Input
                      aria-label={t("cloneFilterAria")}
                      className="h-9 w-full pl-9 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                      disabled={busy}
                      id={filterId}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                        }
                      }}
                      onValueChange={setFilter}
                      placeholder={t("cloneFilterPlaceholder")}
                      value={filter}
                    />
                  </div>
                ) : null}

                <ul
                  aria-label={t("cloneDestinationListAria")}
                  className="max-h-56 divide-y divide-kumo-hairline overflow-y-auto rounded-lg border border-kumo-line bg-kumo-base"
                >
                  {filteredOrganizations.length === 0 ? (
                    <li className="px-3.5 py-4 text-center text-sm text-kumo-subtle">
                      {t("cloneNoFilterMatches")}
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
                        const chip = ineligibleChipFor(denialReason, t);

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
                                    ? t("roleMember")
                                    : t(ROLE_LABEL_KEYS[org.role])}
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
                              setIneligibleErrorActive(false);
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
                                  {t(ROLE_LABEL_KEYS[org.role])}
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
                  {t(copyKeys.helperNote)}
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
