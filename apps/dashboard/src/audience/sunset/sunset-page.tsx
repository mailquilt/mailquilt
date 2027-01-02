import { Banner, Button, Checkbox, Input } from "@cloudflare/kumo";
import {
  DEFAULT_SUNSET_INACTIVITY_DAYS,
  DEFAULT_SUNSET_MIN_EMAILS_DELIVERED,
  hasRole,
  SUNSET_MIN_EMAILS_DELIVERED_MAX,
  SUNSET_MIN_EMAILS_DELIVERED_MIN,
  SUNSET_WARNING_EVENT_NAME,
  TagIdSchema,
} from "@repo/domain";
import type {
  EngagementBasis,
  List,
  ListId,
  Organization,
  SunsetAction,
  SunsetDryRunPreview,
  SunsetPolicy,
  SunsetPolicyConfigInputValue,
  SunsetPolicyRun,
  SunsetPolicyRunStatus,
  Tag,
  TagId,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Array as Arr,
  DateTime,
  Option,
  Order,
  Predicate,
  Schema,
} from "effect";
import { useId, useMemo, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { QuiltStatusBlock } from "../../brand/quilt-block.tsx";
import type { QuiltStatusTone } from "../../brand/quilt-block.tsx";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import type {
  NamespaceTranslator,
  PlainMessageKey,
} from "../../i18n/namespaces.ts";
import {
  ArrowsClockwise,
  PlusIcon,
  WarningCircleIcon,
} from "../../icons/icons.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { requestLeaveWithUnsavedChanges } from "../../layout/leave-guard-registry.ts";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../../layout/notice-banner.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { CardRadioGroup, Radio } from "../../layout/radio.tsx";
import { SettingsSection } from "../../layout/settings-section.tsx";
import { TableRegion } from "../../layout/table-region.tsx";
import { Table } from "../../layout/table.tsx";
import { useConfirmationToast, useProblemToast } from "../../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../../layout/unsaved-changes-guard.tsx";
import { useLists, useTags } from "../audience-api.ts";
import { formatCount } from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import {
  useCreateSunsetWinBackAutomation,
  useSunsetPolicy,
  useSunsetPolicyPreview,
  useUpdateSunsetPolicy,
} from "./sunset-api.ts";

interface SunsetDraft {
  readonly action: SunsetAction;
  readonly engagementBasis: EngagementBasis;
  readonly excludedListIds: readonly ListId[];
  readonly inactivityDays: number;
  readonly minEmailsDeliveredInput: string;
  readonly tagId: TagId | null;
  readonly warningDaysBefore: number | null;
}

const INACTIVITY_WINDOW_PRESETS = [
  30, 60, 90, 120, 180, 270, 365, 540, 730,
] as const;

const WARNING_WINDOW_PRESETS = [7, 14, 21, 30] as const;

const NONE_SENTINEL = "__none__";

const decodeTagIdOption = Schema.decodeUnknownOption(TagIdSchema);

const RUN_STATUS_META: Record<
  SunsetPolicyRunStatus,
  {
    readonly labelKey: PlainMessageKey<"audience">;
    readonly tone: QuiltStatusTone;
  }
> = {
  completed: { labelKey: "sunsetRunCompleted", tone: "ok" },
  failed: { labelKey: "sunsetRunFailed", tone: "danger" },
  running: { labelKey: "sunsetRunRunning", tone: "slot" },
};

const policyToDraft = (policy: SunsetPolicy) =>
  ({
    action: policy.action,
    engagementBasis: policy.engagementBasis,
    excludedListIds: [...policy.excludedListIds],
    inactivityDays: policy.inactivityDays,
    minEmailsDeliveredInput: String(policy.minEmailsDelivered),
    tagId: policy.tagId,
    warningDaysBefore: policy.warningDaysBefore,
  }) satisfies SunsetDraft;

const parseMinEmailsDelivered = (raw: string) => {
  const trimmed = raw.trim();

  if (!/^\d+$/u.test(trimmed)) {
    return null;
  }

  const parsed = Math.trunc(Number(trimmed));

  if (
    !Number.isInteger(parsed) ||
    parsed < SUNSET_MIN_EMAILS_DELIVERED_MIN ||
    parsed > SUNSET_MIN_EMAILS_DELIVERED_MAX
  ) {
    return null;
  }

  return parsed;
};

const draftsMatch = (left: SunsetDraft, right: SunsetDraft) =>
  left.action === right.action &&
  left.engagementBasis === right.engagementBasis &&
  left.inactivityDays === right.inactivityDays &&
  left.minEmailsDeliveredInput === right.minEmailsDeliveredInput &&
  left.tagId === right.tagId &&
  left.warningDaysBefore === right.warningDaysBefore &&
  left.excludedListIds.length === right.excludedListIds.length &&
  left.excludedListIds.every(
    (id, index) => id === right.excludedListIds[index]
  );

const formatUtcTimestamp = (value: DateTime.Utc) => {
  const date = DateTime.toDate(value);

  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

const formatPercentage = (value: number) =>
  Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;

const sunsetSaveFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save your automated sunset policy. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only organization admins and owners can change the automated sunset policy.",
      ListNotFound:
        "One of the excluded lists no longer exists. Reload the page and try again.",
      SunsetBlastRadiusConfirmationRequired:
        "Confirm the high-impact warning before enabling a policy that matches more than 50% of subscribed contacts.",
      SunsetTagRequired:
        "Choose a tag before enabling a tag-only sunset policy.",
      TagNotFound:
        "The selected tag no longer exists. Choose another tag and try again.",
    },
  });

const winBackFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t create the win-back automation. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only organization admins and owners can create the starter win-back automation.",
    },
  });

const resolveSaveValidationError = (input: {
  readonly confirmBlastRadius: boolean;
  readonly nextEnabled: boolean;
  readonly parsedMinEmails: number | null;
  readonly requiresBlastRadius: boolean;
  readonly tagRequiredMissing: boolean;
}) => {
  if (input.parsedMinEmails === null) {
    return `Enter a whole number between ${SUNSET_MIN_EMAILS_DELIVERED_MIN} and ${SUNSET_MIN_EMAILS_DELIVERED_MAX} for minimum emails delivered.`;
  }

  if (input.nextEnabled && input.tagRequiredMissing) {
    return "Choose a tag before enabling a tag-only sunset policy.";
  }

  if (
    input.nextEnabled &&
    input.requiresBlastRadius &&
    !input.confirmBlastRadius
  ) {
    return "Confirm the high-impact warning before enabling a policy that matches more than 50% of subscribed contacts.";
  }

  return null;
};

const resolveSaveSuccessTitle = (wasEnabled: boolean, isEnabled: boolean) => {
  if (isEnabled && !wasEnabled) {
    return "Automated sunset enabled";
  }

  if (!isEnabled && wasEnabled) {
    return "Automated sunset paused";
  }

  return "Sunset policy saved";
};

const policyStatusIndicator = (
  policy: SunsetPolicy,
  t: NamespaceTranslator<"audience">
) => {
  if (policy.enabled) {
    return { label: t("sunsetStatusEnabled"), tone: "ok" as const };
  }

  if (policy.id === null) {
    return { label: t("sunsetStatusNotConfigured"), tone: "grey" as const };
  }

  return { label: t("sunsetStatusPaused"), tone: "slot" as const };
};

const SunsetPolicyHeaderDescription = ({
  policy,
}: {
  readonly policy: SunsetPolicy;
}) => {
  const t = useT("audience");
  const statusMeta = policyStatusIndicator(policy, t);

  return (
    <span className="flex flex-col gap-2">
      <span>{t("sunsetDescription")}</span>
      <span className="inline-flex items-center gap-2 text-sm text-kumo-default">
        <QuiltStatusBlock tone={statusMeta.tone} />
        <span className="font-medium text-kumo-strong">{statusMeta.label}</span>
        {policy.lastRunAt === null ? null : (
          <span className="text-kumo-subtle tabular-nums">
            {t("sunsetLastRun", {
              timestamp: formatUtcTimestamp(policy.lastRunAt),
            })}
          </span>
        )}
      </span>
    </span>
  );
};

const SunsetDryRunBand = ({
  preview,
  requiresBlastRadius,
}: {
  readonly preview: SunsetDryRunPreview | undefined;
  readonly requiresBlastRadius: boolean;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();

  return (
    <dl
      aria-label={t("sunsetDryRunAria")}
      className="grid grid-cols-2 border-y border-kumo-hairline sm:grid-cols-4 sm:divide-x sm:divide-kumo-hairline"
    >
      <div className="py-4 pr-4 max-sm:border-r max-sm:border-kumo-hairline sm:pr-6">
        <dt className="text-xs text-kumo-subtle">
          {t("sunsetMetricMatchingLabel")}
        </dt>
        <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {preview === undefined
            ? "0"
            : formatCount(preview.matchingCount, locale)}
        </dd>
        <dd className="mt-1 text-xs text-kumo-subtle">
          {t("sunsetMetricMatchingSub")}
        </dd>
      </div>

      <div className="py-4 pl-4 sm:px-6">
        <dt className="text-xs text-kumo-subtle">
          {t("sunsetMetricShareLabel")}
        </dt>
        <dd
          className={`mt-1.5 font-display text-2xl font-semibold tabular-nums ${
            requiresBlastRadius ? "text-kumo-danger" : "text-kumo-strong"
          }`}
        >
          {preview === undefined ? "0%" : formatPercentage(preview.percentage)}
        </dd>
        <dd className="mt-1 text-xs text-kumo-subtle tabular-nums">
          {t("sunsetMetricShareSub", {
            total:
              preview === undefined
                ? "0"
                : formatCount(preview.subscribedTotal, locale),
          })}
        </dd>
      </div>

      <div className="py-4 pr-4 max-sm:border-t max-sm:border-r max-sm:border-kumo-hairline sm:px-6">
        <dt className="text-xs text-kumo-subtle">
          {t("sunsetMetricWinBackLabel")}
        </dt>
        <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {preview === undefined
            ? "0"
            : formatCount(preview.inWinBackWindow, locale)}
        </dd>
        <dd className="mt-1 text-xs text-kumo-subtle">
          {t("sunsetMetricWinBackSub")}
        </dd>
      </div>

      <div className="py-4 pl-4 max-sm:border-t max-sm:border-kumo-hairline sm:pl-6">
        <dt className="text-xs text-kumo-subtle">
          {t("sunsetMetricSnoozedLabel")}
        </dt>
        <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {preview === undefined
            ? "0"
            : formatCount(preview.skippedSnoozed, locale)}
        </dd>
        <dd className="mt-1 text-xs text-kumo-subtle">
          {t("sunsetMetricSnoozedSub")}
        </dd>
      </div>
    </dl>
  );
};

const SunsetBlastRadiusBanner = ({
  confirmBlastRadius,
  inactivityDays,
  onConfirmChange,
  onWidenTo180Days,
  preview,
}: {
  readonly confirmBlastRadius: boolean;
  readonly inactivityDays: number;
  readonly onConfirmChange: (checked: boolean) => void;
  readonly onWidenTo180Days: () => void;
  readonly preview: SunsetDryRunPreview;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();

  return (
    <Banner role="alert" variant="error">
      <div className="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2.5 sm:grid-cols-[1rem_minmax(0,1fr)_auto]">
        <WarningCircleIcon
          aria-hidden="true"
          className="col-start-1 row-start-1 mt-0.5 size-4 shrink-0 sm:row-span-2 sm:self-start"
        />
        <p className="col-start-2 row-start-1 text-base leading-snug font-semibold wrap-anywhere">
          {t("sunsetBlastTitle")}
        </p>
        <div className="col-start-2 -col-end-1 row-start-2 mt-1 flex flex-col gap-3 text-sm leading-snug text-pretty wrap-anywhere sm:col-span-1 sm:col-start-2 sm:row-start-2">
          <p>
            {t("sunsetBlastDesc", {
              matching: formatCount(preview.matchingCount, locale),
              percent: formatPercentage(preview.percentage),
              total: formatCount(preview.subscribedTotal, locale),
            })}
          </p>
          <Checkbox
            checked={confirmBlastRadius}
            label={t("sunsetBlastCheckbox")}
            onCheckedChange={onConfirmChange}
          />
        </div>
        {inactivityDays < DEFAULT_SUNSET_INACTIVITY_DAYS ? (
          <div className="col-span-full row-start-3 mt-3 flex flex-wrap items-center gap-2 sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:ml-4 sm:self-center">
            <Button
              className={BANNER_SINGLE_ACTION_CLASS}
              onClick={onWidenTo180Days}
              size="sm"
              type="button"
              variant="secondary"
            >
              {t("sunsetBlastWiden")}
            </Button>
          </div>
        ) : null}
      </div>
    </Banner>
  );
};

const RecentRunsTable = ({
  runs,
}: {
  readonly runs: readonly SunsetPolicyRun[];
}) => {
  const t = useT("audience");
  const { locale } = useI18n();

  if (runs.length === 0) {
    return (
      <div className="rounded-lg border border-kumo-hairline bg-kumo-elevated px-4 py-5 text-sm text-kumo-subtle">
        {t("sunsetRecentRunsEmpty")}
      </div>
    );
  }

  return (
    <TableRegion label={t("sunsetRecentRunsAria")}>
      <Table>
        <Table.Header>
          <Table.Row>
            <Table.Head>{t("colDateUtc")}</Table.Head>
            <Table.Head className="text-right">{t("colEvaluated")}</Table.Head>
            <Table.Head className="text-right">{t("colWarned")}</Table.Head>
            <Table.Head className="text-right">
              {t("colActionTaken")}
            </Table.Head>
            <Table.Head>{t("colStatus")}</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {runs.map((run) => {
            const statusMeta = RUN_STATUS_META[run.status];

            return (
              <Table.Row key={run.id}>
                <Table.Cell className="font-mono text-xs whitespace-nowrap text-kumo-strong tabular-nums">
                  {formatUtcTimestamp(run.startedAt)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatCount(run.evaluatedCount, locale)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatCount(run.warnedCount, locale)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatCount(run.sunsettedCount, locale)}
                </Table.Cell>
                <Table.Cell className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-2 text-sm text-kumo-default">
                    <QuiltStatusBlock tone={statusMeta.tone} />
                    <span>{t(statusMeta.labelKey)}</span>
                  </span>
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table>
    </TableRegion>
  );
};

const SunsetRulesForm = ({
  canEnableOrSaveEnabled,
  createWinBackPending,
  draft,
  isDirty,
  lists,
  minEmailsInvalid,
  onCreateWinBack,
  onSave,
  onUpdateDraft,
  policy,
  tags,
  updatePending,
}: {
  readonly canEnableOrSaveEnabled: boolean;
  readonly createWinBackPending: boolean;
  readonly draft: SunsetDraft;
  readonly isDirty: boolean;
  readonly lists: readonly List[];
  readonly minEmailsInvalid: boolean;
  readonly onCreateWinBack: () => void;
  readonly onSave: (nextEnabled: boolean) => void;
  readonly onUpdateDraft: (
    updater: (current: SunsetDraft) => SunsetDraft
  ) => void;
  readonly policy: SunsetPolicy;
  readonly tags: readonly Tag[];
  readonly updatePending: boolean;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const inactivitySelectId = useId();
  const warningSelectId = useId();
  const actionSelectId = useId();
  const tagSelectId = useId();
  const minEmailsInputId = useId();
  const minEmailsLabelId = useId();
  const minEmailsErrorId = useId();

  const actionItems: Record<SunsetAction, string> = {
    opt_out: t("sunsetActionOptOut"),
    tag_only: t("sunsetActionTagOnly"),
    unsubscribe_all_lists: t("sunsetActionUnsubscribeAll"),
  };

  const inactivityValues = new Set<number>(INACTIVITY_WINDOW_PRESETS);
  inactivityValues.add(draft.inactivityDays);

  const inactivityOptions = Arr.sort([...inactivityValues], Order.Number).map(
    (days) => ({ label: t("sunsetDaysOption", { days }), value: String(days) })
  );

  const inactivityItems = Object.fromEntries(
    inactivityOptions.map((option) => [option.value, option.label])
  );

  const warningValues = new Set<number>(WARNING_WINDOW_PRESETS);

  if (draft.warningDaysBefore !== null) {
    warningValues.add(draft.warningDaysBefore);
  }

  const warningOptions = [
    { label: t("sunsetWarningNone"), value: NONE_SENTINEL },
    ...Arr.sort([...warningValues], Order.Number).map((days) => ({
      label: t("sunsetWarningDaysOption", { days }),
      value: String(days),
    })),
  ];

  const warningItems = Object.fromEntries(
    warningOptions.map((option) => [option.value, option.label])
  );

  const tagItems = Object.fromEntries([
    [
      NONE_SENTINEL,
      tags.length === 0 ? t("sunsetNoTagsAvailable") : t("sunsetSelectTag"),
    ],
    ...tags.map((tag) => [tag.id, tag.name] as const),
  ]);

  let secondaryFooterButton: React.ReactNode = null;

  if (policy.enabled) {
    secondaryFooterButton = (
      <BusyButton
        busy={updatePending}
        busyLabel={t("sunsetPausingPolicy")}
        className="max-sm:w-full max-sm:justify-center"
        onClick={() => {
          onSave(false);
        }}
        type="button"
        variant="secondary"
      >
        {t("sunsetPausePolicy")}
      </BusyButton>
    );
  } else if (isDirty) {
    secondaryFooterButton = (
      <BusyButton
        busy={updatePending}
        busyLabel={t("sunsetSavingDraft")}
        className="max-sm:w-full max-sm:justify-center"
        disabled={minEmailsInvalid}
        onClick={() => {
          onSave(false);
        }}
        type="button"
        variant="secondary"
      >
        {t("sunsetSaveDraft")}
      </BusyButton>
    );
  }

  const toggleExcludedList = (listId: ListId, checked: boolean) => {
    onUpdateDraft((current) => {
      const nextIds = checked
        ? [...current.excludedListIds, listId]
        : current.excludedListIds.filter((id) => id !== listId);

      return {
        ...current,
        excludedListIds: [...new Set(nextIds)],
      };
    });
  };

  return (
    <form
      className="mt-6"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(true);
      }}
    >
      <SettingsSection
        about={t("sunsetRulesAbout")}
        footer={
          <>
            {secondaryFooterButton}
            <BusyButton
              busy={updatePending}
              busyLabel={
                policy.enabled
                  ? t("sunsetSavingChanges")
                  : t("sunsetEnablingPolicy")
              }
              className="max-sm:w-full max-sm:justify-center"
              disabled={!canEnableOrSaveEnabled}
              type="submit"
              variant="primary"
            >
              {policy.enabled
                ? tCommon("saveChanges")
                : t("sunsetEnablePolicy")}
            </BusyButton>
          </>
        }
        title={t("sunsetRulesTitle")}
      >
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={inactivitySelectId}
          >
            {t("sunsetInactivityLabel")}
          </label>
          <LabeledSelect
            className="w-full"
            id={inactivitySelectId}
            items={inactivityItems}
            onValueChange={(value) => {
              if (!Predicate.isString(value)) {
                return;
              }

              const parsed = Math.trunc(Number(value));

              if (Number.isInteger(parsed)) {
                onUpdateDraft((current) => ({
                  ...current,
                  inactivityDays: parsed,
                }));
              }
            }}
            touchTall
            value={String(draft.inactivityDays)}
          >
            {inactivityOptions.map((option) => (
              <LabeledSelect.Option key={option.value} value={option.value}>
                {option.label}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
          <p className="text-xs text-kumo-subtle">
            {t("sunsetInactivityDesc")}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={minEmailsInputId}
            id={minEmailsLabelId}
          >
            {t("sunsetMinEmailsLabel")}
          </label>
          <Input
            aria-describedby={minEmailsInvalid ? minEmailsErrorId : undefined}
            aria-invalid={minEmailsInvalid || undefined}
            aria-labelledby={minEmailsLabelId}
            className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id={minEmailsInputId}
            inputMode="numeric"
            max={SUNSET_MIN_EMAILS_DELIVERED_MAX}
            min={SUNSET_MIN_EMAILS_DELIVERED_MIN}
            onChange={(event) => {
              onUpdateDraft((current) => ({
                ...current,
                minEmailsDeliveredInput: event.target.value,
              }));
            }}
            type="number"
            value={draft.minEmailsDeliveredInput}
          />
          {minEmailsInvalid ? (
            <p
              className="text-xs text-kumo-danger"
              id={minEmailsErrorId}
              role="alert"
            >
              {t("sunsetMinEmailsError", {
                max: SUNSET_MIN_EMAILS_DELIVERED_MAX,
                min: SUNSET_MIN_EMAILS_DELIVERED_MIN,
              })}
            </p>
          ) : (
            <p className="text-xs text-kumo-subtle">
              {t("sunsetMinEmailsDesc")}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={warningSelectId}
          >
            {t("sunsetWarningLabel")}
          </label>
          <LabeledSelect
            className="w-full"
            id={warningSelectId}
            items={warningItems}
            onValueChange={(value) => {
              if (!Predicate.isString(value)) {
                return;
              }

              onUpdateDraft((current) => ({
                ...current,
                warningDaysBefore:
                  value === NONE_SENTINEL ? null : Math.trunc(Number(value)),
              }));
            }}
            touchTall
            value={
              draft.warningDaysBefore === null
                ? NONE_SENTINEL
                : String(draft.warningDaysBefore)
            }
          >
            {warningOptions.map((option) => (
              <LabeledSelect.Option key={option.value} value={option.value}>
                {option.label}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
          <p className="text-xs text-kumo-subtle">{t("sunsetWarningDesc")}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={actionSelectId}
          >
            {t("sunsetFinalActionLabel")}
          </label>
          <LabeledSelect
            className="w-full"
            id={actionSelectId}
            items={actionItems}
            onValueChange={(value) => {
              if (
                value === "unsubscribe_all_lists" ||
                value === "opt_out" ||
                value === "tag_only"
              ) {
                onUpdateDraft((current) => ({
                  ...current,
                  action: value,
                }));
              }
            }}
            touchTall
            value={draft.action}
          >
            <LabeledSelect.Option value="unsubscribe_all_lists">
              {actionItems.unsubscribe_all_lists}
            </LabeledSelect.Option>
            <LabeledSelect.Option value="opt_out">
              {actionItems.opt_out}
            </LabeledSelect.Option>
            <LabeledSelect.Option value="tag_only">
              {actionItems.tag_only}
            </LabeledSelect.Option>
          </LabeledSelect>
        </div>

        {draft.action === "tag_only" ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={tagSelectId}
            >
              {t("sunsetTagToApplyLabel")}
            </label>
            <LabeledSelect
              className="w-full"
              id={tagSelectId}
              items={tagItems}
              onValueChange={(value) => {
                if (!Predicate.isString(value)) {
                  return;
                }

                const parsedTagId =
                  value === NONE_SENTINEL
                    ? null
                    : (Option.getOrUndefined(decodeTagIdOption(value)) ?? null);

                onUpdateDraft((current) => ({
                  ...current,
                  tagId: parsedTagId,
                }));
              }}
              touchTall
              value={draft.tagId ?? NONE_SENTINEL}
            >
              <LabeledSelect.Option value={NONE_SENTINEL}>
                {tags.length === 0
                  ? t("sunsetNoTagsAvailable")
                  : t("sunsetSelectTag")}
              </LabeledSelect.Option>
              {tags.map((tag) => (
                <LabeledSelect.Option key={tag.id} value={tag.id}>
                  {tag.name}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
            {tags.length === 0 ? (
              <p className="text-xs text-kumo-subtle">
                Create a tag on the{" "}
                <Link
                  className="font-medium text-kumo-strong underline underline-offset-2"
                  to="/tags"
                >
                  {t("tagsTitle")}
                </Link>{" "}
                page before enabling a tag-only policy.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <CardRadioGroup
            legend={t("sunsetBasisLegend")}
            onValueChange={(value) => {
              if (
                value === "verified_human_clicks" ||
                value === "human_clicks_or_non_machine_opens" ||
                value === "clicks_or_opens_with_mpp_caveat"
              ) {
                onUpdateDraft((current) => ({
                  ...current,
                  engagementBasis: value,
                }));
              }
            }}
            value={draft.engagementBasis}
          >
            <Radio.Item
              description={t("sunsetBasisVerifiedDesc")}
              label={t("sunsetBasisVerifiedLabel")}
              value="verified_human_clicks"
            />
            <Radio.Item
              description={t("sunsetBasisClicksOrOpensDesc")}
              label={t("sunsetBasisClicksOrOpensLabel")}
              value="human_clicks_or_non_machine_opens"
            />
            <Radio.Item
              description={t("sunsetBasisAllDesc")}
              label={t("sunsetBasisAllLabel")}
              value="clicks_or_opens_with_mpp_caveat"
            />
          </CardRadioGroup>
        </div>

        {lists.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-kumo-strong">
              {t("sunsetExcludedListsLegend")}
            </legend>
            <p className="text-xs text-kumo-subtle">
              {t("sunsetExcludedListsDesc")}
            </p>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {lists.map((list) => (
                <Checkbox
                  checked={draft.excludedListIds.includes(list.id)}
                  key={list.id}
                  label={list.name}
                  onCheckedChange={(checked) => {
                    toggleExcludedList(list.id, checked);
                  }}
                />
              ))}
            </div>
          </fieldset>
        ) : null}

        <NoticeBanner
          actions={
            <BusyButton
              busy={createWinBackPending}
              busyLabel={t("sunsetWinBackCreating")}
              className={BANNER_SINGLE_ACTION_CLASS}
              onClick={onCreateWinBack}
              size="sm"
              type="button"
              variant="secondary"
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              {t("sunsetWinBackAction")}
            </BusyButton>
          }
          description={t("sunsetWinBackDesc", {
            event: SUNSET_WARNING_EVENT_NAME,
          })}
          title={t("sunsetWinBackTitle")}
          variant="default"
        />
      </SettingsSection>
    </form>
  );
};

const isSunsetDraftDirty = (
  canManage: boolean,
  draft: SunsetDraft | null,
  serverDraft: SunsetDraft | null
) =>
  canManage &&
  serverDraft !== null &&
  draft !== null &&
  !draftsMatch(draft, serverDraft);

/** Organization-level Automated Sunset Policy configuration and run audit page (`/contacts/sunset`). */
export const SunsetPolicyPage = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const t = useT("audience");
  const canManage = hasRole(organization.role, "admin");
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const problemToast = useProblemToast("sunset-win-back");

  const policyQuery = useSunsetPolicy(organization.id, canManage);
  const listsQuery = useLists(organization.id, { enabled: canManage });
  const tagsQuery = useTags(organization.id, { enabled: canManage });
  const updatePolicy = useUpdateSunsetPolicy(organization.id);
  const createWinBack = useCreateSunsetWinBackAutomation(organization.id);

  const serverDraft = useMemo(
    () =>
      policyQuery.data === undefined
        ? null
        : policyToDraft(policyQuery.data.policy),
    [policyQuery.data]
  );

  const [draftOverride, setDraftOverride] = useState<SunsetDraft | null>(null);
  const [confirmBlastRadius, setConfirmBlastRadius] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const draft = draftOverride ?? serverDraft;

  const updateDraft = (updater: (current: SunsetDraft) => SunsetDraft) => {
    if (draft === null) {
      return;
    }

    setDraftOverride(updater(draft));
    setConfirmBlastRadius(false);
    setSubmitError(null);
  };

  const parsedMinEmails =
    draft === null
      ? null
      : parseMinEmailsDelivered(draft.minEmailsDeliveredInput);

  const previewInput: SunsetPolicyConfigInputValue | null = useMemo(() => {
    if (draft === null) {
      return null;
    }

    return {
      action: draft.action,
      engagementBasis: draft.engagementBasis,
      excludedListIds: draft.excludedListIds,
      inactivityDays: draft.inactivityDays,
      minEmailsDelivered:
        parsedMinEmails ?? DEFAULT_SUNSET_MIN_EMAILS_DELIVERED,
      tagId: draft.action === "tag_only" ? draft.tagId : null,
      warningDaysBefore: draft.warningDaysBefore,
    };
  }, [draft, parsedMinEmails]);

  const previewQuery = useSunsetPolicyPreview(
    organization.id,
    previewInput,
    canManage && previewInput !== null
  );

  const isDirty = isSunsetDraftDirty(canManage, draft, serverDraft);

  const guard = useUnsavedChangesGuard(isDirty);

  if (!canManage) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            description={t("sunsetDescription")}
            title={t("sunsetTitle")}
          />
          <EmptyState
            description={t("sunsetAdminRequiredDesc")}
            title={t("sunsetAdminRequiredTitle")}
          />
        </div>
      </PageFrame>
    );
  }

  if (loadingFirstTime(policyQuery)) {
    return <PageAreaLoading label={t("sunsetLoading")} />;
  }

  if (
    failedWithoutRealData(policyQuery) ||
    policyQuery.data === undefined ||
    draft === null
  ) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            description={t("sunsetDescription")}
            title={t("sunsetTitle")}
          />
          <LoadFailed
            onRetry={() => {
              void policyQuery.refetch();
            }}
            retrying={policyQuery.isFetching}
            title={t("sunsetLoadFailed")}
          />
        </div>
      </PageFrame>
    );
  }

  const { policy, recentRuns } = policyQuery.data;
  const preview = previewQuery.data;
  const minEmailsInvalid = parsedMinEmails === null;

  const tagRequiredMissing =
    draft.action === "tag_only" && draft.tagId === null;

  const requiresBlastRadius = preview?.requiresBlastRadiusConfirmation === true;

  const canEnableOrSaveEnabled =
    !minEmailsInvalid &&
    !tagRequiredMissing &&
    (!requiresBlastRadius || confirmBlastRadius);

  const handleSave = (nextEnabled: boolean) => {
    if (updatePolicy.isPending) {
      return;
    }

    const validationError = resolveSaveValidationError({
      confirmBlastRadius,
      nextEnabled,
      parsedMinEmails,
      requiresBlastRadius,
      tagRequiredMissing,
    });

    if (validationError !== null || parsedMinEmails === null) {
      setSubmitError(validationError);

      return;
    }

    setSubmitError(null);

    updatePolicy.mutate(
      {
        action: draft.action,
        confirmBlastRadius: nextEnabled ? confirmBlastRadius : false,
        enabled: nextEnabled,
        engagementBasis: draft.engagementBasis,
        excludedListIds: draft.excludedListIds,
        inactivityDays: draft.inactivityDays,
        minEmailsDelivered: parsedMinEmails,
        tagId: draft.action === "tag_only" ? draft.tagId : null,
        warningDaysBefore: draft.warningDaysBefore,
      },
      {
        onError: (error) => {
          if (
            error instanceof Error &&
            isApiErrorTag(error, "SunsetBlastRadiusConfirmationRequired")
          ) {
            void previewQuery.refetch();
          }

          setSubmitError(
            error instanceof Error
              ? sunsetSaveFailureMessage(error)
              : "Mailquilt couldn’t save your automated sunset policy."
          );
        },
        onSuccess: (saved) => {
          setDraftOverride(null);
          setConfirmBlastRadius(false);
          setSubmitError(null);
          toasts.add({
            title: resolveSaveSuccessTitle(policy.enabled, saved.enabled),
          });
        },
      }
    );
  };

  const runCreateWinBack = () => {
    createWinBack.mutate(undefined, {
      onError: (error) => {
        problemToast.show({ title: winBackFailureMessage(error) });
      },
      onSuccess: (created) => {
        guard.allowNextNavigation();
        toasts.add({ title: `Created draft automation “${created.name}”` });
        void navigate({
          params: { automationId: created.automationId },
          to: "/automations/$automationId",
        });
      },
    });
  };

  const handleCreateWinBack = () => {
    if (createWinBack.isPending) {
      return;
    }

    requestLeaveWithUnsavedChanges(runCreateWinBack, {
      allowNavigation: false,
    });
  };

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={
            <BusyButton
              busy={previewQuery.isFetching}
              busyLabel={t("sunsetRefreshingPreview")}
              onClick={() => {
                void previewQuery.refetch();
              }}
              type="button"
              variant="secondary"
            >
              <ArrowsClockwise aria-hidden="true" className="size-4" />
              {t("sunsetRefreshPreview")}
            </BusyButton>
          }
          description={<SunsetPolicyHeaderDescription policy={policy} />}
          title={t("sunsetTitle")}
        />

        <div className="flex flex-col gap-6">
          <SunsetDryRunBand
            preview={preview}
            requiresBlastRadius={requiresBlastRadius}
          />

          {requiresBlastRadius && preview !== undefined ? (
            <SunsetBlastRadiusBanner
              confirmBlastRadius={confirmBlastRadius}
              inactivityDays={draft.inactivityDays}
              onConfirmChange={(checked) => {
                setConfirmBlastRadius(checked);
                setSubmitError(null);
              }}
              onWidenTo180Days={() => {
                updateDraft((current) => ({
                  ...current,
                  inactivityDays: DEFAULT_SUNSET_INACTIVITY_DAYS,
                }));
              }}
              preview={preview}
            />
          ) : null}

          {submitError === null ? null : (
            <Banner role="alert" variant="error">
              {submitError}
            </Banner>
          )}
        </div>

        <SunsetRulesForm
          canEnableOrSaveEnabled={canEnableOrSaveEnabled}
          createWinBackPending={createWinBack.isPending}
          draft={draft}
          isDirty={isDirty}
          lists={listsQuery.data ?? []}
          minEmailsInvalid={minEmailsInvalid}
          onCreateWinBack={handleCreateWinBack}
          onSave={handleSave}
          onUpdateDraft={updateDraft}
          policy={policy}
          tags={tagsQuery.data ?? []}
          updatePending={updatePolicy.isPending}
        />

        <SettingsSection
          about={t("sunsetRecentRunsAbout")}
          title={t("sunsetRecentRunsTitle")}
        >
          <RecentRunsTable runs={recentRuns} />
        </SettingsSection>
        <UnsavedChangesDialog guard={guard} />
      </div>
    </PageFrame>
  );
};
