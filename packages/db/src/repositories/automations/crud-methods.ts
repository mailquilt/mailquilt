import { currentOrganizationId } from "@repo/core";
import type {
  AutomationRunFilter,
  Automations,
  PublishAutomationResult,
  ResumedAutomationRun,
} from "@repo/core";
import type {
  AutomationDraft,
  AutomationId,
  AutomationRunId,
  AutomationSummary,
  AutomationVersionId,
} from "@repo/domain";
import {
  AutomationArchived,
  AutomationInvalidDefinition,
  AutomationNotActive,
  AutomationNotDraft,
  AutomationNotFound,
  AutomationNotPaused,
  AutomationRunIdSchema,
  AutomationRunNotFound,
  AutomationVersionNotFound,
  newAutomationId,
  newAutomationVersionId,
  OrganizationSuspended,
  StepIdSchema,
  validateAutomationDefinition,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, pipe } from "effect";
import type { SecureRandom } from "effect/crypto";

import { compareAscii } from "../../helpers/compare-ascii.ts";
import { escapeLikePattern } from "../../helpers/like-pattern.ts";
import { newestFirstPage } from "../../helpers/newest-first-page.ts";
import {
  automationDeliveries,
  automationRuns,
  automationRunSteps,
  automationRunWaits,
  automations,
  automationStepCounts,
  automationVersions,
  contacts,
  organizations,
} from "../../schema.ts";
import {
  decodeAutomationDefinition,
  decodeAutomationRun,
  decodeAutomationRunPage,
  decodeAutomationRunSteps,
  decodeAutomationStepCounts,
  decodeAutomationSummary,
  decodeAutomationTrigger,
  decodeNormalizedDefinition,
  encodeAutomationDefinitionJson,
  loadAutomationById,
  normalizeDraftDefinition,
  persistPublishedVersion,
  toNullableUtc,
  validatePublishDraftForOrg,
  verifyReferences,
} from "./shared.ts";
import type { PendingStepCountEntry, StepCountDelta } from "./step-counts.ts";
import { advanceRunCursor, stepCountKeyOf } from "./step-counts.ts";
import {
  deliveryMatchedDetail,
  isDeliveryWaitAlreadyMatched,
} from "./v2-steps.ts";

export const makeCrudMethods = (deps: {
  readonly applyStepCountDelta: (
    delta: StepCountDelta,
    committedDeltas: StepCountDelta[]
  ) => Effect.Effect<void>;
  readonly coalesceStepCounts: boolean;
  readonly db: EffectPgDatabase;
  readonly flushPendingStepCounts: Effect.Effect<void>;
  readonly pendingStepCounts: Map<string, PendingStepCountEntry>;
  readonly withCommittedStepCounts: <A, E, R>(
    run: (committedDeltas: StepCountDelta[]) => Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, R>;
  readonly withRandom: <A, E, R>(
    effect: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, Exclude<R, SecureRandom.SecureRandom>>;
}) => {
  const {
    applyStepCountDelta,
    coalesceStepCounts,
    db,
    flushPendingStepCounts,
    pendingStepCounts,
    withCommittedStepCounts,
    withRandom,
  } = deps;

  const methods = {
    list: () =>
      Effect.gen(function* listAll() {
        const organization = yield* currentOrganizationId;

        const rows = yield* db
          .select({
            createdAt: automations.createdAt,
            draftDefinition: automations.draftDefinition,
            id: automations.id,
            name: automations.name,
            providerConnectionId: automations.providerConnectionId,
            publishedTrigger: automationVersions.trigger,
            publishedVersionId: automations.publishedVersionId,
            publishedVersionNumber: automationVersions.versionNumber,
            status: automations.status,
            updatedAt: automations.updatedAt,
          })
          .from(automations)
          .leftJoin(
            automationVersions,
            and(
              eq(automationVersions.organizationId, automations.organizationId),
              eq(automationVersions.id, automations.publishedVersionId)
            )
          )
          .where(eq(automations.organizationId, organization))
          .orderBy(desc(automations.updatedAt), desc(automations.id))
          .pipe(Effect.orDie);

        const summaries: AutomationSummary[] = [];

        for (const row of rows) {
          const draftDefinition = yield* decodeAutomationDefinition(
            row.draftDefinition
          ).pipe(Effect.map(normalizeDraftDefinition), Effect.orDie);

          const effectiveTrigger =
            row.status === "active" && row.publishedTrigger !== null
              ? yield* decodeAutomationTrigger(row.publishedTrigger).pipe(
                  Effect.orDie
                )
              : draftDefinition.trigger;

          const summary = yield* decodeAutomationSummary({
            createdAt: DateTime.fromDateUnsafe(row.createdAt),
            id: row.id,
            name: row.name,
            providerConnectionId: row.providerConnectionId,
            publishedVersionId: row.publishedVersionId,
            publishedVersionNumber: row.publishedVersionNumber,
            status: row.status,
            triggerKind: draftDefinition.trigger.kind,
            triggerUrl:
              effectiveTrigger.kind === "link_clicked"
                ? effectiveTrigger.url
                : null,
            updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
          }).pipe(Effect.orDie);

          summaries.push(summary);
        }

        return summaries;
      }),

    get: (id: AutomationId) =>
      Effect.gen(function* getOne() {
        const organization = yield* currentOrganizationId;

        return yield* loadAutomationById(db, organization, id);
      }),

    create: (draft: AutomationDraft) =>
      db
        .transaction(() =>
          Effect.gen(function* createOne() {
            const organization = yield* currentOrganizationId;

            const validation = validateAutomationDefinition(draft.definition);

            if (!validation.ok) {
              return yield* new AutomationInvalidDefinition({
                message: validation.message,
              });
            }

            const providerConnectionId = draft.providerConnectionId ?? null;

            const normalizedDefinition = normalizeDraftDefinition(
              draft.definition
            );

            yield* verifyReferences(
              db,
              organization,
              normalizedDefinition,
              providerConnectionId,
              false
            );

            const id = yield* withRandom(newAutomationId);

            const encodedDefinition = yield* encodeAutomationDefinitionJson(
              normalizedDefinition
            ).pipe(Effect.orDie);

            yield* db
              .insert(automations)
              .values({
                draftDefinition: encodedDefinition,
                id,
                name: draft.name,
                organizationId: organization,
                providerConnectionId,
                publishedVersionId: null,
                status: "draft",
              })
              .pipe(Effect.orDie);

            return yield* loadAutomationById(db, organization, id).pipe(
              Effect.orDie
            );
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    update: (id: AutomationId, draft: AutomationDraft) =>
      db
        .transaction(() =>
          Effect.gen(function* updateOne() {
            const organization = yield* currentOrganizationId;

            const validation = validateAutomationDefinition(draft.definition);

            if (!validation.ok) {
              return yield* new AutomationInvalidDefinition({
                message: validation.message,
              });
            }

            // WARNING: lock referenced Lists/Tags/Fields/Connections FOR KEY SHARE before locking Automations FOR UPDATE so concurrent `ListsLive.remove` / `ProviderConnectionsLive.remove` serialize without AB-BA deadlocks.
            const normalizedDefinition = normalizeDraftDefinition(
              draft.definition
            );

            yield* verifyReferences(
              db,
              organization,
              normalizedDefinition,
              draft.providerConnectionId ?? null,
              false
            );

            const [existing] = yield* db
              .select({
                id: automations.id,
                status: automations.status,
              })
              .from(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .for("update")
              .pipe(Effect.orDie);

            if (existing === undefined) {
              return yield* new AutomationNotFound();
            }

            if (existing.status === "archived") {
              return yield* new AutomationArchived();
            }

            const encodedDefinition = yield* encodeAutomationDefinitionJson(
              normalizedDefinition
            ).pipe(Effect.orDie);

            const updateValues =
              draft.providerConnectionId === undefined
                ? {
                    draftDefinition: encodedDefinition,
                    name: draft.name,
                    updatedAt: sql`now()`,
                  }
                : {
                    draftDefinition: encodedDefinition,
                    name: draft.name,
                    providerConnectionId: draft.providerConnectionId,
                    updatedAt: sql`now()`,
                  };

            yield* db
              .update(automations)
              .set(updateValues)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .pipe(Effect.orDie);

            return yield* loadAutomationById(db, organization, id).pipe(
              Effect.orDie
            );
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    remove: (id: AutomationId) =>
      db
        .transaction(() =>
          Effect.gen(function* removeOne() {
            const organization = yield* currentOrganizationId;

            const [existing] = yield* db
              .select({
                id: automations.id,
                publishedVersionId: automations.publishedVersionId,
                status: automations.status,
              })
              .from(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .for("update")
              .pipe(Effect.orDie);

            if (existing === undefined) {
              return yield* new AutomationNotFound();
            }

            if (
              existing.status !== "draft" ||
              existing.publishedVersionId !== null
            ) {
              return yield* new AutomationNotDraft();
            }

            yield* db
              .delete(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .pipe(Effect.orDie);
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    publish: (id, options) =>
      db
        .transaction(() =>
          Effect.gen(function* publishOne() {
            const organization = yield* currentOrganizationId;

            // WARNING: lock Organizations FOR SHARE, then referenced Lists/Tags/Fields/Connections FOR KEY SHARE, then Automations FOR UPDATE so concurrent `OrganizationsLive.suspend` and `ListsLive.remove` serialize without deadlocks or races.
            const [org] = yield* db
              .select({
                postalAddress: organizations.postalAddress,
                suspendedAt: organizations.suspendedAt,
                trackingDomain: organizations.trackingDomain,
                trackingDomainVerifiedAt:
                  organizations.trackingDomainVerifiedAt,
              })
              .from(organizations)
              .where(eq(organizations.id, organization))
              .for("share")
              .pipe(Effect.orDie);

            if (org?.suspendedAt !== null && org?.suspendedAt !== undefined) {
              return yield* new OrganizationSuspended();
            }

            const [peek] = yield* db
              .select({
                draftDefinition: automations.draftDefinition,
                id: automations.id,
                providerConnectionId: automations.providerConnectionId,
                status: automations.status,
                updatedAt: automations.updatedAt,
              })
              .from(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .pipe(Effect.orDie);

            if (peek === undefined) {
              return yield* new AutomationNotFound();
            }

            if (peek.status === "archived") {
              return yield* new AutomationArchived();
            }

            if (
              peek.updatedAt.getTime() !==
              DateTime.toEpochMillis(options.checkedDraftUpdatedAt)
            ) {
              return {
                _tag: "draft_changed",
              } satisfies PublishAutomationResult;
            }

            const draft = yield* decodeAutomationDefinition(
              peek.draftDefinition
            ).pipe(
              Effect.map(normalizeDraftDefinition),
              Effect.flatMap(decodeNormalizedDefinition),
              Effect.orDie
            );

            const checked = yield* validatePublishDraftForOrg(
              draft,
              {
                postalAddress: org?.postalAddress ?? null,
                trackingDomain: org?.trackingDomain ?? null,
                trackingDomainVerifiedAt: org?.trackingDomainVerifiedAt ?? null,
              },
              options
            );

            if (checked._tag === "draft_changed") {
              return {
                _tag: "draft_changed",
              } satisfies PublishAutomationResult;
            }

            yield* verifyReferences(
              db,
              organization,
              draft,
              peek.providerConnectionId,
              true
            );

            const [existing] = yield* db
              .select({
                id: automations.id,
                providerConnectionId: automations.providerConnectionId,
                status: automations.status,
                updatedAt: automations.updatedAt,
              })
              .from(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .for("update")
              .pipe(Effect.orDie);

            if (existing === undefined) {
              return yield* new AutomationNotFound();
            }

            if (existing.status === "archived") {
              return yield* new AutomationArchived();
            }

            if (
              existing.updatedAt.getTime() !== peek.updatedAt.getTime() ||
              existing.providerConnectionId !== peek.providerConnectionId
            ) {
              return {
                _tag: "draft_changed",
              } satisfies PublishAutomationResult;
            }

            if (options.approval !== undefined) {
              const lockedAutomation = yield* loadAutomationById(
                db,
                organization,
                id
              ).pipe(Effect.orDie);

              yield* options.approval.verifyDigest(lockedAutomation);
              yield* options.approval.claim;
            }

            const versionId = yield* withRandom(newAutomationVersionId);

            yield* persistPublishedVersion(db, {
              automationId: id,
              draft,
              entryStepId: checked.entryStepId,
              organization,
              versionId,
            });

            const automation = yield* loadAutomationById(
              db,
              organization,
              id
            ).pipe(Effect.orDie);

            return {
              _tag: "published",
              automation,
            } satisfies PublishAutomationResult;
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    pause: (id: AutomationId) =>
      db
        .transaction(() =>
          Effect.gen(function* pauseOne() {
            const organization = yield* currentOrganizationId;

            const [existing] = yield* db
              .select({
                id: automations.id,
                status: automations.status,
              })
              .from(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .for("update")
              .pipe(Effect.orDie);

            if (existing === undefined) {
              return yield* new AutomationNotFound();
            }

            if (existing.status === "archived") {
              return yield* new AutomationArchived();
            }

            if (existing.status === "paused") {
              return yield* loadAutomationById(db, organization, id).pipe(
                Effect.orDie
              );
            }

            if (existing.status !== "active") {
              return yield* new AutomationNotActive();
            }

            yield* db
              .update(automations)
              .set({ status: "paused", updatedAt: sql`now()` })
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, id)
                )
              )
              .pipe(Effect.orDie);

            yield* db
              .execute(sql`
                  with locked as (
                    select id
                    from automation_runs
                    where organization_id = ${organization}
                      and automation_id = ${id}
                      and status in ('waiting', 'running')
                    order by id asc
                    for update
                  )
                  update automation_runs ar
                  set status = 'paused', updated_at = now()
                  from locked l
                  where ar.organization_id = ${organization}
                    and ar.id = l.id
                `)
              .pipe(Effect.orDie);

            return yield* loadAutomationById(db, organization, id).pipe(
              Effect.orDie
            );
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    resume: (
      id: AutomationId,
      _now: DateTime.Utc,
      onResumedRuns: (
        runs: readonly ResumedAutomationRun[]
      ) => Effect.Effect<void>
    ) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* resumeOne() {
              const organization = yield* currentOrganizationId;

              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .for("share")
                .pipe(Effect.orDie);

              if (org?.suspendedAt !== null && org?.suspendedAt !== undefined) {
                return yield* new OrganizationSuspended();
              }

              const [existing] = yield* db
                .select({
                  id: automations.id,
                  status: automations.status,
                })
                .from(automations)
                .where(
                  and(
                    eq(automations.organizationId, organization),
                    eq(automations.id, id)
                  )
                )
                .for("update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new AutomationNotFound();
              }

              if (existing.status === "archived") {
                return yield* new AutomationArchived();
              }

              if (existing.status === "active") {
                return {
                  automation: yield* loadAutomationById(
                    db,
                    organization,
                    id
                  ).pipe(Effect.orDie),
                  transitioned: false,
                };
              }

              if (existing.status !== "paused") {
                return yield* new AutomationNotPaused();
              }

              yield* db
                .update(automations)
                .set({ status: "active", updatedAt: sql`now()` })
                .where(
                  and(
                    eq(automations.organizationId, organization),
                    eq(automations.id, id)
                  )
                )
                .pipe(Effect.orDie);

              const { rows: resumedRows } = yield* db
                .execute<{
                  readonly current_step_id: string | null;
                  readonly id: string;
                  readonly wake_at: Date | null;
                }>(sql`
                    with locked as (
                      select id
                      from automation_runs
                      where organization_id = ${organization}
                        and automation_id = ${id}
                        and status = 'paused'
                      order by id asc
                      for update
                    )
                    update automation_runs ar
                    set status = case when ar.wake_at is not null then 'waiting' else 'running' end,
                      updated_at = now()
                    from locked l
                    where ar.organization_id = ${organization}
                      and ar.id = l.id
                    returning ar.id, ar.current_step_id, ar.wake_at
                  `)
                .pipe(Effect.orDie);

              const waitingRunIds = resumedRows
                .filter((row) => row.wake_at !== null)
                .map((row) => row.id);

              const matchedRuns = new Map<
                string,
                ReturnType<typeof StepIdSchema.make> | null
              >();

              if (waitingRunIds.length > 0) {
                // WARNING: lock `automation_deliveries` FOR NO KEY UPDATE after `organizations` (FOR SHARE), `automations` (FOR UPDATE), and `automation_runs` (FOR UPDATE) to serialize against concurrent tracking writes without deadlocking `tracking.ts`.
                const deliveryWaits = yield* db
                  .select({
                    conditionKind: automationRunWaits.conditionKind,
                    excludeMachineOpens: automationRunWaits.excludeMachineOpens,
                    humanClickedAt: automationDeliveries.humanClickedAt,
                    humanClickedUrlHashes:
                      automationDeliveries.humanClickedUrlHashes,
                    humanOpenedAt: automationDeliveries.humanOpenedAt,
                    matchedStepId: automationRunWaits.matchedStepId,
                    openedAt: automationDeliveries.openedAt,
                    runId: automationRunWaits.runId,
                    stepId: automationRunWaits.stepId,
                    url: automationRunWaits.url,
                    versionId: automationRunWaits.versionId,
                  })
                  .from(automationRunWaits)
                  .innerJoin(
                    automationDeliveries,
                    and(
                      eq(
                        automationDeliveries.organizationId,
                        automationRunWaits.organizationId
                      ),
                      eq(automationDeliveries.runId, automationRunWaits.runId),
                      eq(
                        automationDeliveries.stepId,
                        automationRunWaits.targetStepId
                      ),
                      eq(
                        automationDeliveries.contactId,
                        automationRunWaits.contactId
                      )
                    )
                  )
                  .where(
                    and(
                      eq(automationRunWaits.organizationId, organization),
                      inArray(automationRunWaits.conditionKind, [
                        "clicked_step",
                        "opened_step",
                      ]),
                      sql`${automationRunWaits.runId} in (select jsonb_array_elements_text(${JSON.stringify(waitingRunIds)}::jsonb))`
                    )
                  )
                  .orderBy(
                    asc(automationRunWaits.runId),
                    asc(automationRunWaits.targetStepId)
                  )
                  .for("no key update", { of: automationDeliveries })
                  .pipe(Effect.orDie);

                for (const wait of deliveryWaits) {
                  const condition =
                    wait.conditionKind === "clicked_step"
                      ? ({ kind: "clicked_step", url: wait.url } as const)
                      : ({
                          excludeMachineOpens: wait.excludeMachineOpens,
                          kind: "opened_step",
                        } as const);

                  if (
                    !isDeliveryWaitAlreadyMatched(condition, {
                      human_clicked_at: wait.humanClickedAt,
                      human_clicked_url_hashes: wait.humanClickedUrlHashes,
                      human_opened_at: wait.humanOpenedAt,
                      opened_at: wait.openedAt,
                    })
                  ) {
                    continue;
                  }

                  const deleted = yield* db
                    .delete(automationRunWaits)
                    .where(
                      and(
                        eq(automationRunWaits.organizationId, organization),
                        eq(automationRunWaits.runId, wait.runId)
                      )
                    )
                    .returning({ runId: automationRunWaits.runId })
                    .pipe(Effect.orDie);

                  if (deleted.length === 0) {
                    continue;
                  }

                  const waitStepId = StepIdSchema.make(wait.stepId);

                  const matchedStepId =
                    wait.matchedStepId === null
                      ? null
                      : StepIdSchema.make(wait.matchedStepId);

                  const detail = deliveryMatchedDetail(
                    condition.kind,
                    wait.url
                  );

                  yield* db
                    .execute(sql`
                      update automation_run_steps
                      set status = 'completed',
                        detail = ${detail},
                        executed_at = now()
                      where organization_id = ${organization}
                        and run_id = ${wait.runId}
                        and step_id = ${waitStepId}
                    `)
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: id,
                      organizationId: organization,
                      stepId: waitStepId,
                      versionId: wait.versionId,
                      waitingDelta: -1,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    wait.runId,
                    matchedStepId
                  );

                  matchedRuns.set(wait.runId, matchedStepId);
                }
              }

              const resumedRuns: ResumedAutomationRun[] = [];

              for (const row of resumedRows) {
                const matched = matchedRuns.get(row.id);

                if (matched === undefined) {
                  resumedRuns.push({
                    currentStepId:
                      row.current_step_id === null
                        ? null
                        : StepIdSchema.make(row.current_step_id),
                    runId: AutomationRunIdSchema.make(row.id),
                    wakeAt: toNullableUtc(row.wake_at),
                  });
                } else if (matched !== null) {
                  resumedRuns.push({
                    currentStepId: matched,
                    runId: AutomationRunIdSchema.make(row.id),
                    wakeAt: null,
                  });
                }
              }

              if (resumedRuns.length > 0) {
                yield* onResumedRuns(resumedRuns);
              }

              return {
                automation: yield* loadAutomationById(
                  db,
                  organization,
                  id
                ).pipe(Effect.orDie),
                transitioned: true,
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
      ),

    archive: (id: AutomationId) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* archiveOne() {
              const organization = yield* currentOrganizationId;

              const [existing] = yield* db
                .select({
                  id: automations.id,
                  status: automations.status,
                })
                .from(automations)
                .where(
                  and(
                    eq(automations.organizationId, organization),
                    eq(automations.id, id)
                  )
                )
                .for("update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new AutomationNotFound();
              }

              if (existing.status === "archived") {
                return yield* loadAutomationById(db, organization, id).pipe(
                  Effect.orDie
                );
              }

              yield* db
                .update(automations)
                .set({ status: "archived", updatedAt: sql`now()` })
                .where(
                  and(
                    eq(automations.organizationId, organization),
                    eq(automations.id, id)
                  )
                )
                .pipe(Effect.orDie);

              const { rows: stepDeltas } = yield* db
                .execute<{
                  readonly entered_delta: number;
                  readonly exited_delta: number;
                  readonly step_id: string;
                  readonly version_id: string;
                  readonly waiting_decr: number;
                }>(sql`
                  with doomed as (
                    select
                      ar.id,
                      ar.version_id,
                      ar.current_step_id,
                      (ar.wake_at is not null) as had_wake,
                      exists (
                        select 1
                        from automation_run_steps ars
                        where ars.organization_id = ar.organization_id
                          and ars.run_id = ar.id
                          and ars.step_id = ar.current_step_id
                          and ars.status in ('completed', 'skipped', 'failed')
                      ) as had_finished_step
                    from automation_runs ar
                    where ar.organization_id = ${organization}
                      and ar.automation_id = ${id}
                      and ar.status in ('running', 'waiting', 'paused')
                    order by ar.id asc
                    for update
                  ),
                  deleted_waits as (
                    delete from automation_run_waits arw
                    using doomed d
                    where arw.organization_id = ${organization}
                      and arw.run_id = d.id
                  ),
                  skipped_steps as (
                    update automation_run_steps ars
                    set status = 'skipped',
                      detail = 'Automation was archived.',
                      executed_at = now()
                    from doomed d
                    where ars.organization_id = ${organization}
                      and ars.run_id = d.id
                      and ars.step_id = d.current_step_id
                      and ars.status = 'waiting'
                      and d.had_wake
                  ),
                  updated as (
                    update automation_runs ar
                    set status = 'exited',
                      exit_reason = 'archived',
                      exit_detail = 'Automation was archived.',
                      current_step_id = null,
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    from doomed d
                    where ar.organization_id = ${organization}
                      and ar.id = d.id
                    returning d.version_id, d.current_step_id, d.had_wake, d.had_finished_step
                  )
                  select
                    version_id,
                    current_step_id as step_id,
                    count(*) filter (where not had_wake and not had_finished_step)::int as entered_delta,
                    count(*)::int as exited_delta,
                    count(*) filter (where had_wake)::int as waiting_decr
                  from updated
                  where current_step_id is not null
                  group by version_id, current_step_id
                  order by version_id asc, current_step_id asc
                `)
                .pipe(Effect.orDie);

              // WARNING: route archive deltas through applyStepCountDelta so coalesced waiting(+1) and waiting(-1) cancel accurately instead of clamping to 0 before the pending flush runs, and record entered_delta for running Runs so exited <= entered holds.
              for (const row of stepDeltas) {
                yield* applyStepCountDelta(
                  {
                    automationId: id,
                    enteredDelta: row.entered_delta,
                    exitedDelta: row.exited_delta,
                    organizationId: organization,
                    stepId: StepIdSchema.make(row.step_id),
                    versionId: row.version_id,
                    waitingDelta: -row.waiting_decr,
                  },
                  committedDeltas
                );
              }

              return yield* loadAutomationById(db, organization, id).pipe(
                Effect.orDie
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
      ).pipe(
        Effect.tap(() =>
          coalesceStepCounts ? flushPendingStepCounts : Effect.void
        )
      ),

    listRuns: (automationId: AutomationId, filter: AutomationRunFilter) =>
      db
        .transaction(
          () =>
            Effect.gen(function* listRunsTx() {
              const organization = yield* currentOrganizationId;

              const [found] = yield* db
                .select({ id: automations.id })
                .from(automations)
                .where(
                  and(
                    eq(automations.organizationId, organization),
                    eq(automations.id, automationId)
                  )
                )
                .pipe(Effect.orDie);

              if (found === undefined) {
                return yield* new AutomationNotFound();
              }

              const predicates = [
                eq(automationRuns.automationId, automationId),
              ];

              if (filter.status !== undefined) {
                predicates.push(eq(automationRuns.status, filter.status));
              }

              if (filter.versionId !== undefined) {
                predicates.push(eq(automationRuns.versionId, filter.versionId));
              }

              if (filter.stepId !== undefined) {
                predicates.push(
                  sql`${automationRuns.id} in (
                      select r2.id
                      from automation_runs r2
                      where r2.organization_id = ${organization}
                        and r2.automation_id = ${automationId}
                        and r2.current_step_id = ${filter.stepId}
                      union
                      select s.run_id
                      from automation_run_steps s
                      where s.organization_id = ${organization}
                        and s.step_id = ${filter.stepId}
                    )`
                );
              }

              if (filter.email !== undefined && filter.email.trim() !== "") {
                const pattern = `%${escapeLikePattern(filter.email.trim().toLowerCase())}%`;

                predicates.push(
                  sql`exists (
                      select 1 from contacts c
                      where c.organization_id = ${automationRuns.organizationId}
                        and c.id = ${automationRuns.contactId}
                        and lower(c.email) like ${pattern} escape '\\'
                    )`
                );
              }

              const page = yield* newestFirstPage(db, {
                cursor: { after: filter.after, before: filter.before },
                id: automationRuns.id,
                matching: and(...predicates),
                rows: (where, order, limit) =>
                  db
                    .select({
                      automationId: automationRuns.automationId,
                      completedAt: automationRuns.completedAt,
                      contactEmail: contacts.email,
                      contactId: automationRuns.contactId,
                      currentStepId: automationRuns.currentStepId,
                      exitDetail: automationRuns.exitDetail,
                      exitReason: automationRuns.exitReason,
                      hopDepth: automationRuns.hopDepth,
                      id: automationRuns.id,
                      startedAt: automationRuns.startedAt,
                      status: automationRuns.status,
                      updatedAt: automationRuns.updatedAt,
                      versionId: automationRuns.versionId,
                      versionNumber: automationVersions.versionNumber,
                      wakeAt: automationRuns.wakeAt,
                    })
                    .from(automationRuns)
                    .innerJoin(
                      contacts,
                      and(
                        eq(
                          contacts.organizationId,
                          automationRuns.organizationId
                        ),
                        eq(contacts.id, automationRuns.contactId)
                      )
                    )
                    .innerJoin(
                      automationVersions,
                      and(
                        eq(
                          automationVersions.organizationId,
                          automationRuns.organizationId
                        ),
                        eq(automationVersions.id, automationRuns.versionId)
                      )
                    )
                    .where(where)
                    .orderBy(order)
                    .limit(limit),
                scope: eq(automationRuns.organizationId, organization),
                table: automationRuns,
              });

              const runs = yield* pipe(
                page.items,
                Effect.forEach((row) =>
                  decodeAutomationRun({
                    automationId: row.automationId,
                    completedAt: toNullableUtc(row.completedAt),
                    contactEmail: row.contactEmail,
                    contactId: row.contactId,
                    currentStepId: row.currentStepId,
                    exitDetail: row.exitDetail,
                    exitReason: row.exitReason,
                    hopDepth: row.hopDepth,
                    id: row.id,
                    startedAt: DateTime.fromDateUnsafe(row.startedAt),
                    status: row.status,
                    updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
                    versionId: row.versionId,
                    versionNumber: row.versionNumber,
                    wakeAt: toNullableUtc(row.wakeAt),
                  })
                )
              ).pipe(Effect.orDie);

              const versionRows = yield* db
                .select({
                  createdAt: automationVersions.createdAt,
                  id: automationVersions.id,
                  versionNumber: automationVersions.versionNumber,
                })
                .from(automationVersions)
                .where(
                  and(
                    eq(automationVersions.organizationId, organization),
                    eq(automationVersions.automationId, automationId)
                  )
                )
                .orderBy(desc(automationVersions.versionNumber))
                .pipe(Effect.orDie);

              return yield* decodeAutomationRunPage({
                next: page.next,
                previous: page.previous,
                runs,
                start: page.start,
                total: page.total,
                totalCapped: page.totalCapped,
                versions: versionRows.map((row) => ({
                  id: row.id,
                  publishedAt: DateTime.fromDateUnsafe(row.createdAt),
                  versionNumber: row.versionNumber,
                })),
              }).pipe(Effect.orDie);
            }),
          { accessMode: "read only", isolationLevel: "repeatable read" }
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    getRunSteps: (automationId: AutomationId, runId: AutomationRunId) =>
      Effect.gen(function* readRunSteps() {
        const organization = yield* currentOrganizationId;

        const [foundAuto] = yield* db
          .select({ id: automations.id })
          .from(automations)
          .where(
            and(
              eq(automations.organizationId, organization),
              eq(automations.id, automationId)
            )
          )
          .pipe(Effect.orDie);

        if (foundAuto === undefined) {
          return yield* new AutomationNotFound();
        }

        const [foundRun] = yield* db
          .select({ id: automationRuns.id })
          .from(automationRuns)
          .where(
            and(
              eq(automationRuns.organizationId, organization),
              eq(automationRuns.automationId, automationId),
              eq(automationRuns.id, runId)
            )
          )
          .pipe(Effect.orDie);

        if (foundRun === undefined) {
          return yield* new AutomationRunNotFound();
        }

        const rows = yield* db
          .select({
            detail: automationRunSteps.detail,
            executedAt: automationRunSteps.executedAt,
            runId: automationRunSteps.runId,
            status: automationRunSteps.status,
            stepId: automationRunSteps.stepId,
          })
          .from(automationRunSteps)
          .where(
            and(
              eq(automationRunSteps.organizationId, organization),
              eq(automationRunSteps.runId, runId)
            )
          )
          .orderBy(
            asc(automationRunSteps.executedAt),
            asc(automationRunSteps.stepId)
          )
          .pipe(Effect.orDie);

        return yield* decodeAutomationRunSteps(
          rows.map((row) => ({
            detail: row.detail,
            executedAt: DateTime.fromDateUnsafe(row.executedAt),
            runId: row.runId,
            status: row.status,
            stepId: row.stepId,
          }))
        ).pipe(Effect.orDie);
      }),

    getStepCounts: (
      automationId: AutomationId,
      requestedVersionId?: AutomationVersionId
    ) =>
      Effect.gen(function* readStepCounts() {
        const organization = yield* currentOrganizationId;

        const [foundAuto] = yield* db
          .select({
            id: automations.id,
            publishedVersionId: automations.publishedVersionId,
          })
          .from(automations)
          .where(
            and(
              eq(automations.organizationId, organization),
              eq(automations.id, automationId)
            )
          )
          .pipe(Effect.orDie);

        if (foundAuto === undefined) {
          return yield* new AutomationNotFound();
        }

        const versionId = requestedVersionId ?? foundAuto.publishedVersionId;

        if (versionId === null) {
          return yield* new AutomationVersionNotFound();
        }

        const [foundVersion] = yield* db
          .select({ id: automationVersions.id })
          .from(automationVersions)
          .where(
            and(
              eq(automationVersions.organizationId, organization),
              eq(automationVersions.automationId, automationId),
              eq(automationVersions.id, versionId)
            )
          )
          .pipe(Effect.orDie);

        if (foundVersion === undefined) {
          return yield* new AutomationVersionNotFound();
        }

        const rows = yield* db
          .select({
            automationId: automationStepCounts.automationId,
            entered: automationStepCounts.entered,
            exited: automationStepCounts.exited,
            failed: automationStepCounts.failed,
            sent: automationStepCounts.sent,
            stepId: automationStepCounts.stepId,
            versionId: automationStepCounts.versionId,
            waiting: automationStepCounts.waiting,
          })
          .from(automationStepCounts)
          .where(
            and(
              eq(automationStepCounts.organizationId, organization),
              eq(automationStepCounts.automationId, automationId),
              eq(automationStepCounts.versionId, versionId)
            )
          )
          .orderBy(asc(automationStepCounts.stepId))
          .pipe(Effect.orDie);

        const mergedRows = rows.map((row) => {
          const pending = pendingStepCounts.get(
            stepCountKeyOf(organization, row.versionId, row.stepId)
          );

          if (pending === undefined) {
            return row;
          }

          return {
            ...row,
            entered: Math.max(0, row.entered + pending.entered),
            exited: Math.max(0, row.exited + pending.exited),
            failed: Math.max(0, row.failed + pending.failed),
            sent: Math.max(0, row.sent + pending.sent),
            waiting: Math.max(0, row.waiting + pending.waiting),
          };
        });

        const existingStepIds = new Set(rows.map((row) => row.stepId));

        for (const pending of pendingStepCounts.values()) {
          if (
            pending.organizationId === organization &&
            pending.automationId === automationId &&
            pending.versionId === versionId &&
            !existingStepIds.has(pending.stepId)
          ) {
            mergedRows.push({
              automationId: pending.automationId,
              entered: Math.max(0, pending.entered),
              exited: Math.max(0, pending.exited),
              failed: Math.max(0, pending.failed),
              sent: Math.max(0, pending.sent),
              stepId: pending.stepId,
              versionId: pending.versionId,
              waiting: Math.max(0, pending.waiting),
            });
          }
        }

        mergedRows.sort((a, b) => compareAscii(a.stepId, b.stepId));

        return yield* decodeAutomationStepCounts(mergedRows).pipe(Effect.orDie);
      }),
  } satisfies Pick<
    Automations["Service"],
    | "list"
    | "get"
    | "create"
    | "update"
    | "remove"
    | "publish"
    | "pause"
    | "resume"
    | "archive"
    | "listRuns"
    | "getRunSteps"
    | "getStepCounts"
  >;

  return methods;
};
