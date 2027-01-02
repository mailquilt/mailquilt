import { Button, Input, LinkButton, Switch } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  AB_TEST_RECOMMENDED_PER_VARIANT,
  applyUtmParametersToUrl,
  assessAbTestSamplePower,
  computeAbTestSplit,
  computeSampleSize,
  hasRole,
  isFeedbackCapableConnection,
  ListIdSchema,
  MAX_CAMPAIGN_LISTS,
  MAX_CAMPAIGN_SEGMENTS,
  MAX_LOCALE_VARIANTS,
  RECIPIENT_LOCALE_INFO,
  minimumRecipientsForAbTest,
  ProviderConnectionIdSchema,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  SegmentIdSchema,
} from "@repo/domain";
import type {
  AbTestAxis,
  AbTestWinningMetric,
  List,
  Organization,
  ProviderConnection,
  RecipientLocale,
  Segment,
} from "@repo/domain";
import { Predicate } from "effect";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";

import { formatCount } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
  BdiLocaleName,
  buildLocalePickerOptions,
  LocaleCodeChips,
  parseRecipientLocaleOption,
} from "../i18n/locale-ui.tsx";
import { PlusIcon, WarningIcon, XIcon } from "../icons/icons.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { getTransactionalOnlySmtpPreset } from "../providers/smtp-presets.ts";
import {
  addCampaignLocaleVariant,
  formatAbHoldoutSummary,
  hasAbVariantBContent,
  removeCampaignLocaleVariant,
  setCampaignDefaultLocale,
  switchAbAxisDraft,
} from "./campaign-studio-state.ts";
import type {
  CampaignStudioDraft,
  StudioValidationErrors,
} from "./campaign-studio-state.ts";
import type { useRecipientCount } from "./campaigns-api.ts";
import { failedToCount, TryAgain } from "./list-choice.tsx";
import { WarmupRampFields } from "./warmup-ramp-fields.tsx";

const SHEET_MOTION = "mq-sheet-motion";

const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const LIST_PREFIX = "list:";
const SEGMENT_PREFIX = "segment:";
const NO_PROVIDER_VALUE = "__none__";

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const decodeAudienceValue = (encoded: string) =>
  encoded.startsWith(SEGMENT_PREFIX)
    ? {
        id: SegmentIdSchema.make(encoded.slice(SEGMENT_PREFIX.length)),
        kind: "segment" as const,
      }
    : {
        id: ListIdSchema.make(encoded.slice(LIST_PREFIX.length)),
        kind: "list" as const,
      };

const AudienceChip = ({
  count,
  excluded = false,
  kind,
  name,
  onRemove,
}: {
  readonly count?: number;
  readonly excluded?: boolean;
  readonly kind: "List" | "Segment";
  readonly name: string;
  readonly onRemove: () => void;
}) => (
  <span className="inline-flex max-w-full items-center gap-1.5 rounded border border-kumo-hairline bg-kumo-elevated px-2 py-1 text-xs text-kumo-strong">
    <span
      aria-hidden="true"
      className={`size-2.5 shrink-0 rounded-xs ${excluded ? "bg-(--mq-block-stone)" : "bg-(--mq-block-ink)"}`}
    />
    <span className="min-w-0 truncate font-medium">{name}</span>
    {count === undefined ? null : (
      <span className="shrink-0 text-kumo-subtle tabular-nums">
        {formatCount(count)}
      </span>
    )}
    <button
      aria-label={`Remove ${kind.toLowerCase()} ${name}`}
      className="mq-press -mr-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
      onClick={onRemove}
      type="button"
    >
      <XIcon aria-hidden="true" className="size-3" />
    </button>
  </span>
);

const AudienceCountSummary = ({
  count,
  hasTargets,
}: {
  readonly count: ReturnType<typeof useRecipientCount>;
  readonly hasTargets: boolean;
}) => {
  const tSending = useT("sending");

  if (!hasTargets) {
    return (
      <span className="text-xs text-kumo-subtle">
        {tSending("campaignsStudioChooseListOrSegment")}
      </span>
    );
  }

  if (failedToCount(count)) {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle outline-none"
        tabIndex={-1}
      >
        <span>{tSending("campaignsStudioCouldntCount")}</span>
        <TryAgain
          onRetry={() => {
            void count.refetch();
          }}
          retrying={count.isFetching}
          size="xs"
        />
      </span>
    );
  }

  if (count.isPlaceholderData || count.data === undefined) {
    return (
      <span aria-live="polite" className="text-xs text-kumo-subtle">
        {tSending("campaignsStudioCounting")}
      </span>
    );
  }

  return (
    <span aria-live="polite" className="text-xs text-kumo-subtle tabular-nums">
      {`${formatCount(count.data)} ${count.data === 1 ? "recipient" : "recipients"}`}
    </span>
  );
};

const AudienceSection = ({
  draft,
  lists,
  onChangeDraft,
  organization,
  recipientCount,
  segments,
}: {
  readonly draft: CampaignStudioDraft;
  readonly lists: readonly List[];
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly organization: Organization;
  readonly recipientCount: ReturnType<typeof useRecipientCount>;
  readonly segments: readonly Segment[];
}) => {
  const listById = useMemo(
    () => new Map(lists.map((item) => [item.id, item])),
    [lists]
  );

  const segmentById = useMemo(
    () => new Map(segments.map((item) => [item.id, item])),
    [segments]
  );

  const sendToSelected = useMemo(
    () => [
      ...draft.listIds.map((id) => `${LIST_PREFIX}${id}`),
      ...draft.segmentIds.map((id) => `${SEGMENT_PREFIX}${id}`),
    ],
    [draft.listIds, draft.segmentIds]
  );

  const excludeSelected = useMemo(
    () => [
      ...draft.excludedListIds.map((id) => `${LIST_PREFIX}${id}`),
      ...draft.excludedSegmentIds.map((id) => `${SEGMENT_PREFIX}${id}`),
    ],
    [draft.excludedListIds, draft.excludedSegmentIds]
  );

  const sendToOptions = useMemo<SearchablePickerOption[]>(() => {
    const excludedLists = new Set<string>(draft.excludedListIds);
    const excludedSegs = new Set<string>(draft.excludedSegmentIds);

    return [
      ...lists
        .filter((item) => !excludedLists.has(item.id))
        .map(
          (item) =>
            ({
              detail: formatCount(item.subscriptions.subscribed),
              group: "Lists",
              id: `${LIST_PREFIX}${item.id}`,
              label: item.name,
            }) satisfies SearchablePickerOption
        ),
      ...segments
        .filter((item) => !excludedSegs.has(item.id))
        .map(
          (item) =>
            ({
              group: "Segments",
              id: `${SEGMENT_PREFIX}${item.id}`,
              label: item.name,
            }) satisfies SearchablePickerOption
        ),
    ];
  }, [draft.excludedListIds, draft.excludedSegmentIds, lists, segments]);

  const excludeOptions = useMemo<SearchablePickerOption[]>(() => {
    const includedLists = new Set<string>(draft.listIds);
    const includedSegs = new Set<string>(draft.segmentIds);

    return [
      ...lists
        .filter((item) => !includedLists.has(item.id))
        .map(
          (item) =>
            ({
              detail: formatCount(item.subscriptions.subscribed),
              group: "Lists",
              id: `${LIST_PREFIX}${item.id}`,
              label: item.name,
            }) satisfies SearchablePickerOption
        ),
      ...segments
        .filter((item) => !includedSegs.has(item.id))
        .map(
          (item) =>
            ({
              group: "Segments",
              id: `${SEGMENT_PREFIX}${item.id}`,
              label: item.name,
            }) satisfies SearchablePickerOption
        ),
    ];
  }, [draft.listIds, draft.segmentIds, lists, segments]);

  const toggleSendTo = (encoded: string) => {
    const decoded = decodeAudienceValue(encoded);

    onChangeDraft((current) => {
      if (decoded.kind === "list") {
        const exists = current.listIds.includes(decoded.id);

        if (exists) {
          return {
            ...current,
            listIds: current.listIds.filter((id) => id !== decoded.id),
          };
        }

        if (current.listIds.length >= MAX_CAMPAIGN_LISTS) {
          return current;
        }

        const addedList = lists.find((item) => item.id === decoded.id);

        const autoSampleFirst =
          addedList !== undefined &&
          addedList.lastImportedAt !== null &&
          addedList.lastSentAt === null;

        return {
          ...current,
          excludedListIds: current.excludedListIds.filter(
            (id) => id !== decoded.id
          ),
          listIds: [...current.listIds, decoded.id],
          sampleFirst: autoSampleFirst ? true : current.sampleFirst,
        };
      }

      const exists = current.segmentIds.includes(decoded.id);

      if (exists) {
        return {
          ...current,
          segmentIds: current.segmentIds.filter((id) => id !== decoded.id),
        };
      }

      if (current.segmentIds.length >= MAX_CAMPAIGN_SEGMENTS) {
        return current;
      }

      return {
        ...current,
        excludedSegmentIds: current.excludedSegmentIds.filter(
          (id) => id !== decoded.id
        ),
        segmentIds: [...current.segmentIds, decoded.id],
      };
    });
  };

  const toggleExclude = (encoded: string) => {
    const decoded = decodeAudienceValue(encoded);

    onChangeDraft((current) => {
      if (decoded.kind === "list") {
        const exists = current.excludedListIds.includes(decoded.id);

        if (exists) {
          return {
            ...current,
            excludedListIds: current.excludedListIds.filter(
              (id) => id !== decoded.id
            ),
          };
        }

        if (current.excludedListIds.length >= MAX_CAMPAIGN_LISTS) {
          return current;
        }

        return {
          ...current,
          excludedListIds: [...current.excludedListIds, decoded.id],
        };
      }

      const exists = current.excludedSegmentIds.includes(decoded.id);

      if (exists) {
        return {
          ...current,
          excludedSegmentIds: current.excludedSegmentIds.filter(
            (id) => id !== decoded.id
          ),
        };
      }

      if (current.excludedSegmentIds.length >= MAX_CAMPAIGN_SEGMENTS) {
        return current;
      }

      return {
        ...current,
        excludedSegmentIds: [...current.excludedSegmentIds, decoded.id],
      };
    });
  };

  const hasAnyAudienceOption = lists.length > 0 || segments.length > 0;
  const hasTargets = draft.listIds.length + draft.segmentIds.length > 0;

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-kumo-strong">Who gets it</h3>

      {hasAnyAudienceOption ? (
        <div className="divide-y divide-kumo-hairline rounded-xl border border-kumo-line bg-kumo-base">
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <span className="text-sm font-medium text-kumo-strong">
              Audience
            </span>
            <AudienceCountSummary
              count={recipientCount}
              hasTargets={hasTargets}
            />
          </div>

          <div className="flex flex-col gap-2.5 px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-kumo-strong">
                Send to
              </span>
              <SearchablePicker
                emptyMessage="No lists or segments match."
                label="Filter lists and segments to send to"
                mode="multiple"
                onSelect={toggleSendTo}
                options={sendToOptions}
                searchPlaceholder="Search lists and segments…"
                trigger={
                  <Button
                    className="h-8 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                    icon={PlusIcon}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Add list or segment
                  </Button>
                }
                values={sendToSelected}
              />
            </div>

            {hasTargets ? (
              <div className="flex flex-wrap gap-1.5">
                {draft.listIds.map((id) => {
                  const item = listById.get(id);

                  return (
                    <AudienceChip
                      count={item?.subscriptions.subscribed}
                      key={`in-list-${id}`}
                      kind="List"
                      name={item?.name ?? "Deleted list"}
                      onRemove={() =>
                        onChangeDraft((current) => ({
                          ...current,
                          listIds: current.listIds.filter((c) => c !== id),
                        }))
                      }
                    />
                  );
                })}
                {draft.segmentIds.map((id) => {
                  const item = segmentById.get(id);

                  return (
                    <AudienceChip
                      key={`in-seg-${id}`}
                      kind="Segment"
                      name={item?.name ?? "Deleted segment"}
                      onRemove={() =>
                        onChangeDraft((current) => ({
                          ...current,
                          segmentIds: current.segmentIds.filter(
                            (c) => c !== id
                          ),
                        }))
                      }
                    />
                  );
                })}
              </div>
            ) : null}

            {draft.segmentIds.length > 0 && draft.listIds.length === 0 ? (
              <p className="text-xs leading-relaxed text-kumo-subtle">
                Segment-only sends still reach only contacts who are subscribed
                to at least one list in {organization.name}.
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2.5 px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-kumo-strong">
                Exclude{" "}
                <span className="font-normal text-kumo-subtle">(optional)</span>
              </span>
              <SearchablePicker
                emptyMessage="No lists or segments available to exclude."
                label="Filter lists and segments to exclude"
                mode="multiple"
                onSelect={toggleExclude}
                options={excludeOptions}
                searchPlaceholder="Search lists and segments…"
                trigger={
                  <Button
                    className="h-8 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                    icon={PlusIcon}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Exclude list or segment
                  </Button>
                }
                values={excludeSelected}
              />
            </div>

            {draft.excludedListIds.length + draft.excludedSegmentIds.length >
            0 ? (
              <div className="flex flex-wrap gap-1.5">
                {draft.excludedListIds.map((id) => {
                  const item = listById.get(id);

                  return (
                    <AudienceChip
                      excluded
                      key={`ex-list-${id}`}
                      kind="List"
                      name={item?.name ?? "Deleted list"}
                      onRemove={() =>
                        onChangeDraft((current) => ({
                          ...current,
                          excludedListIds: current.excludedListIds.filter(
                            (c) => c !== id
                          ),
                        }))
                      }
                    />
                  );
                })}
                {draft.excludedSegmentIds.map((id) => {
                  const item = segmentById.get(id);

                  return (
                    <AudienceChip
                      excluded
                      key={`ex-seg-${id}`}
                      kind="Segment"
                      name={item?.name ?? "Deleted segment"}
                      onRemove={() =>
                        onChangeDraft((current) => ({
                          ...current,
                          excludedSegmentIds: current.excludedSegmentIds.filter(
                            (c) => c !== id
                          ),
                        }))
                      }
                    />
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2.5 rounded-xl border border-dashed border-kumo-line px-4 py-3.5">
          <p className="text-xs leading-relaxed text-kumo-subtle">
            No lists or segments yet. Keep writing your draft now, then create a
            list when you’re ready to send.
          </p>
          <LinkButton href="/lists" size="sm" variant="secondary">
            Go to Lists
          </LinkButton>
        </div>
      )}
    </section>
  );
};

const SenderSection = ({
  connections,
  draft,
  errors,
  onChangeDraft,
  organization,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly draft: CampaignStudioDraft;
  readonly errors: StudioValidationErrors;
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly organization: Organization;
}) => {
  const selectedConnection = connections.find(
    (item) => item.id === draft.providerConnectionId
  );

  const canManage = hasRole(organization.role, "admin");

  const transactionalPreset =
    selectedConnection?.provider === "smtp"
      ? getTransactionalOnlySmtpPreset(selectedConnection.smtp.host)
      : undefined;

  const providerItems = useMemo(
    () =>
      Object.fromEntries([
        [NO_PROVIDER_VALUE, "Choose a provider later"],
        ...connections.map((item) => [item.id, item.name] as const),
      ]),
    [connections]
  );

  const handleProviderChange = (nextValue: string) => {
    const nextId =
      nextValue === NO_PROVIDER_VALUE
        ? null
        : ProviderConnectionIdSchema.make(nextValue);

    const nextConnection = connections.find((item) => item.id === nextId);

    onChangeDraft((current) => {
      const prevConnection = connections.find(
        (item) => item.id === current.providerConnectionId
      );

      const shouldFillEmail =
        current.fromEmail.trim() === "" ||
        current.fromEmail === prevConnection?.from.email;

      const shouldFillName =
        current.fromName.trim() === "" ||
        current.fromName === (prevConnection?.from.name ?? "");

      const nextFeedbackCapable =
        nextConnection !== undefined &&
        isFeedbackCapableConnection(nextConnection);

      return {
        ...current,
        fromEmail:
          shouldFillEmail && nextConnection !== undefined
            ? nextConnection.from.email
            : current.fromEmail,
        fromName:
          shouldFillName && nextConnection !== undefined
            ? (nextConnection.from.name ?? "")
            : current.fromName,
        providerConnectionId: nextId,
        sampleFirst: nextFeedbackCapable ? current.sampleFirst : false,
      };
    });
  };

  return (
    <section className="flex flex-col gap-3.5 border-t border-kumo-hairline pt-5">
      <h3 className="text-sm font-semibold text-kumo-strong">From</h3>

      {connections.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-kumo-line px-3.5 py-3">
          <p className="text-xs leading-relaxed text-kumo-subtle">
            No provider connected yet. You can save and edit this draft now,
            then connect Amazon SES, SMTP, Postmark, Mailgun, or SendGrid before
            sending.
          </p>
          {canManage ? (
            <LinkButton href="/providers/new" size="sm" variant="secondary">
              Connect a provider
            </LinkButton>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <LabeledSelect
            className="w-full"
            items={providerItems}
            label="Provider connection"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                handleProviderChange(value);
              }
            }}
            touchTall
            value={draft.providerConnectionId ?? NO_PROVIDER_VALUE}
          >
            <LabeledSelect.Option value={NO_PROVIDER_VALUE}>
              Choose a provider later
            </LabeledSelect.Option>
            {connections.map((item) => (
              <LabeledSelect.Option key={item.id} value={item.id}>
                {item.name}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
          {selectedConnection === undefined ? null : (
            <p className="text-xs text-kumo-subtle">
              Sends as {selectedConnection.from.email} unless changed below.
            </p>
          )}
          {transactionalPreset === undefined ? null : (
            <p className="text-xs text-(--mq-warning-text)">
              {transactionalPreset.label} is intended for transactional email;
              marketing campaigns should use a broadcast provider.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          aria-invalid={errors.fromName === undefined ? undefined : true}
          className={FIELD}
          error={errors.fromName}
          label="From name"
          onChange={(event) =>
            onChangeDraft((current) => ({
              ...current,
              fromName: event.target.value,
            }))
          }
          placeholder={organization.name}
          value={draft.fromName}
        />

        <Input
          aria-invalid={errors.fromEmail === undefined ? undefined : true}
          className={FIELD}
          error={errors.fromEmail}
          inputMode="email"
          label="From email"
          onChange={(event) =>
            onChangeDraft((current) => ({
              ...current,
              fromEmail: event.target.value,
            }))
          }
          placeholder="hello@example.com"
          type="email"
          value={draft.fromEmail}
        />
      </div>

      <Input
        aria-invalid={errors.replyTo === undefined ? undefined : true}
        className={FIELD}
        error={errors.replyTo}
        inputMode="email"
        label="Reply-to email (optional)"
        onChange={(event) =>
          onChangeDraft((current) => ({
            ...current,
            replyTo: event.target.value,
          }))
        }
        placeholder="replies@example.com"
        type="email"
        value={draft.replyTo}
      />
    </section>
  );
};

const SampleFirstControl = ({
  draft,
  feedbackCapable,
  importedTargetList,
  onChangeDraft,
  organization,
  recipientCount,
  selectedConnection,
}: {
  readonly draft: CampaignStudioDraft;
  readonly feedbackCapable: boolean;
  readonly importedTargetList: List | undefined;
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly organization: Organization;
  readonly recipientCount: number | undefined;
  readonly selectedConnection: ProviderConnection | undefined;
}) => {
  const belowMinimum =
    recipientCount !== undefined &&
    recipientCount > 0 &&
    recipientCount < SAMPLE_FIRST_MIN_RECIPIENTS;

  const sampleSize =
    recipientCount !== undefined &&
    recipientCount >= SAMPLE_FIRST_MIN_RECIPIENTS
      ? computeSampleSize(recipientCount)
      : null;

  const disabled = draft.abEnabled || !feedbackCapable || belowMinimum;
  const checked = !disabled && draft.sampleFirst;
  const isAdmin = hasRole(organization.role, "admin");

  const statusNote = (() => {
    if (draft.abEnabled) {
      return null;
    }

    if (!feedbackCapable) {
      if (selectedConnection === undefined) {
        return (
          <p className="mt-1 text-xs text-kumo-subtle">
            Choose a provider connection with bounce and complaint feedback
            configured to enable sample-first sending.
          </p>
        );
      }

      return (
        <p className="mt-1 text-xs text-kumo-subtle">
          Set up a bounce mailbox or feedback webhook on{" "}
          {selectedConnection.name} to enable sample-first sending.{" "}
          {isAdmin ? (
            <a
              className="font-medium text-kumo-strong underline underline-offset-4 hover:text-kumo-default focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
              href={`/providers/${selectedConnection.id}/bounces`}
              rel="noopener noreferrer"
              target="_blank"
            >
              Set up bounce tracking
            </a>
          ) : null}
        </p>
      );
    }

    if (belowMinimum) {
      return (
        <p className="mt-1 text-xs text-kumo-subtle">
          Skipped automatically below {SAMPLE_FIRST_MIN_RECIPIENTS} recipients.
        </p>
      );
    }

    if (checked && importedTargetList !== undefined) {
      return (
        <p className="mt-1 text-xs text-kumo-subtle">
          Defaulted on because “{importedTargetList.name}” was imported and
          hasn’t been sent to yet.
        </p>
      );
    }

    return null;
  })();

  let sampleDescription =
    "Send to 5% first (100–1,000 contacts), wait 30 minutes, and continue automatically if complaints stay under 0.08% and hard bounces under 2.0%.";

  if (draft.abEnabled) {
    sampleDescription = "Unavailable while A/B testing is turned on.";
  } else if (sampleSize !== null) {
    sampleDescription = `Send to ${formatCount(sampleSize)} contacts first, wait 30 minutes, and continue automatically if complaints stay under 0.08% and hard bounces under 2.0%.`;
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor="studio-sample-first"
          id="studio-sample-first-label"
        >
          Sample-first sending
        </label>
        <p className="mt-0.5 text-xs leading-snug text-pretty text-kumo-subtle">
          {sampleDescription}
        </p>
        {statusNote}
      </div>
      <Switch
        aria-labelledby="studio-sample-first-label"
        checked={checked}
        disabled={disabled}
        id="studio-sample-first"
        onCheckedChange={(nextChecked) =>
          onChangeDraft((current) => ({ ...current, sampleFirst: nextChecked }))
        }
      />
    </div>
  );
};

const slugifyUtmCampaign = (subject: string) =>
  subject
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((part) => part !== "")
    .join("-")
    .slice(0, 64);

const AB_SAMPLE_OPTIONS = [10, 20, 30, 40, 50] as const;
const AB_WINDOW_OPTIONS = [1, 2, 4, 8, 12, 24] as const;

const formatAbWindowHours = (hours: number) =>
  `${hours} ${hours === 1 ? "hour" : "hours"}`;

const AB_VARIANT_NAMES = ["Variant A", "Variant B", "Variant C"] as const;

const abVariantNames = (variantCount: number) =>
  Array.from(
    { length: variantCount },
    (_, index) => AB_VARIANT_NAMES[index] ?? `Variant ${index + 1}`
  );

const formatAbSplitSummary = ({
  evaluationWindowHours,
  recipientCount,
  samplePercent,
  variantCount,
  winningMetric,
}: {
  readonly evaluationWindowHours: number;
  readonly recipientCount: number | undefined;
  readonly samplePercent: number;
  readonly variantCount: number;
  readonly winningMetric: AbTestWinningMetric;
}) => {
  const perVariantPct = Math.round(samplePercent / variantCount);
  const holdoutPct = 100 - samplePercent;
  const names = abVariantNames(variantCount);

  const holdoutClause = formatAbHoldoutSummary({
    evaluationWindowHours,
    winningMetric,
  });

  if (recipientCount === undefined || recipientCount === 0) {
    return `Split: ${names.map((name) => `${perVariantPct}% ${name}`).join(", ")}, ${holdoutPct}% ${holdoutClause}.`;
  }

  const split = computeAbTestSplit(recipientCount, samplePercent, variantCount);

  if (!split.valid) {
    const minNeeded = minimumRecipientsForAbTest(samplePercent, variantCount);

    return `At least ${formatCount(minNeeded)} recipients are needed for an A/B test (currently ${formatCount(recipientCount)}).`;
  }

  const holdoutNote = holdoutClause.replace(/^holdout\s+/u, "");

  return `Split: ${names.map((name) => `${perVariantPct}% ${name} (${formatCount(split.perVariant)})`).join(", ")}, ${holdoutPct}% holdout (${formatCount(split.holdoutCount)}) — ${holdoutNote}.`;
};

const formatAbPowerHint = ({
  perVariant,
  winningMetric,
}: {
  readonly perVariant: number;
  readonly winningMetric: AbTestWinningMetric;
}) => {
  const count = formatCount(perVariant);
  const recommended = formatCount(AB_TEST_RECOMMENDED_PER_VARIANT);

  if (winningMetric === "manual") {
    return `Small test slice (${count} per variant): a 1–2 click difference may be noise. Aim for ${recommended}+ per variant for clearer results.`;
  }

  return `Small test slice (${count} per variant): a 1–2 click difference may be noise. Aim for ${recommended}+ per variant, or consider manual winner selection.`;
};

const AB_SAMPLE_ITEMS = Object.fromEntries(
  AB_SAMPLE_OPTIONS.map((pct) => [String(pct), `${pct}% of audience`])
);

const AB_WINDOW_ITEMS = Object.fromEntries(
  AB_WINDOW_OPTIONS.map((hours) => [String(hours), formatAbWindowHours(hours)])
);

const AB_METRIC_ITEMS: Record<AbTestWinningMetric, string> = {
  manual: "Pick winner manually",
  verified_human_ctr: "Verified human clicks",
};

const LanguagesSection = ({
  draft,
  onChangeDraft,
  onSelectLocale,
}: {
  readonly draft: CampaignStudioDraft;
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly onSelectLocale?: ((locale: RecipientLocale) => void) | undefined;
}) => {
  const existing = useMemo(
    () =>
      new Set<RecipientLocale>([
        draft.defaultLocale,
        ...draft.localeVariants.map((variant) => variant.locale),
      ]),
    [draft.defaultLocale, draft.localeVariants]
  );

  const addOptions = useMemo(
    () => buildLocalePickerOptions(existing),
    [existing]
  );

  const totalCount = 1 + draft.localeVariants.length;
  const atLimit = draft.localeVariants.length >= MAX_LOCALE_VARIANTS;
  const addDisabled = draft.abEnabled || atLimit;
  const defaultInfo = RECIPIENT_LOCALE_INFO[draft.defaultLocale];

  const handleAddLocale = (id: string) => {
    const parsed = parseRecipientLocaleOption(id);

    if (parsed === undefined || existing.has(parsed)) {
      return;
    }

    onChangeDraft((current) => addCampaignLocaleVariant(current, parsed));
    onSelectLocale?.(parsed);
  };

  return (
    <section className="flex flex-col gap-3.5 border-t border-kumo-hairline pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-kumo-strong">Languages</h3>
          <SquareChip>{totalCount} active</SquareChip>
        </div>

        {addOptions.length > 0 ? (
          <SearchablePicker
            align="end"
            disabled={addDisabled}
            emptyMessage="No matching language"
            label="Add language"
            mode="single"
            onSelect={handleAddLocale}
            options={addOptions}
            searchPlaceholder="Search 50 languages…"
            trigger={
              <Button
                disabled={addDisabled}
                size="sm"
                type="button"
                variant="secondary"
              >
                <PlusIcon aria-hidden="true" className="size-3.5" />
                <span>Add locale</span>
              </Button>
            }
          />
        ) : null}
      </div>

      {draft.abEnabled ? (
        <p className="text-xs leading-snug text-kumo-subtle">
          Turn off A/B test to add languages.
        </p>
      ) : null}

      <ul className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline">
        <li className="flex items-center justify-between gap-2 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <LocaleCodeChips isDefault locale={draft.defaultLocale} />
            <span className="truncate text-sm font-medium text-kumo-strong">
              <BdiLocaleName locale={draft.defaultLocale} />
            </span>
          </div>
          <span className="shrink-0 text-xs text-kumo-subtle">Fallback</span>
        </li>

        {draft.localeVariants.map((variant) => (
          <li
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
            key={variant.locale}
          >
            <div className="flex min-w-0 items-center gap-2">
              <LocaleCodeChips locale={variant.locale} />
              <span className="truncate text-sm font-medium text-kumo-strong">
                <BdiLocaleName locale={variant.locale} />
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                onClick={() => {
                  onChangeDraft((current) =>
                    setCampaignDefaultLocale(current, variant.locale)
                  );
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                Set as default
              </Button>
              <Button
                aria-label={`Remove ${RECIPIENT_LOCALE_INFO[variant.locale].englishName}`}
                onClick={() => {
                  onChangeDraft((current) =>
                    removeCampaignLocaleVariant(current, variant.locale)
                  );
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <p className="text-xs leading-snug text-pretty text-kumo-subtle">
        Contacts with no matching locale receive {defaultInfo.englishName} (
        {draft.defaultLocale}) with the {defaultInfo.englishName} footer.
      </p>
    </section>
  );
};

const AbTestSection = ({
  draft,
  onChangeDraft,
  onSeedVisualHtmlB,
  recipientCount,
  trackingBlocked,
  visualHtmlA,
}: {
  readonly draft: CampaignStudioDraft;
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly onSeedVisualHtmlB?: ((html: string) => void) | undefined;
  readonly onSelectLocale?: ((locale: RecipientLocale) => void) | undefined;
  readonly recipientCount: number | undefined;
  readonly trackingBlocked: boolean;
  readonly visualHtmlA: string;
}) => {
  const clickConflict =
    draft.abEnabled &&
    draft.abWinningMetric === "verified_human_ctr" &&
    (!draft.trackClicks || trackingBlocked);

  const variantCount = 2 + draft.abExtraVariants.length;

  const split =
    recipientCount !== undefined && recipientCount > 0
      ? computeAbTestSplit(recipientCount, draft.abSamplePercent, variantCount)
      : null;

  const samplePower =
    split !== null && split.valid
      ? assessAbTestSamplePower(split.perVariant)
      : null;

  const splitSummary = formatAbSplitSummary({
    evaluationWindowHours: draft.abEvaluationWindowHours,
    recipientCount,
    samplePercent: draft.abSamplePercent,
    variantCount,
    winningMetric: draft.abWinningMetric,
  });

  const handleToggleAb = (checked: boolean) => {
    onChangeDraft((current) => {
      if (!checked) {
        return { ...current, abEnabled: false };
      }

      const shouldAutoEnableClicks =
        current.abWinningMetric === "verified_human_ctr" &&
        !trackingBlocked &&
        !current.trackClicks;

      return {
        ...current,
        abEnabled: true,
        sampleFirst: false,
        trackClicks: shouldAutoEnableClicks ? true : current.trackClicks,
        warmupEnabled: false,
      };
    });
  };

  const handleChangeAxis = (axis: AbTestAxis) => {
    const shouldSeedVisual =
      axis === "content" &&
      draft.abAxis !== "content" &&
      !hasAbVariantBContent(draft) &&
      draft.format === "visual";

    onChangeDraft((current) => {
      const switched = switchAbAxisDraft(current, axis, visualHtmlA);

      return switched.draft;
    });

    if (shouldSeedVisual) {
      const snapshot = visualHtmlA.trim() === "" ? draft.html : visualHtmlA;
      onSeedVisualHtmlB?.(snapshot);
    }
  };

  return (
    <section className="flex flex-col gap-4 border-t border-kumo-hairline pt-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label
            className="text-sm font-semibold text-kumo-strong"
            htmlFor="studio-ab-enabled"
            id="studio-ab-enabled-label"
          >
            A/B test
          </label>
          <p className="mt-0.5 text-xs leading-snug text-pretty text-kumo-subtle">
            {draft.localeVariants.length > 0
              ? "Remove extra languages to run an A/B test."
              : "Send two variants to a sample of recipients, then send the winner to the rest."}
          </p>
        </div>
        <Switch
          aria-labelledby="studio-ab-enabled-label"
          checked={draft.abEnabled}
          disabled={draft.localeVariants.length > 0}
          id="studio-ab-enabled"
          onCheckedChange={handleToggleAb}
        />
      </div>

      {draft.abEnabled ? (
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-kumo-strong">
              What to test
            </span>
            <Tabs
              listClassName="w-full"
              onValueChange={(value) => {
                if (value === "subject_preheader" || value === "content") {
                  handleChangeAxis(value);
                }
              }}
              tabs={[
                {
                  className: "flex-1 justify-center",
                  label: "Subject & preheader",
                  value: "subject_preheader",
                },
                {
                  className: "flex-1 justify-center",
                  label: "Email content",
                  value: "content",
                },
              ]}
              value={draft.abAxis}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <LabeledSelect
              className="w-full"
              items={AB_SAMPLE_ITEMS}
              label="Test sample"
              onValueChange={(value) => {
                if (!Predicate.isString(value)) {
                  return;
                }

                const parsed = Number(value);

                if (Number.isInteger(parsed)) {
                  onChangeDraft((current) => ({
                    ...current,
                    abSamplePercent: parsed,
                  }));
                }
              }}
              touchTall
              value={String(draft.abSamplePercent)}
            >
              {AB_SAMPLE_OPTIONS.map((pct) => (
                <LabeledSelect.Option key={pct} value={String(pct)}>
                  {pct}% of audience
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>

            <LabeledSelect
              className="w-full"
              items={AB_WINDOW_ITEMS}
              label="Wait window"
              onValueChange={(value) => {
                if (!Predicate.isString(value)) {
                  return;
                }

                const parsed = Number(value);

                if (Number.isInteger(parsed)) {
                  onChangeDraft((current) => ({
                    ...current,
                    abEvaluationWindowHours: parsed,
                  }));
                }
              }}
              touchTall
              value={String(draft.abEvaluationWindowHours)}
            >
              {AB_WINDOW_OPTIONS.map((hours) => (
                <LabeledSelect.Option key={hours} value={String(hours)}>
                  {formatAbWindowHours(hours)}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>

          <div className="flex flex-col gap-1">
            <p className="text-xs leading-snug text-pretty text-kumo-subtle tabular-nums">
              {splitSummary}
            </p>
            {samplePower !== null && samplePower.level !== "adequate" ? (
              <p className="text-xs leading-snug text-pretty text-kumo-subtle tabular-nums">
                {formatAbPowerHint({
                  perVariant: samplePower.perVariant,
                  winningMetric: draft.abWinningMetric,
                })}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <LabeledSelect
              className="w-full"
              items={AB_METRIC_ITEMS}
              label="Winning metric"
              onValueChange={(value) => {
                if (value === "verified_human_ctr" || value === "manual") {
                  onChangeDraft((current) => ({
                    ...current,
                    abWinningMetric: value,
                  }));
                }
              }}
              touchTall
              value={draft.abWinningMetric}
            >
              <LabeledSelect.Option value="verified_human_ctr">
                Verified human clicks
              </LabeledSelect.Option>
              <LabeledSelect.Option value="manual">
                Pick winner manually
              </LabeledSelect.Option>
            </LabeledSelect>
            {draft.abWinningMetric === "verified_human_ctr" ? (
              <p className="text-xs leading-snug text-kumo-subtle">
                Excludes Apple Mail automated opens and security scanners.
              </p>
            ) : (
              <p className="text-xs leading-snug text-kumo-subtle">
                Holdout waits until you choose a winner from the campaign
                report.
              </p>
            )}
          </div>

          {clickConflict ? (
            <div
              className="flex flex-col gap-2.5 rounded-lg border border-kumo-line bg-kumo-elevated p-3 text-xs text-kumo-strong"
              role="alert"
            >
              <div className="flex items-start gap-2">
                <WarningIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-(--mq-warn-text)"
                />
                <p className="leading-snug text-pretty">
                  Enable click tracking to pick a winner by verified human
                  clicks, or switch to manual winner selection.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <Button
                  className="h-8"
                  disabled={trackingBlocked}
                  onClick={() =>
                    onChangeDraft((current) => ({
                      ...current,
                      trackClicks: true,
                    }))
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Enable click tracking
                </Button>
                <Button
                  className="h-8"
                  onClick={() =>
                    onChangeDraft((current) => ({
                      ...current,
                      abWinningMetric: "manual",
                    }))
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Pick winner manually
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

const DeliverySection = ({
  connections,
  draft,
  errors,
  lists,
  onChangeDraft,
  organization,
  recipientCount,
  trackingDomainRequired,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly draft: CampaignStudioDraft;
  readonly errors: StudioValidationErrors;
  readonly lists: readonly List[];
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly organization: Organization;
  readonly recipientCount: number | undefined;
  readonly trackingDomainRequired: boolean;
}) => {
  const selectedConnection = connections.find(
    (item) => item.id === draft.providerConnectionId
  );

  const feedbackCapable =
    selectedConnection !== undefined &&
    isFeedbackCapableConnection(selectedConnection);

  const importedTargetList = useMemo(
    () =>
      lists.find(
        (list) =>
          draft.listIds.includes(list.id) &&
          list.lastImportedAt !== null &&
          list.lastSentAt === null
      ),
    [draft.listIds, lists]
  );

  const trackingVerified =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt !== null;

  const trackingBlocked = trackingDomainRequired && !trackingVerified;

  const utmPreviewUrl = useMemo(() => {
    if (!draft.utmEnabled) {
      return null;
    }

    return applyUtmParametersToUrl("https://example.com/launch", {
      campaign: draft.utmCampaign.trim() || "campaign",
      content: draft.utmContent.trim() === "" ? null : draft.utmContent.trim(),
      enabled: true,
      medium: draft.utmMedium.trim() || "email",
      overwriteExisting: draft.utmOverwriteExisting,
      source: draft.utmSource.trim() || "mailquilt",
      term: draft.utmTerm.trim() === "" ? null : draft.utmTerm.trim(),
    });
  }, [
    draft.utmCampaign,
    draft.utmContent,
    draft.utmEnabled,
    draft.utmMedium,
    draft.utmOverwriteExisting,
    draft.utmSource,
    draft.utmTerm,
  ]);

  return (
    <section className="flex flex-col gap-4 border-t border-kumo-hairline pt-5">
      <div>
        <h3 className="text-sm font-semibold text-kumo-strong">
          Delivery &amp; tracking
        </h3>
        {draft.abEnabled ? (
          <p className="mt-0.5 text-xs leading-snug text-pretty text-kumo-subtle">
            A/B testing replaces Sample-first and warm-up ramp. Automatic bounce
            and complaint pause guardrails stay active.
          </p>
        ) : null}
      </div>

      <SampleFirstControl
        draft={draft}
        feedbackCapable={feedbackCapable}
        importedTargetList={importedTargetList}
        onChangeDraft={onChangeDraft}
        organization={organization}
        recipientCount={recipientCount}
        selectedConnection={selectedConnection}
      />

      <WarmupRampFields
        customLimits={draft.warmupCustomLimits}
        customLimitsError={errors.warmupCustomLimits}
        disabled={draft.abEnabled}
        disabledReason="Unavailable while A/B testing is turned on."
        enabled={draft.warmupEnabled}
        intervalHours={draft.warmupIntervalHours}
        intervalHoursError={errors.warmupIntervalHours}
        onCustomLimitsChange={(value) =>
          onChangeDraft((current) => ({
            ...current,
            warmupCustomLimits: value,
          }))
        }
        onEnabledChange={(checked) =>
          onChangeDraft((current) => ({ ...current, warmupEnabled: checked }))
        }
        onIntervalHoursChange={(value) =>
          onChangeDraft((current) => ({
            ...current,
            warmupIntervalHours: value,
          }))
        }
        onPresetChange={(preset) =>
          onChangeDraft((current) => ({ ...current, warmupPreset: preset }))
        }
        preset={draft.warmupPreset}
        recipientCount={recipientCount}
        sampleFirstActive={feedbackCapable && draft.sampleFirst}
      />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor="studio-track-opens"
            id="studio-track-opens-label"
          >
            Track opens
          </label>
          <p className="mt-0.5 text-xs leading-snug text-pretty text-kumo-subtle">
            Adds a 1×1 tracking pixel. Counts can be inflated by Apple Mail.
          </p>
        </div>
        <Switch
          aria-labelledby="studio-track-opens-label"
          checked={draft.trackOpens}
          disabled={trackingBlocked && !draft.trackOpens}
          id="studio-track-opens"
          onCheckedChange={(checked) =>
            onChangeDraft((current) => ({ ...current, trackOpens: checked }))
          }
        />
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor="studio-track-clicks"
            id="studio-track-clicks-label"
          >
            Track clicks
          </label>
          <p className="mt-0.5 text-xs leading-snug text-pretty text-kumo-subtle">
            Rewrites links to measure human clicks and filter automated
            scanners.
          </p>
        </div>
        <Switch
          aria-labelledby="studio-track-clicks-label"
          checked={draft.trackClicks}
          disabled={trackingBlocked && !draft.trackClicks}
          id="studio-track-clicks"
          onCheckedChange={(checked) =>
            onChangeDraft((current) => ({ ...current, trackClicks: checked }))
          }
        />
      </div>

      {trackingBlocked ? (
        <p className="text-xs text-kumo-subtle">
          {organization.trackingDomain === null
            ? "Hosted installs require a verified tracking domain before open or click tracking can be enabled."
            : `${organization.trackingDomain} isn’t verified yet. Verify it before enabling open or click tracking.`}{" "}
          <a
            className="inline-flex min-h-6 items-center font-medium text-kumo-strong underline underline-offset-4 hover:text-kumo-default focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
            href="/settings/tracking-domain"
          >
            {organization.trackingDomain === null
              ? "Set up tracking domain"
              : "Verify tracking domain"}
          </a>
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor="studio-utm-enabled"
              id="studio-utm-enabled-label"
            >
              Automatic UTM tagging
            </label>
            <p className="mt-0.5 text-xs leading-snug text-pretty text-kumo-subtle">
              Append UTM parameters to links in this email for analytics.
            </p>
          </div>
          <Switch
            aria-labelledby="studio-utm-enabled-label"
            checked={draft.utmEnabled}
            id="studio-utm-enabled"
            onCheckedChange={(checked) =>
              onChangeDraft((current) => ({
                ...current,
                utmCampaign:
                  checked && current.utmCampaign.trim() === ""
                    ? slugifyUtmCampaign(current.subject)
                    : current.utmCampaign,
                utmEnabled: checked,
              }))
            }
          />
        </div>

        {draft.utmEnabled ? (
          <div className="flex flex-col gap-3 border-l-2 border-kumo-hairline pl-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                aria-invalid={errors.utmSource === undefined ? undefined : true}
                className={FIELD}
                error={errors.utmSource}
                label="utm_source"
                onChange={(event) =>
                  onChangeDraft((current) => ({
                    ...current,
                    utmSource: event.target.value,
                  }))
                }
                placeholder="mailquilt"
                value={draft.utmSource}
              />
              <Input
                aria-invalid={errors.utmMedium === undefined ? undefined : true}
                className={FIELD}
                error={errors.utmMedium}
                label="utm_medium"
                onChange={(event) =>
                  onChangeDraft((current) => ({
                    ...current,
                    utmMedium: event.target.value,
                  }))
                }
                placeholder="email"
                value={draft.utmMedium}
              />
            </div>
            <Input
              aria-invalid={errors.utmCampaign === undefined ? undefined : true}
              className={FIELD}
              error={errors.utmCampaign}
              label="utm_campaign"
              onChange={(event) =>
                onChangeDraft((current) => ({
                  ...current,
                  utmCampaign: event.target.value,
                }))
              }
              placeholder="spring-harvest"
              value={draft.utmCampaign}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                aria-invalid={
                  errors.utmContent === undefined ? undefined : true
                }
                className={FIELD}
                error={errors.utmContent}
                label="utm_content (optional)"
                onChange={(event) =>
                  onChangeDraft((current) => ({
                    ...current,
                    utmContent: event.target.value,
                  }))
                }
                value={draft.utmContent}
              />
              <Input
                aria-invalid={errors.utmTerm === undefined ? undefined : true}
                className={FIELD}
                error={errors.utmTerm}
                label="utm_term (optional)"
                onChange={(event) =>
                  onChangeDraft((current) => ({
                    ...current,
                    utmTerm: event.target.value,
                  }))
                }
                value={draft.utmTerm}
              />
            </div>
            {utmPreviewUrl === null ? null : (
              <p className="truncate font-mono text-xs text-kumo-subtle">
                {utmPreviewUrl}
              </p>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
};

const isBlockingOverlay = (node: HTMLElement) =>
  !node.hasAttribute("hidden") &&
  node.getAttribute("aria-hidden") !== "true" &&
  node.getAttribute("aria-modal") !== "false" &&
  !Object.hasOwn(node.dataset, "closed") &&
  !Object.hasOwn(node.dataset, "endingStyle") &&
  node.closest('[role="region"][aria-label="Notifications"]') === null;

const hasOtherOpenOverlay = (popup: HTMLElement | null) => {
  if (typeof document === "undefined") {
    return false;
  }

  for (const node of document.querySelectorAll<HTMLElement>(
    '[role="dialog"], [role="alertdialog"], dialog[open]'
  )) {
    if (popup !== null && (node === popup || popup.contains(node))) {
      continue;
    }

    if (isBlockingOverlay(node)) {
      return true;
    }
  }

  return false;
};

/** Blocks drawer dismissal when a sibling modal dialog or prevented Escape handled the press. */
export const shouldBlockDrawerDismiss = ({
  blockedByDialog,
  details,
  popup,
}: {
  readonly blockedByDialog: boolean;
  readonly details: {
    readonly event?: { readonly defaultPrevented?: boolean };
    readonly reason: string;
  };
  readonly popup: HTMLElement | null;
}) => {
  const blockedByEscape =
    details.reason === "escape-key" &&
    (details.event?.defaultPrevented === true || hasOtherOpenOverlay(popup));

  return blockedByDialog || blockedByEscape;
};

/**
 * Flush-right desktop (`480px`) / swipeable phone bottom sheet (`86dvh`) for
 * Campaign Studio audience, sender identity, and delivery controls. Layered at
 * `z-55`/`z-56` strictly below sibling `ActionDialog`s (`z-60`/`z-61`).
 */
export const CampaignSettingsDrawer = ({
  blockedByDialog = false,
  connections,
  draft,
  errors,
  lists,
  onChangeDraft,
  onOpenChange,
  onSeedVisualHtmlB,
  onSelectLocale,
  open,
  organization,
  recipientCount,
  segments,
  trackingDomainRequired,
  triggerRef,
  visualHtmlA = "",
}: {
  readonly blockedByDialog?: boolean;
  readonly connections: readonly ProviderConnection[];
  readonly draft: CampaignStudioDraft;
  readonly errors: StudioValidationErrors;
  readonly lists: readonly List[];
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSeedVisualHtmlB?: ((html: string) => void) | undefined;
  readonly onSelectLocale?: ((locale: RecipientLocale) => void) | undefined;
  readonly open: boolean;
  readonly organization: Organization;
  readonly recipientCount: ReturnType<typeof useRecipientCount>;
  readonly segments: readonly Segment[];
  readonly trackingDomainRequired: boolean;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
  readonly visualHtmlA?: string;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");

  const isDesktopMedia = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopMedia);
  }

  const isDesktop = openedOnDesktop ?? isDesktopMedia;

  const hasTargets = draft.listIds.length + draft.segmentIds.length > 0;

  const countedRecipientCount =
    hasTargets && !recipientCount.isPlaceholderData && !recipientCount.isError
      ? recipientCount.data
      : undefined;

  const handleDrawerOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    if (
      !nextOpen &&
      shouldBlockDrawerDismiss({
        blockedByDialog,
        details,
        popup: popupRef.current,
      })
    ) {
      details.cancel();

      return;
    }

    onOpenChange(nextOpen);
  };

  return (
    <Drawer.Root
      onOpenChange={handleDrawerOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setOpenedOnDesktop(null);
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className={
            isDesktop
              ? "fixed inset-0 z-56 flex justify-end"
              : "fixed inset-0 z-56 flex items-end"
          }
        >
          <Drawer.Popup
            className={
              isDesktop
                ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(480px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
            }
            finalFocus={() => resolveFinalFocus(triggerRef.current)}
            initialFocus={() => (isDesktop ? true : popupRef.current)}
            ref={popupRef}
          >
            {isDesktop ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}

            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
              <div className="min-w-0 flex-1">
                <Drawer.Title className="font-display text-display-xs font-semibold text-kumo-strong">
                  {tSending("campaignsStudioSettingsTitle")}
                </Drawer.Title>
                <Drawer.Description className="mt-0.5 text-xs leading-snug text-kumo-subtle">
                  {tSending("campaignsStudioSettingsDescription")}
                </Drawer.Description>
              </div>
              <Drawer.Close
                aria-label={tCommon("close")}
                className="mq-press -mt-0.5 -mr-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Drawer.Close>
            </div>

            <Drawer.Content className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-5 pt-4 pb-6 max-sm:px-4 max-sm:pt-3.5 max-sm:pb-6">
              <AudienceSection
                draft={draft}
                lists={lists}
                onChangeDraft={onChangeDraft}
                organization={organization}
                recipientCount={recipientCount}
                segments={segments}
              />
              <SenderSection
                connections={connections}
                draft={draft}
                errors={errors}
                onChangeDraft={onChangeDraft}
                organization={organization}
              />
              <LanguagesSection
                draft={draft}
                onChangeDraft={onChangeDraft}
                onSelectLocale={onSelectLocale}
              />
              <AbTestSection
                draft={draft}
                onChangeDraft={onChangeDraft}
                onSeedVisualHtmlB={onSeedVisualHtmlB}
                recipientCount={countedRecipientCount}
                trackingBlocked={
                  trackingDomainRequired &&
                  !(
                    organization.trackingDomain !== null &&
                    organization.trackingDomainVerifiedAt !== null
                  )
                }
                visualHtmlA={visualHtmlA}
              />
              <DeliverySection
                connections={connections}
                draft={draft}
                errors={errors}
                lists={lists}
                onChangeDraft={onChangeDraft}
                organization={organization}
                recipientCount={countedRecipientCount}
                trackingDomainRequired={trackingDomainRequired}
              />
            </Drawer.Content>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-sm:px-4 max-sm:pt-3 max-sm:pb-sheet-bottom">
              <Button
                className="h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                onClick={() => onOpenChange(false)}
                type="button"
                variant="primary"
              >
                {tSending("campaignsStudioSettingsDone")}
              </Button>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
