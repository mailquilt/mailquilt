import { Button, Input, Switch } from "@cloudflare/kumo";
import type { BlocksDocument } from "@mailquilt/editor";
import {
  CampaignHtml,
  CampaignSubject,
  EventName,
  EventPropertyKey,
  ListIdSchema,
  MailAddress,
  SenderNameInput,
  TagIdSchema,
} from "@repo/domain";
import type {
  AutomationDefinition,
  AutomationSendStep,
  AutomationStep,
  AutomationTrigger,
  BranchComparisonOperator,
  ContactField,
  Organization,
  StepId,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { DateTime, Option, Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { LabeledSelect } from "../audience/labeled-select.tsx";
import {
  clockIn,
  dayIn,
  momentOf,
  typedTime,
  viewerZone,
  zonesOn,
} from "../campaigns/schedule-time.ts";
import {
  EyeIcon,
  PencilSimpleIcon,
  WarningIcon,
  XIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import {
  BRANCH_OPERATOR_LABELS,
  earlierSendStepsFor,
  sendingDomainStatusForEmail,
  STEP_KIND_LABELS,
  TRIGGER_KIND_LABELS,
} from "./automation-dag.ts";
import type {
  AutomationLookup,
  BranchConditionKind,
  ReEntryPolicy,
  TriggerKind,
} from "./automation-dag.ts";
import {
  SendStepEmailEditorDialog,
  SendStepPreviewDialog,
  SendStepTemplatePickerDialog,
} from "./send-email-dialogs.tsx";

export type InspectorTarget =
  | { readonly kind: "trigger" }
  | { readonly kind: "step"; readonly stepId: StepId };

const INPUT_CLASS =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const DEFAULT_PROVIDER_SENTINEL = "__org_default__";
const PLACEHOLDER_LIST_ID = ListIdSchema.make("lst_00000000000000000000000000");
const PLACEHOLDER_TAG_ID = TagIdSchema.make("tag_00000000000000000000000000");

const TRIGGER_KINDS: readonly TriggerKind[] = [
  "list_joined",
  "tag_added",
  "tag_removed",
  "field_changed",
  "event_recorded",
  "link_clicked",
  "email_opened",
];

const RE_ENTRY_OPTIONS: readonly {
  readonly description: string;
  readonly label: string;
  readonly value: ReEntryPolicy;
}[] = [
  {
    description: "Each contact can enter this automation once.",
    label: "Once",
    value: "once",
  },
  {
    description:
      "A contact can re-enter after their previous run completes or exits.",
    label: "When not active",
    value: "when_not_active",
  },
  {
    description:
      "Every trigger starts a new run, capped at 10 active runs per contact.",
    label: "Always (max 10 concurrent)",
    value: "always",
  },
];

const WAIT_UNITS = [
  { label: "Minutes", value: "minutes" },
  { label: "Hours", value: "hours" },
  { label: "Days", value: "days" },
] as const;

const WAIT_UNIT_ITEMS: Record<"days" | "hours" | "minutes", string> = {
  days: "Days",
  hours: "Hours",
  minutes: "Minutes",
};

const BRANCH_CONDITION_LABELS: Record<BranchConditionKind, string> = {
  clicked_step: "Clicked a link in an earlier email",
  event_property: "Event property matches",
  field_value: "Contact field matches",
  has_tag: "Contact has tag",
  opened_step: "Opened an earlier email",
};

const BRANCH_CONDITION_KINDS: readonly BranchConditionKind[] = [
  "clicked_step",
  "opened_step",
  "has_tag",
  "field_value",
  "event_property",
];

const BRANCH_OPERATORS: readonly BranchComparisonOperator[] = [
  "eq",
  "neq",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "is_set",
  "is_empty",
];

const TAG_ACTION_ITEMS: Record<"add_tag" | "remove_tag", string> = {
  add_tag: "Add tag",
  remove_tag: "Remove tag",
};

const BOOLEAN_VALUE_ITEMS = { false: "No", true: "Yes" } as const;

const decodeSubject = Schema.decodeUnknownOption(CampaignSubject);
const decodeMail = Schema.decodeUnknownOption(MailAddress);
const decodeEventName = Schema.decodeUnknownOption(EventName);
const decodePropertyKey = Schema.decodeUnknownOption(EventPropertyKey);
const decodeSenderName = Schema.decodeUnknownOption(SenderNameInput);
const HTTP_URL_PREFIX = /^https?:\/\//iu;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const isTriggerKind = (value: string): value is TriggerKind =>
  TRIGGER_KINDS.some((kind) => kind === value);

const isWaitUnit = (value: string): value is "days" | "hours" | "minutes" =>
  value === "minutes" || value === "hours" || value === "days";

const isBranchConditionKind = (value: string): value is BranchConditionKind =>
  BRANCH_CONDITION_KINDS.some((kind) => kind === value);

const isBranchOperator = (value: string): value is BranchComparisonOperator =>
  BRANCH_OPERATORS.some((op) => op === value);

const operatorNeedsValue = (operator: BranchComparisonOperator) =>
  operator !== "is_set" && operator !== "is_empty";

const toSelectRecord = (entries: readonly (readonly [string, string])[]) =>
  Object.fromEntries(entries);

const parseTypedFieldValue = (field: ContactField | undefined, raw: string) => {
  if (field === undefined || field.type === "text") {
    return { ok: true as const, value: raw };
  }

  const trimmed = raw.trim();

  if (field.type === "number") {
    const parsed = Number(trimmed);

    if (trimmed === "" || !Number.isFinite(parsed)) {
      return { error: "Enter a valid number.", ok: false as const };
    }

    return { ok: true as const, value: parsed };
  }

  if (field.type === "boolean") {
    if (trimmed === "true") {
      return { ok: true as const, value: true };
    }

    if (trimmed === "false") {
      return { ok: true as const, value: false };
    }

    return { error: "Choose Yes or No.", ok: false as const };
  }

  if (!ISO_DATE_PATTERN.test(trimmed)) {
    return { error: "Enter a date as YYYY-MM-DD.", ok: false as const };
  }

  return { ok: true as const, value: trimmed };
};

const parseEventPropertyScalar = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "true") {
    return true;
  }

  if (trimmed === "false") {
    return false;
  }

  if (trimmed !== "" && Number.isFinite(Number(trimmed))) {
    return Number(trimmed);
  }

  return raw;
};

const MppWarningBanner = ({
  kind,
}: {
  readonly kind: "branch" | "trigger";
}) => (
  <div
    className="flex items-start gap-2.5 rounded-lg border border-(--mq-warning-border) bg-(--mq-warning-bg) p-3 text-sm text-(--mq-warning-text)"
    role="note"
  >
    <WarningIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
    <div className="flex flex-col gap-1">
      <p className="font-medium">Apple Mail opens emails automatically</p>
      <p className="text-xs leading-relaxed">
        Apple Mail Privacy Protection loads tracking images automatically, so
        contacts can be marked as opened even if they never read the email. Use
        a link click {kind === "trigger" ? "trigger" : "condition"} when you
        need a reliable signal.
      </p>
    </div>
  </div>
);

const RadioOptionCard = ({
  checked,
  description,
  disabled,
  groupName,
  label,
  onSelect,
}: {
  readonly checked: boolean;
  readonly description: string;
  readonly disabled: boolean;
  readonly groupName: string;
  readonly label: string;
  readonly onSelect: () => void;
}) => (
  <label
    className={`flex w-full cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-left focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus ${
      checked
        ? "border-kumo-strong bg-kumo-tint"
        : "border-kumo-line bg-kumo-base hover:bg-kumo-elevated"
    } ${disabled ? "cursor-default opacity-75" : ""}`}
  >
    <input
      checked={checked}
      className="sr-only"
      disabled={disabled}
      name={groupName}
      onChange={onSelect}
      type="radio"
    />
    <span
      aria-hidden="true"
      className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border ${
        checked
          ? "border-kumo-strong bg-kumo-strong"
          : "border-(--mq-control-border) bg-kumo-base"
      }`}
    >
      {checked ? (
        <span className="bg-kumo-inverse size-1.5 rounded-full" />
      ) : null}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium text-kumo-strong">
        {label}
      </span>
      <span className="mt-0.5 block text-xs leading-snug text-kumo-subtle">
        {description}
      </span>
    </span>
  </label>
);

const OpenDetectionRadioGroup = ({
  disabled,
  excludeMachineOpens,
  onChange,
}: {
  readonly disabled: boolean;
  readonly excludeMachineOpens: boolean;
  readonly onChange: (exclude: boolean) => void;
}) => {
  const groupName = useId();

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-kumo-strong">
        Open detection
      </legend>
      <div className="flex flex-col gap-2">
        <RadioOptionCard
          checked={excludeMachineOpens}
          description="Default (best-effort). Ignores known image proxies and opens within 2 seconds of delivery."
          disabled={disabled}
          groupName={groupName}
          label="Opened, excluding automatic opens"
          onSelect={() => onChange(true)}
        />
        <RadioOptionCard
          checked={!excludeMachineOpens}
          description="Includes automatic preloads from Apple Mail and privacy proxies."
          disabled={disabled}
          groupName={groupName}
          label="Any recorded open"
          onSelect={() => onChange(false)}
        />
      </div>
    </fieldset>
  );
};

const FieldChangedTriggerControls = ({
  fieldItems,
  fieldValError,
  lookup,
  onChange,
  onFieldValError,
  readOnly,
  trigger,
}: {
  readonly fieldItems: Record<string, string>;
  readonly fieldValError: string | undefined;
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onFieldValError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly trigger: Extract<
    AutomationTrigger,
    { readonly kind: "field_changed" }
  >;
}) => {
  const fieldValId = useId();
  const fieldValLabelId = useId();

  const selectedField = lookup.fields.find(
    (item) => item.key === trigger.fieldKey
  );

  return (
    <>
      {lookup.fields.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No custom fields yet. Create a custom field under Contacts first.
        </p>
      ) : (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={fieldItems}
          label="Contact field"
          onValueChange={(value) => {
            const found = lookup.fields.find((item) => item.key === value);

            if (found !== undefined) {
              onFieldValError(undefined);
              onChange({ ...trigger, fieldKey: found.key, value: null });
            }
          }}
          value={trigger.fieldKey}
        >
          {lookup.fields.map((item) => (
            <LabeledSelect.Option key={item.id} value={item.key}>
              {item.name}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      )}

      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={fieldValId}
          id={fieldValLabelId}
        >
          Match specific value (optional)
        </label>
        <Input
          aria-invalid={fieldValError !== undefined || undefined}
          aria-labelledby={fieldValLabelId}
          className={`${INPUT_CLASS} ${fieldValError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fieldValId}
          onChange={(event) => {
            const raw = event.target.value;

            if (raw.trim() === "") {
              onFieldValError(undefined);
              onChange({ ...trigger, value: null });

              return;
            }

            const parsed = parseTypedFieldValue(selectedField, raw);

            if (!parsed.ok) {
              onFieldValError(parsed.error);

              return;
            }

            onFieldValError(undefined);
            onChange({ ...trigger, value: parsed.value });
          }}
          placeholder="Leave blank for any value change"
          value={trigger.value === null ? "" : String(trigger.value)}
        />
        {fieldValError === undefined ? null : (
          <p className="text-xs text-kumo-danger" role="alert">
            {fieldValError}
          </p>
        )}
      </div>
    </>
  );
};

const TriggerTargetControls = ({
  eventError,
  fieldValError,
  lookup,
  onChange,
  onEventError,
  onFieldValError,
  onUrlError,
  readOnly,
  trigger,
  urlError,
}: {
  readonly eventError: string | undefined;
  readonly fieldValError: string | undefined;
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onEventError: (message: string | undefined) => void;
  readonly onFieldValError: (message: string | undefined) => void;
  readonly onUrlError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly trigger: AutomationTrigger;
  readonly urlError: string | undefined;
}) => {
  const eventId = useId();
  const eventLabelId = useId();
  const urlId = useId();
  const urlLabelId = useId();

  const listItems = useMemo(
    () =>
      toSelectRecord(lookup.lists.map((item) => [item.id, item.name] as const)),
    [lookup.lists]
  );

  const tagItems = useMemo(
    () =>
      toSelectRecord(lookup.tags.map((item) => [item.id, item.name] as const)),
    [lookup.tags]
  );

  const fieldItems = useMemo(
    () =>
      toSelectRecord(
        lookup.fields.map((item) => [item.key, item.name] as const)
      ),
    [lookup.fields]
  );

  if (trigger.kind === "list_joined") {
    return (
      <div className="flex flex-col gap-1.5">
        {lookup.lists.length === 0 ? (
          <p className="text-sm text-kumo-subtle">
            No lists yet. Create a list under Audience first.
          </p>
        ) : (
          <LabeledSelect
            className="w-full"
            disabled={readOnly}
            items={listItems}
            label="List"
            onValueChange={(value) => {
              const found = lookup.lists.find((item) => item.id === value);

              if (found !== undefined) {
                onChange({ ...trigger, listId: found.id });
              }
            }}
            value={trigger.listId}
          >
            {lookup.lists.map((item) => (
              <LabeledSelect.Option key={item.id} value={item.id}>
                {item.name}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        )}
        <p className="text-xs text-kumo-subtle">
          Contacts already on this list are not enrolled retroactively.
        </p>
      </div>
    );
  }

  if (trigger.kind === "tag_added" || trigger.kind === "tag_removed") {
    if (lookup.tags.length === 0) {
      return (
        <p className="text-sm text-kumo-subtle">
          No tags yet. Create a tag under Contacts first.
        </p>
      );
    }

    return (
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={tagItems}
        label="Tag"
        onValueChange={(value) => {
          const found = lookup.tags.find((item) => item.id === value);

          if (found !== undefined) {
            onChange({ ...trigger, tagId: found.id });
          }
        }}
        value={trigger.tagId}
      >
        {lookup.tags.map((item) => (
          <LabeledSelect.Option key={item.id} value={item.id}>
            {item.name}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>
    );
  }

  if (trigger.kind === "field_changed") {
    return (
      <FieldChangedTriggerControls
        fieldItems={fieldItems}
        fieldValError={fieldValError}
        lookup={lookup}
        onChange={onChange}
        onFieldValError={onFieldValError}
        readOnly={readOnly}
        trigger={trigger}
      />
    );
  }

  if (trigger.kind === "event_recorded") {
    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={eventId}
          id={eventLabelId}
        >
          Event name
        </label>
        <Input
          aria-invalid={eventError !== undefined || undefined}
          aria-labelledby={eventLabelId}
          className={`${INPUT_CLASS} font-mono ${eventError === undefined ? "" : "!ring-kumo-danger"}`}
          defaultValue={trigger.eventName}
          disabled={readOnly}
          id={eventId}
          onChange={(event) => {
            const parsed = decodeEventName(event.target.value);

            if (Option.isNone(parsed)) {
              onEventError(
                "Use lowercase letters, numbers, dots, underscores, or hyphens."
              );
            } else {
              onEventError(undefined);
              onChange({ ...trigger, eventName: parsed.value });
            }
          }}
          placeholder="signed_up"
          spellCheck={false}
        />
        {eventError === undefined ? (
          <p className="text-xs text-kumo-subtle">
            Matches events sent via POST /events or an incoming webhook.
          </p>
        ) : (
          <p className="text-xs text-kumo-danger" role="alert">
            {eventError}
          </p>
        )}
      </div>
    );
  }

  if (trigger.kind === "link_clicked") {
    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={urlId}
          id={urlLabelId}
        >
          Link URL filter (optional)
        </label>
        <Input
          aria-invalid={urlError !== undefined || undefined}
          aria-labelledby={urlLabelId}
          className={`${INPUT_CLASS} ${urlError === undefined ? "" : "!ring-kumo-danger"}`}
          defaultValue={trigger.url ?? ""}
          disabled={readOnly}
          id={urlId}
          onChange={(event) => {
            const raw = event.target.value.trim();

            if (raw === "") {
              onUrlError(undefined);
              onChange({ ...trigger, url: null });

              return;
            }

            if (!HTTP_URL_PREFIX.test(raw)) {
              onUrlError("Enter a valid http:// or https:// URL.");

              return;
            }

            onUrlError(undefined);
            onChange({ ...trigger, url: raw });
          }}
          placeholder="https://example.com/pricing"
          type="url"
        />
        {urlError === undefined ? (
          <p className="text-xs text-kumo-subtle">
            Leave blank to trigger on any tracked link click.
          </p>
        ) : (
          <p className="text-xs text-kumo-danger" role="alert">
            {urlError}
          </p>
        )}
      </div>
    );
  }

  return (
    <>
      <MppWarningBanner kind="trigger" />
      <OpenDetectionRadioGroup
        disabled={readOnly}
        excludeMachineOpens={trigger.excludeMachineOpens}
        onChange={(excludeMachineOpens) =>
          onChange({ ...trigger, excludeMachineOpens })
        }
      />
    </>
  );
};

const TriggerInspectorBody = ({
  lookup,
  onChange,
  readOnly,
  trigger,
}: {
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationTrigger) => void;
  readonly readOnly: boolean;
  readonly trigger: AutomationTrigger;
}) => {
  const reEntryGroupName = useId();
  const [eventError, setEventError] = useState<string | undefined>();
  const [urlError, setUrlError] = useState<string | undefined>();
  const [fieldValError, setFieldValError] = useState<string | undefined>();

  const handleKindChange = (nextKind: TriggerKind) => {
    setEventError(undefined);
    setUrlError(undefined);
    setFieldValError(undefined);
    const { reEntry } = trigger;

    if (nextKind === "list_joined") {
      onChange({
        kind: "list_joined",
        listId: lookup.lists.at(0)?.id ?? PLACEHOLDER_LIST_ID,
        reEntry,
      });

      return;
    }

    if (nextKind === "tag_added" || nextKind === "tag_removed") {
      onChange({
        kind: nextKind,
        reEntry,
        tagId: lookup.tags.at(0)?.id ?? PLACEHOLDER_TAG_ID,
      });

      return;
    }

    if (nextKind === "field_changed") {
      onChange({
        fieldKey: lookup.fields.at(0)?.key ?? "custom_field",
        kind: "field_changed",
        reEntry,
        value: null,
      });

      return;
    }

    if (nextKind === "event_recorded") {
      onChange({
        eventName: EventName.make("signed_up"),
        kind: "event_recorded",
        reEntry,
      });

      return;
    }

    if (nextKind === "link_clicked") {
      onChange({
        kind: "link_clicked",
        reEntry,
        url: null,
      });

      return;
    }

    onChange({
      excludeMachineOpens: true,
      kind: "email_opened",
      reEntry,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={TRIGGER_KIND_LABELS}
        label="Trigger type"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isTriggerKind(value)) {
            handleKindChange(value);
          }
        }}
        value={trigger.kind}
      >
        {TRIGGER_KINDS.map((kind) => (
          <LabeledSelect.Option key={kind} value={kind}>
            {TRIGGER_KIND_LABELS[kind]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      <TriggerTargetControls
        eventError={eventError}
        fieldValError={fieldValError}
        lookup={lookup}
        onChange={onChange}
        onEventError={setEventError}
        onFieldValError={setFieldValError}
        onUrlError={setUrlError}
        readOnly={readOnly}
        trigger={trigger}
        urlError={urlError}
      />

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-kumo-strong">
          Re-entry policy
        </legend>
        <div className="flex flex-col gap-2">
          {RE_ENTRY_OPTIONS.map((option) => (
            <RadioOptionCard
              checked={trigger.reEntry === option.value}
              description={option.description}
              disabled={readOnly}
              groupName={reEntryGroupName}
              key={option.value}
              label={option.label}
              onSelect={() => onChange({ ...trigger, reEntry: option.value })}
            />
          ))}
        </div>
      </fieldset>
    </div>
  );
};

const SendingDomainHint = ({
  domainsCount,
  domainStatus,
  fromEmailValid,
}: {
  readonly domainsCount: number;
  readonly domainStatus: ReturnType<typeof sendingDomainStatusForEmail>;
  readonly fromEmailValid: boolean;
}) => {
  if (!fromEmailValid) {
    return (
      <p className="text-xs text-kumo-danger" role="alert">
        Enter a valid email address.
      </p>
    );
  }

  if (domainStatus.status === "ready") {
    return (
      <p className="text-xs text-kumo-subtle">
        Sending domain {domainStatus.domain} is ready.
      </p>
    );
  }

  if (domainStatus.domain !== "" && domainsCount > 0) {
    return (
      <p className="text-xs text-kumo-danger">
        Sending domain {domainStatus.domain} cannot send yet.{" "}
        <Link
          className="underline underline-offset-2 hover:text-kumo-strong"
          to="/domains"
        >
          Check DNS records
        </Link>
      </p>
    );
  }

  return null;
};

const SendStepInspectorBody = ({
  copiedTemplateName,
  lookup,
  onChange,
  onOpenEditor,
  onOpenPreview,
  onOpenTemplatePicker,
  readOnly,
  step,
}: {
  readonly copiedTemplateName: string | undefined;
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationSendStep) => void;
  readonly onOpenEditor: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenPreview: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTemplatePicker: (trigger: HTMLButtonElement | null) => void;
  readonly readOnly: boolean;
  readonly step: AutomationSendStep;
}) => {
  const subjectId = useId();
  const subjectLabelId = useId();
  const fromNameId = useId();
  const fromNameLabelId = useId();
  const fromEmailId = useId();
  const fromEmailLabelId = useId();
  const replyToId = useId();
  const replyToLabelId = useId();

  const editBtnRef = useRef<HTMLButtonElement>(null);
  const templateBtnRef = useRef<HTMLButtonElement>(null);
  const previewBtnRef = useRef<HTMLButtonElement>(null);

  const [subjectText, setSubjectText] = useState<string>(step.subject);
  const [fromEmailText, setFromEmailText] = useState<string>(step.fromEmail);
  const [replyToText, setReplyToText] = useState<string>(step.replyTo ?? "");

  const subjectValid = Option.isSome(decodeSubject(subjectText));
  const fromEmailValid = Option.isSome(decodeMail(fromEmailText));

  const replyToValid =
    replyToText.trim() === "" || Option.isSome(decodeMail(replyToText));

  const domainStatus = useMemo(
    () => sendingDomainStatusForEmail(fromEmailText, lookup.domains),
    [fromEmailText, lookup.domains]
  );

  const defaultConn =
    lookup.connections.find((c) => c.defaultForCampaigns) ??
    lookup.connections.at(0);

  const providerItems = useMemo(
    () =>
      toSelectRecord([
        [
          DEFAULT_PROVIDER_SENTINEL,
          defaultConn === undefined
            ? "Organization default"
            : `Default: ${defaultConn.name}`,
        ],
        ...lookup.connections.map((conn) => [conn.id, conn.name] as const),
      ]),
    [defaultConn, lookup.connections]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={subjectId}
          id={subjectLabelId}
        >
          Subject
        </label>
        <Input
          aria-invalid={!subjectValid || undefined}
          aria-labelledby={subjectLabelId}
          className={`${INPUT_CLASS} ${subjectValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={subjectId}
          onChange={(event) => {
            const raw = event.target.value;
            setSubjectText(raw);
            const parsed = decodeSubject(raw);

            if (Option.isSome(parsed)) {
              onChange({ ...step, subject: parsed.value });
            }
          }}
          placeholder="Enter a subject line"
          value={subjectText}
        />
        {subjectValid ? null : (
          <p className="text-xs text-kumo-danger" role="alert">
            Enter a subject line before publishing.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={fromNameId}
            id={fromNameLabelId}
          >
            From name
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <Input
          aria-labelledby={fromNameLabelId}
          className={INPUT_CLASS}
          disabled={readOnly}
          id={fromNameId}
          onChange={(event) => {
            const raw = event.target.value;

            if (raw.trim() === "") {
              onChange({ ...step, fromName: null });

              return;
            }

            const parsed = decodeSenderName(raw);

            if (Option.isSome(parsed)) {
              onChange({ ...step, fromName: parsed.value });
            }
          }}
          placeholder="Fernhill Coffee"
          value={step.fromName ?? ""}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={fromEmailId}
          id={fromEmailLabelId}
        >
          From address
        </label>
        <Input
          aria-invalid={!fromEmailValid || undefined}
          aria-labelledby={fromEmailLabelId}
          className={`${INPUT_CLASS} ${fromEmailValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fromEmailId}
          onChange={(event) => {
            const raw = event.target.value;
            setFromEmailText(raw);
            const parsed = decodeMail(raw);

            if (Option.isSome(parsed)) {
              onChange({ ...step, fromEmail: parsed.value });
            }
          }}
          placeholder="hello@example.com"
          type="email"
          value={fromEmailText}
        />
        <SendingDomainHint
          domainsCount={lookup.domains.length}
          domainStatus={domainStatus}
          fromEmailValid={fromEmailValid}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={replyToId}
            id={replyToLabelId}
          >
            Reply-to address
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <Input
          aria-invalid={!replyToValid || undefined}
          aria-labelledby={replyToLabelId}
          className={`${INPUT_CLASS} ${replyToValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={replyToId}
          onChange={(event) => {
            const raw = event.target.value;
            setReplyToText(raw);

            if (raw.trim() === "") {
              onChange({ ...step, replyTo: null });

              return;
            }

            const parsed = decodeMail(raw);

            if (Option.isSome(parsed)) {
              onChange({ ...step, replyTo: parsed.value });
            }
          }}
          placeholder="replies@example.com"
          type="email"
          value={replyToText}
        />
        {replyToValid ? null : (
          <p className="text-xs text-kumo-danger" role="alert">
            Enter a valid reply-to email address.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2.5 border-y border-kumo-hairline py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-kumo-strong">
            Email content
          </span>
          {copiedTemplateName === undefined ? null : (
            <span className="text-xs text-kumo-subtle">
              Copied from {copiedTemplateName}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-kumo-subtle">
          This step owns its own copy of the HTML. Editing it will not change
          any template.
        </p>

        <div className="flex flex-col gap-2">
          {readOnly ? null : (
            <Button
              className="w-full justify-center"
              onClick={() => onOpenEditor(editBtnRef.current)}
              ref={editBtnRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              <PencilSimpleIcon aria-hidden="true" className="size-4" />
              Edit email
            </Button>
          )}
          <div className="grid grid-cols-2 gap-2">
            {readOnly ? null : (
              <Button
                className="w-full justify-center px-2.5"
                onClick={() => onOpenTemplatePicker(templateBtnRef.current)}
                ref={templateBtnRef}
                size="sm"
                type="button"
                variant="secondary"
              >
                Copy template
              </Button>
            )}
            <Button
              className={`w-full justify-center px-2.5 ${readOnly ? "col-span-2" : ""}`}
              onClick={() => onOpenPreview(previewBtnRef.current)}
              ref={previewBtnRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              <EyeIcon aria-hidden="true" className="size-4" />
              Preview
            </Button>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={providerItems}
          label="Provider connection"
          onValueChange={(value) => {
            if (!Predicate.isString(value)) {
              return;
            }

            if (value === DEFAULT_PROVIDER_SENTINEL) {
              onChange({ ...step, providerConnectionId: null });

              return;
            }

            const found = lookup.connections.find((c) => c.id === value);

            if (found !== undefined) {
              onChange({
                ...step,
                providerConnectionId: found.id,
              });
            }
          }}
          value={step.providerConnectionId ?? DEFAULT_PROVIDER_SENTINEL}
        >
          <LabeledSelect.Option value={DEFAULT_PROVIDER_SENTINEL}>
            {providerItems[DEFAULT_PROVIDER_SENTINEL]}
          </LabeledSelect.Option>
          {lookup.connections.map((conn) => (
            <LabeledSelect.Option key={conn.id} value={conn.id}>
              {conn.name}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
        <p className="text-xs text-kumo-subtle">
          Override the organization default for this email only.
        </p>
      </div>

      <div className="flex flex-col divide-y divide-kumo-hairline">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-kumo-strong">
              Track link clicks
            </p>
            <p className="text-xs text-kumo-subtle">
              Required for downstream click branch steps.
            </p>
          </div>
          <Switch
            aria-label="Track link clicks"
            checked={step.trackClicks}
            disabled={readOnly}
            onCheckedChange={(checked) =>
              onChange({ ...step, trackClicks: checked })
            }
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-kumo-strong">Track opens</p>
            <p className="text-xs text-kumo-subtle">
              Uses a tracking pixel. Apple Mail may preload it.
            </p>
          </div>
          <Switch
            aria-label="Track opens"
            checked={step.trackOpens}
            disabled={readOnly}
            onCheckedChange={(checked) =>
              onChange({ ...step, trackOpens: checked })
            }
          />
        </div>
      </div>
    </div>
  );
};

const WaitStepInspectorBody = ({
  onChange,
  readOnly,
  step,
}: {
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "wait" }>
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "wait" }>;
}) => {
  const modeGroupName = useId();
  const amountId = useId();
  const amountLabelId = useId();
  const dateId = useId();
  const dateLabelId = useId();
  const timeId = useId();
  const timeLabelId = useId();
  const defaultZone = viewerZone();

  const [untilZone, setUntilZone] = useState(defaultZone);

  const [untilDay, setUntilDay] = useState(() => {
    const initial =
      step.schedule.kind === "until"
        ? step.schedule.until
        : DateTime.addDuration(DateTime.nowUnsafe(), "1 days");

    return dayIn(initial, defaultZone);
  });

  const [untilTime, setUntilTime] = useState(() => {
    const initial =
      step.schedule.kind === "until"
        ? step.schedule.until
        : DateTime.addDuration(DateTime.nowUnsafe(), "1 days");

    return clockIn(initial, defaultZone);
  });

  const zones = useMemo(
    () => zonesOn(new Date(`${untilDay}T12:00:00Z`)),
    [untilDay]
  );

  const zoneItems = useMemo(
    () =>
      toSelectRecord(
        zones.map((z) => [z.id, `${z.city} (${z.offset})`] as const)
      ),
    [zones]
  );

  const updateUntilSchedule = (
    nextDay: string,
    nextTime: string,
    nextZone: string
  ) => {
    const normalizedTime = typedTime(nextTime);

    if (normalizedTime === undefined || !ISO_DATE_PATTERN.test(nextDay)) {
      return;
    }

    const resolved = momentOf(nextDay, normalizedTime, nextZone);

    if (Option.isSome(resolved)) {
      onChange({
        ...step,
        schedule: {
          kind: "until",
          until: resolved.value.at,
        },
      });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-kumo-strong">
          Wait mode
        </legend>
        <div className="flex flex-col gap-2">
          <RadioOptionCard
            checked={step.schedule.kind === "duration"}
            description="Pause for a number of minutes, hours, or days."
            disabled={readOnly}
            groupName={modeGroupName}
            label="For a duration"
            onSelect={() =>
              onChange({
                ...step,
                schedule: { amount: 3, kind: "duration", unit: "days" },
              })
            }
          />
          <RadioOptionCard
            checked={step.schedule.kind === "until"}
            description="Hold until a chosen date and time in an IANA time zone."
            disabled={readOnly}
            groupName={modeGroupName}
            label="Until a date and time"
            onSelect={() => {
              const target = DateTime.addDuration(
                DateTime.nowUnsafe(),
                "1 days"
              );

              setUntilDay(dayIn(target, untilZone));
              setUntilTime(clockIn(target, untilZone));
              onChange({
                ...step,
                schedule: { kind: "until", until: target },
              });
            }}
          />
        </div>
      </fieldset>

      {step.schedule.kind === "duration" ? (
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={amountId}
            id={amountLabelId}
          >
            Duration
          </label>
          <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
            <Input
              aria-labelledby={amountLabelId}
              className={`${INPUT_CLASS} tabular-nums`}
              disabled={readOnly}
              id={amountId}
              min={1}
              onChange={(event) => {
                const parsed = Math.trunc(Number(event.target.value));

                if (Number.isFinite(parsed) && parsed >= 1) {
                  onChange({
                    ...step,
                    schedule: {
                      amount: parsed,
                      kind: "duration",
                      unit:
                        step.schedule.kind === "duration"
                          ? step.schedule.unit
                          : "days",
                    },
                  });
                }
              }}
              type="number"
              value={String(step.schedule.amount)}
            />
            <LabeledSelect
              aria-label="Duration unit"
              className="w-full"
              disabled={readOnly}
              items={WAIT_UNIT_ITEMS}
              onValueChange={(value) => {
                if (Predicate.isString(value) && isWaitUnit(value)) {
                  onChange({
                    ...step,
                    schedule: {
                      amount:
                        step.schedule.kind === "duration"
                          ? step.schedule.amount
                          : 1,
                      kind: "duration",
                      unit: value,
                    },
                  });
                }
              }}
              value={step.schedule.unit}
            >
              {WAIT_UNITS.map((unit) => (
                <LabeledSelect.Option key={unit.value} value={unit.value}>
                  {unit.label}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
          <p className="text-xs text-kumo-subtle">
            If the automation is paused, elapsed waits run once resumed.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                className="text-sm font-medium text-kumo-strong"
                htmlFor={dateId}
                id={dateLabelId}
              >
                Date
              </label>
              <Input
                aria-labelledby={dateLabelId}
                className={INPUT_CLASS}
                disabled={readOnly}
                id={dateId}
                onChange={(event) => {
                  const nextDay = event.target.value;
                  setUntilDay(nextDay);
                  updateUntilSchedule(nextDay, untilTime, untilZone);
                }}
                type="date"
                value={untilDay}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                className="text-sm font-medium text-kumo-strong"
                htmlFor={timeId}
                id={timeLabelId}
              >
                Time (24-hour)
              </label>
              <Input
                aria-labelledby={timeLabelId}
                className={INPUT_CLASS}
                disabled={readOnly}
                id={timeId}
                onChange={(event) => {
                  const nextTime = event.target.value;
                  setUntilTime(nextTime);
                  updateUntilSchedule(untilDay, nextTime, untilZone);
                }}
                placeholder="09:00"
                value={untilTime}
              />
            </div>
          </div>

          <LabeledSelect
            className="w-full"
            disabled={readOnly}
            items={zoneItems}
            label="Time zone"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                setUntilZone(value);
                updateUntilSchedule(untilDay, untilTime, value);
              }
            }}
            value={untilZone}
          >
            {zones.map((z) => (
              <LabeledSelect.Option key={z.id} value={z.id}>
                {z.city} ({z.offset})
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
      )}
    </div>
  );
};

const BranchConditionFields = ({
  earlierSends,
  lookup,
  onChange,
  readOnly,
  step,
}: {
  readonly earlierSends: readonly AutomationSendStep[];
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
}) => {
  const urlId = useId();
  const urlLabelId = useId();
  const fieldValId = useId();
  const fieldValLabelId = useId();
  const propKeyId = useId();
  const propKeyLabelId = useId();
  const propValId = useId();
  const propValLabelId = useId();

  const sendItems = useMemo(
    () =>
      toSelectRecord(
        earlierSends.map(
          (s) =>
            [
              s.id,
              s.subject.trim() === "" ? "Untitled email" : s.subject,
            ] as const
        )
      ),
    [earlierSends]
  );

  const tagItems = useMemo(
    () =>
      toSelectRecord(lookup.tags.map((item) => [item.id, item.name] as const)),
    [lookup.tags]
  );

  const fieldItems = useMemo(
    () =>
      toSelectRecord(
        lookup.fields.map((item) => [item.key, item.name] as const)
      ),
    [lookup.fields]
  );

  const { condition } = step;

  if (condition.kind === "clicked_step" || condition.kind === "opened_step") {
    if (earlierSends.length === 0) {
      return (
        <p className="text-sm text-kumo-danger" role="alert">
          Add a Send email step before this branch to check clicks or opens.
        </p>
      );
    }

    return (
      <>
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={sendItems}
          label="Email to check"
          onValueChange={(value) => {
            const found = earlierSends.find((s) => s.id === value);

            if (found !== undefined) {
              onChange({
                ...step,
                condition: { ...condition, stepId: found.id },
              });
            }
          }}
          value={condition.stepId}
        >
          {earlierSends.map((send) => (
            <LabeledSelect.Option key={send.id} value={send.id}>
              {sendItems[send.id]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>

        {condition.kind === "clicked_step" ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={urlId}
              id={urlLabelId}
            >
              Specific link URL (optional)
            </label>
            <Input
              aria-labelledby={urlLabelId}
              className={INPUT_CLASS}
              defaultValue={condition.url ?? ""}
              disabled={readOnly}
              id={urlId}
              onChange={(event) => {
                const raw = event.target.value.trim();

                if (raw === "") {
                  onChange({
                    ...step,
                    condition: { ...condition, url: null },
                  });
                } else if (HTTP_URL_PREFIX.test(raw)) {
                  onChange({
                    ...step,
                    condition: { ...condition, url: raw },
                  });
                }
              }}
              placeholder="Any tracked link"
              type="url"
            />
          </div>
        ) : (
          <OpenDetectionRadioGroup
            disabled={readOnly}
            excludeMachineOpens={condition.excludeMachineOpens}
            onChange={(excludeMachineOpens) =>
              onChange({
                ...step,
                condition: { ...condition, excludeMachineOpens },
              })
            }
          />
        )}
      </>
    );
  }

  if (condition.kind === "has_tag") {
    if (lookup.tags.length === 0) {
      return (
        <p className="text-sm text-kumo-subtle">
          No tags yet. Create a tag under Contacts first.
        </p>
      );
    }

    return (
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={tagItems}
        label="Tag"
        onValueChange={(value) => {
          const found = lookup.tags.find((item) => item.id === value);

          if (found !== undefined) {
            onChange({
              ...step,
              condition: { kind: "has_tag", tagId: found.id },
            });
          }
        }}
        value={condition.tagId}
      >
        {lookup.tags.map((item) => (
          <LabeledSelect.Option key={item.id} value={item.id}>
            {item.name}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>
    );
  }

  if (condition.kind === "field_value") {
    const selectedField = lookup.fields.find(
      (item) => item.key === condition.fieldKey
    );

    return (
      <>
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={fieldItems}
          label="Contact field"
          onValueChange={(value) => {
            const found = lookup.fields.find((item) => item.key === value);

            if (found !== undefined) {
              onChange({
                ...step,
                condition: {
                  ...condition,
                  fieldKey: found.key,
                  value: operatorNeedsValue(condition.operator) ? "" : null,
                },
              });
            }
          }}
          value={condition.fieldKey}
        >
          {lookup.fields.map((item) => (
            <LabeledSelect.Option key={item.id} value={item.key}>
              {item.name}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>

        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={BRANCH_OPERATOR_LABELS}
          label="Operator"
          onValueChange={(value) => {
            if (Predicate.isString(value) && isBranchOperator(value)) {
              onChange({
                ...step,
                condition: {
                  ...condition,
                  operator: value,
                  value: operatorNeedsValue(value)
                    ? (condition.value ?? "")
                    : null,
                },
              });
            }
          }}
          value={condition.operator}
        >
          {BRANCH_OPERATORS.map((op) => (
            <LabeledSelect.Option key={op} value={op}>
              {BRANCH_OPERATOR_LABELS[op]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>

        {operatorNeedsValue(condition.operator) ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={fieldValId}
              id={fieldValLabelId}
            >
              Value
            </label>
            <Input
              aria-labelledby={fieldValLabelId}
              className={INPUT_CLASS}
              disabled={readOnly}
              id={fieldValId}
              onChange={(event) => {
                const parsed = parseTypedFieldValue(
                  selectedField,
                  event.target.value
                );

                if (parsed.ok) {
                  onChange({
                    ...step,
                    condition: { ...condition, value: parsed.value },
                  });
                }
              }}
              value={condition.value === null ? "" : String(condition.value)}
            />
          </div>
        ) : null}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={propKeyId}
          id={propKeyLabelId}
        >
          Property name
        </label>
        <Input
          aria-labelledby={propKeyLabelId}
          className={`${INPUT_CLASS} font-mono`}
          defaultValue={condition.propertyKey}
          disabled={readOnly}
          id={propKeyId}
          onChange={(event) => {
            const parsed = decodePropertyKey(event.target.value);

            if (Option.isSome(parsed)) {
              onChange({
                ...step,
                condition: { ...condition, propertyKey: parsed.value },
              });
            }
          }}
          placeholder="plan"
          spellCheck={false}
        />
      </div>

      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={BRANCH_OPERATOR_LABELS}
        label="Operator"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isBranchOperator(value)) {
            onChange({
              ...step,
              condition: {
                ...condition,
                operator: value,
                value: operatorNeedsValue(value)
                  ? (condition.value ?? "")
                  : null,
              },
            });
          }
        }}
        value={condition.operator}
      >
        {BRANCH_OPERATORS.map((op) => (
          <LabeledSelect.Option key={op} value={op}>
            {BRANCH_OPERATOR_LABELS[op]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      {operatorNeedsValue(condition.operator) ? (
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={propValId}
            id={propValLabelId}
          >
            Value
          </label>
          <Input
            aria-labelledby={propValLabelId}
            className={INPUT_CLASS}
            disabled={readOnly}
            id={propValId}
            onChange={(event) =>
              onChange({
                ...step,
                condition: {
                  ...condition,
                  value: parseEventPropertyScalar(event.target.value),
                },
              })
            }
            value={condition.value === null ? "" : String(condition.value)}
          />
        </div>
      ) : null}
    </>
  );
};

const BranchStepInspectorBody = ({
  definition,
  lookup,
  onChange,
  readOnly,
  step,
}: {
  readonly definition: AutomationDefinition;
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
}) => {
  const earlierSends = useMemo(
    () => earlierSendStepsFor(definition, step.id),
    [definition, step.id]
  );

  const handleConditionKindChange = (nextKind: BranchConditionKind) => {
    const fallbackSendId = earlierSends.at(-1)?.id ?? step.id;

    if (nextKind === "clicked_step") {
      onChange({
        ...step,
        condition: { kind: "clicked_step", stepId: fallbackSendId, url: null },
      });

      return;
    }

    if (nextKind === "opened_step") {
      onChange({
        ...step,
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: fallbackSendId,
        },
      });

      return;
    }

    if (nextKind === "has_tag") {
      onChange({
        ...step,
        condition: {
          kind: "has_tag",
          tagId: lookup.tags.at(0)?.id ?? PLACEHOLDER_TAG_ID,
        },
      });

      return;
    }

    if (nextKind === "field_value") {
      onChange({
        ...step,
        condition: {
          fieldKey: lookup.fields.at(0)?.key ?? "custom_field",
          kind: "field_value",
          operator: "is_set",
          value: null,
        },
      });

      return;
    }

    onChange({
      ...step,
      condition: {
        kind: "event_property",
        operator: "is_set",
        propertyKey: "plan",
        value: null,
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={BRANCH_CONDITION_LABELS}
        label="Condition"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isBranchConditionKind(value)) {
            handleConditionKindChange(value);
          }
        }}
        value={step.condition.kind}
      >
        {BRANCH_CONDITION_KINDS.map((kind) => (
          <LabeledSelect.Option key={kind} value={kind}>
            {BRANCH_CONDITION_LABELS[kind]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      {step.condition.kind === "opened_step" ? (
        <MppWarningBanner kind="branch" />
      ) : null}

      <BranchConditionFields
        earlierSends={earlierSends}
        lookup={lookup}
        onChange={onChange}
        readOnly={readOnly}
        step={step}
      />
    </div>
  );
};

const TagStepInspectorBody = ({
  lookup,
  onChange,
  readOnly,
  step,
}: {
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "add_tag" | "remove_tag" }>
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<
    AutomationStep,
    { readonly kind: "add_tag" | "remove_tag" }
  >;
}) => {
  const tagItems = useMemo(
    () =>
      toSelectRecord(lookup.tags.map((item) => [item.id, item.name] as const)),
    [lookup.tags]
  );

  const selectedTag = lookup.tags.find((item) => item.id === step.tagId);

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={TAG_ACTION_ITEMS}
        label="Action"
        onValueChange={(value) => {
          if (value === "add_tag" || value === "remove_tag") {
            onChange({ ...step, kind: value });
          }
        }}
        value={step.kind}
      >
        <LabeledSelect.Option value="add_tag">Add tag</LabeledSelect.Option>
        <LabeledSelect.Option value="remove_tag">
          Remove tag
        </LabeledSelect.Option>
      </LabeledSelect>

      {lookup.tags.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No tags yet. Create a tag under Contacts first.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <LabeledSelect
            className="w-full"
            disabled={readOnly}
            items={tagItems}
            label="Tag"
            onValueChange={(value) => {
              const found = lookup.tags.find((item) => item.id === value);

              if (found !== undefined) {
                onChange({ ...step, tagId: found.id });
              }
            }}
            value={step.tagId}
          >
            {lookup.tags.map((item) => (
              <LabeledSelect.Option key={item.id} value={item.id}>
                {item.name}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>

          {selectedTag === undefined ? null : (
            <div className="flex flex-wrap gap-1.5">
              <span className="mq-tag-chip">{selectedTag.name}</span>
            </div>
          )}

          <p className="text-xs text-kumo-subtle">
            Tag changes can trigger other automations up to 5 hops deep and
            never re-trigger this automation.
          </p>
        </div>
      )}
    </div>
  );
};

const starterFieldValue = (field: ContactField | undefined) => {
  if (field?.type === "boolean") {
    return true;
  }

  if (field?.type === "number") {
    return 0;
  }

  return "";
};

const UpdateFieldStepInspectorBody = ({
  lookup,
  onChange,
  readOnly,
  step,
}: {
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "update_field" }>
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "update_field" }>;
}) => {
  const opGroupName = useId();
  const valueId = useId();
  const valueLabelId = useId();
  const [valError, setValError] = useState<string | undefined>();

  const fieldItems = useMemo(
    () =>
      toSelectRecord(
        lookup.fields.map((item) => [item.key, item.name] as const)
      ),
    [lookup.fields]
  );

  const selectedField = lookup.fields.find((f) => f.key === step.fieldKey);
  const isClearMode = step.value === null;

  const renderValueControl = () => {
    if (isClearMode) {
      return null;
    }

    if (selectedField?.type === "boolean") {
      return (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={BOOLEAN_VALUE_ITEMS}
          label="Value"
          onValueChange={(value) => {
            if (value === "true" || value === "false") {
              onChange({ ...step, value: value === "true" });
            }
          }}
          value={step.value === true ? "true" : "false"}
        >
          <LabeledSelect.Option value="true">Yes</LabeledSelect.Option>
          <LabeledSelect.Option value="false">No</LabeledSelect.Option>
        </LabeledSelect>
      );
    }

    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={valueId}
          id={valueLabelId}
        >
          Value
        </label>
        <Input
          aria-invalid={valError !== undefined || undefined}
          aria-labelledby={valueLabelId}
          className={`${INPUT_CLASS} ${valError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={valueId}
          onChange={(event) => {
            const parsed = parseTypedFieldValue(
              selectedField,
              event.target.value
            );

            if (!parsed.ok) {
              setValError(parsed.error);

              return;
            }

            setValError(undefined);
            onChange({ ...step, value: parsed.value });
          }}
          placeholder={
            selectedField?.type === "date" ? "YYYY-MM-DD" : "Enter value"
          }
          type={selectedField?.type === "date" ? "date" : "text"}
          value={String(step.value)}
        />
        {valError === undefined ? null : (
          <p className="text-xs text-kumo-danger" role="alert">
            {valError}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {lookup.fields.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No custom fields yet. Create a custom field under Contacts first.
        </p>
      ) : (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={fieldItems}
          label="Contact field"
          onValueChange={(value) => {
            const found = lookup.fields.find((item) => item.key === value);

            if (found !== undefined) {
              setValError(undefined);
              onChange({ ...step, fieldKey: found.key, value: null });
            }
          }}
          value={step.fieldKey}
        >
          {lookup.fields.map((item) => (
            <LabeledSelect.Option key={item.id} value={item.key}>
              {item.name}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      )}

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-kumo-strong">
          Operation
        </legend>
        <div className="flex flex-col gap-2">
          <RadioOptionCard
            checked={!isClearMode}
            description="Write a value to this contact field."
            disabled={readOnly}
            groupName={opGroupName}
            label="Set value"
            onSelect={() =>
              onChange({ ...step, value: starterFieldValue(selectedField) })
            }
          />
          <RadioOptionCard
            checked={isClearMode}
            description="Clear this contact field."
            disabled={readOnly}
            groupName={opGroupName}
            label="Clear value"
            onSelect={() => {
              setValError(undefined);
              onChange({ ...step, value: null });
            }}
          />
        </div>
      </fieldset>

      {renderValueControl()}
    </div>
  );
};

const inspectorHeadingFor = (
  target: InspectorTarget,
  definition: AutomationDefinition,
  selectedStep: AutomationStep | undefined
) => {
  if (target.kind === "trigger") {
    return TRIGGER_KIND_LABELS[definition.trigger.kind];
  }

  if (selectedStep?.kind === "send") {
    return selectedStep.subject.trim() === ""
      ? "Untitled email"
      : selectedStep.subject;
  }

  return STEP_KIND_LABELS[selectedStep?.kind ?? "exit"];
};

const InspectorContent = ({
  copiedTemplateName,
  definition,
  lookup,
  onOpenEditor,
  onOpenPreview,
  onOpenTemplatePicker,
  onUpdateStep,
  onUpdateTrigger,
  readOnly,
  selectedStep,
  target,
}: {
  readonly copiedTemplateName: string | undefined;
  readonly definition: AutomationDefinition;
  readonly lookup: AutomationLookup;
  readonly onOpenEditor: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenPreview: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTemplatePicker: (trigger: HTMLButtonElement | null) => void;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onUpdateTrigger: (trigger: AutomationTrigger) => void;
  readonly readOnly: boolean;
  readonly selectedStep: AutomationStep | undefined;
  readonly target: InspectorTarget;
}) => {
  if (target.kind === "trigger") {
    return (
      <TriggerInspectorBody
        key="trigger"
        lookup={lookup}
        onChange={onUpdateTrigger}
        readOnly={readOnly}
        trigger={definition.trigger}
      />
    );
  }

  if (selectedStep?.kind === "send") {
    return (
      <SendStepInspectorBody
        copiedTemplateName={copiedTemplateName}
        key={`${selectedStep.id}:${selectedStep.subject}`}
        lookup={lookup}
        onChange={onUpdateStep}
        onOpenEditor={onOpenEditor}
        onOpenPreview={onOpenPreview}
        onOpenTemplatePicker={onOpenTemplatePicker}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "wait") {
    return (
      <WaitStepInspectorBody
        key={selectedStep.id}
        onChange={onUpdateStep}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "branch") {
    return (
      <BranchStepInspectorBody
        definition={definition}
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "add_tag" || selectedStep?.kind === "remove_tag") {
    return (
      <TagStepInspectorBody
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "update_field") {
    return (
      <UpdateFieldStepInspectorBody
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  return (
    <p className="text-sm text-kumo-subtle">
      Ends this contact’s automation run immediately when reached.
    </p>
  );
};

/**
 * Slide-over right inspector (desktop >= 1024px) and fixed bottom sheet over
 * `--mq-scrim` (mobile/tablet < 1024px) for configuring the Trigger and all 7
 * ADR 0026 Step types.
 */
export const StepInspector = ({
  definition,
  lookup,
  onClose,
  onDeleteStep,
  onUpdateStep,
  onUpdateTrigger,
  organization,
  readOnly,
  returnFocusRef,
  target,
}: {
  readonly definition: AutomationDefinition;
  readonly lookup: AutomationLookup;
  readonly onClose: () => void;
  readonly onDeleteStep: (stepId: StepId) => void;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onUpdateTrigger: (trigger: AutomationTrigger) => void;
  readonly organization: Organization;
  readonly readOnly: boolean;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly target: InspectorTarget;
}) => {
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const [templateNamesByStep, setTemplateNamesByStep] = useState<
    Readonly<Record<string, string>>
  >({});

  const [documentsByStep, setDocumentsByStep] = useState<
    Readonly<Record<string, BlocksDocument>>
  >({});

  const templateDialog = useDialog();
  const previewDialog = useDialog();
  const [editorOpen, setEditorOpen] = useState(false);
  const subDialogTriggerRef = useRef<HTMLElement | null>(null);

  const selectedStep =
    target.kind === "step"
      ? definition.steps.find((item) => item.id === target.stepId)
      : undefined;

  const targetKey =
    target.kind === "trigger" ? "trigger" : `step:${target.stepId}`;

  useEffect(() => {
    if (targetKey !== "") {
      closeBtnRef.current?.focus();
    }
  }, [targetKey]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !templateDialog.open &&
        !previewDialog.open &&
        !editorOpen
      ) {
        event.preventDefault();
        onClose();
        returnFocusRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    editorOpen,
    onClose,
    previewDialog.open,
    returnFocusRef,
    templateDialog.open,
  ]);

  const handleClose = () => {
    onClose();
    returnFocusRef.current?.focus();
  };

  if (target.kind === "step" && selectedStep === undefined) {
    return null;
  }

  const kicker =
    target.kind === "trigger"
      ? "Trigger"
      : `${STEP_KIND_LABELS[selectedStep?.kind ?? "exit"]} step`;

  const heading = inspectorHeadingFor(target, definition, selectedStep);

  const ariaLabel =
    target.kind === "trigger"
      ? "Trigger inspector"
      : `${STEP_KIND_LABELS[selectedStep?.kind ?? "exit"]} step inspector`;

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-60 bg-(--mq-scrim) lg:hidden"
        onClick={handleClose}
      />
      <aside aria-label={ariaLabel} className="mq-auto-inspector">
        <span
          aria-hidden="true"
          className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line lg:hidden"
        />
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline px-5 py-3.5 max-lg:px-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-kumo-subtle">{kicker}</p>
            <h2 className="mt-0.5 truncate font-display text-display-xs font-semibold text-kumo-strong">
              {heading}
            </h2>
          </div>
          <Button
            aria-label="Close inspector"
            onClick={handleClose}
            ref={closeBtnRef}
            size="sm"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 max-lg:px-4">
          <InspectorContent
            copiedTemplateName={
              selectedStep === undefined
                ? undefined
                : templateNamesByStep[selectedStep.id]
            }
            definition={definition}
            lookup={lookup}
            onOpenEditor={(triggerBtn) => {
              subDialogTriggerRef.current = triggerBtn;
              setEditorOpen(true);
            }}
            onOpenPreview={(triggerBtn) => {
              subDialogTriggerRef.current = triggerBtn;
              previewDialog.setOpen(true);
            }}
            onOpenTemplatePicker={(triggerBtn) => {
              subDialogTriggerRef.current = triggerBtn;
              templateDialog.setOpen(true);
            }}
            onUpdateStep={onUpdateStep}
            onUpdateTrigger={onUpdateTrigger}
            readOnly={readOnly}
            selectedStep={selectedStep}
            target={target}
          />
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-lg:flex-col-reverse max-lg:items-stretch max-lg:px-4 max-lg:pb-sheet-bottom">
          {target.kind === "step" && selectedStep !== undefined && !readOnly ? (
            <Button
              className="border-(--mq-danger-border) text-kumo-danger hover:bg-(--mq-danger-bg) max-lg:h-11 max-lg:w-full max-lg:justify-center"
              onClick={() => onDeleteStep(selectedStep.id)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Delete step
            </Button>
          ) : (
            <span />
          )}
          <Button
            className="max-lg:h-11 max-lg:w-full max-lg:justify-center"
            onClick={handleClose}
            size="sm"
            type="button"
            variant="primary"
          >
            Done
          </Button>
        </div>
      </aside>

      {selectedStep?.kind === "send" ? (
        <>
          <SendStepTemplatePickerDialog
            finalFocus={subDialogTriggerRef}
            key={templateDialog.key}
            onExited={templateDialog.handleExited}
            onOpenChange={templateDialog.handleOpenChange}
            onPicked={(copied) => {
              const nextSubject =
                copied.subject !== null && copied.subject.trim() !== ""
                  ? CampaignSubject.make(copied.subject.trim())
                  : selectedStep.subject;

              onUpdateStep({
                ...selectedStep,
                html: CampaignHtml.make(copied.html),
                subject: nextSubject,
                text: copied.text,
              });
              setTemplateNamesByStep((prev) => ({
                ...prev,
                [selectedStep.id]: copied.templateName,
              }));

              if (copied.document !== null) {
                const nextDoc = copied.document;
                setDocumentsByStep((prev) => ({
                  ...prev,
                  [selectedStep.id]: nextDoc,
                }));
              }
            }}
            open={templateDialog.open}
            organization={organization}
          />

          <SendStepPreviewDialog
            finalFocus={subDialogTriggerRef}
            key={previewDialog.key}
            onExited={previewDialog.handleExited}
            onOpenChange={previewDialog.handleOpenChange}
            open={previewDialog.open}
            organization={organization}
            step={selectedStep}
          />

          <SendStepEmailEditorDialog
            fields={lookup.fields}
            finalFocus={subDialogTriggerRef}
            initialDocument={documentsByStep[selectedStep.id] ?? null}
            key={`${selectedStep.id}:${editorOpen ? "open" : "closed"}`}
            onClose={() => setEditorOpen(false)}
            onSave={(next) => {
              onUpdateStep({
                ...selectedStep,
                html: CampaignHtml.make(next.html),
                text: next.text,
              });

              if (next.document !== null) {
                const nextDoc = next.document;
                setDocumentsByStep((prev) => ({
                  ...prev,
                  [selectedStep.id]: nextDoc,
                }));
              }
            }}
            open={editorOpen}
            organization={organization}
            step={selectedStep}
          />
        </>
      ) : null}
    </>
  );
};
