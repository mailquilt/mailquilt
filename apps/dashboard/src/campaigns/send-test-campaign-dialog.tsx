import { Banner, Button, Input, Select } from "@cloudflare/kumo";
import {
  ContactIdSchema,
  RateLimited,
  SendFailed,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import type { Campaign, Organization, TestEmailSent } from "@repo/domain";
import { useId, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { domainOf } from "../domains/dns-records.ts";
import { LockSimpleIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import {
  SAMPLE_CONTACT_VALUE,
  useContactPicker,
} from "./campaign-contact-picker.ts";
import { useSendCampaignTest } from "./campaigns-api.ts";
import { dnsProblemOf } from "./send-campaign-dialog.tsx";

const SECONDS_PER_MINUTE = 60;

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
      SendingDomainNotReady: `${domainOf(campaign.from.email)} hasn’t passed its DKIM and DMARC checks yet.`,
      SendingDomainRequired: `Add ${domainOf(campaign.from.email)} as a sending domain before sending a test email.`,
      SignInRequired:
        "You’ve been signed out. Sign in again, then send a test email.",
    },
  });

type Outcome =
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "sent"; readonly sent: TestEmailSent };

/**
 * Sends a test copy of a Campaign exclusively to the signed-in member's own
 * email address, with an optional Contact selector for merge-tag substitution.
 * Give it `useDialog`'s `key` and `handleExited` so each opening starts fresh.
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
  const send = useSendCampaignTest(organization.id, campaign.id);
  const picker = useContactPicker(organization.id, open);
  const chosenContact = picker.selectedContact;

  const [outcome, setOutcome] = useState<Outcome>();

  const sent = outcome?.kind === "sent";

  const sendTest = () => {
    if (send.isPending) {
      return;
    }

    setOutcome(undefined);

    const payload =
      chosenContact === undefined
        ? {}
        : { contactId: ContactIdSchema.make(chosenContact.id) };

    send.mutate(payload, {
      onError: (error) =>
        setOutcome({
          kind: "failed",
          message: failureMessageOf(error, campaign),
        }),
      onSuccess: (result) => setOutcome({ kind: "sent", sent: result }),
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
        <div className="flex items-start justify-between gap-3 rounded-lg bg-kumo-recessed px-3.5 py-2.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-kumo-subtle">Recipient</span>
            <span className="truncate text-sm font-medium text-kumo-strong">
              {account.email}
            </span>
          </div>
          <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 text-xs text-kumo-subtle">
            <LockSimpleIcon aria-hidden="true" className="size-3.5" />
            Your address
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <Select
            className="w-full max-sm:h-11 pointer-coarse:h-11"
            description="Choose any Contact to check how their custom fields and fallbacks render."
            label="Fill merge tags as"
            onValueChange={(value) => {
              picker.selectByValue(
                value === null ? SAMPLE_CONTACT_VALUE : String(value)
              );
              setOutcome(undefined);
            }}
            renderValue={() =>
              chosenContact === undefined
                ? `${account.email} (sample values)`
                : chosenContact.email
            }
            value={
              chosenContact === undefined
                ? SAMPLE_CONTACT_VALUE
                : chosenContact.id
            }
          >
            <Select.Option value={SAMPLE_CONTACT_VALUE}>
              {account.email} (sample values)
            </Select.Option>
            {picker.contacts.map((contact) => (
              <Select.Option key={contact.id} value={contact.id}>
                {contact.email}
              </Select.Option>
            ))}
          </Select>

          {picker.isPending ? (
            <p className="text-xs text-kumo-subtle">Loading contacts…</p>
          ) : null}

          {picker.isError ? (
            <div
              className="flex items-center justify-between gap-2 text-xs text-kumo-danger"
              role="alert"
            >
              <span>Couldn’t load contacts.</span>
              <Button
                onClick={picker.handleRetry}
                size="sm"
                type="button"
                variant="secondary"
              >
                Try again
              </Button>
            </div>
          ) : null}

          {picker.hasMoreControls ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Filter test contacts by email"
                className="h-8 flex-1 text-xs max-sm:text-lg pointer-coarse:text-lg"
                onChange={(event) => picker.setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                  }
                }}
                placeholder="Find contact by email…"
                type="search"
                value={picker.search}
              />
              <BusyButton
                busy={picker.isFetching}
                disabled={!picker.hasPrevious}
                onClick={picker.handlePreviousPage}
                size="sm"
                type="button"
                variant="secondary"
              >
                Previous
              </BusyButton>
              <BusyButton
                busy={picker.isFetching}
                disabled={!picker.hasNext}
                onClick={picker.handleNextPage}
                size="sm"
                type="button"
                variant="secondary"
              >
                Next
              </BusyButton>
            </div>
          ) : null}
        </div>

        {outcome?.kind === "sent" ? (
          <output className="flex flex-col gap-1 rounded-lg border border-kumo-line bg-kumo-elevated px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 shrink-0 rounded-xs bg-(--mq-block-ink)"
              />
              <span className="text-sm font-medium text-kumo-strong">
                Sent to {account.email}
              </span>
            </div>
            <p className="pl-4.5 text-xs text-kumo-subtle">
              Message ID:{" "}
              <span className="mq-inline-mono break-all">
                {outcome.sent.messageId}
              </span>
            </p>
          </output>
        ) : null}

        {outcome?.kind === "failed" ? (
          <Banner role="alert" title={outcome.message} variant="error" />
        ) : null}
      </form>
    </ActionDialog>
  );
};
