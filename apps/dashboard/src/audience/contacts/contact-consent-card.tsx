/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: responsive CSS Grid ledger and VirtualList require div elements with explicit table/row/cell roles so phone restacking and virtualization preserve table semantics. */
import { Button } from "@cloudflare/kumo";
import type {
  ConsentEvent,
  ConsentEventAction,
  ConsentEventSource,
  Contact,
  ContactId,
  OrganizationId,
} from "@repo/domain";
import { Option, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { notifySignInRequired } from "../../auth/auth-client.ts";
import { QuiltStatusBlock, SquareChip } from "../../brand/quilt-block.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { useConfirmationToast, useProblemToast } from "../../layout/toast.tsx";
import {
  MIN_SM_QUERY,
  useMediaQuery,
  VirtualList,
} from "../../layout/virtual-list.tsx";
import { triggerDownload } from "../csv-download.ts";
import { formatDateTime } from "../format.ts";
import { StatusBlock } from "../subscription-status.tsx";

const FILENAME_PATTERN = /filename="?(?<filename>[^";\n]+)"?/iu;
const VIRTUALIZE_CONSENT_THRESHOLD = 25;
const VIRTUAL_LIST_MAX_HEIGHT = 520;
const DESKTOP_ROW_ESTIMATE_PX = 64;
const PHONE_ROW_ESTIMATE_PX = 92;

const TaggedErrorBody = Schema.Struct({
  _tag: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  retryAfterSeconds: Schema.optionalKey(Schema.Number),
});

type ConsentFilter = "all" | "opt-out" | "subscribed" | "unsubscribed";

const FILTER_OPTIONS: readonly {
  readonly id: ConsentFilter;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "subscribed", label: "Subscribed" },
  { id: "unsubscribed", label: "Unsubscribed" },
  { id: "opt-out", label: "Opt-out" },
];

const FILTER_EMPTY_NOUN: Record<Exclude<ConsentFilter, "all">, string> = {
  "opt-out": "opt-out",
  subscribed: "subscription",
  unsubscribed: "unsubscribe",
};

const matchesFilter = (action: ConsentEventAction, filter: ConsentFilter) => {
  if (filter === "all") {
    return true;
  }

  if (filter === "subscribed") {
    return (
      action === "subscribed" ||
      action === "confirmed" ||
      action === "reconfirmed"
    );
  }

  if (filter === "unsubscribed") {
    return action === "unsubscribed" || action === "consent_expired";
  }

  return action === "opted_out" || action === "opt_out_lifted";
};

const sourceLabelFor = (
  source: ConsentEventSource,
  action: ConsentEventAction
) => {
  if (source === "member") {
    if (action === "unsubscribed") {
      return "Unsubscribed by member";
    }

    if (
      action === "tracking_consent_updated" ||
      action === "frequency_updated"
    ) {
      return "Updated by member";
    }

    if (action === "snoozed") {
      return "Snoozed by member";
    }

    if (action === "snooze_resumed") {
      return "Resumed by member";
    }

    if (action === "reconfirmed") {
      return "Upgraded by member";
    }

    if (action === "consent_manager_linked") {
      return "Linked by member";
    }

    return "Added by member";
  }

  const labels: Record<Exclude<ConsentEventSource, "member">, string> = {
    api: "API key",
    automation: "Automation",
    "consent-manager": "Consent Manager",
    "double-opt-in": "Double opt-in",
    import: "CSV import",
    "incoming-webhook": "Incoming webhook",
    "one-click": "One-click header",
    preferences: "Preferences page",
    "reconfirm-link": "Re-confirmation link",
    "signup-form": "Signup form",
    sunset: "Automated sunset",
    system: "Automatic expiry",
    "unsubscribe-link": "Unsubscribe link",
  };

  return labels[source];
};

const listLabelFor = (event: ConsentEvent) => {
  if (
    event.action === "opted_out" ||
    event.action === "opt_out_lifted" ||
    event.action === "tracking_consent_updated" ||
    event.action === "consent_manager_linked" ||
    event.action === "sunset_warned" ||
    event.action === "sunset_tagged" ||
    event.action === "snoozed" ||
    event.action === "snooze_resumed" ||
    event.action === "frequency_updated"
  ) {
    let text = "All marketing";

    if (event.action === "tracking_consent_updated") {
      text = "Tracking privacy";
    } else if (event.action === "consent_manager_linked") {
      text = "Consent Manager";
    } else if (
      event.action === "sunset_warned" ||
      event.action === "sunset_tagged"
    ) {
      text = "Automated sunset";
    } else if (event.action === "frequency_updated") {
      text = "Email frequency";
    }

    return {
      muted: false,
      text,
    };
  }

  if (event.listName !== null) {
    return { muted: false, text: event.listName };
  }

  return { muted: true, text: "Deleted list" };
};

const actionDisplayFor = (event: ConsentEvent, isPendingList: boolean) => {
  if (event.action === "confirmed") {
    return {
      indicator: "subscribed" as const,
      label: "Confirmed subscription",
    };
  }

  if (event.action === "reconfirmed") {
    return {
      indicator: "subscribed" as const,
      label: "Express consent re-confirmed",
    };
  }

  if (event.action === "consent_expired") {
    return {
      indicator: "warning" as const,
      label: "Implied consent expired",
    };
  }

  if (event.action === "subscribed") {
    return isPendingList
      ? { indicator: "pending" as const, label: "Subscribed (pending)" }
      : { indicator: "subscribed" as const, label: "Subscribed" };
  }

  if (event.action === "unsubscribed") {
    return { indicator: "unsubscribed" as const, label: "Unsubscribed" };
  }

  if (event.action === "opt_out_lifted") {
    return { indicator: "subscribed" as const, label: "Opt-out lifted" };
  }

  if (event.action === "tracking_consent_updated") {
    return {
      indicator: "subscribed" as const,
      label: "Tracking consent updated",
    };
  }

  if (event.action === "consent_manager_linked") {
    return {
      indicator: "subscribed" as const,
      label: "Consent Manager linked",
    };
  }

  if (event.action === "sunset_warned") {
    return {
      indicator: "warning" as const,
      label: "Sunset warning sent",
    };
  }

  if (event.action === "sunset_tagged") {
    return {
      indicator: "warning" as const,
      label: "Tagged as inactive",
    };
  }

  if (event.action === "snoozed") {
    return { indicator: "warning" as const, label: "Paused marketing emails" };
  }

  if (event.action === "snooze_resumed") {
    return {
      indicator: "subscribed" as const,
      label: "Resumed marketing emails",
    };
  }

  if (event.action === "frequency_updated") {
    return {
      indicator: "subscribed" as const,
      label: "Email frequency updated",
    };
  }

  return { indicator: "warning" as const, label: "Opted out" };
};

const ConsentActionIndicator = ({
  indicator,
}: {
  indicator: "pending" | "subscribed" | "unsubscribed" | "warning";
}) =>
  indicator === "warning" ? (
    <QuiltStatusBlock tone="warn" />
  ) : (
    <StatusBlock status={indicator} />
  );

const parseTaggedError = async (response: Response) => {
  const body: unknown = await response.json().catch(() => null);
  const parsed = Schema.decodeUnknownOption(TaggedErrorBody)(body);

  if (Option.isNone(parsed)) {
    return;
  }

  return Object.assign(new Error(parsed.value._tag), parsed.value);
};

const exportContactFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach its server. Try downloading the JSON file again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to export contacts from this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      SignInRequired:
        "You’ve been signed out. Sign in again to export contact data.",
    },
  });

/**
 * Downloads a single Contact's GDPR JSON export attachment without requiring a
 * 10-minute recent sign-in, guarding against double clicks and surfacing any
 * failure cleanly.
 */
export const useExportContactJson = (
  organizationId: OrganizationId,
  contactId: ContactId
) => {
  const toasts = useConfirmationToast();

  const problemToast = useProblemToast(
    `contact-export-${organizationId}-${contactId}`,
    `${organizationId}:${contactId}`
  );

  const problemToastRef = useRef(problemToast);

  useEffect(() => {
    problemToastRef.current = problemToast;
  }, [problemToast]);

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const exportJson = useCallback(async () => {
    if (busyRef.current) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    busyRef.current = true;

    setBusy(true);
    problemToastRef.current.clear();

    const isCancelled = () => !mountedRef.current || controller.signal.aborted;

    const finish = () => {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }

      busyRef.current = false;

      if (mountedRef.current) {
        setBusy(false);
      }
    };

    try {
      const url = `/api/organizations/${encodeURIComponent(organizationId)}/contacts/${encodeURIComponent(contactId)}/export`;

      const response = await fetch(url, {
        credentials: "include",
        signal: controller.signal,
      });

      if (isCancelled()) {
        finish();

        return;
      }

      if (!response.ok) {
        const parsed = await parseTaggedError(response);

        const apiError =
          parsed ??
          (response.status === 401
            ? Object.assign(new Error("SignInRequired"), {
                _tag: "SignInRequired",
              })
            : new Error(`Export failed with HTTP ${response.status}`));

        if (
          response.status === 401 ||
          isApiErrorTag(apiError, "SignInRequired")
        ) {
          notifySignInRequired();
        }

        if (!isCancelled()) {
          problemToastRef.current.show({
            description: exportContactFailureMessage(apiError),
            title: "Couldn’t export contact data",
          });
        }

        finish();

        return;
      }

      const disposition = response.headers.get("content-disposition") ?? "";

      const filename =
        FILENAME_PATTERN.exec(disposition)?.groups?.filename ??
        `contact-${contactId}.json`;

      const blob = await response.blob();

      if (isCancelled()) {
        finish();

        return;
      }

      triggerDownload(blob, filename);
      finish();
      problemToastRef.current.clear();
      toasts.add({ title: "Exported contact data (JSON)" });
    } catch {
      if (!isCancelled()) {
        problemToastRef.current.show({
          description:
            "Mailquilt couldn’t reach its server. Try downloading the JSON file again.",
          title: "Couldn’t export contact data",
        });
      }

      finish();
    }
  }, [contactId, organizationId, toasts]);

  return {
    busy,
    exportJson,
  };
};

const formatUtmSummary = (utm: ConsentEvent["utm"]) => {
  if (utm === null) {
    return null;
  }

  const parts = [
    utm.source === undefined ? null : `source: ${utm.source}`,
    utm.medium === undefined ? null : `medium: ${utm.medium}`,
    utm.campaign === undefined ? null : `campaign: ${utm.campaign}`,
    utm.term === undefined ? null : `term: ${utm.term}`,
    utm.content === undefined ? null : `content: ${utm.content}`,
    utm.referrer === undefined ? null : `referrer: ${utm.referrer}`,
  ].filter((part): part is string => part !== null);

  return parts.length === 0 ? null : parts.join(", ");
};

const ConsentEventRow = ({
  event,
  isLast,
  isPendingList,
}: {
  event: ConsentEvent;
  isLast: boolean;
  isPendingList: boolean;
}) => {
  const action = actionDisplayFor(event, isPendingList);
  const list = listLabelFor(event);
  const source = sourceLabelFor(event.source, event.action);
  const utmSummary = formatUtmSummary(event.utm);

  const hasProof =
    event.ipAddress !== null ||
    event.userAgent !== null ||
    event.consentArtifactId !== null ||
    utmSummary !== null;

  return (
    <div
      className={
        isLast
          ? "mq-consent-row border-b-0!"
          : "mq-consent-row border-b! border-kumo-hairline!"
      }
      role="row"
    >
      <div className="mq-consent-action" role="cell">
        <span className="inline-flex items-start gap-2 font-medium text-kumo-strong">
          <span className="flex h-lh shrink-0 items-center">
            <ConsentActionIndicator indicator={action.indicator} />
          </span>
          <span>{action.label}</span>
        </span>
      </div>
      <div className="mq-consent-list" role="cell">
        <span className={list.muted ? "text-kumo-subtle" : "text-kumo-strong"}>
          {list.text}
        </span>
        <span className="mq-consent-source">{source}</span>
      </div>
      <div
        className="mq-consent-proof"
        data-empty={hasProof ? "false" : "true"}
        role="cell"
      >
        {hasProof ? (
          <>
            {event.ipAddress === null ? null : (
              <span className="mq-consent-ip text-kumo-default">
                {event.ipAddress}
              </span>
            )}
            {event.userAgent === null ? null : (
              <span
                className="mq-consent-ua text-kumo-subtle"
                data-has-ip={event.ipAddress === null ? "false" : "true"}
              >
                {event.userAgent}
              </span>
            )}
            {event.consentArtifactId === null ? null : (
              <span className="mt-1 inline-flex items-center gap-1.5">
                <SquareChip className="mq-inline-mono">
                  {event.consentArtifactId}
                </SquareChip>
              </span>
            )}
            {utmSummary === null ? null : (
              <span className="block text-xs text-kumo-subtle">
                {utmSummary}
              </span>
            )}
          </>
        ) : (
          <span>Recorded internally</span>
        )}
      </div>
      <div className="mq-consent-when" role="cell">
        {formatDateTime(event.occurredAt)}
      </div>
    </div>
  );
};

/**
 * Append-only consent audit ledger shown inside the Contact detail page's
 * `Consent` tab, with segmented filtering, responsive desktop ledger / stacked
 * phone cards, automatic virtualization for long histories, and one-click GDPR
 * JSON export.
 */
export const ContactConsentCard = ({
  contact,
  events,
  exporting,
  onExportJson,
}: {
  contact: Contact;
  events: readonly ConsentEvent[];
  exporting: boolean;
  onExportJson: () => void;
}) => {
  const headingId = useId();
  const [filter, setFilter] = useState<ConsentFilter>("all");
  const isDesktop = useMediaQuery(MIN_SM_QUERY, true);

  const pendingListIds = useMemo(() => {
    const ids = new Set<string>();

    for (const sub of contact.subscriptions) {
      if (sub.status === "pending") {
        ids.add(sub.listId);
      }
    }

    return ids;
  }, [contact.subscriptions]);

  const newestSubscribedByList = useMemo(() => {
    const newest = new Map<string, number>();

    for (const event of events) {
      if (
        event.action === "subscribed" &&
        event.listId !== null &&
        !newest.has(event.listId)
      ) {
        newest.set(event.listId, event.id);
      }
    }

    return newest;
  }, [events]);

  const filteredEvents = useMemo(
    () => events.filter((event) => matchesFilter(event.action, filter)),
    [events, filter]
  );

  const isPendingRow = (event: ConsentEvent) =>
    event.action === "subscribed" &&
    event.listId !== null &&
    pendingListIds.has(event.listId) &&
    newestSubscribedByList.get(event.listId) === event.id;

  const useVirtual = filteredEvents.length > VIRTUALIZE_CONSENT_THRESHOLD;

  let ledgerContent: React.ReactNode;

  if (events.length === 0) {
    ledgerContent = (
      <div className="px-4 py-7 text-center">
        <p className="text-sm font-medium text-kumo-strong">
          No consent events recorded yet
        </p>
        <p className="mt-1 text-sm text-kumo-subtle">
          Future signups, confirmations, unsubscribes, and opt-outs appear here
          automatically.
        </p>
      </div>
    );
  } else if (filteredEvents.length === 0 && filter !== "all") {
    ledgerContent = (
      <div className="flex flex-col items-center gap-3 px-4 py-7 text-center">
        <div>
          <p className="text-sm font-medium text-kumo-strong">
            No {FILTER_EMPTY_NOUN[filter]} events recorded
          </p>
          <p className="mt-1 text-sm text-kumo-subtle">
            Switch back to All to view the full consent history for this
            contact.
          </p>
        </div>
        <Button onClick={() => setFilter("all")} size="sm" variant="secondary">
          Show all events
        </Button>
      </div>
    );
  } else {
    const headerRowGroup = (
      <div
        className={`mq-consent-head ${useVirtual ? "sticky top-0 z-20" : ""}`}
        role="rowgroup"
      >
        <div className="contents" role="row">
          <div role="columnheader">Action</div>
          <div role="columnheader">List &amp; source</div>
          <div role="columnheader">Recorded proof</div>
          <div className="text-right" role="columnheader">
            When
          </div>
        </div>
      </div>
    );

    ledgerContent = useVirtual ? (
      <VirtualList
        aria-label="Consent history"
        aria-rowcount={filteredEvents.length + 1}
        estimateSize={
          isDesktop ? DESKTOP_ROW_ESTIMATE_PX : PHONE_ROW_ESTIMATE_PX
        }
        getItemKey={(item) => item.id}
        header={headerRowGroup}
        items={filteredEvents}
        maxHeight={VIRTUAL_LIST_MAX_HEIGHT}
        measureRows
        renderItem={(event, index) => (
          <ConsentEventRow
            event={event}
            isLast={index === filteredEvents.length - 1}
            isPendingList={isPendingRow(event)}
          />
        )}
        role="table"
      />
    ) : (
      <div
        aria-label="Consent history"
        aria-rowcount={filteredEvents.length + 1}
        role="table"
      >
        {headerRowGroup}
        <div role="rowgroup">
          {filteredEvents.map((event, index) => (
            <ConsentEventRow
              event={event}
              isLast={index === filteredEvents.length - 1}
              isPendingList={isPendingRow(event)}
              key={event.id}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 className="sr-only" id={headingId}>
        Consent history
      </h2>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        {events.length > 0 ? (
          <div
            aria-label="Filter consent events"
            className="mq-consent-seg max-sm:flex max-sm:w-full"
            role="group"
          >
            {FILTER_OPTIONS.map((option) => (
              <button
                aria-pressed={filter === option.id}
                className="mq-consent-seg-btn focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:flex-auto"
                key={option.id}
                onClick={() => setFilter(option.id)}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : null}
        <BusyButton
          busy={exporting}
          busyLabel="Exporting…"
          className="h-8 rounded-lg px-3 text-sm max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base sm:ml-auto"
          onClick={onExportJson}
          size="sm"
          variant="secondary"
        >
          Export JSON
        </BusyButton>
      </div>

      <div className="overflow-hidden rounded-xl border border-kumo-hairline bg-kumo-base">
        {ledgerContent}

        <div className="border-t border-kumo-hairline bg-kumo-canvas px-4 py-2.5 text-sm text-kumo-subtle">
          Append-only audit log. JSON export includes profile, custom fields,
          tags, subscriptions, consent history, immutable consent artifacts,
          engagement, and delivery events.
        </div>
      </div>
    </section>
  );
};
