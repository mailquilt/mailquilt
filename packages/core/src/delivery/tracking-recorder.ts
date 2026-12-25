import type { OrganizationId } from "@repo/domain";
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

import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import { Automations } from "../automations/automations-port.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Queue } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import {
  recordVerifiedClick,
  recordVerifiedOpen,
  TrackingEvents,
} from "./tracking.ts";
import type {
  ClickTrackingTarget,
  OpenTrackingContext,
  OpenTrackingTarget,
  RecordedTrackingEvent,
  TrackingEventInput,
} from "./tracking.ts";

const DEFAULT_TRACKING_BUFFER_MAX = 100_000;
const DEFAULT_TRACKING_BATCH_SIZE = 1000;
const DEFAULT_TRACKING_FLUSH_INTERVAL = Duration.millis(250);
const TRACKING_RECORDER_DRAIN_TIMEOUT = Duration.seconds(15);

const ACTIVE_TRIGGER_KINDS_CACHE_TTL_MS = 15_000;
const ACTIVE_TRIGGER_KINDS_CACHE_MAX_ENTRIES = 10_000;
const TRIGGER_WORKER_CONCURRENCY = 4;
const DEFAULT_TRIGGER_QUEUE_MAX = 10_000;

const DROP_LOG_COOLDOWN_MS = 30_000;
const QUEUE_COMPACT_HEAD_THRESHOLD = 1024;

const TRACKING_TRIGGER_KINDS = ["email_opened", "link_clicked"] as const;

/** Optional tuning parameters for `makeTrackingRecorderBatchedLayer`. */
export interface TrackingRecorderBatchOptions {
  readonly batchSize?: number;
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
      context?: { readonly receivedAt?: DateTime.Utc }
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
      recordClick: (target) => provideDeps(recordVerifiedClick(target)),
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

/**
 * Builds a scoped, micro-batched `TrackingRecorder` layer.
 *
 * `recordOpen` and `recordClick` enqueue events synchronously into a bounded
 * in-memory FIFO buffer (default 100,000 max) and return immediately so HTTP
 * pixel/redirect handlers never wait on Postgres. A single background flusher
 * drains full `batchSize` chunks (default 1,000) immediately when accumulated
 * and flushes partial tails only on `flushInterval` (default 250ms), explicit
 * `flush()`, or graceful shutdown, persisting each Organization group under
 * `CurrentOrganization` via set-based `recordBatch`. Automation Trigger
 * checks (`activeTriggerKinds`) are cached per Organization for 15s in a
 * bounded LRU and executed off the pixel-persistence lock by a bounded worker
 * pool so one tenant's Automations never head-of-line block other tenants'
 * opens/clicks. On scope close (`SIGTERM`), all remaining buffered events and
 * pending trigger tasks are drained cleanly up to `drainTimeout` (default 15s).
 */
export const makeTrackingRecorderBatchedLayer = (
  options?: TrackingRecorderBatchOptions
) =>
  Layer.effect(
    TrackingRecorder,
    Effect.gen(function* makeBatchedRecorder() {
      const tracking = yield* TrackingEvents;
      const automations = yield* Effect.serviceOption(Automations);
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

      const drainTimeout = Duration.fromInputUnsafe(
        options?.drainTimeout ?? TRACKING_RECORDER_DRAIN_TIMEOUT
      );

      const buffer = makeBoundedFifoQueue<TrackingEventInput>(maxBufferSize);
      const orgBufferCounts = new Map<OrganizationId, number>();
      const flushLock = Semaphore.makeUnsafe(1);
      let closed = false;
      let wakeDeferred = Deferred.makeUnsafe<undefined>();
      let droppedSinceLastLog = 0;
      let lastDropLogAtMs: number | null = null;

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

      const persistSingleFallback = (
        organizationId: OrganizationId,
        events: readonly TrackingEventInput[]
      ) =>
        Effect.gen(function* fallbackSingleWrites() {
          const recorded: RecordedTrackingEvent[] = [];

          for (const event of events) {
            if (event.kind === "open") {
              let result = { likelyMachineOpen: false, recorded: false };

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
                recorded.push({
                  contactId: event.target.contactId,
                  kind: "open",
                  likelyMachineOpen: result.likelyMachineOpen,
                });
              }
            } else {
              let wasRecorded = false;

              if ("campaignId" in event.target) {
                wasRecorded = yield* tracking.recordClick(
                  event.target.campaignId,
                  event.target.contactId,
                  event.target.url
                );
              } else if (tracking.recordAutomationClick !== undefined) {
                wasRecorded = yield* tracking.recordAutomationClick(
                  event.target.automationRunId,
                  event.target.automationStepId,
                  event.target.contactId,
                  event.target.url
                );
              }

              if (wasRecorded) {
                recorded.push({
                  contactId: event.target.contactId,
                  kind: "click",
                  url: event.target.url,
                });
              }
            }
          }

          return recorded;
        }).pipe(
          Effect.provideService(CurrentOrganization, { id: organizationId })
        );

      const emitTriggersForOrganization = (
        organizationId: OrganizationId,
        recorded: readonly RecordedTrackingEvent[]
      ) =>
        Effect.gen(function* dispatchRecordedTriggers() {
          if (
            recorded.length === 0 ||
            Option.isNone(automations) ||
            Option.isNone(queue)
          ) {
            return;
          }

          let activeKinds: ReadonlySet<string> | null = null;

          if (automations.value.activeTriggerKinds !== undefined) {
            const nowMs = yield* Clock.currentTimeMillis;

            const cached = getCachedActiveTriggerKinds(organizationId, nowMs);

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
              if (activeKinds !== null && !activeKinds.has("email_opened")) {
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
              if (activeKinds !== null && !activeKinds.has("link_clicked")) {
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
            { dropped, maxTriggerQueueSize: DEFAULT_TRIGGER_QUEUE_MAX }
          );
        }
      );

      const enqueueTriggersForOrganization = (
        organizationId: OrganizationId,
        recorded: readonly RecordedTrackingEvent[]
      ) =>
        Effect.gen(function* queueOrgTriggers() {
          if (
            recorded.length === 0 ||
            Option.isNone(automations) ||
            Option.isNone(queue)
          ) {
            return;
          }

          if (automations.value.activeTriggerKinds !== undefined) {
            const nowMs = yield* Clock.currentTimeMillis;
            const cached = getCachedActiveTriggerKinds(organizationId, nowMs);

            if (cached !== undefined) {
              if (cached.size === 0) {
                return;
              }

              const hasMatching = recorded.some((event) =>
                event.kind === "open"
                  ? cached.has("email_opened")
                  : cached.has("link_clicked")
              );

              if (!hasMatching) {
                return;
              }
            }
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
          const recorded =
            tracking.recordBatch === undefined
              ? yield* persistSingleFallback(organizationId, events)
              : yield* tracking.recordBatch(events).pipe(
                  Effect.provideService(CurrentOrganization, {
                    id: organizationId,
                  })
                );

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

      const drainFullBatches = flushLock.withPermits(1)(
        Effect.gen(function* drainFullChunks() {
          while (buffer.size() >= batchSize) {
            const batch = takeEventBatch(batchSize);

            if (batch.length === 0) {
              break;
            }

            yield* persistBatchChunk(batch);
          }
        })
      );

      const drainTickSnapshot = flushLock.withPermits(1)(
        Effect.gen(function* drainIntervalSnapshot() {
          let remaining = buffer.size();

          while (remaining > 0 && buffer.size() > 0) {
            const batch = takeEventBatch(Math.min(batchSize, remaining));

            if (batch.length === 0) {
              break;
            }

            remaining -= batch.length;
            yield* persistBatchChunk(batch);
          }

          while (buffer.size() >= batchSize) {
            const batch = takeEventBatch(batchSize);

            if (batch.length === 0) {
              break;
            }

            yield* persistBatchChunk(batch);
          }
        })
      );

      const drainAll = flushLock.withPermits(1)(
        Effect.gen(function* drainBufferedBatches() {
          while (buffer.size() > 0) {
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
            if (buffer.size() > 0) {
              yield* drainAll;
            }

            return;
          }

          if (Option.isNone(woken)) {
            if (buffer.size() > 0) {
              yield* drainTickSnapshot;
            }
          } else if (buffer.size() >= batchSize) {
            yield* drainFullBatches;
          }

          if (closed) {
            if (buffer.size() > 0) {
              yield* drainAll;
            }

            return;
          }
        }
      });

      const hasAutomations = Option.isSome(automations) && Option.isSome(queue);

      yield* Effect.acquireRelease(
        Effect.gen(function* startFlusherFibers() {
          const triggerFibers: Fiber.Fiber<void>[] = [];

          if (hasAutomations) {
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

      const enqueue = (event: TrackingEventInput) =>
        Effect.gen(function* enqueueTrackingEvent() {
          const { organizationId } = event.target;

          if (
            maxOrgBufferSize < maxBufferSize &&
            (orgBufferCounts.get(organizationId) ?? 0) >= maxOrgBufferSize
          ) {
            droppedSinceLastLog += 1;
            yield* maybeLogDropped("org-cap");

            return;
          }

          const result = buffer.push(event);
          incrementOrgCount(orgBufferCounts, organizationId);

          if (result.evicted !== undefined) {
            decrementOrgCount(
              orgBufferCounts,
              result.evicted.target.organizationId
            );
          }

          if (result.dropped) {
            droppedSinceLastLog += 1;
            yield* maybeLogDropped("buffer-full");
          }

          if (result.size >= batchSize) {
            wake();
          }
        });

      return {
        flush: drainAll.pipe(Effect.andThen(awaitTriggersIdle)),
        recordClick: (target, context) =>
          Effect.gen(function* enqueueClick() {
            const receivedAt = context?.receivedAt ?? (yield* DateTime.now);

            yield* enqueue({ kind: "click", receivedAt, target });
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
