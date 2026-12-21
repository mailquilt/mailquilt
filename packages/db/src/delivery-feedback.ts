import {
  currentOrganizationId,
  DeliveryFeedback,
  messageIdCandidates,
} from "@repo/core";
import type {
  AutoPausedCampaign,
  DeliveryFeedbackTarget,
  ProviderFeedbackKind,
} from "@repo/core";
import {
  CampaignIdSchema,
  evaluateDeliveryHealth,
  newSuppressionId,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { contactConsentEvents } from "./schema.ts";
import { suppressAddressForFeedback } from "./suppression-rules.ts";

const SNS_EXPIRY_DELETE_BATCH_SIZE = 5000;

const POSTMARK_TEST_PROBE_MESSAGE_ID = "00000000-0000-0000-0000-000000000000";

const matchesExpectedRecipient = (
  email: string | null,
  expectedRecipient: string | undefined
) =>
  expectedRecipient === undefined ||
  (email !== null && email.toLowerCase() === expectedRecipient.toLowerCase());

const EVENT_KIND = {
  complaint: "complained",
  "hard-bounce": "bounced",
  "soft-bounce": "soft-bounced",
} as const satisfies Record<ProviderFeedbackKind, string>;

interface FeedbackTimestamps {
  readonly hard_bounced_at: Date | null;
  readonly soft_bounced_at: Date | null;
  readonly complained_at: Date | null;
}

interface RecipientRow extends FeedbackTimestamps {
  readonly campaign_id: string;
  readonly contact_id: string;
  readonly email: string | null;
  readonly provider_message_id: string | null;
}

interface ConfirmationDeliveryRow extends FeedbackTimestamps {
  readonly provider_message_id: string;
  readonly email: string;
}

interface TransactionalMessageRow extends FeedbackTimestamps {
  readonly id: string;
  readonly to_email: string;
}

interface AutomationDeliveryRow extends FeedbackTimestamps {
  readonly run_id: string;
  readonly step_id: string;
  readonly contact_id: string;
  readonly email: string;
  readonly provider_message_id: string | null;
}

interface UnsubscribeRecipientRow {
  readonly campaign_id: string;
  readonly contact_id: string;
  readonly email: string | null;
  readonly provider_message_id: string | null;
  readonly unsubscribed_at: Date | null;
}

interface UnsubscribeAutomationDeliveryRow {
  readonly run_id: string;
  readonly step_id: string;
  readonly contact_id: string;
  readonly email: string;
  readonly provider_message_id: string | null;
  readonly unsubscribed_at: Date | null;
}

interface ContactOptOutRow {
  readonly email: string;
  readonly id: string;
  readonly opted_out_at: Date | null;
}

const alreadyRecorded = (
  row: FeedbackTimestamps,
  kind: ProviderFeedbackKind
) => {
  if (kind === "hard-bounce") {
    return row.hard_bounced_at !== null;
  }

  if (kind === "soft-bounce") {
    return row.soft_bounced_at !== null;
  }

  return row.complained_at !== null;
};

/**
 * Bounces and complaints in Postgres, scoped to the request's
 * `CurrentOrganization`. Each SNS message is recorded in one transaction:
 * its ID, the delivery event, Campaign totals, Contact engagement and any
 * Suppression, so a failure leaves nothing and SNS's next try records it
 * whole. An email has at most one event of each kind, tracked on
 * `campaign_recipients` so duplicates stay idempotent even after old
 * `delivery_events` partitions drop. A failed query is a defect.
 */
export const DeliveryFeedbackLive = Layer.effect(
  DeliveryFeedback,
  Effect.gen(function* deliveryFeedbackRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const markRecipient = (
      organization: OrganizationId,
      recipient: RecipientRow,
      kind: ProviderFeedbackKind
    ) => {
      if (kind === "hard-bounce") {
        return db.execute(sql`
          update campaign_recipients
          set hard_bounced_at = now()
          where organization_id = ${organization}
            and campaign_id = ${recipient.campaign_id}
            and contact_id = ${recipient.contact_id}
        `);
      }

      if (kind === "soft-bounce") {
        return db.execute(sql`
          update campaign_recipients
          set soft_bounced_at = now()
          where organization_id = ${organization}
            and campaign_id = ${recipient.campaign_id}
            and contact_id = ${recipient.contact_id}
        `);
      }

      return db.execute(sql`
        update campaign_recipients
        set complained_at = now()
        where organization_id = ${organization}
          and campaign_id = ${recipient.campaign_id}
          and contact_id = ${recipient.contact_id}
      `);
    };

    const markConfirmationDelivery = (
      organization: OrganizationId,
      delivery: ConfirmationDeliveryRow,
      kind: ProviderFeedbackKind
    ) => {
      if (kind === "hard-bounce") {
        return db.execute(sql`
          update confirmation_deliveries
          set hard_bounced_at = now()
          where organization_id = ${organization}
            and provider_message_id = ${delivery.provider_message_id}
        `);
      }

      if (kind === "soft-bounce") {
        return db.execute(sql`
          update confirmation_deliveries
          set soft_bounced_at = now()
          where organization_id = ${organization}
            and provider_message_id = ${delivery.provider_message_id}
        `);
      }

      return db.execute(sql`
        update confirmation_deliveries
        set complained_at = now()
        where organization_id = ${organization}
          and provider_message_id = ${delivery.provider_message_id}
      `);
    };

    const recordForConfirmation = (
      organization: OrganizationId,
      delivery: ConfirmationDeliveryRow | undefined,
      kind: ProviderFeedbackKind
    ) =>
      Effect.gen(function* recordForConfirmationDelivery() {
        if (delivery === undefined || alreadyRecorded(delivery, kind)) {
          return;
        }

        yield* markConfirmationDelivery(organization, delivery, kind);
        yield* suppressAddressForFeedback(
          db,
          random,
          organization,
          delivery.email,
          kind
        );
      });

    const markTransactionalMessage = (
      organization: OrganizationId,
      message: TransactionalMessageRow,
      kind: ProviderFeedbackKind
    ) => {
      if (kind === "hard-bounce") {
        return db.execute(sql`
          update transactional_messages
          set hard_bounced_at = now(),
              updated_at = now()
          where organization_id = ${organization}
            and id = ${message.id}
        `);
      }

      if (kind === "soft-bounce") {
        return db.execute(sql`
          update transactional_messages
          set soft_bounced_at = now(),
              updated_at = now()
          where organization_id = ${organization}
            and id = ${message.id}
        `);
      }

      return db.execute(sql`
        update transactional_messages
        set complained_at = now(),
            updated_at = now()
        where organization_id = ${organization}
          and id = ${message.id}
      `);
    };

    const recordForTransactional = (
      organization: OrganizationId,
      message: TransactionalMessageRow | undefined,
      kind: ProviderFeedbackKind
    ) =>
      Effect.gen(function* recordForTransactionalMessage() {
        if (message === undefined || alreadyRecorded(message, kind)) {
          return;
        }

        yield* markTransactionalMessage(organization, message, kind);
        yield* suppressAddressForFeedback(
          db,
          random,
          organization,
          message.to_email,
          kind
        );
      });

    const markAutomationDelivery = (
      organization: OrganizationId,
      delivery: AutomationDeliveryRow,
      kind: ProviderFeedbackKind
    ) => {
      if (kind === "hard-bounce") {
        return db.execute(sql`
          update automation_deliveries
          set hard_bounced_at = now()
          where organization_id = ${organization}
            and run_id = ${delivery.run_id}
            and step_id = ${delivery.step_id}
        `);
      }

      if (kind === "soft-bounce") {
        return db.execute(sql`
          update automation_deliveries
          set soft_bounced_at = now()
          where organization_id = ${organization}
            and run_id = ${delivery.run_id}
            and step_id = ${delivery.step_id}
        `);
      }

      return db.execute(sql`
        update automation_deliveries
        set complained_at = now()
        where organization_id = ${organization}
          and run_id = ${delivery.run_id}
          and step_id = ${delivery.step_id}
      `);
    };

    const recordForAutomation = (
      organization: OrganizationId,
      delivery: AutomationDeliveryRow | undefined,
      kind: ProviderFeedbackKind
    ) =>
      Effect.gen(function* recordForAutomationDelivery() {
        if (delivery === undefined || alreadyRecorded(delivery, kind)) {
          return;
        }

        const alreadyBounced =
          delivery.hard_bounced_at !== null ||
          delivery.soft_bounced_at !== null;

        const bouncedDelta = kind !== "complaint" && !alreadyBounced ? 1 : 0;
        const complainedDelta = kind === "complaint" ? 1 : 0;

        yield* markAutomationDelivery(organization, delivery, kind);

        yield* db.execute(sql`
          insert into delivery_events (
            organization_id,
            automation_run_id,
            automation_step_id,
            contact_id,
            kind,
            provider_message_id
          )
          select
            ${organization},
            ${delivery.run_id},
            ${delivery.step_id},
            ${delivery.contact_id},
            ${EVENT_KIND[kind]},
            ${delivery.provider_message_id}
          where not exists (
            select 1 from delivery_events
            where organization_id = ${organization}
              and automation_run_id = ${delivery.run_id}
              and automation_step_id = ${delivery.step_id}
              and kind = ${EVENT_KIND[kind]}
          )
        `);

        if (bouncedDelta > 0 || complainedDelta > 0) {
          yield* db.execute(sql`
            insert into contact_engagement (
              organization_id,
              contact_id,
              bounced_count,
              complained_count
            )
            select ${organization}, c.id, ${bouncedDelta}, ${complainedDelta}
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${delivery.contact_id}
            on conflict (contact_id) do update
              set bounced_count = contact_engagement.bounced_count + excluded.bounced_count,
                complained_count = contact_engagement.complained_count + excluded.complained_count,
                updated_at = now()
          `);
        }

        yield* suppressAddressForFeedback(
          db,
          random,
          organization,
          delivery.email,
          kind
        );
      });

    // WARNING: an email has at most one event of each kind, tracked on the locked `campaign_recipients` row so duplicates stay idempotent even after `delivery_events` partitions drop, and a recipient who gets both a soft and a hard bounce only increments `bounced` once.
    const recordFor = (
      organization: OrganizationId,
      recipient: RecipientRow,
      kind: ProviderFeedbackKind
    ) =>
      Effect.gen(function* recordForRecipient() {
        if (alreadyRecorded(recipient, kind)) {
          return Option.none<AutoPausedCampaign>();
        }

        const alreadyBounced =
          recipient.hard_bounced_at !== null ||
          recipient.soft_bounced_at !== null;

        const bouncedDelta = kind !== "complaint" && !alreadyBounced ? 1 : 0;
        const hardBouncedDelta = kind === "hard-bounce" ? 1 : 0;
        const softBouncedDelta = kind === "soft-bounce" ? 1 : 0;
        const complainedDelta = kind === "complaint" ? 1 : 0;

        yield* markRecipient(organization, recipient, kind);

        yield* db.execute(sql`
          insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id)
          select ${organization}, ${recipient.campaign_id}, ${recipient.contact_id}, ${EVENT_KIND[kind]}, ${recipient.provider_message_id}
          where not exists (
            select 1 from delivery_events
            where organization_id = ${organization}
              and campaign_id = ${recipient.campaign_id}
              and contact_id = ${recipient.contact_id}
              and kind = ${EVENT_KIND[kind]}
          )
        `);

        const { rows: updatedTotals } = yield* db.execute<{
          readonly complained: number;
          readonly hard_bounced: number;
          readonly sent: number;
          readonly sync_bounced: number;
        }>(sql`
          insert into campaign_totals (
            organization_id,
            campaign_id,
            bounced,
            hard_bounced,
            soft_bounced,
            complained
          )
          values (
            ${organization},
            ${recipient.campaign_id},
            ${bouncedDelta},
            ${hardBouncedDelta},
            ${softBouncedDelta},
            ${complainedDelta}
          )
          on conflict (campaign_id) do update
            set bounced = campaign_totals.bounced + excluded.bounced,
              hard_bounced = campaign_totals.hard_bounced + excluded.hard_bounced,
              soft_bounced = campaign_totals.soft_bounced + excluded.soft_bounced,
              complained = campaign_totals.complained + excluded.complained,
              updated_at = now()
          returning sent, sync_bounced, hard_bounced, complained
        `);

        if (bouncedDelta > 0 || complainedDelta > 0) {
          yield* db.execute(sql`
            insert into contact_engagement (
              organization_id,
              contact_id,
              bounced_count,
              complained_count
            )
            select ${organization}, c.id, ${bouncedDelta}, ${complainedDelta}
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${recipient.contact_id}
            on conflict (contact_id) do update
              set bounced_count = contact_engagement.bounced_count + excluded.bounced_count,
                complained_count = contact_engagement.complained_count + excluded.complained_count,
                updated_at = now()
          `);
        }

        if (recipient.email !== null) {
          yield* suppressAddressForFeedback(
            db,
            random,
            organization,
            recipient.email,
            kind
          );
        }

        if (kind !== "hard-bounce" && kind !== "complaint") {
          return Option.none<AutoPausedCampaign>();
        }

        const [totals] = updatedTotals;

        if (totals === undefined) {
          return Option.none<AutoPausedCampaign>();
        }

        const breach = evaluateDeliveryHealth({
          complained: totals.complained,
          enforceMinSent: true,
          hardBounced: totals.hard_bounced,
          sent: totals.sent + totals.sync_bounced,
        });

        if (breach === null) {
          return Option.none<AutoPausedCampaign>();
        }

        // WARNING: the conditional update locks the Campaign row so concurrent feedback events can transition `sending` -> `paused` at most once and never send duplicate owner alerts. Campaigns currently in a 30-minute sample hold (`sample_evaluate_at is not null and sample_evaluated_at is null`) have no in-flight sends and are evaluated with `sample-failed` by `EvaluateCampaignSample`.
        const { rows: pausedRows } = yield* db.execute<{
          readonly id: string;
          readonly recipients_failed: number;
          readonly recipients_sent: number;
          readonly recipients_total: number;
          readonly subject: string;
        }>(sql`
          update campaigns
          set status = 'paused',
            pause_reason = ${breach.reason},
            pause_detail = ${breach.detail},
            updated_at = now()
          where organization_id = ${organization}
            and id = ${recipient.campaign_id}
            and status = 'sending'
            and auto_pause_overridden_at is null
            and (sample_evaluate_at is null or sample_evaluated_at is not null)
            and recipients_sent + recipients_failed < recipients_total
          returning id, subject, recipients_total, recipients_sent, recipients_failed
        `);

        const [paused] = pausedRows;

        if (paused === undefined) {
          return Option.none<AutoPausedCampaign>();
        }

        return Option.some<AutoPausedCampaign>({
          campaignId: CampaignIdSchema.make(paused.id),
          campaignSubject: paused.subject,
          detail: breach.detail,
          reason: breach.reason,
          remaining: Math.max(
            0,
            paused.recipients_total -
              paused.recipients_sent -
              paused.recipients_failed
          ),
        });
      });

    const pruneAndClaimSnsMessage = (
      organization: OrganizationId,
      message: { readonly id: string; readonly expiresAt: DateTime.Utc }
    ) =>
      Effect.gen(function* claimSnsMessageRow() {
        yield* db.execute(sql`
          with doomed as (
            select organization_id, message_id
            from sns_messages
            where organization_id = ${organization} and expires_at < now()
            order by expires_at asc, message_id asc
            limit ${SNS_EXPIRY_DELETE_BATCH_SIZE}
            for update skip locked
          )
          delete from sns_messages
          where (organization_id, message_id) in (
            select organization_id, message_id from doomed
          )
        `);

        const { rows: fresh } = yield* db.execute(sql`
          insert into sns_messages (organization_id, message_id, expires_at)
          values (${organization}, ${message.id}, ${DateTime.formatIso(message.expiresAt)})
          on conflict do nothing
          returning 1
        `);

        return fresh.length > 0;
      });

    const lockContactForUpdate = (
      organization: OrganizationId,
      contactId: string
    ) =>
      db.execute<{ readonly id: string }>(sql`
        select id
        from contacts
        where organization_id = ${organization}
          and id = ${contactId}
        for no key update
      `);

    const optOutContactById = (
      organization: OrganizationId,
      contactId: string
    ) =>
      Effect.gen(function* optOutContact() {
        const { rows } = yield* db.execute<{ readonly id: string }>(sql`
          update contacts
          set opted_out_at = now(),
              updated_at = now()
          where organization_id = ${organization}
            and id = ${contactId}
            and opted_out_at is null
          returning id
        `);

        if (rows.length > 0) {
          yield* db.insert(contactConsentEvents).values({
            action: "opted_out",
            contactId,
            ipAddress: null,
            listId: null,
            organizationId: organization,
            source: "incoming-webhook",
            userAgent: null,
          });
        }
      });

    const insertUnsubscribedSuppression = (
      organization: OrganizationId,
      email: string
    ) =>
      Effect.gen(function* suppressUnsubscribedAddress() {
        const normalizedEmail = email.trim();

        if (normalizedEmail === "") {
          return;
        }

        const id = yield* newSuppressionId.pipe(
          Effect.provideService(SecureRandom.SecureRandom, random)
        );

        yield* db.execute(sql`
          insert into suppressions (id, organization_id, email, reason)
          values (${id}, ${organization}, ${normalizedEmail}, 'unsubscribed')
          on conflict (organization_id, lower(email)) do nothing
        `);
      });

    const recordUnsubscribeForCampaign = (
      organization: OrganizationId,
      recipient: UnsubscribeRecipientRow,
      fallbackEmail: string
    ) =>
      Effect.gen(function* recordCampaignUnsubscribe() {
        if (recipient.unsubscribed_at === null) {
          yield* db.execute(sql`
            update campaign_recipients
            set unsubscribed_at = now()
            where organization_id = ${organization}
              and campaign_id = ${recipient.campaign_id}
              and contact_id = ${recipient.contact_id}
          `);

          yield* db.execute(sql`
            insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id)
            select ${organization}, ${recipient.campaign_id}, ${recipient.contact_id}, 'unsubscribed', ${recipient.provider_message_id}
            where not exists (
              select 1 from delivery_events
              where organization_id = ${organization}
                and campaign_id = ${recipient.campaign_id}
                and contact_id = ${recipient.contact_id}
                and kind = 'unsubscribed'
            )
          `);

          yield* db.execute(sql`
            insert into campaign_totals (organization_id, campaign_id, unsubscribed)
            values (${organization}, ${recipient.campaign_id}, 1)
            on conflict (campaign_id) do update
              set unsubscribed = campaign_totals.unsubscribed + 1,
                updated_at = now()
          `);

          yield* db.execute(sql`
            insert into contact_engagement (organization_id, contact_id, unsubscribed_count)
            select ${organization}, c.id, 1
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${recipient.contact_id}
            on conflict (contact_id) do update
              set unsubscribed_count = contact_engagement.unsubscribed_count + 1,
                updated_at = now()
          `);
        }

        yield* optOutContactById(organization, recipient.contact_id);
        yield* insertUnsubscribedSuppression(
          organization,
          recipient.email ?? fallbackEmail
        );
      });

    const recordUnsubscribeForAutomation = (
      organization: OrganizationId,
      delivery: UnsubscribeAutomationDeliveryRow,
      fallbackEmail: string
    ) =>
      Effect.gen(function* recordAutomationUnsubscribe() {
        if (delivery.unsubscribed_at === null) {
          yield* db.execute(sql`
            update automation_deliveries
            set unsubscribed_at = now()
            where organization_id = ${organization}
              and run_id = ${delivery.run_id}
              and step_id = ${delivery.step_id}
          `);

          yield* db.execute(sql`
            insert into delivery_events (
              organization_id,
              automation_run_id,
              automation_step_id,
              contact_id,
              kind,
              provider_message_id
            )
            select
              ${organization},
              ${delivery.run_id},
              ${delivery.step_id},
              ${delivery.contact_id},
              'unsubscribed',
              ${delivery.provider_message_id}
            where not exists (
              select 1 from delivery_events
              where organization_id = ${organization}
                and automation_run_id = ${delivery.run_id}
                and automation_step_id = ${delivery.step_id}
                and kind = 'unsubscribed'
            )
          `);

          yield* db.execute(sql`
            insert into contact_engagement (organization_id, contact_id, unsubscribed_count)
            select ${organization}, c.id, 1
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${delivery.contact_id}
            on conflict (contact_id) do update
              set unsubscribed_count = contact_engagement.unsubscribed_count + 1,
                updated_at = now()
          `);
        }

        yield* optOutContactById(organization, delivery.contact_id);
        yield* insertUnsubscribedSuppression(
          organization,
          delivery.email || fallbackEmail
        );
      });

    const recordByTarget = (
      organization: OrganizationId,
      target: DeliveryFeedbackTarget,
      expectedRecipient: string,
      kind: ProviderFeedbackKind
    ) =>
      Effect.gen(function* recordFeedbackByTarget() {
        if (target.kind === "campaign") {
          const { rows: recipients } = yield* db.execute<RecipientRow>(sql`
            select
              campaign_id,
              contact_id,
              email,
              provider_message_id,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            from campaign_recipients
            where organization_id = ${organization}
              and campaign_id = ${target.campaignId}
              and contact_id = ${target.contactId}
            for no key update
          `);

          const [recipient] = recipients;

          if (
            recipient === undefined ||
            !matchesExpectedRecipient(recipient.email, expectedRecipient)
          ) {
            return Option.none<AutoPausedCampaign>();
          }

          return yield* recordFor(organization, recipient, kind);
        }

        if (target.kind === "automation") {
          const { rows: automationRows } =
            yield* db.execute<AutomationDeliveryRow>(sql`
              select
                run_id,
                step_id,
                contact_id,
                email,
                provider_message_id,
                hard_bounced_at,
                soft_bounced_at,
                complained_at
              from automation_deliveries
              where organization_id = ${organization}
                and run_id = ${target.automationRunId}
                and step_id = ${target.automationStepId}
                and contact_id = ${target.contactId}
              for no key update
            `);

          const [delivery] = automationRows;

          if (
            delivery !== undefined &&
            matchesExpectedRecipient(delivery.email, expectedRecipient)
          ) {
            yield* recordForAutomation(organization, delivery, kind);
          }

          return Option.none<AutoPausedCampaign>();
        }

        if (target.kind === "transactional") {
          const { rows: transactionalRows } =
            yield* db.execute<TransactionalMessageRow>(sql`
              select
                id,
                to_email,
                hard_bounced_at,
                soft_bounced_at,
                complained_at
              from transactional_messages
              where organization_id = ${organization}
                and id = ${target.messageId}
              for no key update
            `);

          const [txRow] = transactionalRows;

          if (
            txRow !== undefined &&
            matchesExpectedRecipient(txRow.to_email, expectedRecipient)
          ) {
            yield* recordForTransactional(organization, txRow, kind);
          }

          return Option.none<AutoPausedCampaign>();
        }

        const { rows: confirmations } =
          yield* db.execute<ConfirmationDeliveryRow>(sql`
            select
              provider_message_id,
              email,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            from confirmation_deliveries
            where organization_id = ${organization}
              and contact_id = ${target.contactId}
              and lower(email) = lower(${expectedRecipient})
              and provider_message_id not like 'sync-bounce:%'
            order by created_at desc, provider_message_id desc
            limit 1
            for no key update
          `);

        if (confirmations[0] !== undefined) {
          yield* recordForConfirmation(organization, confirmations[0], kind);
        }

        return Option.none<AutoPausedCampaign>();
      });

    const recordByMessageId = (
      organization: OrganizationId,
      providerMessageId: string,
      expectedRecipient: string | undefined,
      kind: ProviderFeedbackKind
    ) =>
      Effect.gen(function* recordFeedbackByMessageId() {
        const candidates = messageIdCandidates(providerMessageId);

        if (candidates.length === 0) {
          return Option.none<AutoPausedCampaign>();
        }

        const candidateList = sql.join(
          candidates.map((candidate) => sql`${candidate}`),
          sql`, `
        );

        // WARNING: the recipient's row is locked in a statement of its own, so a second copy of this bounce in another SNS message waits here, and its check below then sees this one's event.
        const { rows: recipients } = yield* db.execute<RecipientRow>(sql`
          select
            campaign_id,
            contact_id,
            email,
            provider_message_id,
            hard_bounced_at,
            soft_bounced_at,
            complained_at
          from campaign_recipients
          where organization_id = ${organization}
            and provider_message_id in (${candidateList})
          limit 1
          for no key update
        `);

        const [recipient] = recipients;

        if (recipient !== undefined) {
          if (!matchesExpectedRecipient(recipient.email, expectedRecipient)) {
            return Option.none<AutoPausedCampaign>();
          }

          return yield* recordFor(organization, recipient, kind);
        }

        const { rows: confirmations } =
          yield* db.execute<ConfirmationDeliveryRow>(sql`
            select
              provider_message_id,
              email,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            from confirmation_deliveries
            where organization_id = ${organization}
              and provider_message_id in (${candidateList})
            limit 1
            for no key update
          `);

        const [confirmation] = confirmations;

        if (confirmation !== undefined) {
          if (matchesExpectedRecipient(confirmation.email, expectedRecipient)) {
            yield* recordForConfirmation(organization, confirmation, kind);
          }

          return Option.none<AutoPausedCampaign>();
        }

        const { rows: transactionalRows } =
          yield* db.execute<TransactionalMessageRow>(sql`
            select
              id,
              to_email,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            from transactional_messages
            where organization_id = ${organization}
              and provider_message_id in (${candidateList})
            limit 1
            for no key update
          `);

        const [txRow] = transactionalRows;

        if (txRow !== undefined) {
          if (matchesExpectedRecipient(txRow.to_email, expectedRecipient)) {
            yield* recordForTransactional(organization, txRow, kind);
          }

          return Option.none<AutoPausedCampaign>();
        }

        const { rows: automationRows } =
          yield* db.execute<AutomationDeliveryRow>(sql`
            select
              run_id,
              step_id,
              contact_id,
              email,
              provider_message_id,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            from automation_deliveries
            where organization_id = ${organization}
              and provider_message_id in (${candidateList})
            limit 1
            for no key update
          `);

        const [automationRow] = automationRows;

        if (
          automationRow !== undefined &&
          matchesExpectedRecipient(automationRow.email, expectedRecipient)
        ) {
          yield* recordForAutomation(organization, automationRow, kind);
        }

        return Option.none<AutoPausedCampaign>();
      });

    return {
      claimMessage: (message) =>
        db
          .transaction(() =>
            Effect.gen(function* claimInTransaction() {
              const organization = yield* currentOrganizationId;

              return yield* pruneAndClaimSnsMessage(organization, message);
            })
          )
          .pipe(Effect.orDie),

      releaseMessage: (messageId) =>
        Effect.gen(function* releaseSnsMessage() {
          const organization = yield* currentOrganizationId;

          yield* db.execute(sql`
            delete from sns_messages
            where organization_id = ${organization}
              and message_id = ${messageId}
          `);
        }).pipe(Effect.orDie),

      record: (message, feedback) =>
        db
          .transaction(() =>
            Effect.gen(function* recordFeedback() {
              const organization = yield* currentOrganizationId;

              const fresh = yield* pruneAndClaimSnsMessage(
                organization,
                message
              );

              if (!fresh) {
                return Option.none<AutoPausedCampaign>();
              }

              if ("target" in feedback) {
                return yield* recordByTarget(
                  organization,
                  feedback.target,
                  feedback.expectedRecipient,
                  feedback.kind
                );
              }

              return yield* recordByMessageId(
                organization,
                feedback.providerMessageId,
                feedback.expectedRecipient,
                feedback.kind
              );
            })
          )
          .pipe(Effect.orDie),

      recordUnsubscribe: (message, unsubscribe) =>
        db
          .transaction(() =>
            Effect.gen(function* recordProviderUnsubscribe() {
              const organization = yield* currentOrganizationId;
              const recipientEmail = unsubscribe.recipient.trim();

              const providerMessageId =
                unsubscribe.providerMessageId?.trim() ?? "";

              // WARNING: Postmark sends synchronous verification probes with this all-zero MessageID and dummy `john@example.com`; never fall through to contact lookup or suppression inserts for it.
              if (providerMessageId === POSTMARK_TEST_PROBE_MESSAGE_ID) {
                return;
              }

              const fresh = yield* pruneAndClaimSnsMessage(
                organization,
                message
              );

              if (!fresh) {
                return;
              }

              if (providerMessageId !== "") {
                // WARNING: look up the immutable contact_id unlocked first, then lock contacts before campaign_recipients/automation_deliveries to match UnsubscribesLive and prevent 40P01 deadlocks.
                const { rows: campaignMatches } = yield* db.execute<{
                  readonly campaign_id: string;
                  readonly contact_id: string;
                }>(sql`
                  select campaign_id, contact_id
                  from campaign_recipients
                  where organization_id = ${organization}
                    and provider_message_id = ${providerMessageId}
                  limit 1
                `);

                const [campaignMatch] = campaignMatches;

                if (campaignMatch !== undefined) {
                  yield* lockContactForUpdate(
                    organization,
                    campaignMatch.contact_id
                  );

                  const { rows: recipients } =
                    yield* db.execute<UnsubscribeRecipientRow>(sql`
                      select
                        campaign_id,
                        contact_id,
                        email,
                        provider_message_id,
                        unsubscribed_at
                      from campaign_recipients
                      where organization_id = ${organization}
                        and campaign_id = ${campaignMatch.campaign_id}
                        and contact_id = ${campaignMatch.contact_id}
                      limit 1
                      for no key update
                    `);

                  const [recipient] = recipients;

                  if (recipient !== undefined) {
                    yield* recordUnsubscribeForCampaign(
                      organization,
                      recipient,
                      recipientEmail
                    );
                  }

                  return;
                }

                const { rows: automationMatches } = yield* db.execute<{
                  readonly run_id: string;
                  readonly step_id: string;
                  readonly contact_id: string;
                }>(sql`
                  select run_id, step_id, contact_id
                  from automation_deliveries
                  where organization_id = ${organization}
                    and provider_message_id = ${providerMessageId}
                  limit 1
                `);

                const [automationMatch] = automationMatches;

                if (automationMatch !== undefined) {
                  yield* lockContactForUpdate(
                    organization,
                    automationMatch.contact_id
                  );

                  const { rows: automationRows } =
                    yield* db.execute<UnsubscribeAutomationDeliveryRow>(sql`
                      select
                        run_id,
                        step_id,
                        contact_id,
                        email,
                        provider_message_id,
                        unsubscribed_at
                      from automation_deliveries
                      where organization_id = ${organization}
                        and run_id = ${automationMatch.run_id}
                        and step_id = ${automationMatch.step_id}
                      limit 1
                      for no key update
                    `);

                  const [delivery] = automationRows;

                  if (delivery !== undefined) {
                    yield* recordUnsubscribeForAutomation(
                      organization,
                      delivery,
                      recipientEmail
                    );
                  }

                  return;
                }
              }

              if (recipientEmail === "") {
                return;
              }

              const { rows: contactRows } =
                yield* db.execute<ContactOptOutRow>(sql`
                  select id, email, opted_out_at
                  from contacts
                  where organization_id = ${organization}
                    and lower(email) = lower(${recipientEmail})
                  limit 1
                  for no key update
                `);

              const [contact] = contactRows;

              if (contact === undefined) {
                return;
              }

              if (contact.opted_out_at === null) {
                yield* db.execute(sql`
                  update contacts
                  set opted_out_at = now(),
                      updated_at = now()
                  where organization_id = ${organization}
                    and id = ${contact.id}
                    and opted_out_at is null
                `);

                yield* db.insert(contactConsentEvents).values({
                  action: "opted_out",
                  contactId: contact.id,
                  ipAddress: null,
                  listId: null,
                  organizationId: organization,
                  source: "incoming-webhook",
                  userAgent: null,
                });
              }

              yield* insertUnsubscribedSuppression(organization, contact.email);
            })
          )
          .pipe(Effect.orDie),
    };
  })
);
