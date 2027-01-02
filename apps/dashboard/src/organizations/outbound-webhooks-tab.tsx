import {
  Banner,
  Button,
  Checkbox,
  DropdownMenu,
  Input,
  LayerCard,
  Switch,
} from "@cloudflare/kumo";
import {
  hasRole,
  MAX_OUTBOUND_WEBHOOK_DESCRIPTION_LENGTH,
  MAX_OUTBOUND_WEBHOOKS_PER_ORG,
  OUTBOUND_WEBHOOK_DELIVERY_STATUSES,
  OUTBOUND_WEBHOOK_EVENTS,
  PAGE_SIZE,
  parseOutboundWebhookUrl,
  PlanVolumeLimitReached,
  PROVIDER_WEBHOOK_DELIVERY_STATUSES,
  PROVIDER_WEBHOOK_PROVIDERS,
} from "@repo/domain";
import type {
  CreatedOutboundWebhook,
  FailedJobKind,
  FailedJobSummary,
  Organization,
  OutboundWebhook,
  OutboundWebhookDelivery,
  OutboundWebhookDeliveryId,
  OutboundWebhookDeliveryStatus,
  OutboundWebhookEvent,
  ProviderWebhookDelivery,
  ProviderWebhookDeliveryId,
  ProviderWebhookDeliveryStatus,
  ProviderWebhookProvider,
} from "@repo/domain";
import { DateTime, Predicate } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import type { QuiltStatusTone } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
  ArrowsClockwise,
  CheckIcon,
  CopyIcon,
  DotsThreeIcon,
  LockSimpleIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  TrashIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Table } from "../layout/table.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useCreateOutboundWebhook,
  useDeleteOutboundWebhook,
  useFailedJobs,
  useOutboundWebhookDeliveries,
  useOutboundWebhooks,
  useProviderWebhookDeliveries,
  useRetryFailedJob,
  useRetryOutboundWebhookDelivery,
  useRetryProviderWebhookDelivery,
  useRotateOutboundWebhookSecret,
  useSendTestOutboundWebhook,
  useUpdateOutboundWebhook,
} from "./outbound-webhooks-api.ts";

export type OutboundWebhooksSubView =
  | "endpoints"
  | "deliveries"
  | "provider-webhooks"
  | "failed-jobs";

const isSubView = (value: string): value is OutboundWebhooksSubView =>
  value === "endpoints" ||
  value === "deliveries" ||
  value === "provider-webhooks" ||
  value === "failed-jobs";

const SIGNATURE_INPUT_FORMULA = "t.rawBody (timestamp + dot + raw JSON)";

const EVENT_GROUPS: readonly {
  readonly events: readonly {
    readonly event: OutboundWebhookEvent;
    readonly label: string;
  }[];
  readonly title: string;
}[] = [
  {
    events: [
      { event: "contact.created", label: "Contact created" },
      { event: "contact.unsubscribed", label: "Contact unsubscribed" },
      { event: "contact.opted_out", label: "Contact opted out" },
      { event: "contact.snoozed", label: "Contact snoozed" },
      { event: "contact.sunsetted", label: "Contact sunsetted" },
    ],
    title: "Contacts",
  },
  {
    events: [
      { event: "campaign.completed", label: "Campaign completed" },
      { event: "campaign.paused", label: "Campaign paused" },
    ],
    title: "Campaigns",
  },
  {
    events: [
      { event: "transactional.sent", label: "Transactional sent" },
      { event: "transactional.failed", label: "Transactional failed" },
      { event: "transactional.bounced", label: "Transactional bounced" },
      { event: "transactional.complained", label: "Transactional complained" },
    ],
    title: "Transactional",
  },
  {
    events: [
      { event: "email.bounced", label: "Email bounced" },
      { event: "email.complained", label: "Email complained" },
      { event: "email.opened", label: "Email opened" },
      { event: "email.clicked", label: "Email clicked" },
    ],
    title: "Email activity",
  },
];

const RENDERED_OUTBOUND_WEBHOOK_EVENTS = new Set<OutboundWebhookEvent>(
  EVENT_GROUPS.flatMap((group) => group.events.map((item) => item.event))
);

const SELECTABLE_EVENTS: readonly OutboundWebhookEvent[] =
  OUTBOUND_WEBHOOK_EVENTS.filter((event) =>
    RENDERED_OUTBOUND_WEBHOOK_EVENTS.has(event)
  );

const DELIVERY_STATUS_LABELS: Record<OutboundWebhookDeliveryStatus, string> = {
  delivered: "Delivered",
  failed: "Failed",
  pending: "Queued",
  retrying: "Retrying",
};

const DELIVERY_STATUS_TONES: Record<
  OutboundWebhookDeliveryStatus,
  QuiltStatusTone
> = {
  delivered: "ok",
  failed: "danger",
  pending: "slot",
  retrying: "warn",
};

const PROVIDER_LABELS: Record<ProviderWebhookProvider, string> = {
  lettermint: "Lettermint",
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "Amazon SES",
  smtp: "SMTP",
};

const PROVIDER_STATUS_LABELS: Record<ProviderWebhookDeliveryStatus, string> = {
  accepted: "Queued",
  failed: "Failed",
  processed: "Processed",
  rejected: "Rejected",
};

const PROVIDER_STATUS_TONES: Record<
  ProviderWebhookDeliveryStatus,
  QuiltStatusTone
> = {
  accepted: "slot",
  failed: "danger",
  processed: "ok",
  rejected: "warn",
};

const FAILED_JOB_KIND_LABELS: Record<FailedJobKind, string> = {
  campaign: "Campaign",
  contact_import: "Contact import",
  outbound_webhook_delivery: "Outbound webhook",
  provider_webhook_delivery: "Provider webhook",
  transactional_message: "Transactional",
};

const FAILED_JOB_RETRY_LABELS: Record<FailedJobKind, string> = {
  campaign: "Resume",
  contact_import: "Retry",
  outbound_webhook_delivery: "Retry",
  provider_webhook_delivery: "Retry",
  transactional_message: "Replay",
};

const MAX_VISIBLE_EVENT_CHIPS = 3;
const LONG_LOG_THRESHOLD = 140;

const ClampedLogText = ({
  label = "details",
  mono = false,
  text,
  tone = "subtle",
}: {
  readonly label?: "details" | "error" | "response";
  readonly mono?: boolean;
  readonly text: string;
  readonly tone?: "danger" | "subtle";
}) => {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const isLong = text.length > LONG_LOG_THRESHOLD || text.includes("\n");

  const colorClass =
    tone === "danger" ? "text-kumo-danger" : "text-kumo-subtle";

  const fontClass = mono ? "font-mono break-all" : "wrap-anywhere";

  if (!isLong) {
    return <p className={`text-xs ${fontClass} ${colorClass}`}>{text}</p>;
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <p
        className={`w-full text-xs ${fontClass} ${colorClass} ${
          expanded
            ? "max-h-40 overflow-y-auto overscroll-contain rounded border border-kumo-hairline bg-kumo-recessed px-2 py-1.5 whitespace-pre-wrap"
            : "line-clamp-2"
        }`}
        id={contentId}
        title={expanded ? undefined : text}
      >
        {text}
      </p>
      <button
        aria-controls={contentId}
        aria-expanded={expanded}
        className="inline-flex min-h-6 cursor-pointer items-center text-xs font-medium text-kumo-subtle underline decoration-kumo-line underline-offset-2 hover:text-kumo-strong focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
        onClick={() => setExpanded((current) => !current)}
        type="button"
      >
        {expanded ? `Hide ${label}` : `Show full ${label}`}
      </button>
    </div>
  );
};

const formatDateTime = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(dt));

const webhookErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      BillingAccountReadOnly:
        "This organization is in read-only mode. Reactivate your plan in Billing to manage webhooks or retry jobs.",
      FailedJobNotRetryable: "This job cannot be retried in its current state.",
      InsufficientRole:
        "Only an organization owner or admin can manage webhooks and retry jobs.",
      OutboundWebhookDeliveryNotFound:
        "That webhook delivery no longer exists.",
      OutboundWebhookDeliveryNotRetryable:
        "Only failed deliveries on an enabled endpoint can be retried.",
      OutboundWebhookLimitReached: `Each organization can configure at most ${MAX_OUTBOUND_WEBHOOKS_PER_ORG} outbound webhook endpoints.`,
      OutboundWebhookNotFound: "That outbound webhook no longer exists.",
      OutboundWebhookUrlBlocked:
        "That URL is blocked by Mailquilt’s outbound guard. Use a public https:// endpoint without embedded credentials.",
      PlanVolumeLimitReached: (err) =>
        err instanceof PlanVolumeLimitReached
          ? planVolumeLimitMessage(err)
          : "Your monthly send cap has been reached. Review Billing to upgrade or add capacity.",
      ProviderWebhookDeliveryNotFound:
        "That provider webhook delivery no longer exists.",
      TransactionalBodyRedacted:
        "The failed message’s body was already redacted by your retention policy and cannot be replayed.",
    },
  });

const TabLoading = ({ label }: { readonly label: string }) => (
  <div className="mt-6 flex justify-center py-12">
    <output aria-label={label}>
      <PatchLoader />
    </output>
  </div>
);

const SecretRevealBody = ({
  copyButtonRef,
  created,
}: {
  readonly copyButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly created: CreatedOutboundWebhook;
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(created.secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Banner
        description="For security, this secret is shown only once and cannot be retrieved later. Rotate the secret if you lose it."
        icon={<WarningIcon />}
        title="Copy your signing secret before closing"
        variant="alert"
      />
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-kumo-subtle">
          Signing secret
        </span>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="block min-w-0 flex-1 rounded-lg border border-kumo-line bg-kumo-recessed px-3 py-2 font-mono text-sm break-all text-kumo-strong select-all">
            {created.secret}
          </code>
          <Button
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            onClick={() => {
              void handleCopy();
            }}
            ref={copyButtonRef}
            type="button"
            variant="secondary"
          >
            {copied ? (
              <CheckIcon aria-hidden="true" className="size-4" />
            ) : (
              <CopyIcon aria-hidden="true" className="size-4" />
            )}
            <span>{copied ? "Copied" : "Copy secret"}</span>
          </Button>
        </div>
      </div>
      <p className="text-xs text-kumo-subtle">
        Verify{" "}
        <code className="mq-inline-mono">
          X-Mailquilt-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;
        </code>{" "}
        using HMAC-SHA256 over{" "}
        <code className="mq-inline-mono">{SIGNATURE_INPUT_FORMULA}</code>.
      </p>
    </div>
  );
};

interface EndpointFormErrors {
  description?: string;
  events?: string;
  url?: string;
}

const validateEndpointForm = (
  url: string,
  description: string,
  selectedEvents: readonly OutboundWebhookEvent[]
) => {
  const nextErrors: EndpointFormErrors = {};
  const parsed = parseOutboundWebhookUrl(url.trim());

  if (parsed === null) {
    nextErrors.url = "Enter a valid https:// URL without embedded credentials.";
  }

  const trimmedDescription = description.trim();

  if (trimmedDescription.length > MAX_OUTBOUND_WEBHOOK_DESCRIPTION_LENGTH) {
    nextErrors.description = `Use at most ${MAX_OUTBOUND_WEBHOOK_DESCRIPTION_LENGTH} characters.`;
  }

  const [firstEvent, ...restEvents] = selectedEvents;

  if (firstEvent === undefined) {
    nextErrors.events = "Select at least one event to subscribe to.";
  }

  if (
    parsed === null ||
    firstEvent === undefined ||
    nextErrors.description !== undefined
  ) {
    return { errors: nextErrors, valid: null };
  }

  const events: readonly [OutboundWebhookEvent, ...OutboundWebhookEvent[]] = [
    firstEvent,
    ...restEvents,
  ];

  return {
    errors: nextErrors,
    valid: {
      description: trimmedDescription.length > 0 ? trimmedDescription : null,
      events,
      url: parsed.normalizedUrl,
    },
  };
};

const EventSubscriptionPicker = ({
  error,
  onClear,
  onSelectAll,
  onToggle,
  selectedEvents,
}: {
  readonly error: string | undefined;
  readonly onClear: () => void;
  readonly onSelectAll: () => void;
  readonly onToggle: (event: OutboundWebhookEvent) => void;
  readonly selectedEvents: readonly OutboundWebhookEvent[];
}) => (
  <div className="flex flex-col gap-2.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-medium text-kumo-strong">
        Events ({selectedEvents.length})
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          className="h-7 px-2 text-xs max-sm:h-9 max-sm:text-sm"
          onClick={onSelectAll}
          size="sm"
          type="button"
          variant="secondary"
        >
          Select all
        </Button>
        <Button
          className="h-7 px-2 text-xs max-sm:h-9 max-sm:text-sm"
          onClick={onClear}
          size="sm"
          type="button"
          variant="secondary"
        >
          Clear
        </Button>
      </div>
    </div>

    <div className="flex max-h-60 flex-col gap-3.5 overflow-y-auto overscroll-contain rounded-lg border border-kumo-hairline px-3.5 py-3">
      {EVENT_GROUPS.map((group) => (
        <fieldset className="flex flex-col gap-2" key={group.title}>
          <legend className="mb-1 text-xs font-semibold text-kumo-subtle">
            {group.title}
          </legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {group.events.map(({ event, label }) => (
              <div className="flex min-h-6 items-center px-0.5" key={event}>
                <Checkbox
                  checked={selectedEvents.includes(event)}
                  label={label}
                  onCheckedChange={() => onToggle(event)}
                />
              </div>
            ))}
          </div>
        </fieldset>
      ))}
    </div>

    {error ? (
      <p className="text-sm text-kumo-danger" role="alert">
        {error}
      </p>
    ) : null}
  </div>
);

const formDialogCopy = (isEditing: boolean) =>
  isEditing
    ? {
        actionLabel: "Save endpoint",
        description:
          "Update the destination HTTPS URL, description, or subscribed events.",
        errorFallback:
          "Mailquilt couldn’t save that endpoint. Check your connection, then try again.",
        title: "Edit outbound webhook",
      }
    : {
        actionLabel: "Create endpoint",
        description:
          "Receive signed HTTPS POST deliveries whenever subscribed events occur in this organization.",
        errorFallback:
          "Mailquilt couldn’t create that endpoint. Check your connection, then try again.",
        title: "Add outbound webhook",
      };

const OutboundWebhookFormFields = ({
  description,
  errorFallback,
  errors,
  formId,
  mutationError,
  onClearEvents,
  onDescriptionChange,
  onSelectAllEvents,
  onSubmit,
  onToggleEvent,
  onUrlChange,
  selectedEvents,
  url,
  urlRef,
}: {
  readonly description: string;
  readonly errorFallback: string;
  readonly errors: Readonly<EndpointFormErrors>;
  readonly formId: string;
  readonly mutationError: Error | null;
  readonly onClearEvents: () => void;
  readonly onDescriptionChange: (value: string) => void;
  readonly onSelectAllEvents: () => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly onToggleEvent: (event: OutboundWebhookEvent) => void;
  readonly onUrlChange: (value: string) => void;
  readonly selectedEvents: readonly OutboundWebhookEvent[];
  readonly url: string;
  readonly urlRef: React.RefObject<HTMLInputElement | null>;
}) => {
  const urlId = useId();
  const urlErrorId = useId();
  const descId = useId();
  const descErrorId = useId();

  return (
    <form
      className="flex flex-col gap-4"
      id={formId}
      noValidate
      onSubmit={onSubmit}
    >
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={urlId}
          id={`${urlId}-label`}
        >
          Endpoint URL
        </label>
        <Input
          aria-describedby={errors.url ? urlErrorId : undefined}
          aria-invalid={errors.url ? true : undefined}
          aria-labelledby={`${urlId}-label`}
          autoComplete="off"
          className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${errors.url ? "!ring-kumo-danger" : ""}`}
          id={urlId}
          onChange={(event) => onUrlChange(event.target.value)}
          placeholder="https://api.example.com/webhooks/mailquilt"
          ref={urlRef}
          spellCheck={false}
          type="url"
          value={url}
        />
        {errors.url ? (
          <p className="text-sm text-kumo-danger" id={urlErrorId} role="alert">
            {errors.url}
          </p>
        ) : (
          <p className="text-xs text-kumo-subtle">
            Must be HTTPS. Redirects and private network addresses are blocked.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={descId}
            id={`${descId}-label`}
          >
            Description
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <Input
          aria-describedby={errors.description ? descErrorId : undefined}
          aria-invalid={errors.description ? true : undefined}
          aria-labelledby={`${descId}-label`}
          autoComplete="off"
          className={`w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${errors.description ? "!ring-kumo-danger" : ""}`}
          id={descId}
          onChange={(event) => onDescriptionChange(event.target.value)}
          placeholder="Sync unsubscribes to CRM"
          value={description}
        />
        {errors.description ? (
          <p className="text-sm text-kumo-danger" id={descErrorId} role="alert">
            {errors.description}
          </p>
        ) : null}
      </div>

      <EventSubscriptionPicker
        error={errors.events}
        onClear={onClearEvents}
        onSelectAll={onSelectAllEvents}
        onToggle={onToggleEvent}
        selectedEvents={selectedEvents}
      />

      {mutationError ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={webhookErrorMessage(mutationError, errorFallback)}
          variant="error"
        />
      ) : null}
    </form>
  );
};

const DEFAULT_SUBSCRIBED_EVENTS: readonly OutboundWebhookEvent[] = [
  "contact.created",
  "transactional.failed",
];

const initialFormValues = (editing: OutboundWebhook | null) => ({
  description: editing?.description ?? "",
  events: editing ? editing.events : DEFAULT_SUBSCRIBED_EVENTS,
  url: editing?.url ?? "",
});

const OutboundWebhookFormDialog = ({
  editing,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly editing: OutboundWebhook | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const create = useCreateOutboundWebhook(organization.id);
  const update = useUpdateOutboundWebhook(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const urlRef = useRef<HTMLInputElement>(null);
  const copySecretRef = useRef<HTMLButtonElement>(null);

  const initial = initialFormValues(editing);
  const [initializedForOpen, setInitializedForOpen] = useState(false);
  const [url, setUrl] = useState(initial.url);
  const [description, setDescription] = useState(initial.description);

  const [selectedEvents, setSelectedEvents] = useState<
    readonly OutboundWebhookEvent[]
  >(initial.events);

  const [errors, setErrors] = useState<Readonly<EndpointFormErrors>>({});

  const [createdSecret, setCreatedSecret] =
    useState<CreatedOutboundWebhook | null>(null);

  if (open && !initializedForOpen) {
    setInitializedForOpen(true);
    setUrl(initial.url);
    setDescription(initial.description);
    setSelectedEvents(initial.events);
    setErrors({});
    setCreatedSecret(null);
  }

  useEffect(() => {
    if (open && createdSecret !== null) {
      copySecretRef.current?.focus();
    }
  }, [createdSecret, open]);

  const busy = create.isPending || update.isPending;
  const mutationError = editing ? update.error : create.error;
  const copy = formDialogCopy(editing !== null);
  const revealingSecret = createdSecret !== null;

  const dialogChrome = revealingSecret
    ? {
        actionLabel: undefined,
        description:
          "Store this signing secret in your receiving server now. Mailquilt signs every request with HMAC-SHA256 using X-Mailquilt-Signature.",
        dismissLabel: "Done",
        formId: undefined,
        title: "Endpoint created",
      }
    : {
        actionLabel: copy.actionLabel,
        description: copy.description,
        dismissLabel: "Cancel",
        formId,
        title: copy.title,
      };

  const toggleEvent = (event: OutboundWebhookEvent) => {
    setSelectedEvents((current) =>
      current.includes(event)
        ? current.filter((item) => item !== event)
        : [...current, event]
    );

    if (errors.events !== undefined) {
      setErrors((prev) => ({ ...prev, events: undefined }));
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (busy) {
      return;
    }

    const { errors: nextErrors, valid } = validateEndpointForm(
      url,
      description,
      selectedEvents
    );

    if (valid === null) {
      setErrors(nextErrors);

      if (nextErrors.url !== undefined) {
        urlRef.current?.focus();
      }

      return;
    }

    if (editing) {
      update.mutate(
        {
          ...valid,
          outboundWebhookId: editing.id,
        },
        {
          onSuccess: () => {
            toasts.add({ title: "Updated outbound webhook" });
            onOpenChange(false);
          },
        }
      );

      return;
    }

    create.mutate(valid, {
      onSuccess: (created) => {
        toasts.add({ title: "Created outbound webhook" });
        setCreatedSecret(created);
      },
    });
  };

  const handleUrlChange = (nextUrl: string) => {
    setUrl(nextUrl);

    if (errors.url !== undefined) {
      setErrors((prev) => ({ ...prev, url: undefined }));
    }

    if (create.isError) {
      create.reset();
    }

    if (update.isError) {
      update.reset();
    }
  };

  const handleDescriptionChange = (nextDescription: string) => {
    setDescription(nextDescription);

    if (errors.description !== undefined) {
      setErrors((prev) => ({ ...prev, description: undefined }));
    }
  };

  return (
    <ActionDialog
      actionLabel={dialogChrome.actionLabel}
      busy={busy}
      description={dialogChrome.description}
      dismissLabel={dialogChrome.dismissLabel}
      finalFocus={finalFocus}
      formId={dialogChrome.formId}
      initialFocus={revealingSecret ? copySecretRef : urlRef}
      keepRootMounted
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={dialogChrome.title}
    >
      {createdSecret ? (
        <SecretRevealBody
          copyButtonRef={copySecretRef}
          created={createdSecret}
        />
      ) : (
        <OutboundWebhookFormFields
          description={description}
          errorFallback={copy.errorFallback}
          errors={errors}
          formId={formId}
          mutationError={mutationError}
          onClearEvents={() => {
            setSelectedEvents([]);
          }}
          onDescriptionChange={handleDescriptionChange}
          onSelectAllEvents={() => {
            setSelectedEvents([...SELECTABLE_EVENTS]);
            setErrors((prev) => ({ ...prev, events: undefined }));
          }}
          onSubmit={handleSubmit}
          onToggleEvent={toggleEvent}
          onUrlChange={handleUrlChange}
          selectedEvents={selectedEvents}
          url={url}
          urlRef={urlRef}
        />
      )}
    </ActionDialog>
  );
};

const RotateOutboundSecretDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  webhook,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly webhook: OutboundWebhook | null;
}) => {
  const rotate = useRotateOutboundWebhookSecret(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const copySecretRef = useRef<HTMLButtonElement>(null);

  const [rotatedSecret, setRotatedSecret] =
    useState<CreatedOutboundWebhook | null>(null);

  useEffect(() => {
    if (open && rotatedSecret !== null) {
      copySecretRef.current?.focus();
    }
  }, [open, rotatedSecret]);

  const revealingSecret = rotatedSecret !== null;

  let dialogDescription = "";

  if (revealingSecret) {
    dialogDescription =
      "Update your receiving server with this new signing secret. Mailquilt signs every request with HMAC-SHA256 using X-Mailquilt-Signature.";
  } else if (webhook) {
    dialogDescription = `Generate a new whsec_ signing secret for ${webhook.url}? Deliveries immediately start signing with the new secret.`;
  }

  return (
    <ActionDialog
      actionLabel={revealingSecret ? undefined : "Rotate secret"}
      busy={rotate.isPending}
      description={dialogDescription}
      dismissLabel={revealingSecret ? "Done" : "Cancel"}
      finalFocus={finalFocus}
      formId={revealingSecret ? undefined : formId}
      initialFocus={revealingSecret ? copySecretRef : undefined}
      keepRootMounted
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={revealingSecret ? "New signing secret" : "Rotate signing secret"}
    >
      {rotatedSecret ? (
        <SecretRevealBody
          copyButtonRef={copySecretRef}
          created={rotatedSecret}
        />
      ) : (
        <form
          className="flex flex-col gap-3"
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();

            if (!webhook || rotate.isPending) {
              return;
            }

            rotate.mutate(webhook.id, {
              onSuccess: (rotated) => {
                toasts.add({ title: "Rotated signing secret" });
                setRotatedSecret(rotated);
              },
            });
          }}
        >
          {rotate.isError ? (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={webhookErrorMessage(
                rotate.error,
                "Mailquilt couldn’t rotate the signing secret. Try again."
              )}
              variant="error"
            />
          ) : null}
        </form>
      )}
    </ActionDialog>
  );
};

const DeleteOutboundWebhookDialog = ({
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
  webhook,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onDeleted: () => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly webhook: OutboundWebhook | null;
}) => {
  const remove = useDeleteOutboundWebhook(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel="Delete endpoint"
      busy={remove.isPending}
      description={
        webhook
          ? `Delete ${webhook.url} and its delivery logs? Pending deliveries for this endpoint will not be sent.`
          : ""
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Delete outbound webhook"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!webhook || remove.isPending) {
            return;
          }

          remove.mutate(webhook.id, {
            onSuccess: () => {
              onDeleted();
              toasts.add({ title: "Deleted outbound webhook" });
              onOpenChange(false);
            },
          });
        }}
      >
        {remove.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={webhookErrorMessage(
              remove.error,
              "Mailquilt couldn’t delete that endpoint. Try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const EndpointRow = ({
  onDelete,
  onEdit,
  onRotate,
  organization,
  webhook,
}: {
  readonly onDelete: (
    webhook: OutboundWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onEdit: (
    webhook: OutboundWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onRotate: (
    webhook: OutboundWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly organization: Organization;
  readonly webhook: OutboundWebhook;
}) => {
  const update = useUpdateOutboundWebhook(organization.id);
  const sendTest = useSendTestOutboundWebhook(organization.id);
  const toasts = useConfirmationToast();

  const rowProblem = useProblemToast(
    `outbound-webhook-row-${webhook.id}`,
    `${organization.id}:${webhook.id}`
  );

  const menuRef = useRef<HTMLButtonElement>(null);

  const visibleEvents = webhook.events.slice(0, MAX_VISIBLE_EVENT_CHIPS);
  const hiddenCount = webhook.events.length - visibleEvents.length;

  const statusTone: QuiltStatusTone =
    webhook.lastDeliveryStatus === null
      ? "slot"
      : DELIVERY_STATUS_TONES[webhook.lastDeliveryStatus];

  const statusLabel =
    webhook.lastDeliveryStatus === null
      ? "No deliveries yet"
      : DELIVERY_STATUS_LABELS[webhook.lastDeliveryStatus];

  return (
    <div className="flex flex-col gap-3 px-4 py-3.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-mono text-sm font-medium break-all text-kumo-strong">
              {webhook.url}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
              <QuiltStatusBlock tone={statusTone} />
              <span>{statusLabel}</span>
            </span>
          </div>
          {webhook.description ? (
            <p className="text-sm text-kumo-subtle">{webhook.description}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5">
            {visibleEvents.map((event) => (
              <SquareChip className="mq-inline-mono" key={event}>
                {event}
              </SquareChip>
            ))}
            {hiddenCount > 0 ? (
              <SquareChip>+{hiddenCount} more</SquareChip>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
          <Switch
            aria-disabled={update.isPending || undefined}
            aria-label={`Enable ${webhook.url}`}
            checked={webhook.enabled}
            onCheckedChange={(checked) => {
              if (update.isPending) {
                return;
              }

              rowProblem.clear();
              update.mutate(
                { enabled: checked, outboundWebhookId: webhook.id },
                {
                  onError: (error) => {
                    rowProblem.show({
                      title: webhookErrorMessage(
                        error,
                        "Mailquilt couldn’t update that endpoint. Try again."
                      ),
                    });
                  },
                  onSuccess: () => {
                    rowProblem.clear();
                    toasts.add({
                      title: checked
                        ? "Enabled outbound webhook"
                        : "Disabled outbound webhook",
                    });
                  },
                }
              );
            }}
            transitioning={update.isPending}
          />

          <div className="flex items-center gap-1.5">
            <BusyButton
              aria-label={
                webhook.enabled
                  ? `Send test to ${webhook.url}`
                  : `Send test unavailable while ${webhook.url} is disabled`
              }
              busy={sendTest.isPending}
              busyLabel="Sending…"
              className="h-8 max-sm:h-9"
              disabled={!webhook.enabled}
              onClick={() => {
                if (!webhook.enabled) {
                  return;
                }

                rowProblem.clear();
                sendTest.mutate(webhook.id, {
                  onError: (error) => {
                    rowProblem.show({
                      title: webhookErrorMessage(
                        error,
                        "Mailquilt couldn’t queue the test ping. Try again."
                      ),
                    });
                  },
                  onSuccess: () => {
                    rowProblem.clear();
                    toasts.add({
                      description:
                        "Check Outbound deliveries to inspect the HTTP response.",
                      title: "Queued signed webhook.test ping",
                    });
                  },
                });
              }}
              size="sm"
              title={
                webhook.enabled
                  ? undefined
                  : "Enable this endpoint to send a test ping"
              }
              type="button"
              variant="secondary"
            >
              <PaperPlaneTiltIcon aria-hidden="true" className="size-3.5" />
              <span>Send test</span>
            </BusyButton>

            <DropdownMenu>
              <DropdownMenu.Trigger
                className="mq-press inline-flex size-[34px] cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-[38px]"
                ref={menuRef}
                render={
                  <button
                    aria-label={`More actions for ${webhook.url}`}
                    type="button"
                  />
                }
              >
                <DotsThreeIcon aria-hidden="true" className="size-4" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end">
                <DropdownMenu.Item
                  icon={<PencilSimpleIcon className="size-4" />}
                  onClick={() => onEdit(webhook, menuRef.current)}
                >
                  Edit endpoint
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  icon={<LockSimpleIcon className="size-4" />}
                  onClick={() => onRotate(webhook, menuRef.current)}
                >
                  Rotate signing secret
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  icon={<TrashIcon className="size-4" />}
                  onClick={() => onDelete(webhook, menuRef.current)}
                  variant="danger"
                >
                  Delete endpoint
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </div>
  );
};

const OutboundDeliveriesView = ({
  endpoints,
  organization,
}: {
  readonly endpoints: readonly OutboundWebhook[];
  readonly organization: Organization;
}) => {
  const [selectedEndpoint, setSelectedEndpoint] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");

  const [cursor, setCursor] = useState<
    PageCursor<OutboundWebhookDeliveryId> | undefined
  >(undefined);

  const [pageRange, setPageRange] = useState({ previousStart: 0, start: 0 });

  const filter = useMemo(
    () => ({
      ...cursor,
      outboundWebhookId:
        selectedEndpoint === "all"
          ? undefined
          : endpoints.find((ep) => ep.id === selectedEndpoint)?.id,
      status:
        selectedStatus === "all"
          ? undefined
          : OUTBOUND_WEBHOOK_DELIVERY_STATUSES.find(
              (status) => status === selectedStatus
            ),
    }),
    [cursor, endpoints, selectedEndpoint, selectedStatus]
  );

  const query = useOutboundWebhookDeliveries(organization.id, filter, true);
  const retry = useRetryOutboundWebhookDelivery(organization.id);
  const toasts = useConfirmationToast();

  const retryProblem = useProblemToast(
    `outbound-delivery-retry-${organization.id}`,
    `${organization.id}:${selectedEndpoint}:${selectedStatus}`
  );

  const handleRetryDelivery = (deliveryId: OutboundWebhookDeliveryId) => {
    retryProblem.clear();
    retry.mutate(deliveryId, {
      onError: (error) => {
        retryProblem.show({
          title: webhookErrorMessage(
            error,
            "Mailquilt couldn’t retry that delivery. Try again."
          ),
        });
      },
      onSuccess: () => {
        retryProblem.clear();
        toasts.add({
          title: "Queued outbound webhook retry",
        });
      },
    });
  };

  const endpointItems = useMemo(
    () =>
      Object.fromEntries([
        ["all", "All endpoints"],
        ...endpoints.map((ep) => [ep.id, ep.description ?? ep.url] as const),
      ]),
    [endpoints]
  );

  const statusItems = useMemo(
    () =>
      Object.fromEntries([
        ["all", "All statuses"],
        ...OUTBOUND_WEBHOOK_DELIVERY_STATUSES.map(
          (status) => [status, DELIVERY_STATUS_LABELS[status]] as const
        ),
      ]),
    []
  );

  if (loadingFirstTime(query)) {
    return <TabLoading label="Loading outbound webhook deliveries" />;
  }

  if (failedWithoutRealData(query) || query.data === undefined) {
    return (
      <TableRegion label="Outbound webhook deliveries">
        <LoadFailed
          onRetry={() => {
            void query.refetch();
          }}
          retrying={query.isFetching}
          title="Outbound deliveries didn’t load"
        />
      </TableRegion>
    );
  }

  const page = query.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-56">
          <LabeledSelect
            className="w-full"
            items={endpointItems}
            label="Endpoint"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                setSelectedEndpoint(value);
                setCursor(undefined);
                setPageRange((current) => ({
                  previousStart: current.start,
                  start: 0,
                }));
              }
            }}
            value={selectedEndpoint}
          >
            <LabeledSelect.Option value="all">
              All endpoints
            </LabeledSelect.Option>
            {endpoints.map((ep) => (
              <LabeledSelect.Option key={ep.id} value={ep.id}>
                {ep.description ?? ep.url}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
        <div className="w-full sm:w-44">
          <LabeledSelect
            className="w-full"
            items={statusItems}
            label="Status"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                setSelectedStatus(value);
                setCursor(undefined);
                setPageRange((current) => ({
                  previousStart: current.start,
                  start: 0,
                }));
              }
            }}
            value={selectedStatus}
          >
            <LabeledSelect.Option value="all">
              All statuses
            </LabeledSelect.Option>
            {OUTBOUND_WEBHOOK_DELIVERY_STATUSES.map((status) => (
              <LabeledSelect.Option key={status} value={status}>
                {DELIVERY_STATUS_LABELS[status]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
      </div>

      {page.deliveries.length === 0 ? (
        <TableRegion label="Outbound webhook deliveries">
          <EmptyState
            description="Signed webhook deliveries appear here once events fire or you send a test ping."
            title="No outbound deliveries yet"
          />
        </TableRegion>
      ) : (
        <TableRegion
          busy={query.isFetching && !query.isPending}
          footer={
            page.prevCursor !== null || page.nextCursor !== null ? (
              <CursorPager
                label="Pages of outbound webhook deliveries"
                loading={query.isFetching}
                next={page.nextCursor}
                onPage={(nextPage) => {
                  setCursor(nextPage);
                  setPageRange((current) => ({
                    previousStart: current.start,
                    start:
                      "after" in nextPage
                        ? current.start + page.deliveries.length
                        : Math.max(0, current.start - PAGE_SIZE),
                  }));
                }}
                previous={page.prevCursor}
                shown={page.deliveries.length}
                start={
                  query.isPlaceholderData
                    ? pageRange.previousStart
                    : pageRange.start
                }
                total={page.total}
                totalCapped={page.totalCapped}
              />
            ) : undefined
          }
          label="Outbound webhook deliveries"
        >
          <LayerCard className="hidden overflow-x-auto sm:block">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>Event</Table.Head>
                  <Table.Head>Status</Table.Head>
                  <Table.Head>Attempts</Table.Head>
                  <Table.Head>Timestamp</Table.Head>
                  <Table.Head className="text-right">Action</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {page.deliveries.map((delivery: OutboundWebhookDelivery) => {
                  const retryingThis =
                    retry.isPending && retry.variables === delivery.id;

                  const showResponse =
                    delivery.responseSnippet !== null &&
                    delivery.responseSnippet !== "" &&
                    delivery.responseSnippet !== delivery.errorMessage;

                  return (
                    <Table.Row key={delivery.id}>
                      <Table.Cell className="max-w-sm">
                        <div className="flex max-w-sm min-w-0 flex-col gap-1">
                          <span className="font-mono text-xs font-medium text-kumo-strong">
                            {delivery.eventType}
                          </span>
                          <span
                            className="truncate font-mono text-xs text-kumo-subtle"
                            title={delivery.webhookUrl}
                          >
                            {delivery.webhookUrl}
                          </span>
                          {delivery.errorMessage ? (
                            <ClampedLogText
                              label="error"
                              text={delivery.errorMessage}
                              tone="danger"
                            />
                          ) : null}
                          {showResponse && delivery.responseSnippet ? (
                            <ClampedLogText
                              label="response"
                              mono
                              text={delivery.responseSnippet}
                              tone="subtle"
                            />
                          ) : null}
                        </div>
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap">
                        <div className="flex items-center gap-1.5 text-sm">
                          <QuiltStatusBlock
                            tone={DELIVERY_STATUS_TONES[delivery.status]}
                          />
                          <span className="text-kumo-strong">
                            {DELIVERY_STATUS_LABELS[delivery.status]}
                          </span>
                          {delivery.httpStatus === null ? null : (
                            <SquareChip className="mq-inline-mono">
                              {delivery.httpStatus}
                            </SquareChip>
                          )}
                        </div>
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap text-kumo-subtle tabular-nums">
                        {delivery.attemptCount} / {delivery.maxAttempts}
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap text-kumo-subtle">
                        {formatDateTime(
                          delivery.deliveredAt ??
                            delivery.failedAt ??
                            delivery.createdAt
                        )}
                      </Table.Cell>
                      <Table.Cell className="text-right whitespace-nowrap">
                        <div className="flex items-center justify-end">
                          {delivery.status === "failed" ? (
                            <BusyButton
                              busy={retryingThis}
                              busyLabel="Retrying…"
                              className="h-8"
                              onClick={() => handleRetryDelivery(delivery.id)}
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              <ArrowsClockwise
                                aria-hidden="true"
                                className="size-3.5"
                              />
                              <span>Retry</span>
                            </BusyButton>
                          ) : (
                            <span className="text-xs text-kumo-subtle">
                              None
                            </span>
                          )}
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table>
          </LayerCard>

          <LayerCard className="overflow-hidden sm:hidden">
            <div className="divide-y divide-kumo-hairline">
              {page.deliveries.map((delivery: OutboundWebhookDelivery) => {
                const retryingThis =
                  retry.isPending && retry.variables === delivery.id;

                const showResponse =
                  delivery.responseSnippet !== null &&
                  delivery.responseSnippet !== "" &&
                  delivery.responseSnippet !== delivery.errorMessage;

                return (
                  <div
                    className="flex min-w-0 flex-col gap-2.5 px-4 py-3.5"
                    key={delivery.id}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium break-all text-kumo-strong">
                        {delivery.eventType}
                      </span>
                      <div className="flex items-center gap-1.5 text-xs">
                        <QuiltStatusBlock
                          tone={DELIVERY_STATUS_TONES[delivery.status]}
                        />
                        <span className="font-medium text-kumo-strong">
                          {DELIVERY_STATUS_LABELS[delivery.status]}
                        </span>
                        {delivery.httpStatus === null ? null : (
                          <SquareChip className="mq-inline-mono">
                            {delivery.httpStatus}
                          </SquareChip>
                        )}
                      </div>
                    </div>

                    <p className="font-mono text-xs break-all text-kumo-subtle">
                      {delivery.webhookUrl}
                    </p>
                    {delivery.errorMessage ? (
                      <ClampedLogText
                        label="error"
                        text={delivery.errorMessage}
                        tone="danger"
                      />
                    ) : null}
                    {showResponse && delivery.responseSnippet ? (
                      <ClampedLogText
                        label="response"
                        mono
                        text={delivery.responseSnippet}
                        tone="subtle"
                      />
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-kumo-subtle">
                      <span className="tabular-nums">
                        Attempts: {delivery.attemptCount} /{" "}
                        {delivery.maxAttempts}
                      </span>
                      <span>
                        {formatDateTime(
                          delivery.deliveredAt ??
                            delivery.failedAt ??
                            delivery.createdAt
                        )}
                      </span>
                    </div>

                    {delivery.status === "failed" ? (
                      <BusyButton
                        busy={retryingThis}
                        busyLabel="Retrying…"
                        className="h-10 w-full justify-center text-base max-sm:h-11 pointer-coarse:h-11"
                        onClick={() => handleRetryDelivery(delivery.id)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        <ArrowsClockwise
                          aria-hidden="true"
                          className="size-3.5"
                        />
                        <span>Retry</span>
                      </BusyButton>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </LayerCard>
        </TableRegion>
      )}
    </div>
  );
};

const ProviderWebhooksView = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const [selectedProvider, setSelectedProvider] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");

  const [cursor, setCursor] = useState<
    PageCursor<ProviderWebhookDeliveryId> | undefined
  >(undefined);

  const [pageRange, setPageRange] = useState({ previousStart: 0, start: 0 });

  const filter = useMemo(
    () => ({
      ...cursor,
      provider:
        selectedProvider === "all"
          ? undefined
          : PROVIDER_WEBHOOK_PROVIDERS.find(
              (provider) => provider === selectedProvider
            ),
      status:
        selectedStatus === "all"
          ? undefined
          : PROVIDER_WEBHOOK_DELIVERY_STATUSES.find(
              (status) => status === selectedStatus
            ),
    }),
    [cursor, selectedProvider, selectedStatus]
  );

  const query = useProviderWebhookDeliveries(organization.id, filter, true);
  const retry = useRetryProviderWebhookDelivery(organization.id);
  const toasts = useConfirmationToast();

  const retryProblem = useProblemToast(
    `provider-webhook-retry-${organization.id}`,
    `${organization.id}:${selectedProvider}:${selectedStatus}`
  );

  const handleRetryProviderWebhook = (
    deliveryId: ProviderWebhookDeliveryId
  ) => {
    retryProblem.clear();
    retry.mutate(deliveryId, {
      onError: (error) => {
        retryProblem.show({
          title: webhookErrorMessage(
            error,
            "Mailquilt couldn’t retry that provider webhook. Try again."
          ),
        });
      },
      onSuccess: () => {
        retryProblem.clear();
        toasts.add({
          title: "Re-queued provider webhook",
        });
      },
    });
  };

  const providerItems = useMemo(
    () =>
      Object.fromEntries([
        ["all", "All providers"],
        ...PROVIDER_WEBHOOK_PROVIDERS.map(
          (provider) => [provider, PROVIDER_LABELS[provider]] as const
        ),
      ]),
    []
  );

  const statusItems = useMemo(
    () =>
      Object.fromEntries([
        ["all", "All statuses"],
        ...PROVIDER_WEBHOOK_DELIVERY_STATUSES.map(
          (status) => [status, PROVIDER_STATUS_LABELS[status]] as const
        ),
      ]),
    []
  );

  if (loadingFirstTime(query)) {
    return <TabLoading label="Loading provider webhook deliveries" />;
  }

  if (failedWithoutRealData(query) || query.data === undefined) {
    return (
      <TableRegion label="Incoming provider webhooks">
        <LoadFailed
          onRetry={() => {
            void query.refetch();
          }}
          retrying={query.isFetching}
          title="Provider webhooks didn’t load"
        />
      </TableRegion>
    );
  }

  const page = query.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-48">
          <LabeledSelect
            className="w-full"
            items={providerItems}
            label="Provider"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                setSelectedProvider(value);
                setCursor(undefined);
                setPageRange((current) => ({
                  previousStart: current.start,
                  start: 0,
                }));
              }
            }}
            value={selectedProvider}
          >
            <LabeledSelect.Option value="all">
              All providers
            </LabeledSelect.Option>
            {PROVIDER_WEBHOOK_PROVIDERS.map((provider) => (
              <LabeledSelect.Option key={provider} value={provider}>
                {PROVIDER_LABELS[provider]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
        <div className="w-full sm:w-44">
          <LabeledSelect
            className="w-full"
            items={statusItems}
            label="Status"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                setSelectedStatus(value);
                setCursor(undefined);
                setPageRange((current) => ({
                  previousStart: current.start,
                  start: 0,
                }));
              }
            }}
            value={selectedStatus}
          >
            <LabeledSelect.Option value="all">
              All statuses
            </LabeledSelect.Option>
            {PROVIDER_WEBHOOK_DELIVERY_STATUSES.map((status) => (
              <LabeledSelect.Option key={status} value={status}>
                {PROVIDER_STATUS_LABELS[status]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
      </div>

      {page.deliveries.length === 0 ? (
        <TableRegion label="Incoming provider webhooks">
          <EmptyState
            description="Bounce, complaint, and unsubscribe notifications posted by Amazon SES, Postmark, Mailgun, SendGrid, or SMTP appear here."
            title="No provider webhooks received yet"
          />
        </TableRegion>
      ) : (
        <TableRegion
          busy={query.isFetching && !query.isPending}
          footer={
            page.prevCursor !== null || page.nextCursor !== null ? (
              <CursorPager
                label="Pages of incoming provider webhooks"
                loading={query.isFetching}
                next={page.nextCursor}
                onPage={(nextPage) => {
                  setCursor(nextPage);
                  setPageRange((current) => ({
                    previousStart: current.start,
                    start:
                      "after" in nextPage
                        ? current.start + page.deliveries.length
                        : Math.max(0, current.start - PAGE_SIZE),
                  }));
                }}
                previous={page.prevCursor}
                shown={page.deliveries.length}
                start={
                  query.isPlaceholderData
                    ? pageRange.previousStart
                    : pageRange.start
                }
                total={page.total}
                totalCapped={page.totalCapped}
              />
            ) : undefined
          }
          label="Incoming provider webhooks"
        >
          <LayerCard className="hidden overflow-x-auto sm:block">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>Provider</Table.Head>
                  <Table.Head>Status</Table.Head>
                  <Table.Head>Events</Table.Head>
                  <Table.Head>Received</Table.Head>
                  <Table.Head className="text-right">Action</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {page.deliveries.map((delivery: ProviderWebhookDelivery) => {
                  const retryingThis =
                    retry.isPending && retry.variables === delivery.id;

                  return (
                    <Table.Row key={delivery.id}>
                      <Table.Cell className="max-w-sm">
                        <div className="flex max-w-sm min-w-0 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <SquareChip>
                              {PROVIDER_LABELS[delivery.provider]}
                            </SquareChip>
                            {delivery.providerConnectionName ? (
                              <span className="text-sm font-medium wrap-anywhere text-kumo-strong">
                                {delivery.providerConnectionName}
                              </span>
                            ) : null}
                          </div>
                          {delivery.detail ? (
                            <ClampedLogText
                              text={delivery.detail}
                              tone="subtle"
                            />
                          ) : null}
                        </div>
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap">
                        <div className="flex items-center gap-1.5 text-sm">
                          <QuiltStatusBlock
                            tone={PROVIDER_STATUS_TONES[delivery.status]}
                          />
                          <span className="text-kumo-strong">
                            {PROVIDER_STATUS_LABELS[delivery.status]}
                          </span>
                          <SquareChip className="mq-inline-mono">
                            {delivery.httpStatus}
                          </SquareChip>
                        </div>
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap text-kumo-subtle tabular-nums">
                        {delivery.eventCount}
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap text-kumo-subtle">
                        {formatDateTime(
                          delivery.processedAt ?? delivery.receivedAt
                        )}
                      </Table.Cell>
                      <Table.Cell className="text-right whitespace-nowrap">
                        <div className="flex items-center justify-end">
                          {delivery.retryable ? (
                            <BusyButton
                              busy={retryingThis}
                              busyLabel="Retrying…"
                              className="h-8"
                              onClick={() =>
                                handleRetryProviderWebhook(delivery.id)
                              }
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              <ArrowsClockwise
                                aria-hidden="true"
                                className="size-3.5"
                              />
                              <span>Retry</span>
                            </BusyButton>
                          ) : (
                            <span className="text-xs text-kumo-subtle">
                              None
                            </span>
                          )}
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table>
          </LayerCard>

          <LayerCard className="overflow-hidden sm:hidden">
            <div className="divide-y divide-kumo-hairline">
              {page.deliveries.map((delivery: ProviderWebhookDelivery) => {
                const retryingThis =
                  retry.isPending && retry.variables === delivery.id;

                return (
                  <div
                    className="flex min-w-0 flex-col gap-2.5 px-4 py-3.5"
                    key={delivery.id}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SquareChip>
                          {PROVIDER_LABELS[delivery.provider]}
                        </SquareChip>
                        {delivery.providerConnectionName ? (
                          <span className="text-sm font-medium wrap-anywhere text-kumo-strong">
                            {delivery.providerConnectionName}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs">
                        <QuiltStatusBlock
                          tone={PROVIDER_STATUS_TONES[delivery.status]}
                        />
                        <span className="font-medium text-kumo-strong">
                          {PROVIDER_STATUS_LABELS[delivery.status]}
                        </span>
                        <SquareChip className="mq-inline-mono">
                          {delivery.httpStatus}
                        </SquareChip>
                      </div>
                    </div>

                    {delivery.detail ? (
                      <ClampedLogText text={delivery.detail} tone="subtle" />
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-kumo-subtle">
                      <span className="tabular-nums">
                        {delivery.eventCount}{" "}
                        {delivery.eventCount === 1 ? "event" : "events"}
                      </span>
                      <span>
                        {formatDateTime(
                          delivery.processedAt ?? delivery.receivedAt
                        )}
                      </span>
                    </div>

                    {delivery.retryable ? (
                      <BusyButton
                        busy={retryingThis}
                        busyLabel="Retrying…"
                        className="h-10 w-full justify-center text-base max-sm:h-11 pointer-coarse:h-11"
                        onClick={() => handleRetryProviderWebhook(delivery.id)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        <ArrowsClockwise
                          aria-hidden="true"
                          className="size-3.5"
                        />
                        <span>Retry</span>
                      </BusyButton>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </LayerCard>
        </TableRegion>
      )}
    </div>
  );
};

const ResumeAutoPausedCampaignDialog = ({
  busy,
  error,
  finalFocus,
  job,
  onConfirm,
  onExited,
  onOpenChange,
  open,
}: {
  readonly busy: boolean;
  readonly error: Error | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly job: FailedJobSummary | null;
  readonly onConfirm: (target: FailedJobSummary) => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) => {
  const formId = useId();
  const isSesTenantPause = job?.pauseReason === "ses-tenant-disabled";

  let description = "";

  if (job !== null) {
    description = isSesTenantPause
      ? `“${job.title}” was automatically paused because Amazon SES disabled sending for the provider connection’s tenant. Confirm that the tenant is enabled or reinstated in AWS SES before resuming.`
      : `“${job.title}” was automatically paused by Mailquilt’s deliverability guardrail. Confirm that you have inspected the bounce or complaint spike before resuming.`;
  }

  return (
    <ActionDialog
      actionLabel={isSesTenantPause ? "Resume sending" : "Resume anyway"}
      busy={busy}
      description={description}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        isSesTenantPause
          ? "Resume after SES tenant pause?"
          : "Resume auto-paused campaign?"
      }
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!job || busy) {
            return;
          }

          onConfirm(job);
        }}
      >
        {job ? (
          <Banner
            description={job.detail}
            icon={<WarningIcon />}
            title={
              isSesTenantPause
                ? "SES tenant sending paused"
                : "Deliverability guardrail override"
            }
            variant="alert"
          />
        ) : null}
        {error ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={webhookErrorMessage(
              error,
              "Mailquilt couldn’t resume that campaign. Check its details and try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const FailedJobsView = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const query = useFailedJobs(organization.id, true);
  const retry = useRetryFailedJob(organization.id);
  const toasts = useConfirmationToast();

  const retryProblem = useProblemToast(
    `failed-job-retry-${organization.id}`,
    organization.id
  );

  const reasonIdPrefix = useId();
  const resumeDialog = useDialog();
  const resumeTriggerRef = useRef<HTMLElement | null>(null);

  const [confirmingCampaignJob, setConfirmingCampaignJob] =
    useState<FailedJobSummary | null>(null);

  const runRetry = (job: FailedJobSummary, closeDialogOnSuccess = false) => {
    retryProblem.clear();
    retry.mutate(
      { id: job.id, kind: job.kind },
      {
        onError: (error) => {
          if (!closeDialogOnSuccess) {
            retryProblem.show({
              title: webhookErrorMessage(
                error,
                "Mailquilt couldn’t retry that job. Check its details and try again."
              ),
            });
          }
        },
        onSuccess: (res) => {
          retryProblem.clear();

          if (closeDialogOnSuccess) {
            resumeDialog.handleOpenChange(false);
          }

          toasts.add({
            description:
              res.replayedId === null
                ? undefined
                : `Queued replacement ${res.replayedId}.`,
            title: `${FAILED_JOB_RETRY_LABELS[job.kind]} queued for ${FAILED_JOB_KIND_LABELS[job.kind].toLowerCase()}`,
          });
        },
      }
    );
  };

  if (loadingFirstTime(query)) {
    return <TabLoading label="Loading failed jobs" />;
  }

  if (failedWithoutRealData(query) || query.data === undefined) {
    return (
      <TableRegion label="Failed jobs">
        <LoadFailed
          onRetry={() => {
            void query.refetch();
          }}
          retrying={query.isFetching}
          title="Failed jobs didn’t load"
        />
      </TableRegion>
    );
  }

  const { jobs } = query.data;

  return (
    <div className="flex flex-col gap-4">
      {jobs.length === 0 ? (
        <TableRegion label="Failed jobs">
          <EmptyState
            description="Failed transactional sends, paused campaigns, failed imports, and exhausted webhook deliveries appear here for safe 1-click retry."
            title="No failed or stalled jobs"
          />
        </TableRegion>
      ) : (
        <TableRegion label="Failed jobs">
          <LayerCard className="overflow-hidden">
            <div className="divide-y divide-kumo-hairline">
              {jobs.map((job: FailedJobSummary) => {
                const retryingThis =
                  retry.isPending &&
                  retry.variables?.id === job.id &&
                  retry.variables?.kind === job.kind;

                const reasonId = `${reasonIdPrefix}-${job.kind}-${job.id}`;

                const requiresAutoPauseConfirm =
                  job.kind === "campaign" &&
                  job.pauseReason !== undefined &&
                  job.pauseReason !== null;

                return (
                  <div
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    key={`${job.kind}:${job.id}`}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <SquareChip>
                          {FAILED_JOB_KIND_LABELS[job.kind]}
                        </SquareChip>
                        <span className="text-sm font-medium wrap-anywhere text-kumo-strong">
                          {job.title}
                        </span>
                      </div>
                      {job.detail ? (
                        <ClampedLogText text={job.detail} tone="danger" />
                      ) : null}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-kumo-subtle">
                        <span className="font-mono break-all">{job.id}</span>
                        <span>{formatDateTime(job.occurredAt)}</span>
                        {!job.retryable && job.nonRetryableReason ? (
                          <span id={reasonId}>{job.nonRetryableReason}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="shrink-0">
                      <BusyButton
                        aria-describedby={
                          !job.retryable && job.nonRetryableReason
                            ? reasonId
                            : undefined
                        }
                        busy={retryingThis}
                        busyLabel="Retrying…"
                        className="h-8 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                        disabled={!job.retryable}
                        onClick={(event) => {
                          if (!job.retryable) {
                            return;
                          }

                          if (requiresAutoPauseConfirm) {
                            resumeTriggerRef.current = event.currentTarget;
                            retryProblem.clear();
                            retry.reset();
                            setConfirmingCampaignJob(job);
                            resumeDialog.setOpen(true);

                            return;
                          }

                          runRetry(job);
                        }}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        <ArrowsClockwise
                          aria-hidden="true"
                          className="size-3.5"
                        />
                        <span>{FAILED_JOB_RETRY_LABELS[job.kind]}</span>
                      </BusyButton>
                    </div>
                  </div>
                );
              })}
            </div>
          </LayerCard>
        </TableRegion>
      )}

      <ResumeAutoPausedCampaignDialog
        busy={retry.isPending}
        error={resumeDialog.open ? retry.error : null}
        finalFocus={resumeTriggerRef}
        job={confirmingCampaignJob}
        key={resumeDialog.key}
        onConfirm={(target) => {
          runRetry(target, true);
        }}
        onExited={() => {
          setConfirmingCampaignJob(null);
          resumeDialog.handleExited();
        }}
        onOpenChange={resumeDialog.handleOpenChange}
        open={resumeDialog.open}
      />
    </div>
  );
};

const OutboundWebhooksRestrictedBanner = () => (
  <Banner
    icon={<WarningCircleIcon />}
    title="Only an organization owner or admin can manage outbound webhooks and failed jobs."
    variant="alert"
  />
);

const OutboundEndpointsPanel = ({
  endpoints,
  onAdd,
  onDelete,
  onEdit,
  onRotate,
  organization,
  webhooksQuery,
}: {
  readonly endpoints: readonly OutboundWebhook[];
  readonly onAdd: () => void;
  readonly onDelete: (
    target: OutboundWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onEdit: (
    target: OutboundWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onRotate: (
    target: OutboundWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly organization: Organization;
  readonly webhooksQuery: ReturnType<typeof useOutboundWebhooks>;
}) => {
  const t = useT("settings");

  if (loadingFirstTime(webhooksQuery)) {
    return <TabLoading label={t("outboundWebhooksLoading")} />;
  }

  if (
    failedWithoutRealData(webhooksQuery) ||
    webhooksQuery.data === undefined
  ) {
    return (
      <TableRegion label={t("orgTabOutboundWebhooks")}>
        <LoadFailed
          onRetry={() => {
            void webhooksQuery.refetch();
          }}
          retrying={webhooksQuery.isFetching}
          title={t("outboundWebhooksLoadFailed")}
        />
      </TableRegion>
    );
  }

  if (endpoints.length === 0) {
    return (
      <TableRegion label={t("orgTabOutboundWebhooks")}>
        <EmptyState
          actions={
            <Button
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
              onClick={onAdd}
              type="button"
              variant="primary"
            >
              {t("outboundWebhooksAddAction")}
            </Button>
          }
          description={t("outboundWebhooksEmptyDescription")}
          title={t("outboundWebhooksEmptyTitle")}
        />
      </TableRegion>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-kumo-subtle">
        Showing {endpoints.length} of {MAX_OUTBOUND_WEBHOOKS_PER_ORG} endpoints.
        Failed deliveries retry up to 5 times with exponential backoff.
      </p>
      <LayerCard className="overflow-hidden">
        <div className="divide-y divide-kumo-hairline">
          {endpoints.map((webhook) => (
            <EndpointRow
              key={webhook.id}
              onDelete={onDelete}
              onEdit={onEdit}
              onRotate={onRotate}
              organization={organization}
              webhook={webhook}
            />
          ))}
        </div>
      </LayerCard>
    </div>
  );
};

/**
 * Organization Outbound Webhooks, Delivery Logs, Incoming Provider Webhooks,
 * and Failed Jobs 1-click safe retry tab (owner/admin only).
 */
export const OutboundWebhooksTab = ({
  initialView = "endpoints",
  onViewChange,
  organization,
  view,
}: {
  readonly initialView?: OutboundWebhooksSubView;
  readonly onViewChange?: (view: OutboundWebhooksSubView) => void;
  readonly organization: Organization;
  readonly view?: OutboundWebhooksSubView;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const t = useT("settings");

  const [uncontrolledView, setUncontrolledView] =
    useState<OutboundWebhooksSubView>(initialView);

  const activeView = onViewChange ? (view ?? initialView) : uncontrolledView;

  const setActiveView = (nextView: OutboundWebhooksSubView) => {
    if (onViewChange) {
      onViewChange(nextView);

      return;
    }

    setUncontrolledView(nextView);
  };

  const webhooksQuery = useOutboundWebhooks(organization.id, canManage);
  const failedJobsQuery = useFailedJobs(organization.id, canManage);

  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const rowTriggerRef = useRef<HTMLElement | null>(null);
  const formDialog = useDialog();
  const rotateDialog = useDialog();
  const deleteDialog = useDialog();

  const [editingWebhook, setEditingWebhook] = useState<OutboundWebhook | null>(
    null
  );

  const [rotatingWebhook, setRotatingWebhook] =
    useState<OutboundWebhook | null>(null);

  const [deletingWebhook, setDeletingWebhook] =
    useState<OutboundWebhook | null>(null);

  const [deletedSelected, setDeletedSelected] = useState(false);

  if (!canManage) {
    return <OutboundWebhooksRestrictedBanner />;
  }

  const endpoints = webhooksQuery.data ?? [];
  const failedCount = failedJobsQuery.data?.jobs.length ?? 0;

  const endpointsContent =
    activeView === "endpoints" ? (
      <OutboundEndpointsPanel
        endpoints={endpoints}
        onAdd={() => {
          setEditingWebhook(null);
          formDialog.setOpen(true);
        }}
        onDelete={(target, trigger) => {
          rowTriggerRef.current = trigger;
          setDeletedSelected(false);
          setDeletingWebhook(target);
          deleteDialog.setOpen(true);
        }}
        onEdit={(target, trigger) => {
          rowTriggerRef.current = trigger;
          setEditingWebhook(target);
          formDialog.setOpen(true);
        }}
        onRotate={(target, trigger) => {
          rowTriggerRef.current = trigger;
          setRotatingWebhook(target);
          rotateDialog.setOpen(true);
        }}
        organization={organization}
        webhooksQuery={webhooksQuery}
      />
    ) : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="-m-px w-full max-w-[calc(100%+2px)] p-px sm:w-fit">
          <Tabs
            onValueChange={(value) => {
              if (isSubView(value)) {
                setActiveView(value);
              }
            }}
            tabs={[
              {
                className:
                  "max-sm:flex-1 max-sm:justify-center max-sm:px-1.5 max-sm:text-sm",
                label: t("outboundTabEndpoints"),
                value: "endpoints",
              },
              {
                className:
                  "max-sm:flex-1 max-sm:justify-center max-sm:px-1.5 max-sm:text-sm",
                label: (
                  <>
                    <span className="sm:hidden">
                      {t("outboundTabDeliveriesShort")}
                    </span>
                    <span className="hidden sm:inline">
                      {t("outboundTabDeliveries")}
                    </span>
                  </>
                ),
                value: "deliveries",
              },
              {
                className:
                  "max-sm:flex-1 max-sm:justify-center max-sm:px-1.5 max-sm:text-sm",
                label: (
                  <>
                    <span className="sm:hidden">
                      {t("outboundTabProvidersShort")}
                    </span>
                    <span className="hidden sm:inline">
                      {t("outboundTabProviders")}
                    </span>
                  </>
                ),
                value: "provider-webhooks",
              },
              {
                className:
                  "max-sm:flex-1 max-sm:justify-center max-sm:px-1.5 max-sm:text-sm",
                label: (
                  <>
                    <span className="sm:hidden">
                      {failedCount > 0
                        ? t("outboundTabFailedShortCount", {
                            count: failedCount,
                          })
                        : t("outboundTabFailedShort")}
                    </span>
                    <span className="hidden sm:inline">
                      {failedCount > 0
                        ? t("outboundTabFailedCount", { count: failedCount })
                        : t("outboundTabFailed")}
                    </span>
                  </>
                ),
                value: "failed-jobs",
              },
            ]}
            value={activeView}
          />
        </div>

        {activeView === "endpoints" ? (
          <Button
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center"
            disabled={endpoints.length >= MAX_OUTBOUND_WEBHOOKS_PER_ORG}
            onClick={() => {
              setEditingWebhook(null);
              formDialog.setOpen(true);
            }}
            ref={addTriggerRef}
            type="button"
            variant="primary"
          >
            {t("outboundWebhooksAddAction")}
          </Button>
        ) : null}
      </div>

      {endpointsContent}

      {activeView === "deliveries" ? (
        <OutboundDeliveriesView
          endpoints={endpoints}
          organization={organization}
        />
      ) : null}

      {activeView === "provider-webhooks" ? (
        <ProviderWebhooksView organization={organization} />
      ) : null}

      {activeView === "failed-jobs" ? (
        <FailedJobsView organization={organization} />
      ) : null}

      <OutboundWebhookFormDialog
        editing={editingWebhook}
        finalFocus={editingWebhook ? rowTriggerRef : addTriggerRef}
        key={formDialog.key}
        onExited={() => {
          setEditingWebhook(null);
          formDialog.handleExited();
        }}
        onOpenChange={formDialog.handleOpenChange}
        open={formDialog.open}
        organization={organization}
      />

      <RotateOutboundSecretDialog
        finalFocus={rowTriggerRef}
        key={rotateDialog.key}
        onExited={() => {
          setRotatingWebhook(null);
          rotateDialog.handleExited();
        }}
        onOpenChange={rotateDialog.handleOpenChange}
        open={rotateDialog.open}
        organization={organization}
        webhook={rotatingWebhook}
      />

      <DeleteOutboundWebhookDialog
        finalFocus={deletedSelected ? addTriggerRef : rowTriggerRef}
        key={deleteDialog.key}
        onDeleted={() => {
          setDeletedSelected(true);
        }}
        onExited={() => {
          setDeletingWebhook(null);
          setDeletedSelected(false);
          deleteDialog.handleExited();
        }}
        onOpenChange={deleteDialog.handleOpenChange}
        open={deleteDialog.open}
        organization={organization}
        webhook={deletingWebhook}
      />
    </div>
  );
};
