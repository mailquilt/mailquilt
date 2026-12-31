import { Banner, Button, Input, Switch } from "@cloudflare/kumo";
import {
  EventName,
  EventPropertyKey,
  MAX_AUTOMATION_GOAL_CONDITIONS,
  MAX_WAIT_DURATION_BY_UNIT,
} from "@repo/domain";
import type {
  AutomationDefinition,
  AutomationGoal,
  AutomationGoalCondition,
  AutomationSendStep,
  AutomationStep,
  BranchComparisonOperator,
  EventNameSummary,
  EventPropertyFilter,
} from "@repo/domain";
import { Option, Predicate, Schema } from "effect";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import { LabeledSelect } from "../../audience/labeled-select.tsx";
import { SquareChip } from "../../brand/quilt-block.tsx";
import { PlusIcon, TrashIcon } from "../../icons/icons.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import {
  BRANCH_OPERATOR_LABELS,
  earlierSendStepsFor,
} from "../automation-dag.ts";
import type { AutomationLookup } from "../automation-dag.ts";
import {
  INPUT_CLASS,
  InspectorSearchableField,
  isValidEventPropertyValue,
  isValidHttpUrl,
  MppWarningBanner,
  OpenDetectionRadioGroup,
  QuickPickSuggestions,
  SELECT_CLASS,
  toSelectRecord,
  triggerUrlErrorMessage,
} from "./shared.tsx";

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

const WAIT_EVENT_CONDITION_ITEMS = {
  clicked_step: "Clicked a link in an earlier email",
  event_recorded: "Custom event recorded",
  opened_step: "Opened an earlier email",
} as const;

type WaitConditionKind = keyof typeof WAIT_EVENT_CONDITION_ITEMS;

const WAIT_CONDITION_KINDS: readonly WaitConditionKind[] = [
  "event_recorded",
  "clicked_step",
  "opened_step",
];

const LIST_ACTION_ITEMS: Record<"add_to_list" | "remove_from_list", string> = {
  add_to_list: "Add to list",
  remove_from_list: "Remove from list",
};

const OPERATORS: readonly BranchComparisonOperator[] = [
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

const AB_PRESETS = [50, 80, 90] as const;

const CANONICAL_NUMBER_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u;

const decodeEventName = Schema.decodeUnknownOption(EventName);
const decodePropertyKey = Schema.decodeUnknownOption(EventPropertyKey);

const isWaitUnit = (value: string): value is "days" | "hours" | "minutes" =>
  value === "minutes" || value === "hours" || value === "days";

const isWaitConditionKind = (value: string): value is WaitConditionKind =>
  WAIT_CONDITION_KINDS.some((item) => item === value);

const isOperator = (value: string): value is BranchComparisonOperator =>
  OPERATORS.some((item) => item === value);

const operatorNeedsValue = (operator: BranchComparisonOperator) =>
  operator !== "is_set" && operator !== "is_empty";

const parseScalarValue = (raw: string) => {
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

const validateTimeoutDuration = (
  raw: string,
  unit: "days" | "hours" | "minutes"
) => {
  const maxAmount = MAX_WAIT_DURATION_BY_UNIT[unit];
  const trimmed = raw.trim();
  const parsed = Number(trimmed);

  if (
    trimmed === "" ||
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > maxAmount
  ) {
    return {
      error: `Enter a whole number between 1 and ${maxAmount}.`,
      ok: false as const,
    };
  }

  return { amount: parsed, ok: true as const };
};

const propertyFiltersMatch = (
  left: EventPropertyFilter | null,
  right: EventPropertyFilter | null
) => {
  if (left === null || right === null) {
    return left === right;
  }

  return (
    left.propertyKey === right.propertyKey &&
    left.operator === right.operator &&
    Object.is(left.value, right.value)
  );
};

const OptionalPropertyFilterEditor = ({
  disabled,
  filter,
  onChange,
  onErrorChange,
  syncRevision = 0,
}: {
  readonly disabled: boolean;
  readonly filter: EventPropertyFilter | null;
  readonly onChange: (next: EventPropertyFilter | null) => void;
  readonly onErrorChange: (message: string | undefined) => void;
  readonly syncRevision?: number;
}) => {
  const keyId = useId();
  const keyLabelId = useId();
  const keyErrorId = useId();
  const valueId = useId();
  const valueLabelId = useId();
  const valueErrorId = useId();

  const [syncedRevision, setSyncedRevision] = useState(syncRevision);
  const [syncedFilter, setSyncedFilter] = useState(filter);

  const [keyText, setKeyText] = useState(
    filter === null ? "" : String(filter.propertyKey)
  );

  const [valText, setValText] = useState(
    filter === null || filter.value === null ? "" : String(filter.value)
  );

  const [keyError, setKeyError] = useState<string | undefined>();
  const [valError, setValError] = useState<string | undefined>();

  if (
    syncedRevision !== syncRevision ||
    !propertyFiltersMatch(syncedFilter, filter)
  ) {
    setSyncedRevision(syncRevision);
    setSyncedFilter(filter);
    setKeyText(filter === null ? "" : String(filter.propertyKey));
    setValText(
      filter === null || filter.value === null ? "" : String(filter.value)
    );
    setKeyError(undefined);
    setValError(undefined);
  }

  const commitFilter = (next: EventPropertyFilter | null) => {
    setSyncedFilter(next);
    onChange(next);
  };

  useEffect(() => {
    onErrorChange(filter === null ? undefined : (keyError ?? valError));
  }, [filter, keyError, onErrorChange, valError]);

  return (
    <div className="flex flex-col gap-2.5 border-t border-kumo-hairline pt-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-kumo-strong">
            Filter by event property
          </p>
          <p className="text-xs text-kumo-subtle">
            Optional. Require a property value on the event.
          </p>
        </div>
        <Switch
          aria-label="Filter by event property"
          checked={filter !== null}
          disabled={disabled}
          onCheckedChange={(checked) => {
            setKeyError(undefined);
            setValError(undefined);

            if (checked) {
              setKeyText("plan");
              setValText("pro");
              commitFilter({
                operator: "eq",
                propertyKey: EventPropertyKey.make("plan"),
                value: "pro",
              });
            } else {
              setKeyText("");
              setValText("");
              commitFilter(null);
            }
          }}
        />
      </div>

      {filter === null ? null : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label
              className="text-base font-medium text-kumo-strong"
              htmlFor={keyId}
              id={keyLabelId}
            >
              Property name
            </label>
            <Input
              aria-describedby={keyError === undefined ? undefined : keyErrorId}
              aria-invalid={keyError !== undefined || undefined}
              aria-labelledby={keyLabelId}
              className={`${INPUT_CLASS} font-mono ${keyError === undefined ? "" : "!ring-kumo-danger"}`}
              disabled={disabled}
              id={keyId}
              onChange={(event) => {
                const raw = event.target.value;
                setKeyText(raw);
                const parsed = decodePropertyKey(raw);

                if (Option.isSome(parsed)) {
                  setKeyError(undefined);
                  commitFilter({ ...filter, propertyKey: parsed.value });
                } else {
                  setKeyError("Enter a valid event property key.");
                }
              }}
              placeholder="plan"
              spellCheck={false}
              value={keyText}
            />
            {keyError === undefined ? null : (
              <p
                className="text-xs text-kumo-danger"
                id={keyErrorId}
                role="alert"
              >
                {keyError}
              </p>
            )}
          </div>

          <LabeledSelect
            className={SELECT_CLASS}
            disabled={disabled}
            items={BRANCH_OPERATOR_LABELS}
            label="Operator"
            onValueChange={(value) => {
              if (Predicate.isString(value) && isOperator(value)) {
                setValError(undefined);

                const nextVal = operatorNeedsValue(value)
                  ? (filter.value ?? "")
                  : null;

                setValText(nextVal === null ? "" : String(nextVal));
                commitFilter({ ...filter, operator: value, value: nextVal });
              }
            }}
            value={filter.operator}
          >
            {OPERATORS.map((op) => (
              <LabeledSelect.Option key={op} value={op}>
                {BRANCH_OPERATOR_LABELS[op]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>

          {operatorNeedsValue(filter.operator) ? (
            <div className="flex flex-col gap-1.5">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={valueId}
                id={valueLabelId}
              >
                Value
              </label>
              <Input
                aria-describedby={
                  valError === undefined ? undefined : valueErrorId
                }
                aria-invalid={valError !== undefined || undefined}
                aria-labelledby={valueLabelId}
                className={`${INPUT_CLASS} ${valError === undefined ? "" : "!ring-kumo-danger"}`}
                disabled={disabled}
                id={valueId}
                onChange={(event) => {
                  const raw = event.target.value;
                  setValText(raw);
                  const parsed = parseScalarValue(raw);

                  if (!isValidEventPropertyValue(parsed)) {
                    setValError("Value cannot contain NUL characters.");

                    return;
                  }

                  setValError(undefined);
                  commitFilter({ ...filter, value: parsed });
                }}
                value={valText}
              />
              {valError === undefined ? null : (
                <p
                  className="text-xs text-kumo-danger"
                  id={valueErrorId}
                  role="alert"
                >
                  {valError}
                </p>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};

const WaitForEventDeliveryConfig = ({
  condition,
  earlierSends,
  onChange,
  onEnableSendTracking,
  onUrlErrorChange,
  onUrlTextChange,
  readOnly,
  sendItems,
  step,
  targetSend,
  urlError,
  urlText,
}: {
  readonly condition: Extract<
    Extract<AutomationStep, { readonly kind: "wait_for_event" }>["condition"],
    { readonly kind: "clicked_step" | "opened_step" }
  >;
  readonly earlierSends: readonly AutomationSendStep[];
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "wait_for_event" }>
  ) => void;
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly onUrlErrorChange: (error: string | undefined) => void;
  readonly onUrlTextChange: (text: string) => void;
  readonly readOnly: boolean;
  readonly sendItems: Readonly<Record<string, string>>;
  readonly step: Extract<AutomationStep, { readonly kind: "wait_for_event" }>;
  readonly targetSend: AutomationSendStep | undefined;
  readonly urlError: string | undefined;
  readonly urlText: string;
}) => {
  const urlId = useId();
  const urlLabelId = useId();
  const urlErrorId = useId();

  if (earlierSends.length === 0) {
    return (
      <p className="text-sm text-kumo-danger" role="alert">
        Add a Send email step before this wait step to correlate clicks or opens
        on this run.
      </p>
    );
  }

  const missingTracking =
    targetSend !== undefined &&
    ((condition.kind === "clicked_step" && !targetSend.trackClicks) ||
      (condition.kind === "opened_step" && !targetSend.trackOpens));

  return (
    <>
      <LabeledSelect
        className={SELECT_CLASS}
        disabled={readOnly}
        items={sendItems}
        label="Email from this run"
        onValueChange={(value) => {
          const found = earlierSends.find((s) => s.id === value);

          if (found !== undefined) {
            onChange({
              ...step,
              condition: {
                ...condition,
                stepId: found.id,
              },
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

      {missingTracking && targetSend !== undefined ? (
        <Banner role="alert" variant="alert">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
            <p className="text-xs leading-relaxed">
              {condition.kind === "clicked_step" ? "Click" : "Open"} tracking is
              off on “
              {targetSend.subject.trim() === ""
                ? "this email"
                : targetSend.subject}
              ”, so contacts will always time out.
            </p>
            {!readOnly && onEnableSendTracking !== undefined ? (
              <Button
                onClick={() =>
                  onEnableSendTracking(
                    targetSend,
                    condition.kind === "clicked_step" ? "clicks" : "opens"
                  )
                }
                size="sm"
                type="button"
                variant="secondary"
              >
                Turn on {condition.kind === "clicked_step" ? "click" : "open"}{" "}
                tracking
              </Button>
            ) : null}
          </div>
        </Banner>
      ) : null}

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
            aria-describedby={urlError === undefined ? undefined : urlErrorId}
            aria-invalid={urlError !== undefined || undefined}
            aria-labelledby={urlLabelId}
            className={`${INPUT_CLASS} ${urlError === undefined ? "" : "!ring-kumo-danger"}`}
            disabled={readOnly}
            id={urlId}
            onChange={(event) => {
              const raw = event.target.value;
              onUrlTextChange(raw);
              const trimmed = raw.trim();

              if (trimmed === "") {
                onUrlErrorChange(undefined);
                onChange({
                  ...step,
                  condition: { ...condition, url: null },
                });
              } else if (isValidHttpUrl(trimmed)) {
                onUrlErrorChange(undefined);
                onChange({
                  ...step,
                  condition: { ...condition, url: trimmed },
                });
              } else {
                onUrlErrorChange(triggerUrlErrorMessage(trimmed));
              }
            }}
            placeholder="Any tracked link"
            type="url"
            value={urlText}
          />
          {urlError === undefined ? (
            <p className="text-xs text-kumo-subtle">
              Only verified human clicks on this run’s delivery wake this step.
              Scanner and bot clicks are ignored.
            </p>
          ) : (
            <p
              className="text-xs text-kumo-danger"
              id={urlErrorId}
              role="alert"
            >
              {urlError}
            </p>
          )}
        </div>
      ) : (
        <>
          <MppWarningBanner kind="branch" />
          <OpenDetectionRadioGroup
            disabled={readOnly}
            excludeMachineOpens={condition.excludeMachineOpens}
            onChange={(excludeMachineOpens) =>
              onChange({
                ...step,
                condition: {
                  ...condition,
                  excludeMachineOpens,
                },
              })
            }
          />
        </>
      )}
    </>
  );
};

type WaitForEventStep = Extract<
  AutomationStep,
  { readonly kind: "wait_for_event" }
>;

const waitForEventConditionSnapshot = (
  condition: WaitForEventStep["condition"]
) => ({
  eventName: condition.kind === "event_recorded" ? condition.eventName : null,
  kind: condition.kind,
  url: condition.kind === "clicked_step" ? condition.url : null,
});

const useWaitForEventInspectorState = ({
  onChange,
  onValidationErrorChange,
  step,
  syncRevision,
}: {
  readonly onChange: (next: WaitForEventStep) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly step: WaitForEventStep;
  readonly syncRevision: number;
}) => {
  const currentCondition = waitForEventConditionSnapshot(step.condition);
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);

  const [syncedConditionState, setSyncedConditionState] = useState(
    () => currentCondition
  );

  const [syncedTimeout, setSyncedTimeout] = useState(() => ({
    amount: step.timeout.amount,
    unit: step.timeout.unit,
  }));

  const [eventText, setEventText] = useState(
    currentCondition.eventName === null
      ? "order_placed"
      : String(currentCondition.eventName)
  );

  const [urlText, setUrlText] = useState(currentCondition.url ?? "");
  const [timeoutText, setTimeoutText] = useState(String(step.timeout.amount));

  const [timeoutUnit, setTimeoutUnit] = useState<"days" | "hours" | "minutes">(
    step.timeout.unit
  );

  const [eventError, setEventError] = useState<string | undefined>();
  const [urlError, setUrlError] = useState<string | undefined>();
  const [filterError, setFilterError] = useState<string | undefined>();
  const [timeoutError, setTimeoutError] = useState<string | undefined>();

  const forceSync = syncedRevision !== syncRevision;
  const kindChanged = syncedConditionState.kind !== currentCondition.kind;

  const eventChanged =
    forceSync ||
    kindChanged ||
    syncedConditionState.eventName !== currentCondition.eventName;

  const urlChanged =
    forceSync ||
    kindChanged ||
    syncedConditionState.url !== currentCondition.url;

  if (eventChanged || urlChanged) {
    if (eventChanged) {
      setEventText(
        currentCondition.eventName === null
          ? "order_placed"
          : String(currentCondition.eventName)
      );
      setEventError(undefined);
    }

    if (urlChanged) {
      setUrlText(currentCondition.url ?? "");
      setUrlError(undefined);
    }

    if (forceSync || kindChanged) {
      setFilterError(undefined);
    }

    setSyncedConditionState(currentCondition);
  }

  if (
    forceSync ||
    syncedTimeout.amount !== step.timeout.amount ||
    syncedTimeout.unit !== step.timeout.unit
  ) {
    setSyncedTimeout({
      amount: step.timeout.amount,
      unit: step.timeout.unit,
    });
    setTimeoutText(String(step.timeout.amount));
    setTimeoutUnit(step.timeout.unit);
    setTimeoutError(undefined);
  }

  if (forceSync) {
    setSyncedRevision(syncRevision);
  }

  useEffect(() => {
    onValidationErrorChange(
      eventError ?? urlError ?? filterError ?? timeoutError ?? null
    );
  }, [
    eventError,
    filterError,
    onValidationErrorChange,
    timeoutError,
    urlError,
  ]);

  const commitStep = (next: WaitForEventStep) => {
    setSyncedConditionState(waitForEventConditionSnapshot(next.condition));
    setSyncedTimeout({
      amount: next.timeout.amount,
      unit: next.timeout.unit,
    });
    onChange(next);
  };

  return {
    commitStep,
    eventError,
    eventText,
    setEventError,
    setEventText,
    setFilterError,
    setTimeoutError,
    setTimeoutText,
    setTimeoutUnit,
    setUrlError,
    setUrlText,
    timeoutError,
    timeoutText,
    timeoutUnit,
    urlError,
    urlText,
  };
};

export const WaitForEventStepInspectorBody = ({
  definition,
  eventNames,
  onChange,
  onEnableSendTracking,
  onValidationErrorChange,
  readOnly,
  step,
  syncRevision = 0,
}: {
  readonly definition: AutomationDefinition;
  readonly eventNames: readonly EventNameSummary[];
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "wait_for_event" }>
  ) => void;
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "wait_for_event" }>;
  readonly syncRevision?: number;
}) => {
  const eventId = useId();
  const eventLabelId = useId();
  const eventErrorId = useId();
  const timeoutAmountId = useId();
  const timeoutLabelId = useId();
  const timeoutErrorId = useId();

  const earlierSends = useMemo(
    () => earlierSendStepsFor(definition, step.id),
    [definition, step.id]
  );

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

  const eventSuggestions = useMemo(
    () => eventNames.map((entry) => String(entry.name)),
    [eventNames]
  );

  const {
    commitStep,
    eventError,
    eventText,
    setEventError,
    setEventText,
    setFilterError,
    setTimeoutError,
    setTimeoutText,
    setTimeoutUnit,
    setUrlError,
    setUrlText,
    timeoutError,
    timeoutText,
    timeoutUnit,
    urlError,
    urlText,
  } = useWaitForEventInspectorState({
    onChange,
    onValidationErrorChange,
    step,
    syncRevision,
  });

  const handleConditionKindChange = (nextKind: WaitConditionKind) => {
    setEventError(undefined);
    setUrlError(undefined);
    setFilterError(undefined);

    if (nextKind === "event_recorded") {
      const parsed =
        Option.getOrNull(decodeEventName(eventText)) ??
        EventName.make("order_placed");

      setEventText(String(parsed));
      commitStep({
        ...step,
        condition: {
          eventName: parsed,
          kind: "event_recorded",
          propertyFilter: null,
        },
      });

      return;
    }

    const firstSend = earlierSends.at(-1);

    if (firstSend === undefined) {
      return;
    }

    if (nextKind === "clicked_step") {
      setUrlText("");
      commitStep({
        ...step,
        condition: {
          kind: "clicked_step",
          stepId: firstSend.id,
          url: null,
        },
      });

      return;
    }

    commitStep({
      ...step,
      condition: {
        excludeMachineOpens: true,
        kind: "opened_step",
        stepId: firstSend.id,
      },
    });
  };

  const { condition } = step;

  const targetSend =
    condition.kind === "clicked_step" || condition.kind === "opened_step"
      ? earlierSends.find((s) => s.id === condition.stepId)
      : undefined;

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className={SELECT_CLASS}
        disabled={readOnly}
        items={WAIT_EVENT_CONDITION_ITEMS}
        label="Wait for"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isWaitConditionKind(value)) {
            handleConditionKindChange(value);
          }
        }}
        value={condition.kind}
      >
        <LabeledSelect.Option value="event_recorded">
          Custom event recorded
        </LabeledSelect.Option>
        <LabeledSelect.Option
          disabled={earlierSends.length === 0}
          value="clicked_step"
        >
          Clicked a link in an earlier email
        </LabeledSelect.Option>
        <LabeledSelect.Option
          disabled={earlierSends.length === 0}
          value="opened_step"
        >
          Opened an earlier email
        </LabeledSelect.Option>
      </LabeledSelect>

      {condition.kind === "event_recorded" ? (
        <>
          <div className="flex flex-col gap-1.5">
            <label
              className="text-base font-medium text-kumo-strong"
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
              className={`${INPUT_CLASS} font-mono ${eventError === undefined ? "" : "!ring-kumo-danger"}`}
              disabled={readOnly}
              id={eventId}
              onChange={(event) => {
                const raw = event.target.value;
                setEventText(raw);
                const parsed = decodeEventName(raw);

                if (Option.isNone(parsed)) {
                  setEventError(
                    "Use lowercase letters, numbers, dots, underscores, or hyphens."
                  );
                } else {
                  setEventError(undefined);
                  commitStep({
                    ...step,
                    condition: {
                      ...condition,
                      eventName: parsed.value,
                    },
                  });
                }
              }}
              placeholder="order_placed"
              spellCheck={false}
              value={eventText}
            />
            <QuickPickSuggestions
              activeValue={eventText}
              disabled={readOnly}
              label="Recent events"
              onSelect={(name) => {
                const parsed = decodeEventName(name);

                if (Option.isSome(parsed)) {
                  setEventText(name);
                  setEventError(undefined);
                  commitStep({
                    ...step,
                    condition: {
                      ...condition,
                      eventName: parsed.value,
                    },
                  });
                }
              }}
              suggestions={eventSuggestions}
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

          <OptionalPropertyFilterEditor
            disabled={readOnly}
            filter={condition.propertyFilter}
            onChange={(nextFilter) => {
              commitStep({
                ...step,
                condition: {
                  ...condition,
                  propertyFilter: nextFilter,
                },
              });
            }}
            onErrorChange={setFilterError}
            syncRevision={syncRevision}
          />
        </>
      ) : (
        <WaitForEventDeliveryConfig
          condition={condition}
          earlierSends={earlierSends}
          onChange={commitStep}
          onEnableSendTracking={onEnableSendTracking}
          onUrlErrorChange={setUrlError}
          onUrlTextChange={setUrlText}
          readOnly={readOnly}
          sendItems={sendItems}
          step={step}
          targetSend={targetSend}
          urlError={urlError}
          urlText={urlText}
        />
      )}

      <div className="flex flex-col gap-1.5 border-t border-kumo-hairline pt-4">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={timeoutAmountId}
          id={timeoutLabelId}
        >
          Timeout after
        </label>
        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
          <Input
            aria-describedby={
              timeoutError === undefined ? undefined : timeoutErrorId
            }
            aria-invalid={timeoutError !== undefined || undefined}
            aria-labelledby={timeoutLabelId}
            className={`${INPUT_CLASS} tabular-nums ${timeoutError === undefined ? "" : "!ring-kumo-danger"}`}
            disabled={readOnly}
            id={timeoutAmountId}
            max={MAX_WAIT_DURATION_BY_UNIT[timeoutUnit]}
            min={1}
            onChange={(event) => {
              const raw = event.target.value;
              setTimeoutText(raw);
              const checked = validateTimeoutDuration(raw, timeoutUnit);

              if (!checked.ok) {
                setTimeoutError(checked.error);

                return;
              }

              setTimeoutError(undefined);
              commitStep({
                ...step,
                timeout: {
                  amount: checked.amount,
                  kind: "duration",
                  unit: timeoutUnit,
                },
              });
            }}
            type="number"
            value={timeoutText}
          />
          <LabeledSelect
            aria-label="Timeout unit"
            className={SELECT_CLASS}
            disabled={readOnly}
            items={WAIT_UNIT_ITEMS}
            onValueChange={(value) => {
              if (Predicate.isString(value) && isWaitUnit(value)) {
                setTimeoutUnit(value);

                const checked = validateTimeoutDuration(timeoutText, value);

                if (!checked.ok) {
                  setTimeoutError(checked.error);

                  return;
                }

                setTimeoutError(undefined);
                commitStep({
                  ...step,
                  timeout: {
                    amount: checked.amount,
                    kind: "duration",
                    unit: value,
                  },
                });
              }
            }}
            value={timeoutUnit}
          >
            {WAIT_UNITS.map((unit) => (
              <LabeledSelect.Option key={unit.value} value={unit.value}>
                {unit.label}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
        {timeoutError === undefined ? (
          <p className="text-xs text-kumo-subtle">
            If the event happens before timeout, the run takes Matched.
            Otherwise it takes Timed out.
          </p>
        ) : (
          <p
            className="text-xs text-kumo-danger"
            id={timeoutErrorId}
            role="alert"
          >
            {timeoutError}
          </p>
        )}
      </div>
    </div>
  );
};

export const ListStepInspectorBody = ({
  lookup,
  onChange,
  readOnly,
  step,
}: {
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<
      AutomationStep,
      { readonly kind: "add_to_list" | "remove_from_list" }
    >
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<
    AutomationStep,
    { readonly kind: "add_to_list" | "remove_from_list" }
  >;
}) => {
  const listOptions = useMemo<readonly SearchablePickerOption[]>(
    () => lookup.lists.map((item) => ({ id: item.id, label: item.name })),
    [lookup.lists]
  );

  const selectedList = lookup.lists.find((item) => item.id === step.listId);
  const listUnresolved = !readOnly && selectedList === undefined;

  const listErrorMessage =
    step.kind === "add_to_list"
      ? "Choose a destination list before publishing this automation."
      : "Choose a list to remove contacts from before publishing this automation.";

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className={SELECT_CLASS}
        disabled={readOnly}
        items={LIST_ACTION_ITEMS}
        label="Action"
        onValueChange={(value) => {
          if (value === "add_to_list" || value === "remove_from_list") {
            onChange({ ...step, kind: value });
          }
        }}
        value={step.kind}
      >
        <LabeledSelect.Option value="add_to_list">
          Add to list
        </LabeledSelect.Option>
        <LabeledSelect.Option value="remove_from_list">
          Remove from list
        </LabeledSelect.Option>
      </LabeledSelect>

      {lookup.lists.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No lists yet. Create a list under Audience first.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <InspectorSearchableField
            disabled={readOnly}
            emptyMessage="No lists match."
            errorMessage={listUnresolved ? listErrorMessage : undefined}
            invalid={listUnresolved}
            itemPlural="lists"
            itemSingular="list"
            label="List"
            onSelect={(value) => {
              const found = lookup.lists.find((item) => item.id === value);

              if (found !== undefined) {
                onChange({ ...step, listId: found.id });
              }
            }}
            options={listOptions}
            placeholder="Choose a list"
            searchPlaceholder="Filter lists…"
            value={step.listId ?? ""}
          />

          {selectedList === undefined ? null : (
            <div className="flex flex-wrap items-center gap-1.5">
              <SquareChip>{selectedList.name}</SquareChip>
              {selectedList.doubleOptIn && step.kind === "add_to_list" ? (
                <SquareChip>Double opt-in</SquareChip>
              ) : null}
            </div>
          )}

          <p className="text-xs text-kumo-subtle">
            {step.kind === "add_to_list"
              ? "Contacts who opted out, are suppressed, or previously unsubscribed from this list are never re-subscribed."
              : "Marks the contact’s subscription on this list as unsubscribed and logs a consent event."}
          </p>
        </div>
      )}
    </div>
  );
};

export const AbSplitStepInspectorBody = ({
  onChange,
  onValidationErrorChange,
  readOnly,
  step,
  syncRevision = 0,
}: {
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "ab_split" }>
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "ab_split" }>;
  readonly syncRevision?: number;
}) => {
  const inputId = useId();
  const labelId = useId();
  const errorId = useId();
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);
  const [syncedPct, setSyncedPct] = useState(step.percentageA);
  const [pctText, setPctText] = useState(String(step.percentageA));
  const [pctError, setPctError] = useState<string | undefined>();

  if (syncedRevision !== syncRevision || syncedPct !== step.percentageA) {
    setSyncedRevision(syncRevision);
    setSyncedPct(step.percentageA);
    setPctText(String(step.percentageA));
    setPctError(undefined);
  }

  useEffect(() => {
    onValidationErrorChange(pctError ?? null);
  }, [onValidationErrorChange, pctError]);

  const percentageB = 100 - step.percentageA;

  const applyPct = (nextPct: number) => {
    setSyncedPct(nextPct);
    setPctText(String(nextPct));
    setPctError(undefined);
    onChange({ ...step, percentageA: nextPct });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={inputId}
          id={labelId}
        >
          Path A percentage
        </label>
        <Input
          aria-describedby={pctError === undefined ? undefined : errorId}
          aria-invalid={pctError !== undefined || undefined}
          aria-labelledby={labelId}
          className={`${INPUT_CLASS} tabular-nums ${pctError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={inputId}
          max={99}
          min={1}
          onChange={(event) => {
            const raw = event.target.value;
            setPctText(raw);
            const parsed = Number(raw.trim());

            if (
              raw.trim() === "" ||
              !Number.isInteger(parsed) ||
              parsed < 1 ||
              parsed > 99
            ) {
              setPctError("Enter a whole number between 1 and 99.");

              return;
            }

            setSyncedPct(parsed);
            setPctError(undefined);
            onChange({ ...step, percentageA: parsed });
          }}
          type="number"
          value={pctText}
        />
        {pctError === undefined ? null : (
          <p className="text-xs text-kumo-danger" id={errorId} role="alert">
            {pctError}
          </p>
        )}
      </div>

      {readOnly ? null : (
        <div className="flex flex-wrap gap-2">
          {AB_PRESETS.map((preset) => (
            <Button
              className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              key={preset}
              onClick={() => applyPct(preset)}
              size="sm"
              type="button"
              variant={step.percentageA === preset ? "primary" : "secondary"}
            >
              {preset}% / {100 - preset}%
            </Button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1.5 rounded-lg border border-kumo-hairline bg-kumo-elevated p-3">
        <div className="flex items-center justify-between text-xs font-medium text-kumo-strong tabular-nums">
          <span>Path A: {step.percentageA}%</span>
          <span>Path B: {percentageB}%</span>
        </div>
        <svg
          aria-hidden="true"
          className="h-2 w-full overflow-hidden rounded-xs"
          preserveAspectRatio="none"
          viewBox="0 0 100 8"
        >
          <rect className="fill-kumo-tint" height="8" width="100" x="0" y="0" />
          <rect
            className="fill-(--mq-block-ink)"
            height="8"
            width={step.percentageA}
            x="0"
            y="0"
          />
        </svg>
        <p className="text-xs text-kumo-subtle">
          Each contact is assigned randomly when they reach this step. The
          chosen path is recorded in Run step history.
        </p>
      </div>
    </div>
  );
};

let nextGoalRowId = 1;

const allocateGoalRowId = () => {
  const id = nextGoalRowId;
  nextGoalRowId += 1;

  return id;
};

const GoalConditionRow = ({
  canRemove,
  condition,
  eventSuggestions,
  index,
  onChange,
  onErrorChange,
  onRemove,
  readOnly,
  rowId,
  syncRevision,
}: {
  readonly canRemove: boolean;
  readonly condition: AutomationGoalCondition;
  readonly eventSuggestions: readonly string[];
  readonly index: number;
  readonly onChange: (next: AutomationGoalCondition) => void;
  readonly onErrorChange: (rowId: number, message: string | undefined) => void;
  readonly onRemove: () => void;
  readonly readOnly: boolean;
  readonly rowId: number;
  readonly syncRevision: number;
}) => {
  const inputId = useId();
  const labelId = useId();
  const errorId = useId();
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);
  const [syncedEventName, setSyncedEventName] = useState(condition.eventName);
  const [nameText, setNameText] = useState(String(condition.eventName));
  const [nameError, setNameError] = useState<string | undefined>();
  const [filterError, setFilterError] = useState<string | undefined>();

  if (
    syncedRevision !== syncRevision ||
    syncedEventName !== condition.eventName
  ) {
    setSyncedRevision(syncRevision);
    setSyncedEventName(condition.eventName);
    setNameText(String(condition.eventName));
    setNameError(undefined);
  }

  const commitEventName = (nextName: typeof EventName.Type) => {
    setSyncedEventName(nextName);
    onChange({ ...condition, eventName: nextName });
  };

  useEffect(() => {
    onErrorChange(rowId, nameError ?? filterError);
  }, [filterError, nameError, onErrorChange, rowId]);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-kumo-hairline bg-kumo-elevated p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-kumo-subtle">
          Goal event {index + 1}
        </span>
        {!readOnly && canRemove ? (
          <Button
            aria-label={`Remove goal event ${index + 1}`}
            className="size-6.5 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
            onClick={onRemove}
            size="sm"
            type="button"
            variant="ghost"
          >
            <TrashIcon aria-hidden="true" className="size-3.5" />
          </Button>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={inputId}
          id={labelId}
        >
          Event name
        </label>
        <Input
          aria-describedby={nameError === undefined ? undefined : errorId}
          aria-invalid={nameError !== undefined || undefined}
          aria-labelledby={labelId}
          className={`${INPUT_CLASS} font-mono ${nameError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={inputId}
          onChange={(event) => {
            const raw = event.target.value;
            setNameText(raw);
            const parsed = decodeEventName(raw);

            if (Option.isNone(parsed)) {
              setNameError(
                "Use lowercase letters, numbers, dots, underscores, or hyphens."
              );
            } else {
              setNameError(undefined);
              commitEventName(parsed.value);
            }
          }}
          placeholder="order_placed"
          spellCheck={false}
          value={nameText}
        />
        <QuickPickSuggestions
          activeValue={nameText}
          disabled={readOnly}
          label="Recent events"
          onSelect={(name) => {
            const parsed = decodeEventName(name);

            if (Option.isSome(parsed)) {
              setNameText(name);
              setNameError(undefined);
              commitEventName(parsed.value);
            }
          }}
          suggestions={eventSuggestions}
        />
        {nameError === undefined ? null : (
          <p className="text-xs text-kumo-danger" id={errorId} role="alert">
            {nameError}
          </p>
        )}
      </div>

      <OptionalPropertyFilterEditor
        disabled={readOnly}
        filter={condition.propertyFilter}
        onChange={(nextFilter) =>
          onChange({ ...condition, propertyFilter: nextFilter })
        }
        onErrorChange={setFilterError}
        syncRevision={syncRevision}
      />
    </div>
  );
};

export const GoalInspectorBody = ({
  eventNames,
  goal,
  onChange,
  onValidationErrorChange,
  readOnly,
  syncRevision = 0,
}: {
  readonly eventNames: readonly EventNameSummary[];
  readonly goal: AutomationGoal | null;
  readonly onChange: (next: AutomationGoal | null) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly syncRevision?: number;
}) => {
  const conditionCount = goal?.conditions.length ?? 0;

  const [rowIds, setRowIds] = useState<readonly number[]>(() =>
    Array.from({ length: conditionCount }, allocateGoalRowId)
  );

  const [rowErrors, setRowErrors] = useState<
    Readonly<Record<number, string | undefined>>
  >({});

  if (rowIds.length !== conditionCount) {
    if (conditionCount === 0) {
      setRowIds([]);
      setRowErrors({});
    } else if (rowIds.length < conditionCount) {
      setRowIds([
        ...rowIds,
        ...Array.from(
          { length: conditionCount - rowIds.length },
          allocateGoalRowId
        ),
      ]);
    } else {
      const kept = rowIds.slice(0, conditionCount);
      const keptSet = new Set(kept);

      setRowIds(kept);
      setRowErrors((prev) =>
        Object.fromEntries(
          Object.entries(prev).filter(([key]) => keptSet.has(Number(key)))
        )
      );
    }
  }

  const eventSuggestions = useMemo(
    () => eventNames.map((entry) => String(entry.name)),
    [eventNames]
  );

  const handleRowErrorChange = useCallback(
    (rowId: number, message: string | undefined) => {
      setRowErrors((prev) =>
        prev[rowId] === message ? prev : { ...prev, [rowId]: message }
      );
    },
    []
  );

  useEffect(() => {
    if (goal === null) {
      onValidationErrorChange(null);

      return;
    }

    const activeIds = new Set(rowIds);

    const firstError = Object.entries(rowErrors).find(
      ([key, msg]) => activeIds.has(Number(key)) && msg !== undefined
    )?.[1];

    onValidationErrorChange(firstError ?? null);
  }, [goal, onValidationErrorChange, rowErrors, rowIds]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-kumo-strong">
            Exit when goal event occurs
          </p>
          <p className="text-xs text-kumo-subtle">
            Stops active and waiting runs early as Goal met so no further emails
            are sent.
          </p>
        </div>
        <Switch
          aria-label="Exit when goal event occurs"
          checked={goal !== null}
          disabled={readOnly}
          onCheckedChange={(checked) => {
            setRowErrors({});

            if (checked) {
              setRowIds([allocateGoalRowId()]);
              onChange({
                conditions: [
                  {
                    eventName: EventName.make("order_placed"),
                    kind: "event_recorded",
                    propertyFilter: null,
                  },
                ],
              });
            } else {
              setRowIds([]);
              onChange(null);
            }
          }}
        />
      </div>

      {goal === null ? (
        <p className="text-xs leading-relaxed text-kumo-subtle">
          When turned on, any matching Contact Event (such as{" "}
          <code className="mq-inline-mono">order_placed</code> or{" "}
          <code className="mq-inline-mono">plan_upgraded</code>) exits this
          contact’s active or waiting run immediately.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {goal.conditions.map((condition, index) => {
            const rowId = rowIds[index];

            if (rowId === undefined) {
              return null;
            }

            return (
              <GoalConditionRow
                canRemove={goal.conditions.length > 1}
                condition={condition}
                eventSuggestions={eventSuggestions}
                index={index}
                key={rowId}
                onChange={(nextCond) => {
                  const nextConditions = goal.conditions.map((item, idx) =>
                    idx === index ? nextCond : item
                  );

                  onChange({ conditions: nextConditions });
                }}
                onErrorChange={handleRowErrorChange}
                onRemove={() => {
                  setRowIds((prev) => prev.filter((id) => id !== rowId));
                  setRowErrors((prev) =>
                    Object.fromEntries(
                      Object.entries(prev).filter(
                        ([key]) => Number(key) !== rowId
                      )
                    )
                  );

                  const remaining = goal.conditions.filter(
                    (_item, idx) => idx !== index
                  );

                  onChange(
                    remaining.length === 0 ? null : { conditions: remaining }
                  );
                }}
                readOnly={readOnly}
                rowId={rowId}
                syncRevision={syncRevision}
              />
            );
          })}

          {!readOnly &&
          goal.conditions.length < MAX_AUTOMATION_GOAL_CONDITIONS ? (
            <Button
              className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              icon={PlusIcon}
              onClick={() => {
                setRowIds((prev) => [...prev, allocateGoalRowId()]);
                onChange({
                  conditions: [
                    ...goal.conditions,
                    {
                      eventName: EventName.make("plan_upgraded"),
                      kind: "event_recorded",
                      propertyFilter: null,
                    },
                  ],
                });
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Add another goal event
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
};
