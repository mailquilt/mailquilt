import { Banner, Button, Input } from "@cloudflare/kumo";
import { Dialog } from "@cloudflare/kumo/primitives/dialog";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import type {
  AutomationSummary,
  List,
  Organization,
  ProviderConnection,
  Tag,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { formatCount } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  ClockIcon,
  EnvelopeSimpleIcon,
  GitBranchStepIcon,
  LightningIcon,
  SignOutIcon,
  TagIcon,
  WarningCircleIcon,
  WarningIcon,
  XIcon,
} from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  AUTOMATION_BLUEPRINT_GROUPS,
  buildAutomationBlueprintDraft,
  buildBlueprintPreview,
  DEFAULT_ONBOARDING_EVENT_NAME,
  findAutomationBlueprint,
  FLAT_AUTOMATION_BLUEPRINTS,
  getBlueprintDescription,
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

const DESKTOP = "(min-width: 640px)";
const WIDE_DESKTOP = "(min-width: 1024px)";

const subscribeToMedia = (queryString: string, onChange: () => void) => {
  const query = window.matchMedia(queryString);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const subscribeToDesktop = (onChange: () => void) =>
  subscribeToMedia(DESKTOP, onChange);

const subscribeToWideDesktop = (onChange: () => void) =>
  subscribeToMedia(WIDE_DESKTOP, onChange);

const isDesktopNow = () => window.matchMedia(DESKTOP).matches;
const isWideDesktopNow = () => window.matchMedia(WIDE_DESKTOP).matches;
const isFalseWhilePrerendering = () => false;

const DISMISSALS_HELD_WHILE_BUSY = new Set([
  "close-press",
  "close-watcher",
  "escape-key",
  "outside-press",
  "swipe",
  "trigger-press",
]);

const SHEET_MOTION = "mq-sheet-motion";

const isBlueprintId = (value: string): value is AutomationBlueprintId =>
  FLAT_AUTOMATION_BLUEPRINTS.some((item) => item.id === value);

const isReachableFocusTarget = (
  target: HTMLElement | null
): target is HTMLElement =>
  target !== null &&
  target.isConnected &&
  target.closest("[inert]") === null &&
  !target.matches(":disabled");

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const useScrollDownCue = (ref: React.RefObject<HTMLElement | null>) => {
  const [canScrollDown, setCanScrollDown] = useState(false);

  const handleScroll = useCallback(() => {
    const node = ref.current;

    if (node === null) {
      return;
    }

    setCanScrollDown(
      node.scrollHeight - node.scrollTop - node.clientHeight > 4
    );
  }, [ref]);

  useEffect(() => {
    const node = ref.current;

    if (node === null) {
      return;
    }

    handleScroll();

    const observer = new ResizeObserver(handleScroll);
    observer.observe(node);

    if (node.firstElementChild !== null) {
      observer.observe(node.firstElementChild);
    }

    return () => observer.disconnect();
  }, [ref, handleScroll]);

  return { canScrollDown, handleScroll };
};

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

const BranchChip = ({
  label,
  outcome,
}: {
  readonly label: "No" | "Yes";
  readonly outcome: "no" | "yes";
}) => (
  <span className="inline-flex h-6.5 items-center gap-1.5 rounded-md border border-kumo-line bg-kumo-base px-2.5 text-xs font-medium text-kumo-strong">
    <span
      aria-hidden="true"
      className={outcome === "yes" ? "mq-branch-sq-yes" : "mq-branch-sq-no"}
    />
    <span>{label}</span>
  </span>
);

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
              <BranchChip label="Yes" outcome="yes" />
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
              <BranchChip label="No" outcome="no" />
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
                <BranchChip label="Yes" outcome="yes" />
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
                <BranchChip label="No" outcome="no" />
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
    <div className="relative flex min-h-0 w-[288px] shrink-0 flex-col border-r border-kumo-hairline bg-kumo-base">
      <nav
        aria-label="Automation blueprints"
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-4"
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
  const selectId = useId();

  return (
    <div className="border-b border-kumo-hairline bg-kumo-base px-4 py-3">
      <label className="sr-only" htmlFor={selectId}>
        Choose an automation blueprint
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
  itemPlural,
  itemSingular,
  label,
  onSelect,
  options,
  placeholder,
  searchPlaceholder,
  value,
}: {
  readonly busy: boolean;
  readonly empty: boolean;
  readonly emptyLabel: string;
  readonly emptyMessage: string;
  readonly itemPlural: string;
  readonly itemSingular: string;
  readonly label: string;
  readonly onSelect: (value: string) => void;
  readonly options: readonly SearchablePickerOption[];
  readonly placeholder: string;
  readonly searchPlaceholder: string;
  readonly value: string;
}) => {
  const labelId = useId();
  const selected = options.find((item) => item.id === value);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-medium text-kumo-strong" id={labelId}>
        {label}
      </span>
      <SearchablePicker
        aria-labelledby={labelId}
        disabled={busy || empty}
        emptyMessage={emptyMessage}
        itemPlural={itemPlural}
        itemSingular={itemSingular}
        label={label}
        mode="single"
        onSelect={onSelect}
        options={options}
        searchPlaceholder={searchPlaceholder}
        triggerClassName="w-full max-sm:h-11 pointer-coarse:h-11"
        triggerDataEmpty={empty || selected === undefined}
        triggerValue={
          empty ? emptyLabel : formatTriggerValue(selected, placeholder)
        }
        value={value}
      />
    </div>
  );
};

const BlueprintMissingBanner = ({
  missingList,
  missingTag,
  onNavigate,
}: {
  readonly missingList: boolean;
  readonly missingTag: boolean;
  readonly onNavigate: (to: "/lists" | "/tags") => void;
}) => {
  if (!missingList && !missingTag) {
    return null;
  }

  const copy = missingList
    ? "Create a list first to trigger on list join, or pick Product onboarding drip (event-triggered)."
    : "Create a tag first to use Re-engagement check-in, or pick Product onboarding drip (event-triggered).";

  const actionLabel = missingList ? "Create a list" : "Create a tag";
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
  provider,
}: {
  readonly provider: ProviderConnection | null;
}) => (
  <p className="mt-2.5 text-xs leading-relaxed text-kumo-subtle">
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

const BlueprintSetupFields = ({
  apiError,
  busy,
  defaultProvider,
  eventError,
  eventInputRef,
  eventName,
  formId,
  listId,
  listOptions,
  listsEmpty,
  name,
  nameError,
  nameInputRef,
  onEventNameChange,
  onListChange,
  onNameChange,
  onSubmit,
  onTagChange,
  onTargetTagChange,
  tagId,
  tagOptions,
  tagsEmpty,
  targetTagId,
  triggerKind,
}: {
  readonly apiError: string | null;
  readonly busy: boolean;
  readonly defaultProvider: ProviderConnection | null;
  readonly eventError: string | undefined;
  readonly eventInputRef: React.RefObject<HTMLInputElement | null>;
  readonly eventName: string;
  readonly formId: string;
  readonly listId: string;
  readonly listOptions: readonly SearchablePickerOption[];
  readonly listsEmpty: boolean;
  readonly name: string;
  readonly nameError: string | undefined;
  readonly nameInputRef: React.RefObject<HTMLInputElement | null>;
  readonly onEventNameChange: (value: string) => void;
  readonly onListChange: (value: string) => void;
  readonly onNameChange: (value: string) => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly onTagChange: (value: string) => void;
  readonly onTargetTagChange: (value: string) => void;
  readonly tagId: string;
  readonly tagOptions: readonly SearchablePickerOption[];
  readonly tagsEmpty: boolean;
  readonly targetTagId: string;
  readonly triggerKind: "event_recorded" | "list_joined" | "tag_added";
}) => {
  const nameId = useId();
  const nameLabelId = useId();
  const nameErrorId = useId();
  const eventId = useId();
  const eventLabelId = useId();
  const eventErrorId = useId();

  const gridClass =
    triggerKind === "tag_added"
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
            Automation name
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

        {triggerKind === "list_joined" ? (
          <BlueprintPickerField
            busy={busy}
            empty={listsEmpty}
            emptyLabel="No lists yet"
            emptyMessage="No lists match."
            itemPlural="lists"
            itemSingular="list"
            label="Trigger list"
            onSelect={onListChange}
            options={listOptions}
            placeholder="Choose a list"
            searchPlaceholder="Filter lists…"
            value={listId}
          />
        ) : null}

        {triggerKind === "tag_added" ? (
          <>
            <BlueprintPickerField
              busy={busy}
              empty={tagsEmpty}
              emptyLabel="No tags yet"
              emptyMessage="No tags match."
              itemPlural="tags"
              itemSingular="tag"
              label="Trigger tag"
              onSelect={onTagChange}
              options={tagOptions}
              placeholder="Choose a tag"
              searchPlaceholder="Filter tags…"
              value={tagId}
            />
            <BlueprintPickerField
              busy={busy}
              empty={tagsEmpty}
              emptyLabel="No tags yet"
              emptyMessage="No tags match."
              itemPlural="tags"
              itemSingular="tag"
              label="Tag to apply"
              onSelect={onTargetTagChange}
              options={tagOptions}
              placeholder="Choose a tag"
              searchPlaceholder="Filter tags…"
              value={targetTagId}
            />
          </>
        ) : null}

        {triggerKind === "event_recorded" ? (
          <div className="flex min-w-0 flex-col gap-1">
            <label
              className="text-xs font-medium text-kumo-strong"
              htmlFor={eventId}
              id={eventLabelId}
            >
              Event name
            </label>
            <Input
              aria-describedby={
                eventError === undefined ? undefined : eventErrorId
              }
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
              <p
                className="text-xs text-kumo-danger"
                id={eventErrorId}
                role="alert"
              >
                {eventError}
              </p>
            )}
          </div>
        ) : null}
      </div>

      <BlueprintProviderSummary provider={defaultProvider} />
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
        className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-kumo-recessed px-5 py-3.5"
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

const BlueprintDesktopShell = ({
  blockedByMissingResource,
  busy,
  description,
  finalFocus,
  formId,
  isWideDesktop,
  missingBanner,
  missingKey,
  onExitComplete,
  onOpenChange,
  onSelect,
  open,
  preview,
  railFocusRef,
  selected,
  selectFocusRef,
  setupFields,
  stepCountLabel,
}: {
  readonly blockedByMissingResource: boolean;
  readonly busy: boolean;
  readonly description: string;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly formId: string;
  readonly isWideDesktop: boolean;
  readonly missingBanner: React.ReactNode;
  readonly missingKey: string;
  readonly onExitComplete: () => void;
  readonly onOpenChange: (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => void;
  readonly onSelect: (id: AutomationBlueprintId) => void;
  readonly open: boolean;
  readonly preview: BlueprintPreviewModel;
  readonly railFocusRef: React.RefObject<HTMLButtonElement | null>;
  readonly selected: ReturnType<typeof findAutomationBlueprint>;
  readonly selectFocusRef: React.RefObject<HTMLSelectElement | null>;
  readonly setupFields: React.ReactNode;
  readonly stepCountLabel: string;
}) => (
  <Dialog.Root
    onOpenChange={onOpenChange}
    onOpenChangeComplete={(isOpen) => {
      if (isOpen) {
        if (isWideDesktop) {
          railFocusRef.current?.focus();
        } else {
          selectFocusRef.current?.focus();
        }

        return;
      }

      const target = resolveFinalFocus(finalFocus.current);
      target?.focus({ preventScroll: true });
      onExitComplete();
    }}
    open={open}
  >
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
      <div className="fixed inset-0 z-61 flex items-center justify-center p-4 lg:p-6">
        <Dialog.Popup className="flex h-[min(86vh,720px)] w-full max-w-[1040px] flex-col overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base shadow-sheet transition duration-150 outline-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0">
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-kumo-hairline px-5 py-3.5">
            <div className="min-w-0">
              <Dialog.Title className="font-display text-display-sm font-semibold text-kumo-strong">
                Automation blueprints
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-sm text-kumo-subtle">
                Pick a starter flow to create an editable draft in your
                organization.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close automation blueprints"
              className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:opacity-50"
              disabled={busy}
            >
              <XIcon aria-hidden="true" className="size-4" />
            </Dialog.Close>
          </div>

          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            {isWideDesktop ? (
              <AutomationBlueprintRail
                disabled={busy}
                initialFocusRef={railFocusRef}
                onSelect={onSelect}
                selectedId={selected.id}
              />
            ) : null}

            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
              {isWideDesktop ? null : (
                <BlueprintPickerSelect
                  disabled={busy}
                  onSelect={onSelect}
                  selectRef={selectFocusRef}
                  selectedId={selected.id}
                />
              )}

              <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-base font-semibold text-kumo-strong">
                    {selected.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-kumo-subtle">
                    {description}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <SquareChip>{selected.triggerLabel}</SquareChip>
                  <SquareChip>{stepCountLabel}</SquareChip>
                </div>
              </div>

              <DesktopBlueprintPreview
                key={`${selected.id}:${missingKey}`}
                missingBanner={missingBanner}
                preview={preview}
              />

              <div className="shrink-0">{setupFields}</div>
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-kumo-hairline bg-kumo-base px-5 py-3">
            <Dialog.Close
              disabled={busy}
              render={<Button variant="secondary" />}
            >
              Cancel
            </Dialog.Close>
            <BusyButton
              busy={busy}
              busyLabel="Creating draft…"
              disabled={blockedByMissingResource && !busy}
              form={formId}
              type="submit"
              variant="primary"
            >
              Create draft
            </BusyButton>
          </div>
        </Dialog.Popup>
      </div>
    </Dialog.Portal>
  </Dialog.Root>
);

const BlueprintPhoneDrawer = ({
  blockedByMissingResource,
  busy,
  finalFocus,
  formId,
  missingBanner,
  onExitComplete,
  onOpenChange,
  onSelect,
  open,
  preview,
  selected,
  selectFocusRef,
  setupFields,
  stepCountLabel,
}: {
  readonly blockedByMissingResource: boolean;
  readonly busy: boolean;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly formId: string;
  readonly missingBanner: React.ReactNode;
  readonly onExitComplete: () => void;
  readonly onOpenChange: (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => void;
  readonly onSelect: (id: AutomationBlueprintId) => void;
  readonly open: boolean;
  readonly preview: BlueprintPreviewModel;
  readonly selected: ReturnType<typeof findAutomationBlueprint>;
  readonly selectFocusRef: React.RefObject<HTMLSelectElement | null>;
  readonly setupFields: React.ReactNode;
  readonly stepCountLabel: string;
}) => (
  <Drawer.Root
    disablePointerDismissal={busy}
    onOpenChange={onOpenChange}
    onOpenChangeComplete={(isOpen) => {
      if (!isOpen) {
        onExitComplete();
      }
    }}
    open={open}
  >
    <Drawer.Portal>
      <Drawer.Backdrop
        className={`fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
      />
      <Drawer.Viewport
        className="fixed inset-0 z-61 flex items-end"
        data-base-ui-swipe-ignore={busy ? "" : undefined}
      >
        <Drawer.Popup
          className={`mq-sheet-popup flex h-[calc(100svh-1.5rem)] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`}
          finalFocus={() => resolveFinalFocus(finalFocus.current)}
        >
          {busy ? null : (
            <span
              aria-hidden="true"
              className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
            />
          )}
          <div className="shrink-0 border-b border-kumo-hairline px-4 pt-3 pb-3">
            <Drawer.Title className="font-display text-display-sm font-semibold text-kumo-strong">
              Automation blueprints
            </Drawer.Title>
            <Drawer.Description className="mt-0.5 text-sm text-kumo-subtle">
              Pick a starter flow to create an editable draft in your
              organization.
            </Drawer.Description>
          </div>

          <div className="shrink-0">
            <BlueprintPickerSelect
              disabled={busy}
              onSelect={onSelect}
              selectRef={selectFocusRef}
              selectedId={selected.id}
            />
          </div>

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
            {setupFields}
          </div>

          <div className="flex shrink-0 flex-col gap-2 border-t border-kumo-hairline bg-kumo-base px-4 pt-3 pb-sheet-bottom">
            <BusyButton
              busy={busy}
              busyLabel="Creating draft…"
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
              disabled={blockedByMissingResource && !busy}
              form={formId}
              type="submit"
              variant="primary"
            >
              Create draft
            </BusyButton>
            <Drawer.Close
              disabled={busy}
              render={
                <Button
                  className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
                  variant="secondary"
                />
              }
            >
              Cancel
            </Drawer.Close>
          </div>
        </Drawer.Popup>
      </Drawer.Viewport>
    </Drawer.Portal>
  </Drawer.Root>
);

interface AutomationBlueprintsDialogProps {
  readonly connections: readonly ProviderConnection[];
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly lists: readonly List[];
  readonly onCreated: (automation: {
    readonly id: AutomationSummary["id"];
    readonly name: string;
  }) => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly tags: readonly Tag[];
}

/**
 * Split-pane Automation blueprints browser (`Dialog.Root` on desktop,
 * `Drawer.Root` bottom sheet on phones). Lets users inspect starter flows
 * rendered in Mailquilt's flowchart grammar and create an editable draft in
 * one step.
 */
export const AutomationBlueprintsDialog = ({
  connections,
  finalFocus,
  lists,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
  tags,
}: AutomationBlueprintsDialogProps) => {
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
  const [nameError, setNameError] = useState<string | undefined>();
  const [eventError, setEventError] = useState<string | undefined>();

  const railFocusRef = useRef<HTMLButtonElement | null>(null);
  const selectFocusRef = useRef<HTMLSelectElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const eventInputRef = useRef<HTMLInputElement | null>(null);

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const isWideDesktop = useSyncExternalStore(
    subscribeToWideDesktop,
    isWideDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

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
  const missingTag = selected.triggerKind === "tag_added" && tagsEmpty;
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
        listName: selectedList?.name,
        organizationName: organization.name,
        tagName: selectedTag?.name,
        targetTagName: selectedTargetTag?.name,
      }),
    [
      eventName,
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

  const busy = create.isPending;

  const apiError = create.isError
    ? automationErrorMessage(
        create.error,
        "Mailquilt couldn’t create this draft. Check your connection, then try again."
      )
    : null;

  const handleExitComplete = () => {
    setOpenedOnDesktop(null);
    onExited?.();
  };

  const handleSelect = (nextId: AutomationBlueprintId) => {
    if (busy) {
      return;
    }

    const next = findAutomationBlueprint(nextId);
    setSelectedId(nextId);
    setName(next.name);
    setNameError(undefined);
    setEventError(undefined);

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

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (busy || blockedByMissingResource) {
      return;
    }

    const result = buildAutomationBlueprintDraft({
      blueprintId: selected.id,
      eventName,
      listId: resolvedListId,
      name,
      organizationName: organization.name,
      providerConnection: defaults.defaultProvider,
      tagId: resolvedTagId,
      targetTagId: resolvedTargetTagId,
    });

    if (!result.ok) {
      if (result.field === "name") {
        setNameError(result.error);
        nameInputRef.current?.focus();
        nameInputRef.current?.scrollIntoView({ block: "center" });
      } else {
        setEventError(result.error);
        eventInputRef.current?.focus();
        eventInputRef.current?.scrollIntoView({ block: "center" });
      }

      return;
    }

    setNameError(undefined);
    setEventError(undefined);

    create.mutate(result.draft, {
      onSuccess: (created) => {
        toasts.add({ title: `Created ${created.name}` });
        onCreated({ id: created.id, name: created.name });
      },
    });
  };

  const handleOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    if (
      !nextOpen &&
      details.reason === "escape-key" &&
      details.event?.defaultPrevented === true
    ) {
      details.cancel();

      return;
    }

    if (!nextOpen && busy && DISMISSALS_HELD_WHILE_BUSY.has(details.reason)) {
      details.cancel();

      return;
    }

    onOpenChange(nextOpen);
  };

  const missingBanner = (
    <BlueprintMissingBanner
      missingList={missingList}
      missingTag={missingTag}
      onNavigate={handleNavigateToResource}
    />
  );

  const setupFields = (
    <BlueprintSetupFields
      apiError={apiError}
      busy={busy}
      defaultProvider={defaults.defaultProvider}
      eventError={eventError}
      eventInputRef={eventInputRef}
      eventName={eventName}
      formId={formId}
      listId={resolvedListId}
      listOptions={listOptions}
      listsEmpty={listsEmpty}
      name={name}
      nameError={nameError}
      nameInputRef={nameInputRef}
      onEventNameChange={(value) => {
        setEventName(value);

        if (eventError !== undefined) {
          setEventError(undefined);
        }
      }}
      onListChange={setListId}
      onNameChange={(value) => {
        setName(value);

        if (nameError !== undefined) {
          setNameError(undefined);
        }
      }}
      onSubmit={handleSubmit}
      onTagChange={setTagId}
      onTargetTagChange={setTargetTagId}
      tagId={resolvedTagId}
      tagOptions={tagOptions}
      tagsEmpty={tagsEmpty}
      targetTagId={resolvedTargetTagId}
      triggerKind={selected.triggerKind}
    />
  );

  const stepCountLabel =
    selected.stepCount === 1 ? "1 step" : `${selected.stepCount} steps`;

  if (isDesktop) {
    return (
      <BlueprintDesktopShell
        blockedByMissingResource={blockedByMissingResource}
        busy={busy}
        description={description}
        finalFocus={finalFocus}
        formId={formId}
        isWideDesktop={isWideDesktop}
        missingBanner={missingBanner}
        missingKey={`${missingList}:${missingTag}`}
        onExitComplete={handleExitComplete}
        onOpenChange={handleOpenChange}
        onSelect={handleSelect}
        open={open}
        preview={preview}
        railFocusRef={railFocusRef}
        selected={selected}
        selectFocusRef={selectFocusRef}
        setupFields={setupFields}
        stepCountLabel={stepCountLabel}
      />
    );
  }

  return (
    <BlueprintPhoneDrawer
      blockedByMissingResource={blockedByMissingResource}
      busy={busy}
      finalFocus={finalFocus}
      formId={formId}
      missingBanner={missingBanner}
      onExitComplete={handleExitComplete}
      onOpenChange={handleOpenChange}
      onSelect={handleSelect}
      open={open}
      preview={preview}
      selected={selected}
      selectFocusRef={selectFocusRef}
      setupFields={setupFields}
      stepCountLabel={stepCountLabel}
    />
  );
};
