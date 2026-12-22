import { Banner, Button, InlineCopyText } from "@cloudflare/kumo";
import type {
  ProviderConnectionId,
  SendFailureReason,
  TemplateId,
  TransactionalMessage,
  TransactionalMessageStatus,
} from "@repo/domain";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DateTime } from "effect";
import { useEffect, useRef } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { WarningCircleIcon, XIcon } from "../icons/icons.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { useMediaQuery } from "../layout/virtual-list.tsx";

/** Display labels for transactional delivery statuses. */
export const TRANSACTIONAL_STATUS_LABELS: Record<
  TransactionalMessageStatus,
  string
> = {
  failed: "Failed",
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
};

const TransactionalStatusBlock = ({
  status,
}: {
  readonly status: TransactionalMessageStatus;
}) => {
  if (status === "queued") {
    return (
      <svg
        aria-hidden="true"
        className="size-3 shrink-0"
        focusable="false"
        viewBox="0 0 12 12"
      >
        <rect
          className="stroke-(--mq-logo-slot)"
          fill="none"
          height="10.5"
          rx="2"
          strokeDasharray="2.25 1.5"
          strokeWidth="1.5"
          width="10.5"
          x="0.75"
          y="0.75"
        />
      </svg>
    );
  }

  if (status === "sending") {
    return (
      <span
        aria-hidden="true"
        className="mq-qblock-dot bg-(--mq-accent) motion-safe:animate-pulse"
      />
    );
  }

  if (status === "failed") {
    return (
      <span
        aria-hidden="true"
        className="mq-qblock-dot bg-(--mq-danger-button)"
      />
    );
  }

  return (
    <span aria-hidden="true" className="mq-qblock-dot bg-(--mq-block-ink)" />
  );
};

const formatDateTime = (value: DateTime.Utc | null) =>
  value === null
    ? "—"
    : DateTime.formatLocal(value, { dateStyle: "medium", timeStyle: "medium" });

/** Mailquilt 12x12 quilt block status indicator paired with the delivery status label. */
export const TransactionalStatusLabel = ({
  status,
}: {
  readonly status: TransactionalMessageStatus;
}) => (
  <span
    className={`inline-flex items-center gap-2 text-sm whitespace-nowrap ${
      status === "queued" ? "text-kumo-subtle" : "text-kumo-strong"
    }`}
  >
    <TransactionalStatusBlock status={status} />
    <span>{TRANSACTIONAL_STATUS_LABELS[status]}</span>
  </span>
);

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
    "mt-1.5 inline-block font-medium underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus";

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
    <div className="mb-5">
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

const CopyableId = ({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}) => (
  <div className="mt-1 flex flex-wrap items-center gap-2">
    <code className="font-mono text-xs break-all text-kumo-default">
      {value}
    </code>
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
  message,
  providersById,
  providersLoaded,
  templatesById,
}: {
  readonly message: TransactionalMessage;
  readonly providersById: ReadonlyMap<ProviderConnectionId, string>;
  readonly providersLoaded: boolean;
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

  return (
    <>
      <FailureBanner message={message} />

      <dl className="flex flex-col gap-4 text-base">
        <div>
          <dt className="text-xs font-medium text-kumo-subtle">Message ID</dt>
          <dd>
            <CopyableId label="message ID" value={message.id} />
          </dd>
        </div>

        <div>
          <dt className="text-xs font-medium text-kumo-subtle">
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

        <div className="grid grid-cols-1 gap-4 border-t border-kumo-hairline pt-4 sm:grid-cols-2 xl:grid-cols-1">
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">To</dt>
            <dd className="mt-0.5 font-medium text-kumo-strong">
              <Breakable value={message.to} />
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">From</dt>
            <dd className="mt-0.5 break-words text-kumo-strong">
              {fromDisplay}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">Reply-to</dt>
            <dd className="mt-0.5 break-words text-kumo-default">
              {message.replyTo ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">Template</dt>
            <dd className="mt-0.5">
              {message.templateId === null ? (
                <span className="text-kumo-subtle">Inline HTML</span>
              ) : (
                <Link
                  className="text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  params={{ templateId: message.templateId }}
                  to="/templates/$templateId"
                >
                  {templateName}
                </Link>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">Provider</dt>
            <dd className="mt-0.5 break-words text-kumo-default">
              {resolveProviderLabel(
                message.providerConnectionId,
                providersById,
                providersLoaded
              )}
            </dd>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-kumo-hairline pt-4">
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">Created</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.createdAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">Sent</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.sentAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">Failed</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.failedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">
              Hard bounce
            </dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.hardBouncedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">
              Soft bounce
            </dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.softBouncedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-kumo-subtle">Complaint</dt>
            <dd className="mt-0.5 text-kumo-default tabular-nums">
              {formatDateTime(message.complainedAt)}
            </dd>
          </div>
        </div>
      </dl>
    </>
  );
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const trapMobileInspectorTab = (
  event: KeyboardEvent,
  container: HTMLElement | null
) => {
  if (
    event.key !== "Tab" ||
    container === null ||
    !window.matchMedia("(max-width: 1279px)").matches
  ) {
    return;
  }

  const focusable = [
    ...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ];

  if (focusable.length === 0) {
    return;
  }

  const [first] = focusable;
  const last = focusable.at(-1);

  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();

    return;
  }

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
};

const focusReturnOrMain = (target: HTMLElement | null) => {
  if (
    target !== null &&
    target.isConnected &&
    target.closest("[inert]") === null &&
    !target.matches(":disabled")
  ) {
    target.focus();

    return;
  }

  document.querySelector<HTMLElement>("#main")?.focus({ preventScroll: true });
};

/**
 * Docked desktop inspector pane / mobile bottom sheet showing full metadata,
 * copyable IDs, failure remediation, and delivery timestamps for one
 * Transactional Message. Polls every 3 seconds while queued or sending.
 */
export const TransactionalInspector = ({
  blockedByDialog = false,
  onClose,
  providersById,
  providersLoaded,
  query,
  returnFocusRef,
  templatesById,
}: {
  readonly blockedByDialog?: boolean;
  readonly onClose: () => void;
  readonly providersById: ReadonlyMap<ProviderConnectionId, string>;
  readonly providersLoaded: boolean;
  readonly query: UseQueryResult<TransactionalMessage | null>;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly templatesById: ReadonlyMap<TemplateId, string>;
}) => {
  const asideRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const isMobileSheet = useMediaQuery("(max-width: 1279px)", false);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (blockedByDialog || event.defaultPrevented) {
        return;
      }

      if (
        event.key === "Escape" &&
        document.querySelector("[data-popup-open]") === null
      ) {
        event.preventDefault();
        onClose();
        focusReturnOrMain(returnFocusRef.current);

        return;
      }

      trapMobileInspectorTab(event, asideRef.current);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [blockedByDialog, onClose, returnFocusRef]);

  const handleClose = () => {
    onClose();
    focusReturnOrMain(returnFocusRef.current);
  };

  const message = query.data;

  const renderBody = () => {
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

    if (message === null || message === undefined) {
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
        message={message}
        providersById={providersById}
        providersLoaded={providersLoaded}
        templatesById={templatesById}
      />
    );
  };

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-60 bg-(--mq-scrim) xl:hidden"
        onClick={handleClose}
      />
      <aside
        aria-label="Message details"
        aria-modal={isMobileSheet || undefined}
        className="mq-auto-inspector"
        ref={asideRef}
        role={isMobileSheet ? "dialog" : undefined}
      >
        <span
          aria-hidden="true"
          className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line xl:hidden"
        />

        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline px-5 py-3.5 max-xl:px-4">
          <div className="min-w-0 flex-1">
            {message ? (
              <div className="mb-1.5">
                <TransactionalStatusLabel status={message.status} />
              </div>
            ) : null}
            <h2 className="font-display text-display-xs font-semibold break-words text-kumo-strong">
              {message ? message.subject : "Message details"}
            </h2>
          </div>

          <Button
            aria-label="Close message details"
            onClick={handleClose}
            ref={closeRef}
            size="sm"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 max-xl:px-4">
          {renderBody()}
        </div>

        <div className="shrink-0 border-t border-kumo-hairline px-4 pt-3 pb-sheet-bottom xl:hidden">
          <Button
            className="h-11 w-full justify-center text-base"
            onClick={handleClose}
            type="button"
            variant="secondary"
          >
            Close
          </Button>
        </div>
      </aside>
    </>
  );
};
