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

import { emitAutomationTrigger } from "./automation-triggers.ts";
import { Automations } from "./automations-port.ts";
import { catchNonInterruptCause } from "./catch-non-interrupt.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { scrubLogText } from "./log-scrub.ts";
import { Queue } from "./queue.ts";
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

const DEFAULT_TRACKING_BUFFER_MAX = 25_000;
const DEFAULT_TRACKING_BATCH_SIZE = 250;
const DEFAULT_TRACKING_FLUSH_INTERVAL = Duration.millis(250);
const TRACKING_RECORDER_DRAIN_TIMEOUT = Duration.seconds(5);

const DROP_LOG_COOLDOWN_MS = 30_000;
const QUEUE_COMPACT_HEAD_THRESHOLD = 1024;

/** Optional tuning parameters for `makeTrackingRecorderBatchedLayer`. */
export interface TrackingRecorderBatchOptions {
  readonly batchSize?: number;
  readonly drainTimeout?: Duration.Input;
  readonly flushInterval?: Duration.Input;
  readonly maxBufferSize?: number;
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
    let dropped = false;

    if (count >= maxSize && count > 0) {
      items[head] = undefined;
      head += 1;
      count -= 1;
      dropped = true;
    }

    items.push(item);
    count += 1;
    compactIfNeeded();

    return { dropped, size: count };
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

/**
 * Builds a scoped, micro-batched `TrackingRecorder` layer.
 *
 * `recordOpen` and `recordClick` enqueue events synchronously into a bounded
 * in-memory FIFO buffer (default 25,000 max) and return immediately so HTTP
 * pixel/redirect handlers never wait on Postgres. A single background flusher
 * drains chunks of up to `batchSize` (default 250) every `flushInterval`
 * (default 250ms) or immediately when a full batch accumulates, persisting each
 * Organization group under `CurrentOrganization` via set-based `recordBatch`
 * and evaluating Automation Triggers only for Organizations with active
 * `email_opened`/`link_clicked` Automations. On scope close (`SIGTERM`), all
 * remaining buffered events are drained cleanly up to `drainTimeout`.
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
      const flushLock = Semaphore.makeUnsafe(1);
      let closed = false;
      let wakeDeferred = Deferred.makeUnsafe<undefined>();
      let droppedSinceLastLog = 0;
      let lastDropLogAtMs: number | null = null;

      const wake = () => {
        Deferred.doneUnsafe(wakeDeferred, Exit.succeed(undefined));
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

          const hasOpen = recorded.some((event) => event.kind === "open");
          const hasClick = recorded.some((event) => event.kind === "click");
          const neededKinds: ("email_opened" | "link_clicked")[] = [];

          if (hasOpen) {
            neededKinds.push("email_opened");
          }

          if (hasClick) {
            neededKinds.push("link_clicked");
          }

          let activeKinds: ReadonlySet<string> | null = null;

          if (automations.value.activeTriggerKinds !== undefined) {
            activeKinds = yield* automations.value
              .activeTriggerKinds(neededKinds)
              .pipe(
                Effect.provideService(CurrentOrganization, {
                  id: organizationId,
                })
              );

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

          yield* emitTriggersForOrganization(organizationId, recorded);
        }).pipe(
          catchNonInterruptCause((cause) =>
            Effect.logError(
              "Flushing a batch of tracking events failed",
              scrubLogText(Cause.pretty(cause))
            )
          )
        );

      const drainQueue = flushLock.withPermits(1)(
        Effect.gen(function* drainBufferedBatches() {
          while (buffer.size() > 0) {
            const batch = buffer.takeBatch(batchSize);

            if (batch.length === 0) {
              break;
            }

            const byOrg = groupByOrganization(batch);

            for (const [organizationId, orgEvents] of byOrg) {
              yield* persistOrganizationBatch(organizationId, orgEvents);
            }
          }
        })
      );

      const workerLoop = Effect.gen(function* runFlusherLoop() {
        while (true) {
          const currentWake = wakeDeferred;

          yield* Deferred.await(currentWake).pipe(
            Effect.timeoutOption(flushInterval)
          );

          wakeDeferred = Deferred.makeUnsafe<undefined>();

          if (buffer.size() > 0) {
            yield* drainQueue;
          }

          if (closed && buffer.size() === 0) {
            return;
          }
        }
      });

      yield* Effect.acquireRelease(
        Effect.forkDetach(workerLoop),
        (workerFiber) =>
          Effect.gen(function* shutdownTrackingRecorder() {
            closed = true;
            wake();

            const drained = yield* Fiber.join(workerFiber).pipe(
              Effect.timeoutOption(drainTimeout)
            );

            if (Option.isNone(drained)) {
              yield* Effect.logWarning(
                "Timed out waiting for buffered tracking events to flush during shutdown"
              );
              yield* Fiber.interrupt(workerFiber);
            }
          })
      );

      const maybeLogDropped = Effect.gen(function* logBufferDrop() {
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

        yield* Effect.logWarning(
          "Tracking event buffer reached capacity; dropped oldest events",
          { dropped, maxBufferSize }
        );
      });

      const enqueue = (event: TrackingEventInput) =>
        Effect.gen(function* enqueueTrackingEvent() {
          const result = buffer.push(event);

          if (result.dropped) {
            droppedSinceLastLog += 1;
            yield* maybeLogDropped;
          }

          if (result.size >= batchSize) {
            wake();
          }
        });

      return {
        flush: drainQueue,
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

/** Production micro-batched `TrackingRecorder` layer with default bounds (250 events / 250ms, max 25,000). */
export const TrackingRecorderBatchedLive = makeTrackingRecorderBatchedLayer();
