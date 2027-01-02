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
import {
  ArrowsClockwise,
  PlusIcon,
  WarningCircleIcon,
} from "../../icons/icons.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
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

const ACTION_ITEMS: Record<SunsetAction, string> = {
  opt_out: "Opt out of all marketing email",
  tag_only: "Apply tag only",
  unsubscribe_all_lists: "Unsubscribe from all lists",
};

const RUN_STATUS_META: Record<
  SunsetPolicyRunStatus,
  { readonly label: string; readonly tone: QuiltStatusTone }
> = {
  completed: { label: "Completed", tone: "ok" },
  failed: { label: "Failed", tone: "danger" },
  running: { label: "Running", tone: "slot" },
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

const policyStatusIndicator = (policy: SunsetPolicy) => {
  if (policy.enabled) {
    return { label: "Enabled", tone: "ok" as const };
  }

  if (policy.id === null) {
    return { label: "Not configured", tone: "grey" as const };
  }

  return { label: "Paused", tone: "slot" as const };
};

const SunsetPolicyHeaderDescription = ({
  policy,
}: {
  readonly policy: SunsetPolicy;
}) => {
  const statusMeta = policyStatusIndicator(policy);

  return (
    <span className="flex flex-col gap-2">
      <span>
        Automatically warn and remove or tag inactive contacts using verified
        engagement signals.
      </span>
      <span className="inline-flex items-center gap-2 text-sm text-kumo-default">
        <QuiltStatusBlock tone={statusMeta.tone} />
        <span className="font-medium text-kumo-strong">{statusMeta.label}</span>
        {policy.lastRunAt === null ? null : (
          <span className="text-kumo-subtle tabular-nums">
            Last run {formatUtcTimestamp(policy.lastRunAt)}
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
}) => (
  <dl
    aria-label="Sunset dry-run impact preview"
    className="grid grid-cols-2 border-y border-kumo-hairline sm:grid-cols-4 sm:divide-x sm:divide-kumo-hairline"
  >
    <div className="py-4 pr-4 max-sm:border-r max-sm:border-kumo-hairline sm:pr-6">
      <dt className="text-xs text-kumo-subtle">Matching inactive</dt>
      <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
        {preview === undefined ? "0" : formatCount(preview.matchingCount)}
      </dd>
      <dd className="mt-1 text-xs text-kumo-subtle">Eligible on next run</dd>
    </div>

    <div className="py-4 pl-4 sm:px-6">
      <dt className="text-xs text-kumo-subtle">Share of subscribed</dt>
      <dd
        className={`mt-1.5 font-display text-2xl font-semibold tabular-nums ${
          requiresBlastRadius ? "text-kumo-danger" : "text-kumo-strong"
        }`}
      >
        {preview === undefined ? "0%" : formatPercentage(preview.percentage)}
      </dd>
      <dd className="mt-1 text-xs text-kumo-subtle tabular-nums">
        of {preview === undefined ? "0" : formatCount(preview.subscribedTotal)}{" "}
        subscribed
      </dd>
    </div>

    <div className="py-4 pr-4 max-sm:border-t max-sm:border-r max-sm:border-kumo-hairline sm:px-6">
      <dt className="text-xs text-kumo-subtle">In win-back window</dt>
      <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
        {preview === undefined ? "0" : formatCount(preview.inWinBackWindow)}
      </dd>
      <dd className="mt-1 text-xs text-kumo-subtle">Warned, awaiting click</dd>
    </div>

    <div className="py-4 pl-4 max-sm:border-t max-sm:border-kumo-hairline sm:pl-6">
      <dt className="text-xs text-kumo-subtle">Skipped (snoozed)</dt>
      <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
        {preview === undefined ? "0" : formatCount(preview.skippedSnoozed)}
      </dd>
      <dd className="mt-1 text-xs text-kumo-subtle">Paused by recipient</dd>
    </div>
  </dl>
);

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
}) => (
  <Banner role="alert" variant="error">
    <div className="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2.5 sm:grid-cols-[1rem_minmax(0,1fr)_auto]">
      <WarningCircleIcon
        aria-hidden="true"
        className="col-start-1 row-start-1 mt-0.5 size-4 shrink-0 sm:row-span-2 sm:self-start"
      />
      <p className="col-start-2 row-start-1 text-base leading-snug font-semibold wrap-anywhere">
        High impact: over 50% of subscribed contacts match
      </p>
      <div className="col-start-2 -col-end-1 row-start-2 mt-1 flex flex-col gap-3 text-sm leading-snug text-pretty wrap-anywhere sm:col-span-1 sm:col-start-2 sm:row-start-2">
        <p>
          {formatCount(preview.matchingCount)} of{" "}
          {formatCount(preview.subscribedTotal)} subscribed contacts (
          {formatPercentage(preview.percentage)}) match these rules. Confirm
          before enabling so you do not remove active subscribers by mistake.
        </p>
        <Checkbox
          checked={confirmBlastRadius}
          label="I understand this policy matches more than 50% of subscribed contacts"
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
            Widen to 180 days
          </Button>
        </div>
      ) : null}
    </div>
  </Banner>
);

const RecentRunsTable = ({
  runs,
}: {
  readonly runs: readonly SunsetPolicyRun[];
}) => {
  if (runs.length === 0) {
    return (
      <div className="rounded-lg border border-kumo-hairline bg-kumo-elevated px-4 py-5 text-sm text-kumo-subtle">
        No runs yet. Once enabled, Mailquilt evaluates this policy daily at
        04:00 UTC.
      </div>
    );
  }

  return (
    <TableRegion label="Recent sunset runs">
      <Table>
        <Table.Header>
          <Table.Row>
            <Table.Head>Date (UTC)</Table.Head>
            <Table.Head className="text-right">Evaluated</Table.Head>
            <Table.Head className="text-right">Warned</Table.Head>
            <Table.Head className="text-right">Action taken</Table.Head>
            <Table.Head>Status</Table.Head>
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
                  {formatCount(run.evaluatedCount)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatCount(run.warnedCount)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatCount(run.sunsettedCount)}
                </Table.Cell>
                <Table.Cell className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-2 text-sm text-kumo-default">
                    <QuiltStatusBlock tone={statusMeta.tone} />
                    <span>{statusMeta.label}</span>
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
  const inactivitySelectId = useId();
  const warningSelectId = useId();
  const actionSelectId = useId();
  const tagSelectId = useId();
  const minEmailsInputId = useId();
  const minEmailsLabelId = useId();
  const minEmailsErrorId = useId();

  const inactivityValues = new Set<number>(INACTIVITY_WINDOW_PRESETS);
  inactivityValues.add(draft.inactivityDays);

  const inactivityOptions = Arr.sort([...inactivityValues], Order.Number).map(
    (days) => ({ label: `${days} days`, value: String(days) })
  );

  const inactivityItems = Object.fromEntries(
    inactivityOptions.map((option) => [option.value, option.label])
  );

  const warningValues = new Set<number>(WARNING_WINDOW_PRESETS);

  if (draft.warningDaysBefore !== null) {
    warningValues.add(draft.warningDaysBefore);
  }

  const warningOptions = [
    { label: "No warning (act immediately)", value: NONE_SENTINEL },
    ...Arr.sort([...warningValues], Order.Number).map((days) => ({
      label: `${days} days before sunset`,
      value: String(days),
    })),
  ];

  const warningItems = Object.fromEntries(
    warningOptions.map((option) => [option.value, option.label])
  );

  const tagItems = Object.fromEntries([
    [NONE_SENTINEL, tags.length === 0 ? "No tags available" : "Select a tag"],
    ...tags.map((tag) => [tag.id, tag.name] as const),
  ]);

  let secondaryFooterButton: React.ReactNode = null;

  if (policy.enabled) {
    secondaryFooterButton = (
      <BusyButton
        busy={updatePending}
        busyLabel="Pausing policy"
        className="max-sm:w-full max-sm:justify-center"
        onClick={() => {
          onSave(false);
        }}
        type="button"
        variant="secondary"
      >
        Pause policy
      </BusyButton>
    );
  } else if (isDirty) {
    secondaryFooterButton = (
      <BusyButton
        busy={updatePending}
        busyLabel="Saving draft"
        className="max-sm:w-full max-sm:justify-center"
        disabled={minEmailsInvalid}
        onClick={() => {
          onSave(false);
        }}
        type="button"
        variant="secondary"
      >
        Save draft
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
        about="Choose when inactive subscribers are warned and what happens if they do not re-engage. Freshly subscribed and snoozed contacts are always skipped."
        footer={
          <>
            {secondaryFooterButton}
            <BusyButton
              busy={updatePending}
              busyLabel={
                policy.enabled ? "Saving changes" : "Enabling sunset policy"
              }
              className="max-sm:w-full max-sm:justify-center"
              disabled={!canEnableOrSaveEnabled}
              type="submit"
              variant="primary"
            >
              {policy.enabled ? "Save changes" : "Enable sunset policy"}
            </BusyButton>
          </>
        }
        title="Inactivity rules"
      >
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={inactivitySelectId}
          >
            Inactivity window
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
            Contacts whose newest subscription is younger than this window are
            never sunsetted.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={minEmailsInputId}
            id={minEmailsLabelId}
          >
            Minimum emails delivered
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
              Enter a whole number between {SUNSET_MIN_EMAILS_DELIVERED_MIN} and{" "}
              {SUNSET_MIN_EMAILS_DELIVERED_MAX}.
            </p>
          ) : (
            <p className="text-xs text-kumo-subtle">
              Require at least this many delivered emails before considering a
              contact inactive.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={warningSelectId}
          >
            Pre-sunset warning window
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
          <p className="text-xs text-kumo-subtle">
            Give inactive contacts time to click a win-back email before the
            final sunset action runs.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={actionSelectId}
          >
            Final sunset action
          </label>
          <LabeledSelect
            className="w-full"
            id={actionSelectId}
            items={ACTION_ITEMS}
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
              {ACTION_ITEMS.unsubscribe_all_lists}
            </LabeledSelect.Option>
            <LabeledSelect.Option value="opt_out">
              {ACTION_ITEMS.opt_out}
            </LabeledSelect.Option>
            <LabeledSelect.Option value="tag_only">
              {ACTION_ITEMS.tag_only}
            </LabeledSelect.Option>
          </LabeledSelect>
        </div>

        {draft.action === "tag_only" ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={tagSelectId}
            >
              Tag to apply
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
                {tags.length === 0 ? "No tags available" : "Select a tag"}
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
                  Tags
                </Link>{" "}
                page before enabling a tag-only policy.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <CardRadioGroup
            legend="Engagement signal basis"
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
              description="Ignores security scanner bot clicks and Apple Mail Privacy Protection machine opens."
              label="Verified human clicks (recommended)"
              value="verified_human_clicks"
            />
            <Radio.Item
              description="Keeps contacts active if they have a verified human click or an open not flagged as machine prefetch."
              label="Verified human clicks or non-machine opens"
              value="human_clicks_or_non_machine_opens"
            />
            <Radio.Item
              description="Broadest retention. Apple Mail Privacy Protection machine opens will keep contacts active."
              label="Any click or open (includes Apple MPP)"
              value="clicks_or_opens_with_mpp_caveat"
            />
          </CardRadioGroup>
        </div>

        {lists.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-kumo-strong">
              Excluded lists (optional)
            </legend>
            <p className="text-xs text-kumo-subtle">
              Contacts subscribed to any selected list are never warned or
              sunsetted.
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
              busyLabel="Creating win-back automation"
              className={BANNER_SINGLE_ACTION_CLASS}
              onClick={onCreateWinBack}
              size="sm"
              type="button"
              variant="secondary"
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              Create win-back automation
            </BusyButton>
          }
          description={`When a warning window is set, Mailquilt emits the ${SUNSET_WARNING_EVENT_NAME} event once per inactivity cycle and cancels the warning automatically if the contact records a verified human click.`}
          title="Send a win-back email before sunsetting"
          variant="default"
        />
      </SettingsSection>
    </form>
  );
};

/** Organization-level Automated Sunset Policy configuration and run audit page (`/contacts/sunset`). */
export const SunsetPolicyPage = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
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

  if (!canManage) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            description="Automatically warn and remove or tag inactive contacts using verified engagement signals."
            title="Automated sunset"
          />
          <EmptyState
            description="Only organization admins and owners can view or configure automated sunset policies."
            title="Admin access required"
          />
        </div>
      </PageFrame>
    );
  }

  if (loadingFirstTime(policyQuery)) {
    return <PageAreaLoading label="Loading automated sunset policy" />;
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
            description="Automatically warn and remove or tag inactive contacts using verified engagement signals."
            title="Automated sunset"
          />
          <LoadFailed
            onRetry={() => {
              void policyQuery.refetch();
            }}
            retrying={policyQuery.isFetching}
            title="Couldn’t load automated sunset policy"
          />
        </div>
      </PageFrame>
    );
  }

  const { policy, recentRuns } = policyQuery.data;
  const preview = previewQuery.data;
  const isDirty = serverDraft !== null && !draftsMatch(draft, serverDraft);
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

  const handleCreateWinBack = () => {
    if (createWinBack.isPending) {
      return;
    }

    createWinBack.mutate(undefined, {
      onError: (error) => {
        problemToast.show({
          title:
            error instanceof Error
              ? winBackFailureMessage(error)
              : "Mailquilt couldn’t create the win-back automation.",
        });
      },
      onSuccess: (created) => {
        toasts.add({ title: `Created draft automation “${created.name}”` });
        void navigate({
          params: { automationId: created.automationId },
          to: "/automations/$automationId",
        });
      },
    });
  };

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={
            <BusyButton
              busy={previewQuery.isFetching}
              busyLabel="Refreshing preview"
              onClick={() => {
                void previewQuery.refetch();
              }}
              type="button"
              variant="secondary"
            >
              <ArrowsClockwise aria-hidden="true" className="size-4" />
              Refresh preview
            </BusyButton>
          }
          description={<SunsetPolicyHeaderDescription policy={policy} />}
          title="Automated sunset"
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
          about="Daily sunset evaluations run automatically at 04:00 UTC when enabled."
          title="Recent runs"
        >
          <RecentRunsTable runs={recentRuns} />
        </SettingsSection>
      </div>
    </PageFrame>
  );
};
