import { createHash, randomInt } from "node:crypto";

import { currentOrganizationId } from "@repo/core";
import type {
  AutomationDeliveryInteractionSignal,
  Automations,
  CredentialCipher,
  EnterWaitForEventResult,
  EventRecordedAutomationTriggerSignal,
  ListStepOutcome,
  WokenAutomationRun,
} from "@repo/core";
import type {
  AutomationGoal,
  EventPropertiesRecord,
  OrganizationId,
  StepId,
} from "@repo/domain";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  canonicalizeTrackedClickUrl,
  matchesTrackedTriggerUrl,
  newAutomationDeliveryId,
  newSubscriptionId,
  StepIdSchema,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Option } from "effect";
import type { SecureRandom } from "effect/crypto";

import {
  computeSuppressionEmailHash,
  getOrganizationSuppressionHashKeyIfPresent,
} from "../../helpers/suppression-hash.ts";
import { suppressionReasonRankSql } from "../../helpers/suppression-rules.ts";
import {
  automationRunSteps,
  automationRunWaits,
  contactConsentEvents,
  contacts,
  lists,
  subscriptions,
  suppressions,
} from "../../schema.ts";
import {
  compareScalar,
  decodeAutomationGoal,
  decodeEventPropertyFilter,
  encodeEventPropertyFilterJson,
} from "./shared.ts";
import type { StepCountDelta } from "./step-counts.ts";
import { advanceRunCursor } from "./step-counts.ts";

const hashTrackedUrl = (url: string) =>
  createHash("sha256").update(url, "utf-8").digest("hex");

const matchesEventPropertyFilter = (
  filter: {
    readonly operator: Parameters<typeof compareScalar>[1];
    readonly propertyKey: string;
    readonly value: string | number | boolean | null;
  } | null,
  properties: EventPropertiesRecord
) => {
  if (filter === null) {
    return true;
  }

  const actual = Object.hasOwn(properties, filter.propertyKey)
    ? properties[filter.propertyKey]
    : undefined;

  return compareScalar(actual, filter.operator, filter.value);
};

const matchingGoalCondition = (
  goal: AutomationGoal,
  eventName: string,
  eventProperties: EventPropertiesRecord
) => {
  for (const condition of goal.conditions) {
    if (
      condition.kind === "event_recorded" &&
      condition.eventName === eventName &&
      matchesEventPropertyFilter(condition.propertyFilter, eventProperties)
    ) {
      return condition;
    }
  }

  return null;
};

export const isDeliveryWaitAlreadyMatched = (
  condition:
    | { readonly kind: "clicked_step"; readonly url: string | null }
    | { readonly excludeMachineOpens: boolean; readonly kind: "opened_step" },
  delivery: {
    readonly human_clicked_at: Date | null;
    readonly human_clicked_url_hashes: readonly string[];
    readonly human_opened_at: Date | null;
    readonly opened_at: Date | null;
  }
) => {
  if (condition.kind === "clicked_step") {
    if (condition.url === null) {
      return delivery.human_clicked_at !== null;
    }

    const rawHash = hashTrackedUrl(condition.url);

    if (delivery.human_clicked_url_hashes.includes(rawHash)) {
      return true;
    }

    const canonical = canonicalizeTrackedClickUrl(condition.url);

    return (
      canonical !== null &&
      canonical !== condition.url &&
      delivery.human_clicked_url_hashes.includes(hashTrackedUrl(canonical))
    );
  }

  return condition.excludeMachineOpens
    ? delivery.human_opened_at !== null
    : delivery.opened_at !== null;
};

export const deliveryMatchedDetail = (
  kind: "clicked_step" | "opened_step",
  url: string | null
) => {
  if (kind === "opened_step") {
    return "Matched: referenced email was opened.";
  }

  return url === null
    ? "Matched: verified human click on referenced email."
    : `Matched: verified human click on ${url}.`;
};

interface ListStepExecutionResult {
  readonly changed: boolean;
  readonly detail: string | null;
  readonly pendingConfirmation: boolean;
  readonly stepStatus: "completed" | "skipped";
}

const drawUnbiasedPercentile = () => Effect.sync(() => randomInt(0, 100));

export const makeV2StepMethods = (deps: {
  readonly applyStepCountDelta: (
    delta: StepCountDelta,
    committedDeltas: StepCountDelta[]
  ) => Effect.Effect<void>;
  readonly cipher: CredentialCipher["Service"];
  readonly db: EffectPgDatabase;
  readonly withCommittedStepCounts: <A, E, R>(
    run: (committedDeltas: StepCountDelta[]) => Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, R>;
  readonly withRandom: <A, E, R>(
    effect: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, Exclude<R, SecureRandom.SecureRandom>>;
}) => {
  const {
    applyStepCountDelta,
    cipher,
    db,
    withCommittedStepCounts,
    withRandom,
  } = deps;

  return {
    exitRunsMatchingGoalBatch: (
      signals: readonly EventRecordedAutomationTriggerSignal[]
    ) =>
      Effect.gen(function* exitGoalRunsBatch() {
        if (signals.length === 0) {
          return 0;
        }

        const organization = yield* currentOrganizationId;

        const contactIds = [
          ...new Set(signals.map((signal) => signal.contactId)),
        ].toSorted();

        const signalsByContact = new Map<
          string,
          EventRecordedAutomationTriggerSignal[]
        >();

        for (const signal of signals) {
          const list = signalsByContact.get(signal.contactId);

          if (list === undefined) {
            signalsByContact.set(signal.contactId, [signal]);
          } else {
            list.push(signal);
          }
        }

        const { rows: candidateRows } = yield* db
          .execute<{
            readonly automation_id: string;
            readonly contact_id: string;
            readonly goal: unknown;
            readonly run_id: string;
            readonly version_id: string;
          }>(sql`
            select
              ar.id as run_id,
              ar.contact_id,
              ar.automation_id,
              ar.version_id,
              av.goal
            from automation_runs ar
            join automations a
              on a.organization_id = ar.organization_id
              and a.id = ar.automation_id
            join automation_versions av
              on av.organization_id = ar.organization_id
              and av.id = ar.version_id
            where ar.organization_id = ${organization}
              and ar.contact_id = any(${sql.param(contactIds)}::text[])
              and ar.status in ('running', 'waiting')
              and a.status = 'active'
              and av.goal is not null
            order by ar.id asc
          `)
          .pipe(Effect.orDie);

        if (candidateRows.length === 0) {
          return 0;
        }

        const matchedRunIds: {
          readonly automationId: string;
          readonly detail: string;
          readonly runId: string;
          readonly versionId: string;
        }[] = [];

        for (const row of candidateRows) {
          const contactSignals = signalsByContact.get(row.contact_id);

          if (contactSignals === undefined) {
            continue;
          }

          const decodedGoal = yield* decodeAutomationGoal(row.goal).pipe(
            Effect.orElseSucceed(() => null)
          );

          if (decodedGoal === null) {
            continue;
          }

          for (const signal of contactSignals) {
            const matched = matchingGoalCondition(
              decodedGoal,
              signal.eventName,
              signal.eventProperties
            );

            if (matched !== null) {
              matchedRunIds.push({
                automationId: row.automation_id,
                detail: `Goal met: event "${matched.eventName}"`,
                runId: row.run_id,
                versionId: row.version_id,
              });
              break;
            }
          }
        }

        if (matchedRunIds.length === 0) {
          return 0;
        }

        return yield* withCommittedStepCounts((committedDeltas) =>
          db
            .transaction(() =>
              Effect.gen(function* exitGoalRunsBatchTx() {
                let exitedCount = 0;

                for (const candidate of matchedRunIds) {
                  const { rows: lockedRows } = yield* db
                    .execute<{
                      readonly automation_status: string;
                      readonly current_step_id: string | null;
                      readonly had_finished_step: boolean;
                      readonly status: string;
                      readonly wake_at: Date | null;
                    }>(sql`
                      select
                        ar.status,
                        ar.current_step_id,
                        ar.wake_at,
                        a.status as automation_status,
                        exists (
                          select 1
                          from automation_run_steps ars
                          where ars.organization_id = ar.organization_id
                            and ars.run_id = ar.id
                            and ars.step_id = ar.current_step_id
                            and ars.status in ('completed', 'skipped', 'failed')
                        ) as had_finished_step
                      from automation_runs ar
                      join automations a
                        on a.organization_id = ar.organization_id
                        and a.id = ar.automation_id
                      where ar.organization_id = ${organization}
                        and ar.id = ${candidate.runId}
                      for update of ar
                    `)
                    .pipe(Effect.orDie);

                  const [locked] = lockedRows;

                  if (
                    locked === undefined ||
                    locked.automation_status !== "active" ||
                    (locked.status !== "running" && locked.status !== "waiting")
                  ) {
                    continue;
                  }

                  yield* db
                    .delete(automationRunWaits)
                    .where(
                      and(
                        eq(automationRunWaits.organizationId, organization),
                        eq(automationRunWaits.runId, candidate.runId)
                      )
                    )
                    .pipe(Effect.orDie);

                  const hadWake =
                    locked.status === "waiting" || locked.wake_at !== null;

                  if (hadWake && locked.current_step_id !== null) {
                    yield* db
                      .execute(sql`
                        update automation_run_steps
                        set status = 'skipped',
                          detail = ${candidate.detail},
                          executed_at = now()
                        where organization_id = ${organization}
                          and run_id = ${candidate.runId}
                          and step_id = ${locked.current_step_id}
                          and status = 'waiting'
                      `)
                      .pipe(Effect.orDie);
                  }

                  yield* db
                    .execute(sql`
                      update automation_runs
                      set status = 'exited',
                        exit_reason = 'goal_met',
                        exit_detail = ${candidate.detail},
                        current_step_id = null,
                        wake_at = null,
                        completed_at = now(),
                        updated_at = now()
                      where organization_id = ${organization}
                        and id = ${candidate.runId}
                    `)
                    .pipe(Effect.orDie);

                  if (locked.current_step_id !== null) {
                    yield* applyStepCountDelta(
                      {
                        automationId: AutomationIdSchema.make(
                          candidate.automationId
                        ),
                        enteredDelta:
                          !hadWake && !locked.had_finished_step ? 1 : 0,
                        exitedDelta: 1,
                        organizationId: organization,
                        stepId: StepIdSchema.make(locked.current_step_id),
                        versionId: candidate.versionId,
                        waitingDelta: hadWake ? -1 : 0,
                      },
                      committedDeltas
                    );
                  }

                  exitedCount += 1;
                }

                return exitedCount;
              })
            )
            .pipe(Effect.orDie)
        );
      }),

    exitRunsMatchingGoal: (signal) =>
      Effect.gen(function* exitGoalRuns() {
        const organization = yield* currentOrganizationId;

        const { rows: candidateRows } = yield* db
          .execute<{
            readonly automation_id: string;
            readonly goal: unknown;
            readonly run_id: string;
            readonly version_id: string;
          }>(sql`
            select
              ar.id as run_id,
              ar.automation_id,
              ar.version_id,
              av.goal
            from automation_runs ar
            join automations a
              on a.organization_id = ar.organization_id
              and a.id = ar.automation_id
            join automation_versions av
              on av.organization_id = ar.organization_id
              and av.id = ar.version_id
            where ar.organization_id = ${organization}
              and ar.contact_id = ${signal.contactId}
              and ar.status in ('running', 'waiting')
              and a.status = 'active'
              and av.goal is not null
            order by ar.id asc
          `)
          .pipe(Effect.orDie);

        if (candidateRows.length === 0) {
          return 0;
        }

        const matchedRunIds: {
          readonly automationId: string;
          readonly detail: string;
          readonly runId: string;
          readonly versionId: string;
        }[] = [];

        for (const row of candidateRows) {
          const decodedGoal = yield* decodeAutomationGoal(row.goal).pipe(
            Effect.orElseSucceed(() => null)
          );

          if (decodedGoal === null) {
            continue;
          }

          const matched = matchingGoalCondition(
            decodedGoal,
            signal.eventName,
            signal.eventProperties
          );

          if (matched !== null) {
            matchedRunIds.push({
              automationId: row.automation_id,
              detail: `Goal met: event "${matched.eventName}"`,
              runId: row.run_id,
              versionId: row.version_id,
            });
          }
        }

        if (matchedRunIds.length === 0) {
          return 0;
        }

        return yield* withCommittedStepCounts((committedDeltas) =>
          db
            .transaction(() =>
              Effect.gen(function* exitGoalRunsTx() {
                let exitedCount = 0;

                for (const candidate of matchedRunIds) {
                  const { rows: lockedRows } = yield* db
                    .execute<{
                      readonly automation_status: string;
                      readonly current_step_id: string | null;
                      readonly had_finished_step: boolean;
                      readonly status: string;
                      readonly wake_at: Date | null;
                    }>(sql`
                      select
                        ar.status,
                        ar.current_step_id,
                        ar.wake_at,
                        a.status as automation_status,
                        exists (
                          select 1
                          from automation_run_steps ars
                          where ars.organization_id = ar.organization_id
                            and ars.run_id = ar.id
                            and ars.step_id = ar.current_step_id
                            and ars.status in ('completed', 'skipped', 'failed')
                        ) as had_finished_step
                      from automation_runs ar
                      join automations a
                        on a.organization_id = ar.organization_id
                        and a.id = ar.automation_id
                      where ar.organization_id = ${organization}
                        and ar.id = ${candidate.runId}
                      for update of ar
                    `)
                    .pipe(Effect.orDie);

                  const [locked] = lockedRows;

                  if (
                    locked === undefined ||
                    locked.automation_status !== "active" ||
                    (locked.status !== "running" && locked.status !== "waiting")
                  ) {
                    continue;
                  }

                  yield* db
                    .delete(automationRunWaits)
                    .where(
                      and(
                        eq(automationRunWaits.organizationId, organization),
                        eq(automationRunWaits.runId, candidate.runId)
                      )
                    )
                    .pipe(Effect.orDie);

                  const hadWake =
                    locked.status === "waiting" || locked.wake_at !== null;

                  if (hadWake && locked.current_step_id !== null) {
                    yield* db
                      .execute(sql`
                        update automation_run_steps
                        set status = 'skipped',
                          detail = ${candidate.detail},
                          executed_at = now()
                        where organization_id = ${organization}
                          and run_id = ${candidate.runId}
                          and step_id = ${locked.current_step_id}
                          and status = 'waiting'
                      `)
                      .pipe(Effect.orDie);
                  }

                  yield* db
                    .execute(sql`
                      update automation_runs
                      set status = 'exited',
                        exit_reason = 'goal_met',
                        exit_detail = ${candidate.detail},
                        current_step_id = null,
                        wake_at = null,
                        completed_at = now(),
                        updated_at = now()
                      where organization_id = ${organization}
                        and id = ${candidate.runId}
                    `)
                    .pipe(Effect.orDie);

                  if (locked.current_step_id !== null) {
                    yield* applyStepCountDelta(
                      {
                        automationId: AutomationIdSchema.make(
                          candidate.automationId
                        ),
                        enteredDelta:
                          !hadWake && !locked.had_finished_step ? 1 : 0,
                        exitedDelta: 1,
                        organizationId: organization,
                        stepId: StepIdSchema.make(locked.current_step_id),
                        versionId: candidate.versionId,
                        waitingDelta: hadWake ? -1 : 0,
                      },
                      committedDeltas
                    );
                  }

                  exitedCount += 1;
                }

                return exitedCount;
              })
            )
            .pipe(Effect.orDie)
        );
      }),

    enterWaitForEventStep: (input, onSchedule) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* enterWaitForEventTx() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock Contact FOR KEY SHARE before automation_runs FOR UPDATE (matching ContactsLive.remove and recordSendStepSent) so inserting into automation_run_waits cannot AB-BA deadlock or hit an unhandled FK error when the Contact is deleted concurrently.
              const { rows: contactRows } = yield* db
                .execute<{ readonly id: string }>(sql`
                  select id
                  from contacts
                  where organization_id = ${organization}
                    and id = ${input.contactId}
                  for key share
                `)
                .pipe(Effect.orDie);

              if (contactRows.length === 0) {
                return { _tag: "noop" } satisfies EnterWaitForEventResult;
              }

              const { rows } = yield* db
                .execute<{
                  readonly current_step_id: string | null;
                  readonly status: string;
                }>(sql`
                  select status, current_step_id
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                .pipe(Effect.orDie);

              const [run] = rows;

              if (
                run === undefined ||
                run.status !== "running" ||
                run.current_step_id !== input.stepId
              ) {
                return { _tag: "noop" } satisfies EnterWaitForEventResult;
              }

              const [existingStep] = yield* db
                .select({ stepId: automationRunSteps.stepId })
                .from(automationRunSteps)
                .where(
                  and(
                    eq(automationRunSteps.runId, input.runId),
                    eq(automationRunSteps.stepId, input.stepId)
                  )
                )
                .pipe(Effect.orDie);

              if (existingStep !== undefined) {
                return { _tag: "noop" } satisfies EnterWaitForEventResult;
              }

              let resolvedDeliveryId: string | null = null;
              let targetStepId: StepId | null = null;
              let urlFilter: string | null = null;
              let excludeMachineOpens = true;
              let eventName: string | null = null;

              let encodedPropertyFilter: Effect.Success<
                ReturnType<typeof encodeEventPropertyFilterJson>
              > | null = null;

              if (
                input.condition.kind === "clicked_step" ||
                input.condition.kind === "opened_step"
              ) {
                targetStepId = input.condition.stepId;

                // WARNING: lock the delivery row FOR NO KEY UPDATE after contacts (FOR KEY SHARE) and automation_runs (FOR UPDATE) to serialize against concurrent tracking updates (closing the lost-wakeup window) and delivery_id backfill without lock upgrades.
                const { rows: deliveryRows } = yield* db
                  .execute<{
                    readonly delivery_id: string | null;
                    readonly human_clicked_at: Date | null;
                    readonly human_clicked_url_hashes: readonly string[];
                    readonly human_opened_at: Date | null;
                    readonly opened_at: Date | null;
                  }>(sql`
                    select
                      delivery_id,
                      opened_at,
                      human_opened_at,
                      human_clicked_at,
                      human_clicked_url_hashes
                    from automation_deliveries
                    where organization_id = ${organization}
                      and run_id = ${input.runId}
                      and step_id = ${input.condition.stepId}
                      and contact_id = ${input.contactId}
                    limit 1
                    for no key update
                  `)
                  .pipe(Effect.orDie);

                const [delivery] = deliveryRows;

                if (delivery === undefined) {
                  yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail: "Referenced email was not sent in this run.",
                      organizationId: organization,
                      runId: input.runId,
                      status: "skipped",
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: input.automationId,
                      enteredDelta: 1,
                      organizationId: organization,
                      stepId: input.stepId,
                      versionId: input.versionId,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    input.runId,
                    input.timeoutStepId
                  );

                  return {
                    _tag: "missing_delivery",
                    nextStepId: input.timeoutStepId,
                  } satisfies EnterWaitForEventResult;
                }

                const alreadyMatched = isDeliveryWaitAlreadyMatched(
                  input.condition,
                  delivery
                );

                if (alreadyMatched) {
                  const detail = deliveryMatchedDetail(
                    input.condition.kind,
                    input.condition.kind === "clicked_step"
                      ? input.condition.url
                      : null
                  );

                  yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail,
                      organizationId: organization,
                      runId: input.runId,
                      status: "completed",
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: input.automationId,
                      enteredDelta: 1,
                      organizationId: organization,
                      stepId: input.stepId,
                      versionId: input.versionId,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    input.runId,
                    input.matchedStepId
                  );

                  return {
                    _tag: "matched",
                    nextStepId: input.matchedStepId,
                  } satisfies EnterWaitForEventResult;
                }

                if (delivery.delivery_id === null) {
                  const backfilled = yield* withRandom(newAutomationDeliveryId);

                  yield* db
                    .execute(sql`
                      update automation_deliveries
                      set delivery_id = ${backfilled}
                      where organization_id = ${organization}
                        and run_id = ${input.runId}
                        and step_id = ${input.condition.stepId}
                        and delivery_id is null
                    `)
                    .pipe(Effect.orDie);

                  resolvedDeliveryId = backfilled;
                } else {
                  resolvedDeliveryId = delivery.delivery_id;
                }

                if (input.condition.kind === "clicked_step") {
                  urlFilter = input.condition.url;
                } else {
                  ({ excludeMachineOpens } = input.condition);
                }
              } else {
                ({ eventName } = input.condition);
                encodedPropertyFilter =
                  input.condition.propertyFilter === null
                    ? null
                    : yield* encodeEventPropertyFilterJson(
                        input.condition.propertyFilter
                      ).pipe(Effect.orDie);
              }

              const insertedStep = yield* db
                .insert(automationRunSteps)
                .values({
                  detail: null,
                  organizationId: organization,
                  runId: input.runId,
                  status: "waiting",
                  stepId: input.stepId,
                })
                .onConflictDoNothing({
                  target: [automationRunSteps.runId, automationRunSteps.stepId],
                })
                .returning({ stepId: automationRunSteps.stepId })
                .pipe(Effect.orDie);

              if (insertedStep.length === 0) {
                return { _tag: "noop" } satisfies EnterWaitForEventResult;
              }

              yield* db
                .insert(automationRunWaits)
                .values({
                  automationId: input.automationId,
                  conditionKind: input.condition.kind,
                  contactId: input.contactId,
                  deliveryId: resolvedDeliveryId,
                  eventName,
                  excludeMachineOpens,
                  matchedStepId: input.matchedStepId,
                  organizationId: organization,
                  propertyFilter: encodedPropertyFilter,
                  runId: input.runId,
                  stepId: input.stepId,
                  targetStepId,
                  timeoutAt: DateTime.toDateUtc(input.timeoutAt),
                  timeoutStepId: input.timeoutStepId,
                  url: urlFilter,
                  versionId: input.versionId,
                })
                .onConflictDoUpdate({
                  set: {
                    conditionKind: input.condition.kind,
                    deliveryId: resolvedDeliveryId,
                    eventName,
                    excludeMachineOpens,
                    matchedStepId: input.matchedStepId,
                    propertyFilter: encodedPropertyFilter,
                    stepId: input.stepId,
                    targetStepId,
                    timeoutAt: DateTime.toDateUtc(input.timeoutAt),
                    timeoutStepId: input.timeoutStepId,
                    url: urlFilter,
                  },
                  target: automationRunWaits.runId,
                })
                .pipe(Effect.orDie);

              yield* db
                .execute(sql`
                  update automation_runs
                  set status = 'waiting',
                    wake_at = ${DateTime.formatIso(input.timeoutAt)},
                    updated_at = now()
                  where organization_id = ${organization}
                    and id = ${input.runId}
                `)
                .pipe(Effect.orDie);

              yield* applyStepCountDelta(
                {
                  automationId: input.automationId,
                  enteredDelta: 1,
                  organizationId: organization,
                  stepId: input.stepId,
                  versionId: input.versionId,
                  waitingDelta: 1,
                },
                committedDeltas
              );

              yield* onSchedule();

              return { _tag: "waiting" } satisfies EnterWaitForEventResult;
            })
          )
          .pipe(Effect.orDie)
      ),

    completeWaitForEventTimeout: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* completeWaitTimeoutTx() {
              const organization = yield* currentOrganizationId;

              const { rows } = yield* db
                .execute<{
                  readonly automation_id: string;
                  readonly current_step_id: string | null;
                  readonly status: string;
                  readonly wake_at: Date | null;
                }>(sql`
                  select automation_id, status, current_step_id, wake_at
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                .pipe(Effect.orDie);

              const [run] = rows;

              if (
                run === undefined ||
                run.status !== "waiting" ||
                run.current_step_id !== input.stepId
              ) {
                return false;
              }

              if (
                input.expectedWakeAt !== null &&
                run.wake_at !== null &&
                DateTime.toEpochMillis(DateTime.fromDateUnsafe(run.wake_at)) !==
                  DateTime.toEpochMillis(input.expectedWakeAt)
              ) {
                return false;
              }

              const deleted = yield* db
                .delete(automationRunWaits)
                .where(
                  and(
                    eq(automationRunWaits.organizationId, organization),
                    eq(automationRunWaits.runId, input.runId),
                    eq(automationRunWaits.stepId, input.stepId)
                  )
                )
                .returning({ stepId: automationRunWaits.stepId })
                .pipe(Effect.orDie);

              if (deleted.length === 0) {
                return false;
              }

              yield* db
                .execute(sql`
                  update automation_run_steps
                  set status = 'completed',
                    detail = 'Timed out',
                    executed_at = now()
                  where organization_id = ${organization}
                    and run_id = ${input.runId}
                    and step_id = ${input.stepId}
                `)
                .pipe(Effect.orDie);

              yield* applyStepCountDelta(
                {
                  automationId: AutomationIdSchema.make(run.automation_id),
                  organizationId: organization,
                  stepId: input.stepId,
                  versionId: input.versionId,
                  waitingDelta: -1,
                },
                committedDeltas
              );

              yield* advanceRunCursor(
                db,
                organization,
                input.runId,
                input.timeoutStepId
              );

              return true;
            })
          )
          .pipe(Effect.orDie)
      ),

    wakeWaitingRunsForEventBatch: (
      signals: readonly EventRecordedAutomationTriggerSignal[],
      onWoken: (runs: readonly WokenAutomationRun[]) => Effect.Effect<void>
    ) =>
      Effect.gen(function* wakeEventWaitsBatch() {
        if (signals.length === 0) {
          return 0;
        }

        const organization = yield* currentOrganizationId;

        const contactIds = [
          ...new Set(signals.map((signal) => signal.contactId)),
        ].toSorted();

        const eventNames = [
          ...new Set(signals.map((signal) => signal.eventName)),
        ].toSorted();

        const signalsByKey = new Map<
          string,
          EventRecordedAutomationTriggerSignal[]
        >();

        for (const signal of signals) {
          const key = `${signal.contactId}:${signal.eventName}`;
          const list = signalsByKey.get(key);

          if (list === undefined) {
            signalsByKey.set(key, [signal]);
          } else {
            list.push(signal);
          }
        }

        const { rows: candidateRows } = yield* db
          .execute<{
            readonly automation_id: string;
            readonly contact_id: string;
            readonly event_name: string;
            readonly matched_step_id: string | null;
            readonly property_filter: unknown;
            readonly run_id: string;
            readonly step_id: string;
            readonly version_id: string;
          }>(sql`
            select
              arw.run_id,
              arw.contact_id,
              arw.event_name,
              arw.automation_id,
              arw.version_id,
              arw.step_id,
              arw.matched_step_id,
              arw.property_filter
            from automation_run_waits arw
            join automation_runs ar
              on ar.organization_id = arw.organization_id
              and ar.id = arw.run_id
            join automations a
              on a.organization_id = arw.organization_id
              and a.id = arw.automation_id
            where arw.organization_id = ${organization}
              and arw.contact_id = any(${sql.param(contactIds)}::text[])
              and arw.condition_kind = 'event_recorded'
              and arw.event_name = any(${sql.param(eventNames)}::text[])
              and ar.status = 'waiting'
              and a.status = 'active'
            order by arw.run_id asc
          `)
          .pipe(Effect.orDie);

        if (candidateRows.length === 0) {
          return 0;
        }

        const matchedCandidates: {
          readonly automationId: string;
          readonly eventName: string;
          readonly matchedStepId: StepId | null;
          readonly runId: string;
          readonly stepId: StepId;
          readonly versionId: string;
        }[] = [];

        for (const row of candidateRows) {
          const matchingSignals = signalsByKey.get(
            `${row.contact_id}:${row.event_name}`
          );

          if (matchingSignals === undefined) {
            continue;
          }

          let decodedFilter: Effect.Success<
            ReturnType<typeof decodeEventPropertyFilter>
          > | null = null;

          if (
            row.property_filter !== null &&
            row.property_filter !== undefined
          ) {
            const parsedFilter = yield* decodeEventPropertyFilter(
              row.property_filter
            ).pipe(Effect.option);

            if (Option.isNone(parsedFilter)) {
              continue;
            }

            decodedFilter = parsedFilter.value;
          }

          for (const signal of matchingSignals) {
            if (
              matchesEventPropertyFilter(decodedFilter, signal.eventProperties)
            ) {
              matchedCandidates.push({
                automationId: row.automation_id,
                eventName: signal.eventName,
                matchedStepId:
                  row.matched_step_id === null
                    ? null
                    : StepIdSchema.make(row.matched_step_id),
                runId: row.run_id,
                stepId: StepIdSchema.make(row.step_id),
                versionId: row.version_id,
              });
              break;
            }
          }
        }

        if (matchedCandidates.length === 0) {
          return 0;
        }

        return yield* withCommittedStepCounts((committedDeltas) =>
          db
            .transaction(() =>
              Effect.gen(function* wakeEventWaitsBatchTx() {
                const woken: WokenAutomationRun[] = [];
                let wokenCount = 0;

                for (const candidate of matchedCandidates) {
                  const { rows: lockedRows } = yield* db
                    .execute<{
                      readonly automation_status: string;
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                      select
                        ar.status,
                        ar.current_step_id,
                        a.status as automation_status
                      from automation_runs ar
                      join automations a
                        on a.organization_id = ar.organization_id
                        and a.id = ar.automation_id
                      where ar.organization_id = ${organization}
                        and ar.id = ${candidate.runId}
                      for update of ar
                    `)
                    .pipe(Effect.orDie);

                  const [locked] = lockedRows;

                  if (
                    locked === undefined ||
                    locked.automation_status !== "active" ||
                    locked.status !== "waiting" ||
                    locked.current_step_id !== candidate.stepId
                  ) {
                    continue;
                  }

                  const deleted = yield* db
                    .delete(automationRunWaits)
                    .where(
                      and(
                        eq(automationRunWaits.organizationId, organization),
                        eq(automationRunWaits.runId, candidate.runId),
                        eq(automationRunWaits.stepId, candidate.stepId)
                      )
                    )
                    .returning({ stepId: automationRunWaits.stepId })
                    .pipe(Effect.orDie);

                  if (deleted.length === 0) {
                    continue;
                  }

                  yield* db
                    .execute(sql`
                      update automation_run_steps
                      set status = 'completed',
                        detail = ${`Matched: event "${candidate.eventName}"`},
                        executed_at = now()
                      where organization_id = ${organization}
                        and run_id = ${candidate.runId}
                        and step_id = ${candidate.stepId}
                    `)
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: AutomationIdSchema.make(
                        candidate.automationId
                      ),
                      organizationId: organization,
                      stepId: candidate.stepId,
                      versionId: candidate.versionId,
                      waitingDelta: -1,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    candidate.runId,
                    candidate.matchedStepId
                  );

                  if (candidate.matchedStepId !== null) {
                    woken.push({
                      nextStepId: candidate.matchedStepId,
                      runId: AutomationRunIdSchema.make(candidate.runId),
                    });
                  }

                  wokenCount += 1;
                }

                if (woken.length > 0) {
                  yield* onWoken(woken);
                }

                return wokenCount;
              })
            )
            .pipe(Effect.orDie)
        );
      }),

    wakeWaitingRunsForEvent: (signal, onWoken) =>
      Effect.gen(function* wakeEventWaits() {
        const organization = yield* currentOrganizationId;

        const { rows: candidateRows } = yield* db
          .execute<{
            readonly automation_id: string;
            readonly matched_step_id: string | null;
            readonly property_filter: unknown;
            readonly run_id: string;
            readonly step_id: string;
            readonly version_id: string;
          }>(sql`
            select
              arw.run_id,
              arw.automation_id,
              arw.version_id,
              arw.step_id,
              arw.matched_step_id,
              arw.property_filter
            from automation_run_waits arw
            join automation_runs ar
              on ar.organization_id = arw.organization_id
              and ar.id = arw.run_id
            join automations a
              on a.organization_id = arw.organization_id
              and a.id = arw.automation_id
            where arw.organization_id = ${organization}
              and arw.contact_id = ${signal.contactId}
              and arw.condition_kind = 'event_recorded'
              and arw.event_name = ${signal.eventName}
              and ar.status = 'waiting'
              and a.status = 'active'
            order by arw.run_id asc
          `)
          .pipe(Effect.orDie);

        if (candidateRows.length === 0) {
          return 0;
        }

        const matchedCandidates: {
          readonly automationId: string;
          readonly matchedStepId: StepId | null;
          readonly runId: string;
          readonly stepId: StepId;
          readonly versionId: string;
        }[] = [];

        for (const row of candidateRows) {
          let decodedFilter: Effect.Success<
            ReturnType<typeof decodeEventPropertyFilter>
          > | null = null;

          if (
            row.property_filter !== null &&
            row.property_filter !== undefined
          ) {
            const parsedFilter = yield* decodeEventPropertyFilter(
              row.property_filter
            ).pipe(Effect.option);

            if (Option.isNone(parsedFilter)) {
              continue;
            }

            decodedFilter = parsedFilter.value;
          }

          if (
            matchesEventPropertyFilter(decodedFilter, signal.eventProperties)
          ) {
            matchedCandidates.push({
              automationId: row.automation_id,
              matchedStepId:
                row.matched_step_id === null
                  ? null
                  : StepIdSchema.make(row.matched_step_id),
              runId: row.run_id,
              stepId: StepIdSchema.make(row.step_id),
              versionId: row.version_id,
            });
          }
        }

        if (matchedCandidates.length === 0) {
          return 0;
        }

        return yield* withCommittedStepCounts((committedDeltas) =>
          db
            .transaction(() =>
              Effect.gen(function* wakeEventWaitsTx() {
                const woken: WokenAutomationRun[] = [];
                let wokenCount = 0;

                for (const candidate of matchedCandidates) {
                  const { rows: lockedRows } = yield* db
                    .execute<{
                      readonly automation_status: string;
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                      select
                        ar.status,
                        ar.current_step_id,
                        a.status as automation_status
                      from automation_runs ar
                      join automations a
                        on a.organization_id = ar.organization_id
                        and a.id = ar.automation_id
                      where ar.organization_id = ${organization}
                        and ar.id = ${candidate.runId}
                      for update of ar
                    `)
                    .pipe(Effect.orDie);

                  const [locked] = lockedRows;

                  if (
                    locked === undefined ||
                    locked.automation_status !== "active" ||
                    locked.status !== "waiting" ||
                    locked.current_step_id !== candidate.stepId
                  ) {
                    continue;
                  }

                  const deleted = yield* db
                    .delete(automationRunWaits)
                    .where(
                      and(
                        eq(automationRunWaits.organizationId, organization),
                        eq(automationRunWaits.runId, candidate.runId),
                        eq(automationRunWaits.stepId, candidate.stepId)
                      )
                    )
                    .returning({ stepId: automationRunWaits.stepId })
                    .pipe(Effect.orDie);

                  if (deleted.length === 0) {
                    continue;
                  }

                  yield* db
                    .execute(sql`
                      update automation_run_steps
                      set status = 'completed',
                        detail = ${`Matched: event "${signal.eventName}"`},
                        executed_at = now()
                      where organization_id = ${organization}
                        and run_id = ${candidate.runId}
                        and step_id = ${candidate.stepId}
                    `)
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: AutomationIdSchema.make(
                        candidate.automationId
                      ),
                      organizationId: organization,
                      stepId: candidate.stepId,
                      versionId: candidate.versionId,
                      waitingDelta: -1,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    candidate.runId,
                    candidate.matchedStepId
                  );

                  if (candidate.matchedStepId !== null) {
                    woken.push({
                      nextStepId: candidate.matchedStepId,
                      runId: AutomationRunIdSchema.make(candidate.runId),
                    });
                  }

                  wokenCount += 1;
                }

                if (woken.length > 0) {
                  yield* onWoken(woken);
                }

                return wokenCount;
              })
            )
            .pipe(Effect.orDie)
        );
      }),

    wakeWaitingRunForDeliveryInteraction: (
      signal: AutomationDeliveryInteractionSignal,
      onWoken
    ) =>
      Effect.gen(function* wakeDeliveryWait() {
        // WARNING: bot and review clicks must never wake wait_for_event (ADR 0034, ADR 0035).
        if (
          signal.kind === "clicked_step" &&
          signal.classification !== "human"
        ) {
          return false;
        }

        const organization = yield* currentOrganizationId;
        let resolvedDeliveryId = signal.deliveryId;

        if (resolvedDeliveryId === null) {
          const { rows: deliveryRows } = yield* db
            .execute<{ readonly delivery_id: string | null }>(sql`
              select delivery_id
              from automation_deliveries
              where organization_id = ${organization}
                and run_id = ${signal.automationRunId}
                and step_id = ${signal.automationStepId}
                and contact_id = ${signal.contactId}
              limit 1
            `)
            .pipe(Effect.orDie);

          resolvedDeliveryId = deliveryRows[0]?.delivery_id ?? null;
        }

        if (resolvedDeliveryId === null) {
          return false;
        }

        const { rows: waitRows } = yield* db
          .execute<{
            readonly automation_id: string;
            readonly exclude_machine_opens: boolean;
            readonly matched_step_id: string | null;
            readonly step_id: string;
            readonly url: string | null;
            readonly version_id: string;
          }>(sql`
            select
              arw.automation_id,
              arw.version_id,
              arw.step_id,
              arw.matched_step_id,
              arw.url,
              arw.exclude_machine_opens
            from automation_run_waits arw
            join automation_runs ar
              on ar.organization_id = arw.organization_id
              and ar.id = arw.run_id
            join automations a
              on a.organization_id = arw.organization_id
              and a.id = arw.automation_id
            where arw.organization_id = ${organization}
              and arw.contact_id = ${signal.contactId}
              and arw.run_id = ${signal.automationRunId}
              and arw.delivery_id = ${resolvedDeliveryId}
              and arw.condition_kind = ${signal.kind}
              and arw.target_step_id = ${signal.automationStepId}
              and ar.status = 'waiting'
              and a.status = 'active'
            limit 1
          `)
          .pipe(Effect.orDie);

        const [wait] = waitRows;

        if (wait === undefined) {
          return false;
        }

        if (signal.kind === "clicked_step") {
          if (
            wait.url !== null &&
            !matchesTrackedTriggerUrl(wait.url, signal.url)
          ) {
            return false;
          }
        } else if (wait.exclude_machine_opens && signal.likelyMachineOpen) {
          return false;
        }

        const waitStepId = StepIdSchema.make(wait.step_id);

        const matchedStepId =
          wait.matched_step_id === null
            ? null
            : StepIdSchema.make(wait.matched_step_id);

        const detail = deliveryMatchedDetail(signal.kind, wait.url);

        return yield* withCommittedStepCounts((committedDeltas) =>
          db
            .transaction(() =>
              Effect.gen(function* wakeDeliveryWaitTx() {
                const { rows: lockedRows } = yield* db
                  .execute<{
                    readonly automation_status: string;
                    readonly current_step_id: string | null;
                    readonly status: string;
                  }>(sql`
                    select
                      ar.status,
                      ar.current_step_id,
                      a.status as automation_status
                    from automation_runs ar
                    join automations a
                      on a.organization_id = ar.organization_id
                      and a.id = ar.automation_id
                    where ar.organization_id = ${organization}
                      and ar.id = ${signal.automationRunId}
                    for update of ar
                  `)
                  .pipe(Effect.orDie);

                const [locked] = lockedRows;

                if (
                  locked === undefined ||
                  locked.automation_status !== "active" ||
                  locked.status !== "waiting" ||
                  locked.current_step_id !== waitStepId
                ) {
                  return false;
                }

                const deleted = yield* db
                  .delete(automationRunWaits)
                  .where(
                    and(
                      eq(automationRunWaits.organizationId, organization),
                      eq(automationRunWaits.runId, signal.automationRunId),
                      eq(automationRunWaits.stepId, waitStepId),
                      eq(automationRunWaits.deliveryId, resolvedDeliveryId)
                    )
                  )
                  .returning({ stepId: automationRunWaits.stepId })
                  .pipe(Effect.orDie);

                if (deleted.length === 0) {
                  return false;
                }

                yield* db
                  .execute(sql`
                    update automation_run_steps
                    set status = 'completed',
                      detail = ${detail},
                      executed_at = now()
                    where organization_id = ${organization}
                      and run_id = ${signal.automationRunId}
                      and step_id = ${waitStepId}
                  `)
                  .pipe(Effect.orDie);

                yield* applyStepCountDelta(
                  {
                    automationId: AutomationIdSchema.make(wait.automation_id),
                    organizationId: organization,
                    stepId: waitStepId,
                    versionId: AutomationVersionIdSchema.make(wait.version_id),
                    waitingDelta: -1,
                  },
                  committedDeltas
                );

                yield* advanceRunCursor(
                  db,
                  organization,
                  signal.automationRunId,
                  matchedStepId
                );

                if (matchedStepId !== null) {
                  yield* onWoken([
                    {
                      nextStepId: matchedStepId,
                      runId: signal.automationRunId,
                    },
                  ]);
                }

                return true;
              })
            )
            .pipe(Effect.orDie)
        );
      }),

    executeListStep: (input, onPending) => {
      const executeAddToList = (
        organization: OrganizationId,
        foundContact: {
          readonly email: string;
          readonly emailHash: string | null;
          readonly optedOutAt: Date | null;
        },
        foundList: { readonly doubleOptIn: boolean }
      ) =>
        Effect.gen(function* runAddToList() {
          if (foundContact.optedOutAt !== null) {
            return {
              changed: false,
              detail: "Contact has opted out of marketing email.",
              pendingConfirmation: false,
              stepStatus: "skipped" as const,
            };
          }

          let effectiveEmailHash = foundContact.emailHash;

          if (effectiveEmailHash === null) {
            const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
              db,
              cipher,
              organization
            );

            if (orgKey !== null) {
              effectiveEmailHash = computeSuppressionEmailHash(
                orgKey,
                foundContact.email
              );
            }
          }

          const [suppression] = yield* db
            .select({ reason: suppressions.reason })
            .from(suppressions)
            .where(
              and(
                eq(suppressions.organizationId, organization),
                effectiveEmailHash === null
                  ? sql`lower(${suppressions.email}) = lower(${foundContact.email})`
                  : sql`(lower(${suppressions.email}) = lower(${foundContact.email}) or ${suppressions.emailHash} = ${effectiveEmailHash})`
              )
            )
            .orderBy(
              sql`${suppressionReasonRankSql(sql`${suppressions.reason}`)} desc`,
              suppressions.id
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (suppression === undefined) {
            const [existingSub] = yield* db
              .select({
                consentExpiresAt: subscriptions.consentExpiresAt,
                status: subscriptions.status,
              })
              .from(subscriptions)
              .where(
                and(
                  eq(subscriptions.organizationId, organization),
                  eq(subscriptions.listId, input.listId),
                  eq(subscriptions.contactId, input.contactId)
                )
              )
              .pipe(Effect.orDie);

            if (existingSub?.status === "unsubscribed") {
              return {
                changed: false,
                detail: "Contact previously unsubscribed from this list.",
                pendingConfirmation: false,
                stepStatus: "skipped" as const,
              };
            }

            if (existingSub?.status === "subscribed") {
              const expired =
                existingSub.consentExpiresAt !== null &&
                existingSub.consentExpiresAt.getTime() <= Date.now();

              if (expired) {
                return {
                  changed: false,
                  detail:
                    "Implied consent for this list has expired; contact must re-confirm express consent.",
                  pendingConfirmation: false,
                  stepStatus: "skipped" as const,
                };
              }

              return {
                changed: false,
                detail: "Already subscribed to list.",
                pendingConfirmation: false,
                stepStatus: "completed" as const,
              };
            }

            if (existingSub?.status === "pending") {
              return {
                changed: false,
                detail: "Subscription is already pending confirmation.",
                pendingConfirmation: false,
                stepStatus: "completed" as const,
              };
            }

            const subId = yield* withRandom(newSubscriptionId);

            const inserted = yield* db
              .insert(subscriptions)
              .values({
                consentSource: foundList.doubleOptIn ? null : "automation",
                consentedAt: foundList.doubleOptIn ? null : sql`now()`,
                contactId: input.contactId,
                id: subId,
                listId: input.listId,
                organizationId: organization,
                status: foundList.doubleOptIn ? "pending" : "subscribed",
              })
              .onConflictDoNothing({
                target: [subscriptions.listId, subscriptions.contactId],
              })
              .returning({ id: subscriptions.id })
              .pipe(Effect.orDie);

            if (inserted.length > 0) {
              yield* db
                .insert(contactConsentEvents)
                .values({
                  action: "subscribed",
                  contactId: input.contactId,
                  ipAddress: null,
                  listId: input.listId,
                  organizationId: organization,
                  source: "automation",
                  userAgent: null,
                })
                .pipe(Effect.orDie);

              if (foundList.doubleOptIn && onPending !== undefined) {
                yield* onPending();
              }

              return {
                changed: true,
                detail: null,
                pendingConfirmation: foundList.doubleOptIn,
                stepStatus: "completed",
              } satisfies ListStepExecutionResult;
            }

            return {
              changed: false,
              detail: null,
              pendingConfirmation: false,
              stepStatus: "completed",
            } satisfies ListStepExecutionResult;
          }

          return {
            changed: false,
            detail: `Contact address is suppressed (${suppression.reason}).`,
            pendingConfirmation: false,
            stepStatus: "skipped",
          } satisfies ListStepExecutionResult;
        });

      const executeRemoveFromList = (organization: string) =>
        Effect.gen(function* runRemoveFromList() {
          const [existingSub] = yield* db
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(
              and(
                eq(subscriptions.organizationId, organization),
                eq(subscriptions.listId, input.listId),
                eq(subscriptions.contactId, input.contactId)
              )
            )
            .pipe(Effect.orDie);

          if (existingSub === undefined) {
            return {
              changed: false,
              detail: "Contact is not on this list.",
              pendingConfirmation: false,
              stepStatus: "completed",
            } satisfies ListStepExecutionResult;
          }

          if (existingSub.status === "unsubscribed") {
            return {
              changed: false,
              detail: "Already unsubscribed from list.",
              pendingConfirmation: false,
              stepStatus: "completed",
            } satisfies ListStepExecutionResult;
          }

          const updated = yield* db
            .update(subscriptions)
            .set({ status: "unsubscribed", updatedAt: sql`now()` })
            .where(
              and(
                eq(subscriptions.organizationId, organization),
                eq(subscriptions.listId, input.listId),
                eq(subscriptions.contactId, input.contactId),
                sql`${subscriptions.status} <> 'unsubscribed'`
              )
            )
            .returning({ id: subscriptions.id })
            .pipe(Effect.orDie);

          if (updated.length > 0) {
            yield* db
              .insert(contactConsentEvents)
              .values({
                action: "unsubscribed",
                contactId: input.contactId,
                ipAddress: null,
                listId: input.listId,
                organizationId: organization,
                source: "automation",
                userAgent: null,
              })
              .pipe(Effect.orDie);

            return {
              changed: true,
              detail: null,
              pendingConfirmation: false,
              stepStatus: "completed",
            } satisfies ListStepExecutionResult;
          }

          return {
            changed: false,
            detail: null,
            pendingConfirmation: false,
            stepStatus: "completed",
          } satisfies ListStepExecutionResult;
        });

      return withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* listStepTx() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock Contact FOR NO KEY UPDATE before automation_runs FOR UPDATE and lists FOR KEY SHARE to preserve repository-wide lock order.
              const [foundContact] = yield* db
                .select({
                  email: contacts.email,
                  emailHash: contacts.emailHash,
                  id: contacts.id,
                  optedOutAt: contacts.optedOutAt,
                })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, input.contactId)
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              const { rows: runRows } = yield* db
                .execute<{
                  readonly current_step_id: string | null;
                  readonly status: string;
                }>(sql`
                  select status, current_step_id
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                .pipe(Effect.orDie);

              const [run] = runRows;

              if (
                run === undefined ||
                run.status !== "running" ||
                run.current_step_id !== input.stepId
              ) {
                return { _tag: "already_executed" } satisfies ListStepOutcome;
              }

              const [existingStep] = yield* db
                .select({ stepId: automationRunSteps.stepId })
                .from(automationRunSteps)
                .where(
                  and(
                    eq(automationRunSteps.runId, input.runId),
                    eq(automationRunSteps.stepId, input.stepId)
                  )
                )
                .pipe(Effect.orDie);

              if (existingStep !== undefined) {
                yield* advanceRunCursor(
                  db,
                  organization,
                  input.runId,
                  input.nextStepId
                );

                return { _tag: "already_executed" } satisfies ListStepOutcome;
              }

              const [foundList] =
                foundContact === undefined
                  ? []
                  : yield* db
                      .select({
                        doubleOptIn: lists.doubleOptIn,
                        id: lists.id,
                      })
                      .from(lists)
                      .where(
                        and(
                          eq(lists.organizationId, organization),
                          eq(lists.id, input.listId)
                        )
                      )
                      .for("key share")
                      .pipe(Effect.orDie);

              let outcome: ListStepExecutionResult;

              if (foundContact === undefined) {
                outcome = {
                  changed: false,
                  detail: "Contact no longer exists.",
                  pendingConfirmation: false,
                  stepStatus: "skipped",
                };
              } else if (foundList === undefined) {
                outcome = {
                  changed: false,
                  detail: "List no longer exists.",
                  pendingConfirmation: false,
                  stepStatus: "skipped",
                };
              } else if (input.action === "add") {
                outcome = yield* executeAddToList(
                  organization,
                  foundContact,
                  foundList
                );
              } else {
                outcome = yield* executeRemoveFromList(organization);
              }

              const { changed, detail, pendingConfirmation, stepStatus } =
                outcome;

              yield* db
                .insert(automationRunSteps)
                .values({
                  detail,
                  organizationId: organization,
                  runId: input.runId,
                  status: stepStatus,
                  stepId: input.stepId,
                })
                .onConflictDoNothing({
                  target: [automationRunSteps.runId, automationRunSteps.stepId],
                })
                .pipe(Effect.orDie);

              yield* applyStepCountDelta(
                {
                  automationId: input.automationId,
                  enteredDelta: 1,
                  organizationId: organization,
                  stepId: input.stepId,
                  versionId: input.versionId,
                },
                committedDeltas
              );

              yield* advanceRunCursor(
                db,
                organization,
                input.runId,
                input.nextStepId
              );

              if (stepStatus === "skipped") {
                return {
                  _tag: "skipped",
                  detail: detail ?? "Skipped.",
                } satisfies ListStepOutcome;
              }

              return {
                _tag: "applied",
                changed,
                contactEmail: foundContact?.email,
                pendingConfirmation,
              } satisfies ListStepOutcome;
            })
          )
          .pipe(Effect.orDie)
      );
    },

    executeAbSplitStep: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* abSplitTx() {
              const organization = yield* currentOrganizationId;

              const { rows } = yield* db
                .execute<{
                  readonly current_step_id: string | null;
                  readonly status: string;
                }>(sql`
                  select status, current_step_id
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                .pipe(Effect.orDie);

              const [run] = rows;

              if (
                run === undefined ||
                run.status !== "running" ||
                run.current_step_id !== input.stepId
              ) {
                return { nextStepId: null, transitioned: false };
              }

              const bucket = yield* drawUnbiasedPercentile();
              const choseA = bucket < input.percentageA;

              const chosenNextStepId = choseA
                ? input.pathAStepId
                : input.pathBStepId;

              const detail = choseA
                ? `Path A (${input.percentageA}%)`
                : `Path B (${100 - input.percentageA}%)`;

              const inserted = yield* db
                .insert(automationRunSteps)
                .values({
                  detail,
                  organizationId: organization,
                  runId: input.runId,
                  status: "completed",
                  stepId: input.stepId,
                })
                .onConflictDoNothing({
                  target: [automationRunSteps.runId, automationRunSteps.stepId],
                })
                .returning({ stepId: automationRunSteps.stepId })
                .pipe(Effect.orDie);

              if (inserted.length === 0) {
                return { nextStepId: null, transitioned: false };
              }

              yield* applyStepCountDelta(
                {
                  automationId: input.automationId,
                  enteredDelta: 1,
                  organizationId: organization,
                  stepId: input.stepId,
                  versionId: input.versionId,
                },
                committedDeltas
              );

              yield* advanceRunCursor(
                db,
                organization,
                input.runId,
                chosenNextStepId
              );

              return { nextStepId: chosenNextStepId, transitioned: true };
            })
          )
          .pipe(Effect.orDie)
      ),
  } satisfies Pick<
    Automations["Service"],
    | "exitRunsMatchingGoal"
    | "exitRunsMatchingGoalBatch"
    | "enterWaitForEventStep"
    | "completeWaitForEventTimeout"
    | "wakeWaitingRunsForEvent"
    | "wakeWaitingRunsForEventBatch"
    | "wakeWaitingRunForDeliveryInteraction"
    | "executeListStep"
    | "executeAbSplitStep"
  >;
};
