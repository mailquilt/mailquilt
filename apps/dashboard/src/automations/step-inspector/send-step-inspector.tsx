import { Button, Input, Switch } from "@cloudflare/kumo";
import { loadBlocksDocument } from "@mailquilt/core";
import type { BlocksDocument } from "@mailquilt/editor";
import {
  CampaignPreheader,
  CampaignSubject,
  MailAddress,
  MAX_CAMPAIGN_PREHEADER_LENGTH,
  SenderNameInput,
  TemplateDocument,
} from "@repo/domain";
import type {
  AutomationId,
  AutomationSendFormat,
  AutomationSendStep,
  ContactField,
  Organization,
  ProviderConnectionId,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { LabeledSelect } from "../../audience/labeled-select.tsx";
import { SquareChip } from "../../brand/quilt-block.tsx";
import { AppleLintNotice } from "../../campaigns/apple-lint-notice.tsx";
import { EmailClipMeter } from "../../campaigns/email-clip-meter.tsx";
import { EyeIcon, PencilSimpleIcon } from "../../icons/icons.tsx";
import { useInstanceStatus } from "../../instance/instance-api.ts";
import type { useDialog } from "../../layout/action-dialog.tsx";
import { sendingDomainStatusForEmail } from "../automation-dag.ts";
import type { AutomationLookup } from "../automation-dag.ts";
import {
  effectiveSendStepHtml,
  SendStepEmailEditorDialog,
  SendStepPreviewDialog,
  SendStepTemplatePickerDialog,
  SendStepTestDialog,
} from "../send-email-dialogs.tsx";
import {
  INPUT_CLASS,
  resolveAutomationDefaultConnection,
  SELECT_CLASS,
  toSelectRecord,
} from "./shared.tsx";

const DEFAULT_PROVIDER_SENTINEL = "__org_default__";

const decodeSubject = Schema.decodeUnknownOption(CampaignSubject);
const decodePreheader = Schema.decodeUnknownOption(CampaignPreheader);

const decodeMail = Schema.decodeUnknownOption(MailAddress);

const decodeSenderName = Schema.decodeUnknownOption(SenderNameInput);

const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

export const loadStepDocument = (step: AutomationSendStep) => {
  if (step.document === null) {
    return null;
  }

  const loaded = loadBlocksDocument(step.document);

  return loaded.ok ? loaded.document : null;
};

export const encodeStepDocument = (document: BlocksDocument | null) =>
  document === null ? null : Option.getOrNull(decodeTemplateDocument(document));

const sendStepValidationMessage = ({
  fromEmailValid,
  fromNameValid,
  preheaderValid,
  replyToValid,
  subjectValid,
}: {
  readonly fromEmailValid: boolean;
  readonly fromNameValid: boolean;
  readonly preheaderValid: boolean;
  readonly replyToValid: boolean;
  readonly subjectValid: boolean;
}) => {
  if (!subjectValid) {
    return "Enter a subject line before saving.";
  }

  if (!preheaderValid) {
    return "Enter a valid preheader before saving.";
  }

  if (!fromNameValid) {
    return "Enter a valid sender name before saving.";
  }

  if (!fromEmailValid) {
    return "Enter a valid From address before saving.";
  }

  if (!replyToValid) {
    return "Enter a valid Reply-to address before saving.";
  }

  return null;
};

const SendingDomainHint = ({
  domainsCount,
  domainStatus,
  errorId,
  fromEmailUnset,
  fromEmailValid,
  readOnly,
}: {
  readonly domainsCount: number;
  readonly domainStatus: ReturnType<typeof sendingDomainStatusForEmail>;
  readonly errorId: string;
  readonly fromEmailUnset: boolean;
  readonly fromEmailValid: boolean;
  readonly readOnly: boolean;
}) => {
  if (fromEmailUnset) {
    if (readOnly) {
      return (
        <p className="text-xs text-kumo-subtle">
          No sender address configured.
        </p>
      );
    }

    return (
      <p className="text-xs text-kumo-danger" id={errorId} role="alert">
        Enter a verified sender address before publishing.
      </p>
    );
  }

  const fromEmailValidBlock = !fromEmailValid;

  if (fromEmailValidBlock) {
    return (
      <p className="text-xs text-kumo-danger" id={errorId} role="alert">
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

  if (
    (domainStatus.status === "unchecked" ||
      domainStatus.status === "not_ready") &&
    domainStatus.domain !== "" &&
    domainsCount > 0
  ) {
    const detail =
      domainStatus.status === "unchecked"
        ? `Sending domain ${domainStatus.domain} hasn’t been checked yet. Publishing will check its DNS records live.`
        : `Sending domain ${domainStatus.domain} failed its last DNS check. Publishing will re-check its DNS records live.`;

    return (
      <p className="text-xs text-(--mq-warning-text)">
        {detail}{" "}
        <Link
          className="underline underline-offset-2 hover:text-kumo-strong"
          to="/domains"
        >
          Check DNS records
        </Link>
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

const SendStepProviderAndTracking = ({
  dependentBranches,
  lookup,
  onChange,
  providerItems,
  readOnly,
  step,
}: {
  readonly dependentBranches: {
    readonly clicks: boolean;
    readonly opens: boolean;
  };
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationSendStep) => void;
  readonly providerItems: Record<string, string>;
  readonly readOnly: boolean;
  readonly step: AutomationSendStep;
}) => (
  <>
    <div className="flex flex-col gap-1.5">
      <LabeledSelect
        className={SELECT_CLASS}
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
        Override this automation’s provider connection for this email only.
      </p>
    </div>

    <div className="flex flex-col divide-y divide-kumo-hairline">
      <div className="flex flex-col gap-1.5 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-kumo-strong">
              Track link clicks
            </p>
            <p className="text-xs text-kumo-subtle">
              Required for downstream click branch and wait steps.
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
        {!step.trackClicks && dependentBranches.clicks ? (
          <p className="text-xs text-kumo-danger" role="alert">
            A downstream branch or wait step checks clicks on this email and
            will always take the No or Timed out path while click tracking is
            off.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5 py-2.5">
        <div className="flex items-center justify-between gap-3">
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
        {!step.trackOpens && dependentBranches.opens ? (
          <p className="text-xs text-kumo-danger" role="alert">
            A downstream branch or wait step checks opens on this email and will
            always take the No or Timed out path while open tracking is off.
          </p>
        ) : null}
      </div>
    </div>
  </>
);

const SendStepSenderFields = ({
  domainsCount,
  domainStatus,
  fromEmailText,
  fromEmailUnset,
  fromEmailValid,
  fromNameText,
  fromNameValid,
  onFromEmailChange,
  onFromNameChange,
  onReplyToChange,
  readOnly,
  replyToText,
  replyToValid,
}: {
  readonly domainsCount: number;
  readonly domainStatus: ReturnType<typeof sendingDomainStatusForEmail>;
  readonly fromEmailText: string;
  readonly fromEmailUnset: boolean;
  readonly fromEmailValid: boolean;
  readonly fromNameText: string;
  readonly fromNameValid: boolean;
  readonly onFromEmailChange: (raw: string) => void;
  readonly onFromNameChange: (raw: string) => void;
  readonly onReplyToChange: (raw: string) => void;
  readonly readOnly: boolean;
  readonly replyToText: string;
  readonly replyToValid: boolean;
}) => {
  const fromNameId = useId();
  const fromNameLabelId = useId();
  const fromNameErrorId = useId();
  const fromEmailId = useId();
  const fromEmailLabelId = useId();
  const fromEmailErrorId = useId();
  const replyToId = useId();
  const replyToLabelId = useId();
  const replyToErrorId = useId();

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={fromNameId}
            id={fromNameLabelId}
          >
            From name
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <Input
          aria-describedby={fromNameValid ? undefined : fromNameErrorId}
          aria-invalid={!fromNameValid || undefined}
          aria-labelledby={fromNameLabelId}
          className={`${INPUT_CLASS} ${fromNameValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fromNameId}
          onChange={(event) => onFromNameChange(event.target.value)}
          placeholder="Fernhill Coffee"
          value={fromNameText}
        />
        {fromNameValid ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={fromNameErrorId}
            role="alert"
          >
            Enter a valid sender name before publishing.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={fromEmailId}
          id={fromEmailLabelId}
        >
          From address
        </label>
        <Input
          aria-describedby={
            fromEmailValid && !(fromEmailUnset && !readOnly)
              ? undefined
              : fromEmailErrorId
          }
          aria-invalid={
            !fromEmailValid || (fromEmailUnset && !readOnly) || undefined
          }
          aria-labelledby={fromEmailLabelId}
          className={`${INPUT_CLASS} ${fromEmailValid && !(fromEmailUnset && !readOnly) ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fromEmailId}
          onChange={(event) => onFromEmailChange(event.target.value)}
          placeholder="hello@example.com"
          type="email"
          value={fromEmailText}
        />
        <SendingDomainHint
          domainsCount={domainsCount}
          domainStatus={domainStatus}
          errorId={fromEmailErrorId}
          fromEmailUnset={fromEmailUnset}
          fromEmailValid={fromEmailValid}
          readOnly={readOnly}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={replyToId}
            id={replyToLabelId}
          >
            Reply-to address
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <Input
          aria-describedby={replyToValid ? undefined : replyToErrorId}
          aria-invalid={!replyToValid || undefined}
          aria-labelledby={replyToLabelId}
          className={`${INPUT_CLASS} ${replyToValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={replyToId}
          onChange={(event) => onReplyToChange(event.target.value)}
          placeholder="replies@example.com"
          type="email"
          value={replyToText}
        />
        {replyToValid ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={replyToErrorId}
            role="alert"
          >
            Enter a valid reply-to email address.
          </p>
        )}
      </div>
    </>
  );
};

const SendStepPreheaderField = ({
  onPreheaderChange,
  preheaderText,
  preheaderValid,
  readOnly,
}: {
  readonly onPreheaderChange: (raw: string) => void;
  readonly preheaderText: string;
  readonly preheaderValid: boolean;
  readonly readOnly: boolean;
}) => {
  const preheaderId = useId();
  const preheaderLabelId = useId();
  const preheaderHintId = useId();
  const preheaderErrorId = useId();

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={preheaderId}
          id={preheaderLabelId}
        >
          Preheader
        </label>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {preheaderText.trim().length > 0
            ? `${preheaderText.trim().length} / ${MAX_CAMPAIGN_PREHEADER_LENGTH}`
            : "Optional"}
        </span>
      </div>
      <Input
        aria-describedby={preheaderValid ? preheaderHintId : preheaderErrorId}
        aria-invalid={!preheaderValid || undefined}
        aria-labelledby={preheaderLabelId}
        className={`${INPUT_CLASS} ${preheaderValid ? "" : "!ring-kumo-danger"}`}
        disabled={readOnly}
        id={preheaderId}
        onChange={(event) => onPreheaderChange(event.target.value)}
        placeholder="Short preview beside the subject line"
        value={preheaderText}
      />
      {preheaderValid ? (
        <p className="text-xs text-kumo-subtle" id={preheaderHintId}>
          Preview text shown next to the subject line. Excluded from plain text.
        </p>
      ) : (
        <p
          className="text-xs text-kumo-danger"
          id={preheaderErrorId}
          role="alert"
        >
          Use a single line of at most {MAX_CAMPAIGN_PREHEADER_LENGTH}{" "}
          characters.
        </p>
      )}
    </div>
  );
};

const computeSendStepFieldValidity = ({
  allowEmptyFromEmail,
  fromEmailText,
  fromNameText,
  preheaderText,
  replyToText,
  subjectText,
}: {
  readonly allowEmptyFromEmail: boolean;
  readonly fromEmailText: string;
  readonly fromNameText: string;
  readonly preheaderText: string;
  readonly replyToText: string;
  readonly subjectText: string;
}) => ({
  fromEmailValid:
    (allowEmptyFromEmail && fromEmailText.trim() === "") ||
    Option.isSome(decodeMail(fromEmailText)),
  fromNameValid:
    fromNameText.trim() === "" || Option.isSome(decodeSenderName(fromNameText)),
  preheaderValid:
    preheaderText.trim() === "" ||
    Option.isSome(decodePreheader(preheaderText)),
  replyToValid:
    replyToText.trim() === "" || Option.isSome(decodeMail(replyToText)),
  subjectValid: Option.isSome(decodeSubject(subjectText)),
});

interface SendStepSyncedFields {
  readonly fromEmail: AutomationSendStep["fromEmail"];
  readonly fromName: AutomationSendStep["fromName"];
  readonly preheader: AutomationSendStep["preheader"];
  readonly replyTo: AutomationSendStep["replyTo"];
  readonly subject: AutomationSendStep["subject"];
}

const sendStepSyncedFieldsOf = (step: AutomationSendStep) =>
  ({
    fromEmail: step.fromEmail,
    fromName: step.fromName,
    preheader: step.preheader,
    replyTo: step.replyTo,
    subject: step.subject,
  }) satisfies SendStepSyncedFields;

const sendStepSyncedFieldsEqual = (
  left: SendStepSyncedFields,
  right: SendStepSyncedFields
) =>
  left.subject === right.subject &&
  left.preheader === right.preheader &&
  left.fromName === right.fromName &&
  left.fromEmail === right.fromEmail &&
  left.replyTo === right.replyTo;

const hasLocalSendStepEdit = ({
  fromEmailText,
  fromNameText,
  preheaderText,
  replyToText,
  step,
  subjectText,
}: {
  readonly fromEmailText: string;
  readonly fromNameText: string;
  readonly preheaderText: string;
  readonly replyToText: string;
  readonly step: AutomationSendStep;
  readonly subjectText: string;
}) =>
  subjectText !== step.subject ||
  preheaderText !== (step.preheader ?? "") ||
  fromNameText !== (step.fromName ?? "") ||
  fromEmailText !== (step.fromEmail ?? "") ||
  replyToText !== (step.replyTo ?? "");

interface SendStepTextValues {
  readonly fromEmailText: string;
  readonly fromNameText: string;
  readonly preheaderText: string;
  readonly replyToText: string;
  readonly subjectText: string;
}

const textValuesFromFields = (fields: SendStepSyncedFields) =>
  ({
    fromEmailText: fields.fromEmail ?? "",
    fromNameText: fields.fromName ?? "",
    preheaderText: fields.preheader ?? "",
    replyToText: fields.replyTo ?? "",
    subjectText: fields.subject,
  }) satisfies SendStepTextValues;

const reconcileSendStepTexts = (
  currentTexts: SendStepTextValues,
  previousFields: SendStepSyncedFields,
  nextFields: SendStepSyncedFields,
  forceSync: boolean
) =>
  ({
    fromEmailText:
      forceSync || previousFields.fromEmail !== nextFields.fromEmail
        ? (nextFields.fromEmail ?? "")
        : currentTexts.fromEmailText,
    fromNameText:
      forceSync || previousFields.fromName !== nextFields.fromName
        ? (nextFields.fromName ?? "")
        : currentTexts.fromNameText,
    preheaderText:
      forceSync || previousFields.preheader !== nextFields.preheader
        ? (nextFields.preheader ?? "")
        : currentTexts.preheaderText,
    replyToText:
      forceSync || previousFields.replyTo !== nextFields.replyTo
        ? (nextFields.replyTo ?? "")
        : currentTexts.replyToText,
    subjectText:
      forceSync || previousFields.subject !== nextFields.subject
        ? nextFields.subject
        : currentTexts.subjectText,
  }) satisfies SendStepTextValues;

const useSendStepDraftFields = ({
  onChange,
  onValidationErrorChange,
  readOnly,
  step,
  syncRevision,
}: {
  readonly onChange: (next: AutomationSendStep) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: AutomationSendStep;
  readonly syncRevision: number;
}) => {
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);

  const [syncedStepFields, setSyncedStepFields] = useState(() =>
    sendStepSyncedFieldsOf(step)
  );

  const [texts, setTexts] = useState(() =>
    textValuesFromFields(sendStepSyncedFieldsOf(step))
  );

  const currentFields = sendStepSyncedFieldsOf(step);
  const forceSync = syncedRevision !== syncRevision;

  if (
    forceSync ||
    !sendStepSyncedFieldsEqual(syncedStepFields, currentFields)
  ) {
    setTexts((prev) =>
      reconcileSendStepTexts(prev, syncedStepFields, currentFields, forceSync)
    );
    setSyncedRevision(syncRevision);
    setSyncedStepFields(currentFields);
  }

  const commitStep = (next: AutomationSendStep) => {
    setSyncedStepFields(sendStepSyncedFieldsOf(next));
    onChange(next);
  };

  const fromEmailUnset =
    step.fromEmail === null && texts.fromEmailText.trim() === "";

  const validity = computeSendStepFieldValidity({
    allowEmptyFromEmail: step.fromEmail === null,
    ...texts,
  });

  const hasLocalFieldEdit = hasLocalSendStepEdit({
    ...texts,
    step,
  });

  const validationError =
    readOnly || !hasLocalFieldEdit ? null : sendStepValidationMessage(validity);

  useEffect(() => {
    onValidationErrorChange(validationError);
  }, [onValidationErrorChange, validationError]);

  return {
    commitStep,
    fromEmailUnset,
    setFromEmailText: (value: string) =>
      setTexts((prev) => ({ ...prev, fromEmailText: value })),
    setFromNameText: (value: string) =>
      setTexts((prev) => ({ ...prev, fromNameText: value })),
    setPreheaderText: (value: string) =>
      setTexts((prev) => ({ ...prev, preheaderText: value })),
    setReplyToText: (value: string) =>
      setTexts((prev) => ({ ...prev, replyToText: value })),
    setSubjectText: (value: string) =>
      setTexts((prev) => ({ ...prev, subjectText: value })),
    ...texts,
    ...validity,
  };
};

export const SendStepInspectorBody = ({
  automationProviderConnectionId,
  copiedTemplateName,
  dependentBranches,
  isEventTriggered = false,
  lookup,
  onChange,
  onOpenEditor,
  onOpenPreview,
  onOpenTemplatePicker,
  onOpenTestSend,
  onValidationErrorChange,
  organization,
  readOnly,
  step,
  syncRevision = 0,
}: {
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly copiedTemplateName: string | undefined;
  readonly dependentBranches: {
    readonly clicks: boolean;
    readonly opens: boolean;
  };
  readonly isEventTriggered?: boolean;
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationSendStep) => void;
  readonly onOpenEditor: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenPreview: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTemplatePicker: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTestSend: (trigger: HTMLButtonElement | null) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly organization: Organization;
  readonly readOnly: boolean;
  readonly step: AutomationSendStep;
  readonly syncRevision?: number;
}) => {
  const instanceStatus = useInstanceStatus();
  const subjectId = useId();
  const subjectLabelId = useId();
  const subjectErrorId = useId();

  const editBtnRef = useRef<HTMLButtonElement>(null);
  const templateBtnRef = useRef<HTMLButtonElement>(null);
  const previewBtnRef = useRef<HTMLButtonElement>(null);
  const testBtnRef = useRef<HTMLButtonElement>(null);

  const {
    commitStep,
    fromEmailText,
    fromEmailUnset,
    fromEmailValid,
    fromNameText,
    fromNameValid,
    preheaderText,
    preheaderValid,
    replyToText,
    replyToValid,
    setFromEmailText,
    setFromNameText,
    setPreheaderText,
    setReplyToText,
    setSubjectText,
    subjectText,
    subjectValid,
  } = useSendStepDraftFields({
    onChange,
    onValidationErrorChange,
    readOnly,
    step,
    syncRevision,
  });

  const domainStatus = useMemo(
    () => sendingDomainStatusForEmail(fromEmailText, lookup.domains),
    [fromEmailText, lookup.domains]
  );

  const defaultConn = resolveAutomationDefaultConnection(
    lookup,
    automationProviderConnectionId
  );

  const providerItems = useMemo(
    () =>
      toSelectRecord([
        [
          DEFAULT_PROVIDER_SENTINEL,
          defaultConn === undefined
            ? "Automation default"
            : `Automation default: ${defaultConn.name}`,
        ],
        ...lookup.connections.map((conn) => [conn.id, conn.name] as const),
      ]),
    [defaultConn, lookup.connections]
  );

  const effectiveHtml = useMemo(
    () => effectiveSendStepHtml(step, organization),
    [organization, step]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={subjectId}
          id={subjectLabelId}
        >
          Subject
        </label>
        <Input
          aria-describedby={subjectValid ? undefined : subjectErrorId}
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
              commitStep({ ...step, subject: parsed.value });
            }
          }}
          placeholder="Enter a subject line"
          value={subjectText}
        />
        {subjectValid ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={subjectErrorId}
            role="alert"
          >
            Enter a subject line before publishing.
          </p>
        )}
        {subjectValid && isEventTriggered ? (
          <p className="text-xs text-kumo-subtle">
            Supports event tags like{" "}
            <code className="mq-inline-mono">{"{{ event.order_id }}"}</code>{" "}
            with{" "}
            <code className="mq-inline-mono">
              | default: &quot;your order&quot;
            </code>
            .
          </p>
        ) : null}
      </div>

      <SendStepPreheaderField
        onPreheaderChange={(raw) => {
          setPreheaderText(raw);

          if (raw.trim() === "") {
            commitStep({ ...step, preheader: null });

            return;
          }

          const parsed = decodePreheader(raw);

          if (Option.isSome(parsed)) {
            commitStep({ ...step, preheader: parsed.value });
          }
        }}
        preheaderText={preheaderText}
        preheaderValid={preheaderValid}
        readOnly={readOnly}
      />

      <SendStepSenderFields
        domainsCount={lookup.domains.length}
        domainStatus={domainStatus}
        fromEmailText={fromEmailText}
        fromEmailUnset={fromEmailUnset}
        fromEmailValid={fromEmailValid}
        fromNameText={fromNameText}
        fromNameValid={fromNameValid}
        onFromEmailChange={(raw) => {
          setFromEmailText(raw);
          const parsed = decodeMail(raw);

          if (Option.isSome(parsed)) {
            commitStep({ ...step, fromEmail: parsed.value });
          }
        }}
        onFromNameChange={(raw) => {
          setFromNameText(raw);

          if (raw.trim() === "") {
            commitStep({ ...step, fromName: null });

            return;
          }

          const parsed = decodeSenderName(raw);

          if (Option.isSome(parsed)) {
            commitStep({ ...step, fromName: parsed.value });
          }
        }}
        onReplyToChange={(raw) => {
          setReplyToText(raw);

          if (raw.trim() === "") {
            commitStep({ ...step, replyTo: null });

            return;
          }

          const parsed = decodeMail(raw);

          if (Option.isSome(parsed)) {
            commitStep({ ...step, replyTo: parsed.value });
          }
        }}
        readOnly={readOnly}
        replyToText={replyToText}
        replyToValid={replyToValid}
      />

      <div className="flex flex-col gap-2.5 border-y border-kumo-hairline py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-kumo-strong">
              Email content
            </span>
            {step.format === "markdown" ? (
              <SquareChip>Markdown</SquareChip>
            ) : null}
          </div>
          {copiedTemplateName === undefined ? null : (
            <span className="text-xs text-kumo-subtle">
              Copied from {copiedTemplateName}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-kumo-subtle">
          This step owns its own copy of the email content. Editing it will not
          change any template.
        </p>

        <div className="flex flex-col gap-2">
          {readOnly ? null : (
            <Button
              className="w-full justify-center max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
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
                className="w-full justify-center px-2.5 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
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
              className={`w-full justify-center px-2.5 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base ${readOnly ? "col-span-2" : ""}`}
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
          <Button
            className="w-full justify-center max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            onClick={() => onOpenTestSend(testBtnRef.current)}
            ref={testBtnRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            Send test
          </Button>
        </div>

        <EmailClipMeter
          compact
          html={effectiveHtml}
          organization={organization}
          preheader={step.preheader}
          publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
          targetKind="automation"
          trackClicks={step.trackClicks}
          trackOpens={step.trackOpens}
        />
        <AppleLintNotice html={effectiveHtml} />
      </div>

      <SendStepProviderAndTracking
        dependentBranches={dependentBranches}
        lookup={lookup}
        onChange={onChange}
        providerItems={providerItems}
        readOnly={readOnly}
        step={step}
      />
    </div>
  );
};

export const SendStepModalSuite = ({
  automationId,
  document,
  draftProviderConnectionId,
  editorOpen,
  fields,
  onCloseEditor,
  onSaveEditor,
  onTemplatePicked,
  organization,
  previewDialog,
  step,
  subDialogTriggerRef,
  templateDialog,
  testDialog,
}: {
  readonly automationId: AutomationId;
  readonly document: BlocksDocument | null;
  readonly draftProviderConnectionId?: ProviderConnectionId | null;
  readonly editorOpen: boolean;
  readonly fields: readonly ContactField[];
  readonly onCloseEditor: () => void;
  readonly onSaveEditor: (next: {
    readonly document: BlocksDocument | null;
    readonly format: AutomationSendFormat;
    readonly html: string;
    readonly markdown: string | null;
    readonly text: string | null;
  }) => void;
  readonly onTemplatePicked: (copied: {
    readonly document: BlocksDocument | null;
    readonly format: AutomationSendFormat;
    readonly html: string;
    readonly markdown: string | null;
    readonly subject: string | null;
    readonly templateName: string;
    readonly text: string | null;
  }) => void;
  readonly organization: Organization;
  readonly previewDialog: ReturnType<typeof useDialog>;
  readonly step: AutomationSendStep;
  readonly subDialogTriggerRef: React.RefObject<HTMLElement | null>;
  readonly templateDialog: ReturnType<typeof useDialog>;
  readonly testDialog: ReturnType<typeof useDialog>;
}) => (
  <>
    <SendStepTemplatePickerDialog
      finalFocus={subDialogTriggerRef}
      key={templateDialog.key}
      onExited={templateDialog.handleExited}
      onOpenChange={templateDialog.handleOpenChange}
      onPicked={onTemplatePicked}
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
      step={step}
    />

    <SendStepTestDialog
      automationId={automationId}
      draftProviderConnectionId={draftProviderConnectionId}
      finalFocus={subDialogTriggerRef}
      key={testDialog.key}
      onExited={testDialog.handleExited}
      onOpenChange={testDialog.handleOpenChange}
      open={testDialog.open}
      organization={organization}
      step={step}
    />

    <SendStepEmailEditorDialog
      fields={fields}
      finalFocus={subDialogTriggerRef}
      initialDocument={document}
      key={step.id}
      onClose={onCloseEditor}
      onSave={onSaveEditor}
      open={editorOpen}
      organization={organization}
      step={step}
    />
  </>
);
