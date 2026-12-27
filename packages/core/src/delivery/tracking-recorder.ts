import {
  CLICK_BURST_MIN_DISTINCT_LINKS,
  classifyClickEvent,
} from "@repo/domain";
import type { OrganizationId, OutboundWebhookEvent } from "@repo/domain";
import {
  Cause,
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Semaphore,
} from "effect";

import {
  emitAutomationTrigger,
  wakeAutomationDeliveryWait,
} from "../automations/automation-triggers.ts";
import { Automations } from "../automations/automations-port.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  enqueueOutboundWebhookEvent,
  OutboundWebhooks,
} from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import {
  clickBurstBucketKey,
  makeClickBurstTracker,
  summarizeClickBurst,
} from "./tracking-burst.ts";
import type { ClickBurstEntry } from "./tracking-burst.ts";
import {
  recordVerifiedClick,
  recordVerifiedOpen,
  TrackingEvents,
} from "./tracking.ts";
import type {
  ClickTrackingContext,
  ClickTrackingTarget,
  OpenTrackingContext,
  OpenTrackingTarget,
  RecordedClickResult,
  RecordedOpenResult,
  RecordedTrackingEvent,
  TrackingEventInput,
} from "./tracking.ts";

const DEFAULT_TRACKING_BUFFER_MAX = 100_000;
const DEFAULT_TRACKING_BATCH_SIZE = 1000;
const DEFAULT_TRACKING_FLUSH_INTERVAL = Duration.millis(250);
const DEFAULT_CLICK_SETTLE_WINDOW_MS = 3000;
const CLOCK_ROLLBACK_SETTLE_THRESHOLD_MS = 1000;
const TRACKING_RECORDER_DRAIN_TIMEOUT = Duration.seconds(15);

const ACTIVE_TRIGGER_KINDS_CACHE_TTL_MS = 15_000;
const ACTIVE_TRIGGER_KINDS_CACHE_MAX_ENTRIES = 10_000;
const TRIGGER_WORKER_CONCURRENCY = 4;
const DEFAULT_TRIGGER_QUEUE_MAX = 10_000;

const DROP_LOG_COOLDOWN_MS = 30_000;
const QUEUE_COMPACT_HEAD_THRESHOLD = 1024;

const TRACKING_TRIGGER_KINDS = ["email_opened", "link_clicked"] as const;

const TRACKING_WEBHOOK_EVENTS = [
  "email.opened",
  "email.clicked",
] as const satisfies readonly OutboundWebhookEvent[];

const trackingTargetFields = (event: RecordedTrackingEvent) => {
  if (event.campaignId !== undefined) {
    return { campaignId: event.campaignId };
  }

  if (event.automationRunId !== undefined) {
    return { automationRunId: event.automationRunId };
  }

  return {};
};

const hasMatchingAutomationTrigger = (
  recorded: readonly RecordedTrackingEvent[],
  cached: ReadonlySet<string>
) =>
  cached.size > 0 &&
  recorded.some((event) =>
    event.kind === "open"
      ? cached.has("email_opened")
      : event.classification === "human" && cached.has("link_clicked")
  );

const hasMatchingWebhookEvent = (
  recorded: readonly RecordedTrackingEvent[],
  cached: ReadonlySet<OutboundWebhookEvent>
) =>
  cached.size > 0 &&
  recorded.some((event) =>
    event.kind === "open"
      ? cached.has("email.opened")
      : event.classification === "human" && cached.has("email.clicked")
  );

/** Optional tuning parameters for `makeTrackingRecorderBatchedLayer`. */
export interface TrackingRecorderBatchOptions {
  readonly batchSize?: number;
  readonly clickSettleWindowMs?: number;
  readonly drainTimeout?: Duration.Input;
  readonly flushInterval?: Duration.Input;
  readonly maxBufferSize?: number;
  readonly maxOrgBufferSize?: number;
  readonly maxOrgTriggerQueueSize?: number;
  readonly maxTriggerQueueSize?: number;
}

/**
 * Port: records verified open and click tracking events, either synchronously
 * inside the request (`TrackingRecorderImmediateLive`, used by default in API
 * tests) or asynchronously via a bounded micro-batched background flusher
 * (`TrackingRecorderBatchedLive`, wired in `apps/server`).
 */
export class TrackingRecorder extends Context.Service<
  TrackingRecorder,
  {
    readonly recordOpen: (
      target: OpenTrackingTarget,
      context?: OpenTrackingContext
    ) => Effect.Effect<void>;
    readonly recordClick: (
      target: ClickTrackingTarget,
      context?: ClickTrackingContext
    ) => Effect.Effect<void>;
    /** Drains all currently buffered events to Postgres. No-op for immediate recorders. */
    readonly flush: Effect.Effect<void>;
  }
>()("@repo/core/TrackingRecorder") {}

const makeBoundedFifoQueue = <A>(maxSize: number) => {
  const items: (A | undefined)[] = [];
  let head = 0;
  let count = 0;

  const compactIfNeeded = () => {
    if (head >= items.length) {
      items.length = 0;
      head = 0;

      return;
    }

    if (head >= QUEUE_COMPACT_HEAD_THRESHOLD && head * 2 >= items.length) {
      items.splice(0, head);
      head = 0;
    }
  };

  const push = (item: A) => {
    let evicted: A | undefined;

    if (count >= maxSize && count > 0) {
      evicted = items[head];
      items[head] = undefined;
      head += 1;
      count -= 1;
    }

    items.push(item);
    count += 1;
    compactIfNeeded();

    return { dropped: evicted !== undefined, evicted, size: count };
  };

  const takeBatch = (limit: number) => {
    const batch: A[] = [];
    const toTake = Math.min(limit, count);

    for (let index = 0; index < toTake; index += 1) {
      const value = items[head];

      items[head] = undefined;
      head += 1;
      count -= 1;

      if (value !== undefined) {
        batch.push(value);
      }
    }

    compactIfNeeded();

    return batch;
  };

  return {
    push,
    size: () => count,
    takeBatch,
  };
};

const groupByOrganization = (events: readonly TrackingEventInput[]) => {
  const grouped = new Map<OrganizationId, TrackingEventInput[]>();

  for (const event of events) {
    const orgId = event.target.organizationId;
    const bucket = grouped.get(orgId);

    if (bucket === undefined) {
      grouped.set(orgId, [event]);
    } else {
      bucket.push(event);
    }
  }

  return grouped;
};

const incrementOrgCount = (
  counts: Map<OrganizationId, number>,
  organizationId: OrganizationId
) => {
  counts.set(organizationId, (counts.get(organizationId) ?? 0) + 1);
};

const decrementOrgCount = (
  counts: Map<OrganizationId, number>,
  organizationId: OrganizationId
) => {
  const next = (counts.get(organizationId) ?? 0) - 1;

  if (next <= 0) {
    counts.delete(organizationId);
  } else {
    counts.set(organizationId, next);
  }
};

type ClickTrackingEventInput = Extract<
  TrackingEventInput,
  { readonly kind: "click" }
>;

interface PendingClickEntry {
  readonly bucketKey: string;
  readonly enqueuedAtMs: number;
  readonly event: ClickTrackingEventInput;
  readonly receivedAtMs: number;
}

const isImmediateBotClick = (event: ClickTrackingEventInput) =>
  classifyClickEvent({
    canaryCorrelated: event.canaryCorrelated,
    clickedAt: event.receivedAt,
    isCanaryLink: event.target.canary === true,
    recentDistinctLinkCount: event.recentDistinctLinkCount,
    sentAt: null,
    sequentialDomOrder: event.sequentialDomOrder,
    signals: event.signals,
  }).classification === "bot";

const clickEventToBurstEntry = (event: ClickTrackingEventInput) =>
  ({
    canary: event.target.canary === true,
    linkIndex: event.target.linkIndex,
    receivedAtMs: DateTime.toEpochMillis(event.receivedAt),
    url: event.target.url,
  }) satisfies ClickBurstEntry;

const annotateClickWithSnapshot = (
  event: ClickTrackingEventInput,
  snapshot: readonly ClickBurstEntry[]
) => {
  const summary = summarizeClickBurst(
    snapshot,
    DateTime.toEpochMillis(event.receivedAt),
    event.target.canary === true
  );

  return {
    ...event,
    canaryCorrelated:
      event.canaryCorrelated === true || summary.canaryCorrelated,
    recentDistinctLinkCount: Math.max(
      event.recentDistinctLinkCount ?? 1,
      summary.recentDistinctLinkCount
    ),
    sequentialDomOrder:
      event.sequentialDomOrder === true || summary.sequentialDomOrder,
  } satisfies ClickTrackingEventInput;
};

const bucketHasDetectedBurst = (
  pendingEntries: readonly PendingClickEntry[],
  snapshot: readonly ClickBurstEntry[]
) => {
  for (const entry of pendingEntries) {
    const summary = summarizeClickBurst(
      snapshot,
      entry.receivedAtMs,
      entry.event.target.canary === true
    );

    if (
      summary.recentDistinctLinkCount >= CLICK_BURST_MIN_DISTINCT_LINKS ||
      summary.canaryCorrelated
    ) {
      return true;
    }
  }

  return false;
};

const isPendingClickSettled = (
  entry: PendingClickEntry,
  nowMs: number,
  clickSettleWindowMs: number
) =>
  nowMs - entry.receivedAtMs >= clickSettleWindowMs ||
  nowMs - entry.enqueuedAtMs >= clickSettleWindowMs ||
  nowMs < entry.enqueuedAtMs - CLOCK_ROLLBACK_SETTLE_THRESHOLD_MS;

const EMPTY_PENDING_CLICKS: readonly ClickTrackingEventInput[] = [];

const makePendingClickHold = (
  burstTracker: ReturnType<typeof makeClickBurstTracker>,
  clickSettleWindowMs: number
) => {
  const byBucket = new Map<string, PendingClickEntry[]>();
  let count = 0;

  const combinedSnapshotFor = (
    bucketKey: string,
    pending: readonly PendingClickEntry[],
    extra?: ClickTrackingEventInput
  ) => {
    const snapshot: ClickBurstEntry[] = [
      ...burstTracker.getBucketEntries(bucketKey),
    ];

    for (const entry of pending) {
      snapshot.push(clickEventToBurstEntry(entry.event));
    }

    if (extra !== undefined) {
      snapshot.push(clickEventToBurstEntry(extra));
    }

    return snapshot;
  };

  const popBucketAnnotated = (
    bucketKey: string,
    extra?: ClickTrackingEventInput
  ) => {
    const pending = byBucket.get(bucketKey);

    if (pending === undefined || pending.length === 0) {
      return EMPTY_PENDING_CLICKS;
    }

    const snapshot = combinedSnapshotFor(bucketKey, pending, extra);

    byBucket.delete(bucketKey);
    count -= pending.length;

    return pending.map((entry) =>
      annotateClickWithSnapshot(entry.event, snapshot)
    );
  };

  const add = (entry: PendingClickEntry) => {
    const existing = byBucket.get(entry.bucketKey);
    const bucket = existing === undefined ? [entry] : [...existing, entry];

    byBucket.set(entry.bucketKey, bucket);
    count += 1;

    const snapshot = combinedSnapshotFor(entry.bucketKey, bucket);

    if (bucketHasDetectedBurst(bucket, snapshot)) {
      return popBucketAnnotated(entry.bucketKey);
    }

    return EMPTY_PENDING_CLICKS;
  };

  const releaseBurstForIncomingClick = (event: ClickTrackingEventInput) => {
    const bucketKey = clickBurstBucketKey(event.target);
    const pending = byBucket.get(bucketKey);

    if (pending === undefined || pending.length === 0) {
      return EMPTY_PENDING_CLICKS;
    }

    const snapshot = combinedSnapshotFor(bucketKey, pending, event);

    if (
      event.target.canary === true ||
      bucketHasDetectedBurst(pending, snapshot)
    ) {
      return popBucketAnnotated(bucketKey, event);
    }

    return EMPTY_PENDING_CLICKS;
  };

  const takeSettled = (nowMs: number) => {
    const ready: ClickTrackingEventInput[] = [];

    for (const [bucketKey, entries] of byBucket) {
      const snapshot = combinedSnapshotFor(bucketKey, entries);

      if (bucketHasDetectedBurst(entries, snapshot)) {
        ready.push(...popBucketAnnotated(bucketKey));
        continue;
      }

      const stillPending: PendingClickEntry[] = [];

      for (const entry of entries) {
        if (isPendingClickSettled(entry, nowMs, clickSettleWindowMs)) {
          ready.push(entry.event);
          count -= 1;
        } else {
          stillPending.push(entry);
        }
      }

      if (stillPending.length === 0) {
        byBucket.delete(bucketKey);
      } else if (stillPending.length !== entries.length) {
        byBucket.set(bucketKey, stillPending);
      }
    }

    return ready;
  };

  const drainAll = () => {
    const ready: ClickTrackingEventInput[] = [];

    for (const bucketKey of byBucket.keys()) {
      ready.push(...popBucketAnnotated(bucketKey));
    }

    return ready;
  };

  const evictOldest = () => {
    const first = byBucket.entries().next();

    if (first.done) {
      return;
    }

    const [bucketKey, entries] = first.value;
    const evicted = entries.shift();

    if (evicted === undefined) {
      byBucket.delete(bucketKey);

      return;
    }

    count -= 1;

    if (entries.length === 0) {
      byBucket.delete(bucketKey);
    }

    return evicted.event;
  };

  return {
    add,
    drainAll,
    evictOldest,
    releaseBurstForIncomingClick,
    size: () => count,
    takeSettled,
  };
};

/**
 * Synchronous `TrackingRecorder` implementation that writes each verified
 * tracking event and evaluates matching Automation Triggers immediately.
 * Default in API integration tests so assertions remain deterministic.
 */
export const TrackingRecorderImmediateLive = Layer.effect(
  TrackingRecorder,
  Effect.gen(function* makeImmediateRecorder() {
    const tracking = yield* TrackingEvents;
    const automations = yield* Effect.serviceOption(Automations);
    const queue = yield* Effect.serviceOption(Queue);
    const burstTracker = makeClickBurstTracker();

    const provideDeps = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
      let provided = effect.pipe(
        Effect.provideService(TrackingEvents, tracking)
      );

      if (Option.isSome(automations)) {
        provided = provided.pipe(
          Effect.provideService(Automations, automations.value)
        );
      }

      if (Option.isSome(queue)) {
        provided = provided.pipe(Effect.provideService(Queue, queue.value));
      }

      // SAFETY: `TrackingEvents` is always provided above; `Automations` and `Queue` are read via `Effect.serviceOption`.
      return provided as Effect.Effect<
        A,
        E,
        Exclude<R, TrackingEvents | Automations | Queue>
      >;
    };

    return {
      flush: Effect.void,
      recordClick: (target, context) =>
        Effect.gen(function* recordClickImmediate() {
          const receivedAt = context?.receivedAt ?? (yield* DateTime.now);
          const burst = burstTracker.record(target, receivedAt);

          yield* provideDeps(
            recordVerifiedClick(target, {
              ...context,
              canaryCorrelated:
                context?.canaryCorrelated === true || burst.canaryCorrelated,
              receivedAt,
              recentDistinctLinkCount: Math.max(
                context?.recentDistinctLinkCount ?? 1,
                burst.recentDistinctLinkCount
              ),
              sequentialDomOrder:
                context?.sequentialDomOrder === true ||
                burst.sequentialDomOrder,
            })
          );
        }),
      recordOpen: (target, context) =>
        provideDeps(recordVerifiedOpen(target, context)),
    };
  })
);

const resolveOrgBound = (
  globalMax: number,
  explicitGlobal: number | undefined,
  explicitPerOrg: number | undefined
) => {
  const defaultPerOrg =
    explicitGlobal === undefined && globalMax >= 4
      ? Math.floor(globalMax / 4)
      : globalMax;

  return Math.max(1, Math.min(globalMax, explicitPerOrg ?? defaultPerOrg));
};

const wakeDeliveryWaitsForBatch = (
  organizationId: OrganizationId,
  recorded: readonly RecordedTrackingEvent[],
  automationsService: Automations["Service"],
  queueService: Queue["Service"]
) =>
  Effect.gen(function* wakeBatchDeliveryWaits() {
    for (const event of recorded) {
      if (
        event.automationRunId === undefined ||
        event.automationStepId === undefined
      ) {
        continue;
      }

      if (event.kind === "open") {
        yield* wakeAutomationDeliveryWait({
          automationRunId: event.automationRunId,
          automationStepId: event.automationStepId,
          contactId: event.contactId,
          deliveryId: event.deliveryId ?? null,
          kind: "opened_step",
          likelyMachineOpen: event.likelyMachineOpen,
        }).pipe(
          Effect.provideService(CurrentOrganization, {
            id: organizationId,
          }),
          Effect.provideService(Automations, automationsService),
          Effect.provideService(Queue, queueService)
        );
      } else if (event.classification === "human") {
        yield* wakeAutomationDeliveryWait({
          automationRunId: event.automationRunId,
          automationStepId: event.automationStepId,
          classification: event.classification,
          contactId: event.contactId,
          deliveryId: event.deliveryId ?? null,
          kind: "clicked_step",
          url: event.url,
        }).pipe(
          Effect.provideService(CurrentOrganization, {
            id: organizationId,
          }),
          Effect.provideService(Automations, automationsService),
          Effect.provideService(Queue, queueService)
        );
      }
    }
  });

/**
 * Builds a scoped, micro-batched `TrackingRecorder` layer.
 *
 * `recordOpen` and `recordClick` enqueue events synchronously into a bounded
 * in-memory buffer (default 100,000 max) and return immediately so HTTP
 * pixel/redirect handlers never wait on Postgres. Opens and clicks already
 * classified as `bot` from immediate request signals flush on the normal
 * `flushInterval` (default 250ms), while other clicks wait up to
 * `clickSettleWindowMs` (default 3,000ms) — or release immediately once a
 * `>= 3`-link burst or canary correlation is detected — so multi-link scanner
 * bursts crossing multiple 250ms ticks are scored together before persisting
 * or firing `link_clicked` Automations. Full `batchSize` chunks (default 1,000)
 * flush immediately when ready, and explicit `flush()` or graceful shutdown
 * (`SIGTERM`) drains all remaining ready and pending events cleanly up to
 * `drainTimeout` (default 15s).
 */
export const makeTrackingRecorderBatchedLayer = (
  options?: TrackingRecorderBatchOptions
) =>
  Layer.effect(
    TrackingRecorder,
    Effect.gen(function* makeBatchedRecorder() {
      const tracking = yield* TrackingEvents;
      const automations = yield* Effect.serviceOption(Automations);
      const outboundWebhooks = yield* Effect.serviceOption(OutboundWebhooks);
      const queue = yield* Effect.serviceOption(Queue);

      const maxBufferSize = Math.max(
        1,
        options?.maxBufferSize ?? DEFAULT_TRACKING_BUFFER_MAX
      );

      const maxOrgBufferSize = resolveOrgBound(
        maxBufferSize,
        options?.maxBufferSize,
        options?.maxOrgBufferSize
      );

      const maxTriggerQueueSize = Math.max(
        1,
        options?.maxTriggerQueueSize ?? DEFAULT_TRIGGER_QUEUE_MAX
      );

      const maxOrgTriggerQueueSize = resolveOrgBound(
        maxTriggerQueueSize,
        options?.maxTriggerQueueSize,
        options?.maxOrgTriggerQueueSize
      );

      const batchSize = Math.max(
        1,
        options?.batchSize ?? DEFAULT_TRACKING_BATCH_SIZE
      );

      const flushInterval = Duration.fromInputUnsafe(
        options?.flushInterval ?? DEFAULT_TRACKING_FLUSH_INTERVAL
      );

      const flushIntervalMs = Math.max(0, Duration.toMillis(flushInterval));

      const clickSettleWindowMs = Math.max(
        0,
        options?.clickSettleWindowMs ?? DEFAULT_CLICK_SETTLE_WINDOW_MS
      );

      const drainTimeout = Duration.fromInputUnsafe(
        options?.drainTimeout ?? TRACKING_RECORDER_DRAIN_TIMEOUT
      );

      const buffer = makeBoundedFifoQueue<TrackingEventInput>(maxBufferSize);
      const orgBufferCounts = new Map<OrganizationId, number>();
      const burstTracker = makeClickBurstTracker();

      const pendingClicks = makePendingClickHold(
        burstTracker,
        clickSettleWindowMs
      );

      const flushLock = Semaphore.makeUnsafe(1);
      let closed = false;
      let wakeDeferred = Deferred.makeUnsafe<undefined>();
      let droppedSinceLastLog = 0;
      let lastDropLogAtMs: number | null = null;
      let lastSettleCheckMs: number | null = null;

      const totalBufferedSize = () => buffer.size() + pendingClicks.size();

      const maybeLogDropped = (reason: "org-cap" | "buffer-full") =>
        Effect.gen(function* logBufferDrop() {
          const now = yield* Clock.currentTimeMillis;

          if (
            lastDropLogAtMs !== null &&
            now - lastDropLogAtMs < DROP_LOG_COOLDOWN_MS
          ) {
            return;
          }

          const dropped = droppedSinceLastLog;

          droppedSinceLastLog = 0;
          lastDropLogAtMs = now;

          const message =
            reason === "org-cap"
              ? "Tracking event buffer reached per-Organization capacity; dropped incoming events"
              : "Tracking event buffer reached capacity; dropped oldest events";

          yield* Effect.logWarning(message, {
            dropped,
            maxBufferSize,
            maxOrgBufferSize,
          });
        });

      const pushReadyEvent = (readyEvent: TrackingEventInput) => {
        const pushed = buffer.push(readyEvent);

        if (pushed.evicted !== undefined) {
          decrementOrgCount(
            orgBufferCounts,
            pushed.evicted.target.organizationId
          );
          droppedSinceLastLog += 1;

          return true;
        }

        return false;
      };

      const pushReadyEvents = (events: readonly TrackingEventInput[]) => {
        let evictedAny = false;

        for (const readyEvent of events) {
          if (pushReadyEvent(readyEvent)) {
            evictedAny = true;
          }
        }

        return evictedAny;
      };

      const isSettleCheckDue = (nowMs: number) =>
        lastSettleCheckMs === null ||
        nowMs - lastSettleCheckMs >= flushIntervalMs ||
        nowMs < lastSettleCheckMs;

      const settlePendingClicks = (nowMs: number) =>
        Effect.gen(function* flushSettledPendingClicks() {
          lastSettleCheckMs = nowMs;
          const settled = pendingClicks.takeSettled(nowMs);

          if (settled.length > 0 && pushReadyEvents(settled)) {
            yield* maybeLogDropped("buffer-full");
          }

          return settled.length;
        });

      const takeEventBatch = (limit: number) => {
        const batch = buffer.takeBatch(limit);

        for (const event of batch) {
          decrementOrgCount(orgBufferCounts, event.target.organizationId);
        }

        return batch;
      };

      interface TriggerTask {
        readonly organizationId: OrganizationId;
        readonly recorded: readonly RecordedTrackingEvent[];
      }

      const activeTriggerCache = new Map<
        OrganizationId,
        {
          readonly expiresAtMs: number;
          readonly kinds: ReadonlySet<string>;
        }
      >();

      const activeWebhookEventsCache = new Map<
        OrganizationId,
        {
          readonly events: ReadonlySet<OutboundWebhookEvent>;
          readonly expiresAtMs: number;
        }
      >();

      const triggerQueue =
        makeBoundedFifoQueue<TriggerTask>(maxTriggerQueueSize);

      const orgTriggerCounts = new Map<OrganizationId, number>();

      let triggersClosed = false;
      let activeTriggerWorkers = 0;
      let triggerWakeDeferred = Deferred.makeUnsafe<undefined>();
      let triggerIdleDeferred = Deferred.makeUnsafe<undefined>();
      Deferred.doneUnsafe(triggerIdleDeferred, Exit.succeed(undefined));
      let droppedTriggersSinceLastLog = 0;
      let lastTriggerDropLogAtMs: number | null = null;

      const wake = () => {
        Deferred.doneUnsafe(wakeDeferred, Exit.succeed(undefined));
      };

      const wakeTriggers = () => {
        const current = triggerWakeDeferred;

        triggerWakeDeferred = Deferred.makeUnsafe<undefined>();
        Deferred.doneUnsafe(current, Exit.succeed(undefined));
      };

      const maybeSignalTriggersIdle = () => {
        if (triggerQueue.size() === 0 && activeTriggerWorkers === 0) {
          Deferred.doneUnsafe(triggerIdleDeferred, Exit.succeed(undefined));
        }
      };

      const getCachedActiveTriggerKinds = (
        organizationId: OrganizationId,
        nowMs: number
      ) => {
        const entry = activeTriggerCache.get(organizationId);

        if (entry === undefined) {
          return;
        }

        if (nowMs >= entry.expiresAtMs) {
          activeTriggerCache.delete(organizationId);

          return;
        }

        activeTriggerCache.delete(organizationId);
        activeTriggerCache.set(organizationId, entry);

        return entry.kinds;
      };

      const setCachedActiveTriggerKinds = (
        organizationId: OrganizationId,
        kinds: ReadonlySet<string>,
        nowMs: number
      ) => {
        if (activeTriggerCache.has(organizationId)) {
          activeTriggerCache.delete(organizationId);
        } else if (
          activeTriggerCache.size >= ACTIVE_TRIGGER_KINDS_CACHE_MAX_ENTRIES
        ) {
          const oldestKey = activeTriggerCache.keys().next().value;

          if (oldestKey !== undefined) {
            activeTriggerCache.delete(oldestKey);
          }
        }

        activeTriggerCache.set(organizationId, {
          expiresAtMs: nowMs + ACTIVE_TRIGGER_KINDS_CACHE_TTL_MS,
          kinds,
        });
      };

      const getCachedActiveWebhookEvents = (
        organizationId: OrganizationId,
        nowMs: number
      ) => {
        const entry = activeWebhookEventsCache.get(organizationId);

        if (entry === undefined) {
          return;
        }

        if (nowMs >= entry.expiresAtMs) {
          activeWebhookEventsCache.delete(organizationId);

          return;
        }

        activeWebhookEventsCache.delete(organizationId);
        activeWebhookEventsCache.set(organizationId, entry);

        return entry.events;
      };

      const setCachedActiveWebhookEvents = (
        organizationId: OrganizationId,
        events: ReadonlySet<OutboundWebhookEvent>,
        nowMs: number
      ) => {
        if (activeWebhookEventsCache.has(organizationId)) {
          activeWebhookEventsCache.delete(organizationId);
        } else if (
          activeWebhookEventsCache.size >=
          ACTIVE_TRIGGER_KINDS_CACHE_MAX_ENTRIES
        ) {
          const oldestKey = activeWebhookEventsCache.keys().next().value;

          if (oldestKey !== undefined) {
            activeWebhookEventsCache.delete(oldestKey);
          }
        }

        activeWebhookEventsCache.set(organizationId, {
          events,
          expiresAtMs: nowMs + ACTIVE_TRIGGER_KINDS_CACHE_TTL_MS,
        });
      };

      const persistSingleFallback = (
        organizationId: OrganizationId,
        events: readonly TrackingEventInput[]
      ) =>
        Effect.gen(function* fallbackSingleWrites() {
          const recorded: RecordedTrackingEvent[] = [];

          for (const event of events) {
            if (event.kind === "open") {
              let result: RecordedOpenResult = {
                likelyMachineOpen: false,
                recorded: false,
              };

              if ("campaignId" in event.target) {
                result = yield* tracking.recordOpen(
                  event.target.campaignId,
                  event.target.contactId,
                  {
                    receivedAt: event.receivedAt,
                    userAgent: event.userAgent,
                  }
                );
              } else if (tracking.recordAutomationOpen !== undefined) {
                result = yield* tracking.recordAutomationOpen(
                  event.target.automationRunId,
                  event.target.automationStepId,
                  event.target.contactId,
                  {
                    receivedAt: event.receivedAt,
                    userAgent: event.userAgent,
                  }
                );
              }

              if (result.recorded) {
                recorded.push(
                  "campaignId" in event.target
                    ? {
                        campaignId: event.target.campaignId,
                        contactId: event.target.contactId,
                        kind: "open",
                        likelyMachineOpen: result.likelyMachineOpen,
                      }
                    : {
                        automationRunId: event.target.automationRunId,
                        automationStepId: event.target.automationStepId,
                        contactId: event.target.contactId,
                        deliveryId: result.deliveryId ?? null,
                        kind: "open",
                        likelyMachineOpen: result.likelyMachineOpen,
                      }
                );
              }
            } else {
              let result: RecordedClickResult = {
                botReasons: [],
                botScore: 0,
                classification: "human",
                recorded: false,
              };

              const clickContext: ClickTrackingContext = {
                canary: event.target.canary,
                canaryCorrelated: event.canaryCorrelated,
                linkIndex: event.target.linkIndex,
                receivedAt: event.receivedAt,
                recentDistinctLinkCount: event.recentDistinctLinkCount,
                sequentialDomOrder: event.sequentialDomOrder,
                signals: event.signals,
              };

              if ("campaignId" in event.target) {
                result = yield* tracking.recordClick(
                  event.target.campaignId,
                  event.target.contactId,
                  event.target.url,
                  clickContext
                );
              } else if (tracking.recordAutomationClick !== undefined) {
                result = yield* tracking.recordAutomationClick(
                  event.target.automationRunId,
                  event.target.automationStepId,
                  event.target.contactId,
                  event.target.url,
                  clickContext
                );
              }

              if (result.recorded) {
                recorded.push(
                  "campaignId" in event.target
                    ? {
                        botReasons: result.botReasons,
                        botScore: result.botScore,
                        campaignId: event.target.campaignId,
                        classification: result.classification,
                        contactId: event.target.contactId,
                        kind: "click",
                        url: event.target.url,
                      }
                    : {
                        automationRunId: event.target.automationRunId,
                        automationStepId: event.target.automationStepId,
                        botReasons: result.botReasons,
                        botScore: result.botScore,
                        classification: result.classification,
                        contactId: event.target.contactId,
                        deliveryId: result.deliveryId ?? null,
                        kind: "click",
                        url: event.target.url,
                      }
                );
              }
            }
          }

          return recorded;
        }).pipe(
          Effect.provideService(CurrentOrganization, { id: organizationId })
        );

      const emitOutboundWebhooksForOrganization = (
        organizationId: OrganizationId,
        recorded: readonly RecordedTrackingEvent[]
      ) =>
        Effect.gen(function* dispatchRecordedOutboundWebhooks() {
          if (
            recorded.length === 0 ||
            Option.isNone(outboundWebhooks) ||
            Option.isNone(queue)
          ) {
            return;
          }

          let activeEvents: ReadonlySet<OutboundWebhookEvent> | null = null;

          if (outboundWebhooks.value.activeSubscribedEvents !== undefined) {
            const nowMs = yield* Clock.currentTimeMillis;

            const cached = getCachedActiveWebhookEvents(organizationId, nowMs);

            if (cached === undefined) {
              const loaded = yield* outboundWebhooks.value
                .activeSubscribedEvents(TRACKING_WEBHOOK_EVENTS)
                .pipe(
                  Effect.provideService(CurrentOrganization, {
                    id: organizationId,
                  })
                );

              setCachedActiveWebhookEvents(
                organizationId,
                loaded,
                yield* Clock.currentTimeMillis
              );

              activeEvents = loaded;
            } else {
              activeEvents = cached;
            }

            if (activeEvents.size === 0) {
              return;
            }
          }

          for (const event of recorded) {
            if (event.kind === "open") {
              if (activeEvents !== null && !activeEvents.has("email.opened")) {
                continue;
              }

              yield* enqueueOutboundWebhookEvent("email.opened", {
                contactId: event.contactId,
                likelyMachineOpen: event.likelyMachineOpen,
                ...trackingTargetFields(event),
              }).pipe(
                Effect.provideService(CurrentOrganization, {
                  id: organizationId,
                }),
                Effect.provideService(OutboundWebhooks, outboundWebhooks.value),
                Effect.provideService(Queue, queue.value)
              );
            } else {
              if (
                event.classification !== "human" ||
                (activeEvents !== null && !activeEvents.has("email.clicked"))
              ) {
                continue;
              }

              yield* enqueueOutboundWebhookEvent("email.clicked", {
                contactId: event.contactId,
                url: event.url,
                ...trackingTargetFields(event),
              }).pipe(
                Effect.provideService(CurrentOrganization, {
                  id: organizationId,
                }),
                Effect.provideService(OutboundWebhooks, outboundWebhooks.value),
                Effect.provideService(Queue, queue.value)
              );
            }
          }
        }).pipe(
          catchNonInterruptCause((cause) =>
            Effect.logError(
              "Emitting outbound webhooks for tracking events failed",
              scrubLogText(Cause.pretty(cause))
            )
          )
        );

      const emitTriggersForOrganization = (
        organizationId: OrganizationId,
        recorded: readonly RecordedTrackingEvent[]
      ) =>
        Effect.gen(function* dispatchRecordedTriggers() {
          if (recorded.length === 0 || Option.isNone(queue)) {
            return;
          }

          if (Option.isSome(automations)) {
            yield* Effect.gen(function* dispatchAutomationTriggers() {
              yield* wakeDeliveryWaitsForBatch(
                organizationId,
                recorded,
                automations.value,
                queue.value
              );

              let activeKinds: ReadonlySet<string> | null = null;

              const hasDeliveryInteraction = recorded.some(
                (event) =>
                  event.automationRunId !== undefined &&
                  (event.kind === "open" || event.classification === "human")
              );

              if (
                !hasDeliveryInteraction &&
                automations.value.activeTriggerKinds !== undefined
              ) {
                const nowMs = yield* Clock.currentTimeMillis;

                const cached = getCachedActiveTriggerKinds(
                  organizationId,
                  nowMs
                );

                if (cached === undefined) {
                  const loaded = yield* automations.value
                    .activeTriggerKinds(TRACKING_TRIGGER_KINDS)
                    .pipe(
                      Effect.provideService(CurrentOrganization, {
                        id: organizationId,
                      })
                    );

                  setCachedActiveTriggerKinds(
                    organizationId,
                    loaded,
                    yield* Clock.currentTimeMillis
                  );

                  activeKinds = loaded;
                } else {
                  activeKinds = cached;
                }

                if (activeKinds.size === 0) {
                  return;
                }
              }

              for (const event of recorded) {
                if (event.kind === "open") {
                  if (
                    activeKinds !== null &&
                    !activeKinds.has("email_opened")
                  ) {
                    continue;
                  }

                  yield* emitAutomationTrigger({
                    contactId: event.contactId,
                    kind: "email_opened",
                    likelyMachineOpen: event.likelyMachineOpen,
                  }).pipe(
                    Effect.provideService(CurrentOrganization, {
                      id: organizationId,
                    }),
                    Effect.provideService(Automations, automations.value),
                    Effect.provideService(Queue, queue.value)
                  );
                } else {
                  if (
                    event.classification !== "human" ||
                    (activeKinds !== null && !activeKinds.has("link_clicked"))
                  ) {
                    continue;
                  }

                  yield* emitAutomationTrigger({
                    contactId: event.contactId,
                    kind: "link_clicked",
                    url: event.url,
                  }).pipe(
                    Effect.provideService(CurrentOrganization, {
                      id: organizationId,
                    }),
                    Effect.provideService(Automations, automations.value),
                    Effect.provideService(Queue, queue.value)
                  );
                }
              }
            }).pipe(
              catchNonInterruptCause((cause) =>
                Effect.logError(
                  "Emitting automation triggers for tracking events failed",
                  scrubLogText(Cause.pretty(cause))
                )
              )
            );
          }

          if (Option.isSome(outboundWebhooks)) {
            yield* emitOutboundWebhooksForOrganization(
              organizationId,
              recorded
            );
          }
        });

      const maybeLogDroppedTriggers = Effect.gen(
        function* logTriggerQueueDrop() {
          const now = yield* Clock.currentTimeMillis;

          if (
            lastTriggerDropLogAtMs !== null &&
            now - lastTriggerDropLogAtMs < DROP_LOG_COOLDOWN_MS
          ) {
            return;
          }

          const dropped = droppedTriggersSinceLastLog;

          droppedTriggersSinceLastLog = 0;
          lastTriggerDropLogAtMs = now;

          yield* Effect.logWarning(
            "Tracking automation trigger queue reached capacity; dropped oldest trigger batches",
            { dropped, maxOrgTriggerQueueSize, maxTriggerQueueSize }
          );
        }
      );

      const shouldEnqueueAutomations = (
        organizationId: OrganizationId,
        recorded: readonly RecordedTrackingEvent[],
        nowMs: number
      ) => {
        if (Option.isNone(automations)) {
          return false;
        }

        const hasDeliveryInteraction = recorded.some(
          (event) =>
            event.automationRunId !== undefined &&
            (event.kind === "open" || event.classification === "human")
        );

        if (
          hasDeliveryInteraction ||
          automations.value.activeTriggerKinds === undefined
        ) {
          return true;
        }

        const cached = getCachedActiveTriggerKinds(organizationId, nowMs);

        return (
          cached === undefined || hasMatchingAutomationTrigger(recorded, cached)
        );
      };

      const shouldEnqueueWebhooks = (
        organizationId: OrganizationId,
        recorded: readonly RecordedTrackingEvent[],
        nowMs: number
      ) => {
        if (Option.isNone(outboundWebhooks)) {
          return false;
        }

        if (outboundWebhooks.value.activeSubscribedEvents === undefined) {
          return true;
        }

        const cached = getCachedActiveWebhookEvents(organizationId, nowMs);

        return (
          cached === undefined || hasMatchingWebhookEvent(recorded, cached)
        );
      };

      const enqueueTriggersForOrganization = (
        organizationId: OrganizationId,
        recorded: readonly RecordedTrackingEvent[]
      ) =>
        Effect.gen(function* queueOrgTriggers() {
          if (recorded.length === 0 || Option.isNone(queue)) {
            return;
          }

          const nowMs = yield* Clock.currentTimeMillis;

          if (
            !shouldEnqueueAutomations(organizationId, recorded, nowMs) &&
            !shouldEnqueueWebhooks(organizationId, recorded, nowMs)
          ) {
            return;
          }

          if (
            maxOrgTriggerQueueSize < maxTriggerQueueSize &&
            (orgTriggerCounts.get(organizationId) ?? 0) >=
              maxOrgTriggerQueueSize
          ) {
            droppedTriggersSinceLastLog += 1;
            yield* maybeLogDroppedTriggers;

            return;
          }

          if (triggerQueue.size() === 0 && activeTriggerWorkers === 0) {
            triggerIdleDeferred = Deferred.makeUnsafe<undefined>();
          }

          const pushed = triggerQueue.push({ organizationId, recorded });
          incrementOrgCount(orgTriggerCounts, organizationId);

          if (pushed.evicted !== undefined) {
            decrementOrgCount(orgTriggerCounts, pushed.evicted.organizationId);
          }

          if (pushed.dropped) {
            droppedTriggersSinceLastLog += 1;
            yield* maybeLogDroppedTriggers;
          }

          wakeTriggers();
        });

      const releaseTriggerWorker = Effect.sync(() => {
        activeTriggerWorkers -= 1;
        maybeSignalTriggersIdle();
      });

      const hasPendingTriggers = () =>
        triggerQueue.size() > 0 || activeTriggerWorkers > 0;

      const triggerWorkerLoop = Effect.gen(function* runTriggerWorkerLoop() {
        while (true) {
          const [task] = triggerQueue.takeBatch(1);

          if (task !== undefined) {
            decrementOrgCount(orgTriggerCounts, task.organizationId);
            activeTriggerWorkers += 1;

            yield* emitTriggersForOrganization(
              task.organizationId,
              task.recorded
            ).pipe(Effect.ensuring(releaseTriggerWorker));

            continue;
          }

          if (triggersClosed) {
            maybeSignalTriggersIdle();

            return;
          }

          const waitForWork = triggerWakeDeferred;

          yield* Deferred.await(waitForWork);
        }
      });

      const persistOrganizationBatch = (
        organizationId: OrganizationId,
        events: readonly TrackingEventInput[]
      ) =>
        Effect.gen(function* persistOrgGroup() {
          const { annotated: annotatedEvents, commit } =
            burstTracker.prepareBatch(events);

          const recorded =
            tracking.recordBatch === undefined
              ? yield* persistSingleFallback(organizationId, annotatedEvents)
              : yield* tracking.recordBatch(annotatedEvents).pipe(
                  Effect.provideService(CurrentOrganization, {
                    id: organizationId,
                  })
                );

          commit();
          yield* enqueueTriggersForOrganization(organizationId, recorded);
        }).pipe(
          catchNonInterruptCause((cause) =>
            Effect.logError(
              "Flushing a batch of tracking events failed",
              scrubLogText(Cause.pretty(cause))
            )
          )
        );

      const persistBatchChunk = (batch: readonly TrackingEventInput[]) =>
        Effect.gen(function* persistGroupedChunk() {
          const byOrg = groupByOrganization(batch);

          for (const [organizationId, orgEvents] of byOrg) {
            yield* persistOrganizationBatch(organizationId, orgEvents);
          }
        });

      const drainReadySnapshot = Effect.gen(function* drainCurrentBuffer() {
        let remaining = buffer.size();

        while (remaining > 0 && buffer.size() > 0) {
          const batch = takeEventBatch(Math.min(batchSize, remaining));

          if (batch.length === 0) {
            break;
          }

          remaining -= batch.length;
          yield* persistBatchChunk(batch);
        }
      });

      const drainFullBatchesUnlocked = Effect.gen(function* drainFullChunks() {
        let settledAny = false;

        while (true) {
          if (pendingClicks.size() > 0) {
            const nowMs = yield* Clock.currentTimeMillis;

            if (isSettleCheckDue(nowMs)) {
              const settledCount = yield* settlePendingClicks(nowMs);

              if (settledCount > 0) {
                settledAny = true;
              }
            }
          }

          if (buffer.size() < batchSize) {
            break;
          }

          const batch = takeEventBatch(batchSize);

          if (batch.length === 0) {
            break;
          }

          yield* persistBatchChunk(batch);
        }

        if (settledAny && buffer.size() > 0) {
          yield* drainReadySnapshot;
        }
      });

      const drainFullBatches = flushLock.withPermits(1)(
        drainFullBatchesUnlocked
      );

      const drainTickSnapshot = (nowMs: number) =>
        flushLock.withPermits(1)(
          Effect.gen(function* drainIntervalSnapshot() {
            yield* settlePendingClicks(nowMs);
            yield* drainReadySnapshot;
            yield* drainFullBatchesUnlocked;
          })
        );

      const drainAll = flushLock.withPermits(1)(
        Effect.gen(function* drainBufferedBatches() {
          while (pendingClicks.size() > 0 || buffer.size() > 0) {
            if (pendingClicks.size() > 0) {
              const remainingPending = pendingClicks.drainAll();

              if (
                remainingPending.length > 0 &&
                pushReadyEvents(remainingPending)
              ) {
                yield* maybeLogDropped("buffer-full");
              }
            }

            if (buffer.size() === 0) {
              continue;
            }

            const batch = takeEventBatch(batchSize);

            if (batch.length === 0) {
              break;
            }

            yield* persistBatchChunk(batch);
          }
        })
      );

      const awaitTriggersIdle = Effect.gen(function* waitForTriggersIdle() {
        while (hasPendingTriggers()) {
          yield* Deferred.await(triggerIdleDeferred);
        }
      });

      const workerLoop = Effect.gen(function* runFlusherLoop() {
        while (true) {
          const currentWake = wakeDeferred;

          const woken = yield* Deferred.await(currentWake).pipe(
            Effect.timeoutOption(flushInterval)
          );

          wakeDeferred = Deferred.makeUnsafe<undefined>();

          if (closed) {
            if (totalBufferedSize() > 0) {
              yield* drainAll;
            }

            return;
          }

          if (Option.isNone(woken)) {
            if (totalBufferedSize() > 0) {
              yield* drainTickSnapshot(yield* Clock.currentTimeMillis);
            }
          } else if (
            buffer.size() >= batchSize ||
            (pendingClicks.size() > 0 &&
              isSettleCheckDue(yield* Clock.currentTimeMillis))
          ) {
            yield* drainFullBatches;
          }

          if (closed) {
            if (totalBufferedSize() > 0) {
              yield* drainAll;
            }

            return;
          }
        }
      });

      const hasBackgroundDispatch =
        Option.isSome(queue) &&
        (Option.isSome(automations) || Option.isSome(outboundWebhooks));

      yield* Effect.acquireRelease(
        Effect.gen(function* startFlusherFibers() {
          const triggerFibers: Fiber.Fiber<void>[] = [];

          if (hasBackgroundDispatch) {
            for (
              let index = 0;
              index < TRIGGER_WORKER_CONCURRENCY;
              index += 1
            ) {
              triggerFibers.push(yield* Effect.forkDetach(triggerWorkerLoop));
            }
          }

          const workerFiber = yield* Effect.forkDetach(workerLoop);

          return { triggerFibers, workerFiber };
        }),
        ({ triggerFibers, workerFiber }) =>
          Effect.gen(function* shutdownTrackingRecorder() {
            const shutdownWork = Effect.gen(function* drainAllOnShutdown() {
              closed = true;
              wake();
              yield* Fiber.join(workerFiber);

              triggersClosed = true;
              wakeTriggers();

              for (const triggerFiber of triggerFibers) {
                yield* Fiber.join(triggerFiber);
              }
            });

            const drained = yield* shutdownWork.pipe(
              Effect.timeoutOption(drainTimeout)
            );

            if (Option.isNone(drained)) {
              yield* Effect.logWarning(
                "Timed out waiting for buffered tracking events to flush during shutdown"
              );
              yield* Fiber.interrupt(workerFiber);

              for (const triggerFiber of triggerFibers) {
                yield* Fiber.interrupt(triggerFiber);
              }
            }
          })
      );

      const enqueue = (event: TrackingEventInput) =>
        Effect.suspend(() =>
          closed
            ? Effect.void
            : Effect.gen(function* enqueueTrackingEvent() {
                const enqueuedAtMs = yield* Clock.currentTimeMillis;

                if (closed) {
                  return;
                }

                const { organizationId } = event.target;

                if (
                  maxOrgBufferSize < maxBufferSize &&
                  (orgBufferCounts.get(organizationId) ?? 0) >= maxOrgBufferSize
                ) {
                  droppedSinceLastLog += 1;
                  yield* maybeLogDropped("org-cap");

                  return;
                }

                let dropped = false;

                if (totalBufferedSize() >= maxBufferSize) {
                  if (buffer.size() > 0) {
                    const [evicted] = takeEventBatch(1);

                    if (evicted !== undefined) {
                      droppedSinceLastLog += 1;
                      dropped = true;
                    }
                  } else {
                    const evicted = pendingClicks.evictOldest();

                    if (evicted !== undefined) {
                      decrementOrgCount(
                        orgBufferCounts,
                        evicted.target.organizationId
                      );
                      droppedSinceLastLog += 1;
                      dropped = true;
                    }
                  }
                }

                incrementOrgCount(orgBufferCounts, organizationId);

                if (
                  event.kind === "open" ||
                  clickSettleWindowMs === 0 ||
                  isImmediateBotClick(event)
                ) {
                  if (event.kind === "click") {
                    const promoted =
                      pendingClicks.releaseBurstForIncomingClick(event);

                    if (promoted.length > 0 && pushReadyEvents(promoted)) {
                      dropped = true;
                    }
                  }

                  if (pushReadyEvent(event)) {
                    dropped = true;
                  }
                } else {
                  const promoted = pendingClicks.add({
                    bucketKey: clickBurstBucketKey(event.target),
                    enqueuedAtMs,
                    event,
                    receivedAtMs: DateTime.toEpochMillis(event.receivedAt),
                  });

                  if (promoted.length > 0 && pushReadyEvents(promoted)) {
                    dropped = true;
                  }
                }

                if (buffer.size() >= batchSize) {
                  wake();
                }

                if (dropped) {
                  yield* maybeLogDropped("buffer-full");
                }
              })
        );

      return {
        flush: drainAll.pipe(Effect.andThen(awaitTriggersIdle)),
        recordClick: (target, context) =>
          Effect.gen(function* enqueueClick() {
            const receivedAt = context?.receivedAt ?? (yield* DateTime.now);

            yield* enqueue({
              canaryCorrelated: context?.canaryCorrelated,
              kind: "click",
              receivedAt,
              recentDistinctLinkCount: context?.recentDistinctLinkCount,
              sequentialDomOrder: context?.sequentialDomOrder,
              signals: context?.signals,
              target,
            });
          }),
        recordOpen: (target, context) =>
          Effect.gen(function* enqueueOpen() {
            const receivedAt = context?.receivedAt ?? (yield* DateTime.now);

            yield* enqueue({
              kind: "open",
              receivedAt,
              target,
              userAgent: context?.userAgent ?? null,
            });
          }),
      };
    })
  );

/** Production micro-batched `TrackingRecorder` layer with default bounds (1,000 events / 250ms, max 100,000). */
export const TrackingRecorderBatchedLive = makeTrackingRecorderBatchedLayer();
