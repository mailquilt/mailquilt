import type { ContactTimelineFilter } from "@repo/core";
import { scrubUrl } from "@repo/core";
import type {
  ConsentEventSource,
  ContactId,
  ContactTimelineCategory,
  OrganizationId,
  ParsedTimelineCursor,
} from "@repo/domain";
import {
  ContactNotFound,
  ContactTimelinePage,
  DEFAULT_TIMELINE_PAGE_SIZE,
  formatContactTimelineCursor,
  MAX_TIMELINE_PAGE_SIZE,
  parseContactTimelineCursor,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Schema } from "effect";

import { withRepeatableReadReadOnly } from "../../helpers/newest-first-page.ts";
import { contacts } from "../../schema.ts";

const decodeTimelinePage = Schema.decodeUnknownEffect(ContactTimelinePage);

const MAX_SUMMARY_LENGTH = 500;

interface TimelineCandidate {
  readonly id: string;
  readonly item: object;
  readonly occurredAtIso: string;
}

const truncateSummary = (value: string | null) => {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (trimmed.length === 0) {
    return null;
  }

  return trimmed.length <= MAX_SUMMARY_LENGTH
    ? trimmed
    : `${trimmed.slice(0, MAX_SUMMARY_LENGTH - 1)}…`;
};

const compareCandidatesDesc = (a: TimelineCandidate, b: TimelineCandidate) => {
  if (a.occurredAtIso !== b.occurredAtIso) {
    return a.occurredAtIso > b.occurredAtIso ? -1 : 1;
  }

  if (a.id !== b.id) {
    return a.id > b.id ? -1 : 1;
  }

  return 0;
};

const clampLimit = (limit: number | undefined) => {
  if (limit === undefined) {
    return DEFAULT_TIMELINE_PAGE_SIZE;
  }

  return Math.max(1, Math.min(MAX_TIMELINE_PAGE_SIZE, Math.trunc(limit)));
};

const deliveryKindsForCategory = (category: ContactTimelineCategory) => {
  if (category === "sends") {
    return ["sent"] as const;
  }

  if (category === "engagement") {
    return [
      "opened",
      "clicked",
      "bounced",
      "soft-bounced",
      "complained",
    ] as const;
  }

  if (category === "consent") {
    return ["unsubscribed"] as const;
  }

  if (category === "events") {
    return [] as const;
  }

  return [
    "sent",
    "opened",
    "clicked",
    "bounced",
    "soft-bounced",
    "complained",
    "unsubscribed",
  ] as const;
};

const consentTitleFor = (action: string, listName: string | null) => {
  if (action === "subscribed") {
    return listName === null
      ? "Subscribed to list"
      : `Subscribed to ${listName}`;
  }

  if (action === "confirmed") {
    return listName === null
      ? "Confirmed subscription"
      : `Confirmed subscription to ${listName}`;
  }

  if (action === "reconfirmed") {
    return listName === null
      ? "Express consent re-confirmed"
      : `Express consent re-confirmed for ${listName}`;
  }

  if (action === "consent_expired") {
    return listName === null
      ? "Implied consent expired"
      : `Implied consent expired for ${listName}`;
  }

  if (action === "unsubscribed") {
    return listName === null
      ? "Unsubscribed from list"
      : `Unsubscribed from ${listName}`;
  }

  if (action === "opt_out_lifted") {
    return "Opt-out lifted";
  }

  if (action === "tracking_consent_updated") {
    return "Tracking consent updated";
  }

  if (action === "consent_manager_linked") {
    return "Linked to Consent Manager";
  }

<<<<<<< HEAD
  if (action === "sunset_warned") {
    return "Entered sunset win-back window";
  }

  if (action === "sunset_tagged") {
    return "Tagged as inactive by sunset policy";
  }

  if (action === "snoozed") {
    return "Paused marketing emails";
  }

  if (action === "snooze_resumed") {
    return "Resumed marketing emails";
  }

  if (action === "frequency_updated") {
    return "Updated email frequency";
  }

  return "Opted out of all marketing email";
};

const CONSENT_SOURCE_TEXT = {
  api: "Via API",
  automation: "Via automation",
  "consent-manager": "Via Consent Manager",
  "double-opt-in": "Confirmed via double opt-in",
  import: "Via CSV import",
  "incoming-webhook": "Via incoming webhook",
  member: "By team member",
  "one-click": "Via one-click unsubscribe header",
  preferences: "Via preference center",
  "reconfirm-link": "Via re-confirmation link",
  "signup-form": "Via signup form",
  sunset: "Via automated sunset policy",
  system: "Automatic expiry sweep",
  "unsubscribe-link": "Via unsubscribe link",
} as const satisfies Record<ConsentEventSource, string>;

const CONSENT_SOURCE_BY_KEY = new Map<string, string>(
  Object.entries(CONSENT_SOURCE_TEXT)
);

interface DeliveryEventTimelineRow {
  readonly automation_id: string | null;
  readonly automation_name: string | null;
  readonly automation_run_id: string | null;
  readonly automation_step_id: string | null;
  readonly bot_score: number | null;
  readonly campaign_id: string | null;
  readonly campaign_subject: string | null;
  readonly click_classification: string | null;
  readonly id: number;
  readonly kind: string;
  readonly likely_machine_open: boolean | null;
  readonly occurred_at: Date;
  readonly occurred_at_iso: string;
  readonly url: string | null;
}

const mapDeliveryRow = (row: DeliveryEventTimelineRow) => {
  const itemId = `de:${row.id}`;
  const occurredAt = DateTime.fromDateUnsafe(row.occurred_at);
  const originLabel = row.campaign_subject ?? row.automation_name;

  const originFields = {
    automationId: row.automation_id,
    automationName: row.automation_name,
    automationRunId: row.automation_run_id,
    automationStepId: row.automation_step_id,
    campaignId: row.campaign_id,
    campaignSubject: row.campaign_subject,
  };

  if (row.kind === "sent") {
    if (row.campaign_id !== null) {
      return {
        id: itemId,
        item: {
          campaignId: row.campaign_id,
          campaignSubject: row.campaign_subject,
          id: itemId,
          kind: "campaign_sent",
          occurredAt,
          summary: truncateSummary(row.campaign_subject),
          title: "Campaign sent",
        },
        occurredAtIso: row.occurred_at_iso,
      };
    }

    return {
      id: itemId,
      item: {
        automationId: row.automation_id,
        automationName: row.automation_name,
        automationRunId: row.automation_run_id,
        automationStepId: row.automation_step_id,
        id: itemId,
        kind: "automation_sent",
        occurredAt,
        summary: truncateSummary(row.automation_name),
        title: "Automation email sent",
      },
      occurredAtIso: row.occurred_at_iso,
    };
  }

  if (row.kind === "opened") {
    return {
      id: itemId,
      item: {
        ...originFields,
        id: itemId,
        kind: "email_opened",
        likelyMachineOpen: row.likely_machine_open,
        occurredAt,
        summary: truncateSummary(originLabel),
        title: "Email opened",
      },
      occurredAtIso: row.occurred_at_iso,
    };
  }

  if (row.kind === "clicked") {
    const safeUrl = row.url === null ? null : scrubUrl(row.url);

    return {
      id: itemId,
      item: {
        ...originFields,
        botScore: row.bot_score,
        clickClassification: row.click_classification,
        id: itemId,
        kind: "link_clicked",
        occurredAt,
        summary: truncateSummary(safeUrl ?? originLabel),
        title: "Link clicked",
        url: safeUrl,
      },
      occurredAtIso: row.occurred_at_iso,
    };
  }

  if (row.kind === "bounced" || row.kind === "soft-bounced") {
    const bounceType = row.kind === "bounced" ? "hard" : "soft";

    return {
      id: itemId,
      item: {
        ...originFields,
        bounceType,
        id: itemId,
        kind: "bounced",
        occurredAt,
        summary: truncateSummary(originLabel),
        title:
          bounceType === "hard" ? "Email hard bounced" : "Email soft bounced",
        transactionalMessageId: null,
        transactionalSubject: null,
      },
      occurredAtIso: row.occurred_at_iso,
    };
  }

  if (row.kind === "complained") {
    return {
      id: itemId,
      item: {
        ...originFields,
        id: itemId,
        kind: "complained",
        occurredAt,
        summary: truncateSummary(originLabel),
        title: "Spam complaint recorded",
        transactionalMessageId: null,
        transactionalSubject: null,
      },
      occurredAtIso: row.occurred_at_iso,
    };
  }

  return {
    id: itemId,
    item: {
      ...originFields,
      id: itemId,
      kind: "unsubscribed",
      occurredAt,
      summary: truncateSummary(originLabel),
      title: "Unsubscribed from email",
    },
    occurredAtIso: row.occurred_at_iso,
  };
};

const loadDeliveryCandidates = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: ContactId,
  category: ContactTimelineCategory,
  cursor: ParsedTimelineCursor | null,
  sourceLimit: number
) => {
  const kinds = deliveryKindsForCategory(category);

  if (kinds.length === 0) {
    return Effect.succeed<readonly TimelineCandidate[]>([]);
  }

  const kindLiterals = sql.join(
    kinds.map((kind) => sql`${kind}`),
    sql`, `
  );

  const cursorClause =
    cursor === null
      ? sql``
      : sql`
          and de.occurred_at <= ${cursor.occurredAtIso}::timestamptz
          and (
            de.occurred_at < ${cursor.occurredAtIso}::timestamptz
            or (('de:' || de.id::text) collate "C" < ${cursor.id} collate "C")
          )
        `;

  return db
    .execute<DeliveryEventTimelineRow>(sql`
      select
        de.id,
        de.kind,
        de.campaign_id,
        c.subject as campaign_subject,
        de.automation_run_id,
        de.automation_step_id,
        ar.automation_id,
        a.name as automation_name,
        de.url,
        de.likely_machine_open,
        de.click_classification,
        de.bot_score,
        de.occurred_at,
        to_char(de.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at_iso
      from delivery_events de
      left join campaigns c
        on c.organization_id = de.organization_id
       and c.id = de.campaign_id
      left join automation_runs ar
        on ar.organization_id = de.organization_id
       and ar.id = de.automation_run_id
      left join automations a
        on a.organization_id = ar.organization_id
       and a.id = ar.automation_id
      where de.organization_id = ${organization}
        and de.contact_id = ${contactId}
        and de.kind in (${kindLiterals})
        ${cursorClause}
      order by de.occurred_at desc, ('de:' || de.id::text) collate "C" desc
      limit ${sourceLimit}
    `)
    .pipe(
      Effect.orDie,
      Effect.map(({ rows }) => rows.map(mapDeliveryRow))
    );
};

interface TransactionalSentTimelineRow {
  readonly id: string;
  readonly occurred_at: Date;
  readonly occurred_at_iso: string;
  readonly status: string;
  readonly subject: string;
  readonly template_id: string | null;
}

const transactionalSentTitle = (status: string) => {
  if (status === "failed") {
    return "Transactional email failed";
  }

  if (status === "queued") {
    return "Transactional email queued";
  }

  if (status === "sending") {
    return "Transactional email sending";
  }

  if (status === "scheduled") {
    return "Transactional email scheduled";
  }

  if (status === "cancelled") {
    return "Transactional email cancelled";
  }

  if (status === "sandbox") {
    return "Transactional email sandbox dry run";
  }

  return "Transactional email sent";
};

const loadTransactionalSentCandidates = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactEmail: string,
  category: ContactTimelineCategory,
  cursor: ParsedTimelineCursor | null,
  sourceLimit: number
) => {
  if (category !== "all" && category !== "sends") {
    return Effect.succeed<readonly TimelineCandidate[]>([]);
  }

  const cursorClause =
    cursor === null
      ? sql``
      : sql`
          and coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) <= ${cursor.occurredAtIso}::timestamptz
          and (
            coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) < ${cursor.occurredAtIso}::timestamptz
            or (('trx:' || tm.id) collate "C" < ${cursor.id} collate "C")
          )
        `;

  return db
    .execute<TransactionalSentTimelineRow>(sql`
      select
        combined.id,
        combined.subject,
        combined.status,
        combined.template_id,
        combined.occurred_at,
        combined.occurred_at_iso
      from (
        (
          select
            tm.id,
            tm.subject,
            tm.status,
            tm.template_id,
            coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) as occurred_at,
            to_char(
              coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) at time zone 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
            ) as occurred_at_iso
          from transactional_messages tm
          where tm.organization_id = ${organization}
            and lower(tm.to_email) = lower(${contactEmail})
            ${cursorClause}
          order by coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) desc, ('trx:' || tm.id) collate "C" desc
          limit ${sourceLimit}
        )
        union
        (
          select
            tm.id,
            tm.subject,
            tm.status,
            tm.template_id,
            coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) as occurred_at,
            to_char(
              coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) at time zone 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
            ) as occurred_at_iso
          from transactional_messages tm
          where tm.organization_id = ${organization}
            and (
              exists (
                select 1 from unnest(tm.cc_emails) as cc_email
                where lower(cc_email) = lower(${contactEmail})
              )
              or exists (
                select 1 from unnest(tm.bcc_emails) as bcc_email
                where lower(bcc_email) = lower(${contactEmail})
              )
            )
            ${cursorClause}
          order by coalesce(tm.sent_at, tm.failed_at, tm.cancelled_at, tm.created_at) desc, ('trx:' || tm.id) collate "C" desc
          limit ${sourceLimit}
        )
      ) as combined
      order by combined.occurred_at desc, ('trx:' || combined.id) collate "C" desc
      limit ${sourceLimit}
    `)
    .pipe(
      Effect.orDie,
      Effect.map(({ rows }) =>
        rows.map((row) => {
          const itemId = `trx:${row.id}`;

          const title = transactionalSentTitle(row.status);

          return {
            id: itemId,
            item: {
              id: itemId,
              kind: "transactional_sent",
              occurredAt: DateTime.fromDateUnsafe(row.occurred_at),
              status: row.status,
              subject: row.subject,
              summary: truncateSummary(row.subject),
              templateId: row.template_id,
              title,
              transactionalMessageId: row.id,
            },
            occurredAtIso: row.occurred_at_iso,
          } satisfies TimelineCandidate;
        })
      )
    );
};

interface TransactionalFeedbackTimelineRow {
  readonly id: string;
  readonly kind: "complained" | "hard" | "soft";
  readonly occurred_at: Date;
  readonly occurred_at_iso: string;
  readonly prefix: "txcm" | "txhb" | "txsb";
  readonly subject: string;
}

const EMPTY_TIMELINE_ORIGIN = {
  automationId: null,
  automationName: null,
  automationRunId: null,
  automationStepId: null,
  campaignId: null,
  campaignSubject: null,
} as const;

const mapTransactionalFeedbackRow = (row: TransactionalFeedbackTimelineRow) => {
  const id = `${row.prefix}:${row.id}`;
  const occurredAt = DateTime.fromDateUnsafe(row.occurred_at);
  const summary = truncateSummary(row.subject);

  if (row.kind === "complained") {
    return {
      id,
      item: {
        ...EMPTY_TIMELINE_ORIGIN,
        id,
        kind: "complained",
        occurredAt,
        summary,
        title: "Transactional spam complaint recorded",
        transactionalMessageId: row.id,
        transactionalSubject: row.subject,
      },
      occurredAtIso: row.occurred_at_iso,
    } satisfies TimelineCandidate;
  }

  return {
    id,
    item: {
      ...EMPTY_TIMELINE_ORIGIN,
      bounceType: row.kind,
      id,
      kind: "bounced",
      occurredAt,
      summary,
      title:
        row.kind === "hard"
          ? "Transactional email hard bounced"
          : "Transactional email soft bounced",
      transactionalMessageId: row.id,
      transactionalSubject: row.subject,
    },
    occurredAtIso: row.occurred_at_iso,
  } satisfies TimelineCandidate;
};

const loadTransactionalFeedbackCandidates = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactEmail: string,
  category: ContactTimelineCategory,
  cursor: ParsedTimelineCursor | null,
  sourceLimit: number
) => {
  if (category !== "all" && category !== "engagement") {
    return Effect.succeed<readonly TimelineCandidate[]>([]);
  }

  const cursorClause =
    cursor === null
      ? sql``
      : sql`
          and occurred_at <= ${cursor.occurredAtIso}::timestamptz
          and (
            occurred_at < ${cursor.occurredAtIso}::timestamptz
            or ((prefix || ':' || id) collate "C" < ${cursor.id} collate "C")
          )
        `;

  return db
    .execute<TransactionalFeedbackTimelineRow>(sql`
      with tx_feedback as (
        select
          tm.id,
          tm.subject,
          fb.prefix,
          fb.kind,
          fb.occurred_at
        from transactional_recipient_feedback trf
        inner join transactional_messages tm
          on tm.organization_id = trf.organization_id
         and tm.id = trf.message_id
        cross join lateral (
          values
            ('txhb', 'hard', trf.hard_bounced_at),
            ('txsb', 'soft', trf.soft_bounced_at),
            ('txcm', 'complained', trf.complained_at)
        ) as fb(prefix, kind, occurred_at)
        where trf.organization_id = ${organization}
          and trf.email_lower = lower(${contactEmail})
          and fb.occurred_at is not null
        union all
        select
          tm.id,
          tm.subject,
          fb.prefix,
          fb.kind,
          fb.occurred_at
        from transactional_messages tm
        cross join lateral (
          values
            ('txhb', 'hard', tm.hard_bounced_at),
            ('txsb', 'soft', tm.soft_bounced_at),
            ('txcm', 'complained', tm.complained_at)
        ) as fb(prefix, kind, occurred_at)
        where tm.organization_id = ${organization}
          and lower(tm.to_email) = lower(${contactEmail})
          and cardinality(tm.cc_emails) = 0
          and cardinality(tm.bcc_emails) = 0
          and fb.occurred_at is not null
          and not exists (
            select 1
            from transactional_recipient_feedback trf
            where trf.organization_id = tm.organization_id
              and trf.message_id = tm.id
              and trf.email_lower = lower(tm.to_email)
              and (
                (fb.kind = 'hard' and trf.hard_bounced_at is not null)
                or (fb.kind = 'soft' and trf.soft_bounced_at is not null)
                or (fb.kind = 'complained' and trf.complained_at is not null)
              )
          )
      )
      select
        id,
        subject,
        prefix,
        kind,
        occurred_at,
        to_char(
          occurred_at at time zone 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
        ) as occurred_at_iso
      from tx_feedback
      where true
        ${cursorClause}
      order by occurred_at desc, (prefix || ':' || id) collate "C" desc
      limit ${sourceLimit}
    `)
    .pipe(
      Effect.orDie,
      Effect.map(({ rows }) => rows.map(mapTransactionalFeedbackRow))
    );
};

interface ConsentTimelineRow {
  readonly action: string;
  readonly consent_artifact_id: string | null;
  readonly id: number;
  readonly list_id: string | null;
  readonly list_name: string | null;
  readonly occurred_at: Date;
  readonly occurred_at_iso: string;
  readonly source: string;
}

const loadConsentCandidates = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: ContactId,
  category: ContactTimelineCategory,
  cursor: ParsedTimelineCursor | null,
  sourceLimit: number
) => {
  if (category !== "all" && category !== "consent") {
    return Effect.succeed<readonly TimelineCandidate[]>([]);
  }

  const cursorClause =
    cursor === null
      ? sql``
      : sql`
          and cce.occurred_at <= ${cursor.occurredAtIso}::timestamptz
          and (
            cce.occurred_at < ${cursor.occurredAtIso}::timestamptz
            or (('ce:' || cce.id::text) collate "C" < ${cursor.id} collate "C")
          )
        `;

  return db
    .execute<ConsentTimelineRow>(sql`
      select
        cce.id,
        cce.action,
        cce.source,
        cce.list_id,
        l.name as list_name,
        cce.consent_artifact_id,
        cce.occurred_at,
        to_char(cce.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at_iso
      from contact_consent_events cce
      left join lists l
        on l.organization_id = cce.organization_id
       and l.id = cce.list_id
      where cce.organization_id = ${organization}
        and cce.contact_id = ${contactId}
        ${cursorClause}
      order by cce.occurred_at desc, ('ce:' || cce.id::text) collate "C" desc
      limit ${sourceLimit}
    `)
    .pipe(
      Effect.orDie,
      Effect.map(({ rows }) =>
        rows.map((row) => {
          const itemId = `ce:${row.id}`;

          return {
            id: itemId,
            item: {
              action: row.action,
              consentArtifactId: row.consent_artifact_id,
              id: itemId,
              kind: "consent_event",
              listId: row.list_id,
              listName: row.list_name,
              occurredAt: DateTime.fromDateUnsafe(row.occurred_at),
              source: row.source,
              summary: CONSENT_SOURCE_BY_KEY.get(row.source) ?? null,
              title: consentTitleFor(row.action, row.list_name),
            },
            occurredAtIso: row.occurred_at_iso,
          } satisfies TimelineCandidate;
        })
      )
    );
};

interface ContactEventTimelineRow {
  readonly id: string;
  readonly name: string;
  readonly occurred_at: Date;
  readonly occurred_at_iso: string;
  readonly properties: Readonly<
    Record<string, string | number | boolean | null>
  >;
  readonly source: string;
}

const formatEventSummary = (
  properties: Readonly<Record<string, string | number | boolean | null>>
) => {
  const entries = Object.entries(properties);

  if (entries.length === 0) {
    return null;
  }

  const preview = entries
    .slice(0, 4)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(", ");

  return truncateSummary(preview);
};

const loadContactEventCandidates = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: ContactId,
  category: ContactTimelineCategory,
  cursor: ParsedTimelineCursor | null,
  sourceLimit: number
) => {
  if (category !== "all" && category !== "events") {
    return Effect.succeed<readonly TimelineCandidate[]>([]);
  }

  const cursorClause =
    cursor === null
      ? sql``
      : sql`
          and ce.occurred_at <= ${cursor.occurredAtIso}::timestamptz
          and (
            ce.occurred_at < ${cursor.occurredAtIso}::timestamptz
            or (('evt:' || ce.id) collate "C" < ${cursor.id} collate "C")
          )
        `;

  return db
    .execute<ContactEventTimelineRow>(sql`
      select
        ce.id,
        ce.name,
        ce.source,
        ce.properties,
        ce.occurred_at,
        to_char(ce.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at_iso
      from contact_events ce
      where ce.organization_id = ${organization}
        and ce.contact_id = ${contactId}
        ${cursorClause}
      order by ce.occurred_at desc, ('evt:' || ce.id) collate "C" desc
      limit ${sourceLimit}
    `)
    .pipe(
      Effect.orDie,
      Effect.map(({ rows }) =>
        rows.map((row) => {
          const itemId = `evt:${row.id}`;

          return {
            id: itemId,
            item: {
              eventId: row.id,
              eventName: row.name,
              id: itemId,
              kind: "contact_event",
              occurredAt: DateTime.fromDateUnsafe(row.occurred_at),
              properties: row.properties,
              source: row.source,
              summary: formatEventSummary(row.properties),
              title: row.name,
            },
            occurredAtIso: row.occurred_at_iso,
          } satisfies TimelineCandidate;
        })
      )
    );
};

/**
 * Loads one cursor-paged slice of a Contact's chronological Activity Timeline
 * across `delivery_events`, `transactional_messages`, `contact_consent_events`,
 * and `contact_events` inside one read-only repeatable-read snapshot. Every
 * source query is Organization-scoped and bounded to `limit + 1` rows before
 * merging in memory.
 */
export const loadContactTimeline = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: ContactId,
  filter: ContactTimelineFilter
) =>
  withRepeatableReadReadOnly(db, () =>
    Effect.gen(function* readContactTimeline() {
      const [contactRow] = yield* db
        .select({ email: contacts.email, id: contacts.id })
        .from(contacts)
        .where(
          and(
            eq(contacts.organizationId, organization),
            eq(contacts.id, contactId)
          )
        )
        .pipe(Effect.orDie);

      if (contactRow === undefined) {
        return yield* new ContactNotFound();
      }

      const category = filter.kind ?? "all";
      const limit = clampLimit(filter.limit);
      const sourceLimit = limit + 1;

      const parsedCursor =
        filter.cursor === undefined
          ? null
          : parseContactTimelineCursor(filter.cursor);

      const [
        deliveryItems,
        transactionalSentItems,
        transactionalFeedbackItems,
        consentItems,
        contactEventItems,
      ] = yield* Effect.all([
        loadDeliveryCandidates(
          db,
          organization,
          contactId,
          category,
          parsedCursor,
          sourceLimit
        ),
        loadTransactionalSentCandidates(
          db,
          organization,
          contactRow.email,
          category,
          parsedCursor,
          sourceLimit
        ),
        loadTransactionalFeedbackCandidates(
          db,
          organization,
          contactRow.email,
          category,
          parsedCursor,
          sourceLimit
        ),
        loadConsentCandidates(
          db,
          organization,
          contactId,
          category,
          parsedCursor,
          sourceLimit
        ),
        loadContactEventCandidates(
          db,
          organization,
          contactId,
          category,
          parsedCursor,
          sourceLimit
        ),
      ]);

      const merged = [
        ...deliveryItems,
        ...transactionalSentItems,
        ...transactionalFeedbackItems,
        ...consentItems,
        ...contactEventItems,
      ].toSorted(compareCandidatesDesc);

      const hasMore = merged.length > limit;
      const pageSlice = hasMore ? merged.slice(0, limit) : merged;
      const last = pageSlice.at(-1);

      const nextCursor =
        hasMore && last !== undefined
          ? formatContactTimelineCursor(last.occurredAtIso, last.id)
          : null;

      return yield* decodeTimelinePage({
        items: pageSlice.map((entry) => entry.item),
        nextCursor,
      }).pipe(Effect.orDie);
    })
  ).pipe(Effect.catchTag("SqlError", Effect.die));
