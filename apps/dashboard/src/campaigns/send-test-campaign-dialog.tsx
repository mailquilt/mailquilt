import { Banner, Input } from "@cloudflare/kumo";
import {
  ContactIdSchema,
  MailAddress,
  RateLimited,
  SendFailed,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import type { Campaign, Organization, TestEmailSent } from "@repo/domain";
import { Option, Schema } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { domainOf } from "../domains/dns-records.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { useContactPicker } from "./campaign-contact-picker.ts";
import { useSendCampaignTest } from "./campaigns-api.ts";
import { ContactPickerSelect, ContactPickerStatus } from "./contact-picker.tsx";
import { dnsProblemOf } from "./send-campaign-dialog.tsx";

const SECONDS_PER_MINUTE = 60;
const decodeRecipientEmail = Schema.decodeUnknownOption(MailAddress);

const failureMessageOf = (error: Error, campaign: Campaign) =>
  matchApiError(error, {
    fallback: (failure) => {
      const dns = dnsProblemOf(failure, "No test email was sent.");

      if (dns !== undefined) {
        return dns;
      }

      if (failure instanceof SendFailed) {
        return failure.detail.trim() === ""
          ? "The provider refused the test email."
          : `The provider couldn’t send the test email: ${failure.detail}`;
      }

      return "Mailquilt couldn’t reach its server. Check your connection, then try again.";
    },
    overrides: {
      CampaignNotFound:
        "This campaign no longer exists. Someone may have deleted it.",
      CampaignSenderRequired:
        "Choose a From email address before sending a test email.",
      ContactNotFound:
        "The chosen contact no longer exists. Choose another or use sample values.",
      OrganizationSuspended:
        "Sending for this organization is suspended. Contact your instance administrator before sending test emails.",
      ProviderConnectionNotFound:
        "The provider connection for this campaign was deleted. Edit the draft to choose another.",
      RateLimited: (failure) => {
        if (failure instanceof RateLimited) {
          const minutes = Math.max(
            1,
            Math.ceil(failure.retryAfterSeconds / SECONDS_PER_MINUTE)
          );

          return `You’ve sent ${TEST_EMAIL_LIMIT.max} test emails in the last ${TEST_EMAIL_LIMIT.minutes} minutes. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
        }

        return "Too many requests. Wait a moment and try again.";
      },
      SendingDomainNotReady:
        campaign.from === null
          ? "The campaign’s sending domain hasn’t passed its DKIM and DMARC checks yet."
          : `${domainOf(campaign.from.email)} hasn’t passed its DKIM and DMARC checks yet.`,
      SendingDomainRequired:
        campaign.from === null
          ? "Add a sending domain before sending a test email."
          : `Add ${domainOf(campaign.from.email)} as a sending domain before sending a test email.`,
      SignInRequired:
        "You’ve been signed out. Sign in again, then send a test email.",
    },
  });

type Outcome =
  | {
      readonly attempt: number;
      readonly kind: "failed";
      readonly message: string;
    }
  | {
      readonly attempt: number;
      readonly kind: "sent";
      readonly sent: TestEmailSent;
      readonly to: string;
    };

/**
 * Sends a test copy of a Campaign to the chosen email address (defaulting to
 * the signed-in member's own address), with an optional Contact selector for
 * merge-tag substitution. Give it `useDialog`'s `key` and `handleExited` so
 * each opening starts fresh.
 */
export const SendTestCampaignDialog = ({
  campaign,
  connectionName,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  campaign: Campaign;
  connectionName: string;
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const account = useAccount();
  const formId = useId();
  const recipientId = useId();
  const recipientLabelId = useId();
  const recipientHintId = useId();
  const recipientErrorId = useId();
  const recipientRef = useRef<HTMLInputElement>(null);
  const successRef = useRef<HTMLOutputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const attemptRef = useRef(0);
  const send = useSendCampaignTest(organization.id, campaign.id);
  const picker = useContactPicker(organization.id, open);
  const chosenContact = picker.selectedContact;

  const [recipient, setRecipient] = useState(account.email);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>();

  const sent = outcome?.kind === "sent";

  const recipientDescribedBy =
    recipientError === null
      ? recipientHintId
      : `${recipientHintId} ${recipientErrorId}`;

  const sendTest = () => {
    if (send.isPending) {
      return;
    }

    const decoded = decodeRecipientEmail(recipient.trim());

    if (Option.isNone(decoded)) {
      setRecipientError("Enter a valid email address.");
      recipientRef.current?.focus();

      return;
    }

    attemptRef.current += 1;
    const currentAttempt = attemptRef.current;
    setRecipientError(null);
    setOutcome(undefined);

    const payload =
      chosenContact === undefined
        ? { to: decoded.value }
        : {
            contactId: ContactIdSchema.make(chosenContact.id),
            to: decoded.value,
          };

    send.mutate(payload, {
      onError: (error) =>
        setOutcome({
          attempt: currentAttempt,
          kind: "failed",
          message: failureMessageOf(error, campaign),
        }),
      onSettled: () => {
        requestAnimationFrame(() =>
          (successRef.current ?? errorRef.current)?.focus()
        );
      },
      onSuccess: (result) =>
        setOutcome({
          attempt: currentAttempt,
          kind: "sent",
          sent: result,
          to: decoded.value,
        }),
    });
  };

  return (
    <ActionDialog
      actionLabel={sent ? "Send another" : "Send test"}
      busy={send.isPending}
      description={`Sends through ${connectionName} with [Test] added to the subject. Draft status and campaign counts won’t change.`}
      dismissLabel={sent ? "Done" : "Cancel"}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={recipientRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Send a test email"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          sendTest();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={recipientId}
            id={recipientLabelId}
          >
            Recipient email
          </label>
          <Input
            aria-describedby={recipientDescribedBy}
            aria-invalid={recipientError !== null || undefined}
            aria-labelledby={recipientLabelId}
            autoComplete="email"
            className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id={recipientId}
            onChange={(event) => {
              setRecipient(event.target.value);

              if (recipientError !== null) {
                setRecipientError(null);
              }

              if (outcome !== undefined) {
                setOutcome(undefined);
              }
            }}
            ref={recipientRef}
            type="email"
            value={recipient}
          />
          <p className="text-xs text-kumo-subtle" id={recipientHintId}>
            Defaults to your address. Send to a teammate or email testing inbox
            (limit {TEST_EMAIL_LIMIT.max} per {TEST_EMAIL_LIMIT.minutes} min).
          </p>
          {recipientError === null ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={recipientErrorId}
              role="alert"
            >
              {recipientError}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 outline-none" tabIndex={-1}>
          <ContactPickerSelect
            className="w-full max-sm:h-11 pointer-coarse:h-11"
            description="Choose any contact to check how their custom fields and fallbacks render."
            label="Fill merge tags as"
            onSelect={() => setOutcome(undefined)}
            picker={picker}
            sampleLabel={`${recipient.trim() || account.email} (sample values)`}
            searchLabel="Filter test contacts by email"
          />
          <ContactPickerStatus picker={picker} />
        </div>

        {outcome?.kind === "sent" ? (
          <output
            className="flex flex-col gap-1 rounded-lg border border-kumo-line bg-kumo-elevated px-3.5 py-2.5 outline-none"
            key={outcome.attempt}
            ref={successRef}
            tabIndex={-1}
          >
            <div className="flex items-start gap-2">
              <span className="flex h-lh shrink-0 items-center text-sm">
                <QuiltStatusBlock tone="ink" />
              </span>
              <span className="min-w-0 text-sm font-medium text-kumo-strong">
                Sent to <Breakable value={outcome.to} />
              </span>
            </div>
            <p className="pl-5 text-xs text-kumo-subtle">
              Message ID:{" "}
              <span className="mq-inline-mono break-all">
                {outcome.sent.messageId}
              </span>
            </p>
          </output>
        ) : null}

        {outcome?.kind === "failed" ? (
          <div
            className="outline-none"
            key={outcome.attempt}
            ref={errorRef}
            tabIndex={-1}
          >
            <Banner role="alert" title={outcome.message} variant="error" />
          </div>
        ) : null}
      </form>
    </ActionDialog>
  );
};
