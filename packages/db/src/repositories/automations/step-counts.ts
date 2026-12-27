import type { AutomationId, OrganizationId, StepId } from "@repo/domain";
import { sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Cause, Duration, Effect, Option, Schedule, Semaphore } from "effect";

import { compareAscii } from "../../helpers/compare-ascii.ts";

export interface StepCountDelta {
  readonly automationId: AutomationId;
  readonly enteredDelta?: number;
  readonly exitedDelta?: number;
  readonly failedDelta?: number;
  readonly organizationId: OrganizationId;
  readonly sentDelta?: number;
  readonly stepId: StepId;
  readonly versionId: string;
  readonly waitingDelta?: number;
}

export interface PendingStepCountEntry {
  readonly automationId: AutomationId;
  entered: number;
  exited: number;
  failed: number;
  readonly organizationId: OrganizationId;
  sent: number;
  readonly stepId: StepId;
  readonly versionId: string;
  waiting: number;
}

export const DEFAULT_STEP_COUNT_FLUSH_INTERVAL = Duration.millis(500);

const STEP_COUNT_SHUTDOWN_FLUSH_TIMEOUT = Duration.seconds(5);

const MAX_PENDING_STEP_COUNT_ENTRIES = 50_000;

const STEP_COUNT_FLUSH_CHUNK_SIZE = 500;

export const stepCountKeyOf = (
  organizationId: string,
  versionId: string,
  stepId: string
) => `${organizationId}\0${versionId}\0${stepId}`;

const upsertStepCount = (db: EffectPgDatabase, input: StepCountDelta) => {
  const entered = input.enteredDelta ?? 0;
  const waiting = input.waitingDelta ?? 0;
  const sent = input.sentDelta ?? 0;
  const failed = input.failedDelta ?? 0;
  const exited = input.exitedDelta ?? 0;

  return db
    .execute(sql`
      insert into automation_step_counts (
        organization_id,
        automation_id,
        version_id,
        step_id,
        entered,
        waiting,
        sent,
        failed,
        exited
      )
      values (
        ${input.organizationId},
        ${input.automationId},
        ${input.versionId},
        ${input.stepId},
        greatest(${entered}, 0),
        greatest(${waiting}, 0),
        greatest(${sent}, 0),
        greatest(${failed}, 0),
        greatest(${exited}, 0)
      )
      on conflict (organization_id, version_id, step_id) do update
        set entered = greatest(automation_step_counts.entered + ${entered}, 0),
          waiting = greatest(automation_step_counts.waiting + ${waiting}, 0),
          sent = greatest(automation_step_counts.sent + ${sent}, 0),
          failed = greatest(automation_step_counts.failed + ${failed}, 0),
          exited = greatest(automation_step_counts.exited + ${exited}, 0),
          updated_at = now()
    `)
    .pipe(Effect.orDie);
};

export const advanceRunCursor = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  runId: string,
  nextStepId: StepId | null
) => {
  if (nextStepId === null) {
    return db
      .execute(sql`
        update automation_runs
        set status = 'completed',
          current_step_id = null,
          wake_at = null,
          completed_at = now(),
          updated_at = now()
        where organization_id = ${organizationId}
          and id = ${runId}
      `)
      .pipe(Effect.orDie);
  }

  return db
    .execute(sql`
      update automation_runs
      set status = 'running',
        current_step_id = ${nextStepId},
        wake_at = null,
        updated_at = now()
      where organization_id = ${organizationId}
        and id = ${runId}
    `)
    .pipe(Effect.orDie);
};

export const makeStepCountManager = (
  db: EffectPgDatabase,
  config: {
    readonly coalesceStepCounts: boolean;
    readonly flushInterval: Duration.Duration;
  }
) =>
  Effect.gen(function* stepCountManager() {
    const { coalesceStepCounts, flushInterval } = config;
    const pendingStepCounts = new Map<string, PendingStepCountEntry>();
    const flushSemaphore = Semaphore.makeUnsafe(1);

    const addPendingEntry = (delta: StepCountDelta) => {
      const key = stepCountKeyOf(
        delta.organizationId,
        delta.versionId,
        delta.stepId
      );

      const existing = pendingStepCounts.get(key);

      if (existing === undefined) {
        pendingStepCounts.set(key, {
          automationId: delta.automationId,
          entered: delta.enteredDelta ?? 0,
          exited: delta.exitedDelta ?? 0,
          failed: delta.failedDelta ?? 0,
          organizationId: delta.organizationId,
          sent: delta.sentDelta ?? 0,
          stepId: delta.stepId,
          versionId: delta.versionId,
          waiting: delta.waitingDelta ?? 0,
        });

        return;
      }

      existing.entered += delta.enteredDelta ?? 0;
      existing.waiting += delta.waitingDelta ?? 0;
      existing.sent += delta.sentDelta ?? 0;
      existing.failed += delta.failedDelta ?? 0;
      existing.exited += delta.exitedDelta ?? 0;
    };

    const requeueStepCountChunk = (chunk: readonly PendingStepCountEntry[]) => {
      let dropped = 0;

      for (const entry of chunk) {
        const key = stepCountKeyOf(
          entry.organizationId,
          entry.versionId,
          entry.stepId
        );

        const existing = pendingStepCounts.get(key);

        if (existing !== undefined) {
          existing.entered += entry.entered;
          existing.waiting += entry.waiting;
          existing.sent += entry.sent;
          existing.failed += entry.failed;
          existing.exited += entry.exited;
        } else if (pendingStepCounts.size < MAX_PENDING_STEP_COUNT_ENTRIES) {
          pendingStepCounts.set(key, { ...entry });
        } else {
          dropped += 1;
        }
      }

      return dropped;
    };

    const flushPendingStepCounts = flushSemaphore.withPermits(1)(
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* flushStepCounts() {
          const batch = [...pendingStepCounts.values()].toSorted((a, b) => {
            const orgCmp = compareAscii(a.organizationId, b.organizationId);

            if (orgCmp !== 0) {
              return orgCmp;
            }

            const verCmp = compareAscii(a.versionId, b.versionId);

            if (verCmp !== 0) {
              return verCmp;
            }

            return compareAscii(a.stepId, b.stepId);
          });

          pendingStepCounts.clear();

          if (batch.length === 0) {
            return;
          }

          const flushState = {
            currentChunkRequeued: false,
            nextOffset: 0,
          };

          yield* restore(
            Effect.gen(function* flushStepCountChunks() {
              for (
                ;
                flushState.nextOffset < batch.length;
                flushState.nextOffset += STEP_COUNT_FLUSH_CHUNK_SIZE
              ) {
                flushState.currentChunkRequeued = false;

                const chunk = batch.slice(
                  flushState.nextOffset,
                  flushState.nextOffset + STEP_COUNT_FLUSH_CHUNK_SIZE
                );

                const payload = JSON.stringify(
                  chunk.map((entry) => ({
                    automation_id: entry.automationId,
                    entered: entry.entered,
                    exited: entry.exited,
                    failed: entry.failed,
                    organization_id: entry.organizationId,
                    sent: entry.sent,
                    step_id: entry.stepId,
                    version_id: entry.versionId,
                    waiting: entry.waiting,
                  }))
                );

                yield* db
                  .transaction(() =>
                    Effect.gen(function* flushStepCountsChunkTx() {
                      yield* db
                        .execute(sql`
                          insert into automation_step_counts (
                            organization_id,
                            automation_id,
                            version_id,
                            step_id,
                            entered,
                            waiting,
                            sent,
                            failed,
                            exited,
                            updated_at
                          )
                          select
                            x.organization_id,
                            x.automation_id,
                            x.version_id,
                            x.step_id,
                            0,
                            0,
                            0,
                            0,
                            0,
                            now()
                          from jsonb_to_recordset(${payload}::jsonb) as x(
                            organization_id text,
                            automation_id text,
                            version_id text,
                            step_id text,
                            entered int,
                            waiting int,
                            sent int,
                            failed int,
                            exited int
                          )
                          inner join automation_versions av
                            on av.organization_id = x.organization_id
                            and av.id = x.version_id
                            and av.automation_id = x.automation_id
                          order by x.organization_id asc, x.version_id asc, x.step_id asc
                          on conflict (organization_id, version_id, step_id) do nothing
                        `)
                        .pipe(Effect.orDie);

                      yield* db
                        .execute(sql`
                          update automation_step_counts as sc
                          set entered = greatest(sc.entered + b.entered, 0),
                            waiting = greatest(sc.waiting + b.waiting, 0),
                            sent = greatest(sc.sent + b.sent, 0),
                            failed = greatest(sc.failed + b.failed, 0),
                            exited = greatest(sc.exited + b.exited, 0),
                            updated_at = now()
                          from (
                            select
                              x.organization_id,
                              x.version_id,
                              x.step_id,
                              x.entered,
                              x.waiting,
                              x.sent,
                              x.failed,
                              x.exited
                            from jsonb_to_recordset(${payload}::jsonb) as x(
                              organization_id text,
                              automation_id text,
                              version_id text,
                              step_id text,
                              entered int,
                              waiting int,
                              sent int,
                              failed int,
                              exited int
                            )
                            order by x.organization_id asc, x.version_id asc, x.step_id asc
                          ) as b
                          where sc.organization_id = b.organization_id
                            and sc.version_id = b.version_id
                            and sc.step_id = b.step_id
                        `)
                        .pipe(Effect.orDie);
                    })
                  )
                  .pipe(
                    Effect.orDie,
                    Effect.catchCause((cause) =>
                      Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause)
                        : Effect.uninterruptible(
                            Effect.sync(() => {
                              const dropped = requeueStepCountChunk(chunk);
                              flushState.currentChunkRequeued = true;

                              return dropped;
                            })
                          ).pipe(
                            Effect.flatMap((dropped) =>
                              dropped > 0
                                ? Effect.logWarning(
                                    "Failed to flush coalesced automation_step_counts updates; dropped entries at buffer capacity",
                                    { droppedCount: dropped }
                                  )
                                : Effect.logWarning(
                                    "Failed to flush coalesced automation_step_counts updates"
                                  )
                            )
                          )
                    )
                  );
              }
            })
          ).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() =>
                requeueStepCountChunk(
                  batch.slice(
                    flushState.currentChunkRequeued
                      ? flushState.nextOffset + STEP_COUNT_FLUSH_CHUNK_SIZE
                      : flushState.nextOffset
                  )
                )
              ).pipe(
                Effect.flatMap((dropped) =>
                  dropped > 0
                    ? Effect.logWarning(
                        "Dropped automation_step_counts entries while requeuing on interruption at buffer capacity",
                        { droppedCount: dropped }
                      )
                    : Effect.void
                )
              )
            )
          );
        })
      )
    );

    const enqueueCommittedStepCounts = (deltas: readonly StepCountDelta[]) =>
      Effect.gen(function* recordCommittedDeltas() {
        if (deltas.length === 0) {
          return;
        }

        let needsImmediateFlush = false;

        for (const delta of deltas) {
          const key = stepCountKeyOf(
            delta.organizationId,
            delta.versionId,
            delta.stepId
          );

          if (
            !pendingStepCounts.has(key) &&
            pendingStepCounts.size >= MAX_PENDING_STEP_COUNT_ENTRIES
          ) {
            needsImmediateFlush = true;
          }
        }

        if (needsImmediateFlush) {
          yield* flushPendingStepCounts;
        }

        for (const delta of deltas) {
          addPendingEntry(delta);
        }
      });

    const applyStepCountDelta = (
      delta: StepCountDelta,
      committedDeltas: StepCountDelta[]
    ) => {
      if (coalesceStepCounts) {
        committedDeltas.push(delta);

        return Effect.void;
      }

      return upsertStepCount(db, delta);
    };

    const withCommittedStepCounts = <A, E, R>(
      run: (committedDeltas: StepCountDelta[]) => Effect.Effect<A, E, R>
    ) =>
      Effect.gen(function* runWithStepCounts() {
        const committedDeltas: StepCountDelta[] = [];
        const result = yield* run(committedDeltas);

        if (committedDeltas.length > 0) {
          yield* enqueueCommittedStepCounts(committedDeltas);
        }

        return result;
      });

    if (coalesceStepCounts) {
      // WARNING: register the shutdown drain before forkScoped so LIFO scope close interrupts the periodic loop first (waiting for any in-flight flush to unwind) and then drains remaining deltas within STEP_COUNT_SHUTDOWN_FLUSH_TIMEOUT.
      yield* Effect.addFinalizer(() =>
        flushPendingStepCounts.pipe(
          Effect.timeoutOption(STEP_COUNT_SHUTDOWN_FLUSH_TIMEOUT),
          Effect.flatMap((completed) =>
            Option.isNone(completed)
              ? Effect.logWarning(
                  "Timed out flushing coalesced automation_step_counts updates during shutdown"
                )
              : Effect.void
          )
        )
      );

      yield* Effect.forkScoped(
        Effect.sleep(flushInterval).pipe(
          Effect.andThen(
            Effect.repeat(
              flushPendingStepCounts,
              Schedule.spaced(flushInterval)
            )
          )
        )
      );
    }

    return {
      applyStepCountDelta,
      flushPendingStepCounts,
      pendingStepCounts,
      withCommittedStepCounts,
    };
  });
