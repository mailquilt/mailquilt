/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: responsive CSS Grid tables use explicit table/rowgroup/row/columnheader/cell ARIA roles so mobile restacking preserves table semantics in Safari. */
import {
  Banner,
  Button,
  Checkbox,
  DropdownMenu,
  Input,
  LinkButton,
} from "@cloudflare/kumo";
import {
  AutomationDraftSchema,
  EventName,
  hasRole,
  ListIdSchema,
  TagIdSchema,
} from "@repo/domain";
import type {
  AutomationSummary,
  AutomationTrigger,
  ContactField,
  List,
  Organization,
  ProviderConnection,
  Tag,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { Option, Predicate, Result, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  useContactFields,
  useLists,
  useTags,
} from "../audience/audience-api.ts";
import { formatCount, formatDay } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
  ArchiveIcon,
  CopySimpleIcon,
  DotsThreeIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  WarningCircleIcon,
  WarningIcon,
  XIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { TablePage } from "../layout/table-page.tsx";
import { TableRegion, Toolbar } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { CloneToOrganizationDialog } from "../organizations/clone-to-organization-dialog.tsx";
import type { CloneTargetItem } from "../organizations/clone-to-organization-dialog.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { AutomationBlueprintsDialog } from "./automation-blueprints-dialog.tsx";
import { TRIGGER_KIND_LABELS } from "./automation-dag.ts";
import type { TriggerKind } from "./automation-dag.ts";
import { AutomationStatusLabel } from "./automation-status.tsx";
import type { AutomationStatus } from "./automation-status.tsx";
import {
  automationErrorMessage,
  useArchiveAutomation,
  useAutomations,
  useCreateAutomation,
  useDeleteAutomation,
  usePauseAutomation,
  useResumeAutomation,
} from "./automations-api.ts";
import {
  isValidHttpUrl,
  triggerUrlErrorMessage,
} from "./step-inspector/shared.tsx";

const decodeAutomationName = Schema.decodeUnknownResult(
  AutomationDraftSchema.fields.name
);

type StatusFilter = "all" | AutomationStatus;

const STATUS_FILTER_VALUES: readonly StatusFilter[] = [
  "all",
  "active",
  "paused",
  "draft",
  "archived",
];

const TRIGGER_KINDS: readonly TriggerKind[] = [
  "list_joined",
  "tag_added",
  "tag_removed",
  "field_changed",
  "event_recorded",
  "link_clicked",
  "email_opened",
];

const decodeEventName = Schema.decodeUnknownOption(EventName);
const decodeListId = Schema.decodeUnknownOption(ListIdSchema);
const decodeTagId = Schema.decodeUnknownOption(TagIdSchema);

const INPUT_CLASS =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const isStatusFilter = (value: string): value is StatusFilter =>
  value === "all" ||
  value === "active" ||
  value === "paused" ||
  value === "draft" ||
  value === "archived";

const formatFailedResources = (labels: readonly string[]) => {
  if (labels.length === 1) {
    return labels[0] ?? "";
  }

  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]}`;
  }

  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
};

const isTriggerKind = (value: string): value is TriggerKind =>
  TRIGGER_KINDS.some((candidate) => candidate === value);

const toSelectRecord = (entries: readonly (readonly [string, string])[]) =>
  Object.fromEntries(entries);

const buildStarterTrigger = ({
  eventName,
  excludeMachineOpens,
  fieldKey,
  linkUrl,
  listId,
  tagId,
  triggerKind,
}: {
  readonly eventName: string;
  readonly excludeMachineOpens: boolean;
  readonly fieldKey: string;
  readonly linkUrl: string;
  readonly listId: string;
  readonly tagId: string;
  readonly triggerKind: TriggerKind;
}) => {
  if (triggerKind === "list_joined") {
    const parsed = decodeListId(listId);

    if (Option.isNone(parsed)) {
      return {
        error: "Choose a list for this trigger, or pick another trigger type.",
        ok: false as const,
      };
    }

    return {
      ok: true as const,
      trigger: {
        kind: "list_joined",
        listId: parsed.value,
        reEntry: "once",
      } satisfies AutomationTrigger,
    };
  }

  if (triggerKind === "tag_added" || triggerKind === "tag_removed") {
    const parsed = decodeTagId(tagId);

    if (Option.isNone(parsed)) {
      return {
        error: "Choose a tag for this trigger, or pick another trigger type.",
        ok: false as const,
      };
    }

    return {
      ok: true as const,
      trigger: {
        kind: triggerKind,
        reEntry: "once",
        tagId: parsed.value,
      } satisfies AutomationTrigger,
    };
  }

  if (triggerKind === "field_changed") {
    if (fieldKey.trim() === "") {
      return {
        error:
          "Choose a contact field for this trigger, or pick another trigger type.",
        ok: false as const,
      };
    }

    return {
      ok: true as const,
      trigger: {
        fieldKey,
        kind: "field_changed",
        reEntry: "once",
        value: null,
      } satisfies AutomationTrigger,
    };
  }

  if (triggerKind === "event_recorded") {
    const parsed = decodeEventName(eventName);

    if (Option.isNone(parsed)) {
      return {
        error:
          "Enter an event name using lowercase letters, numbers, dots, underscores, or hyphens.",
        ok: false as const,
      };
    }

    return {
      ok: true as const,
      trigger: {
        eventName: parsed.value,
        kind: "event_recorded",
        reEntry: "once",
      } satisfies AutomationTrigger,
    };
  }

  if (triggerKind === "link_clicked") {
    const trimmedUrl = linkUrl.trim();

    if (trimmedUrl !== "" && !isValidHttpUrl(trimmedUrl)) {
      return {
        error: triggerUrlErrorMessage(trimmedUrl),
        ok: false as const,
      };
    }

    return {
      ok: true as const,
      trigger: {
        kind: "link_clicked",
        reEntry: "once",
        url: trimmedUrl === "" ? null : trimmedUrl,
      } satisfies AutomationTrigger,
    };
  }

  return {
    ok: true as const,
    trigger: {
      excludeMachineOpens,
      kind: "email_opened",
      reEntry: "once",
    } satisfies AutomationTrigger,
  };
};

const StarterSearchableField = ({
  emptyListMessage,
  emptySearchMessage,
  itemPlural,
  itemSingular,
  label,
  onSelect,
  options,
  placeholder,
  searchPlaceholder,
  targetError,
  targetErrorId,
  value,
}: {
  readonly emptyListMessage: string;
  readonly emptySearchMessage: string;
  readonly itemPlural: string;
  readonly itemSingular: string;
  readonly label: string;
  readonly onSelect: (selected: string) => void;
  readonly options: readonly SearchablePickerOption[];
  readonly placeholder: string;
  readonly searchPlaceholder: string;
  readonly targetError: string | undefined;
  readonly targetErrorId: string;
  readonly value: string;
}) => {
  const labelId = useId();

  if (options.length === 0) {
    return <p className="text-sm text-kumo-subtle">{emptyListMessage}</p>;
  }

  const selected = options.find((item) => item.id === value);

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-base font-medium text-kumo-strong" id={labelId}>
        {label}
      </span>
      <SearchablePicker
        aria-describedby={targetError === undefined ? undefined : targetErrorId}
        aria-labelledby={labelId}
        emptyMessage={emptySearchMessage}
        invalid={targetError !== undefined}
        itemPlural={itemPlural}
        itemSingular={itemSingular}
        label={label}
        mode="single"
        onSelect={onSelect}
        options={options}
        searchPlaceholder={searchPlaceholder}
        triggerClassName="w-full max-sm:h-11 pointer-coarse:h-11"
        triggerDataEmpty={selected === undefined}
        triggerValue={selected?.label ?? placeholder}
        value={value}
      />
    </div>
  );
};

const StarterTriggerTargetField = ({
  eventName,
  excludeMachineOpens,
  fieldKey,
  fields,
  fieldsFailed,
  linkUrl,
  listId,
  lists,
  listsFailed,
  onEventNameChange,
  onExcludeMachineOpensChange,
  onFieldKeyChange,
  onLinkUrlChange,
  onListIdChange,
  onTagIdChange,
  tagId,
  tags,
  tagsFailed,
  targetError,
  targetErrorId,
  triggerKind,
}: {
  readonly eventName: string;
  readonly excludeMachineOpens: boolean;
  readonly fieldKey: string;
  readonly fields: readonly ContactField[];
  readonly fieldsFailed: boolean;
  readonly linkUrl: string;
  readonly listId: string;
  readonly lists: readonly List[];
  readonly listsFailed: boolean;
  readonly onEventNameChange: (value: string) => void;
  readonly onExcludeMachineOpensChange: (value: boolean) => void;
  readonly onFieldKeyChange: (value: string) => void;
  readonly onLinkUrlChange: (value: string) => void;
  readonly onListIdChange: (value: string) => void;
  readonly onTagIdChange: (value: string) => void;
  readonly tagId: string;
  readonly tags: readonly Tag[];
  readonly tagsFailed: boolean;
  readonly targetError: string | undefined;
  readonly targetErrorId: string;
  readonly triggerKind: TriggerKind;
}) => {
  const tSending = useT("sending");
  const eventInputId = useId();
  const eventLabelId = useId();
  const urlInputId = useId();
  const urlLabelId = useId();

  const listOptions = useMemo<readonly SearchablePickerOption[]>(
    () => lists.map((item) => ({ id: item.id, label: item.name })),
    [lists]
  );

  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () => tags.map((item) => ({ id: item.id, label: item.name })),
    [tags]
  );

  const fieldItems = useMemo(
    () => toSelectRecord(fields.map((item) => [item.key, item.name] as const)),
    [fields]
  );

  if (triggerKind === "list_joined") {
    return (
      <StarterSearchableField
        emptyListMessage={
          listsFailed
            ? "Lists didn’t load. Retry from the Automations page or choose another trigger type."
            : "No lists yet. Create a list first or choose another trigger type."
        }
        emptySearchMessage={tSending("automationsBlueprintsNoListsMatch")}
        itemPlural="lists"
        itemSingular="list"
        label={tSending("automationsFieldList")}
        onSelect={onListIdChange}
        options={listOptions}
        placeholder={tSending("automationsBlueprintsChooseList")}
        searchPlaceholder={tSending(
          "automationsBlueprintsFilterListsPlaceholder"
        )}
        targetError={targetError}
        targetErrorId={targetErrorId}
        value={listId}
      />
    );
  }

  if (triggerKind === "tag_added" || triggerKind === "tag_removed") {
    return (
      <StarterSearchableField
        emptyListMessage={
          tagsFailed
            ? "Tags didn’t load. Retry from the Automations page or choose another trigger type."
            : "No tags yet. Create a tag first or choose another trigger type."
        }
        emptySearchMessage={tSending("automationsBlueprintsNoTagsMatch")}
        itemPlural="tags"
        itemSingular="tag"
        label={tSending("automationsFieldTag")}
        onSelect={onTagIdChange}
        options={tagOptions}
        placeholder={tSending("automationsBlueprintsChooseTag")}
        searchPlaceholder={tSending(
          "automationsBlueprintsFilterTagsPlaceholder"
        )}
        targetError={targetError}
        targetErrorId={targetErrorId}
        value={tagId}
      />
    );
  }

  if (triggerKind === "field_changed") {
    if (fields.length === 0) {
      return (
        <p className="text-sm text-kumo-subtle">
          {fieldsFailed
            ? "Contact fields didn’t load. Retry from the Automations page or choose another trigger type."
            : "No custom fields yet. Create a custom field first or choose another trigger type."}
        </p>
      );
    }

    return (
      <LabeledSelect
        className="w-full"
        items={fieldItems}
        label={tSending("automationsFieldContactField")}
        onValueChange={(value) => {
          if (Predicate.isString(value)) {
            onFieldKeyChange(value);
          }
        }}
        value={fieldKey}
      >
        {fields.map((item) => (
          <LabeledSelect.Option key={item.id} value={item.key}>
            {item.name}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>
    );
  }

  if (triggerKind === "event_recorded") {
    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={eventInputId}
          id={eventLabelId}
        >
          {tSending("automationsFieldEventName")}
        </label>
        <Input
          aria-describedby={
            targetError === undefined ? undefined : targetErrorId
          }
          aria-invalid={targetError !== undefined || undefined}
          aria-labelledby={eventLabelId}
          className={`${INPUT_CLASS} font-mono ${targetError === undefined ? "" : "!ring-kumo-danger"}`}
          id={eventInputId}
          onChange={(event) => onEventNameChange(event.target.value)}
          placeholder="signed_up"
          spellCheck={false}
          value={eventName}
        />
      </div>
    );
  }

  if (triggerKind === "link_clicked") {
    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={urlInputId}
          id={urlLabelId}
        >
          {tSending("automationsFieldLinkUrlOptional")}
        </label>
        <Input
          aria-describedby={
            targetError === undefined ? undefined : targetErrorId
          }
          aria-invalid={targetError !== undefined || undefined}
          aria-labelledby={urlLabelId}
          className={`${INPUT_CLASS} ${targetError === undefined ? "" : "!ring-kumo-danger"}`}
          id={urlInputId}
          onChange={(event) => onLinkUrlChange(event.target.value)}
          placeholder="https://example.com/pricing"
          type="url"
          value={linkUrl}
        />
        <p className="text-xs text-kumo-subtle">
          Leave blank to start on any tracked link click.
        </p>
      </div>
    );
  }

  return (
    <div
      className="flex items-start gap-2.5 rounded-lg border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2.5 text-sm text-(--mq-warning-text)"
      role="note"
    >
      <span className="flex h-lh shrink-0 items-center">
        <WarningIcon aria-hidden="true" className="size-4" />
      </span>
      <div className="flex flex-col gap-2">
        <p className="font-medium">Apple Mail opens emails automatically</p>
        <p className="text-xs leading-relaxed">
          Apple Mail Privacy Protection loads tracking pixels automatically. Use
          a link click trigger when you need a reliable signal.
        </p>
        <Checkbox
          checked={excludeMachineOpens}
          label="Opened, excluding automatic opens (default)"
          onCheckedChange={(checked) =>
            onExcludeMachineOpensChange(checked === true)
          }
        />
      </div>
    </div>
  );
};

const NewAutomationNameField = ({
  name,
  nameError,
  nameErrorId,
  nameId,
  nameLabelId,
  nameRef,
  onChange,
}: {
  readonly name: string;
  readonly nameError: string | undefined;
  readonly nameErrorId: string;
  readonly nameId: string;
  readonly nameLabelId: string;
  readonly nameRef: React.RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
}) => {
  const tSending = useT("sending");

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-base font-medium text-kumo-strong"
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
        className={`${INPUT_CLASS} ${nameError === undefined ? "" : "!ring-kumo-danger"}`}
        id={nameId}
        onChange={(event) => onChange(event.target.value)}
        placeholder="New contact welcome"
        ref={nameRef}
        value={name}
      />
      {nameError === undefined ? null : (
        <p className="text-sm text-kumo-danger" id={nameErrorId} role="alert">
          {nameError}
        </p>
      )}
    </div>
  );
};

const resolveTriggerSelection = ({
  fieldKey,
  fields,
  listId,
  lists,
  tagId,
  tags,
}: {
  readonly fieldKey: string;
  readonly fields: readonly ContactField[];
  readonly listId: string;
  readonly lists: readonly List[];
  readonly tagId: string;
  readonly tags: readonly Tag[];
}) => ({
  fieldKey: fields.some((item) => item.key === fieldKey)
    ? fieldKey
    : (fields.at(0)?.key ?? ""),
  listId: lists.some((item) => item.id === listId)
    ? listId
    : (lists.at(0)?.id ?? ""),
  tagId: tags.some((item) => item.id === tagId)
    ? tagId
    : (tags.at(0)?.id ?? ""),
});

const NewAutomationDialog = ({
  connections,
  fields,
  fieldsFailed = false,
  finalFocus,
  initialEventName,
  lists,
  listsFailed = false,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
  tags,
  tagsFailed = false,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly fields: readonly ContactField[];
  readonly fieldsFailed?: boolean;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly initialEventName?: string;
  readonly lists: readonly List[];
  readonly listsFailed?: boolean;
  readonly onCreated: (automationId: AutomationSummary["id"]) => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly tags: readonly Tag[];
  readonly tagsFailed?: boolean;
}) => {
  const tSending = useT("sending");
  const create = useCreateAutomation(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameId = useId();
  const nameLabelId = useId();
  const nameErrorId = useId();
  const targetErrorId = useId();
  const nameRef = useRef<HTMLInputElement>(null);

  const defaultTriggerKind: TriggerKind =
    initialEventName !== undefined || lists.length === 0
      ? "event_recorded"
      : "list_joined";

  const [name, setName] = useState("");

  const [triggerKind, setTriggerKind] =
    useState<TriggerKind>(defaultTriggerKind);

  const [listId, setListId] = useState<string>(lists.at(0)?.id ?? "");
  const [tagId, setTagId] = useState<string>(tags.at(0)?.id ?? "");
  const [fieldKey, setFieldKey] = useState<string>(fields.at(0)?.key ?? "");
  const [eventName, setEventName] = useState(initialEventName ?? "signed_up");
  const [linkUrl, setLinkUrl] = useState("");
  const [excludeMachineOpens, setExcludeMachineOpens] = useState(true);
  const [nameError, setNameError] = useState<string | undefined>();
  const [targetError, setTargetError] = useState<string | undefined>();
  const [prevOpen, setPrevOpen] = useState(open);

  if (prevOpen !== open) {
    setPrevOpen(open);

    if (open) {
      setTriggerKind(defaultTriggerKind);
      setEventName(initialEventName ?? "signed_up");
      setNameError(undefined);
      setTargetError(undefined);
    }
  }

  const {
    fieldKey: resolvedFieldKey,
    listId: resolvedListId,
    tagId: resolvedTagId,
  } = resolveTriggerSelection({
    fieldKey,
    fields,
    listId,
    lists,
    tagId,
    tags,
  });

  const defaultConnection =
    connections.find((item) => item.defaultForCampaigns) ?? connections.at(0);

  const handleCreateSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (create.isPending) {
      return;
    }

    const parsedName = decodeAutomationName(name);

    if (Result.isFailure(parsedName)) {
      setNameError(
        parsedName.failure.message.split("\n")[0] ?? "Enter an automation name."
      );
      nameRef.current?.focus();

      return;
    }

    const trimmedName = parsedName.success;

    const triggerResult = buildStarterTrigger({
      eventName,
      excludeMachineOpens,
      fieldKey: resolvedFieldKey,
      linkUrl,
      listId: resolvedListId,
      tagId: resolvedTagId,
      triggerKind,
    });

    if (!triggerResult.ok) {
      setTargetError(triggerResult.error);

      return;
    }

    create.mutate(
      {
        definition: {
          entryStepId: null,
          steps: [],
          trigger: triggerResult.trigger,
        },
        name: trimmedName,
        providerConnectionId: defaultConnection?.id ?? null,
      },
      {
        onSuccess: (created) => {
          toasts.add({ title: `Created ${created.name}` });
          onCreated(created.id);
        },
      }
    );
  };

  return (
    <ActionDialog
      actionLabel={tSending("automationsActionCreateAutomation")}
      busy={create.isPending}
      description={tSending("automationsNewDialogDescription")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={tSending("automationsNewDialogTitle")}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleCreateSubmit}
      >
        <NewAutomationNameField
          name={name}
          nameError={nameError}
          nameErrorId={nameErrorId}
          nameId={nameId}
          nameLabelId={nameLabelId}
          nameRef={nameRef}
          onChange={(value) => {
            setName(value);

            if (nameError !== undefined) {
              setNameError(undefined);
            }
          }}
        />

        <LabeledSelect
          className="w-full"
          items={TRIGGER_KIND_LABELS}
          label={tSending("automationsFieldStarterTrigger")}
          onValueChange={(value) => {
            if (Predicate.isString(value) && isTriggerKind(value)) {
              setTriggerKind(value);
              setTargetError(undefined);
            }
          }}
          value={triggerKind}
        >
          {TRIGGER_KINDS.map((kind) => (
            <LabeledSelect.Option key={kind} value={kind}>
              {TRIGGER_KIND_LABELS[kind]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>

        <StarterTriggerTargetField
          eventName={eventName}
          excludeMachineOpens={excludeMachineOpens}
          fieldKey={resolvedFieldKey}
          fields={fields}
          fieldsFailed={fieldsFailed}
          linkUrl={linkUrl}
          listId={resolvedListId}
          lists={lists}
          listsFailed={listsFailed}
          onEventNameChange={(value) => {
            setEventName(value);
            setTargetError(undefined);
          }}
          onExcludeMachineOpensChange={setExcludeMachineOpens}
          onFieldKeyChange={(value) => {
            setFieldKey(value);
            setTargetError(undefined);
          }}
          onLinkUrlChange={(value) => {
            setLinkUrl(value);
            setTargetError(undefined);
          }}
          onListIdChange={(value) => {
            setListId(value);
            setTargetError(undefined);
          }}
          onTagIdChange={(value) => {
            setTagId(value);
            setTargetError(undefined);
          }}
          tagId={resolvedTagId}
          tags={tags}
          tagsFailed={tagsFailed}
          targetError={targetError}
          targetErrorId={targetErrorId}
          triggerKind={triggerKind}
        />

        {targetError === undefined ? null : (
          <p
            className="text-sm text-kumo-danger"
            id={targetErrorId}
            role="alert"
          >
            {targetError}
          </p>
        )}

        {create.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={automationErrorMessage(
              create.error,
              "Mailquilt couldn’t create this automation. Check your connection, then try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const ArchiveIndexDialog = ({
  automation,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly automation: AutomationSummary | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const tSending = useT("sending");
  const archive = useArchiveAutomation(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel={tSending("automationsActionArchiveAutomation")}
      busy={archive.isPending}
      description={
        automation === null
          ? ""
          : `Archiving stops new contacts from entering “${automation.name}” and exits any waiting runs. Completed run history stays available, and the flow becomes read-only.`
      }
      destructive
      dismissLabel={tSending("automationsActionKeepAutomation")}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={tSending("automationsArchiveDialogTitle")}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (automation === null || archive.isPending) {
            return;
          }

          archive.mutate(automation.id, {
            onSuccess: () => {
              toasts.add({ title: `Archived ${automation.name}` });
              onOpenChange(false);
            },
          });
        }}
      >
        {archive.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={automationErrorMessage(
              archive.error,
              "Mailquilt couldn’t archive this automation. Try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const DeleteIndexDialog = ({
  automation,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly automation: AutomationSummary | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const tSending = useT("sending");
  const remove = useDeleteAutomation(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel={tSending("automationsActionDeleteDraft")}
      busy={remove.isPending}
      description={
        automation === null
          ? ""
          : `Delete draft “${automation.name}” permanently? This cannot be undone.`
      }
      destructive
      dismissLabel={tSending("automationsActionKeepAutomation")}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={tSending("automationsDeleteDialogTitle")}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (automation === null || remove.isPending) {
            return;
          }

          remove.mutate(automation.id, {
            onSuccess: () => {
              toasts.add({ title: `Deleted ${automation.name}` });
              onOpenChange(false);
            },
          });
        }}
      >
        {remove.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={automationErrorMessage(
              remove.error,
              "Mailquilt couldn’t delete this draft. Try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const AutomationRow = ({
  automation,
  isRowBusy,
  onArchive,
  onClone,
  onDelete,
  onPause,
  onResume,
}: {
  readonly automation: AutomationSummary;
  readonly isRowBusy: boolean;
  readonly onArchive: (
    item: AutomationSummary,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onClone?: (
    item: AutomationSummary,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onDelete: (
    item: AutomationSummary,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onPause: (item: AutomationSummary) => void;
  readonly onResume: (item: AutomationSummary) => void;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const isArchived = automation.status === "archived";
  const isDraft = automation.status === "draft";

  const versionLabel =
    automation.publishedVersionNumber === null
      ? null
      : `v${automation.publishedVersionNumber}`;

  const triggerLabel = TRIGGER_KIND_LABELS[automation.triggerKind];
  const updatedLabel = formatDay(automation.updatedAt);

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1.5 border-b border-kumo-hairline px-4 py-3.5 last:border-b-0 hover:bg-kumo-elevated sm:grid-cols-[minmax(0,1.4fr)_8.5rem_minmax(0,1fr)_6.5rem_4.25rem] sm:gap-4"
      role="row"
    >
      <div className="min-w-0" role="cell">
        <div className="flex items-baseline gap-1.5">
          <Link
            className="truncate font-medium text-kumo-strong hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            params={{ automationId: automation.id }}
            title={automation.name}
            to="/automations/$automationId"
          >
            {automation.name}
          </Link>
          {versionLabel === null ? null : (
            <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
              {versionLabel}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-kumo-subtle sm:hidden">
          {triggerLabel}. Updated {updatedLabel}.
        </p>
      </div>

      <div
        className="flex items-center justify-end sm:justify-start"
        role="cell"
      >
        <AutomationStatusLabel status={automation.status} />
      </div>

      <div
        className="hidden min-w-0 truncate text-sm text-kumo-default sm:block"
        role="cell"
      >
        {triggerLabel}
      </div>

      <div
        className="hidden text-right text-sm text-kumo-subtle tabular-nums sm:block"
        role="cell"
      >
        {updatedLabel}
      </div>

      <div className="flex items-center justify-end" role="cell">
        {isArchived ? (
          <LinkButton
            className="justify-center px-2.5"
            href={`/automations/${automation.id}`}
            variant="secondary"
          >
            {tSending("automationsActionView")}
          </LinkButton>
        ) : (
          <DropdownMenu>
            <DropdownMenu.Trigger
              aria-busy={isRowBusy || undefined}
              className="mq-press inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
              ref={menuButtonRef}
              render={
                <button
                  aria-label={tSending("automationsActionMoreFor", {
                    name: automation.name,
                  })}
                  type="button"
                />
              }
            >
              <DotsThreeIcon
                aria-hidden="true"
                className="size-5"
                weight="bold"
              />
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
              <DropdownMenu.Item
                href={`/automations/${automation.id}`}
                icon={PencilSimpleIcon}
              >
                {tCommon("edit")}
              </DropdownMenu.Item>

              {automation.status === "active" ? (
                <DropdownMenu.Item
                  disabled={isRowBusy}
                  icon={PauseIcon}
                  onClick={() => onPause(automation)}
                >
                  {tSending("automationsActionPause")}
                </DropdownMenu.Item>
              ) : null}

              {automation.status === "paused" ? (
                <DropdownMenu.Item
                  disabled={isRowBusy}
                  icon={PlayIcon}
                  onClick={() => onResume(automation)}
                >
                  {tSending("automationsActionResume")}
                </DropdownMenu.Item>
              ) : null}

              {onClone === undefined ? null : (
                <DropdownMenu.Item
                  disabled={isRowBusy}
                  icon={CopySimpleIcon}
                  onClick={() => onClone(automation, menuButtonRef.current)}
                >
                  {tSending("automationsActionCloneToOrg")}
                </DropdownMenu.Item>
              )}

              <DropdownMenu.Separator />

              {isDraft ? (
                <DropdownMenu.Item
                  disabled={isRowBusy}
                  icon={TrashIcon}
                  onClick={() => onDelete(automation, menuButtonRef.current)}
                  variant="danger"
                >
                  {tSending("automationsActionDeleteDraft")}
                </DropdownMenu.Item>
              ) : (
                <DropdownMenu.Item
                  disabled={isRowBusy}
                  icon={ArchiveIcon}
                  onClick={() => onArchive(automation, menuButtonRef.current)}
                  variant="danger"
                >
                  {tSending("automationsActionArchive")}
                </DropdownMenu.Item>
              )}
            </DropdownMenu.Content>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
};

const runRowMutation = async ({
  action,
  clearBusy,
  fallbackError,
  onError,
  onSuccess,
}: {
  readonly action: () => Promise<void>;
  readonly clearBusy: () => void;
  readonly fallbackError: string;
  readonly onError: (message: string) => void;
  readonly onSuccess: () => void;
}) => {
  try {
    await action();
    onSuccess();
  } catch (error) {
    onError(
      error instanceof Error
        ? automationErrorMessage(error, fallbackError)
        : fallbackError
    );
  } finally {
    clearBusy();
  }
};

/**
 * Automations index (`/automations`): lists the Organization's Automations with
 * status filters, search, creation dialog, and lifecycle row actions.
 */
export const AutomationsPage = ({
  initialEventName,
  openNew = false,
  organization,
}: {
  readonly initialEventName?: string;
  readonly openNew?: boolean;
  readonly organization: Organization;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const navigate = useNavigate();

  const statusTabs = useMemo(
    () => [
      { label: tSending("automationsFilterTabAll"), value: "all" as const },
      { label: tSending("automationsStatusActive"), value: "active" as const },
      { label: tSending("automationsStatusPaused"), value: "paused" as const },
      { label: tSending("automationsStatusDraft"), value: "draft" as const },
      {
        label: tSending("automationsStatusArchived"),
        value: "archived" as const,
      },
    ],
    [tSending]
  );

  const statusSelectItems = useMemo<Record<StatusFilter, string>>(
    () => ({
      active: tSending("automationsStatusActive"),
      all: tSending("automationsFilterAllStatuses"),
      archived: tSending("automationsStatusArchived"),
      draft: tSending("automationsStatusDraft"),
      paused: tSending("automationsStatusPaused"),
    }),
    [tSending]
  );

  const toasts = useConfirmationToast();

  const actionProblem = useProblemToast(
    `automation-row-action-${organization.id}`,
    organization.id
  );

  const automations = useAutomations(organization.id);
  const lists = useLists(organization.id);
  const tags = useTags(organization.id);
  const fields = useContactFields(organization.id);
  const connections = useProviderConnections(organization.id);

  const pause = usePauseAutomation(organization.id);
  const resume = useResumeAutomation(organization.id);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchText, setSearchText] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [busyActionIds, setBusyActionIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const busyActionIdsRef = useRef<Set<string>>(new Set());
  const [prefillEvent, setPrefillEvent] = useState(initialEventName);

  const createDialog = useDialog();
  const createTriggerRef = useRef<HTMLButtonElement>(null);
  const openedForEventRef = useRef<string | undefined>(undefined);
  const openedForNewRef = useRef(false);

  const blueprintsDialog = useDialog();
  const browseBlueprintsRef = useRef<HTMLButtonElement>(null);

  const archiveDialog = useDialog();

  const [archiveTarget, setArchiveTarget] = useState<AutomationSummary | null>(
    null
  );

  const archiveTriggerRef = useRef<HTMLElement | null>(null);

  const deleteDialog = useDialog();

  const [deleteTarget, setDeleteTarget] = useState<AutomationSummary | null>(
    null
  );

  const deleteTriggerRef = useRef<HTMLElement | null>(null);

  const cloneDialog = useDialog();
  const [cloneItem, setCloneItem] = useState<CloneTargetItem | null>(null);
  const cloneTriggerRef = useRef<HTMLElement | null>(null);
  const canClone = hasRole(organization.role, "admin");

  const automationsData = automations.data;

  const filtered = useMemo(() => {
    const items = automationsData ?? [];
    const query = searchText.trim().toLowerCase();

    return items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }

      if (query !== "") {
        const triggerLabel =
          TRIGGER_KIND_LABELS[item.triggerKind].toLowerCase();

        return (
          item.name.toLowerCase().includes(query) ||
          triggerLabel.includes(query)
        );
      }

      return true;
    });
  }, [automationsData, searchText, statusFilter]);

  const loading = [automations, lists, tags, fields, connections].some(
    loadingFirstTime
  );

  const failed = failedWithoutRealData(automations);
  const listsFailed = failedWithoutRealData(lists);
  const tagsFailed = failedWithoutRealData(tags);
  const fieldsFailed = failedWithoutRealData(fields);
  const connectionsFailed = failedWithoutRealData(connections);

  const failedSupporting = [
    ...(listsFailed ? [{ label: "lists", query: lists }] : []),
    ...(tagsFailed ? [{ label: "tags", query: tags }] : []),
    ...(fieldsFailed ? [{ label: "contact fields", query: fields }] : []),
    ...(connectionsFailed
      ? [{ label: "provider connections", query: connections }]
      : []),
  ];

  useEffect(() => {
    if (initialEventName === undefined) {
      openedForEventRef.current = undefined;

      return;
    }

    if (loading || failed || openedForEventRef.current === initialEventName) {
      return;
    }

    openedForEventRef.current = initialEventName;
    setPrefillEvent(initialEventName);
    createDialog.setOpen(true);
  }, [createDialog, failed, initialEventName, loading]);

  useEffect(() => {
    if (!openNew) {
      openedForNewRef.current = false;

      return;
    }

    if (loading || failed || openedForNewRef.current) {
      return;
    }

    openedForNewRef.current = true;
    createDialog.setOpen(true);
  }, [createDialog, failed, loading, openNew]);

  if (loading) {
    return <PageAreaLoading label={tSending("automationsLoadingLabel")} />;
  }

  const total = failed ? 0 : (automationsData?.length ?? 0);

  const markRowBusy = (id: string) => {
    if (busyActionIdsRef.current.has(id)) {
      return false;
    }

    busyActionIdsRef.current.add(id);
    setBusyActionIds(new Set(busyActionIdsRef.current));

    return true;
  };

  const clearRowBusy = (id: string) => {
    busyActionIdsRef.current.delete(id);
    setBusyActionIds(new Set(busyActionIdsRef.current));
  };

  const handlePause = (item: AutomationSummary) => {
    if (!markRowBusy(item.id)) {
      return;
    }

    actionProblem.clear();
    void runRowMutation({
      action: async () => {
        await pause.mutateAsync(item.id);
      },
      clearBusy: () => clearRowBusy(item.id),
      fallbackError: `Mailquilt couldn’t pause ${item.name}. Try again.`,
      onError: (message) => {
        actionProblem.show({ title: message });
      },
      onSuccess: () => {
        actionProblem.clear();
        toasts.add({ title: `Paused ${item.name}` });
      },
    });
  };

  const handleResume = (item: AutomationSummary) => {
    if (!markRowBusy(item.id)) {
      return;
    }

    actionProblem.clear();
    void runRowMutation({
      action: async () => {
        await resume.mutateAsync(item.id);
      },
      clearBusy: () => clearRowBusy(item.id),
      fallbackError: `Mailquilt couldn’t resume ${item.name}. Try again.`,
      onError: (message) => {
        actionProblem.show({ title: message });
      },
      onSuccess: () => {
        actionProblem.clear();
        toasts.add({ title: `Resumed ${item.name}` });
      },
    });
  };

  const handleOpenCreate = () => {
    setPrefillEvent(undefined);
    createDialog.setOpen(true);
  };

  const browseBlueprintsButton = (
    <Button
      onClick={() => blueprintsDialog.setOpen(true)}
      ref={browseBlueprintsRef}
      type="button"
      variant="secondary"
    >
      {tSending("automationsActionBrowseBlueprints")}
    </Button>
  );

  const newAutomationButton = (
    <Button
      icon={PlusIcon}
      onClick={handleOpenCreate}
      ref={createTriggerRef}
      type="button"
      variant="primary"
    >
      {tSending("automationsActionNew")}
    </Button>
  );

  const supportingFailureBanner =
    failedSupporting.length === 0 ? null : (
      <div className="mb-3">
        <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">
              Couldn’t load{" "}
              {formatFailedResources(
                failedSupporting.map(({ label }) => label)
              )}
              . Some trigger pickers and blueprints may be unavailable.
            </p>
            <BusyButton
              busy={failedSupporting.some(({ query }) => query.isFetching)}
              busyLabel={tSending("analyticsRetrying")}
              onClick={() => {
                for (const { query } of failedSupporting) {
                  void query.refetch();
                }
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              {tCommon("tryAgain")}
            </BusyButton>
          </div>
        </Banner>
      </div>
    );

  const body = () => {
    if (failed) {
      return (
        <TableRegion bordered label={tSending("automationsPageTitle")}>
          <LoadFailed
            onRetry={() => {
              void automations.refetch();

              for (const { query } of failedSupporting) {
                void query.refetch();
              }
            }}
            retrying={
              automations.isFetching ||
              failedSupporting.some(({ query }) => query.isFetching)
            }
            title={tSending("automationsLoadFailedTitle")}
          />
        </TableRegion>
      );
    }

    if (total === 0) {
      return (
        <>
          {supportingFailureBanner}
          <TableRegion bordered label={tSending("automationsPageTitle")}>
            <EmptyState
              actions={
                <>
                  {newAutomationButton}
                  {browseBlueprintsButton}
                </>
              }
              description={tSending("automationsEmptyDescription")}
              title={tSending("automationsEmptyTitle")}
            />
          </TableRegion>
        </>
      );
    }

    return (
      <>
        {supportingFailureBanner}

        <Toolbar>
          <search className="min-w-56 flex-1 max-sm:w-full sm:max-w-60">
            <div className="relative w-full">
              <MagnifyingGlassIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
              />
              <Input
                aria-label={tSending("automationsSearchPlaceholder")}
                className="h-9 w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
                onChange={(event) => setSearchText(event.target.value)}
                placeholder={tSending("automationsSearchPlaceholder")}
                ref={searchInputRef}
                type="search"
                value={searchText}
              />
              {searchText === "" ? null : (
                <button
                  aria-label={tSending("automationsClearSearchAria")}
                  className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  onClick={() => {
                    setSearchText("");
                    searchInputRef.current?.focus();
                  }}
                  type="button"
                >
                  <XIcon aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </div>
          </search>

          <div className="hidden sm:block">
            <div
              aria-label={tSending("automationsStatusFilterAria")}
              className="mq-auto-tabs h-9"
              role="tablist"
            >
              {statusTabs.map((tab, index) => (
                <button
                  aria-selected={statusFilter === tab.value}
                  className="mq-auto-tab h-full!"
                  key={tab.value}
                  onClick={() => setStatusFilter(tab.value)}
                  onKeyDown={(event) => {
                    let nextIndex = -1;

                    if (event.key === "ArrowRight") {
                      nextIndex = (index + 1) % STATUS_FILTER_VALUES.length;
                    } else if (event.key === "ArrowLeft") {
                      nextIndex =
                        (index - 1 + STATUS_FILTER_VALUES.length) %
                        STATUS_FILTER_VALUES.length;
                    } else if (event.key === "Home") {
                      nextIndex = 0;
                    } else if (event.key === "End") {
                      nextIndex = STATUS_FILTER_VALUES.length - 1;
                    } else {
                      return;
                    }

                    event.preventDefault();
                    const nextTab = statusTabs[nextIndex];

                    const tablist =
                      event.currentTarget.closest('[role="tablist"]');

                    const tabs = [
                      ...(tablist?.querySelectorAll<HTMLButtonElement>(
                        '[role="tab"]'
                      ) ?? []),
                    ];

                    if (nextTab !== undefined) {
                      setStatusFilter(nextTab.value);
                      tabs[nextIndex]?.focus();
                    }
                  }}
                  role="tab"
                  tabIndex={statusFilter === tab.value ? 0 : -1}
                  type="button"
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="w-full sm:hidden">
            <LabeledSelect
              aria-label={tSending("automationsFilterByStatusAria")}
              className="w-full"
              items={statusSelectItems}
              onValueChange={(value) => {
                if (Predicate.isString(value) && isStatusFilter(value)) {
                  setStatusFilter(value);
                }
              }}
              value={statusFilter}
            >
              {statusTabs.map((tab) => (
                <LabeledSelect.Option key={tab.value} value={tab.value}>
                  {statusSelectItems[tab.value]}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
        </Toolbar>

        <TableRegion
          bordered
          footer={
            <span className="text-sm text-kumo-subtle tabular-nums">
              {total === 1
                ? tSending("automationsFooterCountOne", {
                    shown: formatCount(filtered.length),
                    total: formatCount(total),
                  })
                : tSending("automationsFooterCountMany", {
                    shown: formatCount(filtered.length),
                    total: formatCount(total),
                  })}
            </span>
          }
          label={tSending("automationsPageTitle")}
        >
          {filtered.length === 0 ? (
            <EmptyState
              actions={
                <Button
                  onClick={() => {
                    setSearchText("");
                    setStatusFilter("all");
                    searchInputRef.current?.focus();
                  }}
                  type="button"
                  variant="secondary"
                >
                  {tSending("automationsActionClearFilters")}
                </Button>
              }
              description={tSending("automationsNoMatchesDescription")}
              title={tSending("automationsNoMatchesTitle")}
            />
          ) : (
            <div aria-label={tSending("automationsPageTitle")} role="table">
              <div
                className="hidden border-b border-kumo-hairline bg-kumo-elevated sm:block"
                role="rowgroup"
              >
                <div
                  className="grid grid-cols-[minmax(0,1.4fr)_8.5rem_minmax(0,1fr)_6.5rem_4.25rem] items-center gap-4 px-4 py-2.5 text-sm font-medium text-kumo-subtle"
                  role="row"
                >
                  <div role="columnheader">
                    {tSending("automationsColAutomation")}
                  </div>
                  <div role="columnheader">
                    {tSending("automationsColStatus")}
                  </div>
                  <div role="columnheader">
                    {tSending("automationsColTrigger")}
                  </div>
                  <div className="text-right" role="columnheader">
                    {tSending("automationsColUpdated")}
                  </div>
                  <div className="text-right" role="columnheader">
                    <span className="sr-only">
                      {tSending("automationsColActions")}
                    </span>
                  </div>
                </div>
              </div>
              <div role="rowgroup">
                {filtered.map((item) => (
                  <AutomationRow
                    automation={item}
                    isRowBusy={busyActionIds.has(item.id)}
                    key={item.id}
                    onArchive={(target, trigger) => {
                      archiveTriggerRef.current = trigger;
                      setArchiveTarget(target);
                      archiveDialog.setOpen(true);
                    }}
                    onClone={
                      canClone
                        ? (target, trigger) => {
                            cloneTriggerRef.current = trigger;
                            setCloneItem({
                              id: target.id,
                              kind: "automation",
                              name: target.name,
                              subtitle: `${TRIGGER_KIND_LABELS[target.triggerKind]} · ${statusSelectItems[target.status]}`,
                            });
                            cloneDialog.setOpen(true);
                          }
                        : undefined
                    }
                    onDelete={(target, trigger) => {
                      deleteTriggerRef.current = trigger;
                      setDeleteTarget(target);
                      deleteDialog.setOpen(true);
                    }}
                    onPause={handlePause}
                    onResume={handleResume}
                  />
                ))}
              </div>
            </div>
          )}
        </TableRegion>
      </>
    );
  };

  return (
    <>
      <TablePage
        actions={
          total === 0 ? undefined : (
            <>
              {browseBlueprintsButton}
              {newAutomationButton}
            </>
          )
        }
        description={tSending("automationsPageDescription")}
        title={tSending("automationsPageTitle")}
        titleDetail={total === 0 ? undefined : formatCount(total)}
      >
        {body()}
      </TablePage>

      <AutomationBlueprintsDialog
        connections={connections.data ?? []}
        finalFocus={browseBlueprintsRef}
        key={blueprintsDialog.key}
        lists={lists.data ?? []}
        listsFailed={listsFailed}
        onCreated={({ id }) => {
          blueprintsDialog.handleOpenChange(false);
          void navigate({
            params: { automationId: id },
            to: "/automations/$automationId",
          });
        }}
        onExited={blueprintsDialog.handleExited}
        onOpenChange={blueprintsDialog.handleOpenChange}
        open={blueprintsDialog.open}
        organization={organization}
        tags={tags.data ?? []}
        tagsFailed={tagsFailed}
      />

      <NewAutomationDialog
        connections={connections.data ?? []}
        fields={fields.data ?? []}
        fieldsFailed={fieldsFailed}
        finalFocus={createTriggerRef}
        initialEventName={prefillEvent}
        key={createDialog.key}
        lists={lists.data ?? []}
        listsFailed={listsFailed}
        onCreated={(automationId) => {
          createDialog.handleOpenChange(false);
          void navigate({
            params: { automationId },
            to: "/automations/$automationId",
          });
        }}
        onExited={() => {
          setPrefillEvent(undefined);
          createDialog.handleExited();
        }}
        onOpenChange={(nextOpen) => {
          createDialog.handleOpenChange(nextOpen);

          if (!nextOpen && (initialEventName !== undefined || openNew)) {
            void navigate({ replace: true, search: {}, to: "/automations" });
          }
        }}
        open={createDialog.open}
        organization={organization}
        tags={tags.data ?? []}
        tagsFailed={tagsFailed}
      />

      <ArchiveIndexDialog
        automation={archiveTarget}
        finalFocus={archiveTriggerRef}
        key={archiveDialog.key}
        onExited={() => {
          setArchiveTarget(null);
          archiveDialog.handleExited();
        }}
        onOpenChange={archiveDialog.handleOpenChange}
        open={archiveDialog.open}
        organization={organization}
      />

      <DeleteIndexDialog
        automation={deleteTarget}
        finalFocus={deleteTriggerRef}
        key={deleteDialog.key}
        onExited={() => {
          setDeleteTarget(null);
          deleteDialog.handleExited();
        }}
        onOpenChange={deleteDialog.handleOpenChange}
        open={deleteDialog.open}
        organization={organization}
      />

      <CloneToOrganizationDialog
        finalFocus={cloneTriggerRef}
        item={cloneItem}
        key={cloneDialog.key}
        onExited={() => {
          setCloneItem(null);
          cloneDialog.handleExited();
        }}
        onOpenChange={cloneDialog.handleOpenChange}
        open={cloneDialog.open}
        sourceOrganization={organization}
      />
    </>
  );
};
