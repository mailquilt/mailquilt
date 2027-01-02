import { Banner, Input } from "@cloudflare/kumo";
import type {
  AutomationSummary,
  List,
  Organization,
  ProviderConnection,
  Tag,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { useId, useMemo, useRef, useState } from "react";

import { formatCount } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
  CheckIcon,
  ClockIcon,
  EnvelopeSimpleIcon,
  GitBranchStepIcon,
  LightningIcon,
  SignOutIcon,
  TagIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import {
  SplitBrowserDialog,
  useScrollDownCue,
} from "../layout/split-browser-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  AUTOMATION_BLUEPRINT_GROUPS,
  buildAutomationBlueprintDraft,
  buildBlueprintPreview,
  DEFAULT_ONBOARDING_EVENT_NAME,
  findAutomationBlueprint,
  FLAT_AUTOMATION_BLUEPRINTS,
  getBlueprintDescription,
  prepareAutomationBlueprintDraft,
  resolveBlueprintDefaults,
} from "./automation-blueprints.ts";
import type {
  AutomationBlueprintId,
  BlueprintPreviewCard,
  BlueprintPreviewModel,
} from "./automation-blueprints.ts";
import {
  automationErrorMessage,
  useCreateAutomation,
} from "./automations-api.ts";

const isBlueprintId = (value: string): value is AutomationBlueprintId =>
  FLAT_AUTOMATION_BLUEPRINTS.some((item) => item.id === value);

const BlueprintStepIcon = ({
  kind,
}: {
  readonly kind: BlueprintPreviewCard["kind"];
}) => {
  if (kind === "trigger") {
    return <LightningIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "send") {
    return <EnvelopeSimpleIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "wait") {
    return <ClockIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "branch") {
    return <GitBranchStepIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "exit") {
    return <SignOutIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "goal") {
    return <CheckIcon aria-hidden="true" className="size-4" />;
  }

  return <TagIcon aria-hidden="true" className="size-4" />;
};

const PreviewNodeCard = ({ card }: { readonly card: BlueprintPreviewCard }) => {
  const isTrigger = card.kind === "trigger";

  return (
    <div className="w-full rounded-lg border border-kumo-line bg-kumo-base px-3 py-2">
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className={`mt-0.5 flex size-6.5 shrink-0 items-center justify-center rounded-md ${
            isTrigger
              ? "bg-(--mq-block-ink) text-kumo-inverse"
              : "border border-kumo-hairline bg-kumo-tint text-kumo-subtle"
          }`}
        >
          <BlueprintStepIcon kind={card.kind} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs leading-tight font-medium text-kumo-subtle">
            {card.kicker}
          </p>
          <p className="text-sm leading-snug font-semibold break-words text-kumo-strong">
            {card.title}
          </p>
          {card.subline === undefined ? null : (
            <p className="text-xs leading-tight text-kumo-subtle">
              {card.subline}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

const BranchChip = ({ outcome }: { readonly outcome: "no" | "yes" }) => {
  const tCommon = useT("common");

  return (
    <span className="inline-flex h-6.5 items-center gap-1.5 rounded-md border border-kumo-line bg-kumo-base px-2.5 text-xs font-medium text-kumo-strong">
      <span
        aria-hidden="true"
        className={outcome === "yes" ? "mq-branch-sq-yes" : "mq-branch-sq-no"}
      />
      <span>{outcome === "yes" ? tCommon("yes") : tCommon("no")}</span>
    </span>
  );
};

const BlueprintFlowPreview = ({
  isDesktop,
  missingBanner,
  preview,
}: {
  readonly isDesktop: boolean;
  readonly missingBanner: React.ReactNode;
  readonly preview: BlueprintPreviewModel;
}) => (
  <div className="flex w-full flex-col items-center">
    {missingBanner === null ? null : (
      <div className="mb-4 w-full">{missingBanner}</div>
    )}

    <div
      className={`flex w-full flex-col items-center ${
        isDesktop ? "max-w-[520px]" : ""
      }`}
    >
      <div
        className={`w-full ${isDesktop ? "max-w-[392px]" : ""}`}
        data-preview-card="trigger"
      >
        <PreviewNodeCard card={preview.trigger} />
      </div>

      {preview.goal === undefined ? null : (
        <div
          className={`mt-2 w-full ${isDesktop ? "max-w-[392px]" : ""}`}
          data-preview-card="goal"
        >
          <PreviewNodeCard card={preview.goal} />
        </div>
      )}

      {preview.steps.map((step, index) => (
        <div
          className={`flex w-full flex-col items-center ${
            isDesktop ? "max-w-[392px]" : ""
          }`}
          key={`${step.kind}-${index}-${step.title}`}
        >
          <div aria-hidden="true" className="h-2.5 w-[1.5px] bg-(--mq-seam)" />
          <PreviewNodeCard card={step} />
        </div>
      ))}

      {preview.branch === undefined ? null : (
        <>
          <div
            aria-hidden="true"
            className="hidden h-2.5 w-[1.5px] bg-(--mq-seam) sm:block"
          />

          <div className="hidden w-full max-w-[520px] sm:grid sm:grid-cols-2 sm:gap-5">
            <div className="relative flex flex-col items-center">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 right-[-10px] left-1/2 h-[1.5px] bg-(--mq-seam)"
              />
              <div
                aria-hidden="true"
                className="h-2.5 w-[1.5px] bg-(--mq-seam)"
              />
              <BranchChip outcome="yes" />
              <div
                aria-hidden="true"
                className="h-2.5 w-[1.5px] bg-(--mq-seam)"
              />
              <PreviewNodeCard card={preview.branch.yesStep} />
            </div>

            <div className="relative flex flex-col items-center">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 right-1/2 left-[-10px] h-[1.5px] bg-(--mq-seam)"
              />
              <div
                aria-hidden="true"
                className="h-2.5 w-[1.5px] bg-(--mq-seam)"
              />
              <BranchChip outcome="no" />
              <div
                aria-hidden="true"
                className="h-2.5 w-[1.5px] bg-(--mq-seam)"
              />
              <PreviewNodeCard card={preview.branch.noStep} />
            </div>
          </div>

          <div className="flex w-full flex-col sm:hidden">
            <div className="relative pl-6">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 left-[10px] w-[1.5px] bg-(--mq-seam)"
              />
              <div aria-hidden="true" className="h-3" />
              <div className="relative flex flex-col items-start pb-3">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-[13px] left-[-14px] h-[1.5px] w-3.5 bg-(--mq-seam)"
                />
                <BranchChip outcome="yes" />
                <div className="mt-2.5 w-full">
                  <PreviewNodeCard card={preview.branch.yesStep} />
                </div>
              </div>
            </div>

            <div className="relative pl-6">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-[10px] h-[14px] w-[1.5px] bg-(--mq-seam)"
              />
              <div className="relative flex flex-col items-start">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-[13px] left-[-14px] h-[1.5px] w-3.5 bg-(--mq-seam)"
                />
                <BranchChip outcome="no" />
                <div className="mt-2.5 w-full">
                  <PreviewNodeCard card={preview.branch.noStep} />
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  </div>
);

const AutomationBlueprintRail = ({
  disabled,
  initialFocusRef,
  onSelect,
  selectedId,
}: {
  readonly disabled: boolean;
  readonly initialFocusRef: React.RefObject<HTMLButtonElement | null>;
  readonly onSelect: (id: AutomationBlueprintId) => void;
  readonly selectedId: AutomationBlueprintId;
}) => {
  const tSending = useT("sending");
  const navRef = useRef<HTMLElement>(null);

  const buttonRefs = useRef(
    new Map<AutomationBlueprintId, HTMLButtonElement>()
  );

  const { canScrollDown, handleScroll } = useScrollDownCue(navRef);

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentId: AutomationBlueprintId
  ) => {
    const index = FLAT_AUTOMATION_BLUEPRINTS.findIndex(
      (item) => item.id === currentId
    );

    if (index === -1) {
      return;
    }

    let nextIndex = -1;

    if (event.key === "ArrowDown") {
      nextIndex = (index + 1) % FLAT_AUTOMATION_BLUEPRINTS.length;
    } else if (event.key === "ArrowUp") {
      nextIndex =
        (index - 1 + FLAT_AUTOMATION_BLUEPRINTS.length) %
        FLAT_AUTOMATION_BLUEPRINTS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = FLAT_AUTOMATION_BLUEPRINTS.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextItem = FLAT_AUTOMATION_BLUEPRINTS[nextIndex];

    if (nextItem === undefined) {
      return;
    }

    onSelect(nextItem.id);
    const nextButton = buttonRefs.current.get(nextItem.id);
    nextButton?.focus();
    nextButton?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-kumo-base">
      <nav
        aria-label={tSending("automationsBlueprintsNavAria")}
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-3.5"
        onScroll={handleScroll}
        ref={navRef}
      >
        {AUTOMATION_BLUEPRINT_GROUPS.map((group) => (
          <div className="flex flex-col gap-1" key={group.id}>
            <p className="px-2.5 pb-1 text-xs font-medium text-kumo-subtle">
              {group.label}
            </p>
            <ul className="flex flex-col gap-1">
              {group.items.map((item) => {
                const active = item.id === selectedId;

                return (
                  <li key={item.id}>
                    <button
                      aria-current={active ? "true" : undefined}
                      className={`flex w-full cursor-pointer flex-col rounded-md px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-60 ${
                        active
                          ? "bg-kumo-tint ring-1 ring-kumo-line ring-inset"
                          : "hover:bg-kumo-tint/60"
                      }`}
                      disabled={disabled}
                      onClick={() => onSelect(item.id)}
                      onKeyDown={(event) => handleKeyDown(event, item.id)}
                      ref={(element) => {
                        if (element === null) {
                          buttonRefs.current.delete(item.id);
                        } else {
                          buttonRefs.current.set(item.id, element);
                        }

                        if (active) {
                          initialFocusRef.current = element;
                        }
                      }}
                      type="button"
                    >
                      <span
                        className={`text-sm leading-snug font-semibold ${
                          active ? "text-kumo-strong" : "text-kumo-default"
                        }`}
                      >
                        {item.name}
                      </span>
                      <span className="mt-0.5 text-xs leading-snug text-kumo-subtle">
                        {item.railSummary}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      {canScrollDown ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-10 bg-gradient-to-t from-kumo-base to-transparent"
        />
      ) : null}
    </div>
  );
};

const BlueprintPickerSelect = ({
  disabled,
  onSelect,
  selectRef,
  selectedId,
}: {
  readonly disabled: boolean;
  readonly onSelect: (id: AutomationBlueprintId) => void;
  readonly selectRef: React.RefObject<HTMLSelectElement | null>;
  readonly selectedId: AutomationBlueprintId;
}) => {
  const tSending = useT("sending");
  const selectId = useId();

  return (
    <div className="border-b border-kumo-hairline bg-kumo-base px-4 py-3">
      <label className="sr-only" htmlFor={selectId}>
        {tSending("automationsBlueprintsPickerLabel")}
      </label>
      <select
        className="h-9 w-full rounded-lg border border-kumo-line bg-kumo-control px-3 text-sm font-medium text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-60 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        disabled={disabled}
        id={selectId}
        onChange={(event) => {
          const next = event.currentTarget.value;

          if (isBlueprintId(next)) {
            onSelect(next);
          }
        }}
        ref={selectRef}
        value={selectedId}
      >
        {AUTOMATION_BLUEPRINT_GROUPS.map((group) => (
          <optgroup key={group.id} label={group.label}>
            {group.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
};

const formatTriggerValue = (
  option: SearchablePickerOption | undefined,
  placeholder: string
) => {
  if (option === undefined) {
    return placeholder;
  }

  return option.detail === undefined
    ? option.label
    : `${option.label} (${option.detail})`;
};

const BlueprintPickerField = ({
  busy,
  empty,
  emptyLabel,
  emptyMessage,
  error,
  itemPlural,
  itemSingular,
  label,
  onSelect,
  options,
  placeholder,
  searchPlaceholder,
  triggerRef,
  value,
}: {
  readonly busy: boolean;
  readonly empty: boolean;
  readonly emptyLabel: string;
  readonly emptyMessage: string;
  readonly error?: string;
  readonly itemPlural: string;
  readonly itemSingular: string;
  readonly label: string;
  readonly onSelect: (value: string) => void;
  readonly options: readonly SearchablePickerOption[];
  readonly placeholder: string;
  readonly searchPlaceholder: string;
  readonly triggerRef?: React.RefObject<HTMLButtonElement | null>;
  readonly value: string;
}) => {
  const labelId = useId();
  const errorId = useId();
  const selected = options.find((item) => item.id === value);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-medium text-kumo-strong" id={labelId}>
        {label}
      </span>
      <SearchablePicker
        aria-describedby={error === undefined ? undefined : errorId}
        aria-labelledby={labelId}
        disabled={busy || empty}
        emptyMessage={emptyMessage}
        invalid={error !== undefined}
        itemPlural={itemPlural}
        itemSingular={itemSingular}
        label={label}
        mode="single"
        onSelect={onSelect}
        options={options}
        searchPlaceholder={searchPlaceholder}
        triggerClassName="w-full max-sm:h-11 pointer-coarse:h-11"
        triggerDataEmpty={empty || selected === undefined}
        triggerRef={triggerRef}
        triggerValue={
          empty ? emptyLabel : formatTriggerValue(selected, placeholder)
        }
        value={value}
      />
      {error === undefined ? null : (
        <p className="text-xs text-kumo-danger" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

const BlueprintMissingBanner = ({
  listsFailed,
  missingList,
  missingTag,
  onNavigate,
  tagsFailed,
}: {
  readonly listsFailed: boolean;
  readonly missingList: boolean;
  readonly missingTag: boolean;
  readonly onNavigate: (to: "/lists" | "/tags") => void;
  readonly tagsFailed: boolean;
}) => {
  const tSending = useT("sending");

  if (missingList && listsFailed) {
    return (
      <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
        <p className="text-sm leading-snug text-pretty">
          Lists didn’t load. Retry from the Automations page before using a
          list-triggered blueprint.
        </p>
      </Banner>
    );
  }

  if (missingTag && tagsFailed) {
    return (
      <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
        <p className="text-sm leading-snug text-pretty">
          Tags didn’t load. Retry from the Automations page before using a
          tag-triggered blueprint.
        </p>
      </Banner>
    );
  }

  if (!missingList && !missingTag) {
    return null;
  }

  const copy = missingList
    ? "Create a list first to trigger on list join, or pick Product onboarding drip (event-triggered)."
    : "Create a tag first to apply tags in this blueprint, or pick Product onboarding drip (event-triggered).";

  const actionLabel = missingList
    ? tSending("automationsBlueprintsCreateList")
    : tSending("automationsBlueprintsCreateTag");

  const target = missingList ? "/lists" : "/tags";

  return (
    <Banner icon={<WarningIcon />} variant="alert">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <p className="text-sm leading-snug text-pretty">{copy}</p>
        <button
          className="shrink-0 cursor-pointer text-sm font-semibold whitespace-nowrap text-(--mq-warning-text) underline underline-offset-2 hover:opacity-80 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          onClick={() => onNavigate(target)}
          type="button"
        >
          {actionLabel}
        </button>
      </div>
    </Banner>
  );
};

const BlueprintProviderSummary = ({
  className = "",
  provider,
}: {
  readonly className?: string;
  readonly provider: ProviderConnection | null;
}) => (
  <p className={`text-xs leading-relaxed text-kumo-subtle ${className}`}>
    {provider === null ? (
      "No provider connected yet. You can edit the draft and connect one before publishing."
    ) : (
      <>
        Sending with{" "}
        <strong className="font-medium text-kumo-strong">
          {provider.name}
        </strong>
        {provider.defaultForCampaigns ? " (Default)" : ""}. Editable in the
        builder.
      </>
    )}
  </p>
);

const BlueprintTriggerFields = ({
  busy,
  eventError,
  eventInputRef,
  eventName,
  linkUrl,
  linkUrlError,
  linkUrlInputRef,
  listId,
  listOptions,
  listsEmpty,
  listsFailed,
  onEventNameChange,
  onLinkUrlChange,
  onListChange,
  onTagChange,
  onTargetTagChange,
  tagId,
  tagOptions,
  tagsEmpty,
  tagsFailed,
  targetError,
  targetPickerRef,
  targetTagError,
  targetTagId,
  targetTagPickerRef,
  triggerKind,
}: {
  readonly busy: boolean;
  readonly eventError: string | undefined;
  readonly eventInputRef: React.RefObject<HTMLInputElement | null>;
  readonly eventName: string;
  readonly linkUrl: string;
  readonly linkUrlError: string | undefined;
  readonly linkUrlInputRef: React.RefObject<HTMLInputElement | null>;
  readonly listId: string;
  readonly listOptions: readonly SearchablePickerOption[];
  readonly listsEmpty: boolean;
  readonly listsFailed: boolean;
  readonly onEventNameChange: (value: string) => void;
  readonly onLinkUrlChange: (value: string) => void;
  readonly onListChange: (value: string) => void;
  readonly onTagChange: (value: string) => void;
  readonly onTargetTagChange: (value: string) => void;
  readonly tagId: string;
  readonly tagOptions: readonly SearchablePickerOption[];
  readonly tagsEmpty: boolean;
  readonly tagsFailed: boolean;
  readonly targetError: string | undefined;
  readonly targetPickerRef: React.RefObject<HTMLButtonElement | null>;
  readonly targetTagError: string | undefined;
  readonly targetTagId: string;
  readonly targetTagPickerRef: React.RefObject<HTMLButtonElement | null>;
  readonly triggerKind:
    | "event_recorded"
    | "link_clicked"
    | "list_joined"
    | "tag_added";
}) => {
  const tSending = useT("sending");
  const eventId = useId();
  const eventLabelId = useId();
  const eventErrorId = useId();
  const linkUrlId = useId();
  const linkUrlLabelId = useId();
  const linkUrlErrorId = useId();

  if (triggerKind === "list_joined") {
    return (
      <BlueprintPickerField
        busy={busy}
        empty={listsEmpty}
        emptyLabel={
          listsFailed
            ? tSending("automationsBlueprintsListsFailedLabel")
            : tSending("automationsBlueprintsNoListsYet")
        }
        emptyMessage={tSending("automationsBlueprintsNoListsMatch")}
        error={targetError}
        itemPlural="lists"
        itemSingular="list"
        label={tSending("automationsBlueprintsTriggerListLabel")}
        onSelect={onListChange}
        options={listOptions}
        placeholder={tSending("automationsBlueprintsChooseList")}
        searchPlaceholder={tSending(
          "automationsBlueprintsFilterListsPlaceholder"
        )}
        triggerRef={targetPickerRef}
        value={listId}
      />
    );
  }

  if (triggerKind === "tag_added") {
    return (
      <>
        <BlueprintPickerField
          busy={busy}
          empty={tagsEmpty}
          emptyLabel={
            tagsFailed
              ? tSending("automationsBlueprintsTagsFailedLabel")
              : tSending("automationsBlueprintsNoTagsYet")
          }
          emptyMessage={tSending("automationsBlueprintsNoTagsMatch")}
          error={targetError}
          itemPlural="tags"
          itemSingular="tag"
          label={tSending("automationsBlueprintsTriggerTagLabel")}
          onSelect={onTagChange}
          options={tagOptions}
          placeholder={tSending("automationsBlueprintsChooseTag")}
          searchPlaceholder={tSending(
            "automationsBlueprintsFilterTagsPlaceholder"
          )}
          triggerRef={targetPickerRef}
          value={tagId}
        />
        <BlueprintPickerField
          busy={busy}
          empty={tagsEmpty}
          emptyLabel={
            tagsFailed
              ? tSending("automationsBlueprintsTagsFailedLabel")
              : tSending("automationsBlueprintsNoTagsYet")
          }
          emptyMessage={tSending("automationsBlueprintsNoTagsMatch")}
          error={targetTagError}
          itemPlural="tags"
          itemSingular="tag"
          label={tSending("automationsBlueprintsTagToApplyLabel")}
          onSelect={onTargetTagChange}
          options={tagOptions}
          placeholder={tSending("automationsBlueprintsChooseTag")}
          searchPlaceholder={tSending(
            "automationsBlueprintsFilterTagsPlaceholder"
          )}
          triggerRef={targetTagPickerRef}
          value={targetTagId}
        />
      </>
    );
  }

  if (triggerKind === "link_clicked") {
    return (
      <>
        <div className="flex min-w-0 flex-col gap-1">
          <label
            className="text-xs font-medium text-kumo-strong"
            htmlFor={linkUrlId}
            id={linkUrlLabelId}
          >
            {tSending("automationsBlueprintsLinkUrlLabel")}
          </label>
          <Input
            aria-describedby={
              linkUrlError === undefined ? undefined : linkUrlErrorId
            }
            aria-invalid={linkUrlError !== undefined || undefined}
            aria-labelledby={linkUrlLabelId}
            autoComplete="off"
            className={`h-9 w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${
              linkUrlError === undefined ? "" : "!ring-kumo-danger"
            }`}
            disabled={busy}
            id={linkUrlId}
            onChange={(event) => onLinkUrlChange(event.target.value)}
            placeholder="https://example.com/pricing"
            ref={linkUrlInputRef}
            spellCheck={false}
            type="url"
            value={linkUrl}
          />
          {linkUrlError === undefined ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={linkUrlErrorId}
              role="alert"
            >
              {linkUrlError}
            </p>
          )}
        </div>
        <BlueprintPickerField
          busy={busy}
          empty={tagsEmpty}
          emptyLabel={
            tagsFailed
              ? tSending("automationsBlueprintsTagsFailedLabel")
              : tSending("automationsBlueprintsNoTagsYet")
          }
          emptyMessage={tSending("automationsBlueprintsNoTagsMatch")}
          error={targetTagError}
          itemPlural="tags"
          itemSingular="tag"
          label={tSending("automationsBlueprintsTagToApplyLabel")}
          onSelect={onTargetTagChange}
          options={tagOptions}
          placeholder={tSending("automationsBlueprintsChooseTag")}
          searchPlaceholder={tSending(
            "automationsBlueprintsFilterTagsPlaceholder"
          )}
          triggerRef={targetTagPickerRef}
          value={targetTagId}
        />
      </>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        className="text-xs font-medium text-kumo-strong"
        htmlFor={eventId}
        id={eventLabelId}
      >
        {tSending("automationsBlueprintsEventNameLabel")}
      </label>
      <Input
        aria-describedby={eventError === undefined ? undefined : eventErrorId}
        aria-invalid={eventError !== undefined || undefined}
        aria-labelledby={eventLabelId}
        autoComplete="off"
        className={`h-9 w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${
          eventError === undefined ? "" : "!ring-kumo-danger"
        }`}
        disabled={busy}
        id={eventId}
        onChange={(event) => onEventNameChange(event.target.value)}
        placeholder={DEFAULT_ONBOARDING_EVENT_NAME}
        ref={eventInputRef}
        spellCheck={false}
        value={eventName}
      />
      {eventError === undefined ? null : (
        <p className="text-xs text-kumo-danger" id={eventErrorId} role="alert">
          {eventError}
        </p>
      )}
    </div>
  );
};

const BlueprintSetupFields = ({
  apiError,
  busy,
  defaultProvider,
  eventError,
  eventInputRef,
  eventName,
  formId,
  linkUrl,
  linkUrlError,
  linkUrlInputRef,
  listId,
  listOptions,
  listsEmpty,
  listsFailed,
  name,
  nameError,
  nameInputRef,
  onEventNameChange,
  onLinkUrlChange,
  onListChange,
  onNameChange,
  onSubmit,
  onTagChange,
  onTargetTagChange,
  showProviderSummary,
  tagId,
  tagOptions,
  tagsEmpty,
  tagsFailed,
  targetError,
  targetPickerRef,
  targetTagError,
  targetTagId,
  targetTagPickerRef,
  triggerKind,
}: {
  readonly apiError: string | null;
  readonly busy: boolean;
  readonly defaultProvider: ProviderConnection | null;
  readonly eventError: string | undefined;
  readonly eventInputRef: React.RefObject<HTMLInputElement | null>;
  readonly eventName: string;
  readonly formId: string;
  readonly linkUrl: string;
  readonly linkUrlError: string | undefined;
  readonly linkUrlInputRef: React.RefObject<HTMLInputElement | null>;
  readonly listId: string;
  readonly listOptions: readonly SearchablePickerOption[];
  readonly listsEmpty: boolean;
  readonly listsFailed: boolean;
  readonly name: string;
  readonly nameError: string | undefined;
  readonly nameInputRef: React.RefObject<HTMLInputElement | null>;
  readonly onEventNameChange: (value: string) => void;
  readonly onLinkUrlChange: (value: string) => void;
  readonly onListChange: (value: string) => void;
  readonly onNameChange: (value: string) => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly onTagChange: (value: string) => void;
  readonly onTargetTagChange: (value: string) => void;
  readonly showProviderSummary: boolean;
  readonly tagId: string;
  readonly tagOptions: readonly SearchablePickerOption[];
  readonly tagsEmpty: boolean;
  readonly tagsFailed: boolean;
  readonly targetError: string | undefined;
  readonly targetPickerRef: React.RefObject<HTMLButtonElement | null>;
  readonly targetTagError: string | undefined;
  readonly targetTagId: string;
  readonly targetTagPickerRef: React.RefObject<HTMLButtonElement | null>;
  readonly triggerKind:
    | "event_recorded"
    | "link_clicked"
    | "list_joined"
    | "tag_added";
}) => {
  const tSending = useT("sending");
  const nameId = useId();
  const nameLabelId = useId();
  const nameErrorId = useId();

  const gridClass =
    triggerKind === "tag_added" || triggerKind === "link_clicked"
      ? "grid grid-cols-1 gap-3 sm:grid-cols-3"
      : "grid grid-cols-1 gap-3 sm:grid-cols-2";

  return (
    <form
      className="border-t border-kumo-hairline bg-kumo-base px-4 py-3 sm:px-5"
      id={formId}
      noValidate
      onSubmit={onSubmit}
    >
      {apiError === null ? null : (
        <div className="mb-3">
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={apiError}
            variant="error"
          />
        </div>
      )}

      <div className={gridClass}>
        <div className="flex min-w-0 flex-col gap-1">
          <label
            className="text-xs font-medium text-kumo-strong"
            htmlFor={nameId}
            id={nameLabelId}
          >
            {tSending("automationsFieldName")}
          </label>
          <Input
            aria-describedby={nameError === undefined ? undefined : nameErrorId}
            aria-invalid={nameError !== undefined || undefined}
            aria-labelledby={nameLabelId}
            autoComplete="off"
            className={`h-9 w-full scroll-mb-12 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${
              nameError === undefined ? "" : "!ring-kumo-danger"
            }`}
            disabled={busy}
            id={nameId}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder="Welcome series"
            ref={nameInputRef}
            value={name}
          />
          {nameError === undefined ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={nameErrorId}
              role="alert"
            >
              {nameError}
            </p>
          )}
        </div>

        <BlueprintTriggerFields
          busy={busy}
          eventError={eventError}
          eventInputRef={eventInputRef}
          eventName={eventName}
          linkUrl={linkUrl}
          linkUrlError={linkUrlError}
          linkUrlInputRef={linkUrlInputRef}
          listId={listId}
          listOptions={listOptions}
          listsEmpty={listsEmpty}
          listsFailed={listsFailed}
          onEventNameChange={onEventNameChange}
          onLinkUrlChange={onLinkUrlChange}
          onListChange={onListChange}
          onTagChange={onTagChange}
          onTargetTagChange={onTargetTagChange}
          tagId={tagId}
          tagOptions={tagOptions}
          tagsEmpty={tagsEmpty}
          tagsFailed={tagsFailed}
          targetError={targetError}
          targetPickerRef={targetPickerRef}
          targetTagError={targetTagError}
          targetTagId={targetTagId}
          targetTagPickerRef={targetTagPickerRef}
          triggerKind={triggerKind}
        />
      </div>

      {showProviderSummary ? (
        <BlueprintProviderSummary
          className="mt-2.5"
          provider={defaultProvider}
        />
      ) : null}
    </form>
  );
};

const DesktopBlueprintPreview = ({
  missingBanner,
  preview,
}: {
  readonly missingBanner: React.ReactNode;
  readonly preview: BlueprintPreviewModel;
}) => {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const previewCue = useScrollDownCue(previewRef);

  return (
    <div className="relative flex min-h-48 flex-1 flex-col">
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-kumo-recessed px-5 py-4"
        onScroll={previewCue.handleScroll}
        ref={previewRef}
      >
        <BlueprintFlowPreview
          isDesktop
          missingBanner={missingBanner}
          preview={preview}
        />
      </div>
      {previewCue.canScrollDown ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-10 bg-gradient-to-t from-kumo-recessed to-transparent"
        />
      ) : null}
    </div>
  );
};

interface AutomationBlueprintsDialogProps {
  readonly connections: readonly ProviderConnection[];
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly lists: readonly List[];
  readonly listsFailed?: boolean;
  readonly onCreated: (automation: {
    readonly id: AutomationSummary["id"];
    readonly name: string;
  }) => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly tags: readonly Tag[];
  readonly tagsFailed?: boolean;
}

/**
 * Split-pane Automation blueprints browser built on `SplitBrowserDialog`.
 * Lets users inspect starter flows rendered in Mailquilt's flowchart grammar
 * and create an editable draft in one step.
 */
export const AutomationBlueprintsDialog = ({
  connections,
  finalFocus,
  lists,
  listsFailed = false,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
  tags,
  tagsFailed = false,
}: AutomationBlueprintsDialogProps) => {
  const tSending = useT("sending");
  const create = useCreateAutomation(organization.id);
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const formId = useId();

  const defaults = useMemo(
    () => resolveBlueprintDefaults({ connections, lists, tags }),
    [connections, lists, tags]
  );

  const [selectedId, setSelectedId] =
    useState<AutomationBlueprintId>("welcome-series");

  const [name, setName] = useState(
    () => findAutomationBlueprint("welcome-series").name
  );

  const [listId, setListId] = useState(defaults.defaultListId);
  const [tagId, setTagId] = useState(defaults.defaultTriggerTagId);
  const [targetTagId, setTargetTagId] = useState(defaults.defaultTargetTagId);
  const [eventName, setEventName] = useState(DEFAULT_ONBOARDING_EVENT_NAME);
  const [linkUrl, setLinkUrl] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | undefined>();
  const [eventError, setEventError] = useState<string | undefined>();
  const [linkUrlError, setLinkUrlError] = useState<string | undefined>();
  const [targetError, setTargetError] = useState<string | undefined>();
  const [targetTagError, setTargetTagError] = useState<string | undefined>();

  const railFocusRef = useRef<HTMLButtonElement | null>(null);
  const selectFocusRef = useRef<HTMLSelectElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const eventInputRef = useRef<HTMLInputElement | null>(null);
  const linkUrlInputRef = useRef<HTMLInputElement | null>(null);
  const targetPickerRef = useRef<HTMLButtonElement | null>(null);
  const targetTagPickerRef = useRef<HTMLButtonElement | null>(null);

  const listOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      lists.map((item) => ({
        detail: formatCount(item.subscriptions.subscribed),
        id: item.id,
        label: item.name,
      })),
    [lists]
  );

  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      tags.map((item) => ({
        detail: formatCount(item.contactCount),
        id: item.id,
        label: item.name,
      })),
    [tags]
  );

  const selected = findAutomationBlueprint(selectedId);
  const listsEmpty = lists.length === 0;
  const tagsEmpty = tags.length === 0;
  const missingList = selected.triggerKind === "list_joined" && listsEmpty;

  const missingTag =
    (selected.triggerKind === "tag_added" ||
      selected.triggerKind === "link_clicked") &&
    tagsEmpty;

  const blockedByMissingResource = missingList || missingTag;

  const resolvedListId = listOptions.some((item) => item.id === listId)
    ? listId
    : defaults.defaultListId;

  const resolvedTagId = tagOptions.some((item) => item.id === tagId)
    ? tagId
    : defaults.defaultTriggerTagId;

  const resolvedTargetTagId = tagOptions.some((item) => item.id === targetTagId)
    ? targetTagId
    : defaults.defaultTargetTagId;

  const selectedList = lists.find((item) => item.id === resolvedListId);
  const selectedTag = tags.find((item) => item.id === resolvedTagId);

  const selectedTargetTag = tags.find(
    (item) => item.id === resolvedTargetTagId
  );

  const preview = useMemo(
    () =>
      buildBlueprintPreview({
        blueprintId: selected.id,
        eventName,
        linkUrl,
        listName: selectedList?.name,
        organizationName: organization.name,
        tagName: selectedTag?.name,
        targetTagName: selectedTargetTag?.name,
      }),
    [
      eventName,
      linkUrl,
      organization.name,
      selected.id,
      selectedList?.name,
      selectedTag?.name,
      selectedTargetTag?.name,
    ]
  );

  const description = getBlueprintDescription(
    selected.id,
    organization.name,
    eventName
  );

  const busy = preparing || create.isPending;

  let apiError: string | null = prepareError;

  if (apiError === null && create.isError) {
    apiError = automationErrorMessage(
      create.error,
      "Mailquilt couldn’t create this draft. Check your connection, then try again."
    );
  }

  const handleSelect = (nextId: AutomationBlueprintId) => {
    if (busy) {
      return;
    }

    const next = findAutomationBlueprint(nextId);
    setSelectedId(nextId);
    setName(next.name);

    if (next.defaultEventName !== undefined) {
      setEventName(next.defaultEventName);
    }

    setPrepareError(null);
    setNameError(undefined);
    setEventError(undefined);
    setLinkUrlError(undefined);
    setTargetError(undefined);
    setTargetTagError(undefined);

    if (create.isError) {
      create.reset();
    }
  };

  const handleNavigateToResource = (to: "/lists" | "/tags") => {
    if (busy) {
      return;
    }

    onOpenChange(false);
    void navigate({ to });
  };

  const reportDraftError = (result: {
    readonly error: string;
    readonly field: "name" | "target" | "targetTag";
  }) => {
    if (result.field === "name") {
      setNameError(result.error);
      nameInputRef.current?.focus();
      nameInputRef.current?.scrollIntoView({ block: "center" });
    } else if (result.field === "targetTag") {
      setTargetTagError(result.error);
      targetTagPickerRef.current?.focus();
      targetTagPickerRef.current?.scrollIntoView({ block: "center" });
    } else if (selected.triggerKind === "event_recorded") {
      setEventError(result.error);
      eventInputRef.current?.focus();
      eventInputRef.current?.scrollIntoView({ block: "center" });
    } else if (selected.triggerKind === "link_clicked") {
      setLinkUrlError(result.error);
      linkUrlInputRef.current?.focus();
      linkUrlInputRef.current?.scrollIntoView({ block: "center" });
    } else {
      setTargetError(result.error);
      targetPickerRef.current?.focus();
      targetPickerRef.current?.scrollIntoView({ block: "center" });
    }
  };

  const submitBlueprint = async (draftInput: {
    readonly blueprintId: AutomationBlueprintId;
    readonly brandKit: Organization["brandKit"];
    readonly eventName: string;
    readonly linkUrl: string;
    readonly listId: string;
    readonly name: string;
    readonly organizationName: string;
    readonly providerConnection: ProviderConnection | null;
    readonly tagId: string;
    readonly targetTagId: string;
  }) => {
    setPreparing(true);
    setPrepareError(null);

    try {
      const result = await prepareAutomationBlueprintDraft(draftInput);

      if (!result.ok) {
        setPreparing(false);
        reportDraftError(result);

        return;
      }

      create.mutate(result.draft, {
        onError: () => {
          setPreparing(false);
        },
        onSuccess: (created) => {
          setPreparing(false);
          toasts.add({ title: `Created ${created.name}` });
          onCreated({ id: created.id, name: created.name });
        },
      });
    } catch {
      setPreparing(false);
      setPrepareError(
        "Mailquilt couldn’t prepare this starter email. Try again."
      );
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (busy || blockedByMissingResource) {
      return;
    }

    const draftInput = {
      blueprintId: selected.id,
      brandKit: organization.brandKit,
      eventName,
      linkUrl,
      listId: resolvedListId,
      name,
      organizationName: organization.name,
      providerConnection: defaults.defaultProvider,
      tagId: resolvedTagId,
      targetTagId: resolvedTargetTagId,
    };

    const precheck = buildAutomationBlueprintDraft(draftInput);

    if (!precheck.ok) {
      reportDraftError(precheck);

      return;
    }

    setNameError(undefined);
    setEventError(undefined);
    setLinkUrlError(undefined);
    setTargetError(undefined);
    setTargetTagError(undefined);

    void submitBlueprint(draftInput);
  };

  const missingBanner = (
    <BlueprintMissingBanner
      listsFailed={listsFailed}
      missingList={missingList}
      missingTag={missingTag}
      onNavigate={handleNavigateToResource}
      tagsFailed={tagsFailed}
    />
  );

  const stepCountLabel =
    selected.stepCount === 1
      ? tSending("automationsBlueprintsStepCountOne")
      : tSending("automationsBlueprintsStepCountMany", {
          count: selected.stepCount,
        });

  const renderSetupFields = (showProviderSummary: boolean) => (
    <BlueprintSetupFields
      apiError={apiError}
      busy={busy}
      defaultProvider={defaults.defaultProvider}
      eventError={eventError}
      eventInputRef={eventInputRef}
      eventName={eventName}
      formId={formId}
      linkUrl={linkUrl}
      linkUrlError={linkUrlError}
      linkUrlInputRef={linkUrlInputRef}
      listId={resolvedListId}
      listOptions={listOptions}
      listsEmpty={listsEmpty}
      listsFailed={listsFailed}
      name={name}
      nameError={nameError}
      nameInputRef={nameInputRef}
      onEventNameChange={(value) => {
        setEventName(value);

        if (eventError !== undefined) {
          setEventError(undefined);
        }
      }}
      onLinkUrlChange={(value) => {
        setLinkUrl(value);

        if (linkUrlError !== undefined) {
          setLinkUrlError(undefined);
        }
      }}
      onListChange={(value) => {
        setListId(value);

        if (targetError !== undefined) {
          setTargetError(undefined);
        }
      }}
      onNameChange={(value) => {
        setName(value);

        if (nameError !== undefined) {
          setNameError(undefined);
        }
      }}
      onSubmit={handleSubmit}
      onTagChange={(value) => {
        setTagId(value);

        if (targetError !== undefined) {
          setTargetError(undefined);
        }
      }}
      onTargetTagChange={(value) => {
        setTargetTagId(value);

        if (targetTagError !== undefined) {
          setTargetTagError(undefined);
        }
      }}
      showProviderSummary={showProviderSummary}
      tagId={resolvedTagId}
      tagOptions={tagOptions}
      tagsEmpty={tagsEmpty}
      tagsFailed={tagsFailed}
      targetError={targetError}
      targetPickerRef={targetPickerRef}
      targetTagError={targetTagError}
      targetTagId={resolvedTargetTagId}
      targetTagPickerRef={targetTagPickerRef}
      triggerKind={selected.triggerKind}
    />
  );

  return (
    <SplitBrowserDialog
      busy={busy}
      closeLabel={tSending("automationsBlueprintsCloseLabel")}
      compactPicker={
        <BlueprintPickerSelect
          disabled={busy}
          onSelect={handleSelect}
          selectRef={selectFocusRef}
          selectedId={selected.id}
        />
      }
      description={tSending("automationsBlueprintsDescription")}
      desktopBody={
        <>
          <DesktopBlueprintPreview
            key={`${selected.id}:${missingList}:${missingTag}`}
            missingBanner={missingBanner}
            preview={preview}
          />
          <div className="shrink-0">{renderSetupFields(false)}</div>
        </>
      }
      desktopFooterAction={
        <BusyButton
          busy={busy}
          busyLabel={tSending("automationsBlueprintsCreatingDraft")}
          className="pointer-coarse:h-11"
          disabled={blockedByMissingResource && !busy}
          form={formId}
          type="submit"
          variant="primary"
        >
          {tSending("automationsBlueprintsCreateDraft")}
        </BusyButton>
      }
      desktopFooterLeft={
        <BlueprintProviderSummary provider={defaults.defaultProvider} />
      }
      finalFocus={finalFocus}
      initialFocusCompact={selectFocusRef}
      initialFocusDesktop={railFocusRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      paneDescription={description}
      paneHeaderActions={
        <div className="flex shrink-0 items-center gap-1.5">
          <SquareChip>{selected.triggerLabel}</SquareChip>
          <SquareChip>{stepCountLabel}</SquareChip>
        </div>
      }
      paneTitle={selected.name}
      phoneBody={
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-kumo-base">
          <div className="bg-kumo-recessed px-4 py-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="min-w-0 text-xs text-kumo-subtle">
                {selected.railSummary}
              </p>
              <SquareChip className="shrink-0">{stepCountLabel}</SquareChip>
            </div>
            <BlueprintFlowPreview
              isDesktop={false}
              missingBanner={missingBanner}
              preview={preview}
            />
          </div>
          {renderSetupFields(true)}
        </div>
      }
      phoneFooterAction={
        <BusyButton
          busy={busy}
          busyLabel={tSending("automationsBlueprintsCreatingDraft")}
          className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
          disabled={blockedByMissingResource && !busy}
          form={formId}
          type="submit"
          variant="primary"
        >
          {tSending("automationsBlueprintsCreateDraft")}
        </BusyButton>
      }
      railContent={
        <AutomationBlueprintRail
          disabled={busy}
          initialFocusRef={railFocusRef}
          onSelect={handleSelect}
          selectedId={selected.id}
        />
      }
      title={tSending("automationsBlueprintsTitle")}
    />
  );
};
