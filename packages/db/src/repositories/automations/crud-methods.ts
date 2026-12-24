import { currentOrganizationId } from "@repo/core";
import type { PublishAutomationResult, ResumedAutomationRun } from "@repo/core";
import type {
  AutomationDraft,
  AutomationId,
  AutomationRunId,
  AutomationRunStatus,
  AutomationSummary,
  AutomationVersionId,
  StepId,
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
  ProviderConnectionNotFound,
  StepIdSchema,
  validateAutomationDefinition,
} from "@repo/domain";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, pipe } from "effect";
import type { SecureRandom } from "effect/crypto";

import { escapeLikePattern } from "../../helpers/like-pattern.ts";
import { newestFirstPage } from "../../helpers/newest-first-page.ts";
import {
  automationRuns,
  automationRunSteps,
  automations,
  automationStepCounts,
  automationVersions,
  contacts,
  organizations,
  providerConnections,
} from "../../schema.ts";
import {
  decodeAutomationDefinition,
  decodeAutomationRun,
  decodeAutomationRunPage,
  decodeAutomationRunSteps,
  decodeAutomationStepCounts,
  decodeAutomationSummary,
  decodeNormalizedDefinition,
  loadAutomationById,
  normalizeDraftDefinition,
  persistPublishedVersion,
  toNullableUtc,
  validatePublishDraftForOrg,
  verifyReferences,
} from "./shared.ts";
import type { PendingStepCountEntry } from "./step-counts.ts";
import { compareAscii, stepCountKeyOf } from "./step-counts.ts";

export const makeCrudMethods = (deps: {
  readonly coalesceStepCounts: boolean;
  readonly db: EffectPgDatabase;
  readonly flushPendingStepCounts: Effect.Effect<void>;
  readonly pendingStepCounts: Map<string, PendingStepCountEntry>;
  readonly withRandom: <A, E, R>(
    effect: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, Exclude<R, SecureRandom.SecureRandom>>;
}) => {
  const {
    coalesceStepCounts,
    db,
    flushPendingStepCounts,
    pendingStepCounts,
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

          const summary = yield* decodeAutomationSummary({
            createdAt: DateTime.fromDateUnsafe(row.createdAt),
            id: row.id,
            name: row.name,
            providerConnectionId: row.providerConnectionId,
            publishedVersionId: row.publishedVersionId,
            publishedVersionNumber: row.publishedVersionNumber,
            status: row.status,
            triggerKind: draftDefinition.trigger.kind,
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

            yield* db
              .insert(automations)
              .values({
                draftDefinition: normalizedDefinition,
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

            // WARNING: lock referenced Lists/Tags/Fields/Connections FOR KEY SHARE before locking Automations FOR UPDATE so concurrent `ListsLive.remove` (which locks Lists FOR UPDATE then Automations FOR SHARE) serializes without deadlocks.
            const [peek] = yield* db
              .select({
                id: automations.id,
                providerConnectionId: automations.providerConnectionId,
                status: automations.status,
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

            const peekProviderConnectionId =
              draft.providerConnectionId === undefined
                ? peek.providerConnectionId
                : draft.providerConnectionId;

            const normalizedDefinition = normalizeDraftDefinition(
              draft.definition
            );

            yield* verifyReferences(
              db,
              organization,
              normalizedDefinition,
              peekProviderConnectionId,
              false
            );

            const [existing] = yield* db
              .select({
                id: automations.id,
                providerConnectionId: automations.providerConnectionId,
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

            const providerConnectionId =
              draft.providerConnectionId === undefined
                ? existing.providerConnectionId
                : draft.providerConnectionId;

            if (
              providerConnectionId !== null &&
              providerConnectionId !== peekProviderConnectionId
            ) {
              const [foundConnection] = yield* db
                .select({ id: providerConnections.id })
                .from(providerConnections)
                .where(
                  and(
                    eq(providerConnections.organizationId, organization),
                    eq(providerConnections.id, providerConnectionId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (foundConnection === undefined) {
                return yield* new ProviderConnectionNotFound();
              }
            }

            yield* db
              .update(automations)
              .set({
                draftDefinition: normalizedDefinition,
                name: draft.name,
                providerConnectionId,
                updatedAt: sql`now()`,
              })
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

    publish: (
      id: AutomationId,
      options: {
        readonly checkedDraftUpdatedAt: DateTime.Utc;
        readonly checkedFromDomains: readonly string[];
        readonly hosted: boolean;
      }
    ) =>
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
                  update automation_runs
                  set status = 'paused', updated_at = now()
                  where organization_id = ${organization}
                    and automation_id = ${id}
                    and status in ('waiting', 'running')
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
                  update automation_runs
                  set status = case when wake_at is not null then 'waiting' else 'running' end,
                    updated_at = now()
                  where organization_id = ${organization}
                    and automation_id = ${id}
                    and status = 'paused'
                  returning id, current_step_id, wake_at
                `)
              .pipe(Effect.orDie);

            const resumedRuns: ResumedAutomationRun[] = resumedRows.map(
              (row) => ({
                currentStepId:
                  row.current_step_id === null
                    ? null
                    : StepIdSchema.make(row.current_step_id),
                runId: AutomationRunIdSchema.make(row.id),
                wakeAt: toNullableUtc(row.wake_at),
              })
            );

            if (resumedRuns.length > 0) {
              yield* onResumedRuns(resumedRuns);
            }

            return {
              automation: yield* loadAutomationById(db, organization, id).pipe(
                Effect.orDie
              ),
              transitioned: true,
            };
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    archive: (id: AutomationId) =>
      (coalesceStepCounts ? flushPendingStepCounts : Effect.void).pipe(
        Effect.andThen(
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
                    readonly exited_delta: number;
                    readonly step_id: string;
                    readonly version_id: string;
                    readonly waiting_decr: number;
                  }>(sql`
                  with doomed as (
                    select
                      id,
                      version_id,
                      current_step_id,
                      (wake_at is not null) as had_wake
                    from automation_runs
                    where organization_id = ${organization}
                      and automation_id = ${id}
                      and status in ('running', 'waiting', 'paused')
                    for update
                  ),
                  updated as (
                    update automation_runs ar
                    set status = 'exited',
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    from doomed d
                    where ar.organization_id = ${organization}
                      and ar.id = d.id
                    returning d.version_id, d.current_step_id, d.had_wake
                  )
                  select
                    version_id,
                    current_step_id as step_id,
                    count(*)::int as exited_delta,
                    count(*) filter (where had_wake)::int as waiting_decr
                  from updated
                  where current_step_id is not null
                  group by version_id, current_step_id
                `)
                  .pipe(Effect.orDie);

                if (stepDeltas.length > 0) {
                  const payload = JSON.stringify(stepDeltas);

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
                      exited,
                      updated_at
                    )
                    select
                      ${organization},
                      ${id},
                      x.version_id,
                      x.step_id,
                      0,
                      0,
                      0,
                      0,
                      now()
                    from jsonb_to_recordset(${payload}::jsonb) as x(
                      version_id text,
                      step_id text,
                      exited_delta int,
                      waiting_decr int
                    )
                    on conflict (organization_id, version_id, step_id) do nothing
                  `)
                    .pipe(Effect.orDie);

                  yield* db
                    .execute(sql`
                    update automation_step_counts as sc
                    set waiting = greatest(sc.waiting - x.waiting_decr, 0),
                      exited = sc.exited + x.exited_delta,
                      updated_at = now()
                    from jsonb_to_recordset(${payload}::jsonb) as x(
                      version_id text,
                      step_id text,
                      exited_delta int,
                      waiting_decr int
                    )
                    where sc.organization_id = ${organization}
                      and sc.version_id = x.version_id
                      and sc.step_id = x.step_id
                  `)
                    .pipe(Effect.orDie);
                }

                return yield* loadAutomationById(db, organization, id).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die))
        )
      ),

    listRuns: (
      automationId: AutomationId,
      filter: {
        readonly after?: AutomationRunId | undefined;
        readonly before?: AutomationRunId | undefined;
        readonly email?: string | undefined;
        readonly status?: AutomationRunStatus | undefined;
        readonly stepId?: StepId | undefined;
        readonly versionId?: AutomationVersionId | undefined;
      }
    ) =>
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
  };

  return methods;
};
