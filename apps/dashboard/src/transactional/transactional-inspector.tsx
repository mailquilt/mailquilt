import { Banner, Button, InlineCopyText } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import { PlanVolumeLimitReached } from "@repo/domain";
import type {
  OrganizationId,
  ProviderConnectionId,
  SendFailureReason,
  TemplateId,
  TransactionalAttachmentMetadataValue,
  TransactionalMessage,
  TransactionalMessageId,
  TransactionalMessageStatus,
} from "@repo/domain";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DateTime } from "effect";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
  CalendarIcon,
  CaretDownIcon,
  CaretUpIcon,
  LockSimpleIcon,
  WarningCircleIcon,
  XIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { RescheduleTransactionalDialog } from "./reschedule-transactional-dialog.tsx";
import type { RescheduleTarget } from "./reschedule-transactional-dialog.tsx";
import {
  useCancelTransactionalMessage,
  useReplayTransactionalMessage,
} from "./transactional-api.ts";

const SHEET_MOTION = "mq-sheet-motion";

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const TransactionalStatusBlock = ({
  status,
}: {
  readonly status: TransactionalMessageStatus;
}) => {
  if (status === "scheduled") {
    return <QuiltStatusBlock tone="slot-warn" />;
  }

  if (status === "queued") {
    return <QuiltStatusBlock tone="slot" />;
  }

  if (status === "sending") {
    return <QuiltStatusBlock pulse tone="accent" />;
  }

  if (status === "failed") {
    return <QuiltStatusBlock tone="danger" />;
  }

  if (status === "cancelled" || status === "sandbox") {
    return <QuiltStatusBlock tone="grey" />;
  }

  return <QuiltStatusBlock tone="ink" />;
};

const formatDateTime = (value: DateTime.Utc | null) =>
  value === null
    ? "—"
    : DateTime.formatLocal(value, { dateStyle: "medium", timeStyle: "medium" });

const formatAttachmentBytes = (bytes: number) => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const kib = bytes / 1024;

  if (kib < 1024) {
    return `${kib < 10 ? kib.toFixed(1) : Math.round(kib)} KB`;
  }

  return `${(kib / 1024).toFixed(1)} MB`;
};

const formatRetentionSummary = (days: number) =>
  days === 0
    ? "0 days (immediate redact-on-delivery)"
    : `${days} ${days === 1 ? "day" : "days"}`;

const TRANSACTIONAL_STATUS_KEYS = {
  cancelled: "transactionalStatusCancelled",
  failed: "transactionalStatusFailed",
  queued: "transactionalStatusQueued",
  sandbox: "transactionalStatusSandbox",
  scheduled: "transactionalStatusScheduled",
  sending: "transactionalStatusSending",
  sent: "transactionalStatusSent",
} as const satisfies Record<TransactionalMessageStatus, string>;

/** Mailquilt 12x12 quilt block status indicator paired with the delivery status label. */
export const TransactionalStatusLabel = ({
  status,
}: {
  readonly status: TransactionalMessageStatus;
}) => {
  const tSending = useT("sending");

  return (
    <span
      className={`inline-flex items-center gap-2 text-sm whitespace-nowrap ${
        status === "queued" || status === "cancelled" || status === "sandbox"
          ? "text-kumo-subtle"
          : "text-kumo-strong"
      }`}
    >
      <TransactionalStatusBlock status={status} />
      <span>{tSending(TRANSACTIONAL_STATUS_KEYS[status])}</span>
    </span>
  );
};

const FAILURE_TITLES: Record<SendFailureReason, string> = {
  auth: "Provider authentication failed",
  blocked: "Message blocked before sending",
  failed: "Delivery failed",
  "host-not-found": "Provider host not found",
  rejected: "Provider rejected message",
  tls: "TLS connection failed",
  unavailable: "Provider temporarily unavailable",
  unreachable: "Provider unreachable",
};

const FAILURE_FALLBACKS: Record<SendFailureReason, string> = {
  auth: "The provider rejected your credentials.",
  blocked: "This message was blocked by a sending policy or suppression rule.",
  failed: "The provider could not accept this message.",
  "host-not-found": "Check the SMTP host configured on your provider.",
  rejected: "The provider refused this sender or recipient address.",
  tls: "Could not negotiate a secure TLS connection with the provider.",
  unavailable: "The provider reported a temporary outage. Try again later.",
  unreachable: "Could not reach the provider server.",
};

const FailureRemediationLink = ({
  detail,
  reason,
}: {
  readonly detail: string | null;
  readonly reason: SendFailureReason | null;
}) => {
  const linkClass =
    "mt-1.5 inline-flex min-h-6 items-center font-medium underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus";

  if (reason === "auth") {
    return (
      <Link className={linkClass} to="/providers">
        Check provider credentials
      </Link>
    );
  }

  if (reason === "blocked") {
    if (detail !== null && /suspend/iu.test(detail)) {
      return null;
    }

    if (detail !== null && /domain/iu.test(detail)) {
      return (
        <Link className={linkClass} to="/domains">
          Check sending domains
        </Link>
      );
    }

    return (
      <Link className={linkClass} to="/suppressions">
        View suppressions
      </Link>
    );
  }

  return (
    <Link className={linkClass} to="/providers">
      Open provider connections
    </Link>
  );
};

const FailureBanner = ({
  message,
}: {
  readonly message: TransactionalMessage;
}) => {
  if (
    message.status !== "failed" &&
    message.failureDetail === null &&
    message.failureReason === null
  ) {
    return null;
  }

  const reason = message.failureReason;
  const title = reason === null ? "Delivery failed" : FAILURE_TITLES[reason];

  const detail =
    message.failureDetail ??
    (reason === null
      ? "The message could not be delivered."
      : FAILURE_FALLBACKS[reason]);

  return (
    <div className="mb-4">
      <Banner
        description={
          <div>
            <p className="break-words">{detail}</p>
            <FailureRemediationLink
              detail={message.failureDetail}
              reason={reason}
            />
          </div>
        }
        icon={<WarningCircleIcon />}
        role="alert"
        title={title}
        variant="error"
      />
    </div>
  );
};

const SandboxNotice = () => {
  const tSending = useT("sending");

  return (
    <div className="mb-4 rounded-lg border border-kumo-hairline bg-kumo-recessed px-3.5 py-2.5 text-sm text-kumo-default">
      <p className="font-medium text-kumo-strong">
        {tSending("transactionalInspectorSandboxTitle")}
      </p>
      <p className="mt-0.5 text-kumo-subtle">
        {tSending("transactionalInspectorSandboxDescription")}
      </p>
    </div>
  );
};

const BodyRedactedNotice = ({
  message,
}: {
  readonly message: TransactionalMessage;
}) => {
  const tSending = useT("sending");

  if (message.bodyRedactedAt === null) {
    return null;
  }

  return (
    <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-kumo-hairline bg-kumo-recessed px-3.5 py-2.5 text-sm text-kumo-default">
      <LockSimpleIcon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-kumo-subtle"
      />
      <div className="min-w-0">
        <p className="font-medium text-kumo-strong">
          {tSending("transactionalInspectorBodyRedactedTitle")}
        </p>
        <p className="mt-0.5 text-kumo-subtle">
          Rendered HTML, plain text, and attachments were cleared on{" "}
          {formatDateTime(message.bodyRedactedAt)}.
          {message.bodyRetentionDays === 0
            ? " Immediate 0-day redact-on-delivery is enabled for this message."
            : " Delivery metadata and bounce tracking are kept."}
        </p>
      </div>
    </div>
  );
};

const cancelErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t cancel this scheduled message. Check your connection, then try again.",
    overrides: {
      TransactionalMessageNotScheduled:
        "This message is no longer scheduled and cannot be cancelled.",
    },
  });

const replayErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t replay this message. Check your connection, then try again.",
    overrides: {
      PlanVolumeLimitReached: (err) =>
        err instanceof PlanVolumeLimitReached
          ? planVolumeLimitMessage(err)
          : "Your monthly send cap has been reached. Review Billing to upgrade or add capacity.",
      RecipientSuppressed:
        "A recipient on this message is suppressed from a bounce or complaint.",
      TransactionalBodyRedacted:
        "This message’s body was redacted and can no longer be replayed.",
      TransactionalMessageNotFailed:
        "Only failed transactional messages can be replayed.",
    },
  });

const InspectorActions = ({
  cancelButtonRef,
  cancelPending,
  message,
  onOpenCancelDialog,
  onOpenRescheduleDialog,
  onSelectMessage,
  organizationId,
  rescheduleButtonRef,
}: {
  readonly cancelButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly cancelPending: boolean;
  readonly message: TransactionalMessage;
  readonly onOpenCancelDialog: (message: TransactionalMessage) => void;
  readonly onOpenRescheduleDialog: (message: TransactionalMessage) => void;
  readonly onSelectMessage: (messageId: TransactionalMessageId) => void;
  readonly organizationId: OrganizationId;
  readonly rescheduleButtonRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const replayMutation = useReplayTransactionalMessage(organizationId);
  const toasts = useConfirmationToast();

  if (message.status !== "scheduled" && message.status !== "failed") {
    return null;
  }

  if (message.status === "scheduled") {
    return (
      <div className="mb-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            disabled={cancelPending}
            icon={CalendarIcon}
            onClick={() => {
              onOpenRescheduleDialog(message);
            }}
            ref={rescheduleButtonRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            Reschedule
          </Button>
          <Button
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            disabled={cancelPending}
            onClick={() => {
              onOpenCancelDialog(message);
            }}
            ref={cancelButtonRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            Cancel schedule
          </Button>
        </div>
      </div>
    );
  }

  const redacted = message.bodyRedactedAt !== null;

  return (
    <div className="mb-5 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2.5">
        <BusyButton
          busy={replayMutation.isPending}
          busyLabel="Replaying…"
          className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          disabled={redacted}
          onClick={() => {
            if (redacted || replayMutation.isPending) {
              return;
            }

            replayMutation.mutate(message.id, {
              onSuccess: (accepted) => {
                toasts.add({ title: "Queued replay message" });
                onSelectMessage(accepted.id);
              },
            });
          }}
          size="sm"
          type="button"
          variant={redacted ? "secondary" : "primary"}
        >
          Replay message
        </BusyButton>
      </div>

      {redacted ? (
        <p className="text-sm text-kumo-subtle">
          Cannot replay because the message body was redacted.
        </p>
      ) : null}

      {replayMutation.isError ? (
        <Banner
          role="alert"
          title={replayErrorMessage(replayMutation.error)}
          variant="error"
        />
      ) : null}
    </div>
  );
};

const CopyableId = ({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}) => (
  <div className="mt-1 flex flex-wrap items-center gap-2">
    <code className="mq-inline-mono break-all text-kumo-default">{value}</code>
    <InlineCopyText
      className="rounded bg-kumo-tint px-1.5 py-0.5 text-kumo-subtle ring-1 ring-kumo-hairline hover:bg-kumo-fill hover:text-kumo-strong [&_svg]:opacity-100"
      labels={{
        copied: "Copied",
        copyAction: `Copy ${label} ${value}`,
      }}
      size="xs"
      value={value}
      variant="secondary"
    >
      Copy
    </InlineCopyText>
  </div>
);

const AttachmentMetadataList = ({
  attachments,
}: {
  readonly attachments: readonly TransactionalAttachmentMetadataValue[];
}) => (
  <ul className="mt-1 divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline">
    {attachments.map((attachment, index) => (
      <li
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
        key={`${attachment.filename}-${attachment.contentId ?? index}`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium break-all text-kumo-strong">
              {attachment.filename}
            </span>
            {attachment.disposition === "inline" ? (
              <SquareChip>Inline</SquareChip>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs break-all text-kumo-subtle">
            {attachment.contentType}
            {attachment.contentId === null
              ? ""
              : `, cid:${attachment.contentId}`}
          </p>
        </div>
        <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
          {formatAttachmentBytes(attachment.sizeBytes)}
        </span>
      </li>
    ))}
  </ul>
);

const resolveProviderLabel = (
  providerConnectionId: ProviderConnectionId | null,
  providersById: ReadonlyMap<ProviderConnectionId, string>,
  providersLoaded: boolean
) => {
  if (providerConnectionId === null) {
    return "—";
  }

  const name = providersById.get(providerConnectionId);

  if (name !== undefined) {
    return name;
  }

  return providersLoaded ? "Removed connection" : "—";
};

const InspectorDetails = ({
  cancelButtonRef,
  cancelPending,
  message,
  onOpenCancelDialog,
  onOpenRescheduleDialog,
  onSelectMessage,
  organizationId,
  providersById,
  providersLoaded,
  rescheduleButtonRef,
  templatesById,
}: {
  readonly cancelButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly cancelPending: boolean;
  readonly message: TransactionalMessage;
  readonly onOpenCancelDialog: (message: TransactionalMessage) => void;
  readonly onOpenRescheduleDialog: (message: TransactionalMessage) => void;
  readonly onSelectMessage: (messageId: TransactionalMessageId) => void;
  readonly organizationId: OrganizationId;
  readonly providersById: ReadonlyMap<ProviderConnectionId, string>;
  readonly providersLoaded: boolean;
  readonly rescheduleButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly templatesById: ReadonlyMap<TemplateId, string>;
}) => {
  const fromDisplay =
    message.from.name === null
      ? message.from.email
      : `${message.from.name} <${message.from.email}>`;

  const templateName =
    message.templateId === null
      ? null
      : (templatesById.get(message.templateId) ?? message.templateId);

  const headerEntries = Object.entries(message.headers);

  return (
    <>
      <FailureBanner message={message} />
      {message.sandbox ? <SandboxNotice /> : null}
      <BodyRedactedNotice message={message} />
      <InspectorActions
        cancelButtonRef={cancelButtonRef}
        cancelPending={cancelPending}
        key={message.id}
        message={message}
        onOpenCancelDialog={onOpenCancelDialog}
        onOpenRescheduleDialog={onOpenRescheduleDialog}
        onSelectMessage={onSelectMessage}
        organizationId={organizationId}
        rescheduleButtonRef={rescheduleButtonRef}
      />

      <dl className="flex flex-col gap-4 text-base">
        <div>
          <dt className="text-sm font-medium text-kumo-subtle">Message ID</dt>
          <dd>
            <CopyableId label="message ID" value={message.id} />
          </dd>
        </div>

        <div>
          <dt className="text-sm font-medium text-kumo-subtle">
            Provider message ID
          </dt>
          <dd>
            {message.providerMessageId === null ? (
              <span className="mt-0.5 block text-kumo-subtle">—</span>
            ) : (
              <CopyableId
                label="provider message ID"
                value={message.providerMessageId}
              />
            )}
          </dd>
        </div>

        {message.replayedFromMessageId === null ? null : (
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">
              Replayed from
            </dt>
            <dd className="mt-0.5">
              <button
                className="mq-inline-mono inline-flex min-h-6 cursor-pointer items-center text-left text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
                onClick={() => {
                  if (message.replayedFromMessageId !== null) {
                    onSelectMessage(message.replayedFromMessageId);
                  }
                }}
                type="button"
              >
                {message.replayedFromMessageId}
              </button>
            </dd>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 border-t border-kumo-hairline pt-4">
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">To</dt>
            <dd className="mt-0.5 font-medium text-kumo-strong">
              <Breakable value={message.to} />
            </dd>
          </div>

          {message.cc.length > 0 ? (
            <div>
              <dt className="text-sm font-medium text-kumo-subtle">Cc</dt>
              <dd className="mt-0.5 text-kumo-default">
                <Breakable value={message.cc.join(", ")} />
              </dd>
            </div>
          ) : null}

          {message.bcc.length > 0 ? (
            <div>
              <dt className="text-sm font-medium text-kumo-subtle">Bcc</dt>
              <dd className="mt-0.5 text-kumo-default">
                <Breakable value={message.bcc.join(", ")} />
              </dd>
            </div>
          ) : null}

          <div>
            <dt className="text-sm font-medium text-kumo-subtle">From</dt>
            <dd className="mt-0.5 break-words text-kumo-strong">
              {fromDisplay}
            </dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">Reply-to</dt>
            <dd className="mt-0.5 break-words text-kumo-default">
              {message.replyTo ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">Template</dt>
            <dd className="mt-0.5">
              {message.templateId === null ? (
                <span className="text-kumo-subtle">Inline HTML</span>
              ) : (
                <Link
                  className="inline-flex min-h-6 items-center text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  params={{ templateId: message.templateId }}
                  to="/templates/$templateId"
                >
                  {templateName}
                </Link>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">Provider</dt>
            <dd className="mt-0.5 break-words text-kumo-default">
              {resolveProviderLabel(
                message.providerConnectionId,
                providersById,
                providersLoaded
              )}
            </dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">
              Body retention
            </dt>
            <dd className="mt-0.5 text-kumo-default">
              {formatRetentionSummary(message.bodyRetentionDays)}
            </dd>
          </div>
        </div>

        {message.attachments.length > 0 ? (
          <div className="border-t border-kumo-hairline pt-4">
            <dt className="text-sm font-medium text-kumo-subtle">
              Attachments ({message.attachments.length})
            </dt>
            <dd>
              <AttachmentMetadataList attachments={message.attachments} />
            </dd>
          </div>
        ) : null}

        {headerEntries.length > 0 ? (
          <div className="border-t border-kumo-hairline pt-4">
            <dt className="text-sm font-medium text-kumo-subtle">
              Custom headers
            </dt>
            <dd className="mt-1 flex flex-col gap-1">
              {headerEntries.map(([name, value]) => (
                <code
                  className="mq-inline-mono block text-xs break-all text-kumo-default"
                  key={name}
                >
                  {name}: {value}
                </code>
              ))}
            </dd>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-kumo-hairline pt-4">
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">Created</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.createdAt)}
            </dd>
          </div>
          {message.scheduledFor === null ? null : (
            <div>
              <dt className="text-sm font-medium text-kumo-subtle">
                Scheduled for
              </dt>
              <dd className="mt-0.5 text-kumo-default tabular-nums">
                {formatDateTime(message.scheduledFor)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">Sent</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.sentAt)}
            </dd>
          </div>
          {message.cancelledAt === null ? null : (
            <div>
              <dt className="text-sm font-medium text-kumo-subtle">
                Cancelled
              </dt>
              <dd className="mt-0.5 text-kumo-default tabular-nums">
                {formatDateTime(message.cancelledAt)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">Failed</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.failedAt)}
            </dd>
          </div>
          {message.bodyRedactedAt === null ? null : (
            <div>
              <dt className="text-sm font-medium text-kumo-subtle">
                Body redacted
              </dt>
              <dd className="mt-0.5 text-kumo-default tabular-nums">
                {formatDateTime(message.bodyRedactedAt)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">
              Hard bounce
            </dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.hardBouncedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">
              Soft bounce
            </dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.softBouncedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-kumo-subtle">Complaint</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.complainedAt)}
            </dd>
          </div>
        </div>
      </dl>
    </>
  );
};

const InspectorHeader = ({
  closeRef,
  displayedMessage,
  nextButtonRef,
  nextMessageId,
  onStep,
  previousButtonRef,
  previousMessageId,
}: {
  readonly closeRef: React.RefObject<HTMLButtonElement | null>;
  readonly displayedMessage: TransactionalMessage | null | undefined;
  readonly nextButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextMessageId: TransactionalMessageId | undefined;
  readonly onStep: (
    direction: "next" | "previous",
    targetId: TransactionalMessageId
  ) => void;
  readonly previousButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly previousMessageId: TransactionalMessageId | undefined;
}) => {
  const showRowStepper =
    previousMessageId !== undefined || nextMessageId !== undefined;

  return (
    <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
      <div className="min-w-0 flex-1">
        {displayedMessage ? (
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <TransactionalStatusLabel status={displayedMessage.status} />
            {displayedMessage.bodyRedactedAt === null ? null : (
              <SquareChip>Redacted</SquareChip>
            )}
          </div>
        ) : null}
        <h2 className="font-display text-display-xs font-semibold break-words text-kumo-strong">
          {displayedMessage ? displayedMessage.subject : "Message details"}
        </h2>
      </div>

      <div className="-mt-0.5 -mr-1 flex shrink-0 items-center gap-1">
        {showRowStepper ? (
          <>
            <button
              aria-label="Previous message"
              className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-kumo-subtle max-sm:size-10 pointer-coarse:size-10"
              disabled={previousMessageId === undefined}
              onClick={() => {
                if (previousMessageId !== undefined) {
                  onStep("previous", previousMessageId);
                }
              }}
              ref={previousButtonRef}
              title="Previous message"
              type="button"
            >
              <CaretUpIcon aria-hidden="true" className="size-4" />
            </button>
            <button
              aria-label="Next message"
              className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-kumo-subtle max-sm:size-10 pointer-coarse:size-10"
              disabled={nextMessageId === undefined}
              onClick={() => {
                if (nextMessageId !== undefined) {
                  onStep("next", nextMessageId);
                }
              }}
              ref={nextButtonRef}
              title="Next message"
              type="button"
            >
              <CaretDownIcon aria-hidden="true" className="size-4" />
            </button>
            <span
              aria-hidden="true"
              className="mx-0.5 h-4 w-px bg-kumo-hairline"
            />
          </>
        ) : null}

        <Drawer.Close
          aria-label="Close message details"
          className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
          ref={closeRef}
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Drawer.Close>
      </div>
    </div>
  );
};

const InspectorBody = ({
  cancelButtonRef,
  cancelPending,
  displayedMessage,
  onOpenCancelDialog,
  onOpenRescheduleDialog,
  onSelectMessage,
  open,
  organizationId,
  providersById,
  providersLoaded,
  query,
  rescheduleButtonRef,
  retainedMessage,
  templatesById,
}: {
  readonly cancelButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly cancelPending: boolean;
  readonly displayedMessage: TransactionalMessage | null | undefined;
  readonly onOpenCancelDialog: (message: TransactionalMessage) => void;
  readonly onOpenRescheduleDialog: (message: TransactionalMessage) => void;
  readonly onSelectMessage: (messageId: TransactionalMessageId) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly providersById: ReadonlyMap<ProviderConnectionId, string>;
  readonly providersLoaded: boolean;
  readonly query: UseQueryResult<TransactionalMessage | null>;
  readonly rescheduleButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly retainedMessage: TransactionalMessage | null;
  readonly templatesById: ReadonlyMap<TemplateId, string>;
}) => {
  if (!open && retainedMessage !== null) {
    return (
      <InspectorDetails
        cancelButtonRef={cancelButtonRef}
        cancelPending={cancelPending}
        message={retainedMessage}
        onOpenCancelDialog={onOpenCancelDialog}
        onOpenRescheduleDialog={onOpenRescheduleDialog}
        onSelectMessage={onSelectMessage}
        organizationId={organizationId}
        providersById={providersById}
        providersLoaded={providersLoaded}
        rescheduleButtonRef={rescheduleButtonRef}
        templatesById={templatesById}
      />
    );
  }

  if (loadingFirstTime(query)) {
    return (
      <div className="flex flex-col items-center justify-center py-10">
        <PatchLoader />
        <span className="sr-only">Loading message details</span>
      </div>
    );
  }

  if (
    failedWithoutRealData({
      data: query.data,
      errorUpdatedAt: query.errorUpdatedAt,
      isError: query.isError,
      isPlaceholderData: query.isPlaceholderData,
    })
  ) {
    return (
      <LoadFailed
        onRetry={() => {
          void query.refetch();
        }}
        retrying={query.isFetching}
        title="Message details didn’t load"
      />
    );
  }

  if (displayedMessage === null || displayedMessage === undefined) {
    return (
      <EmptyState
        description="No transactional message with that ID exists in this organization."
        icon="slot"
        title="Message not found"
      />
    );
  }

  return (
    <InspectorDetails
      cancelButtonRef={cancelButtonRef}
      cancelPending={cancelPending}
      message={displayedMessage}
      onOpenCancelDialog={onOpenCancelDialog}
      onOpenRescheduleDialog={onOpenRescheduleDialog}
      onSelectMessage={onSelectMessage}
      organizationId={organizationId}
      providersById={providersById}
      providersLoaded={providersLoaded}
      rescheduleButtonRef={rescheduleButtonRef}
      templatesById={templatesById}
    />
  );
};

/**
 * Responsive overlay sheet (`Drawer.Root`) showing full metadata, copyable IDs,
 * attachment/header details, body redaction status, schedule reschedule/cancel
 * and failed replay actions, failure remediation, row-by-row triage stepping,
 * and delivery timestamps for one Transactional Message without shifting the
 * underlying table. Flush-right side sheet on `>= 40rem` desktop and swipeable
 * bottom sheet on `< 40rem` phones; polls every 3 seconds while queued or
 * sending.
 */
export const TransactionalInspector = ({
  blockedByDialog = false,
  nextMessageId,
  onClose,
  onSelectMessage,
  open,
  organizationId,
  previousMessageId,
  providersById,
  providersLoaded,
  query,
  returnFocusRef,
  templatesById,
}: {
  readonly blockedByDialog?: boolean;
  readonly nextMessageId?: TransactionalMessageId | undefined;
  readonly onClose: () => void;
  readonly onSelectMessage: (messageId: TransactionalMessageId) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly previousMessageId?: TransactionalMessageId | undefined;
  readonly providersById: ReadonlyMap<ProviderConnectionId, string>;
  readonly providersLoaded: boolean;
  readonly query: UseQueryResult<TransactionalMessage | null>;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly templatesById: ReadonlyMap<TemplateId, string>;
}) => {
  const popupRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousButtonRef = useRef<HTMLButtonElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const lastStepDirectionRef = useRef<"next" | "previous" | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const cancelFinalFocusRef = useRef<HTMLElement | null>(null);
  const cancelledSuccessfullyRef = useRef(false);
  const cancelDialogOpenRef = useRef(false);
  const cancelDialog = useDialog();
  const rescheduleButtonRef = useRef<HTMLButtonElement>(null);
  const rescheduleFinalFocusRef = useRef<HTMLElement | null>(null);
  const rescheduleDialogOpenRef = useRef(false);
  const rescheduleDialog = useDialog();
  const cancelMutation = useCancelTransactionalMessage(organizationId);
  const cancelFormId = useId();
  const toasts = useConfirmationToast();

  const [cancelTarget, setCancelTarget] = useState<{
    readonly id: TransactionalMessageId;
    readonly scheduledFor: DateTime.Utc | null;
  } | null>(null);

  const [rescheduleTarget, setRescheduleTarget] =
    useState<RescheduleTarget | null>(null);

  const [retainedMessage, setRetainedMessage] =
    useState<TransactionalMessage | null>(null);

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  if (
    open &&
    query.data !== undefined &&
    query.data !== null &&
    retainedMessage !== query.data
  ) {
    setRetainedMessage(query.data);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

  useEffect(() => {
    cancelDialogOpenRef.current = cancelDialog.open;

    if (!cancelDialog.open && cancelledSuccessfullyRef.current) {
      closeRef.current?.focus();
    }

    return () => {
      cancelDialogOpenRef.current = false;
    };
  }, [cancelDialog.open]);

  useEffect(() => {
    rescheduleDialogOpenRef.current = rescheduleDialog.open;

    return () => {
      rescheduleDialogOpenRef.current = false;
    };
  }, [rescheduleDialog.open]);

  const { setOpen: setCancelDialogOpen } = cancelDialog;
  const { setOpen: setRescheduleDialogOpen } = rescheduleDialog;

  useEffect(() => {
    if (open) {
      return;
    }

    cancelDialogOpenRef.current = false;
    rescheduleDialogOpenRef.current = false;
    setCancelDialogOpen(false);
    setRescheduleDialogOpen(false);
  }, [open, setCancelDialogOpen, setRescheduleDialogOpen]);

  const currentStatus = query.data?.status;

  useEffect(() => {
    if (
      rescheduleDialog.open &&
      currentStatus !== undefined &&
      currentStatus !== "scheduled"
    ) {
      rescheduleFinalFocusRef.current = closeRef.current;
    }
  }, [currentStatus, rescheduleDialog.open]);

  useEffect(() => {
    const direction = lastStepDirectionRef.current;

    if (!open || direction === null) {
      return;
    }

    lastStepDirectionRef.current = null;

    if (direction === "previous" && previousMessageId === undefined) {
      (nextMessageId === undefined
        ? closeRef.current
        : nextButtonRef.current
      )?.focus();
    } else if (direction === "next" && nextMessageId === undefined) {
      (previousMessageId === undefined
        ? closeRef.current
        : previousButtonRef.current
      )?.focus();
    }
  }, [nextMessageId, open, previousMessageId]);

  const openCancelDialog = (target: TransactionalMessage) => {
    cancelMutation.reset();
    cancelledSuccessfullyRef.current = false;
    cancelFinalFocusRef.current = cancelButtonRef.current;
    cancelDialogOpenRef.current = true;
    setCancelTarget({ id: target.id, scheduledFor: target.scheduledFor });
    cancelDialog.setOpen(true);
  };

  const openRescheduleDialog = (target: TransactionalMessage) => {
    rescheduleFinalFocusRef.current = rescheduleButtonRef.current;
    rescheduleDialogOpenRef.current = true;
    setRescheduleTarget({
      id: target.id,
      scheduledFor: target.scheduledFor,
      to: target.to,
    });
    rescheduleDialog.setOpen(true);
  };

  const handleStep = (
    direction: "next" | "previous",
    targetId: TransactionalMessageId
  ) => {
    lastStepDirectionRef.current = direction;
    onSelectMessage(targetId);
  };

  const handleDrawerOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    const blockedByEscape =
      details.reason === "escape-key" &&
      details.event?.defaultPrevented === true;

    if (
      !nextOpen &&
      (blockedByDialog ||
        cancelDialogOpenRef.current ||
        rescheduleDialogOpenRef.current ||
        blockedByEscape)
    ) {
      details.cancel();

      return;
    }

    if (!nextOpen) {
      onClose();
    }
  };

  const displayedMessage = open ? query.data : retainedMessage;

  return (
    <>
      <Drawer.Root
        onOpenChange={handleDrawerOpenChange}
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) {
            setOpenedOnDesktop(null);
            setRetainedMessage(null);
          }
        }}
        open={open}
        swipeDirection={isDesktop ? "right" : "down"}
      >
        <Drawer.Portal>
          <Drawer.Backdrop
            className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
          />
          <Drawer.Viewport
            className={
              isDesktop
                ? "fixed inset-0 z-56 flex justify-end"
                : "fixed inset-0 z-56 flex items-end"
            }
          >
            <Drawer.Popup
              aria-label="Message details"
              className={
                isDesktop
                  ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(480px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                  : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
              }
              finalFocus={() => resolveFinalFocus(returnFocusRef.current)}
              initialFocus={() =>
                isDesktop ? closeRef.current : popupRef.current
              }
              ref={popupRef}
            >
              {isDesktop ? null : (
                <span
                  aria-hidden="true"
                  className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
                />
              )}

              <InspectorHeader
                closeRef={closeRef}
                displayedMessage={displayedMessage}
                nextButtonRef={nextButtonRef}
                nextMessageId={nextMessageId}
                onStep={handleStep}
                previousButtonRef={previousButtonRef}
                previousMessageId={previousMessageId}
              />

              <Drawer.Content className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pt-4 pb-6 max-sm:px-4 max-sm:pt-3.5 max-sm:pb-sheet-bottom">
                <InspectorBody
                  cancelButtonRef={cancelButtonRef}
                  cancelPending={cancelMutation.isPending}
                  displayedMessage={displayedMessage}
                  onOpenCancelDialog={openCancelDialog}
                  onOpenRescheduleDialog={openRescheduleDialog}
                  onSelectMessage={onSelectMessage}
                  open={open}
                  organizationId={organizationId}
                  providersById={providersById}
                  providersLoaded={providersLoaded}
                  query={query}
                  rescheduleButtonRef={rescheduleButtonRef}
                  retainedMessage={retainedMessage}
                  templatesById={templatesById}
                />
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>

      <ActionDialog
        actionLabel="Cancel schedule"
        busy={cancelMutation.isPending}
        description={
          cancelTarget === null || cancelTarget.scheduledFor === null
            ? "This stops the scheduled message from being delivered. Cancelled messages cannot be resumed."
            : `This stops the message scheduled for ${formatDateTime(cancelTarget.scheduledFor)}. Cancelled messages cannot be resumed.`
        }
        destructive
        dismissLabel="Keep scheduled"
        finalFocus={cancelFinalFocusRef}
        formId={cancelFormId}
        key={cancelDialog.key}
        onExited={() => {
          cancelDialog.handleExited();

          if (cancelledSuccessfullyRef.current) {
            cancelledSuccessfullyRef.current = false;
            closeRef.current?.focus();
          }
        }}
        onOpenChange={cancelDialog.handleOpenChange}
        open={cancelDialog.open}
        title="Cancel scheduled message?"
      >
        <form
          id={cancelFormId}
          onSubmit={(event) => {
            event.preventDefault();

            if (cancelTarget === null || cancelMutation.isPending) {
              return;
            }

            cancelMutation.mutate(cancelTarget.id, {
              onSuccess: () => {
                cancelledSuccessfullyRef.current = true;
                cancelFinalFocusRef.current = closeRef.current;
                cancelDialog.setOpen(false);
                toasts.add({ title: "Cancelled scheduled message" });
              },
            });
          }}
        >
          {cancelMutation.isError ? (
            <Banner
              role="alert"
              title={cancelErrorMessage(cancelMutation.error)}
              variant="error"
            />
          ) : null}
        </form>
      </ActionDialog>
      <RescheduleTransactionalDialog
        finalFocus={rescheduleFinalFocusRef}
        key={rescheduleDialog.key}
        onExited={() => {
          rescheduleDialog.handleExited();
          setRescheduleTarget(null);
        }}
        onNotScheduled={() => {
          rescheduleFinalFocusRef.current = closeRef.current;
        }}
        onOpenChange={rescheduleDialog.handleOpenChange}
        onRescheduled={() => {
          rescheduleDialog.setOpen(false);
          toasts.add({ title: "Rescheduled message" });
        }}
        open={rescheduleDialog.open}
        organizationId={organizationId}
        target={rescheduleTarget}
      />
    </>
  );
};
