import {
  Banner,
  Button,
  Input,
  LinkButton,
  Switch,
  Textarea,
} from "@cloudflare/kumo";
import {
  applyUtmParametersToUrl,
  CampaignFormatSchema,
  CampaignHtml,
  CampaignPreheader,
  noNulCharacters,
  CampaignSubject,
  computeSampleSize,
  ExcludedListIds,
  ExcludedSegmentIds,
  isFeedbackCapableConnection,
  ListIdSchema,
  MailAddress,
  campaignHtmlBytes,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_CAMPAIGN_LISTS,
  MAX_CAMPAIGN_PREHEADER_LENGTH,
  MAX_CAMPAIGN_SEGMENTS,
  parseCustomWarmupLimits,
  ProviderConnectionIdSchema,
  renderMarkdownEmailHtml,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  SAMPLE_FIRST_WAIT_MINUTES,
  SegmentIdSchema,
  SenderNameInput,
  UtmParamValue,
  WarmupRampPresetSchema,
  hasRole,
} from "@repo/domain";
import type {
  Campaign,
  CampaignDraft,
  CampaignFormat,
  CampaignWarmupRampInput,
  List,
  Organization,
  ProviderConnection,
  Segment,
  SegmentId,
  Template,
  UtmConfig,
  WarmupRampPreset,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { DateTime, Schema } from "effect";
import type { Types } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { useContactFields } from "../audience/audience-api.ts";
import { formatCount } from "../audience/format.ts";
import { useFieldError } from "../forms/field-error.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import {
  ArrowSquareOutIcon,
  LayoutIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import { getTransactionalOnlySmtpPreset } from "../providers/smtp-presets.ts";
import { InsertContentBlockButton } from "../templates/content-blocks-dialog.tsx";
import {
  buildMergeTagOptions,
  insertTokenAtCursor,
  literalFallbackWarning,
  MergeTagInsertPopover,
} from "../templates/merge-tag-insert.tsx";
import type { MergeTagOption } from "../templates/merge-tag-insert.tsx";
import { AppleLintNotice } from "./apple-lint-notice.tsx";
import { formatMoment } from "./campaign-dates.ts";
import { CampaignPreviewFrame } from "./campaign-preview.tsx";
import { CampaignTemplatePickerDialog } from "./campaign-template-picker-dialog.tsx";
import { useRecipientCount } from "./campaigns-api.ts";
import { EmailClipMeter } from "./email-clip-meter.tsx";
import { EmailPreflightCard } from "./email-preflight-card.tsx";
import { AudienceCard, failedToCount } from "./list-choice.tsx";
import {
  parseWarmupIntervalHours,
  WARMUP_INTERVAL_DEFAULT_HOURS,
  WARMUP_INTERVAL_ERROR,
  WarmupRampFields,
} from "./warmup-ramp-fields.tsx";

const KIB = 1024;
const EMPTY_SEGMENTS: readonly Segment[] = [];

const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const CampaignFormValues = Schema.Struct({
  excludedListIds: Schema.Array(ListIdSchema),
  excludedSegmentIds: Schema.Array(SegmentIdSchema),
  format: CampaignFormatSchema,
  fromEmail: MailAddress,
  fromName: SenderNameInput,
  html: Schema.String,
  listIds: Schema.Array(ListIdSchema),
  markdown: Schema.String,
  preheader: Schema.Trim,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  replyTo: Schema.Trim,
  sampleFirst: Schema.Boolean,
  segmentIds: Schema.Array(SegmentIdSchema),
  subject: CampaignSubject,
  trackClicks: Schema.Boolean,
  trackOpens: Schema.Boolean,
  utmCampaign: Schema.Trim,
  utmContent: Schema.Trim,
  utmEnabled: Schema.Boolean,
  utmMedium: Schema.Trim,
  utmOverwriteExisting: Schema.Boolean,
  utmSource: Schema.Trim,
  utmTerm: Schema.Trim,
  warmupCustomLimits: Schema.Trim,
  warmupEnabled: Schema.Boolean,
  warmupIntervalHours: Schema.Trim,
  warmupPreset: WarmupRampPresetSchema,
});

const decodeValues = Schema.decodeSync(CampaignFormValues);

const mailAddress = Schema.toStandardSchemaV1(MailAddress)["~standard"];

const campaignPreheader =
  Schema.toStandardSchemaV1(CampaignPreheader)["~standard"];

const issue = (message: string) => ({ message });

const optionalAddressIssue = (value: string) => {
  if (value.trim() === "") {
    return;
  }

  const result = mailAddress.validate(value);

  return result instanceof Promise ? undefined : result.issues?.at(0);
};

const optionalPreheaderIssue = (value: string) => {
  if (value.trim() === "") {
    return;
  }

  const result = campaignPreheader.validate(value);

  return result instanceof Promise ? undefined : result.issues?.at(0);
};

const utmParamValidator = Schema.toStandardSchemaV1(UtmParamValue)["~standard"];

const requiredUtmParamIssue = (
  enabled: boolean,
  value: string,
  emptyMessage: string
) => {
  if (!enabled) {
    return;
  }

  if (value.trim() === "") {
    return issue(emptyMessage);
  }

  const result = utmParamValidator.validate(value);

  return result instanceof Promise ? undefined : result.issues?.at(0);
};

const optionalUtmParamIssue = (enabled: boolean, value: string) => {
  if (!enabled || value.trim() === "") {
    return;
  }

  const result = utmParamValidator.validate(value);

  return result instanceof Promise ? undefined : result.issues?.at(0);
};

// WARNING: every rule is a field validator; TanStack skips form-level validators while any field has an error, so their errors would arrive a round later.
const campaignHtmlValidator =
  Schema.toStandardSchemaV1(CampaignHtml)["~standard"];

const MAX_CAMPAIGN_MARKDOWN_BYTES = 512 * 1024;

const CampaignMarkdownSchema = Schema.String.check(
  Schema.makeFilter((markdown) => markdown.trim() !== "", {
    message: "Enter the email’s Markdown.",
  }),
  noNulCharacters,
  Schema.makeFilter(
    (markdown) => campaignHtmlBytes(markdown) <= MAX_CAMPAIGN_MARKDOWN_BYTES,
    { message: "The Markdown is too large to save. Keep it under 512 KB." }
  )
);

const campaignMarkdownValidator = Schema.toStandardSchemaV1(
  CampaignMarkdownSchema
)["~standard"];

const CHECKS = {
  excludedListIds: { onSubmit: Schema.toStandardSchemaV1(ExcludedListIds) },
  excludedSegmentIds: {
    onSubmit: Schema.toStandardSchemaV1(ExcludedSegmentIds),
  },
  fromEmail: { onSubmit: Schema.toStandardSchemaV1(MailAddress) },
  fromName: { onSubmit: Schema.toStandardSchemaV1(SenderNameInput) },
  html: {
    onSubmit: ({
      fieldApi,
      value,
    }: {
      fieldApi: AnyFieldApi;
      value: string;
    }) => {
      if (fieldApi.form.getFieldValue("format") === "markdown") {
        return;
      }

      const result = campaignHtmlValidator.validate(value);

      return result instanceof Promise ? undefined : result.issues?.at(0);
    },
  },
  listIds: {
    onSubmit: ({
      fieldApi,
      value,
    }: {
      fieldApi: AnyFieldApi;
      value: readonly string[];
    }) => {
      const segIds: readonly string[] =
        fieldApi.form.getFieldValue("segmentIds") ?? [];

      if (value.length === 0 && segIds.length === 0) {
        return issue("Choose at least one list or segment to send to.");
      }

      if (value.length > MAX_CAMPAIGN_LISTS) {
        return issue(`Choose at most ${MAX_CAMPAIGN_LISTS} lists to send to.`);
      }
    },
  },
  preheader: {
    onSubmit: ({ value }: { value: string }) => optionalPreheaderIssue(value),
  },
  replyTo: {
    onSubmit: ({ value }: { value: string }) => optionalAddressIssue(value),
  },
  segmentIds: {
    onSubmit: ({ value }: { value: readonly string[] }) => {
      if (value.length > MAX_CAMPAIGN_SEGMENTS) {
        return issue(
          `Choose at most ${MAX_CAMPAIGN_SEGMENTS} segments to send to.`
        );
      }
    },
  },
  subject: { onSubmit: Schema.toStandardSchemaV1(CampaignSubject) },
  warmupCustomLimits: {
    onSubmit: ({
      fieldApi,
      value,
    }: {
      fieldApi: AnyFieldApi;
      value: string;
    }) => {
      const enabled: boolean =
        fieldApi.form.getFieldValue("warmupEnabled") === true;

      const preset: WarmupRampPreset =
        fieldApi.form.getFieldValue("warmupPreset") ?? "standard";

      if (!enabled || preset !== "custom") {
        return;
      }

      const parsed = parseCustomWarmupLimits(value);

      if (!parsed.ok) {
        return issue(parsed.message);
      }
    },
  },
  warmupIntervalHours: {
    onSubmit: ({
      fieldApi,
      value,
    }: {
      fieldApi: AnyFieldApi;
      value: string;
    }) => {
      const enabled: boolean =
        fieldApi.form.getFieldValue("warmupEnabled") === true;

      if (!enabled) {
        return;
      }

      if (parseWarmupIntervalHours(value) === null) {
        return issue(WARMUP_INTERVAL_ERROR);
      }
    },
  },
};

type Tab = "html" | "markdown" | "preview";

const only = <T,>(items: readonly T[]) =>
  items.length === 1 ? items.at(0) : undefined;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const isNewlyImportedList = (list: List) =>
  list.lastImportedAt !== null &&
  (list.lastSentAt === null ||
    DateTime.isGreaterThan(list.lastImportedAt, list.lastSentAt));

const newlyImportedTargets = (
  selectedIds: readonly string[],
  lists: readonly List[]
) =>
  lists.filter(
    (list) => selectedIds.includes(list.id) && isNewlyImportedList(list)
  );

const formatImportedAgo = (at: DateTime.Utc) => {
  const diffMs = Math.max(0, Date.now() - DateTime.toEpochMillis(at));

  if (diffMs < MINUTE_MS) {
    return "just now";
  }

  if (diffMs < HOUR_MS) {
    const minutes = Math.round(diffMs / MINUTE_MS);

    return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  }

  if (diffMs < DAY_MS) {
    const hours = Math.round(diffMs / HOUR_MS);

    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  return formatMoment(at);
};

const sampleFirstDescription = ({
  canManage,
  connection,
  effectiveChecked,
  hasConnections,
  importedLists,
  recipientCount,
  tooSmall,
}: {
  readonly canManage: boolean;
  readonly connection: ProviderConnection | undefined;
  readonly effectiveChecked: boolean;
  readonly hasConnections: boolean;
  readonly importedLists: readonly List[];
  readonly recipientCount: number | undefined;
  readonly tooSmall: boolean;
}) => {
  if (connection === undefined) {
    return hasConnections
      ? "Choose a connection that reports bounces and complaints to enable sample-first sending."
      : "Connect a provider that reports bounces and complaints to enable sample-first sending.";
  }

  if (!isFeedbackCapableConnection(connection)) {
    const setupTarget =
      connection.provider === "smtp"
        ? "a bounce mailbox or feedback webhook"
        : "bounce and complaint webhooks";

    if (canManage) {
      return (
        <>
          Set up {setupTarget} on {connection.name} to enable sample-first
          sending.{" "}
          <a
            className="inline-flex items-center gap-1 rounded-sm font-medium text-kumo-strong underline decoration-kumo-hairline underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            href={`/providers/${connection.id}/bounces`}
            rel="noopener noreferrer"
            target="_blank"
          >
            Set up bounce tracking
            <ArrowSquareOutIcon
              aria-hidden="true"
              className="size-3.5 shrink-0"
            />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </>
      );
    }

    return `Ask an organization admin or owner to set up ${setupTarget} on ${connection.name} to enable sample-first sending.`;
  }

  if (tooSmall && recipientCount !== undefined) {
    return `Skipped automatically below ${formatCount(SAMPLE_FIRST_MIN_RECIPIENTS)} recipients. This campaign will send to all ${formatCount(recipientCount)} ${recipientCount === 1 ? "contact" : "contacts"} at once.`;
  }

  if (!effectiveChecked) {
    return `Send a 5% test slice (100–1,000 contacts) and wait ${SAMPLE_FIRST_WAIT_MINUTES} min. The rest sends only if complaints stay under 0.08% and hard bounces under 2.0%.`;
  }

  const sampleN =
    recipientCount === undefined ? null : computeSampleSize(recipientCount);

  const sendSummary =
    sampleN !== null && recipientCount !== undefined
      ? `Sends 5% (${formatCount(sampleN)} contacts), waits ${SAMPLE_FIRST_WAIT_MINUTES} min, then sends the remaining ${formatCount(recipientCount - sampleN)} if complaints stay under 0.08% and hard bounces under 2.0%.`
      : `Sends a 5% test slice (100–1,000 contacts), waits ${SAMPLE_FIRST_WAIT_MINUTES} min, then sends the rest if complaints stay under 0.08% and hard bounces under 2.0%.`;

  const [firstImported] = importedLists;

  if (firstImported !== undefined && firstImported.lastImportedAt !== null) {
    const listLabel =
      importedLists.length === 1
        ? `“${firstImported.name}” was`
        : `${importedLists.length} selected lists were`;

    return `Defaulted on because ${listLabel} imported ${formatImportedAgo(firstImported.lastImportedAt)}. ${sendSummary}`;
  }

  return sendSummary;
};

const utmFormFieldsFrom = (utmConfig: Campaign["utmConfig"] | undefined) => ({
  utmCampaign: utmConfig?.campaign ?? "",
  utmContent: utmConfig?.content ?? "",
  utmEnabled: utmConfig?.enabled ?? false,
  utmMedium: utmConfig?.medium ?? "email",
  utmOverwriteExisting: utmConfig?.overwriteExisting ?? false,
  utmSource: utmConfig?.source ?? "mailquilt",
  utmTerm: utmConfig?.term ?? "",
});

const utmConfigFromForm = (
  value: typeof CampaignFormValues.Type,
  previous: Campaign["utmConfig"] | undefined
) => {
  if (value.utmEnabled) {
    return {
      campaign: value.utmCampaign,
      content: value.utmContent === "" ? null : value.utmContent,
      enabled: true,
      medium: value.utmMedium,
      overwriteExisting: value.utmOverwriteExisting,
      source: value.utmSource,
      term: value.utmTerm === "" ? null : value.utmTerm,
    };
  }

  return previous !== null && previous !== undefined ? null : undefined;
};

const templateBodyDefaults = (template?: Template | null) => ({
  format:
    template?.format === "markdown" ? ("markdown" as const) : ("html" as const),
  html: template?.html ?? "",
  markdown: template?.format === "markdown" ? (template.markdown ?? "") : "",
  subject: template?.subject ?? "",
});

const newCampaignDefaults = (
  lists: readonly List[],
  connections: readonly ProviderConnection[],
  template?: Template | null,
  initialSegmentId?: SegmentId
) => {
  const connection =
    connections.find((candidate) => candidate.defaultForCampaigns) ??
    only(connections);

  const list = only(lists);

  const resolvedListIds =
    initialSegmentId === undefined && list !== undefined ? [list.id] : [];

  const defaultSampleFirst =
    connection !== undefined &&
    isFeedbackCapableConnection(connection) &&
    newlyImportedTargets(resolvedListIds, lists).length > 0;

  const values: typeof CampaignFormValues.Encoded = {
    ...templateBodyDefaults(template),
    ...utmFormFieldsFrom(null),
    excludedListIds: [],
    excludedSegmentIds: [],
    fromEmail: connection?.from.email ?? "",
    fromName: connection?.from.name ?? "",
    listIds: resolvedListIds,
    preheader: "",
    providerConnectionId: connection?.id ?? null,
    replyTo: "",
    sampleFirst: defaultSampleFirst,
    segmentIds: initialSegmentId === undefined ? [] : [initialSegmentId],
    trackClicks: false,
    trackOpens: false,
    warmupCustomLimits: "500, 2000, 10000",
    warmupEnabled: false,
    warmupIntervalHours: String(WARMUP_INTERVAL_DEFAULT_HOURS),
    warmupPreset: "standard",
  };

  return values;
};

const defaultsFor = (
  lists: readonly List[],
  segments: readonly Segment[],
  connections: readonly ProviderConnection[],
  campaign?: Campaign,
  template?: Template | null,
  initialSegmentId?: SegmentId
) => {
  if (campaign === undefined) {
    return newCampaignDefaults(lists, connections, template, initialSegmentId);
  }

  const knownLists = (ids: readonly string[]) =>
    ids.filter((id) => lists.some((list) => list.id === id));

  const knownSegments = (ids: readonly string[]) =>
    ids.filter((id) => segments.some((segment) => segment.id === id));

  const chosenConnection = connections.find(
    (connection) => connection.id === campaign.providerConnectionId
  );

  const feedbackCapable =
    chosenConnection !== undefined &&
    isFeedbackCapableConnection(chosenConnection);

  const values: typeof CampaignFormValues.Encoded = {
    ...utmFormFieldsFrom(campaign.utmConfig),
    excludedListIds: knownLists(campaign.excludedListIds),
    excludedSegmentIds: knownSegments(campaign.excludedSegmentIds),
    format: campaign.format,
    fromEmail: campaign.from.email,
    fromName: campaign.from.name ?? "",
    html: campaign.html,
    listIds: knownLists(campaign.listIds),
    markdown: campaign.markdown ?? "",
    preheader: campaign.preheader ?? "",
    providerConnectionId: chosenConnection?.id ?? null,
    replyTo: campaign.replyTo ?? "",
    sampleFirst: feedbackCapable ? campaign.sampleFirst : false,
    segmentIds: knownSegments(campaign.segmentIds),
    subject: campaign.subject,
    trackClicks: campaign.trackClicks,
    trackOpens: campaign.trackOpens,
    warmupCustomLimits:
      campaign.warmupRamp === null
        ? "500, 2000, 10000"
        : campaign.warmupRamp.dailyLimits.join(", "),
    warmupEnabled: campaign.warmupRamp !== null,
    warmupIntervalHours: String(
      campaign.warmupRamp?.intervalHours ?? WARMUP_INTERVAL_DEFAULT_HOURS
    ),
    warmupPreset: campaign.warmupRamp?.preset ?? "standard",
  };

  return values;
};

const preheaderForDraft = (
  value: string,
  previous: Campaign["preheader"] | undefined
) => {
  if (value !== "") {
    return CampaignPreheader.make(value);
  }

  return previous !== null && previous !== undefined ? null : undefined;
};

const warmupRampFromForm = (
  value: Pick<
    typeof CampaignFormValues.Type,
    | "warmupCustomLimits"
    | "warmupEnabled"
    | "warmupIntervalHours"
    | "warmupPreset"
  >,
  campaign?: Campaign
) => {
  if (!value.warmupEnabled) {
    return campaign?.warmupRamp !== null && campaign?.warmupRamp !== undefined
      ? null
      : undefined;
  }

  const intervalHours = parseWarmupIntervalHours(value.warmupIntervalHours);

  if (intervalHours === null) {
    return;
  }

  let rampInput: typeof CampaignWarmupRampInput.Type;

  if (value.warmupPreset === "custom") {
    const parsed = parseCustomWarmupLimits(value.warmupCustomLimits);

    if (!parsed.ok) {
      return;
    }

    rampInput = {
      dailyLimits: parsed.limits,
      intervalHours,
      preset: "custom",
    };
  } else {
    rampInput = {
      intervalHours,
      preset: value.warmupPreset,
    };
  }

  return rampInput;
};

const draftFrom = (
  value: typeof CampaignFormValues.Type,
  feedbackCapable: boolean,
  organization: Organization,
  campaign?: Campaign
) => {
  const effectiveSampleFirst = feedbackCapable && value.sampleFirst;

  const renderedHtml =
    value.format === "markdown"
      ? renderMarkdownEmailHtml(value.markdown, {
          brandKit: organization.brandKit,
          organizationName: organization.name,
        })
      : value.html;

  const draft: Types.Mutable<typeof CampaignDraft.Type> = {
    excludedListIds: value.excludedListIds,
    excludedSegmentIds: value.excludedSegmentIds,
    format: value.format,
    from: { email: value.fromEmail, name: value.fromName },
    html: renderedHtml,
    listIds: value.listIds,
    markdown: value.format === "markdown" ? value.markdown : null,
    providerConnectionId: value.providerConnectionId,
    segmentIds: value.segmentIds,
    subject: value.subject,
  };

  const utmConfig = utmConfigFromForm(value, campaign?.utmConfig);

  if (utmConfig !== undefined) {
    draft.utmConfig = utmConfig;
  }

  const preheader = preheaderForDraft(value.preheader, campaign?.preheader);

  if (preheader !== undefined) {
    draft.preheader = preheader;
  }

  if (value.replyTo !== "") {
    draft.replyTo = value.replyTo;
  }

  if (effectiveSampleFirst || campaign?.sampleFirst === true) {
    draft.sampleFirst = effectiveSampleFirst;
  }

  if (value.trackOpens || campaign?.trackOpens === true) {
    draft.trackOpens = value.trackOpens;
  }

  if (value.trackClicks || campaign?.trackClicks === true) {
    draft.trackClicks = value.trackClicks;
  }

  const warmupRamp = warmupRampFromForm(value, campaign);

  if (warmupRamp !== undefined) {
    draft.warmupRamp = warmupRamp;
  }

  return draft satisfies typeof CampaignDraft.Type;
};

const ConnectionField = ({
  description,
  field,
  label,
  options,
  placeholder,
  valueLabel,
}: {
  description?: string;
  field: AnyFieldApi;
  label: string;
  options: readonly SearchablePickerOption[];
  placeholder: string;
  valueLabel: string | undefined;
}) => {
  const { message, submissions } = useFieldError(field);
  const labelId = useId();
  const triggerId = useId();
  const hintId = useId();
  const invalid = message !== undefined;

  let hint: React.ReactNode = null;

  if (invalid) {
    hint = (
      <p
        className="text-sm text-kumo-danger"
        id={hintId}
        key={submissions}
        role="alert"
      >
        {message}
      </p>
    );
  } else if (description !== undefined) {
    hint = (
      <p className="text-sm wrap-anywhere text-kumo-subtle" id={hintId}>
        {description}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <label
        className="text-base font-medium text-kumo-default"
        htmlFor={triggerId}
        id={labelId}
      >
        {label}
      </label>
      <SearchablePicker
        aria-describedby={
          invalid || description !== undefined ? hintId : undefined
        }
        aria-labelledby={labelId}
        emptyMessage="No matching connections"
        id={triggerId}
        invalid={invalid}
        itemPlural="connections"
        itemSingular="connection"
        label={label}
        mode="single"
        name={field.name}
        onSelect={(value) => field.handleChange(value)}
        options={options}
        searchPlaceholder="Search connections"
        triggerClassName={`${FIELD} min-w-0`}
        triggerDataEmpty={valueLabel === undefined}
        triggerValue={valueLabel ?? placeholder}
        value={
          field.state.value === null || field.state.value === ""
            ? undefined
            : String(field.state.value)
        }
      />
      {hint}
    </div>
  );
};

const SubjectField = ({
  field,
  mergeTags,
}: {
  field: AnyFieldApi;
  mergeTags: readonly MergeTagOption[];
}) => {
  const { message, submissions } = useFieldError(field);
  const id = useId();
  const labelId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const value = String(field.state.value);
  const invalid = message !== undefined;

  return (
    <div className="flex flex-col gap-2">
      <div className="mb-0.5 flex flex-wrap items-center justify-between gap-2">
        <label
          className="text-base font-medium text-kumo-default"
          htmlFor={id}
          id={labelId}
        >
          Subject
        </label>
        <MergeTagInsertPopover
          currentValue={value}
          onInsert={(nextValue) => field.handleChange(nextValue)}
          tags={mergeTags}
          targetLabel="subject"
          targetRef={inputRef}
        />
      </div>
      <Input
        aria-describedby={invalid ? hintId : undefined}
        aria-invalid={invalid}
        aria-labelledby={labelId}
        autoComplete="off"
        className={FIELD}
        id={id}
        name={field.name}
        onBlur={field.handleBlur}
        onChange={(event) => field.handleChange(event.target.value)}
        ref={inputRef}
        size="base"
        value={value}
      />
      {invalid ? (
        <p
          className="text-sm text-kumo-danger"
          id={hintId}
          key={submissions}
          role="alert"
        >
          {message}
        </p>
      ) : null}
    </div>
  );
};

const PreheaderField = ({
  field,
  mergeTags,
}: {
  field: AnyFieldApi;
  mergeTags: readonly MergeTagOption[];
}) => {
  const { message, submissions } = useFieldError(field);
  const id = useId();
  const labelId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const value = String(field.state.value);
  const trimmedLength = value.trim().length;
  const tooLong = trimmedLength > MAX_CAMPAIGN_PREHEADER_LENGTH;
  const invalid = message !== undefined;

  return (
    <div className="flex flex-col gap-2">
      <div className="mb-0.5 flex flex-wrap items-center justify-between gap-2">
        <label
          className="text-base font-medium text-kumo-default"
          htmlFor={id}
          id={labelId}
        >
          Preheader (optional)
        </label>
        <MergeTagInsertPopover
          currentValue={value}
          onInsert={(nextValue) => field.handleChange(nextValue)}
          tags={mergeTags}
          targetLabel="preheader"
          targetRef={inputRef}
        />
      </div>
      <Input
        aria-describedby={hintId}
        aria-invalid={invalid}
        aria-labelledby={labelId}
        autoComplete="off"
        className={FIELD}
        id={id}
        name={field.name}
        onBlur={field.handleBlur}
        onChange={(event) => field.handleChange(event.target.value)}
        placeholder="Short preview shown beside the subject line"
        ref={inputRef}
        size="base"
        value={value}
      />
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        {invalid ? (
          <p
            className="min-w-[14rem] flex-1 text-sm text-kumo-danger"
            id={hintId}
            key={submissions}
            role="alert"
          >
            {message}
          </p>
        ) : (
          <p
            className="min-w-[14rem] flex-1 text-sm text-pretty text-kumo-subtle"
            id={hintId}
          >
            Preview text shown next to the subject line in inboxes. Excluded
            from plain text.
          </p>
        )}
        {trimmedLength > 0 ? (
          <p
            className={`shrink-0 text-sm tabular-nums ${tooLong ? "text-kumo-danger" : "text-kumo-subtle"}`}
          >
            {trimmedLength} / {MAX_CAMPAIGN_PREHEADER_LENGTH}
          </p>
        ) : null}
      </div>
    </div>
  );
};

const contentHintFor = (tab: Tab) => {
  if (tab === "html") {
    return "Start from a template or paste complete email HTML. Mailquilt sends it as it is.";
  }

  if (tab === "markdown") {
    return "Write in Markdown. Mailquilt renders responsive email HTML using your organization’s Brand Kit.";
  }

  return "As the email arrives. Links in the preview don’t open.";
};

const previewFromFor = (fromEmail: string, fromName: string | null) => ({
  email: fromEmail,
  name: fromName === null || fromName.trim() === "" ? null : fromName.trim(),
});

const isCodeTab = (tab: Tab): tab is "html" | "markdown" =>
  tab === "html" || tab === "markdown";

const hasDraftBodyContent = (
  format: CampaignFormat,
  markdownValue: string,
  htmlValue: string
) => (format === "markdown" ? markdownValue : htmlValue).trim() !== "";

const ContentField = ({
  field,
  format,
  fromEmail,
  fromName,
  markdownField,
  mergeTags,
  onChangeFormat,
  onOpenTemplatePicker,
  onTab,
  organization,
  preheader,
  publicPagesOrigin,
  subject,
  tab,
  templatePickerButtonRef,
  trackClicks,
  trackOpens,
}: {
  field: AnyFieldApi;
  format: CampaignFormat;
  fromEmail: string;
  fromName: string | null;
  markdownField: AnyFieldApi;
  mergeTags: readonly MergeTagOption[];
  onChangeFormat: (format: CampaignFormat) => void;
  onOpenTemplatePicker: () => void;
  onTab: (tab: Tab) => void;
  organization: Organization;
  preheader: string;
  publicPagesOrigin?: string | null;
  subject: string;
  tab: Tab;
  templatePickerButtonRef: React.RefObject<HTMLButtonElement | null>;
  trackClicks: boolean;
  trackOpens: boolean;
}) => {
  const htmlError = useFieldError(field);
  const mdError = useFieldError(markdownField);
  const isMarkdownTab = tab === "markdown";
  const codeTabActive = isCodeTab(tab);

  const activeIsMarkdown = codeTabActive
    ? isMarkdownTab
    : format === "markdown";

  const activeField = activeIsMarkdown ? markdownField : field;
  const { message, submissions } = activeIsMarkdown ? mdError : htmlError;
  const id = useId();
  const hintId = useId();
  const htmlTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rawHtml = String(field.state.value);
  const rawMarkdown = String(markdownField.state.value);

  const effectiveHtml = useMemo(() => {
    if (format === "markdown") {
      if (rawMarkdown.trim() === "") {
        return "";
      }

      return renderMarkdownEmailHtml(rawMarkdown, {
        brandKit: organization.brandKit,
        organizationName: organization.name,
      });
    }

    return rawHtml;
  }, [format, organization.brandKit, organization.name, rawHtml, rawMarkdown]);

  const bytes = campaignHtmlBytes(effectiveHtml);
  const tooLong = bytes > MAX_CAMPAIGN_HTML_BYTES;
  const kilobytes = effectiveHtml === "" ? 0 : Math.ceil(bytes / KIB);
  const invalid = message !== undefined;
  const hint = contentHintFor(tab);

  let content = (
    <CampaignPreviewFrame
      className="h-[22rem] max-sm:h-[18rem]"
      from={previewFromFor(fromEmail, fromName)}
      html={effectiveHtml}
      organization={organization}
      preheader={preheader}
      subject={subject}
    />
  );

  if (codeTabActive) {
    const editorValue = isMarkdownTab ? rawMarkdown : rawHtml;

    content = (
      <Textarea
        aria-describedby={hintId}
        aria-invalid={invalid}
        className={`h-[22rem] w-full resize-y font-mono text-sm leading-5 max-sm:h-[18rem] max-sm:text-lg max-sm:leading-6 pointer-coarse:text-lg ${invalid ? "!ring-kumo-danger" : ""}`}
        id={id}
        name={activeField.name}
        onBlur={activeField.handleBlur}
        onChange={(event) => activeField.handleChange(event.target.value)}
        placeholder={
          tab === "markdown"
            ? "# Weekly update\n\nWrite your email in **Markdown**.\n\n[[Read more]](https://example.com)"
            : "<!doctype html>"
        }
        ref={htmlTextareaRef}
        spellCheck={tab === "markdown"}
        value={editorValue}
        variant={invalid ? "error" : "default"}
      />
    );
  } else if (effectiveHtml.trim() === "") {
    content = (
      <div className="flex h-[22rem] items-center justify-center rounded-xl bg-kumo-recessed px-5 py-4 text-center text-sm text-pretty text-kumo-subtle ring ring-kumo-hairline max-sm:h-[18rem]">
        Start from a template, paste HTML, or write Markdown to preview it here.
      </div>
    );
  }

  const handleInsertBlock = (snippet: string) => {
    const currentVal = isMarkdownTab ? rawMarkdown : rawHtml;

    const { value } = insertTokenAtCursor(
      currentVal,
      `\n${snippet}\n`,
      htmlTextareaRef.current,
      false
    );

    activeField.handleChange(value);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {codeTabActive ? (
          <label
            className="text-base font-medium text-kumo-default"
            htmlFor={id}
          >
            Content
          </label>
        ) : (
          <span className="text-base font-medium text-kumo-default">
            Content
          </span>
        )}
        <div className="-m-px max-w-[calc(100%+2px)] overflow-x-auto p-px">
          <Tabs
            className="[&>div]:h-8 max-sm:[&>div]:h-9"
            listClassName="h-8 ring ring-kumo-hairline max-sm:h-9"
            onValueChange={(value) => {
              if (value === "markdown") {
                onChangeFormat("markdown");
                onTab("markdown");
              } else if (value === "html") {
                onChangeFormat("html");
                onTab("html");
              } else {
                onTab("preview");
              }
            }}
            size="sm"
            tabs={[
              { label: "HTML", value: "html" },
              { label: "Markdown", value: "markdown" },
              { label: "Preview", value: "preview" },
            ]}
            value={tab}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {codeTabActive ? (
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
            <InsertContentBlockButton
              brandKit={organization.brandKit}
              buttonClassName="h-8 shrink-0 whitespace-nowrap max-sm:h-9 max-sm:flex-1 max-sm:justify-center"
              defaultFormat={tab}
              onInsert={(_block, snippet) => handleInsertBlock(snippet)}
              organizationId={organization.id}
              targetFormat={tab}
            />
            <MergeTagInsertPopover
              currentValue={isMarkdownTab ? rawMarkdown : rawHtml}
              onInsert={(nextValue) => activeField.handleChange(nextValue)}
              tags={mergeTags}
              targetLabel={isMarkdownTab ? "Markdown content" : "HTML content"}
              targetRef={htmlTextareaRef}
              triggerClassName="max-sm:h-9 max-sm:flex-1 max-sm:justify-center"
            />
          </div>
        ) : null}
        <Button
          className="h-8 shrink-0 whitespace-nowrap max-sm:h-9 max-sm:w-full max-sm:justify-center sm:ml-auto"
          icon={LayoutIcon}
          onClick={onOpenTemplatePicker}
          ref={templatePickerButtonRef}
          size="sm"
          type="button"
          variant="secondary"
        >
          Start from template
        </Button>
      </div>
      {content}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        {invalid ? (
          <p
            className="min-w-[14rem] flex-1 text-sm leading-snug text-pretty text-kumo-danger"
            id={hintId}
            key={submissions}
            role="alert"
          >
            {message}
          </p>
        ) : (
          <p
            className="min-w-[14rem] flex-1 text-sm leading-snug text-pretty text-kumo-subtle"
            id={hintId}
          >
            {hint}
          </p>
        )}
        <p
          className={`shrink-0 text-sm leading-snug tabular-nums ${tooLong ? "text-kumo-danger" : "text-kumo-subtle"}`}
        >
          {formatCount(kilobytes)} KB of {MAX_CAMPAIGN_HTML_BYTES / KIB} KB
        </p>
      </div>
      <EmailClipMeter
        html={effectiveHtml}
        organization={organization}
        preheader={preheader}
        publicPagesOrigin={publicPagesOrigin}
        trackClicks={trackClicks}
        trackOpens={trackOpens}
      />
      <AppleLintNotice html={effectiveHtml} />
      <EmailPreflightCard
        html={effectiveHtml}
        organization={organization}
        preheader={preheader}
        publicPagesOrigin={publicPagesOrigin}
        subject={subject}
        trackClicks={trackClicks}
        trackOpens={trackOpens}
      />
    </div>
  );
};

const HostedTrackingBanner = ({
  canManage,
  trackingDomain,
}: {
  readonly canManage: boolean;
  readonly trackingDomain: string | null;
}) => {
  if (trackingDomain === null) {
    return (
      <Banner
        description={
          <span>
            Hosted installs require your organization’s own verified tracking
            domain before open or click tracking can be turned on.{" "}
            {canManage ? (
              <a
                className="inline-flex items-center gap-1 rounded-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                href="/settings/tracking-domain"
                rel="noopener noreferrer"
                target="_blank"
              >
                Set up a tracking domain
                <ArrowSquareOutIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              "Ask an organization admin or owner to set one up in Organization settings."
            )}
          </span>
        }
        title="Tracking domain required"
        variant="alert"
      />
    );
  }

  return (
    <Banner
      description={
        <span>
          <span className="mq-inline-mono">{trackingDomain}</span> is saved, but
          its CNAME record is not verified yet. Open and click tracking stay off
          until DNS verification completes.{" "}
          {canManage ? (
            <a
              className="inline-flex items-center gap-1 rounded-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
              href="/settings/tracking-domain"
              rel="noopener noreferrer"
              target="_blank"
            >
              Verify tracking domain
              <ArrowSquareOutIcon
                aria-hidden="true"
                className="size-3.5 shrink-0"
              />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            "Ask an organization admin or owner to verify it in Organization settings."
          )}
        </span>
      }
      title="Verify your tracking domain to enable tracking"
      variant="alert"
    />
  );
};

const fromEmailDescription = (
  connection: ProviderConnection | undefined,
  hasConnections: boolean
) => {
  if (connection !== undefined) {
    return (
      <span className="wrap-anywhere">
        Filled in from {connection.name}. A change here is for this campaign
        only.
      </span>
    );
  }

  return hasConnections
    ? "Filled in from the connection you choose."
    : "The address this campaign will send from once you connect a provider.";
};

const CampaignFormActions = ({
  busy,
  busyLabel,
  cancelHref,
  onSaveAndTest,
  onSubmitClick,
  saveAndTestButtonRef,
  savingAction,
  submitLabel,
}: {
  readonly busy: boolean;
  readonly busyLabel: string;
  readonly cancelHref: string;
  readonly onSaveAndTest?: () => void;
  readonly onSubmitClick: () => void;
  readonly saveAndTestButtonRef?: React.RefObject<HTMLButtonElement | null>;
  readonly savingAction: "save" | "test";
  readonly submitLabel: string;
}) => (
  <>
    <LinkButton href={cancelHref} variant="secondary">
      Cancel
    </LinkButton>
    {onSaveAndTest === undefined ? null : (
      <BusyButton
        busy={busy && savingAction === "test"}
        busyLabel="Saving…"
        onClick={onSaveAndTest}
        ref={saveAndTestButtonRef}
        type="button"
        variant="secondary"
      >
        Save & send test
      </BusyButton>
    )}
    <BusyButton
      busy={busy && savingAction === "save"}
      busyLabel={busyLabel}
      onClick={onSubmitClick}
      type="submit"
      variant="primary"
    >
      {submitLabel}
    </BusyButton>
  </>
);

export interface CampaignFormSubmitHelpers {
  /** Lets the next programmatic route change skip the unsaved-changes prompt. */
  readonly allowNextNavigation: () => void;
  /** Marks the just-submitted values as the clean baseline for in-place saves. */
  readonly markSaved: () => void;
}

const useSyncCleanCampaignDraft = ({
  busy,
  campaign,
  connections,
  currentSnapshot,
  initialSegmentId,
  isDirty,
  lists,
  onSync,
  segments,
  template,
}: {
  readonly busy: boolean;
  readonly campaign: Campaign | undefined;
  readonly connections: readonly ProviderConnection[];
  readonly currentSnapshot: string;
  readonly initialSegmentId: SegmentId | undefined;
  readonly isDirty: boolean;
  readonly lists: readonly List[];
  readonly onSync: (
    nextValues: typeof CampaignFormValues.Encoded,
    nextSnapshot: string
  ) => void;
  readonly segments: readonly Segment[];
  readonly template: Template | null | undefined;
}) => {
  const sourceDefaults = useMemo(
    () =>
      campaign === undefined
        ? null
        : defaultsFor(
            lists,
            segments,
            connections,
            campaign,
            template,
            initialSegmentId
          ),
    [campaign, connections, initialSegmentId, lists, segments, template]
  );

  const synced = useSyncedDraft(sourceDefaults, {
    isEqual: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    resetKey: campaign?.id ?? "new",
  });

  useEffect(() => {
    if (campaign === undefined || busy || isDirty || synced.draft === null) {
      return;
    }

    const nextSnapshot = JSON.stringify(synced.draft);

    if (nextSnapshot !== currentSnapshot) {
      onSync(synced.draft, nextSnapshot);
    }
  }, [busy, campaign, currentSnapshot, isDirty, onSync, synced.draft]);
};

/**
 * A Campaign's draft: the Lists it goes to and leaves out, with how many
 * Contacts they reach now, the Provider Connection it goes through and who
 * it's from, its subject and its HTML, with a preview. A new draft starts
 * with the Organization's default connection for Campaigns, or the only
 * one, and the only List; choosing a connection fills in who it's from. Fields are checked with the same schemas the API uses.
 */
export const CampaignForm = ({
  busy,
  busyLabel,
  campaign,
  cancelHref,
  connections,
  failureMessage,
  initialSegmentId,
  lists,
  onDirtyChange,
  onSaveAndTest,
  onSubmit,
  organization,
  publicPagesOrigin,
  saveAndTestButtonRef,
  savingAction = "save",
  segments = EMPTY_SEGMENTS,
  submitLabel,
  template,
  trackingDomainRequired = false,
}: {
  busy: boolean;
  /** The submit button's label while saving, such as "Saving draft…". */
  busyLabel: string;
  /** The draft being edited; a new one without it. */
  campaign?: Campaign;
  cancelHref: string;
  connections: readonly ProviderConnection[];
  failureMessage: string | undefined;
  /** Optional Segment preselected for a new draft Campaign. */
  initialSegmentId?: SegmentId;
  lists: readonly List[];
  onDirtyChange?: (dirty: boolean) => void;
  onSaveAndTest?: (
    draft: typeof CampaignDraft.Type,
    helpers: CampaignFormSubmitHelpers
  ) => void;
  onSubmit: (
    draft: typeof CampaignDraft.Type,
    helpers: CampaignFormSubmitHelpers
  ) => void;
  organization: Organization;
  /** Public pages origin used to estimate click-tracking link lengths when no custom tracking domain is verified. */
  publicPagesOrigin?: string | null;
  saveAndTestButtonRef?: React.RefObject<HTMLButtonElement | null>;
  savingAction?: "save" | "test";
  segments?: readonly Segment[];
  submitLabel: string;
  /** Optional Template whose content is copied into a new draft Campaign. */
  template?: Template | null;
  /** True on hosted installs when the Organization has not set a tracking domain. */
  trackingDomainRequired?: boolean;
}) => {
  const [tab, setTab] = useState<Tab>(() => {
    if (template !== undefined && template !== null) {
      return "preview";
    }

    return campaign?.format === "markdown" ? "markdown" : "html";
  });

  const formRef = useRef<HTMLFormElement>(null);
  const templatePicker = useDialog();
  const templatePickerButton = useRef<HTMLButtonElement>(null);
  const submitIntentRef = useRef<"save" | "test">("save");
  const toasts = useConfirmationToast();
  const sampleFirstTouched = useRef(campaign !== undefined);
  const sampleFirstId = useId();
  const sampleFirstLabelId = useId();
  const sampleFirstDescId = useId();
  const trackOpensId = useId();
  const trackOpensLabelId = useId();
  const trackOpensDescId = useId();
  const trackClicksId = useId();
  const trackClicksLabelId = useId();
  const trackClicksDescId = useId();
  const utmEnabledId = useId();
  const utmEnabledLabelId = useId();
  const utmEnabledDescId = useId();
  const utmOverwriteId = useId();
  const utmOverwriteLabelId = useId();

  const canManage = hasRole(organization.role, "admin");

  const hasVerifiedTrackingDomain =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt !== null;

  const hostedBlocked = trackingDomainRequired && !hasVerifiedTrackingDomain;

  const form = useForm({
    defaultValues: defaultsFor(
      lists,
      segments,
      connections,
      campaign,
      template,
      initialSegmentId
    ),
    onSubmit: ({ value }) => {
      if (busy) {
        return;
      }

      const chosen = connections.find(
        (candidate) => candidate.id === value.providerConnectionId
      );

      const feedbackCapableConnection =
        chosen !== undefined && isFeedbackCapableConnection(chosen);

      const draft = draftFrom(
        decodeValues(value),
        feedbackCapableConnection,
        organization,
        campaign
      );

      const submittedSnapshot = JSON.stringify(value);

      const helpers: CampaignFormSubmitHelpers = {
        allowNextNavigation: guard.allowNextNavigation,
        markSaved: () => setSavedSnapshot(submittedSnapshot),
      };

      const intent = submitIntentRef.current;
      submitIntentRef.current = "save";

      if (intent === "test" && onSaveAndTest !== undefined) {
        onSaveAndTest(draft, helpers);

        return;
      }

      onSubmit(draft, helpers);
    },
    // WARNING: the HTML's error and its field show only on the HTML tab, and focus moves to the first field with an error once this returns, so the tab must be drawn before then.
    onSubmitInvalid: ({ formApi }) => {
      submitIntentRef.current = "save";

      if ((formApi.getFieldMeta("markdown")?.errors.length ?? 0) > 0) {
        flushSync(() => setTab("markdown"));
      } else if ((formApi.getFieldMeta("html")?.errors.length ?? 0) > 0) {
        flushSync(() => setTab("html"));
      }
    },
  });

  const fieldsQuery = useContactFields(organization.id);

  const mergeTags = useMemo(
    () => buildMergeTagOptions(fieldsQuery.data),
    [fieldsQuery.data]
  );

  const connectionId = useStore(
    form.store,
    (state) => state.values.providerConnectionId
  );

  const previousConnectionIdRef = useRef(connectionId);

  const fromEmail = useStore(form.store, (state) => state.values.fromEmail);
  const fromName = useStore(form.store, (state) => state.values.fromName);
  const listIds = useStore(form.store, (state) => state.values.listIds);

  const excludedListIds = useStore(
    form.store,
    (state) => state.values.excludedListIds
  );

  const segmentIds = useStore(form.store, (state) => state.values.segmentIds);

  const excludedSegmentIds = useStore(
    form.store,
    (state) => state.values.excludedSegmentIds
  );

  const subject = useStore(form.store, (state) => state.values.subject);
  const preheader = useStore(form.store, (state) => state.values.preheader);
  const format = useStore(form.store, (state) => state.values.format);
  const htmlValue = useStore(form.store, (state) => state.values.html);
  const markdownValue = useStore(form.store, (state) => state.values.markdown);
  const trackClicks = useStore(form.store, (state) => state.values.trackClicks);
  const trackOpens = useStore(form.store, (state) => state.values.trackOpens);

  const sampleFirstValue = useStore(
    form.store,
    (state) => state.values.sampleFirst
  );

  const warmupEnabled = useStore(
    form.store,
    (state) => state.values.warmupEnabled
  );

  const warmupPreset = useStore(
    form.store,
    (state) => state.values.warmupPreset
  );

  const utmEnabled = useStore(form.store, (state) => state.values.utmEnabled);
  const utmSource = useStore(form.store, (state) => state.values.utmSource);
  const utmMedium = useStore(form.store, (state) => state.values.utmMedium);
  const utmCampaign = useStore(form.store, (state) => state.values.utmCampaign);
  const utmContent = useStore(form.store, (state) => state.values.utmContent);
  const utmTerm = useStore(form.store, (state) => state.values.utmTerm);

  const utmOverwriteExisting = useStore(
    form.store,
    (state) => state.values.utmOverwriteExisting
  );

  const formValues = useStore(form.store, (state) => state.values);
  const currentSnapshot = JSON.stringify(formValues);
  const [savedSnapshot, setSavedSnapshot] = useState(currentSnapshot);
  const isDirty = currentSnapshot !== savedSnapshot;
  const guard = useUnsavedChangesGuard(isDirty);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const markdownValidator = useMemo(
    () => ({
      onSubmit: ({
        fieldApi,
        value,
      }: {
        fieldApi: AnyFieldApi;
        value: string;
      }) => {
        if (fieldApi.form.getFieldValue("format") !== "markdown") {
          return;
        }

        const rawResult = campaignMarkdownValidator.validate(value);

        if (!(rawResult instanceof Promise) && rawResult.issues !== undefined) {
          return rawResult.issues.at(0);
        }

        const rendered = renderMarkdownEmailHtml(value, {
          brandKit: organization.brandKit,
          organizationName: organization.name,
        });

        const htmlResult = campaignHtmlValidator.validate(rendered);

        if (
          !(htmlResult instanceof Promise) &&
          htmlResult.issues !== undefined
        ) {
          return campaignHtmlBytes(rendered) > MAX_CAMPAIGN_HTML_BYTES
            ? issue(
                "The rendered Markdown HTML is too large to save. Keep it under 256 KB."
              )
            : htmlResult.issues.at(0);
        }
      },
    }),
    [organization.brandKit, organization.name]
  );

  const handleSyncCampaignDraft = useCallback(
    (nextValues: typeof CampaignFormValues.Encoded, nextSnapshot: string) => {
      form.reset(nextValues);
      setTab((current) => (isCodeTab(current) ? nextValues.format : current));
      setSavedSnapshot(nextSnapshot);
    },
    [form, setSavedSnapshot]
  );

  const clearSubmitError = (
    fieldName:
      | "html"
      | "markdown"
      | "warmupCustomLimits"
      | "warmupIntervalHours"
  ) => {
    form.setFieldMeta(fieldName, (prev) => ({
      ...prev,
      errorMap: {
        ...prev.errorMap,
        onSubmit: undefined,
      },
    }));
  };

  useSyncCleanCampaignDraft({
    busy,
    campaign,
    connections,
    currentSnapshot,
    initialSegmentId,
    isDirty,
    lists,
    onSync: handleSyncCampaignDraft,
    segments,
    template,
  });

  const connection = connections.find(
    (candidate) => candidate.id === connectionId
  );

  const hasConnections = connections.length > 0;

  const feedbackCapable =
    connection !== undefined && isFeedbackCapableConnection(connection);

  const importedLists = useMemo(
    () => newlyImportedTargets(listIds, lists),
    [listIds, lists]
  );

  const count = useRecipientCount(organization.id, {
    excludedListIds: excludedListIds.map((id) => ListIdSchema.make(id)),
    excludedSegmentIds: excludedSegmentIds.map((id) =>
      SegmentIdSchema.make(id)
    ),
    listIds: listIds.map((id) => ListIdSchema.make(id)),
    segmentIds: segmentIds.map((id) => SegmentIdSchema.make(id)),
  });

  const recipientCount =
    (listIds.length === 0 && segmentIds.length === 0) ||
    failedToCount(count) ||
    count.isPlaceholderData
      ? undefined
      : count.data;

  const tooSmallForSample =
    feedbackCapable &&
    recipientCount !== undefined &&
    recipientCount < SAMPLE_FIRST_MIN_RECIPIENTS;

  // WARNING: automatically enable Sample-first for new drafts targeting a newly imported List on a feedback-capable connection until the member manually overrides the toggle; always clear it when switching to a connection without feedback tracking.
  useEffect(() => {
    if (!feedbackCapable) {
      if (form.getFieldValue("sampleFirst")) {
        form.setFieldValue("sampleFirst", false);
      }

      return;
    }

    if (sampleFirstTouched.current) {
      return;
    }

    const shouldDefaultOn = importedLists.length > 0;

    if (form.getFieldValue("sampleFirst") !== shouldDefaultOn) {
      form.setFieldValue("sampleFirst", shouldDefaultOn);
    }
  }, [feedbackCapable, form, importedLists.length]);

  const connectionOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      connections.map((candidate) => ({
        detail: candidate.from.email,
        id: candidate.id,
        label: candidate.name,
        searchText: `${candidate.name} ${candidate.from.email}`,
      })),
    [connections]
  );

  // WARNING: if a List or Provider Connection is deleted while the form is open (for example after `refetchDeleted`), prune its stale ID so the user isn't stuck resubmitting a deleted reference.
  useEffect(() => {
    const validListIds = new Set<string>(lists.map((list) => list.id));
    const currentListIds = form.getFieldValue("listIds");
    const nextListIds = currentListIds.filter((id) => validListIds.has(id));

    if (nextListIds.length !== currentListIds.length) {
      form.setFieldValue("listIds", nextListIds);
    }

    const currentExcluded = form.getFieldValue("excludedListIds");
    const nextExcluded = currentExcluded.filter((id) => validListIds.has(id));

    if (nextExcluded.length !== currentExcluded.length) {
      form.setFieldValue("excludedListIds", nextExcluded);
    }
  }, [form, lists]);

  useEffect(() => {
    const validSegmentIds = new Set<string>(
      segments.map((segment) => segment.id)
    );

    const currentSegmentIds = form.getFieldValue("segmentIds");

    const nextSegmentIds = currentSegmentIds.filter((id) =>
      validSegmentIds.has(id)
    );

    if (nextSegmentIds.length !== currentSegmentIds.length) {
      form.setFieldValue("segmentIds", nextSegmentIds);
    }

    const currentExcluded = form.getFieldValue("excludedSegmentIds");

    const nextExcluded = currentExcluded.filter((id) =>
      validSegmentIds.has(id)
    );

    if (nextExcluded.length !== currentExcluded.length) {
      form.setFieldValue("excludedSegmentIds", nextExcluded);
    }
  }, [form, segments]);

  useEffect(() => {
    const currentConnection = form.getFieldValue("providerConnectionId");

    if (
      currentConnection !== null &&
      !connections.some((candidate) => candidate.id === currentConnection)
    ) {
      form.setFieldValue("providerConnectionId", null);
    }
  }, [connections, form]);

  const fallbackWarningWhere = literalFallbackWarning(
    subject,
    format === "markdown" ? markdownValue : htmlValue,
    format === "markdown" ? "Markdown content" : "HTML content",
    preheader
  );

  const utmSamplePreview = useMemo(() => {
    if (!utmEnabled) {
      return null;
    }

    const previewConfig: UtmConfig = {
      campaign: utmCampaign.trim() || "spring_launch",
      content: utmContent.trim() === "" ? null : utmContent.trim(),
      enabled: true,
      medium: utmMedium.trim() || "email",
      overwriteExisting: utmOverwriteExisting,
      source: utmSource.trim() || "mailquilt",
      term: utmTerm.trim() === "" ? null : utmTerm.trim(),
    };

    return applyUtmParametersToUrl("https://example.com/offer", previewConfig);
  }, [
    utmCampaign,
    utmContent,
    utmEnabled,
    utmMedium,
    utmOverwriteExisting,
    utmSource,
    utmTerm,
  ]);

  return (
    <form
      className="flex flex-col"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
      ref={formRef}
    >
      <SettingsSection
        about="Target up to 20 lists and 10 segments, and exclude any you want to leave out. Every recipient is sent at most one email, and anyone opted out or suppressed is skipped."
        title="Who gets it"
      >
        <form.Field name="listIds" validators={CHECKS.listIds}>
          {(listsField) => (
            <form.Field name="segmentIds" validators={CHECKS.segmentIds}>
              {(segmentsField) => (
                <form.Field
                  name="excludedListIds"
                  validators={CHECKS.excludedListIds}
                >
                  {(excludedListsField) => (
                    <form.Field
                      name="excludedSegmentIds"
                      validators={CHECKS.excludedSegmentIds}
                    >
                      {(excludedSegmentsField) => (
                        <AudienceCard
                          excludedListsField={excludedListsField}
                          excludedSegmentsField={excludedSegmentsField}
                          lists={lists}
                          listsField={listsField}
                          organizationId={organization.id}
                          segments={segments}
                          segmentsField={segmentsField}
                        />
                      )}
                    </form.Field>
                  )}
                </form.Field>
              )}
            </form.Field>
          )}
        </form.Field>
      </SettingsSection>
      <SettingsSection
        about="The provider connection it goes out through, and who it says it’s from. Your provider must allow the from email."
        title="From"
      >
        {hasConnections ? (
          <form.Field
            listeners={{
              onChange: ({ value }) => {
                const previousConnection = connections.find(
                  (candidate) =>
                    candidate.id === previousConnectionIdRef.current
                );

                const chosen = connections.find(
                  (candidate) => candidate.id === value
                );

                previousConnectionIdRef.current = value;

                if (chosen === undefined) {
                  return;
                }

                const currentFromName = form.getFieldValue("fromName") ?? "";
                const prevDefaultName = previousConnection?.from.name ?? "";

                if (
                  currentFromName.trim() === "" ||
                  currentFromName === prevDefaultName
                ) {
                  form.setFieldValue("fromName", chosen.from.name ?? "");
                }

                const currentFromEmail = form.getFieldValue("fromEmail");
                const prevDefaultEmail = previousConnection?.from.email ?? "";

                if (
                  currentFromEmail.trim() === "" ||
                  currentFromEmail === prevDefaultEmail
                ) {
                  form.setFieldValue("fromEmail", chosen.from.email);
                }
              },
            }}
            name="providerConnectionId"
            validators={{
              onSubmit: ({ value }: { value: string | null }) =>
                hasConnections && (value === null || value === "")
                  ? issue("Choose a provider connection.")
                  : undefined,
            }}
          >
            {(field) => (
              <div className="flex flex-col gap-2">
                <ConnectionField
                  description={
                    connection === undefined
                      ? undefined
                      : `It sends as ${connection.from.email} unless you change the from email below.`
                  }
                  field={field}
                  label="Provider connection"
                  options={connectionOptions}
                  placeholder="Choose a connection"
                  valueLabel={connection?.name}
                />
                {connection?.provider === "smtp" &&
                getTransactionalOnlySmtpPreset(connection.smtp.host) !==
                  undefined ? (
                  <div
                    className="flex items-start gap-2.5 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2.5 text-sm leading-5 text-pretty text-(--mq-warning-text)"
                    role="note"
                  >
                    <WarningIcon
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                    <span>
                      {
                        getTransactionalOnlySmtpPreset(connection.smtp.host)
                          ?.transactionalOnlyReason
                      }
                    </span>
                  </div>
                ) : null}
                {connection?.provider === "lettermint" &&
                connection.lettermint.broadcastRoute === null ? (
                  <div
                    className="flex items-start gap-2.5 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2.5 text-sm leading-5 text-pretty text-(--mq-warning-text)"
                    role="note"
                  >
                    <WarningIcon
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                    <span>
                      {connection.name} has no Broadcast route configured. Add a
                      Broadcast route in Providers before sending a marketing
                      Campaign through it.
                    </span>
                  </div>
                ) : null}
              </div>
            )}
          </form.Field>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-base font-medium text-kumo-default">
              Provider connection
            </span>
            <div
              className="flex items-start gap-2.5 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2.5 text-sm leading-5 text-pretty text-(--mq-warning-text)"
              role="note"
            >
              <WarningIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                No provider connected yet. Save this draft first, then connect a
                provider before sending.
              </span>
            </div>
          </div>
        )}
        <form.Field name="fromName" validators={CHECKS.fromName}>
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              field={field}
              label="From name (optional)"
              placeholder="Fernhill Coffee"
              size="base"
            />
          )}
        </form.Field>
        <form.Field name="fromEmail" validators={CHECKS.fromEmail}>
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              description={fromEmailDescription(connection, hasConnections)}
              field={field}
              inputMode="email"
              label="From email"
              placeholder="news@example.com"
              size="base"
              type="email"
            />
          )}
        </form.Field>
        <form.Field name="replyTo" validators={CHECKS.replyTo}>
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              description="Where replies go. Leave it empty and they go to the from email."
              field={field}
              inputMode="email"
              label="Reply-to email (optional)"
              placeholder="hello@example.com"
              size="base"
              type="email"
            />
          )}
        </form.Field>
      </SettingsSection>
      <SettingsSection
        about="Sample-first sending protects newly imported lists on connections that report bounces and complaints; tracking toggles stay off unless you turn them on."
        title="Delivery & tracking"
      >
        <div className="flex flex-col gap-4">
          {hostedBlocked ? (
            <HostedTrackingBanner
              canManage={canManage}
              trackingDomain={organization.trackingDomain}
            />
          ) : null}

          <div className="divide-y divide-kumo-hairline">
            <form.Field name="sampleFirst">
              {(field) => {
                const effectiveChecked =
                  feedbackCapable && !tooSmallForSample && field.state.value;

                return (
                  <div className="flex items-start justify-between gap-6 py-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <label
                        className="text-base font-medium text-kumo-strong"
                        htmlFor={sampleFirstId}
                        id={sampleFirstLabelId}
                      >
                        Sample-first sending
                      </label>
                      <span
                        className="text-sm text-kumo-subtle"
                        id={sampleFirstDescId}
                      >
                        {sampleFirstDescription({
                          canManage,
                          connection,
                          effectiveChecked,
                          hasConnections,
                          importedLists,
                          recipientCount,
                          tooSmall: tooSmallForSample,
                        })}
                      </span>
                    </div>
                    <div className="shrink-0 pt-0.5">
                      <Switch
                        aria-describedby={sampleFirstDescId}
                        aria-labelledby={sampleFirstLabelId}
                        checked={effectiveChecked}
                        disabled={!feedbackCapable || tooSmallForSample}
                        id={sampleFirstId}
                        onCheckedChange={(checked) => {
                          sampleFirstTouched.current = true;
                          field.handleChange(checked);
                        }}
                      />
                    </div>
                  </div>
                );
              }}
            </form.Field>

            <form.Field
              name="warmupCustomLimits"
              validators={CHECKS.warmupCustomLimits}
            >
              {(customLimitsField) => (
                <form.Field
                  name="warmupIntervalHours"
                  validators={CHECKS.warmupIntervalHours}
                >
                  {(intervalHoursField) => (
                    <WarmupRampFields
                      customLimitsField={customLimitsField}
                      enabled={warmupEnabled}
                      intervalHoursField={intervalHoursField}
                      onEnabledChange={(checked) => {
                        form.setFieldValue("warmupEnabled", checked);

                        if (!checked) {
                          clearSubmitError("warmupIntervalHours");
                          clearSubmitError("warmupCustomLimits");
                        }
                      }}
                      onPresetChange={(nextPreset) => {
                        form.setFieldValue("warmupPreset", nextPreset);

                        if (nextPreset !== "custom") {
                          clearSubmitError("warmupCustomLimits");
                        }
                      }}
                      preset={warmupPreset}
                      recipientCount={recipientCount}
                      sampleFirstActive={
                        feedbackCapable &&
                        !tooSmallForSample &&
                        sampleFirstValue
                      }
                    />
                  )}
                </form.Field>
              )}
            </form.Field>

            <form.Field name="trackOpens">
              {(field) => (
                <div className="flex items-start justify-between gap-6 py-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label
                      className="text-base font-medium text-kumo-strong"
                      htmlFor={trackOpensId}
                      id={trackOpensLabelId}
                    >
                      Track opens
                    </label>
                    <span
                      className="text-sm text-kumo-subtle"
                      id={trackOpensDescId}
                    >
                      Adds a 1×1 tracking pixel. Open counts are inflated by
                      Apple Mail Privacy Protection pre-fetches.
                    </span>
                  </div>
                  <div className="shrink-0 pt-0.5">
                    <Switch
                      aria-describedby={trackOpensDescId}
                      aria-labelledby={trackOpensLabelId}
                      checked={field.state.value}
                      disabled={hostedBlocked && !field.state.value}
                      id={trackOpensId}
                      onCheckedChange={(checked) => field.handleChange(checked)}
                    />
                  </div>
                </div>
              )}
            </form.Field>

            <form.Field name="trackClicks">
              {(field) => (
                <div className="flex items-start justify-between gap-6 py-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label
                      className="text-base font-medium text-kumo-strong"
                      htmlFor={trackClicksId}
                      id={trackClicksLabelId}
                    >
                      Track clicks
                    </label>
                    <span
                      className="text-sm text-kumo-subtle"
                      id={trackClicksDescId}
                    >
                      Rewrites links through{" "}
                      {organization.trackingDomain === null ? (
                        "your tracking domain"
                      ) : (
                        <span className="mq-inline-mono">
                          {organization.trackingDomain}
                        </span>
                      )}{" "}
                      using signed tokens. Unsubscribe and preferences links
                      stay untouched.
                    </span>
                  </div>
                  <div className="shrink-0 pt-0.5">
                    <Switch
                      aria-describedby={trackClicksDescId}
                      aria-labelledby={trackClicksLabelId}
                      checked={field.state.value}
                      disabled={hostedBlocked && !field.state.value}
                      id={trackClicksId}
                      onCheckedChange={(checked) => field.handleChange(checked)}
                    />
                  </div>
                </div>
              )}
            </form.Field>

            <form.Field name="utmEnabled">
              {(field) => (
                <div className="flex flex-col gap-4 py-4">
                  <div className="flex items-start justify-between gap-6">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <label
                        className="text-base font-medium text-kumo-strong"
                        htmlFor={utmEnabledId}
                        id={utmEnabledLabelId}
                      >
                        Automatic UTM tagging
                      </label>
                      <span
                        className="text-sm text-kumo-subtle"
                        id={utmEnabledDescId}
                      >
                        Appends UTM parameters to outbound http(s) links before
                        click tracking runs, skipping unsubscribe and system
                        links.
                      </span>
                    </div>
                    <div className="shrink-0 pt-0.5">
                      <Switch
                        aria-describedby={utmEnabledDescId}
                        aria-labelledby={utmEnabledLabelId}
                        checked={field.state.value}
                        id={utmEnabledId}
                        onCheckedChange={(checked) => {
                          field.handleChange(checked);

                          if (
                            checked &&
                            form.getFieldValue("utmCampaign").trim() === ""
                          ) {
                            const slug = subject
                              .trim()
                              .toLowerCase()
                              .replaceAll(/[^a-z0-9]+/gu, "_")
                              .split("_")
                              .filter((part) => part !== "")
                              .join("_")
                              .slice(0, 64);

                            if (slug !== "") {
                              form.setFieldValue("utmCampaign", slug);
                            }
                          }
                        }}
                      />
                    </div>
                  </div>

                  {field.state.value ? (
                    <div className="flex flex-col gap-3 rounded-lg border border-kumo-hairline bg-kumo-recessed p-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <form.Field
                          name="utmSource"
                          validators={{
                            onSubmit: ({ value }) =>
                              requiredUtmParamIssue(
                                form.getFieldValue("utmEnabled"),
                                value,
                                "Enter utm_source."
                              ),
                          }}
                        >
                          {(utmField) => (
                            <FormField
                              className={FIELD}
                              field={utmField}
                              label="utm_source"
                              placeholder="mailquilt"
                              size="base"
                            />
                          )}
                        </form.Field>
                        <form.Field
                          name="utmMedium"
                          validators={{
                            onSubmit: ({ value }) =>
                              requiredUtmParamIssue(
                                form.getFieldValue("utmEnabled"),
                                value,
                                "Enter utm_medium."
                              ),
                          }}
                        >
                          {(utmField) => (
                            <FormField
                              className={FIELD}
                              field={utmField}
                              label="utm_medium"
                              placeholder="email"
                              size="base"
                            />
                          )}
                        </form.Field>
                        <form.Field
                          name="utmCampaign"
                          validators={{
                            onSubmit: ({ value }) =>
                              requiredUtmParamIssue(
                                form.getFieldValue("utmEnabled"),
                                value,
                                "Enter utm_campaign."
                              ),
                          }}
                        >
                          {(utmField) => (
                            <FormField
                              className={FIELD}
                              field={utmField}
                              label="utm_campaign"
                              placeholder="spring_launch"
                              size="base"
                            />
                          )}
                        </form.Field>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <form.Field
                          name="utmContent"
                          validators={{
                            onSubmit: ({ value }) =>
                              optionalUtmParamIssue(
                                form.getFieldValue("utmEnabled"),
                                value
                              ),
                          }}
                        >
                          {(utmField) => (
                            <FormField
                              className={FIELD}
                              field={utmField}
                              label="utm_content (optional)"
                              placeholder="hero_cta"
                              size="base"
                            />
                          )}
                        </form.Field>
                        <form.Field
                          name="utmTerm"
                          validators={{
                            onSubmit: ({ value }) =>
                              optionalUtmParamIssue(
                                form.getFieldValue("utmEnabled"),
                                value
                              ),
                          }}
                        >
                          {(utmField) => (
                            <FormField
                              className={FIELD}
                              field={utmField}
                              label="utm_term (optional)"
                              placeholder="newsletter"
                              size="base"
                            />
                          )}
                        </form.Field>
                      </div>
                      <form.Field name="utmOverwriteExisting">
                        {(overwriteField) => (
                          <div className="flex items-center justify-between gap-4 pt-1">
                            <label
                              className="text-sm text-kumo-subtle"
                              htmlFor={utmOverwriteId}
                              id={utmOverwriteLabelId}
                            >
                              Overwrite existing utm_* parameters already set on
                              links
                            </label>
                            <Switch
                              aria-labelledby={utmOverwriteLabelId}
                              checked={overwriteField.state.value}
                              id={utmOverwriteId}
                              onCheckedChange={(checked) =>
                                overwriteField.handleChange(checked)
                              }
                            />
                          </div>
                        )}
                      </form.Field>
                      {utmSamplePreview === null ? null : (
                        <p className="text-xs break-all text-kumo-subtle">
                          Preview:{" "}
                          <code className="mq-inline-mono">
                            {utmSamplePreview}
                          </code>
                        </p>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
            </form.Field>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection
        about="The subject line and email content. Start from a saved template or paste HTML directly."
        title="Email"
      >
        <form.Field name="subject" validators={CHECKS.subject}>
          {(field) => <SubjectField field={field} mergeTags={mergeTags} />}
        </form.Field>
        <form.Field name="preheader" validators={CHECKS.preheader}>
          {(field) => <PreheaderField field={field} mergeTags={mergeTags} />}
        </form.Field>
        <form.Field name="html" validators={CHECKS.html}>
          {(field) => (
            <form.Field name="markdown" validators={markdownValidator}>
              {(markdownField) => (
                <ContentField
                  field={field}
                  format={format}
                  fromEmail={fromEmail}
                  fromName={fromName}
                  markdownField={markdownField}
                  mergeTags={mergeTags}
                  onChangeFormat={(nextFormat) => {
                    form.setFieldValue("format", nextFormat);
                    clearSubmitError(
                      nextFormat === "markdown" ? "html" : "markdown"
                    );
                  }}
                  onOpenTemplatePicker={() => templatePicker.setOpen(true)}
                  onTab={setTab}
                  organization={organization}
                  preheader={preheader}
                  publicPagesOrigin={publicPagesOrigin}
                  subject={subject}
                  tab={tab}
                  templatePickerButtonRef={templatePickerButton}
                  trackClicks={trackClicks}
                  trackOpens={trackOpens}
                />
              )}
            </form.Field>
          )}
        </form.Field>
        {fallbackWarningWhere === null ? null : (
          <output className="block">
            <Banner
              description={`Your ${fallbackWarningWhere} still contains default: 'fallback'. Replace 'fallback' with real text so recipients without that field don’t see the placeholder word.`}
              title="Replace placeholder fallback text before sending"
              variant="alert"
            />
          </output>
        )}
        {failureMessage === undefined ? null : (
          <Banner role="alert" title={failureMessage} variant="error" />
        )}
        <div className="mq-form-end">
          <form.Subscribe
            selector={(state) =>
              Object.values(state.fieldMeta).filter(
                (meta) => (meta?.errors.length ?? 0) > 0
              ).length
            }
          >
            {(errors) =>
              errors === 0 ? null : (
                <p className="mr-auto text-sm text-kumo-danger">
                  Fix {errors} {errors === 1 ? "field" : "fields"} to{" "}
                  {submitLabel.toLowerCase()}.
                </p>
              )
            }
          </form.Subscribe>
          <CampaignFormActions
            busy={busy}
            busyLabel={busyLabel}
            cancelHref={cancelHref}
            onSaveAndTest={
              onSaveAndTest === undefined
                ? undefined
                : () => {
                    if (busy) {
                      return;
                    }

                    submitIntentRef.current = "test";
                    formRef.current?.requestSubmit();
                  }
            }
            onSubmitClick={() => {
              submitIntentRef.current = "save";
            }}
            saveAndTestButtonRef={saveAndTestButtonRef}
            savingAction={savingAction}
            submitLabel={submitLabel}
          />
        </div>
      </SettingsSection>
      <UnsavedChangesDialog guard={guard} />
      <CampaignTemplatePickerDialog
        finalFocus={templatePickerButton}
        hasExistingHtml={hasDraftBodyContent(format, markdownValue, htmlValue)}
        key={templatePicker.key}
        onExited={templatePicker.handleExited}
        onOpenChange={templatePicker.handleOpenChange}
        onPicked={(picked) => {
          form.setFieldValue("html", picked.html);

          if (picked.format === "markdown" && picked.markdown !== null) {
            form.setFieldValue("format", "markdown");
            form.setFieldValue("markdown", picked.markdown);
          } else {
            form.setFieldValue("format", "html");
            form.setFieldValue("markdown", "");
          }

          if (
            form.getFieldValue("subject").trim() === "" &&
            picked.subject !== null &&
            picked.subject.trim() !== ""
          ) {
            form.setFieldValue("subject", picked.subject);
          }

          setTab("preview");
          toasts.add({
            description: `Copied “${picked.name}” into this draft.`,
            title: "Template applied",
          });
        }}
        open={templatePicker.open}
        organization={organization}
      />
    </form>
  );
};
