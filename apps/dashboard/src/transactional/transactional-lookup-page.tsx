import {
  Badge,
  Banner,
  Button,
  InlineCopyText,
  Input,
  LayerCard,
} from "@cloudflare/kumo";
import { TransactionalMessageIdSchema } from "@repo/domain";
import type {
  Organization,
  OrganizationId,
  TransactionalMessage,
  TransactionalMessageId,
  TransactionalMessageStatus,
} from "@repo/domain";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DateTime, Effect, Option, Schema } from "effect";
import { useId, useRef, useState } from "react";

import { callApi, isTerminalClientError } from "../api.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";

const decodeMessageId = Schema.decodeUnknownOption(
  TransactionalMessageIdSchema
);

const STATUS_LABELS: Record<TransactionalMessageStatus, string> = {
  failed: "Failed",
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
};

const STATUS_VARIANTS: Record<
  TransactionalMessageStatus,
  "destructive" | "outline" | "secondary"
> = {
  failed: "destructive",
  queued: "secondary",
  sending: "secondary",
  sent: "outline",
};

const formatDateTime = (value: DateTime.Utc | null) =>
  value === null
    ? "—"
    : DateTime.formatLocal(value, { dateStyle: "medium", timeStyle: "medium" });

const useTransactionalMessage = (
  organizationId: OrganizationId,
  messageId: TransactionalMessageId | undefined
) =>
  useQuery({
    enabled: messageId !== undefined,
    queryFn: ({ signal }) => {
      if (messageId === undefined) {
        return Promise.reject(new Error("Missing transactional message ID"));
      }

      return callApi(
        (client) =>
          client.transactional
            .get({ params: { messageId, organizationId } })
            .pipe(
              Effect.catchTag("TransactionalMessageNotFound", () =>
                Effect.succeed(null)
              )
            ),
        signal
      );
    },
    queryKey: ["organizations", organizationId, "transactional", messageId],
    retry: (count, error) => !isTerminalClientError(error) && count < 2,
  });

const MessageDetailsCard = ({
  message,
}: {
  readonly message: TransactionalMessage;
}) => (
  <LayerCard className="overflow-hidden border border-kumo-line">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-kumo-hairline bg-kumo-recessed px-4 py-3 sm:px-5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge variant={STATUS_VARIANTS[message.status]}>
          {STATUS_LABELS[message.status]}
        </Badge>
        <code className="font-mono text-xs break-all text-kumo-subtle">
          {message.id}
        </code>
        <InlineCopyText
          className="rounded bg-kumo-tint px-1.5 py-0.5 text-kumo-subtle ring-1 ring-kumo-hairline hover:bg-kumo-fill hover:text-kumo-strong [&_svg]:opacity-100"
          labels={{
            copied: "Copied",
            copyAction: `Copy message ID ${message.id}`,
          }}
          size="xs"
          value={message.id}
          variant="secondary"
        >
          Copy
        </InlineCopyText>
      </div>
      <time
        className="text-xs text-kumo-subtle tabular-nums"
        dateTime={message.createdAt.toString()}
      >
        Created {formatDateTime(message.createdAt)}
      </time>
    </div>

    <div className="p-4 sm:p-5">
      {message.failureDetail !== null || message.failureReason !== null ? (
        <div className="mb-4">
          <Banner
            description={message.failureDetail ?? undefined}
            icon={<WarningCircleIcon />}
            role="alert"
            title={
              message.failureReason === null
                ? "Delivery failed"
                : `Delivery failed (${message.failureReason})`
            }
            variant="error"
          />
        </div>
      ) : null}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-kumo-subtle">To</dt>
          <dd className="mt-0.5 font-medium text-kumo-strong">
            <Breakable value={message.to} />
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-kumo-subtle">From</dt>
          <dd className="mt-0.5 text-kumo-strong">
            {message.from.name === null
              ? message.from.email
              : `${message.from.name} <${message.from.email}>`}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-medium text-kumo-subtle">Subject</dt>
          <dd className="mt-0.5 break-words text-kumo-strong">
            {message.subject}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-kumo-subtle">Reply-to</dt>
          <dd className="mt-0.5 text-kumo-default">{message.replyTo ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-kumo-subtle">Template</dt>
          <dd className="mt-0.5">
            {message.templateId === null ? (
              <span className="text-kumo-subtle">Inline HTML</span>
            ) : (
              <Link
                className="font-mono text-xs text-kumo-strong underline underline-offset-2"
                params={{ templateId: message.templateId }}
                to="/templates/$templateId"
              >
                {message.templateId}
              </Link>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-kumo-subtle">
            Provider message ID
          </dt>
          <dd className="mt-0.5 font-mono text-xs break-all text-kumo-default">
            {message.providerMessageId ?? "—"}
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
          <dt className="text-xs font-medium text-kumo-subtle">Hard bounce</dt>
          <dd className="mt-0.5 text-kumo-default tabular-nums">
            {formatDateTime(message.hardBouncedAt)}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-kumo-subtle">Soft bounce</dt>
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
      </dl>
    </div>
  </LayerCard>
);

/**
 * Lightweight lookup page (`/transactional`) for inspecting the status,
 * provider message ID, and bounce/complaint timestamps of one Transactional
 * Message (`trx_…`) by ID.
 */
export const TransactionalLookupPage = ({
  messageId,
  onLookup,
  organization,
}: {
  readonly messageId: TransactionalMessageId | undefined;
  readonly onLookup: (nextId: TransactionalMessageId | undefined) => void;
  readonly organization: Organization;
}) => {
  const inputId = useId();
  const labelId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [prevMessageId, setPrevMessageId] = useState(messageId);
  const [draftId, setDraftId] = useState(messageId ?? "");
  const [inputError, setInputError] = useState<string | null>(null);

  if (prevMessageId !== messageId) {
    setPrevMessageId(messageId);
    setDraftId(messageId ?? "");
    setInputError(null);
  }

  const query = useTransactionalMessage(organization.id, messageId);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = draftId.trim();

    if (trimmed === "") {
      setInputError("Enter a transactional message ID starting with trx_.");
      inputRef.current?.focus();

      return;
    }

    const decoded = decodeMessageId(trimmed);

    if (Option.isNone(decoded)) {
      setInputError("Enter a valid transactional message ID (trx_…).");

      return;
    }

    setInputError(null);

    if (decoded.value === messageId) {
      void query.refetch();

      return;
    }

    onLookup(decoded.value);
  };

  let result: React.ReactNode = null;

  if (messageId === undefined) {
    result = (
      <EmptyState
        description="Paste a message ID returned by POST /api/organizations/:organizationId/transactional/send to inspect delivery status and feedback timestamps."
        title="Look up a transactional message"
      />
    );
  } else if (query.isPending) {
    result = (
      <div className="flex flex-col items-center justify-center py-10">
        <PatchLoader />
        <span className="sr-only">Looking up transactional message</span>
      </div>
    );
  } else if (query.isError && query.data === undefined) {
    result = (
      <LoadFailed
        onRetry={() => {
          void query.refetch();
        }}
        retrying={query.isFetching}
        title="Message status didn’t load"
      />
    );
  } else if (query.data === null || query.data === undefined) {
    result = (
      <EmptyState
        description="No transactional message with that ID exists in this organization."
        icon="slot"
        title="Message not found"
      />
    );
  } else {
    result = <MessageDetailsCard message={query.data} />;
  }

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description="Check delivery status, provider message ID, and bounce or complaint timestamps for any transactional message by its trx_ ID."
          title="Transactional"
        />

        <form
          className="mb-6 flex flex-col gap-2"
          noValidate
          onSubmit={handleSubmit}
        >
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={inputId}
            id={labelId}
          >
            Message ID
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              aria-describedby={inputError === null ? undefined : errorId}
              aria-invalid={inputError !== null || undefined}
              aria-labelledby={labelId}
              className="flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              id={inputId}
              onChange={(event) => {
                setDraftId(event.target.value);

                if (inputError !== null) {
                  setInputError(null);
                }
              }}
              placeholder="trx_01h455vb4pex5vsknk084sn02q"
              ref={inputRef}
              type="search"
              value={draftId}
            />
            <Button type="submit" variant="primary">
              Look up
            </Button>
          </div>
          {inputError === null ? null : (
            <p className="text-xs text-kumo-danger" id={errorId} role="alert">
              {inputError}
            </p>
          )}
        </form>

        {result}
      </div>
    </PageFrame>
  );
};
