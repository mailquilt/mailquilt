import { createHash } from "node:crypto";

import { currentOrganizationId } from "@repo/core";
import type {
  Automations,
  AutomationTriggerOptions,
  AutomationTriggerSignal,
  EnrolledAutomationRun,
  EventRecordedAutomationTriggerSignal,
  LoadedAutomationRun,
  MutationStepOutcome,
} from "@repo/core";
import type {
  AutomationGoal,
  AutomationRunId,
  AutomationStep,
  AutomationTrigger,
} from "@repo/domain";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  canonicalizeTrackedClickUrl,
  ContactIdSchema,
  matchesTrackedTriggerUrl,
  MAX_AUTOMATION_HOP_DEPTH,
  MAX_CONCURRENT_RUNS_PER_CONTACT,
  MAX_TAGS_PER_CONTACT,
  newAutomationRunId,
  ProviderConnectionIdSchema,
  StepIdSchema,
  validateContactFieldValue,
} from "@repo/domain";
import { and, count, eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Option } from "effect";
import type { SecureRandom } from "effect/crypto";

import {
  extractContactFieldValue,
  toContactFieldValueRow,
} from "../../helpers/contact-field-values.ts";
import {
  automationRuns,
  automationRunSteps,
  contactFields,
  contactFieldValues,
  contacts,
  contactTags,
  organizations,
  tags,
} from "../../schema.ts";
import {
  compareScalar,
  decodeAutomationGoal,
  decodeAutomationRunStatus,
  decodeAutomationStatus,
  decodeAutomationSteps,
  decodeAutomationTrigger,
  decodeAutomationTriggerContext,
  decodeContactFieldType,
  decodeNormalizedSteps,
  equalScalars,
  normalizeDraftSteps,
  toNullableUtc,
} from "./shared.ts";
import type { StepCountDelta } from "./step-counts.ts";
import { advanceRunCursor } from "./step-counts.ts";

const matchesFieldChanged = (
  trigger: Extract<AutomationTrigger, { readonly kind: "field_changed" }>,
  signal: Extract<AutomationTriggerSignal, { readonly kind: "field_changed" }>
) => {
  if (trigger.fieldKey !== signal.fieldKey) {
    return false;
  }

  if (trigger.value === null) {
    return true;
  }

  return equalScalars(trigger.value, signal.value);
};

const matchesTrigger = (
  trigger: AutomationTrigger,
  signal: AutomationTriggerSignal
) => {
  if (trigger.kind === "list_joined" && signal.kind === "list_joined") {
    return trigger.listId === signal.listId;
  }

  if (
    (trigger.kind === "tag_added" && signal.kind === "tag_added") ||
    (trigger.kind === "tag_removed" && signal.kind === "tag_removed")
  ) {
    return trigger.tagId === signal.tagId;
  }

  if (trigger.kind === "field_changed" && signal.kind === "field_changed") {
    return matchesFieldChanged(trigger, signal);
  }

  if (trigger.kind === "event_recorded" && signal.kind === "event_recorded") {
    return trigger.eventName === signal.eventName;
  }

  if (trigger.kind === "link_clicked" && signal.kind === "link_clicked") {
    return (
      trigger.url === null || matchesTrackedTriggerUrl(trigger.url, signal.url)
    );
  }

  if (trigger.kind === "email_opened" && signal.kind === "email_opened") {
    return !trigger.excludeMachineOpens || !signal.likelyMachineOpen;
  }

  return false;
};

const triggerContextOf = (signal: AutomationTriggerSignal) => {
  if (signal.kind === "list_joined") {
    return { kind: signal.kind, listId: signal.listId };
  }

  if (signal.kind === "tag_added" || signal.kind === "tag_removed") {
    return { kind: signal.kind, tagId: signal.tagId };
  }

  if (signal.kind === "field_changed") {
    return {
      fieldKey: signal.fieldKey,
      fieldValue: signal.value,
      kind: signal.kind,
    };
  }

  if (signal.kind === "event_recorded") {
    return {
      eventId: signal.eventId,
      eventName: signal.eventName,
      eventProperties: signal.eventProperties,
      kind: signal.kind,
    };
  }

  if (signal.kind === "link_clicked") {
    return { kind: signal.kind, url: signal.url };
  }

  return {
    kind: signal.kind,
    likelyMachineOpen: signal.likelyMachineOpen,
  };
};

interface ActiveAutomationRow {
  readonly automation_id: string;
  readonly entry_step_id: string;
  readonly trigger: unknown;
  readonly version_id: string;
}

interface LoadedRunRow {
  readonly automation_id: string;
  readonly automation_provider_connection_id: string | null;
  readonly automation_status: string;
  readonly contact_id: string;
  readonly current_step_id: string | null;
  readonly hop_depth: number;
  readonly organization_name: string;
  readonly postal_address: string | null;
  readonly run_id: string;
  readonly status: string;
  readonly tracking_domain: string | null;
  readonly trigger_context: unknown;
  readonly version_id: string;
  readonly wake_at: Date | null;
}

const MAX_VERSION_CACHE_SIZE = 256;

export interface CachedAutomationVersion {
  readonly goal: AutomationGoal | null;
  readonly steps: readonly AutomationStep[];
  readonly trigger: AutomationTrigger;
}

export const makeRunLifecycleMethods = (deps: {
  readonly applyStepCountDelta: (
    delta: StepCountDelta,
    committedDeltas: StepCountDelta[]
  ) => Effect.Effect<void>;
  readonly db: EffectPgDatabase;
  readonly decodedVersions: Map<string, CachedAutomationVersion>;
  readonly withCommittedStepCounts: <A, E, R>(
    run: (committedDeltas: StepCountDelta[]) => Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, R>;
  readonly withRandom: <A, E, R>(
    effect: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, Exclude<R, SecureRandom.SecureRandom>>;
}) => {
  const {
    applyStepCountDelta,
    db,
    decodedVersions,
    withCommittedStepCounts,
    withRandom,
  } = deps;

  const methods = {
    activeTriggerKinds: (kinds: readonly AutomationTrigger["kind"][]) =>
      Effect.gen(function* queryActiveTriggerKinds() {
        if (kinds.length === 0) {
          return new Set<AutomationTrigger["kind"]>();
        }

        const organization = yield* currentOrganizationId;

        const kindList = sql.join(
          kinds.map((kind) => sql`${kind}`),
          sql`, `
        );

        const { rows } = yield* db
          .execute<{ readonly kind: AutomationTrigger["kind"] }>(sql`
              select distinct av.trigger->>'kind' as kind
              from automations a
              join automation_versions av
                on av.organization_id = a.organization_id
                and av.id = a.published_version_id
              where a.organization_id = ${organization}
                and a.status = 'active'
                and av.trigger->>'kind' in (${kindList})
            `)
          .pipe(Effect.orDie);

        return new Set(rows.map((row) => row.kind));
      }),

    enrollMatching: (
      signal: AutomationTriggerSignal,
      options: AutomationTriggerOptions,
      onEnrolled: (
        runs: readonly EnrolledAutomationRun[]
      ) => Effect.Effect<void>
    ) =>
      Effect.gen(function* enrollContacts() {
        const hopDepth = options.hopDepth ?? 0;

        if (hopDepth > MAX_AUTOMATION_HOP_DEPTH) {
          return;
        }

        const organization = yield* currentOrganizationId;

        const { rows: candidateRows } = yield* db
          .execute<ActiveAutomationRow>(sql`
              select
                a.id as automation_id,
                av.id as version_id,
                av.entry_step_id,
                av.trigger
              from automations a
              join automation_versions av
                on av.organization_id = a.organization_id
                and av.id = a.published_version_id
              where a.organization_id = ${organization}
                and a.status = 'active'
                and av.trigger->>'kind' = ${signal.kind}
            `)
          .pipe(Effect.orDie);

        let anyCandidateMatches = false;

        for (const row of candidateRows) {
          if (
            options.sourceAutomationId !== undefined &&
            row.automation_id === options.sourceAutomationId
          ) {
            continue;
          }

          const trigger = yield* decodeAutomationTrigger(row.trigger).pipe(
            Effect.orDie
          );

          if (matchesTrigger(trigger, signal)) {
            anyCandidateMatches = true;
            break;
          }
        }

        if (!anyCandidateMatches) {
          return;
        }

        yield* db
          .transaction(() =>
            Effect.gen(function* enrollTx() {
              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .pipe(Effect.orDie);

              if (org === undefined || org.suspendedAt !== null) {
                return;
              }

              const [contact] = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, signal.contactId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (contact === undefined) {
                return;
              }

              if (signal.kind === "list_joined") {
                const { rows: eligibleSubs } = yield* db
                  .execute<{ readonly eligible: boolean }>(
                    sql`select exists (select 1 from subscriptions where organization_id = ${organization} and list_id = ${signal.listId} and contact_id = ${signal.contactId} and status = 'subscribed' and (consent_expires_at is null or consent_expires_at > now())) as eligible`
                  )
                  .pipe(Effect.orDie);

                if (eligibleSubs[0]?.eligible !== true) {
                  return;
                }
              }

              const { rows: activeRows } = yield* db
                .execute<ActiveAutomationRow>(sql`
                    select
                      a.id as automation_id,
                      av.id as version_id,
                      av.entry_step_id,
                      av.trigger
                    from automations a
                    join automation_versions av
                      on av.organization_id = a.organization_id
                      and av.id = a.published_version_id
                    where a.organization_id = ${organization}
                      and a.status = 'active'
                      and av.trigger->>'kind' = ${signal.kind}
                    order by a.id asc
                    for share of a
                  `)
                .pipe(Effect.orDie);

              const enrolled: EnrolledAutomationRun[] = [];
              const triggerContext = triggerContextOf(signal);

              for (const row of activeRows) {
                if (
                  options.sourceAutomationId !== undefined &&
                  row.automation_id === options.sourceAutomationId
                ) {
                  continue;
                }

                const trigger = yield* decodeAutomationTrigger(
                  row.trigger
                ).pipe(Effect.orDie);

                if (!matchesTrigger(trigger, signal)) {
                  continue;
                }

                // WARNING: serialize concurrent enrollments for the same (Organization, Automation, Contact) so `once`, `when_not_active`, and the `always` 10-active-run cap cannot race.
                yield* db
                  .execute(
                    sql`select pg_advisory_xact_lock(hashtext(${`${organization}:${row.automation_id}:${signal.contactId}`}))`
                  )
                  .pipe(Effect.orDie);

                if (trigger.reEntry === "once") {
                  const { rows: existing } = yield* db
                    .execute(sql`
                        select 1
                        from automation_runs
                        where organization_id = ${organization}
                          and automation_id = ${row.automation_id}
                          and contact_id = ${signal.contactId}
                        limit 1
                      `)
                    .pipe(Effect.orDie);

                  if (existing.length > 0) {
                    continue;
                  }
                } else if (trigger.reEntry === "when_not_active") {
                  const { rows: existingActive } = yield* db
                    .execute(sql`
                        select 1
                        from automation_runs
                        where organization_id = ${organization}
                          and automation_id = ${row.automation_id}
                          and contact_id = ${signal.contactId}
                          and status in ('running', 'waiting', 'paused')
                        limit 1
                      `)
                    .pipe(Effect.orDie);

                  if (existingActive.length > 0) {
                    continue;
                  }
                } else {
                  const { rows: countRows } = yield* db
                    .execute<{ readonly active_count: number }>(sql`
                        select count(*)::int as active_count
                        from automation_runs
                        where organization_id = ${organization}
                          and automation_id = ${row.automation_id}
                          and contact_id = ${signal.contactId}
                          and status in ('running', 'waiting', 'paused')
                      `)
                    .pipe(Effect.orDie);

                  if (
                    (countRows[0]?.active_count ?? 0) >=
                    MAX_CONCURRENT_RUNS_PER_CONTACT
                  ) {
                    continue;
                  }
                }

                const runId = yield* withRandom(newAutomationRunId);

                yield* db
                  .insert(automationRuns)
                  .values({
                    automationId: row.automation_id,
                    completedAt: null,
                    contactId: signal.contactId,
                    currentStepId: row.entry_step_id,
                    hopDepth,
                    id: runId,
                    organizationId: organization,
                    status: "running",
                    triggerContext,
                    versionId: row.version_id,
                    wakeAt: null,
                  })
                  .pipe(Effect.orDie);

                enrolled.push({
                  entryStepId: StepIdSchema.make(row.entry_step_id),
                  runId,
                });
              }

              if (enrolled.length > 0) {
                yield* onEnrolled(enrolled);
              }
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

    enrollMatchingEventBatch: (
      signals: readonly EventRecordedAutomationTriggerSignal[],
      options: AutomationTriggerOptions,
      onEnrolled: (
        runs: readonly EnrolledAutomationRun[]
      ) => Effect.Effect<void>
    ) =>
      Effect.gen(function* enrollContactsBatch() {
        const hopDepth = options.hopDepth ?? 0;

        if (signals.length === 0 || hopDepth > MAX_AUTOMATION_HOP_DEPTH) {
          return;
        }

        const organization = yield* currentOrganizationId;

        const { rows: candidateRows } = yield* db
          .execute<ActiveAutomationRow>(sql`
              select
                a.id as automation_id,
                av.id as version_id,
                av.entry_step_id,
                av.trigger
              from automations a
              join automation_versions av
                on av.organization_id = a.organization_id
                and av.id = a.published_version_id
              where a.organization_id = ${organization}
                and a.status = 'active'
                and av.trigger->>'kind' = 'event_recorded'
            `)
          .pipe(Effect.orDie);

        if (candidateRows.length === 0) {
          return;
        }

        const matchedContactIdsSet = new Set<string>();

        for (const row of candidateRows) {
          if (
            options.sourceAutomationId !== undefined &&
            row.automation_id === options.sourceAutomationId
          ) {
            continue;
          }

          const trigger = yield* decodeAutomationTrigger(row.trigger).pipe(
            Effect.orDie
          );

          for (const signal of signals) {
            if (matchesTrigger(trigger, signal)) {
              matchedContactIdsSet.add(signal.contactId);
            }
          }
        }

        if (matchedContactIdsSet.size === 0) {
          return;
        }

        const candidateContactIds = [...matchedContactIdsSet].toSorted();

        yield* db
          .transaction(() =>
            Effect.gen(function* enrollBatchTx() {
              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .pipe(Effect.orDie);

              if (org === undefined || org.suspendedAt !== null) {
                return;
              }

              const { rows: lockedContactRows } = yield* db
                .execute<{ readonly id: string }>(sql`
                  select id
                  from contacts
                  where organization_id = ${organization}
                    and id = any(${sql.param(candidateContactIds)}::text[])
                  order by id asc
                  for key share
                `)
                .pipe(Effect.orDie);

              if (lockedContactRows.length === 0) {
                return;
              }

              const existingContacts = new Set(
                lockedContactRows.map((row) => row.id)
              );

              const { rows: activeRows } = yield* db
                .execute<ActiveAutomationRow>(sql`
                    select
                      a.id as automation_id,
                      av.id as version_id,
                      av.entry_step_id,
                      av.trigger
                    from automations a
                    join automation_versions av
                      on av.organization_id = a.organization_id
                      and av.id = a.published_version_id
                    where a.organization_id = ${organization}
                      and a.status = 'active'
                      and av.trigger->>'kind' = 'event_recorded'
                    order by a.id asc
                    for share of a
                  `)
                .pipe(Effect.orDie);

              const enrolled: EnrolledAutomationRun[] = [];

              const runsToInsert: {
                readonly automationId: string;
                readonly completedAt: null;
                readonly contactId: string;
                readonly currentStepId: string;
                readonly hopDepth: number;
                readonly id: AutomationRunId;
                readonly organizationId: string;
                readonly status: "running";
                readonly triggerContext: ReturnType<typeof triggerContextOf>;
                readonly versionId: string;
                readonly wakeAt: null;
              }[] = [];

              for (const row of activeRows) {
                if (
                  options.sourceAutomationId !== undefined &&
                  row.automation_id === options.sourceAutomationId
                ) {
                  continue;
                }

                const trigger = yield* decodeAutomationTrigger(
                  row.trigger
                ).pipe(Effect.orDie);

                const matchingSignals = signals.filter(
                  (signal) =>
                    existingContacts.has(signal.contactId) &&
                    matchesTrigger(trigger, signal)
                );

                if (matchingSignals.length === 0) {
                  continue;
                }

                const uniqueContactIds = [
                  ...new Set(matchingSignals.map((signal) => signal.contactId)),
                ].toSorted();

                const lockKeys = uniqueContactIds.map(
                  (contactId) =>
                    `${organization}:${row.automation_id}:${contactId}`
                );

                // WARNING: acquire per-(Organization, Automation, Contact) advisory locks in deterministic sorted order in one round trip so re-entry rules match single-contact enrollment without AB-BA deadlocks.
                yield* db
                  .execute(sql`
                    select pg_advisory_xact_lock(hashtext(k))
                    from unnest(${sql.param(lockKeys)}::text[]) as k
                  `)
                  .pipe(Effect.orDie);

                const loadBatchReEntryState = () =>
                  Effect.gen(function* queryReEntryState() {
                    const blockedContacts = new Set<string>();
                    const activeCountByContact = new Map<string, number>();

                    if (trigger.reEntry === "once") {
                      const { rows: existingRows } = yield* db
                        .execute<{ readonly contact_id: string }>(sql`
                          select distinct contact_id
                          from automation_runs
                          where organization_id = ${organization}
                            and automation_id = ${row.automation_id}
                            and contact_id = any(${sql.param(uniqueContactIds)}::text[])
                        `)
                        .pipe(Effect.orDie);

                      for (const existing of existingRows) {
                        blockedContacts.add(existing.contact_id);
                      }
                    } else if (trigger.reEntry === "when_not_active") {
                      const { rows: existingActiveRows } = yield* db
                        .execute<{ readonly contact_id: string }>(sql`
                          select distinct contact_id
                          from automation_runs
                          where organization_id = ${organization}
                            and automation_id = ${row.automation_id}
                            and contact_id = any(${sql.param(uniqueContactIds)}::text[])
                            and status in ('running', 'waiting', 'paused')
                        `)
                        .pipe(Effect.orDie);

                      for (const existing of existingActiveRows) {
                        blockedContacts.add(existing.contact_id);
                      }
                    } else {
                      const { rows: countRows } = yield* db
                        .execute<{
                          readonly active_count: number;
                          readonly contact_id: string;
                        }>(sql`
                          select contact_id, count(*)::int as active_count
                          from automation_runs
                          where organization_id = ${organization}
                            and automation_id = ${row.automation_id}
                            and contact_id = any(${sql.param(uniqueContactIds)}::text[])
                            and status in ('running', 'waiting', 'paused')
                          group by contact_id
                        `)
                        .pipe(Effect.orDie);

                      for (const entry of countRows) {
                        activeCountByContact.set(
                          entry.contact_id,
                          entry.active_count
                        );
                      }
                    }

                    return { activeCountByContact, blockedContacts };
                  });

                const { activeCountByContact, blockedContacts } =
                  yield* loadBatchReEntryState();

                for (const signal of matchingSignals) {
                  if (
                    trigger.reEntry === "once" ||
                    trigger.reEntry === "when_not_active"
                  ) {
                    if (blockedContacts.has(signal.contactId)) {
                      continue;
                    }

                    blockedContacts.add(signal.contactId);
                  } else {
                    const currentCount =
                      activeCountByContact.get(signal.contactId) ?? 0;

                    if (currentCount >= MAX_CONCURRENT_RUNS_PER_CONTACT) {
                      continue;
                    }

                    activeCountByContact.set(
                      signal.contactId,
                      currentCount + 1
                    );
                  }

                  const runId = yield* withRandom(newAutomationRunId);

                  runsToInsert.push({
                    automationId: row.automation_id,
                    completedAt: null,
                    contactId: signal.contactId,
                    currentStepId: row.entry_step_id,
                    hopDepth,
                    id: runId,
                    organizationId: organization,
                    status: "running",
                    triggerContext: triggerContextOf(signal),
                    versionId: row.version_id,
                    wakeAt: null,
                  });

                  enrolled.push({
                    entryStepId: StepIdSchema.make(row.entry_step_id),
                    runId,
                  });
                }
              }

              const RUN_INSERT_CHUNK_SIZE = 500;

              for (
                let offset = 0;
                offset < runsToInsert.length;
                offset += RUN_INSERT_CHUNK_SIZE
              ) {
                yield* db
                  .insert(automationRuns)
                  .values(
                    runsToInsert.slice(offset, offset + RUN_INSERT_CHUNK_SIZE)
                  )
                  .pipe(Effect.orDie);
              }

              if (enrolled.length > 0) {
                yield* onEnrolled(enrolled);
              }
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

    loadRun: (runId: AutomationRunId) =>
      Effect.gen(function* loadOneRun() {
        const organization = yield* currentOrganizationId;

        // WARNING: omit `automation_versions.steps` JSONB on the hot run query so cached immutable versions avoid transferring large JSONB payloads across the wire on every step.
        const { rows } = yield* db
          .execute<LoadedRunRow>(sql`
              select
                ar.id as run_id,
                ar.automation_id,
                ar.version_id,
                ar.contact_id,
                ar.status,
                ar.current_step_id,
                ar.wake_at,
                ar.trigger_context,
                ar.hop_depth,
                a.status as automation_status,
                a.provider_connection_id as automation_provider_connection_id,
                o.name as organization_name,
                o.postal_address,
                o.tracking_domain
              from automation_runs ar
              join automations a
                on a.organization_id = ar.organization_id
                and a.id = ar.automation_id
              join organizations o on o.id = ar.organization_id
              where ar.organization_id = ${organization}
                and ar.id = ${runId}
            `)
          .pipe(Effect.orDie);

        const [row] = rows;

        if (row === undefined) {
          return Option.none<LoadedAutomationRun>();
        }

        const versionCacheKey = `${organization}:${row.version_id}`;
        const cachedVersion = decodedVersions.get(versionCacheKey);

        let trigger: AutomationTrigger;
        let goal: AutomationGoal | null;
        let steps: readonly AutomationStep[];

        if (cachedVersion === undefined) {
          const { rows: versionRows } = yield* db
            .execute<{
              readonly goal: unknown;
              readonly steps: unknown;
              readonly trigger: unknown;
            }>(sql`
                select trigger, goal, steps
                from automation_versions
                where organization_id = ${organization}
                  and id = ${row.version_id}
                limit 1
              `)
            .pipe(Effect.orDie);

          const [versionRow] = versionRows;

          if (versionRow === undefined) {
            return Option.none<LoadedAutomationRun>();
          }

          trigger = yield* decodeAutomationTrigger(versionRow.trigger).pipe(
            Effect.orDie
          );

          goal =
            versionRow.goal === null || versionRow.goal === undefined
              ? null
              : yield* decodeAutomationGoal(versionRow.goal).pipe(Effect.orDie);

          steps = yield* decodeAutomationSteps(versionRow.steps).pipe(
            Effect.map(normalizeDraftSteps),
            Effect.flatMap(decodeNormalizedSteps),
            Effect.orDie
          );

          if (decodedVersions.size >= MAX_VERSION_CACHE_SIZE) {
            const oldestKey = decodedVersions.keys().next().value;

            if (oldestKey !== undefined) {
              decodedVersions.delete(oldestKey);
            }
          }

          decodedVersions.set(versionCacheKey, { goal, steps, trigger });
        } else {
          decodedVersions.delete(versionCacheKey);
          decodedVersions.set(versionCacheKey, cachedVersion);
          ({ goal, steps, trigger } = cachedVersion);
        }

        const status = yield* decodeAutomationRunStatus(row.status).pipe(
          Effect.orDie
        );

        const automationStatus = yield* decodeAutomationStatus(
          row.automation_status
        ).pipe(Effect.orDie);

        const triggerContext = yield* decodeAutomationTriggerContext(
          row.trigger_context ?? {}
        ).pipe(Effect.orElseSucceed(() => ({})));

        return Option.some<LoadedAutomationRun>({
          automationId: AutomationIdSchema.make(row.automation_id),
          automationProviderConnectionId:
            row.automation_provider_connection_id === null
              ? null
              : ProviderConnectionIdSchema.make(
                  row.automation_provider_connection_id
                ),
          automationStatus,
          contactId: ContactIdSchema.make(row.contact_id),
          currentStepId:
            row.current_step_id === null
              ? null
              : StepIdSchema.make(row.current_step_id),
          goal,
          hopDepth: row.hop_depth,
          organizationName: row.organization_name,
          postalAddress: row.postal_address,
          runId: AutomationRunIdSchema.make(row.run_id),
          status,
          steps,
          trackingDomain: row.tracking_domain,
          trigger,
          triggerContext,
          versionId: AutomationVersionIdSchema.make(row.version_id),
          wakeAt: toNullableUtc(row.wake_at),
        });
      }),

    completeWaitStep: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* completeWaitTx() {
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

              yield* db
                .execute(sql`
                    update automation_run_steps
                    set status = 'completed', executed_at = now()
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
                input.nextStepId
              );

              return true;
            })
          )
          .pipe(Effect.orDie)
      ),

    enterWaitStep: (input, onSchedule) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* enterWaitTx() {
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
                return false;
              }

              const inserted = yield* db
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

              if (inserted.length === 0) {
                return false;
              }

              yield* db
                .execute(sql`
                    update automation_runs
                    set status = 'waiting',
                      wake_at = ${DateTime.formatIso(input.wakeAt)},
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

              return true;
            })
          )
          .pipe(Effect.orDie)
      ),

    completeStepAndAdvance: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* completeStepTx() {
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
                return false;
              }

              const inserted = yield* db
                .insert(automationRunSteps)
                .values({
                  detail: input.detail,
                  organizationId: organization,
                  runId: input.runId,
                  status: input.status,
                  stepId: input.stepId,
                })
                .onConflictDoNothing({
                  target: [automationRunSteps.runId, automationRunSteps.stepId],
                })
                .returning({ stepId: automationRunSteps.stepId })
                .pipe(Effect.orDie);

              if (inserted.length > 0) {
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
              }

              yield* advanceRunCursor(
                db,
                organization,
                input.runId,
                input.nextStepId
              );

              return true;
            })
          )
          .pipe(Effect.orDie)
      ),

    completeExitStep: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* completeExitTx() {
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
                return false;
              }

              const inserted = yield* db
                .insert(automationRunSteps)
                .values({
                  detail: null,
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

              if (inserted.length > 0) {
                yield* applyStepCountDelta(
                  {
                    automationId: input.automationId,
                    enteredDelta: 1,
                    exitedDelta: 1,
                    organizationId: organization,
                    stepId: input.stepId,
                    versionId: input.versionId,
                  },
                  committedDeltas
                );
              }

              yield* db
                .execute(sql`
                    update automation_runs
                    set status = 'exited',
                      exit_reason = 'exit_step',
                      exit_detail = null,
                      current_step_id = null,
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    where organization_id = ${organization}
                      and id = ${input.runId}
                  `)
                .pipe(Effect.orDie);

              return true;
            })
          )
          .pipe(Effect.orDie)
      ),

    executeTagStep: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* tagStepTx() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock the Contact row FOR NO KEY UPDATE before locking automation_runs FOR UPDATE to match ContactsLive.remove's contacts -> child-table lock order and serialize MAX_TAGS_PER_CONTACT checks (preventing 40P01 deadlocks).
              const [foundContact] = yield* db
                .select({ id: contacts.id })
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
                return {
                  _tag: "already_executed",
                } satisfies MutationStepOutcome;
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

                return {
                  _tag: "already_executed",
                } satisfies MutationStepOutcome;
              }

              const [foundTag] =
                foundContact === undefined
                  ? []
                  : yield* db
                      .select({ id: tags.id })
                      .from(tags)
                      .where(
                        and(
                          eq(tags.organizationId, organization),
                          eq(tags.id, input.tagId)
                        )
                      )
                      .for("key share")
                      .pipe(Effect.orDie);

              let stepStatus: "completed" | "skipped" = "completed";
              let detail: string | null = null;
              let changed = false;

              if (foundContact === undefined) {
                stepStatus = "skipped";
                detail = "Contact no longer exists.";
              } else if (foundTag === undefined) {
                stepStatus = "skipped";
                detail = "Tag no longer exists.";
              } else if (input.action === "add") {
                const [counted] = yield* db
                  .select({ total: count() })
                  .from(contactTags)
                  .where(
                    and(
                      eq(contactTags.organizationId, organization),
                      eq(contactTags.contactId, input.contactId)
                    )
                  )
                  .pipe(Effect.orDie);

                const [already] = yield* db
                  .select({ tagId: contactTags.tagId })
                  .from(contactTags)
                  .where(
                    and(
                      eq(contactTags.organizationId, organization),
                      eq(contactTags.contactId, input.contactId),
                      eq(contactTags.tagId, input.tagId)
                    )
                  )
                  .pipe(Effect.orDie);

                if (
                  already === undefined &&
                  (counted?.total ?? 0) >= MAX_TAGS_PER_CONTACT
                ) {
                  stepStatus = "skipped";
                  detail = `Contact reached the maximum of ${MAX_TAGS_PER_CONTACT} tags.`;
                } else if (already === undefined) {
                  const inserted = yield* db
                    .insert(contactTags)
                    .values({
                      contactId: input.contactId,
                      organizationId: organization,
                      tagId: input.tagId,
                    })
                    .onConflictDoNothing({
                      target: [contactTags.contactId, contactTags.tagId],
                    })
                    .returning({ tagId: contactTags.tagId })
                    .pipe(Effect.orDie);

                  changed = inserted.length > 0;
                }
              } else {
                const deleted = yield* db
                  .delete(contactTags)
                  .where(
                    and(
                      eq(contactTags.organizationId, organization),
                      eq(contactTags.contactId, input.contactId),
                      eq(contactTags.tagId, input.tagId)
                    )
                  )
                  .returning({ tagId: contactTags.tagId })
                  .pipe(Effect.orDie);

                changed = deleted.length > 0;
              }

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
                } satisfies MutationStepOutcome;
              }

              return {
                _tag: "applied",
                changed,
              } satisfies MutationStepOutcome;
            })
          )
          .pipe(Effect.orDie)
      ),

    executeUpdateFieldStep: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* updateFieldStepTx() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock the Contact row FOR NO KEY UPDATE before locking automation_runs FOR UPDATE to match ContactsLive.remove's contacts -> child-table lock order (inserting into contact_field_values acquires FOR KEY SHARE on contacts via FK).
              const [foundContact] = yield* db
                .select({ id: contacts.id })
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
                return {
                  _tag: "already_executed",
                } satisfies MutationStepOutcome;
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

                return {
                  _tag: "already_executed",
                } satisfies MutationStepOutcome;
              }

              const [field] =
                foundContact === undefined
                  ? []
                  : yield* db
                      .select({
                        id: contactFields.id,
                        type: contactFields.type,
                      })
                      .from(contactFields)
                      .where(
                        and(
                          eq(contactFields.organizationId, organization),
                          eq(contactFields.key, input.fieldKey)
                        )
                      )
                      .for("key share")
                      .pipe(Effect.orDie);

              let stepStatus: "completed" | "skipped" = "completed";
              let detail: string | null = null;
              let changed = false;

              if (foundContact === undefined) {
                stepStatus = "skipped";
                detail = "Contact no longer exists.";
              } else if (field === undefined) {
                stepStatus = "skipped";
                detail = `Custom field "${input.fieldKey}" no longer exists.`;
              } else if (input.value === null) {
                const deleted = yield* db
                  .delete(contactFieldValues)
                  .where(
                    and(
                      eq(contactFieldValues.organizationId, organization),
                      eq(contactFieldValues.contactId, input.contactId),
                      eq(contactFieldValues.fieldId, field.id)
                    )
                  )
                  .returning({ fieldId: contactFieldValues.fieldId })
                  .pipe(Effect.orDie);

                changed = deleted.length > 0;
              } else {
                const fieldType = yield* decodeContactFieldType(
                  field.type
                ).pipe(Effect.orDie);

                const validated = validateContactFieldValue(
                  fieldType,
                  input.value
                );

                if (validated.ok) {
                  const rowValues = toContactFieldValueRow(
                    organization,
                    input.contactId,
                    field.id,
                    validated.value
                  );

                  const upserted = yield* db
                    .insert(contactFieldValues)
                    .values(rowValues)
                    .onConflictDoUpdate({
                      set: {
                        updatedAt: sql`now()`,
                        valueBoolean: sql`excluded.value_boolean`,
                        valueDate: sql`excluded.value_date`,
                        valueNumber: sql`excluded.value_number`,
                        valueText: sql`excluded.value_text`,
                      },
                      setWhere: sql`${contactFieldValues.valueText} is distinct from excluded.value_text or ${contactFieldValues.valueNumber} is distinct from excluded.value_number or ${contactFieldValues.valueDate} is distinct from excluded.value_date or ${contactFieldValues.valueBoolean} is distinct from excluded.value_boolean`,
                      target: [
                        contactFieldValues.contactId,
                        contactFieldValues.fieldId,
                      ],
                    })
                    .returning({ fieldId: contactFieldValues.fieldId })
                    .pipe(Effect.orDie);

                  changed = upserted.length > 0;
                } else {
                  stepStatus = "skipped";
                  ({ detail } = validated);
                }
              }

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
                } satisfies MutationStepOutcome;
              }

              return {
                _tag: "applied",
                changed,
              } satisfies MutationStepOutcome;
            })
          )
          .pipe(Effect.orDie)
      ),

    evaluateBranchCondition: (input) =>
      Effect.gen(function* evalBranch() {
        const organization = yield* currentOrganizationId;
        const { condition } = input;

        if (condition.kind === "clicked_step") {
          if (condition.url === null) {
            const { rows } = yield* db
              .execute(sql`
                  select 1
                  where exists (
                    select 1
                    from automation_deliveries
                    where organization_id = ${organization}
                      and run_id = ${input.runId}
                      and step_id = ${condition.stepId}
                      and human_clicked_at is not null
                  )
                  or exists (
                    select 1
                    from delivery_events
                    where organization_id = ${organization}
                      and automation_run_id = ${input.runId}
                      and automation_step_id = ${condition.stepId}
                      and kind = 'clicked'
                      and coalesce(click_classification, 'human') = 'human'
                  )
                  limit 1
                `)
              .pipe(Effect.orDie);

            return rows.length > 0;
          }

          const targetUrl = condition.url;

          const rawUrlHash = createHash("sha256")
            .update(targetUrl, "utf-8")
            .digest("hex");

          const canonicalUrl = canonicalizeTrackedClickUrl(targetUrl);

          const candidateHashes =
            canonicalUrl !== null && canonicalUrl !== targetUrl
              ? [
                  rawUrlHash,
                  createHash("sha256")
                    .update(canonicalUrl, "utf-8")
                    .digest("hex"),
                ]
              : [rawUrlHash];

          const { rows: hashRows } = yield* db
            .execute(sql`
                select 1
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${input.runId}
                  and step_id = ${condition.stepId}
                  and human_clicked_url_hashes && ${sql.param(candidateHashes)}::text[]
                limit 1
              `)
            .pipe(Effect.orDie);

          if (hashRows.length > 0) {
            return true;
          }

          const { rows: eventRows } = yield* db
            .execute<{ readonly url: string | null }>(sql`
                select distinct url
                from delivery_events
                where organization_id = ${organization}
                  and automation_run_id = ${input.runId}
                  and automation_step_id = ${condition.stepId}
                  and kind = 'clicked'
                  and url is not null
                  and coalesce(click_classification, 'human') = 'human'
              `)
            .pipe(Effect.orDie);

          return eventRows.some(
            (row) =>
              row.url !== null && matchesTrackedTriggerUrl(targetUrl, row.url)
          );
        }

        if (condition.kind === "opened_step") {
          if (condition.excludeMachineOpens) {
            const { rows } = yield* db
              .execute(sql`
                  select 1
                  where exists (
                    select 1
                    from automation_deliveries
                    where organization_id = ${organization}
                      and run_id = ${input.runId}
                      and step_id = ${condition.stepId}
                      and human_opened_at is not null
                  )
                  or exists (
                    select 1
                    from delivery_events
                    where organization_id = ${organization}
                      and automation_run_id = ${input.runId}
                      and automation_step_id = ${condition.stepId}
                      and kind = 'opened'
                      and coalesce(likely_machine_open, false) = false
                  )
                  limit 1
                `)
              .pipe(Effect.orDie);

            return rows.length > 0;
          }

          const { rows } = yield* db
            .execute(sql`
                select 1
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${input.runId}
                  and step_id = ${condition.stepId}
                  and opened_at is not null
                limit 1
              `)
            .pipe(Effect.orDie);

          return rows.length > 0;
        }

        if (condition.kind === "has_tag") {
          if (condition.tagId === null) {
            return false;
          }

          const { rows } = yield* db
            .execute(sql`
                select 1
                from contact_tags
                where organization_id = ${organization}
                  and contact_id = ${input.contactId}
                  and tag_id = ${condition.tagId}
                limit 1
              `)
            .pipe(Effect.orDie);

          return rows.length > 0;
        }

        if (condition.kind === "field_value") {
          if (condition.fieldKey === null) {
            return false;
          }

          const [row] = yield* db
            .select({
              type: contactFields.type,
              valueBoolean: contactFieldValues.valueBoolean,
              valueDate: contactFieldValues.valueDate,
              valueNumber: contactFieldValues.valueNumber,
              valueText: contactFieldValues.valueText,
            })
            .from(contactFields)
            .leftJoin(
              contactFieldValues,
              and(
                eq(
                  contactFieldValues.organizationId,
                  contactFields.organizationId
                ),
                eq(contactFieldValues.fieldId, contactFields.id),
                eq(contactFieldValues.contactId, input.contactId)
              )
            )
            .where(
              and(
                eq(contactFields.organizationId, organization),
                eq(contactFields.key, condition.fieldKey)
              )
            )
            .pipe(Effect.orDie);

          const actual =
            row === undefined ? null : extractContactFieldValue(row);

          return compareScalar(actual, condition.operator, condition.value);
        }

        const props = input.triggerContext.eventProperties ?? {};

        const actual = Object.hasOwn(props, condition.propertyKey)
          ? props[condition.propertyKey]
          : undefined;

        return compareScalar(actual, condition.operator, condition.value);
      }),
  } satisfies Pick<
    Automations["Service"],
    | "activeTriggerKinds"
    | "enrollMatching"
    | "enrollMatchingEventBatch"
    | "loadRun"
    | "completeWaitStep"
    | "enterWaitStep"
    | "completeStepAndAdvance"
    | "completeExitStep"
    | "executeTagStep"
    | "executeUpdateFieldStep"
    | "evaluateBranchCondition"
  >;

  return methods;
};
