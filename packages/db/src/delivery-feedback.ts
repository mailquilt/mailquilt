import {
  currentOrganizationId,
  DeliveryFeedback,
  messageIdCandidates,
} from "@repo/core";
import type {
  AutoPausedCampaign,
  DeliveryFeedbackBatchItem,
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
import { suppressAddressesForFeedbackBatch } from "./suppression-rules.ts";

const SNS_EXPIRY_DELETE_BATCH_SIZE = 5000;

const POSTMARK_TEST_PROBE_MESSAGE_ID = "00000000-0000-0000-0000-000000000000";

const compareAscii = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

const sqlTextArray = (values: readonly (string | null)[]) =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )}]::text[]`;

const sqlBoolArray = (values: readonly boolean[]) =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )}]::boolean[]`;

const sqlIntArray = (values: readonly number[]) =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )}]::int[]`;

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

interface MessageIdLookupRow {
  readonly k1: string;
  readonly k2: string;
  readonly provider_message_id: string;
  readonly source: "campaign" | "confirmation" | "transactional" | "automation";
}

type ResolvedFeedbackItem =
  | {
      readonly campaignId: string;
      readonly contactId: string;
      readonly expectedRecipient: string | undefined;
      readonly kind: ProviderFeedbackKind;
      readonly source: "campaign";
    }
  | {
      readonly expectedRecipient: string | undefined;
      readonly kind: ProviderFeedbackKind;
      readonly providerMessageId: string;
      readonly source: "confirmation";
    }
  | {
      readonly expectedRecipient: string | undefined;
      readonly id: string;
      readonly kind: ProviderFeedbackKind;
      readonly source: "transactional";
    }
  | {
      readonly expectedContactId: string | undefined;
      readonly expectedRecipient: string | undefined;
      readonly kind: ProviderFeedbackKind;
      readonly runId: string;
      readonly source: "automation";
      readonly stepId: string;
    };

interface MutableFeedbackFlags {
  complained: boolean;
  dirtyComplaint: boolean;
  dirtyHard: boolean;
  dirtySoft: boolean;
  hardBounced: boolean;
  softBounced: boolean;
}

interface RecipientState extends MutableFeedbackFlags {
  readonly campaignId: string;
  readonly contactId: string;
  readonly email: string | null;
  readonly providerMessageId: string | null;
}

interface ConfirmationState extends MutableFeedbackFlags {
  readonly email: string;
  readonly providerMessageId: string;
}

interface TransactionalState extends MutableFeedbackFlags {
  readonly id: string;
  readonly toEmail: string;
}

interface AutomationState extends MutableFeedbackFlags {
  readonly contactId: string;
  readonly email: string;
  readonly providerMessageId: string | null;
  readonly runId: string;
  readonly stepId: string;
}

interface CampaignTotalsDelta {
  bounced: number;
  checkAutoPause: boolean;
  complained: number;
  hardBounced: number;
  softBounced: number;
}

interface ContactEngagementDelta {
  bouncedCount: number;
  complainedCount: number;
}

const makeFlags = (row: FeedbackTimestamps) =>
  ({
    complained: row.complained_at !== null,
    dirtyComplaint: false,
    dirtyHard: false,
    dirtySoft: false,
    hardBounced: row.hard_bounced_at !== null,
    softBounced: row.soft_bounced_at !== null,
  }) satisfies MutableFeedbackFlags;

const alreadyRecordedFlags = (
  flags: MutableFeedbackFlags,
  kind: ProviderFeedbackKind
) => {
  if (kind === "hard-bounce") {
    return flags.hardBounced;
  }

  if (kind === "soft-bounce") {
    return flags.softBounced;
  }

  return flags.complained;
};

const applyFlag = (flags: MutableFeedbackFlags, kind: ProviderFeedbackKind) => {
  if (kind === "hard-bounce") {
    flags.hardBounced = true;
    flags.dirtyHard = true;
  } else if (kind === "soft-bounce") {
    flags.softBounced = true;
    flags.dirtySoft = true;
  } else {
    flags.complained = true;
    flags.dirtyComplaint = true;
  }
};

const isDirtyFlags = (flags: MutableFeedbackFlags) =>
  flags.dirtyHard || flags.dirtySoft || flags.dirtyComplaint;

const pairKey = (a: string, b: string) => `${a}\0${b}`;

const LOOKUP_PRIORITY = [
  "campaign",
  "confirmation",
  "transactional",
  "automation",
] as const;

const deduplicateBatchByMessageId = (
  items: readonly DeliveryFeedbackBatchItem[]
) => {
  const seen = new Set<string>();
  const unique: DeliveryFeedbackBatchItem[] = [];

  for (const item of items) {
    if (!seen.has(item.message.id)) {
      seen.add(item.message.id);
      unique.push(item);
    }
  }

  return unique;
};

const indexLookupRows = (rows: readonly MessageIdLookupRow[]) => {
  const bySource = {
    automation: new Map<string, MessageIdLookupRow>(),
    campaign: new Map<string, MessageIdLookupRow>(),
    confirmation: new Map<string, MessageIdLookupRow>(),
    transactional: new Map<string, MessageIdLookupRow>(),
  };

  for (const row of rows) {
    const map = bySource[row.source];

    if (!map.has(row.provider_message_id)) {
      map.set(row.provider_message_id, row);
    }
  }

  return bySource;
};

const matchByCandidates = (
  candidates: readonly string[],
  bySource: ReturnType<typeof indexLookupRows>
) => {
  for (const source of LOOKUP_PRIORITY) {
    const map = bySource[source];

    for (const candidate of candidates) {
      const hit = map.get(candidate);

      if (hit !== undefined) {
        return hit;
      }
    }
  }
};

const resolveItemList = (
  freshItems: readonly DeliveryFeedbackBatchItem[],
  bySource: ReturnType<typeof indexLookupRows>,
  confirmationTargets: ReadonlyMap<string, string>
) => {
  const resolved: ResolvedFeedbackItem[] = [];

  for (const { feedback } of freshItems) {
    if ("target" in feedback) {
      const { expectedRecipient, kind, target } = feedback;

      if (target.kind === "campaign") {
        resolved.push({
          campaignId: target.campaignId,
          contactId: target.contactId,
          expectedRecipient,
          kind,
          source: "campaign",
        });
      } else if (target.kind === "automation") {
        resolved.push({
          expectedContactId: target.contactId,
          expectedRecipient,
          kind,
          runId: target.automationRunId,
          source: "automation",
          stepId: target.automationStepId,
        });
      } else if (target.kind === "transactional") {
        resolved.push({
          expectedRecipient,
          id: target.messageId,
          kind,
          source: "transactional",
        });
      } else {
        const providerMessageId = confirmationTargets.get(
          pairKey(target.contactId, expectedRecipient.toLowerCase())
        );

        if (providerMessageId !== undefined) {
          resolved.push({
            expectedRecipient,
            kind,
            providerMessageId,
            source: "confirmation",
          });
        }
      }

      continue;
    }

    const candidates = messageIdCandidates(feedback.providerMessageId);

    if (candidates.length === 0) {
      continue;
    }

    const hit = matchByCandidates(candidates, bySource);

    if (hit === undefined) {
      continue;
    }

    if (hit.source === "campaign") {
      resolved.push({
        campaignId: hit.k1,
        contactId: hit.k2,
        expectedRecipient: feedback.expectedRecipient,
        kind: feedback.kind,
        source: "campaign",
      });
    } else if (hit.source === "confirmation") {
      resolved.push({
        expectedRecipient: feedback.expectedRecipient,
        kind: feedback.kind,
        providerMessageId: hit.k1,
        source: "confirmation",
      });
    } else if (hit.source === "transactional") {
      resolved.push({
        expectedRecipient: feedback.expectedRecipient,
        id: hit.k1,
        kind: feedback.kind,
        source: "transactional",
      });
    } else {
      resolved.push({
        expectedContactId: undefined,
        expectedRecipient: feedback.expectedRecipient,
        kind: feedback.kind,
        runId: hit.k1,
        source: "automation",
        stepId: hit.k2,
      });
    }
  }

  return resolved;
};

const addEngagementDelta = (
  map: Map<string, ContactEngagementDelta>,
  contactId: string,
  bouncedDelta: number,
  complainedDelta: number
) => {
  if (bouncedDelta === 0 && complainedDelta === 0) {
    return;
  }

  const existing = map.get(contactId);

  if (existing === undefined) {
    map.set(contactId, {
      bouncedCount: bouncedDelta,
      complainedCount: complainedDelta,
    });
  } else {
    existing.bouncedCount += bouncedDelta;
    existing.complainedCount += complainedDelta;
  }
};

const addCampaignTotalsDelta = (
  map: Map<string, CampaignTotalsDelta>,
  campaignId: string,
  deltas: {
    readonly bounced: number;
    readonly checkAutoPause: boolean;
    readonly complained: number;
    readonly hardBounced: number;
    readonly softBounced: number;
  }
) => {
  const existing = map.get(campaignId);

  if (existing === undefined) {
    map.set(campaignId, { ...deltas });
  } else {
    existing.bounced += deltas.bounced;
    existing.hardBounced += deltas.hardBounced;
    existing.softBounced += deltas.softBounced;
    existing.complained += deltas.complained;

    if (deltas.checkAutoPause) {
      existing.checkAutoPause = true;
    }
  }
};

interface BatchEffectAccumulator {
  readonly automationEvents: {
    readonly contactId: string;
    readonly kind: string;
    readonly providerMessageId: string | null;
    readonly runId: string;
    readonly stepId: string;
  }[];
  readonly campaignEvents: {
    readonly campaignId: string;
    readonly contactId: string;
    readonly kind: string;
    readonly providerMessageId: string | null;
  }[];
  readonly campaignTotalsDeltas: Map<string, CampaignTotalsDelta>;
  readonly contactEngagementDeltas: Map<string, ContactEngagementDelta>;
  readonly suppressionEntries: {
    readonly email: string;
    readonly kind: ProviderFeedbackKind;
  }[];
}

const applyCampaignItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "campaign" }>,
  campaigns: ReadonlyMap<string, RecipientState>,
  acc: BatchEffectAccumulator
) => {
  const state = campaigns.get(pairKey(item.campaignId, item.contactId));

  if (
    state === undefined ||
    !matchesExpectedRecipient(state.email, item.expectedRecipient) ||
    alreadyRecordedFlags(state, item.kind)
  ) {
    return;
  }

  const alreadyBounced = state.hardBounced || state.softBounced;
  const bouncedDelta = item.kind !== "complaint" && !alreadyBounced ? 1 : 0;
  const hardBouncedDelta = item.kind === "hard-bounce" ? 1 : 0;
  const softBouncedDelta = item.kind === "soft-bounce" ? 1 : 0;
  const complainedDelta = item.kind === "complaint" ? 1 : 0;

  applyFlag(state, item.kind);
  acc.campaignEvents.push({
    campaignId: state.campaignId,
    contactId: state.contactId,
    kind: EVENT_KIND[item.kind],
    providerMessageId: state.providerMessageId,
  });
  addCampaignTotalsDelta(acc.campaignTotalsDeltas, state.campaignId, {
    bounced: bouncedDelta,
    checkAutoPause: item.kind === "hard-bounce" || item.kind === "complaint",
    complained: complainedDelta,
    hardBounced: hardBouncedDelta,
    softBounced: softBouncedDelta,
  });
  addEngagementDelta(
    acc.contactEngagementDeltas,
    state.contactId,
    bouncedDelta,
    complainedDelta
  );

  if (state.email !== null) {
    acc.suppressionEntries.push({ email: state.email, kind: item.kind });
  }
};

const applyConfirmationItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "confirmation" }>,
  confirmations: ReadonlyMap<string, ConfirmationState>,
  acc: BatchEffectAccumulator
) => {
  const state = confirmations.get(item.providerMessageId);

  if (
    state === undefined ||
    !matchesExpectedRecipient(state.email, item.expectedRecipient) ||
    alreadyRecordedFlags(state, item.kind)
  ) {
    return;
  }

  applyFlag(state, item.kind);
  acc.suppressionEntries.push({ email: state.email, kind: item.kind });
};

const applyTransactionalItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "transactional" }>,
  transactionals: ReadonlyMap<string, TransactionalState>,
  acc: BatchEffectAccumulator
) => {
  const state = transactionals.get(item.id);

  if (
    state === undefined ||
    !matchesExpectedRecipient(state.toEmail, item.expectedRecipient) ||
    alreadyRecordedFlags(state, item.kind)
  ) {
    return;
  }

  applyFlag(state, item.kind);
  acc.suppressionEntries.push({ email: state.toEmail, kind: item.kind });
};

const applyAutomationItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "automation" }>,
  automations: ReadonlyMap<string, AutomationState>,
  acc: BatchEffectAccumulator
) => {
  const state = automations.get(pairKey(item.runId, item.stepId));

  if (
    state === undefined ||
    (item.expectedContactId !== undefined &&
      state.contactId !== item.expectedContactId) ||
    !matchesExpectedRecipient(state.email, item.expectedRecipient) ||
    alreadyRecordedFlags(state, item.kind)
  ) {
    return;
  }

  const alreadyBounced = state.hardBounced || state.softBounced;
  const bouncedDelta = item.kind !== "complaint" && !alreadyBounced ? 1 : 0;
  const complainedDelta = item.kind === "complaint" ? 1 : 0;

  applyFlag(state, item.kind);
  acc.automationEvents.push({
    contactId: state.contactId,
    kind: EVENT_KIND[item.kind],
    providerMessageId: state.providerMessageId,
    runId: state.runId,
    stepId: state.stepId,
  });
  addEngagementDelta(
    acc.contactEngagementDeltas,
    state.contactId,
    bouncedDelta,
    complainedDelta
  );
  acc.suppressionEntries.push({ email: state.email, kind: item.kind });
};

const computeBatchEffects = (
  resolved: readonly ResolvedFeedbackItem[],
  locked: {
    readonly automations: ReadonlyMap<string, AutomationState>;
    readonly campaigns: ReadonlyMap<string, RecipientState>;
    readonly confirmations: ReadonlyMap<string, ConfirmationState>;
    readonly transactionals: ReadonlyMap<string, TransactionalState>;
  }
) => {
  const acc: BatchEffectAccumulator = {
    automationEvents: [],
    campaignEvents: [],
    campaignTotalsDeltas: new Map(),
    contactEngagementDeltas: new Map(),
    suppressionEntries: [],
  };

  for (const item of resolved) {
    if (item.source === "campaign") {
      applyCampaignItem(item, locked.campaigns, acc);
    } else if (item.source === "confirmation") {
      applyConfirmationItem(item, locked.confirmations, acc);
    } else if (item.source === "transactional") {
      applyTransactionalItem(item, locked.transactionals, acc);
    } else {
      applyAutomationItem(item, locked.automations, acc);
    }
  }

  return acc;
};

/**
 * Bounces and complaints in Postgres, scoped to the request's
 * `CurrentOrganization`. Each webhook request (single event or batch) is
 * recorded in one transaction: its message ID(s), delivery events, aggregated
 * Campaign totals, Contact engagement, Suppressions, and at-most-once
 * auto-pause evaluation. Expired `sns_messages` rows are reclaimed atomically
 * on conflict and pruned out-of-band by background maintenance. An email has
 * at most one event of each kind, tracked on its delivery row so duplicates
 * stay idempotent even after old `delivery_events` partitions drop.
 */
export const DeliveryFeedbackLive = Layer.effect(
  DeliveryFeedback,
  Effect.gen(function* deliveryFeedbackRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const claimSnsMessage = (
      organization: OrganizationId,
      message: { readonly id: string; readonly expiresAt: DateTime.Utc }
    ) =>
      Effect.gen(function* claimSnsMessageRow() {
        const { rows: fresh } = yield* db.execute(sql`
          insert into sns_messages (organization_id, message_id, expires_at)
          values (${organization}, ${message.id}, ${DateTime.formatIso(message.expiresAt)})
          on conflict (organization_id, message_id) do update
            set expires_at = excluded.expires_at
            where sns_messages.expires_at <= now()
          returning 1
        `);

        return fresh.length > 0;
      });

    const claimSnsMessagesBatch = (
      organization: OrganizationId,
      messages: readonly {
        readonly id: string;
        readonly expiresAt: DateTime.Utc;
      }[]
    ) =>
      Effect.gen(function* claimSnsMessageRows() {
        if (messages.length === 0) {
          return new Set<string>();
        }

        const sorted = [...messages].toSorted((a, b) =>
          compareAscii(a.id, b.id)
        );

        const ids = sqlTextArray(sorted.map((message) => message.id));

        const expiresAts = sql`array[${sql.join(
          sorted.map(
            (message) => sql`${DateTime.formatIso(message.expiresAt)}`
          ),
          sql`, `
        )}]::timestamptz[]`;

        const { rows } = yield* db.execute<{ readonly message_id: string }>(sql`
          insert into sns_messages (organization_id, message_id, expires_at)
          select
            ${organization},
            u.message_id,
            u.expires_at
          from unnest(${ids}, ${expiresAts}) as u(message_id, expires_at)
          on conflict (organization_id, message_id) do update
            set expires_at = excluded.expires_at
            where sns_messages.expires_at <= now()
          returning message_id
        `);

        return new Set(rows.map((row) => row.message_id));
      });

    const lookupMessageIdTargets = (
      organization: OrganizationId,
      candidates: readonly string[]
    ) =>
      Effect.gen(function* lookupTargets() {
        if (candidates.length === 0) {
          return indexLookupRows([]);
        }

        const candidateList = sql.join(
          candidates.map((candidate) => sql`${candidate}`),
          sql`, `
        );

        // WARNING: perform one unlocked UNION ALL probe across all four delivery tables so unknown provider_message_ids never take row locks or issue four sequential probes.
        const { rows } = yield* db.execute<MessageIdLookupRow>(sql`
          select
            'campaign' as source,
            provider_message_id,
            campaign_id as k1,
            contact_id as k2
          from campaign_recipients
          where organization_id = ${organization}
            and provider_message_id is not null
            and provider_message_id in (${candidateList})
          union all
          select
            'confirmation' as source,
            provider_message_id,
            provider_message_id as k1,
            '' as k2
          from confirmation_deliveries
          where organization_id = ${organization}
            and provider_message_id in (${candidateList})
          union all
          select
            'transactional' as source,
            provider_message_id,
            id as k1,
            '' as k2
          from transactional_messages
          where organization_id = ${organization}
            and provider_message_id is not null
            and provider_message_id in (${candidateList})
          union all
          select
            'automation' as source,
            provider_message_id,
            run_id as k1,
            step_id as k2
          from automation_deliveries
          where organization_id = ${organization}
            and provider_message_id is not null
            and provider_message_id in (${candidateList})
        `);

        return indexLookupRows(rows);
      });

    const lookupTargetedConfirmations = (
      organization: OrganizationId,
      keys: readonly {
        readonly contactId: string;
        readonly emailLower: string;
      }[]
    ) =>
      Effect.gen(function* lookupConfirmations() {
        const result = new Map<string, string>();

        if (keys.length === 0) {
          return result;
        }

        const contactIds = sqlTextArray(keys.map((key) => key.contactId));
        const emailLowers = sqlTextArray(keys.map((key) => key.emailLower));

        const { rows } = yield* db.execute<{
          readonly contact_id: string;
          readonly email_lower: string;
          readonly provider_message_id: string;
        }>(sql`
          select distinct on (d.contact_id, lower(d.email))
            d.contact_id,
            lower(d.email) as email_lower,
            d.provider_message_id
          from confirmation_deliveries as d
          inner join unnest(${contactIds}, ${emailLowers}) as k(contact_id, email_lower)
            on d.contact_id = k.contact_id
           and lower(d.email) = k.email_lower
          where d.organization_id = ${organization}
            and d.provider_message_id not like 'sync-bounce:%'
          order by
            d.contact_id asc,
            lower(d.email) asc,
            d.created_at desc,
            d.provider_message_id desc
        `);

        for (const row of rows) {
          result.set(
            pairKey(row.contact_id, row.email_lower),
            row.provider_message_id
          );
        }

        return result;
      });

    const lockMatchedRows = (
      organization: OrganizationId,
      resolved: readonly ResolvedFeedbackItem[]
    ) =>
      Effect.gen(function* lockRows() {
        const campaignKeyMap = new Map<
          string,
          { readonly campaignId: string; readonly contactId: string }
        >();

        const confirmationIds = new Set<string>();
        const transactionalIds = new Set<string>();

        const automationKeyMap = new Map<
          string,
          { readonly runId: string; readonly stepId: string }
        >();

        for (const item of resolved) {
          if (item.source === "campaign") {
            campaignKeyMap.set(pairKey(item.campaignId, item.contactId), {
              campaignId: item.campaignId,
              contactId: item.contactId,
            });
          } else if (item.source === "confirmation") {
            confirmationIds.add(item.providerMessageId);
          } else if (item.source === "transactional") {
            transactionalIds.add(item.id);
          } else {
            automationKeyMap.set(pairKey(item.runId, item.stepId), {
              runId: item.runId,
              stepId: item.stepId,
            });
          }
        }

        const campaigns = new Map<string, RecipientState>();

        if (campaignKeyMap.size > 0) {
          const sorted = [...campaignKeyMap.values()].toSorted(
            (a, b) =>
              compareAscii(a.campaignId, b.campaignId) ||
              compareAscii(a.contactId, b.contactId)
          );

          const campaignIdArray = sqlTextArray(
            sorted.map((key) => key.campaignId)
          );

          const contactIdArray = sqlTextArray(
            sorted.map((key) => key.contactId)
          );

          // WARNING: lock matched `campaign_recipients` rows in ascending `(campaign_id, contact_id)` order before updating `campaign_totals` and `campaigns`, matching `recordOutcome` and preventing 40P01 deadlocks.
          const { rows } = yield* db.execute<RecipientRow>(sql`
            select
              r.campaign_id,
              r.contact_id,
              r.email,
              r.provider_message_id,
              r.hard_bounced_at,
              r.soft_bounced_at,
              r.complained_at
            from campaign_recipients as r
            inner join unnest(${campaignIdArray}, ${contactIdArray}) as k(campaign_id, contact_id)
              on r.campaign_id = k.campaign_id
             and r.contact_id = k.contact_id
            where r.organization_id = ${organization}
            order by r.campaign_id asc, r.contact_id asc
            for no key update of r
          `);

          for (const row of rows) {
            campaigns.set(pairKey(row.campaign_id, row.contact_id), {
              ...makeFlags(row),
              campaignId: row.campaign_id,
              contactId: row.contact_id,
              email: row.email,
              providerMessageId: row.provider_message_id,
            });
          }
        }

        const confirmations = new Map<string, ConfirmationState>();

        if (confirmationIds.size > 0) {
          const sorted = [...confirmationIds].toSorted(compareAscii);

          const idList = sql.join(
            sorted.map((id) => sql`${id}`),
            sql`, `
          );

          const { rows } = yield* db.execute<ConfirmationDeliveryRow>(sql`
            select
              provider_message_id,
              email,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            from confirmation_deliveries
            where organization_id = ${organization}
              and provider_message_id in (${idList})
            order by provider_message_id asc
            for no key update
          `);

          for (const row of rows) {
            confirmations.set(row.provider_message_id, {
              ...makeFlags(row),
              email: row.email,
              providerMessageId: row.provider_message_id,
            });
          }
        }

        const transactionals = new Map<string, TransactionalState>();

        if (transactionalIds.size > 0) {
          const sorted = [...transactionalIds].toSorted(compareAscii);

          const idList = sql.join(
            sorted.map((id) => sql`${id}`),
            sql`, `
          );

          const { rows } = yield* db.execute<TransactionalMessageRow>(sql`
            select
              id,
              to_email,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            from transactional_messages
            where organization_id = ${organization}
              and id in (${idList})
            order by id asc
            for no key update
          `);

          for (const row of rows) {
            transactionals.set(row.id, {
              ...makeFlags(row),
              id: row.id,
              toEmail: row.to_email,
            });
          }
        }

        const automations = new Map<string, AutomationState>();

        if (automationKeyMap.size > 0) {
          const sorted = [...automationKeyMap.values()].toSorted(
            (a, b) =>
              compareAscii(a.runId, b.runId) || compareAscii(a.stepId, b.stepId)
          );

          const runIdArray = sqlTextArray(sorted.map((key) => key.runId));
          const stepIdArray = sqlTextArray(sorted.map((key) => key.stepId));

          const { rows } = yield* db.execute<AutomationDeliveryRow>(sql`
            select
              a.run_id,
              a.step_id,
              a.contact_id,
              a.email,
              a.provider_message_id,
              a.hard_bounced_at,
              a.soft_bounced_at,
              a.complained_at
            from automation_deliveries as a
            inner join unnest(${runIdArray}, ${stepIdArray}) as k(run_id, step_id)
              on a.run_id = k.run_id
             and a.step_id = k.step_id
            where a.organization_id = ${organization}
            order by a.run_id asc, a.step_id asc
            for no key update of a
          `);

          for (const row of rows) {
            automations.set(pairKey(row.run_id, row.step_id), {
              ...makeFlags(row),
              contactId: row.contact_id,
              email: row.email,
              providerMessageId: row.provider_message_id,
              runId: row.run_id,
              stepId: row.step_id,
            });
          }
        }

        return { automations, campaigns, confirmations, transactionals };
      });

    const persistDirtyDeliveryTimestamps = (
      organization: OrganizationId,
      locked: {
        readonly automations: ReadonlyMap<string, AutomationState>;
        readonly campaigns: ReadonlyMap<string, RecipientState>;
        readonly confirmations: ReadonlyMap<string, ConfirmationState>;
        readonly transactionals: ReadonlyMap<string, TransactionalState>;
      }
    ) =>
      Effect.gen(function* updateTimestamps() {
        const dirtyCampaigns = [...locked.campaigns.values()].filter(
          isDirtyFlags
        );

        if (dirtyCampaigns.length > 0) {
          yield* db.execute(sql`
            update campaign_recipients as r
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(r.hard_bounced_at, now())
                else r.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(r.soft_bounced_at, now())
                else r.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(r.complained_at, now())
                else r.complained_at
              end
            from unnest(
              ${sqlTextArray(dirtyCampaigns.map((row) => row.campaignId))},
              ${sqlTextArray(dirtyCampaigns.map((row) => row.contactId))},
              ${sqlBoolArray(dirtyCampaigns.map((row) => row.dirtyHard))},
              ${sqlBoolArray(dirtyCampaigns.map((row) => row.dirtySoft))},
              ${sqlBoolArray(dirtyCampaigns.map((row) => row.dirtyComplaint))}
            ) as u(campaign_id, contact_id, set_hard, set_soft, set_complaint)
            where r.organization_id = ${organization}
              and r.campaign_id = u.campaign_id
              and r.contact_id = u.contact_id
          `);
        }

        const dirtyConfirmations = [...locked.confirmations.values()].filter(
          isDirtyFlags
        );

        if (dirtyConfirmations.length > 0) {
          yield* db.execute(sql`
            update confirmation_deliveries as d
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(d.hard_bounced_at, now())
                else d.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(d.soft_bounced_at, now())
                else d.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(d.complained_at, now())
                else d.complained_at
              end
            from unnest(
              ${sqlTextArray(dirtyConfirmations.map((row) => row.providerMessageId))},
              ${sqlBoolArray(dirtyConfirmations.map((row) => row.dirtyHard))},
              ${sqlBoolArray(dirtyConfirmations.map((row) => row.dirtySoft))},
              ${sqlBoolArray(dirtyConfirmations.map((row) => row.dirtyComplaint))}
            ) as u(provider_message_id, set_hard, set_soft, set_complaint)
            where d.organization_id = ${organization}
              and d.provider_message_id = u.provider_message_id
          `);
        }

        const dirtyTransactionals = [...locked.transactionals.values()].filter(
          isDirtyFlags
        );

        if (dirtyTransactionals.length > 0) {
          yield* db.execute(sql`
            update transactional_messages as t
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(t.hard_bounced_at, now())
                else t.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(t.soft_bounced_at, now())
                else t.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(t.complained_at, now())
                else t.complained_at
              end,
              updated_at = now()
            from unnest(
              ${sqlTextArray(dirtyTransactionals.map((row) => row.id))},
              ${sqlBoolArray(dirtyTransactionals.map((row) => row.dirtyHard))},
              ${sqlBoolArray(dirtyTransactionals.map((row) => row.dirtySoft))},
              ${sqlBoolArray(dirtyTransactionals.map((row) => row.dirtyComplaint))}
            ) as u(id, set_hard, set_soft, set_complaint)
            where t.organization_id = ${organization}
              and t.id = u.id
          `);
        }

        const dirtyAutomations = [...locked.automations.values()].filter(
          isDirtyFlags
        );

        if (dirtyAutomations.length > 0) {
          yield* db.execute(sql`
            update automation_deliveries as a
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(a.hard_bounced_at, now())
                else a.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(a.soft_bounced_at, now())
                else a.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(a.complained_at, now())
                else a.complained_at
              end
            from unnest(
              ${sqlTextArray(dirtyAutomations.map((row) => row.runId))},
              ${sqlTextArray(dirtyAutomations.map((row) => row.stepId))},
              ${sqlBoolArray(dirtyAutomations.map((row) => row.dirtyHard))},
              ${sqlBoolArray(dirtyAutomations.map((row) => row.dirtySoft))},
              ${sqlBoolArray(dirtyAutomations.map((row) => row.dirtyComplaint))}
            ) as u(run_id, step_id, set_hard, set_soft, set_complaint)
            where a.organization_id = ${organization}
              and a.run_id = u.run_id
              and a.step_id = u.step_id
          `);
        }
      });

    const persistDeliveryEvents = (
      organization: OrganizationId,
      campaignEvents: readonly {
        readonly campaignId: string;
        readonly contactId: string;
        readonly kind: string;
        readonly providerMessageId: string | null;
      }[],
      automationEvents: readonly {
        readonly contactId: string;
        readonly kind: string;
        readonly providerMessageId: string | null;
        readonly runId: string;
        readonly stepId: string;
      }[]
    ) =>
      Effect.gen(function* insertEvents() {
        if (campaignEvents.length > 0) {
          yield* db.execute(sql`
            insert into delivery_events (
              organization_id,
              campaign_id,
              contact_id,
              kind,
              provider_message_id
            )
            select
              ${organization},
              u.campaign_id,
              u.contact_id,
              u.kind,
              u.provider_message_id
            from unnest(
              ${sqlTextArray(campaignEvents.map((event) => event.campaignId))},
              ${sqlTextArray(campaignEvents.map((event) => event.contactId))},
              ${sqlTextArray(campaignEvents.map((event) => event.kind))},
              ${sqlTextArray(campaignEvents.map((event) => event.providerMessageId))}
            ) as u(campaign_id, contact_id, kind, provider_message_id)
            where not exists (
              select 1 from delivery_events as de
              where de.organization_id = ${organization}
                and de.campaign_id = u.campaign_id
                and de.contact_id = u.contact_id
                and de.kind = u.kind
            )
          `);
        }

        if (automationEvents.length > 0) {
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
              u.run_id,
              u.step_id,
              u.contact_id,
              u.kind,
              u.provider_message_id
            from unnest(
              ${sqlTextArray(automationEvents.map((event) => event.runId))},
              ${sqlTextArray(automationEvents.map((event) => event.stepId))},
              ${sqlTextArray(automationEvents.map((event) => event.contactId))},
              ${sqlTextArray(automationEvents.map((event) => event.kind))},
              ${sqlTextArray(automationEvents.map((event) => event.providerMessageId))}
            ) as u(run_id, step_id, contact_id, kind, provider_message_id)
            where not exists (
              select 1 from delivery_events as de
              where de.organization_id = ${organization}
                and de.automation_run_id = u.run_id
                and de.automation_step_id = u.step_id
                and de.kind = u.kind
            )
          `);
        }
      });

    const persistAggregatesAndAutoPause = (
      organization: OrganizationId,
      campaignTotalsDeltas: ReadonlyMap<string, CampaignTotalsDelta>,
      contactEngagementDeltas: ReadonlyMap<string, ContactEngagementDelta>,
      suppressionEntries: readonly {
        readonly email: string;
        readonly kind: ProviderFeedbackKind;
      }[]
    ) =>
      Effect.gen(function* upsertAggregates() {
        const sortedTotals = [...campaignTotalsDeltas.entries()].toSorted(
          ([a], [b]) => compareAscii(a, b)
        );

        let updatedTotalsRows: readonly {
          readonly campaign_id: string;
          readonly complained: number;
          readonly hard_bounced: number;
          readonly sent: number;
          readonly sync_bounced: number;
        }[] = [];

        if (sortedTotals.length > 0) {
          const { rows } = yield* db.execute<{
            readonly campaign_id: string;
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
            select
              ${organization},
              u.campaign_id,
              u.bounced,
              u.hard_bounced,
              u.soft_bounced,
              u.complained
            from unnest(
              ${sqlTextArray(sortedTotals.map(([campaignId]) => campaignId))},
              ${sqlIntArray(sortedTotals.map(([, delta]) => delta.bounced))},
              ${sqlIntArray(sortedTotals.map(([, delta]) => delta.hardBounced))},
              ${sqlIntArray(sortedTotals.map(([, delta]) => delta.softBounced))},
              ${sqlIntArray(sortedTotals.map(([, delta]) => delta.complained))}
            ) as u(campaign_id, bounced, hard_bounced, soft_bounced, complained)
            on conflict (campaign_id) do update
              set bounced = campaign_totals.bounced + excluded.bounced,
                hard_bounced = campaign_totals.hard_bounced + excluded.hard_bounced,
                soft_bounced = campaign_totals.soft_bounced + excluded.soft_bounced,
                complained = campaign_totals.complained + excluded.complained,
                updated_at = now()
            returning campaign_id, sent, sync_bounced, hard_bounced, complained
          `);

          updatedTotalsRows = rows;
        }

        const sortedEngagement = [
          ...contactEngagementDeltas.entries(),
        ].toSorted(([a], [b]) => compareAscii(a, b));

        if (sortedEngagement.length > 0) {
          yield* db.execute(sql`
            insert into contact_engagement (
              organization_id,
              contact_id,
              bounced_count,
              complained_count
            )
            select
              ${organization},
              c.id,
              u.bounced_count,
              u.complained_count
            from unnest(
              ${sqlTextArray(sortedEngagement.map(([contactId]) => contactId))},
              ${sqlIntArray(sortedEngagement.map(([, delta]) => delta.bouncedCount))},
              ${sqlIntArray(sortedEngagement.map(([, delta]) => delta.complainedCount))}
            ) as u(contact_id, bounced_count, complained_count)
            inner join contacts as c
              on c.organization_id = ${organization}
             and c.id = u.contact_id
            order by c.id asc
            on conflict (contact_id) do update
              set bounced_count = contact_engagement.bounced_count + excluded.bounced_count,
                complained_count = contact_engagement.complained_count + excluded.complained_count,
                updated_at = now()
          `);
        }

        yield* suppressAddressesForFeedbackBatch(
          db,
          random,
          organization,
          suppressionEntries
        );

        const autoPaused: AutoPausedCampaign[] = [];

        const sortedUpdatedTotals = [...updatedTotalsRows].toSorted((a, b) =>
          compareAscii(a.campaign_id, b.campaign_id)
        );

        for (const totals of sortedUpdatedTotals) {
          const delta = campaignTotalsDeltas.get(totals.campaign_id);

          if (delta === undefined || !delta.checkAutoPause) {
            continue;
          }

          const breach = evaluateDeliveryHealth({
            complained: totals.complained,
            enforceMinSent: true,
            hardBounced: totals.hard_bounced,
            sent: totals.sent + totals.sync_bounced,
          });

          if (breach === null) {
            continue;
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
              and id = ${totals.campaign_id}
              and status = 'sending'
              and auto_pause_overridden_at is null
              and (sample_evaluate_at is null or sample_evaluated_at is not null)
              and recipients_sent + recipients_failed < recipients_total
            returning id, subject, recipients_total, recipients_sent, recipients_failed
          `);

          const [paused] = pausedRows;

          if (paused !== undefined) {
            autoPaused.push({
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
          }
        }

        return autoPaused;
      });

    const recordBatchInTx = (
      organization: OrganizationId,
      items: readonly DeliveryFeedbackBatchItem[]
    ) =>
      Effect.gen(function* recordFeedbackBatch() {
        const uniqueItems = deduplicateBatchByMessageId(items);

        if (uniqueItems.length === 0) {
          return [];
        }

        const claimedIds = yield* claimSnsMessagesBatch(
          organization,
          uniqueItems.map((item) => item.message)
        );

        const freshItems = uniqueItems.filter((item) =>
          claimedIds.has(item.message.id)
        );

        if (freshItems.length === 0) {
          return [];
        }

        const candidateSet = new Set<string>();

        const confirmationKeyMap = new Map<
          string,
          { readonly contactId: string; readonly emailLower: string }
        >();

        for (const { feedback } of freshItems) {
          if ("target" in feedback) {
            if (feedback.target.kind === "confirmation") {
              const emailLower = feedback.expectedRecipient.toLowerCase();

              confirmationKeyMap.set(
                pairKey(feedback.target.contactId, emailLower),
                {
                  contactId: feedback.target.contactId,
                  emailLower,
                }
              );
            }
          } else {
            for (const candidate of messageIdCandidates(
              feedback.providerMessageId
            )) {
              candidateSet.add(candidate);
            }
          }
        }

        const bySource = yield* lookupMessageIdTargets(organization, [
          ...candidateSet,
        ]);

        const confirmationTargets = yield* lookupTargetedConfirmations(
          organization,
          [...confirmationKeyMap.values()]
        );

        const resolved = resolveItemList(
          freshItems,
          bySource,
          confirmationTargets
        );

        if (resolved.length === 0) {
          return [];
        }

        const locked = yield* lockMatchedRows(organization, resolved);
        const effects = computeBatchEffects(resolved, locked);

        yield* persistDirtyDeliveryTimestamps(organization, locked);
        yield* persistDeliveryEvents(
          organization,
          effects.campaignEvents,
          effects.automationEvents
        );

        return yield* persistAggregatesAndAutoPause(
          organization,
          effects.campaignTotalsDeltas,
          effects.contactEngagementDeltas,
          effects.suppressionEntries
        );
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

    return {
      claimMessage: (message) =>
        db
          .transaction(() =>
            Effect.gen(function* claimInTransaction() {
              const organization = yield* currentOrganizationId;

              return yield* claimSnsMessage(organization, message);
            })
          )
          .pipe(Effect.orDie),

      pruneExpiredMessages: (now) =>
        Effect.gen(function* pruneSnsMessages() {
          const cutoff = DateTime.formatIso(now);
          let totalDeleted = 0;

          for (;;) {
            const { rows } = yield* db
              .execute<{ readonly deleted: number }>(sql`
                with doomed as (
                  select organization_id, message_id
                  from sns_messages
                  where expires_at <= ${cutoff}::timestamptz
                  order by expires_at asc, organization_id asc, message_id asc
                  limit ${SNS_EXPIRY_DELETE_BATCH_SIZE}
                  for update skip locked
                ),
                removed as (
                  delete from sns_messages as s
                  using doomed as d
                  where s.organization_id = d.organization_id
                    and s.message_id = d.message_id
                  returning 1
                )
                select count(*)::int as deleted from removed
              `)
              .pipe(Effect.orDie);

            const deleted = rows[0]?.deleted ?? 0;
            totalDeleted += deleted;

            if (deleted < SNS_EXPIRY_DELETE_BATCH_SIZE) {
              return totalDeleted;
            }
          }
        }),

      record: (message, feedback) =>
        db
          .transaction(() =>
            Effect.gen(function* recordSingleFeedback() {
              const organization = yield* currentOrganizationId;

              const paused = yield* recordBatchInTx(organization, [
                { feedback, message },
              ]);

              return Option.fromUndefinedOr(paused[0]);
            })
          )
          .pipe(Effect.orDie),

      recordBatch: (items) =>
        items.length === 0
          ? Effect.succeed([])
          : db
              .transaction(() =>
                Effect.gen(function* recordBatchFeedback() {
                  const organization = yield* currentOrganizationId;

                  return yield* recordBatchInTx(organization, items);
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

              const fresh = yield* claimSnsMessage(organization, message);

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

      releaseMessage: (messageId) =>
        Effect.gen(function* releaseSnsMessage() {
          const organization = yield* currentOrganizationId;

          yield* db.execute(sql`
            delete from sns_messages
            where organization_id = ${organization}
              and message_id = ${messageId}
          `);
        }).pipe(Effect.orDie),
    };
  })
);
