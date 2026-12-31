import { Banner, Button, Input } from "@cloudflare/kumo";
import { EventPropertyKey } from "@repo/domain";
import type {
  AutomationDefinition,
  AutomationSendStep,
  AutomationStep,
  BranchComparisonOperator,
  EventName,
  EventNameSummary,
} from "@repo/domain";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useState } from "react";

import { LabeledSelect } from "../../audience/labeled-select.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import {
  BRANCH_OPERATOR_LABELS,
  earlierSendStepsFor,
} from "../automation-dag.ts";
import type {
  AutomationLookup,
  BranchConditionKind,
} from "../automation-dag.ts";
import {
  BOOLEAN_VALUE_ITEMS,
  INPUT_CLASS,
  InspectorSearchableField,
  isValidEventPropertyValue,
  isValidHttpUrl,
  MppWarningBanner,
  OpenDetectionRadioGroup,
  parseTypedFieldValue,
  PLACEHOLDER_TAG_ID,
  QuickPickSuggestions,
  SELECT_CLASS,
  starterFieldValue,
  toSelectRecord,
  triggerUrlErrorMessage,
} from "./shared.tsx";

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

const MAX_PROPERTY_KEY_LENGTH = 128;

const RESERVED_PROPERTY_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const CANONICAL_NUMBER_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;

const decodePropertyKey = Schema.decodeUnknownOption(EventPropertyKey);

const eventPropertyKeyErrorMessage = (raw: string) => {
  if (raw === "") {
    return "Event property keys cannot be empty.";
  }

  if (raw.length > MAX_PROPERTY_KEY_LENGTH) {
    return `Event property keys must be at most ${MAX_PROPERTY_KEY_LENGTH} characters.`;
  }

  if (raw.includes("\0")) {
    return "Event property keys cannot contain NUL characters.";
  }

  if (RESERVED_PROPERTY_KEYS.has(raw)) {
    return "That event property key is reserved.";
  }

  return "Enter a valid event property key (1–128 characters, no NUL characters, not reserved).";
};

const isBranchConditionKind = (value: string): value is BranchConditionKind =>
  BRANCH_CONDITION_KINDS.some((kind) => kind === value);

const isBranchOperator = (value: string): value is BranchComparisonOperator =>
  BRANCH_OPERATORS.some((op) => op === value);

const operatorNeedsValue = (operator: BranchComparisonOperator) =>
  operator !== "is_set" && operator !== "is_empty";

const parseEventPropertyScalar = (raw: string) => {
  if (raw === "true") {
    return true;
  }

  if (raw === "false") {
    return false;
  }

  if (CANONICAL_NUMBER_PATTERN.test(raw)) {
    const parsed = Number(raw);

    if (
      Number.isFinite(parsed) &&
      (raw.includes(".") || Number.isSafeInteger(parsed))
    ) {
      return parsed === 0 ? 0 : parsed;
    }
  }

  return raw;
};

const validPropertyKeysForEvent = (
  eventNames: readonly EventNameSummary[],
  triggerEventName: typeof EventName.Type | undefined
) => {
  if (triggerEventName === undefined) {
    return [];
  }

  const matched = eventNames.find((entry) => entry.name === triggerEventName);

  if (matched === undefined) {
    return [];
  }

  const keys: string[] = [];

  for (const key of matched.propertyKeys) {
    if (Option.isSome(decodePropertyKey(key))) {
      keys.push(key);
    }
  }

  return keys;
};

const BranchFieldValueConditionControl = ({
  condition,
  fieldItems,
  lookup,
  onChange,
  onErrorChange,
  readOnly,
  step,
  syncRevision,
}: {
  readonly condition: Extract<
    Extract<AutomationStep, { readonly kind: "branch" }>["condition"],
    { readonly kind: "field_value" }
  >;
  readonly fieldItems: Record<string, string>;
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onErrorChange: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly syncRevision: number;
}) => {
  const fieldValId = useId();
  const fieldValLabelId = useId();
  const fieldValErrorId = useId();
  const fieldKeyErrorId = useId();

  const [syncedRevision, setSyncedRevision] = useState(syncRevision);

  const [syncedCondition, setSyncedCondition] = useState(() => ({
    fieldKey: condition.fieldKey,
    operator: condition.operator,
    value: condition.value,
  }));

  const [fieldValText, setFieldValText] = useState(
    condition.value === null ? "" : String(condition.value)
  );

  const [fieldValError, setFieldValError] = useState<string | undefined>();

  if (
    syncedRevision !== syncRevision ||
    syncedCondition.fieldKey !== condition.fieldKey ||
    syncedCondition.operator !== condition.operator ||
    !Object.is(syncedCondition.value, condition.value)
  ) {
    setSyncedRevision(syncRevision);
    setSyncedCondition({
      fieldKey: condition.fieldKey,
      operator: condition.operator,
      value: condition.value,
    });
    setFieldValText(condition.value === null ? "" : String(condition.value));
    setFieldValError(undefined);
  }

  useEffect(() => {
    onErrorChange(fieldValError);
  }, [fieldValError, onErrorChange]);

  const commitCondition = (
    nextCondition: Extract<
      Extract<AutomationStep, { readonly kind: "branch" }>["condition"],
      { readonly kind: "field_value" }
    >
  ) => {
    setSyncedCondition({
      fieldKey: nextCondition.fieldKey,
      operator: nextCondition.operator,
      value: nextCondition.value,
    });
    onChange({ ...step, condition: nextCondition });
  };

  const selectedField = lookup.fields.find(
    (item) => item.key === condition.fieldKey
  );

  if (lookup.fields.length === 0) {
    return (
      <p className="text-sm text-kumo-subtle">
        No custom fields yet. Create a custom field under Contacts first.
      </p>
    );
  }

  const renderValueField = () => {
    if (!operatorNeedsValue(condition.operator)) {
      return null;
    }

    if (selectedField?.type === "boolean") {
      return (
        <LabeledSelect
          className={SELECT_CLASS}
          disabled={readOnly}
          items={BOOLEAN_VALUE_ITEMS}
          label="Value"
          onValueChange={(value) => {
            if (value === "true" || value === "false") {
              setFieldValError(undefined);
              commitCondition({ ...condition, value: value === "true" });
            }
          }}
          value={condition.value === true ? "true" : "false"}
        >
          <LabeledSelect.Option value="true">Yes</LabeledSelect.Option>
          <LabeledSelect.Option value="false">No</LabeledSelect.Option>
        </LabeledSelect>
      );
    }

    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={fieldValId}
          id={fieldValLabelId}
        >
          Value
        </label>
        <Input
          aria-describedby={
            fieldValError === undefined ? undefined : fieldValErrorId
          }
          aria-invalid={fieldValError !== undefined || undefined}
          aria-labelledby={fieldValLabelId}
          className={`${INPUT_CLASS} ${fieldValError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fieldValId}
          onChange={(event) => {
            const raw = event.target.value;
            setFieldValText(raw);
            const parsed = parseTypedFieldValue(selectedField, raw);

            if (!parsed.ok) {
              setFieldValError(parsed.error);

              return;
            }

            setFieldValError(undefined);
            commitCondition({ ...condition, value: parsed.value });
          }}
          placeholder={
            selectedField?.type === "date" ? "YYYY-MM-DD" : "Enter value"
          }
          type={selectedField?.type === "date" ? "date" : "text"}
          value={fieldValText}
        />
        {fieldValError === undefined ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={fieldValErrorId}
            role="alert"
          >
            {fieldValError}
          </p>
        )}
      </div>
    );
  };

  const fieldUnresolved = !readOnly && selectedField === undefined;

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <LabeledSelect
          aria-describedby={fieldUnresolved ? fieldKeyErrorId : undefined}
          aria-invalid={fieldUnresolved || undefined}
          className={`${SELECT_CLASS} ${fieldUnresolved ? "!ring-kumo-danger" : ""}`}
          disabled={readOnly}
          items={fieldItems}
          label="Contact field"
          onValueChange={(value) => {
            const found = lookup.fields.find((item) => item.key === value);

            if (found !== undefined) {
              setFieldValError(undefined);

              const nextVal = operatorNeedsValue(condition.operator)
                ? starterFieldValue(found)
                : null;

              setFieldValText(nextVal === null ? "" : String(nextVal));
              commitCondition({
                ...condition,
                fieldKey: found.key,
                value: nextVal,
              });
            }
          }}
          placeholder="Choose a contact field"
          value={condition.fieldKey}
        >
          {lookup.fields.map((item) => (
            <LabeledSelect.Option key={item.id} value={item.key}>
              {item.name}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
        {fieldUnresolved ? (
          <p
            className="text-xs text-kumo-danger"
            id={fieldKeyErrorId}
            role="alert"
          >
            Choose a contact field before publishing this automation.
          </p>
        ) : null}
      </div>

      <LabeledSelect
        className={SELECT_CLASS}
        disabled={readOnly}
        items={BRANCH_OPERATOR_LABELS}
        label="Operator"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isBranchOperator(value)) {
            setFieldValError(undefined);

            const nextVal = operatorNeedsValue(value)
              ? (condition.value ?? starterFieldValue(selectedField))
              : null;

            setFieldValText(nextVal === null ? "" : String(nextVal));
            commitCondition({
              ...condition,
              operator: value,
              value: nextVal,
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

      {renderValueField()}
    </>
  );
};

type BranchEventPropertyCondition = Extract<
  Extract<AutomationStep, { readonly kind: "branch" }>["condition"],
  { readonly kind: "event_property" }
>;

const useBranchEventPropertyState = ({
  condition,
  onChange,
  onErrorChange,
  step,
  syncRevision,
}: {
  readonly condition: BranchEventPropertyCondition;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onErrorChange: (message: string | undefined) => void;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly syncRevision: number;
}) => {
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);

  const [syncedCondition, setSyncedCondition] = useState(() => ({
    operator: condition.operator,
    propertyKey: condition.propertyKey,
    value: condition.value,
  }));

  const [propKeyText, setPropKeyText] = useState(String(condition.propertyKey));
  const [propKeyError, setPropKeyError] = useState<string | undefined>();
  const [propValError, setPropValError] = useState<string | undefined>();

  const [propValText, setPropValText] = useState(
    condition.value === null ? "" : String(condition.value)
  );

  const forceSync = syncedRevision !== syncRevision;
  const keyChanged = syncedCondition.propertyKey !== condition.propertyKey;

  const valueChanged =
    syncedCondition.operator !== condition.operator ||
    !Object.is(syncedCondition.value, condition.value);

  if (forceSync || keyChanged || valueChanged) {
    if (forceSync || keyChanged) {
      setPropKeyText(String(condition.propertyKey));
      setPropKeyError(undefined);
    }

    if (forceSync || valueChanged) {
      setPropValText(condition.value === null ? "" : String(condition.value));
      setPropValError(undefined);
    }

    setSyncedRevision(syncRevision);
    setSyncedCondition({
      operator: condition.operator,
      propertyKey: condition.propertyKey,
      value: condition.value,
    });
  }

  useEffect(() => {
    onErrorChange(propKeyError ?? propValError);
  }, [onErrorChange, propKeyError, propValError]);

  const commitCondition = (nextCondition: BranchEventPropertyCondition) => {
    setSyncedCondition({
      operator: nextCondition.operator,
      propertyKey: nextCondition.propertyKey,
      value: nextCondition.value,
    });
    onChange({ ...step, condition: nextCondition });
  };

  return {
    commitCondition,
    propKeyError,
    propKeyText,
    propValError,
    propValText,
    setPropKeyError,
    setPropKeyText,
    setPropValError,
    setPropValText,
  };
};

const BranchEventPropertyConditionControl = ({
  condition,
  eventNames,
  onChange,
  onErrorChange,
  readOnly,
  step,
  syncRevision,
  triggerEventName,
}: {
  readonly condition: BranchEventPropertyCondition;
  readonly eventNames: readonly EventNameSummary[];
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onErrorChange: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly syncRevision: number;
  readonly triggerEventName: typeof EventName.Type | undefined;
}) => {
  const propKeyId = useId();
  const propKeyLabelId = useId();
  const propKeyErrorId = useId();
  const propValId = useId();
  const propValLabelId = useId();
  const propValErrorId = useId();

  const {
    commitCondition,
    propKeyError,
    propKeyText,
    propValError,
    propValText,
    setPropKeyError,
    setPropKeyText,
    setPropValError,
    setPropValText,
  } = useBranchEventPropertyState({
    condition,
    onChange,
    onErrorChange,
    step,
    syncRevision,
  });

  const propertySuggestions = useMemo(
    () => validPropertyKeysForEvent(eventNames, triggerEventName),
    [eventNames, triggerEventName]
  );

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={propKeyId}
          id={propKeyLabelId}
        >
          Property name
        </label>
        <Input
          aria-describedby={
            propKeyError === undefined ? undefined : propKeyErrorId
          }
          aria-invalid={propKeyError !== undefined || undefined}
          aria-labelledby={propKeyLabelId}
          className={`${INPUT_CLASS} font-mono ${propKeyError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={propKeyId}
          onChange={(event) => {
            const raw = event.target.value;
            setPropKeyText(raw);
            const parsed = decodePropertyKey(raw);

            if (Option.isSome(parsed)) {
              setPropKeyError(undefined);
              commitCondition({ ...condition, propertyKey: parsed.value });
            } else {
              const message = eventPropertyKeyErrorMessage(raw);

              setPropKeyError(message);
            }
          }}
          placeholder="plan"
          spellCheck={false}
          value={propKeyText}
        />
        <QuickPickSuggestions
          activeValue={propKeyText}
          disabled={readOnly}
          label="Known properties"
          onSelect={(key) => {
            const parsed = decodePropertyKey(key);

            if (Option.isSome(parsed)) {
              setPropKeyText(key);
              setPropKeyError(undefined);
              commitCondition({ ...condition, propertyKey: parsed.value });
            }
          }}
          suggestions={propertySuggestions}
        />
        {propKeyError === undefined ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={propKeyErrorId}
            role="alert"
          >
            {propKeyError}
          </p>
        )}
      </div>

      <LabeledSelect
        className={SELECT_CLASS}
        disabled={readOnly}
        items={BRANCH_OPERATOR_LABELS}
        label="Operator"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isBranchOperator(value)) {
            setPropValError(undefined);

            const nextVal = operatorNeedsValue(value)
              ? (condition.value ?? "")
              : null;

            setPropValText(nextVal === null ? "" : String(nextVal));
            commitCondition({
              ...condition,
              operator: value,
              value: nextVal,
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
            aria-describedby={
              propValError === undefined ? undefined : propValErrorId
            }
            aria-invalid={propValError !== undefined || undefined}
            aria-labelledby={propValLabelId}
            className={`${INPUT_CLASS} ${propValError === undefined ? "" : "!ring-kumo-danger"}`}
            disabled={readOnly}
            id={propValId}
            onChange={(event) => {
              const raw = event.target.value;
              setPropValText(raw);
              const parsedValue = parseEventPropertyScalar(raw);

              if (!isValidEventPropertyValue(parsedValue)) {
                const message = "Value cannot contain NUL characters.";

                setPropValError(message);

                return;
              }

              setPropValError(undefined);
              commitCondition({
                ...condition,
                value: parsedValue,
              });
            }}
            value={propValText}
          />
          {propValError === undefined ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={propValErrorId}
              role="alert"
            >
              {propValError}
            </p>
          )}
        </div>
      ) : null}
    </>
  );
};

const MissingSendTrackingBanner = ({
  onEnableSendTracking,
  readOnly,
  targetSend,
  trackingKind,
}: {
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly readOnly: boolean;
  readonly targetSend: AutomationSendStep | undefined;
  readonly trackingKind: "clicks" | "opens";
}) => {
  if (targetSend === undefined) {
    return null;
  }

  const disabled =
    trackingKind === "clicks"
      ? !targetSend.trackClicks
      : !targetSend.trackOpens;

  if (!disabled) {
    return null;
  }

  const targetLabel =
    targetSend.subject.trim() === "" ? "this email" : `“${targetSend.subject}”`;

  const kindWord = trackingKind === "clicks" ? "Click" : "Open";

  return (
    <Banner role="alert" variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="text-xs leading-relaxed">
          {kindWord} tracking is off on {targetLabel}, so every contact will
          take the No path.
        </p>
        {!readOnly && onEnableSendTracking !== undefined ? (
          <Button
            onClick={() => onEnableSendTracking(targetSend, trackingKind)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Turn on {kindWord.toLowerCase()} tracking
          </Button>
        ) : null}
      </div>
    </Banner>
  );
};

const BranchHasTagConditionControl = ({
  condition,
  lookup,
  onChange,
  readOnly,
  step,
  tagOptions,
}: {
  readonly condition: Extract<
    Extract<AutomationStep, { readonly kind: "branch" }>["condition"],
    { readonly kind: "has_tag" }
  >;
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly tagOptions: readonly SearchablePickerOption[];
}) => {
  if (lookup.tags.length === 0) {
    return (
      <p className="text-sm text-kumo-subtle">
        No tags yet. Create a tag under Contacts first.
      </p>
    );
  }

  const tagUnresolved =
    !readOnly && !lookup.tags.some((item) => item.id === condition.tagId);

  return (
    <InspectorSearchableField
      disabled={readOnly}
      emptyMessage="No tags match."
      errorMessage={
        tagUnresolved
          ? "Choose a tag before publishing this automation."
          : undefined
      }
      invalid={tagUnresolved}
      itemPlural="tags"
      itemSingular="tag"
      label="Tag"
      onSelect={(value) => {
        const found = lookup.tags.find((item) => item.id === value);

        if (found !== undefined) {
          onChange({
            ...step,
            condition: { kind: "has_tag", tagId: found.id },
          });
        }
      }}
      options={tagOptions}
      placeholder="Choose a tag"
      searchPlaceholder="Filter tags…"
      value={condition.tagId ?? ""}
    />
  );
};

const BranchConditionFields = ({
  earlierSends,
  eventNames,
  lookup,
  onChange,
  onEnableSendTracking,
  onValidationErrorChange,
  readOnly,
  step,
  syncRevision,
  triggerEventName,
}: {
  readonly earlierSends: readonly AutomationSendStep[];
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly syncRevision: number;
  readonly triggerEventName: typeof EventName.Type | undefined;
}) => {
  const urlId = useId();
  const urlLabelId = useId();
  const urlErrorId = useId();
  const { condition } = step;

  const currentClickedUrl =
    condition.kind === "clicked_step" ? condition.url : null;

  const [clickedUrlText, setClickedUrlText] = useState(currentClickedUrl ?? "");

  const [activeError, setActiveError] = useState<string | undefined>();
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);
  const [prevConditionKind, setPrevConditionKind] = useState(condition.kind);
  const [syncedClickedUrl, setSyncedClickedUrl] = useState(currentClickedUrl);

  if (
    syncedRevision !== syncRevision ||
    prevConditionKind !== condition.kind ||
    syncedClickedUrl !== currentClickedUrl
  ) {
    setSyncedRevision(syncRevision);
    setPrevConditionKind(condition.kind);
    setSyncedClickedUrl(currentClickedUrl);
    setActiveError(undefined);
    setClickedUrlText(currentClickedUrl ?? "");
  }

  useEffect(() => {
    onValidationErrorChange(activeError ?? null);
  }, [activeError, onValidationErrorChange]);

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

  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () => lookup.tags.map((item) => ({ id: item.id, label: item.name })),
    [lookup.tags]
  );

  const fieldItems = useMemo(
    () =>
      toSelectRecord(
        lookup.fields.map((item) => [item.key, item.name] as const)
      ),
    [lookup.fields]
  );

  if (condition.kind === "clicked_step" || condition.kind === "opened_step") {
    if (earlierSends.length === 0) {
      return (
        <p className="text-sm text-kumo-danger" role="alert">
          Add a Send email step before this branch to check clicks or opens.
        </p>
      );
    }

    const targetSend = earlierSends.find((s) => s.id === condition.stepId);
    const trackingKind = condition.kind === "clicked_step" ? "clicks" : "opens";

    return (
      <>
        <LabeledSelect
          className={SELECT_CLASS}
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

        <MissingSendTrackingBanner
          onEnableSendTracking={onEnableSendTracking}
          readOnly={readOnly}
          targetSend={targetSend}
          trackingKind={trackingKind}
        />

        {condition.kind === "clicked_step" ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="text-base font-medium text-kumo-strong"
              htmlFor={urlId}
              id={urlLabelId}
            >
              Specific link URL (optional)
            </label>
            <Input
              aria-describedby={
                activeError === undefined ? undefined : urlErrorId
              }
              aria-invalid={activeError !== undefined || undefined}
              aria-labelledby={urlLabelId}
              className={`${INPUT_CLASS} ${activeError === undefined ? "" : "!ring-kumo-danger"}`}
              disabled={readOnly}
              id={urlId}
              onChange={(event) => {
                const raw = event.target.value;
                setClickedUrlText(raw);
                const trimmed = raw.trim();

                if (trimmed === "") {
                  setActiveError(undefined);
                  setSyncedClickedUrl(null);
                  onChange({
                    ...step,
                    condition: { ...condition, url: null },
                  });
                } else if (isValidHttpUrl(trimmed)) {
                  setActiveError(undefined);
                  setSyncedClickedUrl(trimmed);
                  onChange({
                    ...step,
                    condition: { ...condition, url: trimmed },
                  });
                } else {
                  setActiveError(triggerUrlErrorMessage(trimmed));
                }
              }}
              placeholder="Any tracked link"
              type="url"
              value={clickedUrlText}
            />
            {activeError === undefined ? null : (
              <p
                className="text-xs text-kumo-danger"
                id={urlErrorId}
                role="alert"
              >
                {activeError}
              </p>
            )}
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
    return (
      <BranchHasTagConditionControl
        condition={condition}
        lookup={lookup}
        onChange={onChange}
        readOnly={readOnly}
        step={step}
        tagOptions={tagOptions}
      />
    );
  }

  if (condition.kind === "field_value") {
    return (
      <BranchFieldValueConditionControl
        condition={condition}
        fieldItems={fieldItems}
        lookup={lookup}
        onChange={onChange}
        onErrorChange={setActiveError}
        readOnly={readOnly}
        step={step}
        syncRevision={syncRevision}
      />
    );
  }

  return (
    <BranchEventPropertyConditionControl
      condition={condition}
      eventNames={eventNames}
      onChange={onChange}
      onErrorChange={setActiveError}
      readOnly={readOnly}
      step={step}
      syncRevision={syncRevision}
      triggerEventName={triggerEventName}
    />
  );
};

export const BranchStepInspectorBody = ({
  definition,
  eventNames,
  lookup,
  onChange,
  onEnableSendTracking,
  onValidationErrorChange,
  readOnly,
  step,
  syncRevision = 0,
}: {
  readonly definition: AutomationDefinition;
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly syncRevision?: number;
}) => {
  const earlierSends = useMemo(
    () => earlierSendStepsFor(definition, step.id),
    [definition, step.id]
  );

  const handleConditionKindChange = (nextKind: BranchConditionKind) => {
    if (nextKind === "clicked_step" || nextKind === "opened_step") {
      const targetSend = earlierSends.at(-1);

      if (targetSend === undefined) {
        return;
      }

      if (nextKind === "clicked_step") {
        onChange({
          ...step,
          condition: { kind: "clicked_step", stepId: targetSend.id, url: null },
        });

        return;
      }

      onChange({
        ...step,
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: targetSend.id,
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
        className={SELECT_CLASS}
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
          <LabeledSelect.Option
            disabled={
              earlierSends.length === 0 &&
              (kind === "clicked_step" || kind === "opened_step")
            }
            key={kind}
            value={kind}
          >
            {BRANCH_CONDITION_LABELS[kind]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      {step.condition.kind === "opened_step" ? (
        <MppWarningBanner kind="branch" />
      ) : null}

      <BranchConditionFields
        earlierSends={earlierSends}
        eventNames={eventNames}
        lookup={lookup}
        onChange={onChange}
        onEnableSendTracking={onEnableSendTracking}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={step}
        syncRevision={syncRevision}
        triggerEventName={
          definition.trigger.kind === "event_recorded"
            ? definition.trigger.eventName
            : undefined
        }
      />
    </div>
  );
};
