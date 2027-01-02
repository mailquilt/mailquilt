import { Banner, Button } from "@cloudflare/kumo";
import type {
  ConsentEventSource,
  ContactEventSource,
  ContactId,
  ContactTimelineCategory,
  ContactTimelineItem,
  Organization,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { DateTime } from "effect";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { QuiltStatusBlock, SquareChip } from "../../brand/quilt-block.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import {
  EmptyState,
  LoadFailed,
  PatchLoader,
} from "../../layout/empty-state.tsx";
import { useContactTimeline } from "../audience-api.ts";
import { formatDateTime } from "../format.ts";

const CATEGORY_OPTIONS: readonly {
  readonly id: ContactTimelineCategory;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "sends", label: "Sends" },
  { id: "engagement", label: "Engagement" },
  { id: "consent", label: "Consent" },
  { id: "events", label: "Events" },
];

const EMPTY_CATEGORY_NOUN: Record<
  Exclude<ContactTimelineCategory, "all">,
  string
> = {
  consent: "consent activity",
  engagement: "engagement activity",
  events: "custom events",
  sends: "sends",
};

const EVENT_SOURCE_LABELS: Record<ContactEventSource, string> = {
  api: "API",
  "incoming-webhook": "Incoming webhook",
};

const CONSENT_SOURCE_LABELS: Record<ConsentEventSource, string> = {
  api: "API key",
  automation: "Automation",
  "consent-manager": "Consent Manager",
  "double-opt-in": "Double opt-in",
  import: "CSV import",
  "incoming-webhook": "Incoming webhook",
  member: "Team member",
  "one-click": "One-click header",
  preferences: "Preferences page",
  "reconfirm-link": "Re-confirmation link",
  "signup-form": "Signup form",
  sunset: "Automated sunset",
  system: "Automatic expiry",
  "unsubscribe-link": "Unsubscribe link",
};

const transactionalTimelineTone = (status: string) => {
  if (status === "failed") {
    return "danger" as const;
  }

  if (status === "cancelled") {
    return "warn" as const;
  }

  if (status === "sandbox") {
    return "grey" as const;
  }

  return status === "sent" ? ("ink" as const) : ("slot" as const);
};

/** Maps a Contact timeline item to Mailquilt's canonical quilt status block tone. */
export const timelineItemTone = (item: ContactTimelineItem) => {
  if (item.kind === "campaign_sent" || item.kind === "automation_sent") {
    return "ink" as const;
  }

  if (item.kind === "transactional_sent") {
    return transactionalTimelineTone(item.status);
  }

  if (item.kind === "email_opened") {
    return item.likelyMachineOpen === true
      ? ("grey" as const)
      : ("ok" as const);
  }

  if (item.kind === "link_clicked") {
    if (item.clickClassification === "human") {
      return "ok" as const;
    }

    if (item.clickClassification === "review") {
      return "warn" as const;
    }

    if (item.clickClassification === "bot") {
      return "grey" as const;
    }

    return "ink" as const;
  }

  if (item.kind === "bounced") {
    return item.bounceType === "hard" ? ("danger" as const) : ("warn" as const);
  }

  if (item.kind === "complained") {
    return "danger" as const;
  }

  if (item.kind === "unsubscribed") {
    return "warn" as const;
  }

  if (item.kind === "consent_event") {
    return item.action === "unsubscribed" ||
      item.action === "opted_out" ||
      item.action === "consent_expired" ||
      item.action === "sunset_warned" ||
      item.action === "sunset_tagged"
      ? ("warn" as const)
      : ("ok" as const);
  }

  return "ink" as const;
};

const TransactionalStatusChip = ({ status }: { readonly status: string }) => {
  if (status === "failed") {
    return <SquareChip tone="danger">Failed</SquareChip>;
  }

  if (status === "queued" || status === "sending") {
    return <SquareChip>Sending</SquareChip>;
  }

  if (status === "scheduled") {
    return <SquareChip>Scheduled</SquareChip>;
  }

  if (status === "cancelled") {
    return <SquareChip tone="warn">Cancelled</SquareChip>;
  }

  if (status === "sandbox") {
    return <SquareChip>Sandbox</SquareChip>;
  }

  return null;
};

const TimelineItemChips = ({
  item,
}: {
  readonly item: ContactTimelineItem;
}) => {
  if (item.kind === "campaign_sent") {
    return <SquareChip>Campaign</SquareChip>;
  }

  if (item.kind === "automation_sent") {
    return <SquareChip>Automation</SquareChip>;
  }

  if (item.kind === "transactional_sent") {
    return (
      <>
        <SquareChip>Transactional</SquareChip>
        <TransactionalStatusChip status={item.status} />
      </>
    );
  }

  if (item.kind === "email_opened") {
    return item.likelyMachineOpen === true ? (
      <SquareChip>Machine open</SquareChip>
    ) : null;
  }

  if (item.kind === "link_clicked") {
    if (item.clickClassification === "human") {
      return <SquareChip tone="strong">Verified human</SquareChip>;
    }

    if (item.clickClassification === "bot") {
      return <SquareChip>Filtered bot</SquareChip>;
    }

    if (item.clickClassification === "review") {
      return <SquareChip tone="warn">Under review</SquareChip>;
    }

    return null;
  }

  if (item.kind === "bounced") {
    return (
      <SquareChip tone={item.bounceType === "hard" ? "danger" : "warn"}>
        {item.bounceType === "hard" ? "Hard bounce" : "Soft bounce"}
      </SquareChip>
    );
  }

  if (item.kind === "complained") {
    return <SquareChip tone="danger">Complaint</SquareChip>;
  }

  if (item.kind === "unsubscribed") {
    return <SquareChip tone="warn">Unsubscribed</SquareChip>;
  }

  if (item.kind === "consent_event") {
    return (
      <>
        <SquareChip>{CONSENT_SOURCE_LABELS[item.source]}</SquareChip>
        {item.consentArtifactId === null ? null : (
          <SquareChip className="font-mono">
            {item.consentArtifactId}
          </SquareChip>
        )}
      </>
    );
  }

  return <SquareChip>{EVENT_SOURCE_LABELS[item.source]}</SquareChip>;
};

const TimelineOriginLink = ({
  automationId,
  automationName,
  campaignId,
  campaignSubject,
}: {
  readonly automationId: string | null;
  readonly automationName: string | null;
  readonly campaignId: string | null;
  readonly campaignSubject: string | null;
}) => {
  if (campaignId !== null) {
    return (
      <Link
        className="rounded-xs text-sm text-kumo-default underline decoration-kumo-line underline-offset-2 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        params={{ campaignId }}
        to="/campaigns/$campaignId"
      >
        {campaignSubject ?? "View campaign"}
      </Link>
    );
  }

  if (automationId !== null) {
    return (
      <Link
        className="rounded-xs text-sm text-kumo-default underline decoration-kumo-line underline-offset-2 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        params={{ automationId }}
        to="/automations/$automationId"
      >
        {automationName ?? "View automation"}
      </Link>
    );
  }

  return null;
};

const renderTimelineItemDetails = (item: ContactTimelineItem) => {
  if (item.kind === "campaign_sent") {
    if (item.campaignId !== null) {
      return (
        <TimelineOriginLink
          automationId={null}
          automationName={null}
          campaignId={item.campaignId}
          campaignSubject={item.campaignSubject}
        />
      );
    }

    if (item.campaignSubject === null) {
      return null;
    }

    return (
      <p className="text-sm break-words text-kumo-subtle">
        {item.campaignSubject}
      </p>
    );
  }

  if (item.kind === "automation_sent") {
    if (item.automationId !== null) {
      return (
        <TimelineOriginLink
          automationId={item.automationId}
          automationName={item.automationName}
          campaignId={null}
          campaignSubject={null}
        />
      );
    }

    if (item.automationName === null) {
      return null;
    }

    return (
      <p className="text-sm break-words text-kumo-subtle">
        {item.automationName}
      </p>
    );
  }

  if (item.kind === "transactional_sent") {
    return (
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-sm">
        <span className="break-words text-kumo-default">{item.subject}</span>
        <code className="mq-inline-mono text-xs text-kumo-subtle">
          {item.transactionalMessageId}
        </code>
      </div>
    );
  }

  if (item.kind === "link_clicked") {
    const origin = (
      <TimelineOriginLink
        automationId={item.automationId}
        automationName={item.automationName}
        campaignId={item.campaignId}
        campaignSubject={item.campaignSubject}
      />
    );

    return (
      <div className="flex flex-col gap-0.5">
        {origin}
        {item.url === null ? null : (
          <p className="text-sm break-all text-kumo-subtle">{item.url}</p>
        )}
      </div>
    );
  }

  if (item.kind === "email_opened" || item.kind === "unsubscribed") {
    return (
      <TimelineOriginLink
        automationId={item.automationId}
        automationName={item.automationName}
        campaignId={item.campaignId}
        campaignSubject={item.campaignSubject}
      />
    );
  }

  if (item.kind === "bounced" || item.kind === "complained") {
    if (item.transactionalMessageId !== null) {
      return (
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-sm">
          {item.transactionalSubject === null ? null : (
            <span className="break-words text-kumo-default">
              {item.transactionalSubject}
            </span>
          )}
          <code className="mq-inline-mono text-xs text-kumo-subtle">
            {item.transactionalMessageId}
          </code>
        </div>
      );
    }

    return (
      <TimelineOriginLink
        automationId={item.automationId}
        automationName={item.automationName}
        campaignId={item.campaignId}
        campaignSubject={item.campaignSubject}
      />
    );
  }

  if (item.kind === "consent_event") {
    return item.summary === null ? null : (
      <p className="text-sm text-kumo-subtle">{item.summary}</p>
    );
  }

  const propEntries = Object.entries(item.properties);

  if (propEntries.length === 0) {
    return <p className="text-sm text-kumo-subtle">No properties</p>;
  }

  return (
    <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-1.5 text-sm">
      {propEntries.map(([key, value]) => (
        <div
          className="mq-inline-mono flex max-w-full items-baseline gap-1.5 rounded border border-kumo-hairline bg-kumo-recessed px-2 py-0.5"
          key={key}
        >
          <dt className="break-words text-kumo-subtle">{key}:</dt>
          <dd className="break-all text-kumo-strong">
            {JSON.stringify(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
};

const TimelineLoadMore = ({
  busy,
  onLoadMore,
  onUnmountWhileFocused,
}: {
  readonly busy: boolean;
  readonly onLoadMore: () => void;
  readonly onUnmountWhileFocused: () => void;
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const onUnmountRef = useRef(onUnmountWhileFocused);

  useLayoutEffect(() => {
    onUnmountRef.current = onUnmountWhileFocused;
  }, [onUnmountWhileFocused]);

  // WARNING: this runs while Load more activity is still in the page; once React removes it, the browser drops focus to document.body.
  useLayoutEffect(() => {
    const wrap = wrapRef.current;

    return () => {
      if (wrap?.contains(document.activeElement)) {
        onUnmountRef.current();
      }
    };
  }, []);

  return (
    <div
      className="flex justify-center border-t border-kumo-hairline pt-4"
      ref={wrapRef}
    >
      <BusyButton
        busy={busy}
        busyLabel="Loading more…"
        className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
        onClick={onLoadMore}
        type="button"
        variant="secondary"
      >
        Load more activity
      </BusyButton>
    </div>
  );
};

/**
 * Unified chronological Activity Timeline panel rendered inside Contact Detail.
 * Uses open hairline dividers (no outer `LayerCard` walls), Mailquilt's square
 * quilt blocks and `SquareChip` indicators, category filtering, and cursor
 * "Load more" pagination.
 */
export const ContactTimelinePanel = ({
  contactId,
  organization,
}: {
  readonly contactId: ContactId;
  readonly organization: Organization;
}) => {
  const headingId = useId();
  const [kind, setKind] = useState<ContactTimelineCategory>("all");
  const allFilterButtonRef = useRef<HTMLButtonElement>(null);
  const itemNodesRef = useRef(new Map<string, HTMLLIElement>());
  const firstAppendedItemIdRef = useRef<string | null>(null);
  const pendingAppendIndexRef = useRef<number | null>(null);
  const restoreFocusAfterLoadMoreRef = useRef(false);

  const timelineQuery = useContactTimeline(organization.id, contactId, kind);

  const items = useMemo(
    () => timelineQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [timelineQuery.data]
  );

  const isPartialError = timelineQuery.isError && items.length > 0;

  const showLoadMore =
    !timelineQuery.isPending &&
    !(timelineQuery.isError && items.length === 0) &&
    items.length > 0 &&
    timelineQuery.hasNextPage;

  useLayoutEffect(() => {
    if (showLoadMore || !restoreFocusAfterLoadMoreRef.current) {
      return;
    }

    restoreFocusAfterLoadMoreRef.current = false;

    const appendIndex = pendingAppendIndexRef.current;
    pendingAppendIndexRef.current = null;

    const firstNewItem = appendIndex === null ? undefined : items[appendIndex];

    firstAppendedItemIdRef.current = firstNewItem?.id ?? null;

    const target =
      (firstAppendedItemIdRef.current === null
        ? undefined
        : itemNodesRef.current.get(firstAppendedItemIdRef.current)) ??
      document.querySelector<HTMLElement>("#main");

    target?.focus({ preventScroll: true });
  }, [items, showLoadMore]);

  const selectCategory = (nextKind: ContactTimelineCategory) => {
    pendingAppendIndexRef.current = null;
    firstAppendedItemIdRef.current = null;
    restoreFocusAfterLoadMoreRef.current = false;
    setKind(nextKind);
  };

  let body: React.ReactNode;

  if (timelineQuery.isPending) {
    body = (
      <div className="flex flex-col items-center justify-center border-t border-kumo-hairline py-12">
        <PatchLoader />
        <span className="sr-only">Loading activity</span>
      </div>
    );
  } else if (timelineQuery.isError && items.length === 0) {
    body = (
      <div className="border-t border-kumo-hairline pt-2">
        <LoadFailed
          onRetry={() => {
            void timelineQuery.refetch();
          }}
          retrying={timelineQuery.isFetching}
          title="Activity didn’t load"
        />
      </div>
    );
  } else if (items.length === 0) {
    body = (
      <div className="border-t border-kumo-hairline pt-2">
        {kind === "all" ? (
          <EmptyState
            description="Campaign, automation, and transactional sends, opens, verified clicks, consent changes, and custom events appear here in chronological order."
            icon="slot"
            title="No activity recorded yet"
          />
        ) : (
          <EmptyState
            actions={
              <Button
                onClick={() => {
                  selectCategory("all");
                  allFilterButtonRef.current?.focus();
                }}
                type="button"
                variant="secondary"
              >
                Show all activity
              </Button>
            }
            description="Switch back to All to view every activity recorded for this contact."
            icon="slot"
            title={`No ${EMPTY_CATEGORY_NOUN[kind]} recorded yet`}
          />
        )}
      </div>
    );
  } else {
    body = (
      <>
        {isPartialError ? (
          <Banner
            action={
              <BusyButton
                busy={timelineQuery.isFetching}
                busyLabel="Retrying…"
                onClick={() => {
                  void (timelineQuery.isFetchNextPageError
                    ? timelineQuery.fetchNextPage()
                    : timelineQuery.refetch());
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Try again
              </BusyButton>
            }
            className="[&>div]:flex-wrap"
            role="alert"
            title="Couldn’t load the latest activity"
            variant="error"
          />
        ) : null}
        <ol
          aria-label="Contact activity timeline"
          className="divide-y divide-kumo-hairline border-t border-kumo-hairline"
        >
          {items.map((item) => {
            const details = renderTimelineItemDetails(item);

            return (
              <li
                className="flex items-start gap-2.5 rounded-xs py-3.5 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                key={item.id}
                ref={(node) => {
                  if (node === null) {
                    itemNodesRef.current.delete(item.id);
                  } else {
                    itemNodesRef.current.set(item.id, node);
                  }
                }}
                tabIndex={-1}
              >
                <span className="flex h-lh shrink-0 items-center">
                  <QuiltStatusBlock tone={timelineItemTone(item)} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {item.kind === "contact_event" ? (
                        <code className="mq-inline-mono font-medium text-kumo-strong">
                          {item.eventName}
                        </code>
                      ) : (
                        <span className="text-base font-medium break-words text-kumo-strong">
                          {item.title}
                        </span>
                      )}
                      <TimelineItemChips item={item} />
                    </div>
                    <time
                      className="shrink-0 text-sm text-kumo-subtle tabular-nums"
                      dateTime={DateTime.formatIso(item.occurredAt)}
                    >
                      {formatDateTime(item.occurredAt)}
                    </time>
                  </div>
                  {details === null ? null : (
                    <div className="mt-1">{details}</div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {showLoadMore ? (
          <TimelineLoadMore
            busy={timelineQuery.isFetchingNextPage}
            onLoadMore={() => {
              pendingAppendIndexRef.current = items.length;
              firstAppendedItemIdRef.current = null;
              void timelineQuery.fetchNextPage();
            }}
            onUnmountWhileFocused={() => {
              restoreFocusAfterLoadMoreRef.current = true;
            }}
          />
        ) : null}
      </>
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 className="sr-only" id={headingId}>
        Activity timeline
      </h2>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <fieldset
          aria-label="Filter activity by category"
          className="mq-consent-seg m-0 max-sm:flex max-sm:w-full"
        >
          {CATEGORY_OPTIONS.map((option) => (
            <button
              aria-pressed={kind === option.id}
              className="mq-consent-seg-btn focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:flex-auto"
              key={option.id}
              onClick={() => selectCategory(option.id)}
              ref={option.id === "all" ? allFilterButtonRef : undefined}
              type="button"
            >
              {option.label}
            </button>
          ))}
        </fieldset>
        <BusyButton
          busy={timelineQuery.isFetching && !timelineQuery.isFetchingNextPage}
          busyLabel="Refreshing…"
          className="h-8 rounded-lg px-3 text-sm max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
          onClick={() => {
            pendingAppendIndexRef.current = null;
            firstAppendedItemIdRef.current = null;
            restoreFocusAfterLoadMoreRef.current = false;
            void timelineQuery.refetch();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Refresh
        </BusyButton>
      </div>
      {body}
    </section>
  );
};
