import { currentOrganizationId } from "@repo/core";
import type {
  Automations,
  CredentialCipher,
  SendStepClaimResult,
  SendStepPreflightResult,
} from "@repo/core";
import {
  BrandKitSchema,
  newAutomationDeliveryId,
  resolveRecipientLocale,
} from "@repo/domain";
import type {
  AutomationId,
  AutomationTrigger,
  AutomationVersionId,
  ContactId,
  StepId,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { groupContactFieldValuesByContact } from "../../helpers/contact-field-values.ts";
import {
  findSuppressedKeysByEmail,
  getOrCreateOrganizationSuppressionHashKey,
} from "../../helpers/suppression-hash.ts";
import { suppressAddressForFeedback } from "../../helpers/suppression-rules.ts";
import {
  automationRunSteps,
  contactFields,
  contactFieldValues,
} from "../../schema.ts";
import { toNullableUtc } from "./shared.ts";
import type { StepCountDelta } from "./step-counts.ts";
import { advanceRunCursor } from "./step-counts.ts";

const STALE_SEND_CLAIM_MS = 120_000;

const decodeBrandKit = Schema.decodeUnknownEffect(BrandKitSchema);

interface ClaimSendSnapshot {
  readonly automation_status: string | null;
  readonly contact_click_profiling_allowed: boolean | null;
  readonly contact_email: string | null;
  readonly contact_email_hash: string | null;
  readonly contact_id: string | null;
  readonly contact_is_snoozed: boolean;
  readonly contact_open_pixel_allowed: boolean | null;
  readonly contact_opted_out_at: Date | null;
  readonly existing_step_executed_at: Date | null;
  readonly existing_step_status: string | null;
  readonly has_trigger_list_sub: boolean;
  readonly is_suppressed: boolean;
  readonly org_brand_kit: unknown;
  readonly org_legal_footer: string | null;
  readonly org_name: string;
  readonly org_postal_address: string | null;
  readonly org_public_pages_domain: string | null;
  readonly org_public_pages_domain_verified_at: Date | null;
  readonly org_recipient_locale: string;
  readonly org_suspended_at: Date | null;
  readonly org_tracking_domain: string | null;
  readonly org_tracking_domain_verified_at: Date | null;
  readonly org_tracking_privacy_profile: string;
  readonly run_current_step_id: string | null;
  readonly run_status: string | null;
  readonly subscribed_count: number;
  readonly total_sub_count: number;
}

const isSendStepConsented = (
  snapshot: ClaimSendSnapshot,
  trigger: AutomationTrigger
) => {
  if (
    snapshot.contact_opted_out_at !== null ||
    snapshot.contact_is_snoozed ||
    snapshot.is_suppressed
  ) {
    return false;
  }

  if (trigger.kind === "list_joined") {
    return snapshot.has_trigger_list_sub;
  }

  if (snapshot.subscribed_count >= 1) {
    return true;
  }

  return trigger.kind === "event_recorded" && snapshot.total_sub_count === 0;
};

const evaluateClaimSendSnapshot = (
  snapshot: ClaimSendSnapshot | undefined,
  stepId: StepId,
  trigger: AutomationTrigger,
  nowMs: number
) => {
  if (snapshot === undefined || snapshot.org_suspended_at !== null) {
    return { _tag: "return", result: { _tag: "suspended" } as const } as const;
  }

  if (
    snapshot.run_status !== "running" ||
    snapshot.automation_status !== "active" ||
    snapshot.run_current_step_id !== stepId
  ) {
    return {
      _tag: "return",
      result: { _tag: "not_runnable" } as const,
    } as const;
  }

  if (
    snapshot.existing_step_status === "completed" ||
    snapshot.existing_step_status === "skipped"
  ) {
    return {
      _tag: "return",
      result: { _tag: "already_executed" } as const,
    } as const;
  }

  if (snapshot.existing_step_status === "failed") {
    return {
      _tag: "return",
      result: { _tag: "not_runnable" } as const,
    } as const;
  }

  if (snapshot.existing_step_status !== null) {
    const isStale =
      snapshot.existing_step_executed_at !== null &&
      nowMs - snapshot.existing_step_executed_at.getTime() >
        STALE_SEND_CLAIM_MS;

    return isStale
      ? ({ _tag: "fail_stale" } as const)
      : ({ _tag: "return", result: { _tag: "in_flight" } as const } as const);
  }

  if (snapshot.contact_id === null || snapshot.contact_email === null) {
    return {
      _tag: "return",
      result: { _tag: "not_runnable" } as const,
    } as const;
  }

  if (!isSendStepConsented(snapshot, trigger)) {
    return { _tag: "block_consent" } as const;
  }

  return {
    _tag: "proceed",
    contactEmail: snapshot.contact_email,
    snapshot,
  } as const;
};

const shouldRecordSendFailure = (input: {
  readonly claimedByCaller: boolean | undefined;
  readonly existingStepStatus: string | undefined;
  readonly isCurrentStep: boolean;
  readonly runStatus: string;
}) => {
  if (
    input.existingStepStatus !== undefined &&
    input.existingStepStatus !== "waiting"
  ) {
    return false;
  }

  if (
    input.existingStepStatus === "waiting" &&
    input.claimedByCaller === false
  ) {
    return false;
  }

  const inFlightSend = input.existingStepStatus === "waiting";

  return inFlightSend || (input.runStatus === "running" && input.isCurrentStep);
};

export const makeSendMethods = (deps: {
  readonly applyStepCountDelta: (
    delta: StepCountDelta,
    committedDeltas: StepCountDelta[]
  ) => Effect.Effect<void>;
  readonly cipher: CredentialCipher["Service"];
  readonly coalesceStepCounts: boolean;
  readonly db: EffectPgDatabase;
  readonly random: SecureRandom.SecureRandom["Service"];
  readonly withCommittedStepCounts: <A, E, R>(
    run: (committedDeltas: StepCountDelta[]) => Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, R>;
}) => {
  const {
    applyStepCountDelta,
    cipher,
    coalesceStepCounts,
    db,
    random,
    withCommittedStepCounts,
  } = deps;

  const evaluateSendStepTx = (
    input: {
      readonly automationId: AutomationId;
      readonly contactId: ContactId;
      readonly runId: string;
      readonly stepId: StepId;
      readonly trigger: AutomationTrigger;
      readonly versionId: AutomationVersionId;
    },
    committedDeltas: StepCountDelta[]
  ) =>
    Effect.gen(function* evalSendStep() {
      const organization = yield* currentOrganizationId;

      const triggerListId =
        input.trigger.kind === "list_joined" ? input.trigger.listId : null;

      // WARNING: `org` locks `organizations for share` first and `run_row` locks `automation_runs for update` second, preserving exact lock order while collapsing org, run, existing-step, contact, suppression, and subscription consent reads into one statement.
      const { rows: snapshotRows } = yield* db
        .execute<ClaimSendSnapshot>(sql`
          with org as materialized (
            select
              id,
              brand_kit_json,
              legal_footer,
              name,
              postal_address,
              public_pages_domain,
              public_pages_domain_verified_at,
              recipient_locale,
              suspended_at,
              tracking_domain,
              tracking_domain_verified_at,
              tracking_privacy_profile
            from organizations
            where id = ${organization}
            for share
          ),
          run_row as materialized (
            select
              ar.status,
              ar.current_step_id,
              a.status as automation_status
            from automation_runs ar
            join automations a
              on a.organization_id = ar.organization_id
              and a.id = ar.automation_id
            where ar.organization_id = ${organization}
              and ar.id = ${input.runId}
              and exists (select 1 from org where suspended_at is null)
            for update of ar
          )
          select
            o.brand_kit_json as org_brand_kit,
            o.legal_footer as org_legal_footer,
            o.name as org_name,
            o.postal_address as org_postal_address,
            o.public_pages_domain as org_public_pages_domain,
            o.public_pages_domain_verified_at as org_public_pages_domain_verified_at,
            o.recipient_locale as org_recipient_locale,
            o.suspended_at as org_suspended_at,
            o.tracking_domain as org_tracking_domain,
            o.tracking_domain_verified_at as org_tracking_domain_verified_at,
            o.tracking_privacy_profile as org_tracking_privacy_profile,
            r.status as run_status,
            r.current_step_id as run_current_step_id,
            r.automation_status,
            rs.status as existing_step_status,
            rs.executed_at as existing_step_executed_at,
            c.id as contact_id,
            coalesce(c.snoozed_until > now(), false) as contact_is_snoozed,
            c.email as contact_email,
            c.email_hash as contact_email_hash,
            c.open_pixel_allowed as contact_open_pixel_allowed,
            c.click_profiling_allowed as contact_click_profiling_allowed,
            c.opted_out_at as contact_opted_out_at,
            case
              when c.id is null or c.opted_out_at is not null then false
              else exists (
                select 1
                from suppressions s
                where s.organization_id = ${organization}
                  and (
                    lower(s.email) = lower(c.email)
                    or (
                      s.email_hash is not null
                      and c.email_hash is not null
                      and s.email_hash = c.email_hash
                    )
                  )
              )
            end as is_suppressed,
            case
              when c.id is null or ${triggerListId}::text is null then false
              else exists (
                select 1
                from subscriptions sub
                where sub.organization_id = ${organization}
                  and sub.contact_id = c.id
                  and sub.list_id = ${triggerListId}
                  and sub.status = 'subscribed'
                  and (sub.consent_expires_at is null or sub.consent_expires_at > now())
              )
            end as has_trigger_list_sub,
            coalesce(sub_counts.total_count, 0)::int as total_sub_count,
            coalesce(sub_counts.subscribed_count, 0)::int as subscribed_count
          from org o
          left join run_row r on true
          left join automation_run_steps rs
            on rs.organization_id = ${organization}
            and rs.run_id = ${input.runId}
            and rs.step_id = ${input.stepId}
          left join contacts c
            on c.organization_id = ${organization}
            and c.id = ${input.contactId}
          left join lateral (
            select
              count(*)::int as total_count,
              (count(*) filter (where status = 'subscribed' and (consent_expires_at is null or consent_expires_at > now())))::int as subscribed_count
            from subscriptions sub
            where ${triggerListId}::text is null
              and c.id is not null
              and sub.organization_id = ${organization}
              and sub.contact_id = c.id
          ) sub_counts on true
        `)
        .pipe(Effect.orDie);

      const [rawSnapshot] = snapshotRows;
      let snapshot = rawSnapshot;

      if (
        snapshot !== undefined &&
        !snapshot.is_suppressed &&
        snapshot.contact_id !== null &&
        snapshot.contact_email !== null &&
        snapshot.contact_email_hash === null &&
        snapshot.contact_opted_out_at === null
      ) {
        const suppressedKeys = yield* findSuppressedKeysByEmail(
          db,
          cipher,
          organization,
          [{ email: snapshot.contact_email, key: snapshot.contact_id }]
        );

        if (suppressedKeys.size > 0) {
          snapshot = { ...snapshot, is_suppressed: true };
        }
      }

      const now = yield* DateTime.now;

      const decision = evaluateClaimSendSnapshot(
        snapshot,
        input.stepId,
        input.trigger,
        DateTime.toEpochMillis(now)
      );

      if (decision._tag === "return") {
        return {
          _tag: "return" as const,
          organization,
          result: decision.result,
        };
      }

      if (decision._tag === "fail_stale") {
        yield* db
          .execute(sql`
            update automation_run_steps
            set status = 'failed',
              detail = 'Send attempt timed out before provider confirmation.',
              executed_at = now()
            where organization_id = ${organization}
              and run_id = ${input.runId}
              and step_id = ${input.stepId}
              and status = 'waiting'
          `)
          .pipe(Effect.orDie);

        yield* applyStepCountDelta(
          {
            automationId: input.automationId,
            enteredDelta: 1,
            exitedDelta: 1,
            failedDelta: 1,
            organizationId: organization,
            stepId: input.stepId,
            versionId: input.versionId,
          },
          committedDeltas
        );

        yield* db
          .execute(sql`
            update automation_runs
            set status = 'failed',
              current_step_id = null,
              wake_at = null,
              completed_at = now(),
              updated_at = now()
            where organization_id = ${organization}
              and id = ${input.runId}
              and status = 'running'
          `)
          .pipe(Effect.orDie);

        return {
          _tag: "return" as const,
          organization,
          result: { _tag: "not_runnable" as const },
        };
      }

      if (decision._tag === "block_consent") {
        const inserted = yield* db
          .insert(automationRunSteps)
          .values({
            detail: "Contact no longer consents, opted out, or is suppressed.",
            organizationId: organization,
            runId: input.runId,
            status: "skipped",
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
              exit_reason = 'consent_blocked',
              exit_detail = 'Contact no longer consents, opted out, or is suppressed.',
              current_step_id = null,
              wake_at = null,
              completed_at = now(),
              updated_at = now()
            where organization_id = ${organization}
              and id = ${input.runId}
          `)
          .pipe(Effect.orDie);

        return {
          _tag: "return" as const,
          organization,
          result: { _tag: "blocked_consent" as const },
        };
      }

      return {
        _tag: "proceed" as const,
        contactEmail: decision.contactEmail,
        organization,
        snapshot: decision.snapshot,
      };
    });

  return {
    preflightSendStep: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* preflightSendTx() {
              const outcome = yield* evaluateSendStepTx(input, committedDeltas);

              if (outcome._tag === "return") {
                return outcome.result satisfies SendStepPreflightResult;
              }

              return { _tag: "ready" } satisfies SendStepPreflightResult;
            })
          )
          .pipe(Effect.orDie)
      ),

    claimSendStep: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* claimSendTx() {
              const outcome = yield* evaluateSendStepTx(input, committedDeltas);

              if (outcome._tag === "return") {
                return outcome.result satisfies SendStepClaimResult;
              }

              const {
                contactEmail,
                organization,
                snapshot: readySnapshot,
              } = outcome;

              // WARNING: PK (run_id, step_id) guarantees at most one worker can ever claim and send this Send Step in this Run (ADR 0026).
              const claimed = yield* db
                .insert(automationRunSteps)
                .values({
                  detail: "Sending",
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

              if (claimed.length === 0) {
                return {
                  _tag: "in_flight",
                } satisfies SendStepClaimResult;
              }

              const contactFieldsMap =
                input.loadContactFields === false
                  ? new Map<string, Record<string, never>>()
                  : groupContactFieldValuesByContact(
                      yield* db
                        .select({
                          contactId: contactFieldValues.contactId,
                          key: contactFields.key,
                          type: contactFields.type,
                          valueBoolean: contactFieldValues.valueBoolean,
                          valueDate: contactFieldValues.valueDate,
                          valueNumber: contactFieldValues.valueNumber,
                          valueText: contactFieldValues.valueText,
                        })
                        .from(contactFieldValues)
                        .innerJoin(
                          contactFields,
                          and(
                            eq(
                              contactFields.organizationId,
                              contactFieldValues.organizationId
                            ),
                            eq(contactFields.id, contactFieldValues.fieldId)
                          )
                        )
                        .where(
                          and(
                            eq(contactFieldValues.organizationId, organization),
                            eq(contactFieldValues.contactId, input.contactId)
                          )
                        )
                        .pipe(Effect.orDie)
                    );

              const brandKit =
                readySnapshot.org_brand_kit === null ||
                readySnapshot.org_brand_kit === undefined
                  ? null
                  : yield* decodeBrandKit(readySnapshot.org_brand_kit).pipe(
                      Effect.orDie
                    );

              return {
                _tag: "claimed",
                brandKit,
                clickProfilingAllowed:
                  readySnapshot.contact_click_profiling_allowed ?? null,
                contactEmail,
                contactFields: contactFieldsMap.get(input.contactId) ?? {},
                legalFooter: readySnapshot.org_legal_footer,
                openPixelAllowed:
                  readySnapshot.contact_open_pixel_allowed ?? null,
                organizationName: readySnapshot.org_name,
                postalAddress: readySnapshot.org_postal_address,
                publicPagesDomain: readySnapshot.org_public_pages_domain,
                publicPagesDomainVerifiedAt: toNullableUtc(
                  readySnapshot.org_public_pages_domain_verified_at
                ),
                recipientLocale: resolveRecipientLocale(
                  readySnapshot.org_recipient_locale
                ),
                trackingDomain: readySnapshot.org_tracking_domain,
                trackingDomainVerifiedAt: toNullableUtc(
                  readySnapshot.org_tracking_domain_verified_at
                ),
                trackingPrivacyProfile:
                  readySnapshot.org_tracking_privacy_profile ===
                  "strict_default_off"
                    ? "strict_default_off"
                    : "standard",
              } satisfies SendStepClaimResult;
            })
          )
          .pipe(Effect.orDie)
      ),

    releaseSendStepClaim: (input) =>
      Effect.gen(function* releaseClaim() {
        const organization = yield* currentOrganizationId;

        yield* db
          .execute(sql`
              delete from automation_run_steps
              where organization_id = ${organization}
                and run_id = ${input.runId}
                and step_id = ${input.stepId}
                and status = 'waiting'
                and not exists (
                  select 1 from automation_deliveries ad
                  where ad.organization_id = ${organization}
                    and ad.run_id = ${input.runId}
                    and ad.step_id = ${input.stepId}
                )
            `)
          .pipe(Effect.orDie);
      }),

    recordSendStepSent: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        db
          .transaction(() =>
            Effect.gen(function* recordSentTx() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock the Contact row FOR KEY SHARE before locking automation_runs FOR UPDATE to match ContactsLive.remove's contacts -> child-table lock order (inserting into contact_engagement acquires FOR KEY SHARE on contacts via FK).
              yield* db
                .execute(sql`
                    select id
                    from contacts
                    where organization_id = ${organization}
                      and id = ${input.contactId}
                    for key share
                  `)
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

              if (run === undefined) {
                return false;
              }

              const sentAtIso = DateTime.formatIso(input.sentAt);

              const deliveryId = yield* newAutomationDeliveryId.pipe(
                Effect.provideService(SecureRandom.SecureRandom, random)
              );

              const messageId =
                input.providerMessageId.length > 0
                  ? input.providerMessageId
                  : null;

              const enteredDelta =
                run.status === "exited" || run.status === "failed" ? 0 : 1;

              const { rows: sentResultRows } = yield* (
                coalesceStepCounts
                  ? db.execute<{ readonly inserted: boolean }>(sql`
                        with updated_step as (
                          update automation_run_steps
                          set status = 'completed',
                            detail = null,
                            executed_at = ${sentAtIso}::timestamptz
                          where organization_id = ${organization}
                            and run_id = ${input.runId}
                            and step_id = ${input.stepId}
                            and status = 'waiting'
                          returning 1
                        ),
                        inserted_delivery as (
                          insert into automation_deliveries (
                            organization_id,
                            run_id,
                            step_id,
                            delivery_id,
                            contact_id,
                            email,
                            provider_message_id,
                            sent_at
                          )
                          select
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${deliveryId},
                            ${input.contactId},
                            ${input.contactEmail},
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          where exists (select 1 from updated_step)
                          on conflict (run_id, step_id) do nothing
                          returning step_id
                        ),
                        events as (
                          insert into delivery_events (
                            organization_id,
                            automation_run_id,
                            automation_step_id,
                            contact_id,
                            kind,
                            provider_message_id,
                            occurred_at
                          )
                          select
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${input.contactId},
                            'sent',
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          from inserted_delivery
                        ),
                        engagement as (
                          insert into contact_engagement (
                            organization_id,
                            contact_id,
                            sent_count,
                            last_sent_at
                          )
                          select
                            ${organization},
                            c.id,
                            1,
                            ${sentAtIso}::timestamptz
                          from contacts as c
                          where c.organization_id = ${organization}
                            and c.id = ${input.contactId}
                            and exists (select 1 from inserted_delivery)
                          on conflict (contact_id) do update
                            set sent_count = contact_engagement.sent_count + 1,
                              last_sent_at = greatest(
                                coalesce(contact_engagement.last_sent_at, ${sentAtIso}::timestamptz),
                                ${sentAtIso}::timestamptz
                              ),
                              updated_at = now()
                        )
                        select exists (select 1 from inserted_delivery) as inserted
                      `)
                  : db.execute<{ readonly inserted: boolean }>(sql`
                        with updated_step as (
                          update automation_run_steps
                          set status = 'completed',
                            detail = null,
                            executed_at = ${sentAtIso}::timestamptz
                          where organization_id = ${organization}
                            and run_id = ${input.runId}
                            and step_id = ${input.stepId}
                            and status = 'waiting'
                          returning 1
                        ),
                        inserted_delivery as (
                          insert into automation_deliveries (
                            organization_id,
                            run_id,
                            step_id,
                            delivery_id,
                            contact_id,
                            email,
                            provider_message_id,
                            sent_at
                          )
                          select
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${deliveryId},
                            ${input.contactId},
                            ${input.contactEmail},
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          where exists (select 1 from updated_step)
                          on conflict (run_id, step_id) do nothing
                          returning step_id
                        ),
                        events as (
                          insert into delivery_events (
                            organization_id,
                            automation_run_id,
                            automation_step_id,
                            contact_id,
                            kind,
                            provider_message_id,
                            occurred_at
                          )
                          select
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${input.contactId},
                            'sent',
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          from inserted_delivery
                        ),
                        engagement as (
                          insert into contact_engagement (
                            organization_id,
                            contact_id,
                            sent_count,
                            last_sent_at
                          )
                          select
                            ${organization},
                            c.id,
                            1,
                            ${sentAtIso}::timestamptz
                          from contacts as c
                          where c.organization_id = ${organization}
                            and c.id = ${input.contactId}
                            and exists (select 1 from inserted_delivery)
                          on conflict (contact_id) do update
                            set sent_count = contact_engagement.sent_count + 1,
                              last_sent_at = greatest(
                                coalesce(contact_engagement.last_sent_at, ${sentAtIso}::timestamptz),
                                ${sentAtIso}::timestamptz
                              ),
                              updated_at = now()
                        ),
                        step_counts as (
                          insert into automation_step_counts (
                            organization_id,
                            automation_id,
                            version_id,
                            step_id,
                            entered,
                            waiting,
                            sent,
                            exited
                          )
                          select
                            ${organization},
                            ${input.automationId},
                            ${input.versionId},
                            ${input.stepId},
                            ${enteredDelta}::int,
                            0,
                            1,
                            0
                          from inserted_delivery
                          on conflict (organization_id, version_id, step_id) do update
                            set entered = automation_step_counts.entered + ${enteredDelta}::int,
                              sent = automation_step_counts.sent + 1,
                              updated_at = now()
                        )
                        select exists (select 1 from inserted_delivery) as inserted
                      `)
              ).pipe(Effect.orDie);

              if (sentResultRows[0]?.inserted !== true) {
                return false;
              }

              if (coalesceStepCounts) {
                committedDeltas.push({
                  automationId: input.automationId,
                  enteredDelta,
                  organizationId: organization,
                  sentDelta: 1,
                  stepId: input.stepId,
                  versionId: input.versionId,
                });
              }

              if (run.current_step_id !== input.stepId) {
                return false;
              }

              if (run.status === "running") {
                yield* advanceRunCursor(
                  db,
                  organization,
                  input.runId,
                  input.nextStepId
                );

                return input.nextStepId !== null;
              }

              if (run.status === "paused") {
                yield* input.nextStepId === null
                  ? advanceRunCursor(db, organization, input.runId, null)
                  : db
                      .execute(sql`
                          update automation_runs
                          set current_step_id = ${input.nextStepId},
                            wake_at = null,
                            updated_at = now()
                          where organization_id = ${organization}
                            and id = ${input.runId}
                            and status = 'paused'
                        `)
                      .pipe(Effect.orDie);

                return false;
              }

              return false;
            })
          )
          .pipe(Effect.orDie)
      ),

    recordSendStepFailed: (input) =>
      withCommittedStepCounts((committedDeltas) =>
        Effect.gen(function* recordFailedOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey =
            input.syncBounce === undefined
              ? null
              : yield* getOrCreateOrganizationSuppressionHashKey(
                  db,
                  cipher,
                  random,
                  organization
                );

          return yield* db
            .transaction(() =>
              Effect.gen(function* recordFailedTx() {
                if (input.syncBounce !== undefined) {
                  // WARNING: lock the Contact row FOR KEY SHARE before locking automation_runs FOR UPDATE to match ContactsLive.remove's contacts -> child-table lock order (inserting into contact_engagement acquires FOR KEY SHARE on contacts via FK).
                  yield* db
                    .execute(sql`
                    select id
                    from contacts
                    where organization_id = ${organization}
                      and id = ${input.syncBounce.contactId}
                    for key share
                  `)
                    .pipe(Effect.orDie);
                }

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

                if (run === undefined) {
                  return;
                }

                const [existingStep] = yield* db
                  .select({ status: automationRunSteps.status })
                  .from(automationRunSteps)
                  .where(
                    and(
                      eq(automationRunSteps.runId, input.runId),
                      eq(automationRunSteps.stepId, input.stepId)
                    )
                  )
                  .pipe(Effect.orDie);

                const recordSyncBounce = () =>
                  Effect.gen(function* persistSyncBounce() {
                    if (input.syncBounce === undefined) {
                      return;
                    }

                    const { contactEmail, contactId, kind } = input.syncBounce;
                    const isHardBounce = kind === "hard-bounce";
                    const eventKind = isHardBounce ? "bounced" : "soft-bounced";

                    const hardBouncedAtSql = isHardBounce
                      ? sql`now()`
                      : sql`null`;

                    const softBouncedAtSql = isHardBounce
                      ? sql`null`
                      : sql`now()`;

                    const { rows: insertedDelivery } = yield* db
                      .execute(sql`
                      insert into automation_deliveries (
                        organization_id,
                        run_id,
                        step_id,
                        contact_id,
                        email,
                        provider_message_id,
                        hard_bounced_at,
                        soft_bounced_at
                      )
                      values (
                        ${organization},
                        ${input.runId},
                        ${input.stepId},
                        ${contactId},
                        ${contactEmail},
                        null,
                        ${hardBouncedAtSql},
                        ${softBouncedAtSql}
                      )
                      on conflict (run_id, step_id) do nothing
                      returning 1
                    `)
                      .pipe(Effect.orDie);

                    if (insertedDelivery.length === 0) {
                      return;
                    }

                    yield* db
                      .execute(sql`
                      insert into delivery_events (
                        organization_id,
                        automation_run_id,
                        automation_step_id,
                        contact_id,
                        kind,
                        provider_message_id
                      )
                      values (
                        ${organization},
                        ${input.runId},
                        ${input.stepId},
                        ${contactId},
                        ${eventKind},
                        null
                      )
                    `)
                      .pipe(Effect.orDie);

                    yield* db
                      .execute(sql`
                      insert into contact_engagement (
                        organization_id,
                        contact_id,
                        bounced_count
                      )
                      select ${organization}, c.id, 1
                      from contacts as c
                      where c.organization_id = ${organization}
                        and c.id = ${contactId}
                      on conflict (contact_id) do update
                        set bounced_count = contact_engagement.bounced_count + 1,
                          updated_at = now()
                    `)
                      .pipe(Effect.orDie);

                    yield* suppressAddressForFeedback(
                      db,
                      orgKey ??
                        (yield* Effect.die(
                          new Error("Missing suppression orgKey")
                        )),
                      random,
                      organization,
                      contactEmail,
                      kind
                    ).pipe(Effect.orDie);
                  });

                const isCurrentStep = run.current_step_id === input.stepId;

                if (
                  !shouldRecordSendFailure({
                    claimedByCaller: input.claimedByCaller,
                    existingStepStatus: existingStep?.status,
                    isCurrentStep,
                    runStatus: run.status,
                  })
                ) {
                  if (
                    input.claimedByCaller &&
                    existingStep?.status === "failed"
                  ) {
                    yield* recordSyncBounce();
                  }

                  return;
                }

                const shouldTransitionRun =
                  (run.status === "running" || run.status === "paused") &&
                  isCurrentStep;

                yield* db
                  .insert(automationRunSteps)
                  .values({
                    detail: input.detail,
                    organizationId: organization,
                    runId: input.runId,
                    status: "failed",
                    stepId: input.stepId,
                  })
                  .onConflictDoUpdate({
                    set: {
                      detail: input.detail,
                      executedAt: sql`now()`,
                      status: "failed",
                    },
                    target: [
                      automationRunSteps.runId,
                      automationRunSteps.stepId,
                    ],
                  })
                  .pipe(Effect.orDie);

                yield* applyStepCountDelta(
                  {
                    automationId: input.automationId,
                    enteredDelta: run.status === "exited" ? 0 : 1,
                    exitedDelta: shouldTransitionRun ? 1 : 0,
                    failedDelta: 1,
                    organizationId: organization,
                    stepId: input.stepId,
                    versionId: input.versionId,
                  },
                  committedDeltas
                );

                if (shouldTransitionRun) {
                  yield* db
                    .execute(sql`
                    update automation_runs
                    set status = 'failed',
                      current_step_id = null,
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    where organization_id = ${organization}
                      and id = ${input.runId}
                      and status in ('running', 'paused')
                  `)
                    .pipe(Effect.orDie);
                }

                yield* recordSyncBounce();
              })
            )
            .pipe(Effect.orDie);
        })
      ),

    advancePastExecutedStep: (input) =>
      db
        .transaction(() =>
          Effect.gen(function* advancePastTx() {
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
              return;
            }

            yield* advanceRunCursor(
              db,
              organization,
              input.runId,
              input.nextStepId
            );
          })
        )
        .pipe(Effect.orDie),
  } satisfies Pick<
    Automations["Service"],
    | "preflightSendStep"
    | "claimSendStep"
    | "releaseSendStepClaim"
    | "recordSendStepSent"
    | "recordSendStepFailed"
    | "advancePastExecutedStep"
  >;
};
