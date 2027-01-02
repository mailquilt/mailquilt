import {
  Banner,
  Button,
  Input,
  LayerCard,
  LinkButton,
  Popover,
} from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  MAX_SEGMENT_NAME_LENGTH,
  MAX_SEGMENT_PREDICATES,
  RECIPIENT_LOCALE_CATALOG,
  isRtlLocale,
  MAX_SEGMENT_RELATIVE_DAYS,
  SegmentIdSchema,
  SegmentName,
  hasRole,
} from "@repo/domain";
import type {
  CampaignStatus,
  CampaignSummary,
  Contact,
  ContactId,
  List,
  Organization,
  RecipientLocale,
  Segment,
  SegmentDefinition,
  SegmentId,
  SegmentMatchMode,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { Predicate, Schema } from "effect";
import type { RefObject } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { matchApiError } from "../../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { SquareChip } from "../../brand/quilt-block.tsx";
import { useCampaignPickerPages } from "../../campaigns/campaigns-api.ts";
import { useSyncedDraft } from "../../forms/use-synced-draft.ts";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import {
  ALL_RECIPIENT_LOCALE_OPTIONS,
  BdiLocaleName,
  formatLocalePlainLabel,
  parseRecipientLocaleOption,
} from "../../i18n/locale-ui.tsx";
import {
  CaretUpDownIcon,
  CheckIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XIcon,
} from "../../icons/icons.tsx";
import { useDialog } from "../../layout/action-dialog.tsx";
import { Breakable } from "../../layout/breakable.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { CursorPager } from "../../layout/cursor-pager.tsx";
import type { PageCursor } from "../../layout/cursor-pager.tsx";
import {
  EmptyState,
  LoadFailed,
  PatchLoader,
} from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { TableRegion } from "../../layout/table-region.tsx";
import { Tabs } from "../../layout/tabs.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../../layout/unsaved-changes-guard.tsx";
import { MIN_SM_QUERY, useMediaQuery } from "../../layout/virtual-list.tsx";
import { useIncomingWebhooks } from "../../organizations/incoming-webhooks-api.ts";
import {
  useContactFields,
  useCreateSegment,
  useLists,
  useSegment,
  useSegmentPreview,
  useSegments,
  useTags,
  useUpdateSegment,
} from "../audience-api.ts";
import { formatCappedCount, formatCount, formatDay } from "../format.ts";
import { DeleteSegmentDialog } from "./delete-segment-dialog.tsx";
import {
  buildAttributeOptions,
  compileDraftDefinition,
  compileDraftRule,
  countDraftRules,
  defaultRuleForAttribute,
  definitionToDraft,
  hasInvalidEventRule,
  initialDraftDefinition,
  isActivityCampaignStatus,
  labelForAttribute,
  labelForOperator,
  newDraftId,
  operatorOptionsFor,
  validateEventRule,
  valueInputKind,
} from "./segment-summary.ts";
import type {
  AttributeId,
  DraftDefinition,
  DraftGroup,
  DraftRule,
  EventPropertyValueType,
  SegmentContextData,
} from "./segment-summary.ts";
import { useHydratedSegmentCampaigns } from "./use-hydrated-segment-campaigns.ts";

const PREVIEW_DEBOUNCE_MS = 250;

const OPTED_OUT_OPTIONS: readonly SearchablePickerOption[] = [
  { id: "false", label: "Not opted out" },
  { id: "true", label: "Opted out" },
];

const TRACKING_ALLOWED_OPTIONS: readonly SearchablePickerOption[] = [
  { id: "true", label: "Allowed" },
  { id: "false", label: "Blocked" },
];

const BOOLEAN_OPTIONS: readonly SearchablePickerOption[] = [
  { id: "true", label: "True" },
  { id: "false", label: "False" },
];

const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  cancelled: "Cancelled",
  draft: "Draft",
  paused: "Paused",
  preparing: "Preparing",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
};

const ADDRESS_FLAG_OPTIONS: readonly SearchablePickerOption[] = [
  { id: "disposable", label: "Disposable" },
  { id: "no_mx", label: "No MX record" },
  { id: "role", label: "Role address" },
  { id: "vendor-invalid", label: "Invalid (address verifier)" },
  { id: "vendor-catch-all", label: "Catch-all (address verifier)" },
  { id: "vendor-unknown", label: "Unknown (address verifier)" },
];

const EVENT_TIME_WINDOW_OPTIONS: readonly SearchablePickerOption[] = [
  { id: "any_time", label: "Any time" },
  { id: "within_last", label: "Within last" },
];

const EVENT_PROPERTY_TYPE_OPTIONS: readonly SearchablePickerOption[] = [
  { id: "string", label: "Text" },
  { id: "number", label: "Number" },
  { id: "boolean", label: "Boolean" },
];

const EVENT_PROPERTY_TYPE_OPTIONS_WITH_NULL: readonly SearchablePickerOption[] =
  [...EVENT_PROPERTY_TYPE_OPTIONS, { id: "null", label: "Null" }];

const EVENT_PROPERTY_TYPE_OPTIONS_WITH_EMPTY: readonly SearchablePickerOption[] =
  [...EVENT_PROPERTY_TYPE_OPTIONS, { id: "empty", label: "Empty text" }];

const EVENT_PROPERTY_TYPE_LABELS: Record<EventPropertyValueType, string> = {
  boolean: "Boolean",
  empty: "Empty text",
  null: "Null",
  number: "Number",
  string: "Text",
};

const collectKnownEventNames = (
  segments: readonly Segment[] | undefined,
  webhooks:
    | readonly {
        readonly mapping: {
          readonly event: { readonly name: string } | null;
          readonly eventRouting: {
            readonly rules: readonly { readonly mailquiltEvent: string }[];
          } | null;
        };
      }[]
    | undefined
) => {
  const names = new Set<string>();

  if (segments !== undefined) {
    for (const segment of segments) {
      for (const item of segment.definition.rules) {
        if (item.kind === "group") {
          for (const rule of item.rules) {
            if (rule.kind === "event") {
              names.add(rule.eventName);
            }
          }
        } else if (item.kind === "event") {
          names.add(item.eventName);
        }
      }
    }
  }

  if (webhooks !== undefined) {
    for (const webhook of webhooks) {
      if (webhook.mapping.event !== null) {
        names.add(webhook.mapping.event.name);
      }

      if (webhook.mapping.eventRouting !== null) {
        for (const rule of webhook.mapping.eventRouting.rules) {
          names.add(rule.mailquiltEvent);
        }
      }
    }
  }

  const sorted = [...names];
  sorted.sort((left, right) => {
    if (left < right) {
      return -1;
    }

    if (left > right) {
      return 1;
    }

    return 0;
  });

  return sorted;
};

const decodeSegmentName = Schema.decodeUnknownOption(SegmentName);

const saveSegmentFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save this segment. Check your connection, then try again.",
    overrides: {
      CampaignNotFound: "A campaign referenced in these rules was deleted.",
      InsufficientScope:
        "You don’t have permission to save segments in this organization.",
      InvalidSegmentDefinition: (err) =>
        Predicate.hasProperty(err, "detail") &&
        Predicate.isString(err.detail) &&
        err.detail !== ""
          ? err.detail
          : "Check the segment rules and try again.",
      ListNotFound: "A list referenced in these rules was deleted.",
      OrganizationNotFound: "This organization is no longer available.",
      SegmentNotFound:
        "This segment no longer exists. Someone may have deleted it.",
      TagNotFound: "A tag referenced in these rules was deleted.",
    },
  });

const CampaignRuleValuePicker = ({
  ariaDescribedBy,
  context,
  invalid,
  onChange,
  value,
}: {
  ariaDescribedBy?: string;
  context: SegmentContextData;
  invalid: boolean;
  onChange: (value: string) => void;
  value: string;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const { locale } = useI18n();

  const campaignOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      context.campaigns
        .filter(
          (campaign) =>
            isActivityCampaignStatus(campaign.status) || campaign.id === value
        )
        .map((campaign) => ({
          detail: CAMPAIGN_STATUS_LABELS[campaign.status],
          id: campaign.id,
          label: campaign.subject,
        })),
    [context.campaigns, value]
  );

  const selected = context.campaigns.find((campaign) => campaign.id === value);

  const isKnownFailed =
    value !== "" && context.failedCampaignIds?.has(value) === true;

  const isKnownDeleted =
    value !== "" &&
    !isKnownFailed &&
    (context.deletedCampaignIds?.has(value) === true ||
      (selected === undefined && context.campaignsIncomplete !== true));

  const pager = context.campaignsPager;
  const handleLoadMore = () => pager?.onLoadMore();

  let pickerFooter: React.ReactNode;

  if (pager !== undefined && pager.loadMoreError) {
    pickerFooter = (
      <div className="flex items-center justify-between gap-2 text-xs text-kumo-danger">
        <span>Couldn’t load older campaigns</span>
        <button
          className="mq-press shrink-0 cursor-pointer rounded px-2 py-1 font-medium text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={handleLoadMore}
          onMouseDown={(event) => event.preventDefault()}
          type="button"
        >
          {tCommon("tryAgain")}
        </button>
      </div>
    );
  } else if (pager !== undefined && pager.isLoadingMore) {
    pickerFooter = (
      <output className="block text-xs text-kumo-subtle">
        Loading older campaigns…
      </output>
    );
  } else if (pager !== undefined && pager.hasMore) {
    pickerFooter = (
      <div className="flex items-center justify-between gap-2 text-xs text-kumo-subtle">
        <span className="tabular-nums">
          Showing {formatCount(pager.loadedCount, locale)} of{" "}
          {formatCount(pager.totalCount, locale)} campaigns
        </span>
        <button
          className="mq-press shrink-0 cursor-pointer rounded px-2 py-1 font-medium text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={handleLoadMore}
          onMouseDown={(event) => event.preventDefault()}
          type="button"
        >
          Load older
        </button>
      </div>
    );
  }

  return (
    <SearchablePicker
      aria-describedby={ariaDescribedBy}
      emptyMessage={
        pager?.hasMore === true
          ? "No matching campaigns in loaded pages"
          : "No matching campaigns"
      }
      footer={pickerFooter}
      invalid={invalid}
      itemPlural="campaigns"
      itemSingular="campaign"
      label="Campaign"
      mode="single"
      onSelect={onChange}
      options={campaignOptions}
      searchPlaceholder="Search campaigns…"
      triggerClassName="h-9 max-sm:w-full sm:min-w-[10rem] sm:max-w-[18rem] sm:flex-1 text-base"
      triggerDataEmpty={selected === undefined}
      triggerValue={(() => {
        if (selected !== undefined) {
          return selected.subject;
        }

        if (isKnownDeleted) {
          return t("segmentBuilderDeletedCampaign");
        }

        return value === "" ? t("segmentBuilderChooseCampaign") : value;
      })()}
      value={value === "" ? undefined : value}
    />
  );
};

const STATIC_PICKER_CONFIGS = {
  address_flag: {
    defaultEmpty: true,
    fallbackLabel: "Choose flag",
    label: "Address flag value",
    options: ADDRESS_FLAG_OPTIONS,
    searchPlaceholder: "Search flags…",
    triggerClassName: "h-9 max-sm:w-full sm:min-w-[9.5rem] text-base",
  },
  boolean: {
    defaultEmpty: false,
    fallbackLabel: "True",
    label: "Boolean value",
    options: BOOLEAN_OPTIONS,
    searchPlaceholder: "Search…",
    triggerClassName: "h-9 max-sm:w-full sm:min-w-[7rem] text-base",
  },
  opted_out: {
    defaultEmpty: false,
    fallbackLabel: "Not opted out",
    label: "Opt-out value",
    options: OPTED_OUT_OPTIONS,
    searchPlaceholder: "Search…",
    triggerClassName: "h-9 max-sm:w-full sm:min-w-[9rem] text-base",
  },
  snoozed: {
    defaultEmpty: false,
    fallbackLabel: "Paused (snoozed)",
    label: "Snooze status",
    options: [
      { id: "true", label: "Paused (snoozed)" },
      { id: "false", label: "Active (not snoozed)" },
    ],
    searchPlaceholder: "Search…",
    triggerClassName: "h-9 max-sm:w-full sm:min-w-[10rem] text-base",
  },
  email_frequency: {
    defaultEmpty: false,
    fallbackLabel: "Weekly digest",
    label: "Email frequency",
    options: [
      { id: "all", label: "All updates" },
      { id: "weekly", label: "Weekly digest" },
      { id: "monthly", label: "Monthly highlights" },
    ],
    searchPlaceholder: "Search…",
    triggerClassName: "h-9 max-sm:w-full sm:min-w-[10rem] text-base",
  },
  legal_basis: {
    defaultEmpty: false,
    fallbackLabel: "Implied purchase",
    label: "Legal basis",
    options: [
      { id: "express", label: "Express" },
      { id: "implied_purchase", label: "Implied purchase" },
      { id: "implied_inquiry", label: "Implied inquiry" },
      { id: "legitimate_interest", label: "Legitimate interest" },
    ],
    searchPlaceholder: "Search…",
    triggerClassName: "h-9 max-sm:w-full sm:min-w-[10rem] text-base",
  },
  tracking_allowed: {
    defaultEmpty: false,
    fallbackLabel: "Allowed",
    label: "Tracking consent value",
    options: TRACKING_ALLOWED_OPTIONS,
    searchPlaceholder: "Search…",
    triggerClassName: "h-9 max-sm:w-full sm:min-w-[8rem] text-base",
  },
} as const;

const StaticPickerRuleControl = ({
  ariaDescribedBy,
  invalid,
  kind,
  onChange,
  value,
}: {
  ariaDescribedBy: string | undefined;
  invalid: boolean;
  kind: keyof typeof STATIC_PICKER_CONFIGS;
  onChange: (value: string) => void;
  value: string;
}) => {
  const config = STATIC_PICKER_CONFIGS[kind];

  const label =
    config.options.find((item) => item.id === value)?.label ??
    config.fallbackLabel;

  return (
    <SearchablePicker
      aria-describedby={ariaDescribedBy}
      invalid={invalid}
      label={config.label}
      mode="single"
      onSelect={onChange}
      options={config.options}
      searchPlaceholder={config.searchPlaceholder}
      triggerClassName={config.triggerClassName}
      triggerDataEmpty={config.defaultEmpty ? value === "" : undefined}
      triggerValue={label}
      value={config.defaultEmpty && value === "" ? undefined : value}
    />
  );
};

const PickerRuleValueControl = ({
  context,
  errorId,
  invalid,
  kind,
  onChange,
  value,
}: {
  context: SegmentContextData;
  errorId?: string;
  invalid: boolean;
  kind:
    | "address_flag"
    | "campaign"
    | "email_frequency"
    | "legal_basis"
    | "list"
    | "tag"
    | "opted_out"
    | "snoozed"
    | "tracking_allowed"
    | "boolean";
  onChange: (value: string) => void;
  value: string;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const ariaDescribedBy = invalid ? errorId : undefined;

  const listOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      context.lists.map((list) => ({
        detail: `${formatCount(list.subscriptions.subscribed, locale)} ${t("statusSubscribed").toLowerCase()}`,
        id: list.id,
        label: list.name,
      })),
    [context.lists, locale, t]
  );

  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      context.tags.map((tag) => ({
        detail: `${formatCount(tag.contactCount, locale)}`,
        id: tag.id,
        label: tag.name,
      })),
    [context.tags, locale]
  );

  if (kind === "campaign") {
    return (
      <CampaignRuleValuePicker
        ariaDescribedBy={ariaDescribedBy}
        context={context}
        invalid={invalid}
        onChange={onChange}
        value={value}
      />
    );
  }

  if (kind === "list") {
    const selected = context.lists.find((list) => list.id === value);

    return (
      <SearchablePicker
        aria-describedby={ariaDescribedBy}
        emptyMessage={t("contactsFilterListNoMatches")}
        invalid={invalid}
        itemPlural="lists"
        itemSingular="list"
        label={t("contactsFilterListLabel")}
        mode="single"
        onSelect={onChange}
        options={listOptions}
        searchPlaceholder="Search lists…"
        triggerClassName="h-9 max-sm:w-full sm:min-w-[10rem] sm:max-w-[16rem] sm:flex-1 text-base"
        triggerDataEmpty={selected === undefined}
        triggerValue={selected?.name ?? t("segmentBuilderChooseList")}
        value={value === "" ? undefined : value}
      />
    );
  }

  if (kind === "tag") {
    const selected = context.tags.find((tag) => tag.id === value);

    return (
      <SearchablePicker
        aria-describedby={ariaDescribedBy}
        emptyMessage={t("contactsFilterTagNoMatches")}
        invalid={invalid}
        itemPlural="tags"
        itemSingular="tag"
        label={t("contactsFilterTagLabel")}
        mode="single"
        onSelect={onChange}
        options={tagOptions}
        searchPlaceholder="Search tags…"
        triggerClassName="h-9 max-sm:w-full sm:min-w-[10rem] sm:max-w-[16rem] sm:flex-1 text-base"
        triggerDataEmpty={selected === undefined}
        triggerValue={selected?.name ?? t("segmentBuilderChooseTag")}
        value={value === "" ? undefined : value}
      />
    );
  }

  return (
    <StaticPickerRuleControl
      ariaDescribedBy={ariaDescribedBy}
      invalid={invalid}
      kind={kind}
      onChange={onChange}
      value={value}
    />
  );
};

const PICKER_VALUE_KINDS = new Set([
  "address_flag",
  "boolean",
  "campaign",
  "email_frequency",
  "legal_basis",
  "list",
  "opted_out",
  "snoozed",
  "tag",
  "tracking_allowed",
]);

const isPickerValueKind = (
  kind: ReturnType<typeof valueInputKind>
): kind is
  | "address_flag"
  | "boolean"
  | "campaign"
  | "email_frequency"
  | "legal_basis"
  | "list"
  | "opted_out"
  | "snoozed"
  | "tag"
  | "tracking_allowed" => PICKER_VALUE_KINDS.has(kind);

const LOCALE_TRIGGER_PREVIEW_LIMIT = 3;
const TOTAL_RECIPIENT_LOCALES = RECIPIENT_LOCALE_CATALOG.length;

const formatSelectedLocaleSummary = (
  selectedCodes: readonly RecipientLocale[]
) => {
  if (selectedCodes.length === 0) {
    return "Choose languages…";
  }

  const [first] = selectedCodes;

  if (selectedCodes.length === 1 && first !== undefined) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <span className="font-mono text-xs text-kumo-strong uppercase">
          {first}
        </span>
        <BdiLocaleName locale={first} />
      </span>
    );
  }

  const previewCodes = selectedCodes
    .slice(0, LOCALE_TRIGGER_PREVIEW_LIMIT)
    .map((code) => code.toUpperCase())
    .join(", ");

  const remaining = selectedCodes.length - LOCALE_TRIGGER_PREVIEW_LIMIT;

  return remaining > 0
    ? `${selectedCodes.length} languages: ${previewCodes}, +${remaining} more`
    : `${selectedCodes.length} languages: ${previewCodes}`;
};

const LocaleMultiChecklist = ({
  onToggle,
  query,
  selectedSet,
  touchTall = false,
}: {
  readonly onToggle: (locale: RecipientLocale) => void;
  readonly query: string;
  readonly selectedSet: ReadonlySet<RecipientLocale>;
  readonly touchTall?: boolean;
}) => {
  const normalized = query.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      normalized === ""
        ? RECIPIENT_LOCALE_CATALOG
        : RECIPIENT_LOCALE_CATALOG.filter((entry) => {
            const haystack =
              `${entry.englishName} ${entry.nativeName} ${entry.code}${entry.dir === "rtl" ? " rtl right-to-left" : ""}`.toLowerCase();

            return haystack.includes(normalized);
          }),
    [normalized]
  );

  if (filtered.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-sm text-kumo-subtle">
        No matching languages
      </p>
    );
  }

  return (
    <ul aria-label="Languages" className="flex flex-col gap-0.5">
      {filtered.map((entry) => {
        const isSelected = selectedSet.has(entry.code);
        const showEnglish = entry.nativeName !== entry.englishName;

        return (
          <li key={entry.code}>
            <label
              className={[
                "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left select-none",
                touchTall ? "min-h-11 py-2" : "min-h-9 py-1.5",
                isSelected
                  ? "bg-kumo-tint text-kumo-strong"
                  : "text-kumo-default hover:bg-kumo-tint/60",
              ].join(" ")}
            >
              <input
                checked={isSelected}
                className="peer sr-only"
                onChange={() => onToggle(entry.code)}
                type="checkbox"
              />
              <span
                aria-hidden="true"
                className={[
                  "flex size-4 shrink-0 items-center justify-center rounded-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-kumo-focus",
                  isSelected
                    ? "bg-kumo-brand text-kumo-inverse"
                    : "border border-(--mq-control-border) bg-kumo-control",
                ].join(" ")}
              >
                {isSelected ? (
                  <CheckIcon className="size-3" weight="bold" />
                ) : null}
              </span>
              <span className="w-16 shrink-0 font-mono text-xs text-kumo-strong uppercase">
                {entry.code}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-kumo-strong">
                <BdiLocaleName locale={entry.code} />
              </span>
              {showEnglish ? (
                <span
                  className={`max-w-[6.5rem] shrink-0 truncate text-xs ${isSelected ? "text-kumo-default" : "text-kumo-subtle"}`}
                >
                  {entry.englishName}
                </span>
              ) : null}
              {entry.dir === "rtl" ? (
                <SquareChip tone="strong">RTL</SquareChip>
              ) : null}
            </label>
          </li>
        );
      })}
    </ul>
  );
};

const LocaleMultiPicker = ({
  ariaDescribedBy,
  invalid,
  onChange,
  value,
}: {
  readonly ariaDescribedBy: string | undefined;
  readonly invalid: boolean;
  readonly onChange: (value: string) => void;
  readonly value: string;
}) => {
  const isDesktop = useMediaQuery(MIN_SM_QUERY);
  const labelId = useId();
  const valueId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const selectedCodes = useMemo(
    () =>
      value
        .split(",")
        .map((item) => parseRecipientLocaleOption(item.trim()))
        .filter((item): item is RecipientLocale => item !== undefined),
    [value]
  );

  const selectedSet = useMemo(() => new Set(selectedCodes), [selectedCodes]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);

    if (!next) {
      setQuery("");
    }
  };

  const handleToggle = (code: RecipientLocale) => {
    const next = selectedSet.has(code)
      ? selectedCodes.filter((item) => item !== code)
      : [...selectedCodes, code];

    onChange(next.join(","));
  };

  const handleClear = () => {
    onChange("");
  };

  const isEmpty = selectedCodes.length === 0;
  const countLabel = `${selectedCodes.length} of ${TOTAL_RECIPIENT_LOCALES} selected`;

  const triggerButton = (
    <button
      aria-describedby={ariaDescribedBy}
      aria-expanded={open}
      // oxlint-disable-next-line jsx-a11y/role-supports-aria-props -- WARNING: form-bound picker triggers expose invalid validation state alongside data-invalid so assistive tech announces field errors.
      aria-invalid={invalid && isEmpty ? true : undefined}
      aria-labelledby={`${labelId} ${valueId}`}
      className={[
        "mq-picker-button inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg bg-kumo-control px-3 text-base text-kumo-strong ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg",
        invalid && isEmpty ? "!ring-kumo-danger" : "",
      ].join(" ")}
      data-empty={isEmpty ? "" : undefined}
      data-invalid={invalid && isEmpty ? "" : undefined}
      ref={triggerRef}
      type="button"
    >
      <span className="sr-only" id={labelId}>
        Languages
      </span>
      <span
        className={`min-w-0 truncate ${isEmpty ? "text-kumo-subtle" : "text-kumo-strong"}`}
        id={valueId}
      >
        {formatSelectedLocaleSummary(selectedCodes)}
      </span>
      <CaretUpDownIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-kumo-subtle"
      />
    </button>
  );

  if (!isDesktop) {
    return (
      <div className="min-w-0 flex-1 max-sm:w-full">
        <Drawer.Root
          onOpenChange={handleOpenChange}
          open={open}
          swipeDirection="down"
        >
          <Drawer.Trigger render={triggerButton} />
          <Drawer.Portal>
            <Drawer.Backdrop className="fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
            <Drawer.Viewport className="fixed inset-0 z-61 flex items-end">
              <Drawer.Popup
                className="mq-sheet-popup flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-kumo-line bg-kumo-base shadow-sheet transition-transform duration-200 ease-out outline-none data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full"
                finalFocus={() => triggerRef.current}
              >
                <span
                  aria-hidden="true"
                  className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
                />
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-kumo-hairline px-4 pt-2 pb-3">
                  <div className="min-w-0">
                    <Drawer.Title className="font-display text-display-sm font-semibold text-kumo-strong">
                      Select languages
                    </Drawer.Title>
                    <Drawer.Description className="text-xs text-kumo-subtle tabular-nums">
                      {countLabel}
                    </Drawer.Description>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      className="h-9 px-3"
                      disabled={isEmpty}
                      onClick={handleClear}
                      type="button"
                      variant="secondary"
                    >
                      Clear
                    </Button>
                    <Drawer.Close
                      render={
                        <Button
                          aria-label="Close language picker"
                          className="size-9.5 shrink-0 justify-center px-0"
                          variant="ghost"
                        />
                      }
                    >
                      <XIcon aria-hidden="true" className="size-4" />
                    </Drawer.Close>
                  </div>
                </div>

                <div className="shrink-0 border-b border-kumo-hairline px-4 py-3">
                  <div className="relative">
                    <MagnifyingGlassIcon
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
                    />
                    <Input
                      aria-label="Search languages"
                      className="h-11 w-full pl-9 text-lg"
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search 50 languages…"
                      type="search"
                      value={query}
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
                  <LocaleMultiChecklist
                    onToggle={handleToggle}
                    query={query}
                    selectedSet={selectedSet}
                    touchTall
                  />
                </div>

                <div className="shrink-0 border-t border-kumo-hairline bg-kumo-base px-4 pt-3 pb-sheet-bottom">
                  <Button
                    className="h-11 w-full justify-center text-lg"
                    onClick={() => handleOpenChange(false)}
                    type="button"
                    variant="primary"
                  >
                    Done
                  </Button>
                </div>
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.Root>
      </div>
    );
  }

  return (
    <div className="min-w-0 flex-1 sm:max-w-[18rem] sm:min-w-[10rem]">
      <Popover onOpenChange={handleOpenChange} open={open}>
        <Popover.Trigger render={triggerButton} />
        <Popover.Content
          align="start"
          className="z-62 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-kumo-line bg-kumo-base p-0 shadow-lg"
          side="bottom"
          sideOffset={6}
        >
          <div className="border-b border-kumo-hairline p-2">
            <div className="relative">
              <MagnifyingGlassIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-kumo-subtle"
              />
              <Input
                aria-label="Search languages"
                className="h-9 w-full pl-8 text-base"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search 50 languages…"
                type="search"
                value={query}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-kumo-hairline bg-kumo-elevated/50 px-3 py-1.5">
            <span className="text-xs text-kumo-subtle tabular-nums">
              {countLabel}
            </span>
            <button
              className="mq-press cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40"
              disabled={isEmpty}
              onClick={handleClear}
              type="button"
            >
              Clear
            </button>
          </div>

          <div className="max-h-[220px] overflow-y-auto p-1.5">
            <LocaleMultiChecklist
              onToggle={handleToggle}
              query={query}
              selectedSet={selectedSet}
            />
          </div>
        </Popover.Content>
      </Popover>
    </div>
  );
};

const LocaleRuleValueControl = ({
  ariaDescribedBy,
  ariaInvalid,
  invalid,
  invalidRing,
  kind,
  onChange,
  value,
}: {
  readonly ariaDescribedBy: string | undefined;
  readonly ariaInvalid: boolean | undefined;
  readonly invalid: boolean;
  readonly invalidRing: string;
  readonly kind: "locale_multi" | "locale_prefix" | "locale_single";
  readonly onChange: (value: string) => void;
  readonly value: string;
}) => {
  if (kind === "locale_single") {
    const parsed = parseRecipientLocaleOption(value);

    return (
      <SearchablePicker
        aria-describedby={ariaDescribedBy}
        invalid={invalid}
        label="Locale"
        mode="single"
        onSelect={onChange}
        options={ALL_RECIPIENT_LOCALE_OPTIONS}
        searchPlaceholder="Search 50 languages…"
        triggerClassName="h-9 max-sm:h-11 max-sm:w-full max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg sm:min-w-[13rem] text-base"
        triggerDataEmpty={parsed === undefined}
        triggerValue={
          parsed === undefined
            ? "Choose language"
            : formatLocalePlainLabel(parsed)
        }
        value={parsed}
      />
    );
  }

  if (kind === "locale_multi") {
    return (
      <LocaleMultiPicker
        ariaDescribedBy={ariaDescribedBy}
        invalid={invalid}
        onChange={onChange}
        value={value}
      />
    );
  }

  return (
    <Input
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      aria-label="Language prefix"
      className={`h-9 text-base max-sm:h-11 max-sm:w-full max-sm:text-lg sm:max-w-[14rem] sm:min-w-[9rem] sm:flex-1 pointer-coarse:h-11 pointer-coarse:text-lg${invalidRing}`}
      onChange={(event) => onChange(event.target.value)}
      placeholder="e.g. de, fr, zh-Hans"
      type="text"
      value={value}
    />
  );
};

const RuleValueControl = ({
  context,
  errorId,
  invalid,
  onChange,
  rule,
}: {
  context: SegmentContextData;
  errorId?: string;
  invalid: boolean;
  onChange: (value: string) => void;
  rule: DraftRule;
}) => {
  const t = useT("audience");
  const kind = valueInputKind(rule.attribute, rule.operator, context.fields);

  if (kind === "none" || kind === "event") {
    return null;
  }

  if (isPickerValueKind(kind)) {
    return (
      <PickerRuleValueControl
        context={context}
        errorId={errorId}
        invalid={invalid}
        kind={kind}
        onChange={onChange}
        value={rule.value}
      />
    );
  }

  const ariaInvalid = invalid || undefined;
  const ariaDescribedBy = invalid ? errorId : undefined;
  const invalidRing = invalid ? " !ring-kumo-danger" : "";

  if (
    kind === "locale_single" ||
    kind === "locale_multi" ||
    kind === "locale_prefix"
  ) {
    return (
      <LocaleRuleValueControl
        ariaDescribedBy={ariaDescribedBy}
        ariaInvalid={ariaInvalid}
        invalid={invalid}
        invalidRing={invalidRing}
        kind={kind}
        onChange={onChange}
        value={rule.value}
      />
    );
  }

  if (kind === "days") {
    return (
      <div className="flex items-center gap-2">
        <Input
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          aria-label={t("segmentBuilderDaysLabel")}
          className={`h-9 w-24 text-base tabular-nums max-sm:text-lg pointer-coarse:text-lg${invalidRing}`}
          max={MAX_SEGMENT_RELATIVE_DAYS}
          min={1}
          onChange={(event) => onChange(event.target.value)}
          placeholder="30"
          type="number"
          value={rule.value}
        />
        <span className="text-sm text-kumo-subtle">
          {rule.operator === "more_than_days_ago"
            ? t("segmentBuilderDaysAgo")
            : t("segmentBuilderDaysSuffix")}
        </span>
      </div>
    );
  }

  if (kind === "count" || kind === "number") {
    return (
      <Input
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        aria-label={t("segmentBuilderValueLabel")}
        className={`h-9 w-28 text-base tabular-nums max-sm:text-lg pointer-coarse:text-lg${invalidRing}`}
        min={kind === "count" ? 0 : undefined}
        onChange={(event) => onChange(event.target.value)}
        placeholder={kind === "count" ? "1" : "0"}
        step={kind === "count" ? "1" : "any"}
        type="number"
        value={rule.value}
      />
    );
  }

  if (kind === "date") {
    return (
      <Input
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        aria-label={t("segmentBuilderDateLabel")}
        className={`h-9 w-40 text-base tabular-nums max-sm:text-lg pointer-coarse:text-lg${invalidRing}`}
        onChange={(event) => onChange(event.target.value)}
        type="date"
        value={rule.value}
      />
    );
  }

  return (
    <Input
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      aria-label={t("segmentBuilderValueLabel")}
      className={`h-9 text-base max-sm:w-full max-sm:text-lg sm:max-w-[16rem] sm:min-w-[11rem] sm:flex-1 pointer-coarse:text-lg${invalidRing}`}
      onChange={(event) => onChange(event.target.value)}
      placeholder={rule.attribute === "email" ? "@example.com" : "Enter value"}
      type="text"
      value={rule.value}
    />
  );
};

interface EventTouchedState {
  readonly days?: boolean;
  readonly eventName?: boolean;
  readonly propertyKey?: boolean;
  readonly propertyValue?: boolean;
}

const EventPropertyFilterRow = ({
  onBlurField,
  onChange,
  onRemove,
  propertyKeyError,
  propertyKeyErrorId,
  propertyKeyRef,
  propertyValueError,
  propertyValueErrorId,
  rule,
}: {
  onBlurField: (field: "propertyKey" | "propertyValue") => void;
  onChange: (next: DraftRule) => void;
  onRemove: () => void;
  propertyKeyError?: string;
  propertyKeyErrorId: string;
  propertyKeyRef: RefObject<HTMLInputElement | null>;
  propertyValueError?: string;
  propertyValueErrorId: string;
  rule: DraftRule;
}) => {
  const t = useT("audience");

  const propertyType: EventPropertyValueType =
    rule.eventPropertyType ?? "string";

  let typeOptions = EVENT_PROPERTY_TYPE_OPTIONS;

  if (propertyType === "null") {
    typeOptions = EVENT_PROPERTY_TYPE_OPTIONS_WITH_NULL;
  } else if (propertyType === "empty") {
    typeOptions = EVENT_PROPERTY_TYPE_OPTIONS_WITH_EMPTY;
  }

  const handleTypeChange = (nextTypeId: string) => {
    if (
      nextTypeId !== "string" &&
      nextTypeId !== "number" &&
      nextTypeId !== "boolean" &&
      nextTypeId !== "null" &&
      nextTypeId !== "empty"
    ) {
      return;
    }

    if (nextTypeId === propertyType) {
      return;
    }

    let nextValue = "";

    if (nextTypeId === "boolean") {
      nextValue = "true";
    } else if (nextTypeId === "null") {
      nextValue = "null";
    } else if (nextTypeId === "empty") {
      nextValue = "";
    } else if (nextTypeId === "number") {
      const parsed = Number((rule.eventPropertyValue ?? "").trim());
      nextValue =
        (rule.eventPropertyValue ?? "").trim() !== "" && Number.isFinite(parsed)
          ? String(parsed)
          : "";
    } else if (propertyType === "null" || propertyType === "empty") {
      nextValue = "";
    } else {
      nextValue = rule.eventPropertyValue ?? "";
    }

    onChange({
      ...rule,
      eventPropertyType: nextTypeId,
      eventPropertyValue: nextValue,
    });
  };

  const valueControl = () => {
    if (propertyType === "null" || propertyType === "empty") {
      return (
        <span className="inline-flex h-9 items-center rounded-md bg-kumo-elevated px-3 text-sm text-kumo-subtle ring ring-kumo-hairline">
          {EVENT_PROPERTY_TYPE_LABELS[propertyType]}
        </span>
      );
    }

    if (propertyType === "boolean") {
      const label =
        BOOLEAN_OPTIONS.find((item) => item.id === rule.eventPropertyValue)
          ?.label ?? "True";

      return (
        <SearchablePicker
          label="Property value"
          mode="single"
          onSelect={(next) => onChange({ ...rule, eventPropertyValue: next })}
          options={BOOLEAN_OPTIONS}
          searchPlaceholder="Search…"
          triggerClassName="h-9 max-sm:w-full sm:min-w-[7rem] text-base"
          triggerValue={label}
          value={rule.eventPropertyValue === "false" ? "false" : "true"}
        />
      );
    }

    if (propertyType === "number") {
      return (
        <Input
          aria-describedby={
            propertyValueError === undefined ? undefined : propertyValueErrorId
          }
          aria-invalid={propertyValueError !== undefined || undefined}
          aria-label="Property value"
          className={`h-9 w-full text-base tabular-nums max-sm:text-lg sm:w-[9rem] pointer-coarse:text-lg${propertyValueError === undefined ? "" : " !ring-kumo-danger"}`}
          onBlur={() => onBlurField("propertyValue")}
          onChange={(event) =>
            onChange({ ...rule, eventPropertyValue: event.target.value })
          }
          placeholder="0"
          step="any"
          type="number"
          value={rule.eventPropertyValue ?? ""}
        />
      );
    }

    return (
      <Input
        aria-describedby={
          propertyValueError === undefined ? undefined : propertyValueErrorId
        }
        aria-invalid={propertyValueError !== undefined || undefined}
        aria-label="Property value"
        className={`h-9 w-full text-base max-sm:text-lg sm:w-[11.5rem] pointer-coarse:text-lg${propertyValueError === undefined ? "" : " !ring-kumo-danger"}`}
        onBlur={() => onBlurField("propertyValue")}
        onChange={(event) =>
          onChange({ ...rule, eventPropertyValue: event.target.value })
        }
        placeholder="Value"
        type="text"
        value={rule.eventPropertyValue ?? ""}
      />
    );
  };

  return (
    <div className="flex flex-col gap-1.5 border-t border-kumo-hairline pt-2 sm:border-t-0 sm:pt-0">
      <div className="flex flex-col items-stretch gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
        <div className="flex items-center justify-between gap-2 sm:contents">
          <span className="text-xs font-medium text-kumo-subtle sm:text-sm sm:font-normal">
            {t("segmentBuilderPropertyLabel")}
          </span>
          <button
            className="mq-press inline-flex min-h-7 cursor-pointer items-center rounded-md px-1.5 text-sm font-medium whitespace-nowrap text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus sm:order-10 sm:ml-auto sm:min-h-8 sm:px-2"
            onClick={onRemove}
            type="button"
          >
            {t("segmentBuilderRemoveProperty")}
          </button>
        </div>
        <Input
          aria-describedby={
            propertyKeyError === undefined ? undefined : propertyKeyErrorId
          }
          aria-invalid={propertyKeyError !== undefined || undefined}
          aria-label={t("segmentBuilderPropertyNameLabel")}
          autoCapitalize="none"
          autoCorrect="off"
          className={`h-9 w-full text-base max-sm:text-lg sm:w-[10.5rem] pointer-coarse:text-lg${propertyKeyError === undefined ? "" : " !ring-kumo-danger"}`}
          onBlur={() => onBlurField("propertyKey")}
          onChange={(event) =>
            onChange({ ...rule, eventPropertyKey: event.target.value })
          }
          placeholder={t("segmentBuilderPropertyNameLabel")}
          ref={propertyKeyRef}
          spellCheck={false}
          type="text"
          value={rule.eventPropertyKey ?? ""}
        />
        <span className="text-sm text-kumo-subtle">
          {t("segmentBuilderEquals")}
        </span>
        <SearchablePicker
          label="Property value type"
          mode="single"
          onSelect={handleTypeChange}
          options={typeOptions}
          searchPlaceholder="Search…"
          triggerClassName="h-9 max-sm:w-full sm:min-w-[6.75rem] text-base"
          triggerValue={EVENT_PROPERTY_TYPE_LABELS[propertyType]}
          value={propertyType}
        />
        {valueControl()}
      </div>
      {propertyKeyError === undefined ? null : (
        <p
          className="text-xs text-kumo-danger"
          id={propertyKeyErrorId}
          role="alert"
        >
          {propertyKeyError}
        </p>
      )}
      {propertyValueError === undefined ? null : (
        <p
          className="text-xs text-kumo-danger"
          id={propertyValueErrorId}
          role="alert"
        >
          {propertyValueError}
        </p>
      )}
    </div>
  );
};

const EventRuleRefinements = ({
  daysError,
  daysErrorId,
  onBlurField,
  onChange,
  onRemoveProperty,
  propertyKeyError,
  propertyKeyErrorId,
  propertyValueError,
  propertyValueErrorId,
  rule,
}: {
  daysError?: string;
  daysErrorId: string;
  onBlurField: (field: "days" | "propertyKey" | "propertyValue") => void;
  onChange: (next: DraftRule) => void;
  onRemoveProperty: () => void;
  propertyKeyError?: string;
  propertyKeyErrorId: string;
  propertyValueError?: string;
  propertyValueErrorId: string;
  rule: DraftRule;
}) => {
  const t = useT("audience");

  const windowMode =
    rule.eventWindow === "within_last" ? "within_last" : "any_time";

  const propertyEnabled = rule.eventPropertyEnabled === true;
  const addPropertyRef = useRef<HTMLButtonElement>(null);
  const propertyKeyRef = useRef<HTMLInputElement>(null);
  const pendingFocusRef = useRef<"add" | "key" | null>(null);

  useEffect(() => {
    if (pendingFocusRef.current === "key" && propertyEnabled) {
      pendingFocusRef.current = null;
      propertyKeyRef.current?.focus();
    } else if (pendingFocusRef.current === "add" && !propertyEnabled) {
      pendingFocusRef.current = null;
      addPropertyRef.current?.focus();
    }
  }, [propertyEnabled]);

  const handleEnableProperty = () => {
    pendingFocusRef.current = "key";
    onChange({
      ...rule,
      eventPropertyEnabled: true,
      eventPropertyKey: rule.eventPropertyKey ?? "",
      eventPropertyType: rule.eventPropertyType ?? "string",
      eventPropertyValue: rule.eventPropertyValue ?? "",
    });
  };

  const handleRemoveProperty = () => {
    pendingFocusRef.current = "add";
    onRemoveProperty();
  };

  const handleWindowChange = (nextWindow: string) => {
    if (nextWindow === "within_last") {
      onChange({
        ...rule,
        eventDays:
          rule.eventDays === undefined || rule.eventDays === ""
            ? "30"
            : rule.eventDays,
        eventWindow: "within_last",
      });

      return;
    }

    onChange({
      ...rule,
      eventWindow: "any_time",
    });
  };

  return (
    <div className="ml-1.5 flex flex-col gap-2 border-l-2 border-kumo-hairline pl-3.5 max-sm:ml-0.5 max-sm:gap-2.5 max-sm:pl-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchablePicker
          emptyMessage="No matching windows"
          itemPlural="windows"
          itemSingular="window"
          label="Time window"
          mode="single"
          onSelect={handleWindowChange}
          options={EVENT_TIME_WINDOW_OPTIONS}
          searchPlaceholder="Search…"
          triggerClassName="h-9 min-w-[8.25rem] max-sm:flex-1 text-base"
          triggerValue={
            windowMode === "within_last" ? "Within last" : "Any time"
          }
          value={windowMode}
        />

        {windowMode === "within_last" ? (
          <div className="inline-flex items-center gap-2">
            <Input
              aria-describedby={
                daysError === undefined ? undefined : daysErrorId
              }
              aria-invalid={daysError !== undefined || undefined}
              aria-label={t("segmentBuilderDaysLabel")}
              className={`h-9 w-20 text-base tabular-nums max-sm:w-[4.5rem] max-sm:text-lg pointer-coarse:text-lg${daysError === undefined ? "" : " !ring-kumo-danger"}`}
              max={MAX_SEGMENT_RELATIVE_DAYS}
              min={1}
              onBlur={() => onBlurField("days")}
              onChange={(event) =>
                onChange({ ...rule, eventDays: event.target.value })
              }
              placeholder="30"
              type="number"
              value={rule.eventDays ?? "30"}
            />
            <span className="text-sm text-kumo-subtle">
              {t("segmentBuilderDaysSuffix")}
            </span>
          </div>
        ) : null}

        {propertyEnabled ? null : (
          <button
            className="mq-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm font-medium text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:pl-0"
            onClick={handleEnableProperty}
            ref={addPropertyRef}
            type="button"
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            <span>{t("segmentBuilderFilterByProperty")}</span>
          </button>
        )}
      </div>

      {daysError === undefined ? null : (
        <p className="text-xs text-kumo-danger" id={daysErrorId} role="alert">
          {daysError}
        </p>
      )}

      {propertyEnabled ? (
        <EventPropertyFilterRow
          onBlurField={onBlurField}
          onChange={onChange}
          onRemove={handleRemoveProperty}
          propertyKeyError={propertyKeyError}
          propertyKeyErrorId={propertyKeyErrorId}
          propertyKeyRef={propertyKeyRef}
          propertyValueError={propertyValueError}
          propertyValueErrorId={propertyValueErrorId}
          rule={rule}
        />
      ) : null}
    </div>
  );
};

const EventNameInput = ({
  error,
  errorId,
  listId,
  onBlur,
  onChange,
  suggestions,
  value,
}: {
  readonly error?: string;
  readonly errorId: string;
  readonly listId: string;
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
  readonly suggestions: readonly string[];
  readonly value: string;
}) => {
  const t = useT("audience");

  return (
    <>
      <Input
        aria-describedby={error === undefined ? undefined : errorId}
        aria-invalid={error !== undefined || undefined}
        aria-label={t("segmentBuilderEventNameLabel")}
        autoCapitalize="none"
        autoCorrect="off"
        className={`h-9 text-base max-sm:w-full max-sm:text-lg sm:max-w-[16rem] sm:min-w-[11rem] sm:flex-1 pointer-coarse:text-lg${error === undefined ? "" : " !ring-kumo-danger"}`}
        list={suggestions.length > 0 ? listId : undefined}
        maxLength={64}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        placeholder="e.g. order_placed"
        spellCheck={false}
        type="text"
        value={value}
      />
      {suggestions.length > 0 ? (
        <datalist id={listId}>
          {suggestions.map((eventName) => (
            <option key={eventName} value={eventName}>
              {eventName}
            </option>
          ))}
        </datalist>
      ) : null}
    </>
  );
};

const EventRuleRow = ({
  attributeOptions,
  canRemove,
  eventNameSuggestions,
  onAttributeChange,
  onChange,
  onOperatorChange,
  onRemove,
  operatorLabel,
  operatorOptions,
  removeButtonRef,
  rule,
  showValidation,
}: {
  attributeOptions: readonly SearchablePickerOption[];
  canRemove: boolean;
  eventNameSuggestions: readonly string[];
  onAttributeChange: (nextAttributeId: string) => void;
  onChange: (next: DraftRule) => void;
  onOperatorChange: (nextOperator: string) => void;
  onRemove: () => void;
  operatorLabel: string;
  operatorOptions: readonly SearchablePickerOption[];
  removeButtonRef?: React.Ref<HTMLButtonElement>;
  rule: DraftRule;
  showValidation: boolean;
}) => {
  const t = useT("audience");
  const baseId = useId();
  const [touched, setTouched] = useState<EventTouchedState>({});
  const errors = validateEventRule(rule);
  const eventNamesListId = `${baseId}-event-names`;

  const visibleEventNameError =
    showValidation || touched.eventName || rule.value.trim() !== ""
      ? errors.eventName
      : undefined;

  const visibleDaysError =
    showValidation || touched.days || (rule.eventDays ?? "").trim() !== ""
      ? errors.days
      : undefined;

  const visiblePropertyKeyError =
    showValidation ||
    touched.propertyKey ||
    (rule.eventPropertyKey ?? "").trim() !== ""
      ? errors.propertyKey
      : undefined;

  const visiblePropertyValueError =
    showValidation ||
    touched.propertyValue ||
    (rule.eventPropertyValue ?? "").trim() !== ""
      ? errors.propertyValue
      : undefined;

  const eventNameErrorId = `${baseId}-event-name-error`;
  const daysErrorId = `${baseId}-event-days-error`;
  const propertyKeyErrorId = `${baseId}-event-prop-key-error`;
  const propertyValueErrorId = `${baseId}-event-prop-value-error`;

  const handleBlurField = (
    field: "days" | "eventName" | "propertyKey" | "propertyValue"
  ) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  };

  const handleRemoveProperty = () => {
    setTouched((prev) => ({
      ...prev,
      propertyKey: false,
      propertyValue: false,
    }));
    onChange({
      ...rule,
      eventPropertyEnabled: false,
      eventPropertyKey: "",
      eventPropertyType: "string",
      eventPropertyValue: "",
    });
  };

  return (
    <div className="relative flex flex-col gap-2 rounded-md bg-kumo-elevated/45 px-2.5 py-2">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-col items-stretch gap-2 max-sm:pr-13 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchablePicker
            emptyMessage="No matching attributes"
            itemPlural="attributes"
            itemSingular="attribute"
            label={t("segmentBuilderAttributeLabel")}
            mode="single"
            onSelect={onAttributeChange}
            options={attributeOptions}
            searchPlaceholder="Search attributes…"
            triggerClassName="h-9 max-sm:h-11 max-sm:w-full sm:min-w-[9.5rem] text-base pointer-coarse:h-11"
            triggerValue="Event"
            value={rule.attribute}
          />

          <SearchablePicker
            emptyMessage="No matching operators"
            itemPlural="operators"
            itemSingular="operator"
            label={t("segmentBuilderOperatorLabel")}
            mode="single"
            onSelect={onOperatorChange}
            options={operatorOptions}
            searchPlaceholder="Search operators…"
            triggerClassName="h-9 max-sm:h-11 max-sm:w-full sm:min-w-[8.5rem] text-base pointer-coarse:h-11"
            triggerValue={operatorLabel}
            value={rule.operator}
          />

          <EventNameInput
            error={visibleEventNameError}
            errorId={eventNameErrorId}
            listId={eventNamesListId}
            onBlur={() => handleBlurField("eventName")}
            onChange={(nextValue) => onChange({ ...rule, value: nextValue })}
            suggestions={eventNameSuggestions}
            value={rule.value}
          />

          <button
            aria-label={t("segmentBuilderRemoveConditionAria")}
            className="mq-press flex size-9.5 shrink-0 cursor-pointer items-center justify-center rounded-md text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 max-sm:absolute max-sm:top-2 max-sm:right-2 max-sm:size-11.5 sm:ml-auto"
            disabled={!canRemove}
            onClick={onRemove}
            ref={removeButtonRef}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </button>
        </div>

        {visibleEventNameError === undefined ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={eventNameErrorId}
            role="alert"
          >
            {visibleEventNameError}
          </p>
        )}
      </div>

      <EventRuleRefinements
        daysError={visibleDaysError}
        daysErrorId={daysErrorId}
        onBlurField={handleBlurField}
        onChange={onChange}
        onRemoveProperty={handleRemoveProperty}
        propertyKeyError={visiblePropertyKeyError}
        propertyKeyErrorId={propertyKeyErrorId}
        propertyValueError={visiblePropertyValueError}
        propertyValueErrorId={propertyValueErrorId}
        rule={rule}
      />
    </div>
  );
};

const RuleRow = ({
  canRemove,
  context,
  eventNameSuggestions,
  onChange,
  onRemove,
  removeButtonRef,
  rule,
  showValidation,
}: {
  canRemove: boolean;
  context: SegmentContextData;
  eventNameSuggestions: readonly string[];
  onChange: (next: DraftRule) => void;
  onRemove: () => void;
  removeButtonRef?: React.Ref<HTMLButtonElement>;
  rule: DraftRule;
  showValidation: boolean;
}) => {
  const t = useT("audience");
  const ruleErrorId = useId();

  const attributeOptions = useMemo(
    () => buildAttributeOptions(context.fields, rule.attribute),
    [context.fields, rule.attribute]
  );

  const operatorOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      operatorOptionsFor(rule.attribute, context.fields).map((option) => ({
        id: option.id,
        label: option.label,
      })),
    [context.fields, rule.attribute]
  );

  const handleAttributeChange = (nextAttributeId: string) => {
    // SAFETY: SearchablePicker only yields IDs produced by buildAttributeOptions, which are valid AttributeId values.
    const nextAttribute = nextAttributeId as AttributeId;

    if (nextAttribute === rule.attribute) {
      return;
    }

    onChange(defaultRuleForAttribute(nextAttribute, context, rule.id));
  };

  const handleOperatorChange = (nextOperator: string) => {
    const prevKind = valueInputKind(
      rule.attribute,
      rule.operator,
      context.fields
    );

    const nextKind = valueInputKind(
      rule.attribute,
      nextOperator,
      context.fields
    );

    let nextValue = rule.value;

    if (nextKind === "none") {
      nextValue = "";
    } else if (nextKind !== prevKind) {
      if (nextKind === "days") {
        nextValue = "30";
      } else if (nextKind === "boolean") {
        nextValue = "true";
      } else if (nextKind === "opted_out") {
        nextValue = "false";
      } else if (nextKind === "snoozed") {
        nextValue = "true";
      } else if (nextKind === "email_frequency") {
        nextValue = "weekly";
      } else if (nextKind === "tracking_allowed") {
        nextValue = "true";
      } else if (nextKind === "legal_basis") {
        nextValue = "implied_purchase";
      } else if (nextKind === "address_flag") {
        nextValue = "disposable";
      } else if (prevKind === "locale_single" && nextKind === "locale_multi") {
        nextValue = rule.value;
      } else if (prevKind === "locale_multi" && nextKind === "locale_single") {
        nextValue = rule.value.split(",")[0] ?? "";
      } else {
        nextValue = "";
      }
    }

    onChange({
      ...rule,
      operator: nextOperator,
      value: nextValue,
    });
  };

  if (rule.attribute === "event") {
    return (
      <EventRuleRow
        attributeOptions={attributeOptions}
        canRemove={canRemove}
        eventNameSuggestions={eventNameSuggestions}
        onAttributeChange={handleAttributeChange}
        onChange={onChange}
        onOperatorChange={handleOperatorChange}
        onRemove={onRemove}
        operatorLabel={labelForOperator(
          rule.attribute,
          rule.operator,
          context.fields
        )}
        operatorOptions={operatorOptions}
        removeButtonRef={removeButtonRef}
        rule={rule}
        showValidation={showValidation}
      />
    );
  }

  const compiledRule = showValidation
    ? compileDraftRule(rule, context)
    : undefined;

  const ruleInvalid = compiledRule !== undefined && !compiledRule.ok;

  const ruleError =
    compiledRule !== undefined && !compiledRule.ok
      ? compiledRule.error
      : undefined;

  const isUnknownAttribute = rule.attribute.startsWith("field:")
    ? !context.fields.some((field) => `field:${field.key}` === rule.attribute)
    : !attributeOptions.some((option) => option.id === rule.attribute);

  const hasValueControl =
    valueInputKind(rule.attribute, rule.operator, context.fields) !== "none";

  const attributeInvalid =
    ruleInvalid && (isUnknownAttribute || !hasValueControl);

  return (
    <div className="relative flex flex-col gap-1.5 rounded-md bg-kumo-elevated/45 px-2.5 py-2">
      <div className="flex flex-col items-stretch gap-2 max-sm:pr-13 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchablePicker
          aria-describedby={attributeInvalid ? ruleErrorId : undefined}
          emptyMessage="No matching attributes"
          invalid={attributeInvalid}
          itemPlural="attributes"
          itemSingular="attribute"
          label={t("segmentBuilderAttributeLabel")}
          mode="single"
          onSelect={handleAttributeChange}
          options={attributeOptions}
          searchPlaceholder="Search attributes…"
          triggerClassName="h-9 max-sm:h-11 max-sm:w-full sm:min-w-[9.5rem] text-base pointer-coarse:h-11"
          triggerValue={labelForAttribute(rule.attribute, context.fields)}
          value={rule.attribute}
        />

        <SearchablePicker
          emptyMessage="No matching operators"
          itemPlural="operators"
          itemSingular="operator"
          label={t("segmentBuilderOperatorLabel")}
          mode="single"
          onSelect={handleOperatorChange}
          options={operatorOptions}
          searchPlaceholder="Search operators…"
          triggerClassName="h-9 max-sm:h-11 max-sm:w-full sm:min-w-[8.5rem] text-base pointer-coarse:h-11"
          triggerValue={labelForOperator(
            rule.attribute,
            rule.operator,
            context.fields
          )}
          value={rule.operator}
        />

        <RuleValueControl
          context={context}
          errorId={ruleError === undefined ? undefined : ruleErrorId}
          invalid={ruleInvalid && !isUnknownAttribute}
          onChange={(value) => onChange({ ...rule, value })}
          rule={rule}
        />

        <button
          aria-label={t("segmentBuilderRemoveConditionAria")}
          className="mq-press flex size-9.5 shrink-0 cursor-pointer items-center justify-center rounded-md text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 max-sm:absolute max-sm:top-2 max-sm:right-2 max-sm:size-11.5 sm:ml-auto"
          disabled={!canRemove}
          onClick={onRemove}
          ref={removeButtonRef}
          type="button"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </button>
      </div>
      {ruleError === undefined ? null : (
        <p className="text-xs text-kumo-danger" id={ruleErrorId} role="alert">
          {ruleError}
        </p>
      )}
    </div>
  );
};

const SubGroupCard = ({
  canAddMore,
  canRemoveGroup,
  canRemoveLeaf,
  context,
  eventNameSuggestions,
  group,
  onAddRule,
  onChangeMatch,
  onChangeRule,
  onRemoveGroup,
  onRemoveRule,
  registerRemoveRuleRef,
  removeGroupButtonRef,
  rootMatch,
  showValidation,
}: {
  canAddMore: boolean;
  canRemoveGroup: boolean;
  canRemoveLeaf: boolean;
  context: SegmentContextData;
  eventNameSuggestions: readonly string[];
  group: DraftGroup;
  onAddRule: () => void;
  onChangeMatch: (match: SegmentMatchMode) => void;
  onChangeRule: (ruleId: string, next: DraftRule) => void;
  onRemoveGroup: () => void;
  onRemoveRule: (ruleId: string) => void;
  registerRemoveRuleRef: (
    ruleId: string,
    node: HTMLButtonElement | null
  ) => void;
  removeGroupButtonRef?: React.Ref<HTMLButtonElement>;
  rootMatch: SegmentMatchMode;
  showValidation: boolean;
}) => {
  const t = useT("audience");

  return (
    <div className="flex flex-col gap-2.5 rounded-md border-l-2 border-l-kumo-line bg-kumo-elevated/35 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-kumo-subtle">
            {rootMatch === "all"
              ? t("segmentBuilderAndMatch")
              : t("segmentBuilderOrMatch")}
          </span>
          <Tabs
            onValueChange={(value) =>
              onChangeMatch(value === "any" ? "any" : "all")
            }
            size="sm"
            tabs={[
              { label: t("segmentBuilderMatchAll"), value: "all" },
              { label: t("segmentBuilderMatchAny"), value: "any" },
            ]}
            value={group.match}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            disabled={!canAddMore}
            icon={PlusIcon}
            onClick={onAddRule}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t("segmentBuilderCondition")}
          </Button>
          <button
            aria-label={t("segmentBuilderRemoveGroupAria")}
            className="mq-press flex size-8 cursor-pointer items-center justify-center rounded-md text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!canRemoveGroup}
            onClick={onRemoveGroup}
            ref={removeGroupButtonRef}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {group.rules.map((rule) => (
          <RuleRow
            canRemove={canRemoveLeaf}
            context={context}
            eventNameSuggestions={eventNameSuggestions}
            key={rule.id}
            onChange={(next) => onChangeRule(rule.id, next)}
            onRemove={() => onRemoveRule(rule.id)}
            removeButtonRef={(node) => registerRemoveRuleRef(rule.id, node)}
            rule={rule}
            showValidation={showValidation}
          />
        ))}
      </div>
    </div>
  );
};

const contactListSummary = (
  contact: Contact,
  listMap: ReadonlyMap<string, string>
) => {
  const names = contact.subscriptions
    .filter((sub) => sub.status === "subscribed")
    .map((sub) => listMap.get(sub.listId))
    .filter((name): name is string => name !== undefined);

  if (names.length === 0) {
    return "—";
  }

  return names.join(", ");
};

const MatchingContactsCard = ({
  compiled,
  lists,
  organizationId,
}: {
  compiled: ReturnType<typeof compileDraftDefinition>;
  lists: readonly List[];
  organizationId: Organization["id"];
}) => {
  const t = useT("audience");
  const { locale } = useI18n();

  const [cursor, setCursor] = useState<{
    readonly after?: ContactId;
    readonly before?: ContactId;
  }>({});

  const compiledDefinition = compiled.ok ? compiled.definition : undefined;

  const compiledDefinitionKey =
    compiledDefinition === undefined
      ? undefined
      : JSON.stringify(compiledDefinition);

  const latestCompiledRef = useRef(compiledDefinition);

  useEffect(() => {
    latestCompiledRef.current = compiledDefinition;
  }, [compiledDefinition]);

  const [debounced, setDebounced] = useState<{
    readonly definition: SegmentDefinition | undefined;
    readonly key: string | undefined;
  }>(() => ({
    definition: compiledDefinition,
    key: compiledDefinitionKey,
  }));

  const debouncedDefinition = debounced.definition;

  const [wasCompiledInvalid, setWasCompiledInvalid] = useState(
    compiledDefinition === undefined
  );

  if (compiledDefinition === undefined && !wasCompiledInvalid) {
    setWasCompiledInvalid(true);
    setDebounced({ definition: undefined, key: undefined });
    setCursor({});
  } else if (compiledDefinition !== undefined && wasCompiledInvalid) {
    setWasCompiledInvalid(false);
  }

  useEffect(() => {
    if (
      compiledDefinitionKey === undefined ||
      compiledDefinitionKey === debounced.key
    ) {
      return;
    }

    const handle = window.setTimeout(() => {
      setDebounced({
        definition: latestCompiledRef.current,
        key: compiledDefinitionKey,
      });
      setCursor({});
    }, PREVIEW_DEBOUNCE_MS);

    return () => window.clearTimeout(handle);
  }, [compiledDefinitionKey, debounced.key]);

  const preview = useSegmentPreview(
    organizationId,
    debouncedDefinition,
    cursor,
    compiled.ok && debouncedDefinition !== undefined
  );

  const listMap = useMemo(
    () => new Map(lists.map((list) => [list.id, list.name])),
    [lists]
  );

  const handlePage = (nextCursor: PageCursor<ContactId>) => {
    setCursor(nextCursor);
  };

  const countLabel =
    preview.data === undefined ? null : (
      <span className="font-normal text-kumo-subtle tabular-nums">
        {formatCappedCount(
          preview.data.total,
          preview.data.totalCapped,
          locale
        )}
      </span>
    );

  let subtitle: React.ReactNode = null;

  if (!compiled.ok) {
    subtitle = t("segmentBuilderFinishRulesHint");
  } else if (preview.isFetching && preview.data === undefined) {
    subtitle = t("segmentBuilderEvaluating");
  } else if (preview.data !== undefined) {
    subtitle =
      preview.data.totalCapped === true
        ? `${formatCount(preview.data.emailable, locale)}${preview.data.emailable >= preview.data.total ? "+" : ""} emailable in newest ${formatCount(preview.data.total, locale)} (subscribed to at least one list; excludes suppressed and opted-out)`
        : `${formatCount(preview.data.emailable, locale)} emailable (subscribed to at least one list; excludes suppressed and opted-out)`;
  }

  const body = () => {
    if (!compiled.ok) {
      return (
        <div className="px-4 py-8 text-center text-sm text-kumo-subtle">
          {compiled.error}
        </div>
      );
    }

    if (failedWithoutRealData(preview)) {
      return (
        <LoadFailed
          onRetry={() => preview.refetch()}
          retrying={preview.isFetching}
          title={t("segmentBuilderMatchingLoadFailed")}
        />
      );
    }

    if (preview.data === undefined) {
      return (
        <div className="flex flex-col items-center justify-center py-8">
          <PatchLoader />
          <span className="sr-only">{t("segmentBuilderEvaluatingSr")}</span>
        </div>
      );
    }

    if (preview.data.contacts.length === 0) {
      return (
        <EmptyState
          description={t("segmentBuilderMatchingEmptyDesc")}
          title={t("segmentBuilderMatchingEmptyTitle")}
        />
      );
    }

    return (
      <>
        <div className={preview.isPlaceholderData ? "opacity-60" : undefined}>
          <table className="w-full border-collapse text-left text-sm max-sm:block">
            <thead className="max-sm:hidden">
              <tr className="border-b border-kumo-hairline bg-kumo-elevated text-sm font-medium text-kumo-subtle">
                <th className="px-4 py-2.5 font-medium" scope="col">
                  {t("colEmail")}
                </th>
                <th
                  className="hidden px-4 py-2.5 font-medium sm:table-cell"
                  scope="col"
                >
                  {t("colLocale")}
                </th>
                <th
                  className="hidden px-4 py-2.5 font-medium sm:table-cell"
                  scope="col"
                >
                  {t("colLists")}
                </th>
                <th className="px-4 py-2.5 text-right font-medium" scope="col">
                  {t("colLastOpened")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-kumo-hairline max-sm:block">
              {preview.data.contacts.map((contact) => {
                const listsText = contactListSummary(contact, listMap);

                return (
                  <tr
                    className="hover:bg-kumo-elevated max-sm:flex max-sm:flex-col max-sm:gap-1 max-sm:px-4 max-sm:py-3"
                    key={contact.id}
                  >
                    <td className="min-w-0 px-4 py-2.5 font-medium text-kumo-strong max-sm:block max-sm:p-0">
                      <Link
                        aria-label={contact.email}
                        className="inline-flex min-h-6 items-center hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
                        params={{ contactId: contact.id }}
                        to="/contacts/$contactId"
                      >
                        <Breakable value={contact.email} />
                      </Link>
                    </td>
                    <td className="hidden px-4 py-2.5 whitespace-nowrap sm:table-cell">
                      {contact.locale === null ? (
                        <span className="text-kumo-subtle">
                          {t("segmentBuilderUnset")}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-kumo-strong">
                          <SquareChip>
                            {contact.locale.toUpperCase()}
                          </SquareChip>
                          <BdiLocaleName locale={contact.locale} />
                          {isRtlLocale(contact.locale) ? (
                            <SquareChip tone="strong">RTL</SquareChip>
                          ) : null}
                        </span>
                      )}
                    </td>
                    <td className="hidden max-w-[16rem] truncate px-4 py-2.5 text-kumo-subtle sm:table-cell">
                      {listsText}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap text-kumo-subtle tabular-nums max-sm:block max-sm:p-0 max-sm:text-left max-sm:text-xs max-sm:whitespace-normal">
                      <span className="sm:hidden">
                        {t("segmentBuilderLastOpenedMobile")}{" "}
                      </span>
                      {contact.engagement.lastOpenedAt === null
                        ? t("segmentBuilderNever")
                        : formatDay(contact.engagement.lastOpenedAt, locale)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {preview.data.previous !== null || preview.data.next !== null ? (
          <div className="border-t border-kumo-hairline px-4 py-2.5">
            <CursorPager
              label={t("segmentBuilderMatchingPagerLabel")}
              loading={preview.isPlaceholderData}
              next={preview.data.next}
              onPage={handlePage}
              previous={preview.data.previous}
              shown={preview.data.contacts.length}
              start={preview.data.start}
              total={preview.data.total}
              totalCapped={preview.data.totalCapped}
            />
          </div>
        ) : null}
      </>
    );
  };

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-medium text-kumo-strong">
          <span>{t("segmentBuilderMatchingContacts")}</span>
          {countLabel}
        </span>
        {subtitle === null ? null : (
          <span className="text-xs text-kumo-subtle tabular-nums">
            {subtitle}
          </span>
        )}
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 p-0">{body()}</LayerCard.Primary>
    </LayerCard>
  );
};

const focusFirstInvalidControl = (form: HTMLFormElement) => {
  const firstInvalid = form.querySelector<HTMLElement>(
    '[aria-invalid="true"]:not(:disabled), [data-invalid]:not(:disabled)'
  );

  firstInvalid?.focus();
};

const stripRuleId = (rule: DraftRule) => {
  const { id: _id, ...rest } = rule;

  return rest;
};

const stripDraftIds = (items: DraftDefinition["rules"]) =>
  items.map((item) => {
    if (item.kind === "group") {
      return {
        kind: item.kind,
        match: item.match,
        rules: item.rules.map(stripRuleId),
      };
    }

    return stripRuleId(item);
  });

const segmentSnapshot = (name: string, draft: DraftDefinition) =>
  JSON.stringify({
    match: draft.match,
    name,
    rules: stripDraftIds(draft.rules),
  });

interface SegmentBuilderDraft {
  readonly draft: DraftDefinition;
  readonly name: string;
}

const segmentBuilderDraftEqual = (
  left: SegmentBuilderDraft,
  right: SegmentBuilderDraft
) =>
  segmentSnapshot(left.name, left.draft) ===
  segmentSnapshot(right.name, right.draft);

const ADD_CONDITION_FOCUS_KEY = "__add_condition__";

const pickNeighborId = (
  items: readonly { readonly id: string }[],
  removedId: string
) => {
  const index = items.findIndex((item) => item.id === removedId);

  if (index === -1 || items.length <= 1) {
    return null;
  }

  return (items[index + 1] ?? items[index - 1])?.id ?? null;
};

interface CampaignHydrationWarning {
  readonly count: number;
  readonly onRetry: () => void;
  readonly retrying: boolean;
}

const SegmentBuilderView = ({
  campaignHydrationWarning,
  context,
  eventNameSuggestions,
  eventSuggestionsWarning,
  organization,
  segment,
}: {
  campaignHydrationWarning?: CampaignHydrationWarning | undefined;
  context: SegmentContextData;
  eventNameSuggestions: readonly string[];
  eventSuggestionsWarning?: string | undefined;
  organization: Organization;
  segment?: Segment;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const { locale } = useI18n();
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const create = useCreateSegment(organization.id);

  const update = useUpdateSegment(
    organization.id,
    segment?.id ?? SegmentIdSchema.make("seg_00000000000000000000000000")
  );

  const deleting = useDialog();
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const addConditionButtonRef = useRef<HTMLButtonElement>(null);
  const removeControlRefs = useRef(new Map<string, HTMLButtonElement>());
  const formRef = useRef<HTMLFormElement>(null);

  const registerRemoveControl = (
    id: string,
    node: HTMLButtonElement | null
  ) => {
    if (node === null) {
      removeControlRefs.current.delete(id);
    } else {
      removeControlRefs.current.set(id, node);
    }
  };

  const isRemoveButtonFocused = (id: string) => {
    const button = removeControlRefs.current.get(id);

    return button !== undefined && document.activeElement === button;
  };

  const focusFrameRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (focusFrameRef.current !== null) {
        cancelAnimationFrame(focusFrameRef.current);
      }
    },
    []
  );

  const scheduleFocusRestore = (targetId: string) => {
    if (focusFrameRef.current !== null) {
      cancelAnimationFrame(focusFrameRef.current);
    }

    focusFrameRef.current = requestAnimationFrame(() => {
      focusFrameRef.current = null;

      if (targetId !== ADD_CONDITION_FOCUS_KEY) {
        const target = removeControlRefs.current.get(targetId);

        if (target !== undefined && !target.disabled) {
          target.focus();

          return;
        }
      }

      addConditionButtonRef.current?.focus();
    });
  };

  const nameInputRef = useRef<HTMLInputElement>(null);
  const nameInputId = useId();
  const errorBannerId = useId();
  const formId = useId();

  const newInitialDraft = useMemo(
    () => initialDraftDefinition(context),
    [context]
  );

  const sourceState = useMemo<SegmentBuilderDraft>(
    () => ({
      draft:
        segment === undefined
          ? newInitialDraft
          : definitionToDraft(segment.definition),
      name: segment?.name ?? "",
    }),
    [newInitialDraft, segment]
  );

  const synced = useSyncedDraft(sourceState, {
    isEqual: segmentBuilderDraftEqual,
    resetKey: segment?.id ?? "new",
  });

  const latestDraftRef = useRef(synced.draft);

  useEffect(() => {
    latestDraftRef.current = synced.draft;
  }, [synced.draft]);

  const { draft, name } = synced.draft;

  const setName = (nextName: string) => {
    synced.setDraft((prev) => ({ ...prev, name: nextName }));
  };

  const setDraft = (
    updater: DraftDefinition | ((current: DraftDefinition) => DraftDefinition)
  ) => {
    synced.setDraft((prev) => ({
      ...prev,
      draft: Predicate.isFunction(updater) ? updater(prev.draft) : updater,
    }));
  };

  const guard = useUnsavedChangesGuard(synced.isDirty);

  const clearSaveErrors = () => {
    setValidationError(undefined);

    if (segment === undefined && create.isError) {
      create.reset();
    } else if (segment !== undefined && update.isError) {
      update.reset();
    }
  };

  const [validationError, setValidationError] = useState<string | undefined>();
  const [nameInvalid, setNameInvalid] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  const [invalidSubmitCount, setInvalidSubmitCount] = useState(0);

  useEffect(() => {
    if (invalidSubmitCount === 0 || formRef.current === null) {
      return;
    }

    focusFirstInvalidControl(formRef.current);
  }, [invalidSubmitCount]);

  const totalRules = countDraftRules(draft);
  const canAddMore = totalRules < MAX_SEGMENT_PREDICATES;

  const compiled = useMemo(
    () => compileDraftDefinition(draft, context),
    [context, draft]
  );

  const busy = segment === undefined ? create.isPending : update.isPending;
  const apiError = segment === undefined ? create.error : update.error;

  const addRootRule = () => {
    if (!canAddMore) {
      return;
    }

    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: [
        ...prev.rules,
        { ...defaultRuleForAttribute("email", context), kind: "rule" },
      ],
    }));
  };

  const addSubGroup = () => {
    if (!canAddMore) {
      return;
    }

    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: [
        ...prev.rules,
        {
          id: newDraftId("group"),
          kind: "group",
          match: prev.match === "all" ? "any" : "all",
          rules: [defaultRuleForAttribute("email", context)],
        },
      ],
    }));
  };

  const updateRootRule = (ruleId: string, next: DraftRule) => {
    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.map((item) =>
        item.kind === "rule" && item.id === ruleId
          ? { ...next, kind: "rule" }
          : item
      ),
    }));
  };

  const removeRootRule = (ruleId: string) => {
    if (totalRules <= 1) {
      return;
    }

    if (isRemoveButtonFocused(ruleId)) {
      scheduleFocusRestore(
        totalRules - 1 <= 1
          ? ADD_CONDITION_FOCUS_KEY
          : (pickNeighborId(draft.rules, ruleId) ?? ADD_CONDITION_FOCUS_KEY)
      );
    }

    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.filter(
        (item) => !(item.kind === "rule" && item.id === ruleId)
      ),
    }));
  };

  const updateGroupMatch = (groupId: string, match: SegmentMatchMode) => {
    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.map((item) =>
        item.kind === "group" && item.id === groupId ? { ...item, match } : item
      ),
    }));
  };

  const addRuleToGroup = (groupId: string) => {
    if (!canAddMore) {
      return;
    }

    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.map((item) =>
        item.kind === "group" && item.id === groupId
          ? {
              ...item,
              rules: [...item.rules, defaultRuleForAttribute("email", context)],
            }
          : item
      ),
    }));
  };

  const updateRuleInGroup = (
    groupId: string,
    ruleId: string,
    next: DraftRule
  ) => {
    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.map((item) =>
        item.kind === "group" && item.id === groupId
          ? {
              ...item,
              rules: item.rules.map((rule) =>
                rule.id === ruleId ? next : rule
              ),
            }
          : item
      ),
    }));
  };

  const removeRuleInGroup = (groupId: string, ruleId: string) => {
    if (totalRules <= 1) {
      return;
    }

    if (isRemoveButtonFocused(ruleId)) {
      const group = draft.rules.find(
        (item) => item.kind === "group" && item.id === groupId
      );

      if (totalRules - 1 <= 1) {
        scheduleFocusRestore(ADD_CONDITION_FOCUS_KEY);
      } else if (group?.kind === "group" && group.rules.length > 1) {
        scheduleFocusRestore(
          pickNeighborId(group.rules, ruleId) ?? ADD_CONDITION_FOCUS_KEY
        );
      } else {
        scheduleFocusRestore(
          pickNeighborId(draft.rules, groupId) ?? ADD_CONDITION_FOCUS_KEY
        );
      }
    }

    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.flatMap((item) => {
        if (item.kind !== "group" || item.id !== groupId) {
          return [item];
        }

        const remaining = item.rules.filter((rule) => rule.id !== ruleId);

        if (remaining.length === 0) {
          return [];
        }

        return [{ ...item, rules: remaining }];
      }),
    }));
  };

  const removeGroup = (groupId: string) => {
    const group = draft.rules.find(
      (item) => item.kind === "group" && item.id === groupId
    );

    if (group === undefined || group.kind !== "group") {
      return;
    }

    if (totalRules - group.rules.length < 1) {
      return;
    }

    if (isRemoveButtonFocused(groupId)) {
      scheduleFocusRestore(
        totalRules - group.rules.length <= 1
          ? ADD_CONDITION_FOCUS_KEY
          : (pickNeighborId(draft.rules, groupId) ?? ADD_CONDITION_FOCUS_KEY)
      );
    }

    clearSaveErrors();
    setDraft((prev) => ({
      ...prev,
      rules: prev.rules.filter(
        (item) => !(item.kind === "group" && item.id === groupId)
      ),
    }));
  };

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();

    if (busy) {
      return;
    }

    const parsedName = decodeSegmentName(name);

    if (parsedName._tag === "None") {
      setNameInvalid(true);
      setValidationError(
        name.trim() === ""
          ? "Enter a segment name."
          : `Use at most ${MAX_SEGMENT_NAME_LENGTH} characters for the segment name.`
      );
      nameInputRef.current?.focus();

      return;
    }

    setNameInvalid(false);

    if (!compiled.ok) {
      setShowValidation(true);
      setValidationError(
        hasInvalidEventRule(draft)
          ? "Fix the highlighted event rules before saving this segment."
          : compiled.error
      );
      setInvalidSubmitCount((count) => count + 1);

      return;
    }

    setShowValidation(false);
    setValidationError(undefined);

    const payload = {
      definition: compiled.definition,
      name: parsedName.value,
    };

    if (segment === undefined) {
      create.mutate(payload, {
        onSuccess: (created) => {
          guard.allowNextNavigation();
          toasts.add({ title: `Created ${created.name}` });
          navigate({
            params: { segmentId: created.id },
            to: "/segments/$segmentId",
          });
        },
      });
    } else {
      const submittedState = synced.draft;
      update.mutate(payload, {
        onSuccess: (updated) => {
          const savedState: SegmentBuilderDraft = {
            draft: definitionToDraft(updated.definition),
            name: updated.name,
          };

          if (
            segmentBuilderDraftEqual(latestDraftRef.current, submittedState)
          ) {
            synced.markSaved(savedState);
          }

          toasts.add({ title: `Saved ${updated.name}` });
        },
      });
    }
  };

  const headingTitle =
    name.trim() === ""
      ? (segment?.name ?? t("segmentBuilderNewTitle"))
      : name.trim();

  const errorBanner =
    validationError ??
    (apiError === null ? undefined : saveSegmentFailureMessage(apiError));

  const saveButton = (
    <BusyButton
      busy={busy}
      busyLabel={t("actionSaving")}
      form={formId}
      type="submit"
      variant="primary"
    >
      {t("actionSaveSegment")}
    </BusyButton>
  );

  const headerActions =
    segment === undefined ? undefined : (
      <>
        <LinkButton
          href={`/campaigns/new?segmentId=${segment.id}`}
          variant="secondary"
        >
          {t("actionUseInCampaign")}
        </LinkButton>
        <Button
          onClick={() => deleting.setOpen(true)}
          ref={deleteButtonRef}
          type="button"
          variant="secondary"
        >
          {tCommon("delete")}
        </Button>
      </>
    );

  return (
    <PageFrame>
      <div className="mq-capped flex flex-col gap-5">
        <PageHeader
          actions={headerActions}
          crumbs={[{ href: "/segments", label: t("segmentsTitle") }]}
          description={t("segmentBuilderSubtitle")}
          title={headingTitle}
          titleRunsToActions
        />

        <form
          className="flex flex-col gap-3.5"
          id={formId}
          noValidate
          onSubmit={handleSave}
          ref={formRef}
        >
          {errorBanner === undefined ? null : (
            <div id={errorBannerId}>
              <Banner role="alert" title={errorBanner} variant="error" />
            </div>
          )}

          {eventSuggestionsWarning === undefined ? null : (
            <output className="block text-sm text-kumo-subtle">
              {eventSuggestionsWarning}
            </output>
          )}

          {campaignHydrationWarning === undefined ? null : (
            <Banner
              action={
                <BusyButton
                  busy={campaignHydrationWarning.retrying}
                  busyLabel={t("actionRetrying")}
                  onClick={() => campaignHydrationWarning.onRetry()}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {tCommon("tryAgain")}
                </BusyButton>
              }
              className="[&>div]:flex-wrap"
              role="alert"
              title={
                campaignHydrationWarning.count === 1
                  ? "Couldn’t load 1 referenced campaign. Its ID is shown until it loads."
                  : `Couldn’t load ${formatCount(campaignHydrationWarning.count, locale)} referenced campaigns. Their IDs are shown until they load.`
              }
              variant="alert"
            />
          )}

          <LayerCard>
            <LayerCard.Secondary className="flex-wrap justify-between gap-3">
              <div className="flex min-w-[14rem] flex-1 items-center gap-2.5">
                <label
                  className="shrink-0 text-sm font-medium text-kumo-default"
                  htmlFor={nameInputId}
                  id={`${nameInputId}-label`}
                >
                  {t("segmentBuilderNameLabel")}
                </label>
                <Input
                  aria-describedby={
                    nameInvalid && errorBanner !== undefined
                      ? errorBannerId
                      : undefined
                  }
                  aria-invalid={nameInvalid || undefined}
                  aria-labelledby={`${nameInputId}-label`}
                  autoComplete="off"
                  className="h-9 max-w-xs flex-1 text-base max-sm:text-lg pointer-coarse:text-lg"
                  id={nameInputId}
                  maxLength={MAX_SEGMENT_NAME_LENGTH}
                  onChange={(event) => {
                    setName(event.target.value);
                    setNameInvalid(false);
                    clearSaveErrors();
                  }}
                  placeholder="Active wholesale readers"
                  ref={nameInputRef}
                  type="text"
                  value={name}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-kumo-subtle">
                  {t("segmentBuilderMatchLabel")}
                </span>
                <Tabs
                  onValueChange={(value) => {
                    clearSaveErrors();
                    setDraft((prev) => ({
                      ...prev,
                      match: value === "any" ? "any" : "all",
                    }));
                  }}
                  tabs={[
                    { label: t("segmentBuilderMatchAllRules"), value: "all" },
                    { label: t("segmentBuilderMatchAnyRule"), value: "any" },
                  ]}
                  value={draft.match}
                />
              </div>
            </LayerCard.Secondary>

            <LayerCard.Primary className="flex flex-col gap-2 p-2.5 sm:p-3">
              {draft.rules.map((item) => {
                if (item.kind === "group") {
                  return (
                    <SubGroupCard
                      canAddMore={canAddMore}
                      canRemoveGroup={totalRules - item.rules.length >= 1}
                      canRemoveLeaf={totalRules > 1}
                      context={context}
                      eventNameSuggestions={eventNameSuggestions}
                      group={item}
                      key={item.id}
                      onAddRule={() => addRuleToGroup(item.id)}
                      onChangeMatch={(match) =>
                        updateGroupMatch(item.id, match)
                      }
                      onChangeRule={(ruleId, next) =>
                        updateRuleInGroup(item.id, ruleId, next)
                      }
                      onRemoveGroup={() => removeGroup(item.id)}
                      onRemoveRule={(ruleId) =>
                        removeRuleInGroup(item.id, ruleId)
                      }
                      registerRemoveRuleRef={registerRemoveControl}
                      removeGroupButtonRef={(node) =>
                        registerRemoveControl(item.id, node)
                      }
                      rootMatch={draft.match}
                      showValidation={showValidation}
                    />
                  );
                }

                return (
                  <RuleRow
                    canRemove={totalRules > 1}
                    context={context}
                    eventNameSuggestions={eventNameSuggestions}
                    key={item.id}
                    onChange={(next) => updateRootRule(item.id, next)}
                    onRemove={() => removeRootRule(item.id)}
                    removeButtonRef={(node) =>
                      registerRemoveControl(item.id, node)
                    }
                    rule={item}
                    showValidation={showValidation}
                  />
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={!canAddMore}
                    icon={PlusIcon}
                    onClick={addRootRule}
                    ref={addConditionButtonRef}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {t("segmentBuilderAddCondition")}
                  </Button>
                  <Button
                    className="h-7"
                    disabled={!canAddMore}
                    icon={PlusIcon}
                    onClick={addSubGroup}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {t("segmentBuilderAddGroup")}
                  </Button>
                </div>
                <span className="text-xs text-kumo-subtle tabular-nums">
                  {t("segmentBuilderRulesCount", {
                    count: totalRules,
                    max: MAX_SEGMENT_PREDICATES,
                  })}
                </span>
              </div>
            </LayerCard.Primary>
          </LayerCard>
          <div className="mq-form-end">{saveButton}</div>
        </form>

        <MatchingContactsCard
          compiled={compiled}
          lists={context.lists}
          organizationId={organization.id}
        />

        <DeleteSegmentDialog
          finalFocus={deleteButtonRef}
          key={deleting.key}
          onDeleted={() => {
            guard.allowNextNavigation();
            navigate({ to: "/segments" });
          }}
          onExited={deleting.handleExited}
          onOpenChange={deleting.handleOpenChange}
          open={deleting.open}
          organization={organization}
          segment={segment}
        />
        <UnsavedChangesDialog guard={guard} />
      </div>
    </PageFrame>
  );
};

const isEligibleActivityCampaign = (campaign: CampaignSummary) =>
  isActivityCampaignStatus(campaign.status);

const useSegmentBuilderContext = (
  organization: Organization,
  segment?: Segment
) => {
  const lists = useLists(organization.id);
  const tags = useTags(organization.id);
  const fields = useContactFields(organization.id);

  const campaignsPicker = useCampaignPickerPages(organization.id, {
    isEligible: isEligibleActivityCampaign,
  });

  const segments = useSegments(organization.id);

  const canManageWebhooks = hasRole(organization.role, "admin");
  const webhooks = useIncomingWebhooks(organization.id, canManageWebhooks);

  const segmentDefinitions = useMemo(
    () => (segment === undefined ? [] : [segment.definition]),
    [segment]
  );

  const hydratedCampaigns = useHydratedSegmentCampaigns({
    definitions: segmentDefinitions,
    loadedCampaigns:
      campaignsPicker.data === undefined
        ? undefined
        : campaignsPicker.campaigns,
    organizationId: organization.id,
  });

  const loading =
    [lists, tags, fields, campaignsPicker].some(loadingFirstTime) ||
    hydratedCampaigns.isPending;

  const missingNames: string[] = [];

  if (lists.data === undefined) {
    missingNames.push("lists");
  }

  if (tags.data === undefined) {
    missingNames.push("tags");
  }

  if (fields.data === undefined) {
    missingNames.push("custom fields");
  }

  if (campaignsPicker.data === undefined) {
    missingNames.push("campaigns");
  }

  const context = useMemo<SegmentContextData | undefined>(() => {
    if (
      lists.data === undefined ||
      tags.data === undefined ||
      fields.data === undefined ||
      campaignsPicker.data === undefined
    ) {
      return;
    }

    return {
      campaigns: hydratedCampaigns.campaigns,
      campaignsIncomplete: campaignsPicker.incomplete,
      campaignsPager: {
        hasMore: campaignsPicker.hasMore,
        isLoadingMore: campaignsPicker.isFetchingNextPage,
        loadMoreError: campaignsPicker.isFetchNextPageError,
        loadedCount: campaignsPicker.campaigns.length,
        onLoadMore: campaignsPicker.loadMore,
        totalCount: campaignsPicker.total,
      },
      deletedCampaignIds: hydratedCampaigns.deletedCampaignIds,
      failedCampaignIds: hydratedCampaigns.failedCampaignIds,
      fields: fields.data,
      lists: lists.data,
      tags: tags.data,
    };
  }, [
    campaignsPicker.campaigns.length,
    campaignsPicker.data,
    campaignsPicker.hasMore,
    campaignsPicker.incomplete,
    campaignsPicker.isFetchNextPageError,
    campaignsPicker.isFetchingNextPage,
    campaignsPicker.loadMore,
    campaignsPicker.total,
    fields.data,
    hydratedCampaigns.campaigns,
    hydratedCampaigns.deletedCampaignIds,
    hydratedCampaigns.failedCampaignIds,
    lists.data,
    tags.data,
  ]);

  const eventNameSuggestions = useMemo(
    () => collectKnownEventNames(segments.data, webhooks.data),
    [segments.data, webhooks.data]
  );

  const missingSuggestions: string[] = [];

  if (segments.isError && segments.data === undefined) {
    missingSuggestions.push("saved segments");
  }

  if (canManageWebhooks && webhooks.isError && webhooks.data === undefined) {
    missingSuggestions.push("incoming webhooks");
  }

  const eventSuggestionsWarning =
    missingSuggestions.length === 0
      ? undefined
      : `Couldn’t load event name suggestions from ${missingSuggestions.join(" and ")}. You can still type event names manually.`;

  const retryFailed = () => {
    for (const query of [lists, tags, fields, campaignsPicker]) {
      if (query.isError || query.data === undefined) {
        query.refetch();
      }
    }
  };

  const retrying =
    lists.isFetching ||
    tags.isFetching ||
    fields.isFetching ||
    campaignsPicker.isFetching;

  const campaignHydrationWarning =
    hydratedCampaigns.failedCampaignIds.size === 0
      ? undefined
      : {
          count: hydratedCampaigns.failedCampaignIds.size,
          onRetry: hydratedCampaigns.retryFailed,
          retrying: hydratedCampaigns.isFetching,
        };

  return {
    campaignHydrationWarning,
    context,
    eventNameSuggestions,
    eventSuggestionsWarning,
    loading,
    missingNames,
    retryFailed,
    retrying,
  };
};

const ContextLoadFailed = ({
  missingNames,
  onRetry,
  retrying,
  title,
}: {
  readonly missingNames: readonly string[];
  readonly onRetry: () => void;
  readonly retrying: boolean;
  readonly title: string;
}) => {
  const t = useT("audience");

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          crumbs={[{ href: "/segments", label: t("segmentsTitle") }]}
          description={t("segmentBuilderSubtitle")}
          title={title}
        />
        <TableRegion bordered label={t("segmentBuilderTitleFallback")}>
          <LoadFailed
            onRetry={onRetry}
            retrying={retrying}
            title={`Couldn’t load ${missingNames.join(", ")}`}
          />
        </TableRegion>
      </div>
    </PageFrame>
  );
};

/** Creates a new Segment with live rule preview. */
export const NewSegmentPage = ({
  organization,
}: {
  organization: Organization;
}) => {
  const t = useT("audience");

  const {
    context,
    eventNameSuggestions,
    eventSuggestionsWarning,
    loading,
    missingNames,
    retryFailed,
    retrying,
  } = useSegmentBuilderContext(organization);

  if (loading) {
    return <PageAreaLoading label={t("segmentBuilderLoadingBuilder")} />;
  }

  if (context === undefined) {
    return (
      <ContextLoadFailed
        missingNames={missingNames}
        onRetry={retryFailed}
        retrying={retrying}
        title={t("segmentBuilderNewTitle")}
      />
    );
  }

  return (
    <SegmentBuilderView
      context={context}
      eventNameSuggestions={eventNameSuggestions}
      eventSuggestionsWarning={eventSuggestionsWarning}
      organization={organization}
    />
  );
};

/** Views and edits an existing saved Segment with live matching contacts preview. */
export const SegmentDetailPage = ({
  organization,
  segmentId,
}: {
  organization: Organization;
  segmentId: SegmentId;
}) => {
  const t = useT("audience");
  const segment = useSegment(organization.id, segmentId);

  const {
    campaignHydrationWarning,
    context,
    eventNameSuggestions,
    eventSuggestionsWarning,
    loading: contextLoading,
    missingNames,
    retryFailed,
    retrying,
  } = useSegmentBuilderContext(organization, segment.data ?? undefined);

  if (loadingFirstTime(segment) || contextLoading) {
    return <PageAreaLoading label={t("segmentBuilderLoadingSegment")} />;
  }

  if (segment.data === null) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[{ href: "/segments", label: t("segmentsTitle") }]}
            description={t("segmentBuilderSubtitle")}
            title={t("segmentBuilderTitleFallback")}
          />
          <TableRegion bordered label={t("segmentBuilderTitleFallback")}>
            <EmptyState
              actions={
                <LinkButton href="/segments" variant="primary">
                  {t("actionGoToSegments")}
                </LinkButton>
              }
              description={t("segmentBuilderNotFoundDesc", {
                organization: organization.name,
              })}
              title={t("segmentBuilderNotFoundTitle")}
            />
          </TableRegion>
        </div>
      </PageFrame>
    );
  }

  if (segment.data === undefined) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[{ href: "/segments", label: t("segmentsTitle") }]}
            description={t("segmentBuilderSubtitle")}
            title={t("segmentBuilderTitleFallback")}
          />
          <TableRegion bordered label={t("segmentBuilderTitleFallback")}>
            <LoadFailed
              onRetry={() => segment.refetch()}
              retrying={segment.isFetching}
              title={t("segmentBuilderLoadFailed")}
            />
          </TableRegion>
        </div>
      </PageFrame>
    );
  }

  if (context === undefined) {
    return (
      <ContextLoadFailed
        missingNames={missingNames}
        onRetry={retryFailed}
        retrying={retrying}
        title={segment.data.name}
      />
    );
  }

  return (
    <SegmentBuilderView
      campaignHydrationWarning={campaignHydrationWarning}
      context={context}
      eventNameSuggestions={eventNameSuggestions}
      eventSuggestionsWarning={eventSuggestionsWarning}
      key={segment.data.id}
      organization={organization}
      segment={segment.data}
    />
  );
};
