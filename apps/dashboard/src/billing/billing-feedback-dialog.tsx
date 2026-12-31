import { Banner, Input } from "@cloudflare/kumo";
import { BillingFeedbackReasonSchema } from "@repo/domain";
import type {
  BillingFeedbackContext,
  BillingFeedbackReason,
  OrganizationId,
} from "@repo/domain";
import { Option, Schema } from "effect";
import { useId, useRef, useState } from "react";

import { WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useSubmitBillingFeedback } from "./billing-api.ts";

const MAX_FEEDBACK_NOTE_LENGTH = 500;

interface ReasonOption {
  readonly label: string;
  readonly value: BillingFeedbackReason;
}

const TRIAL_EXPIRED_REASONS: readonly ReasonOption[] = [
  {
    label: "Provider or DNS setup took too long",
    value: "provider_dns_friction",
  },
  { label: "Pricing didn’t fit my send volume", value: "pricing" },
  { label: "Missing a feature I need", value: "missing_feature" },
  { label: "Just evaluating or not ready yet", value: "just_evaluating" },
  { label: "Switched to another email tool", value: "switched_tool" },
];

const PRE_CANCEL_REASONS: readonly ReasonOption[] = [
  { label: "Send volume dropped or project paused", value: "volume_paused" },
  { label: "Pricing didn’t match our usage", value: "pricing" },
  { label: "Missing a feature we need", value: "missing_feature" },
  {
    label: "Deliverability or provider setup friction",
    value: "provider_dns_friction",
  },
  { label: "Moving to another email platform", value: "switched_tool" },
];

const decodeFeedbackReason = Schema.decodeUnknownOption(
  BillingFeedbackReasonSchema
);

const dialogCopyFor = (
  context: BillingFeedbackContext,
  deleteShortDate: string | null | undefined
) => {
  if (context === "pre_cancel") {
    return {
      actionLabel: "Submit and open billing",
      busyLabel: "Submitting…",
      description:
        "One quick answer helps us improve Mailquilt. You can skip this and go straight to billing.",
      dismissLabel: "Skip to billing",
      errorDetail:
        "Your selection is still here. Try again or skip to billing.",
      reasons: PRE_CANCEL_REASONS,
      title: "Before you cancel",
    };
  }

  return {
    actionLabel: "Send feedback",
    busyLabel: "Sending…",
    description:
      deleteShortDate === null || deleteShortDate === undefined
        ? "One quick answer helps us fix what matters."
        : `One quick answer helps us fix what matters. Your contacts stay exportable until ${deleteShortDate}.`,
    dismissLabel: "Cancel",
    errorDetail:
      "Your selection is still here. Try again or close this dialog.",
    reasons: TRIAL_EXPIRED_REASONS,
    title: "What held you back?",
  };
};

/**
 * Hosted-only dialog collecting an optional structured reason and short note
 * after trial expiry or before opening the billing portal to cancel.
 */
export const BillingFeedbackDialog = ({
  context,
  deleteShortDate,
  finalFocus,
  onExited,
  onOpenChange,
  onProceed,
  open,
  organizationId,
}: {
  readonly context: BillingFeedbackContext;
  readonly deleteShortDate?: string | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onProceed?: () => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
}) => {
  const formId = useId();
  const reasonErrorId = useId();
  const noteInputId = useId();
  const noteLabelId = useId();
  const noteHintId = useId();
  const radioContainerRef = useRef<HTMLFieldSetElement>(null);
  const submitFeedback = useSubmitBillingFeedback(organizationId);
  const toasts = useConfirmationToast();

  const [reasonCode, setReasonCode] = useState<BillingFeedbackReason | null>(
    null
  );

  const [note, setNote] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);

  const copy = dialogCopyFor(context, deleteShortDate);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (submitFeedback.isPending) {
      return;
    }

    if (reasonCode === null) {
      setReasonError("Select a reason before submitting.");
      radioContainerRef.current?.querySelector("input")?.focus();

      return;
    }

    setReasonError(null);
    const trimmedNote = note.trim();

    const payload =
      trimmedNote === ""
        ? { context, reasonCode }
        : { context, note: trimmedNote, reasonCode };

    submitFeedback.mutate(payload, {
      onSuccess: () => {
        toasts.add({ title: "Thanks for the feedback" });
        onOpenChange(false);
        onProceed?.();
      },
    });
  };

  return (
    <ActionDialog
      actionLabel={copy.actionLabel}
      busy={submitFeedback.isPending}
      busyLabel={copy.busyLabel}
      description={copy.description}
      dismissLabel={copy.dismissLabel}
      finalFocus={finalFocus}
      formId={formId}
      onDismissPress={context === "pre_cancel" ? onProceed : undefined}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={copy.title}
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <fieldset
          aria-describedby={reasonError === null ? undefined : reasonErrorId}
          className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
          ref={radioContainerRef}
        >
          <CardRadioGroup
            disabled={submitFeedback.isPending}
            onValueChange={(next) => {
              const parsed = decodeFeedbackReason(next);

              if (Option.isSome(parsed)) {
                setReasonCode(parsed.value);
                setReasonError(null);

                if (submitFeedback.isError) {
                  submitFeedback.reset();
                }
              }
            }}
            value={reasonCode ?? ""}
          >
            <Radio.Legend className="sr-only">Reason</Radio.Legend>
            {copy.reasons.map((option) => (
              <Radio.Item
                key={option.value}
                label={option.label}
                value={option.value}
              />
            ))}
          </CardRadioGroup>
          {reasonError === null ? null : (
            <p
              className="text-sm font-medium text-(--mq-danger-text)"
              id={reasonErrorId}
              role="alert"
            >
              {reasonError}
            </p>
          )}
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={noteInputId}
            id={noteLabelId}
          >
            Anything specific? (optional)
          </label>
          <Input
            aria-describedby={noteHintId}
            aria-labelledby={noteLabelId}
            className="h-9 w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            disabled={submitFeedback.isPending}
            id={noteInputId}
            maxLength={MAX_FEEDBACK_NOTE_LENGTH}
            onChange={(event) => {
              setNote(event.target.value);

              if (submitFeedback.isError) {
                submitFeedback.reset();
              }
            }}
            type="text"
            value={note}
          />
          <p className="text-xs text-kumo-subtle" id={noteHintId}>
            Don’t include passwords or personal details.
          </p>
        </div>

        {submitFeedback.isError ? (
          <Banner
            description={copy.errorDetail}
            icon={<WarningCircleIcon />}
            role="alert"
            title="Couldn’t send feedback"
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
