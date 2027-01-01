import type { ProviderFeedbackKind } from "@repo/core";
import { newSuppressionId } from "@repo/domain";
import type { OrganizationId, SuppressionReason } from "@repo/domain";
import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";

import { compareAscii } from "./compare-ascii.ts";
import { isUniqueConstraintViolation } from "./pg-errors.ts";
import {
  computeSuppressionEmailHash,
  normalizeSuppressionEmail,
} from "./suppression-hash.ts";

const SOFT_BOUNCES_TO_SUPPRESS = 3;

const SOFT_BOUNCE_DAYS = 7;

const SUPPRESSION_EMAIL_CONSTRAINT = "suppressions_organization_id_email_key";

const SUPPRESSION_EMAIL_HASH_CONSTRAINT =
  "suppressions_organization_id_email_hash_key";

/**
 * Monotonic precedence order for Suppression reasons. Exported so GDPR
 * Contact deletion (`ContactsLive.remove`) shares the exact same ranking.
 */
export const SUPPRESSION_REASON_RANK: Record<SuppressionReason, number> = {
  complaint: 4,
  "hard-bounce": 3,
  manual: 0,
  "soft-bounce": 2,
  unsubscribed: 1,
};

const toSuppressionReason = (value: string) => {
  if (
    value === "complaint" ||
    value === "hard-bounce" ||
    value === "soft-bounce" ||
    value === "unsubscribed" ||
    value === "manual"
  ) {
    return value;
  }

  return "manual" as const;
};

const isLegacySuppressionRaceError = (error: Error) =>
  isUniqueConstraintViolation(error, SUPPRESSION_EMAIL_CONSTRAINT) ||
  isUniqueConstraintViolation(error, SUPPRESSION_EMAIL_HASH_CONSTRAINT);

/** SQL severity rank expression matching `SUPPRESSION_REASON_RANK`. */
export const suppressionReasonRankSql = (column: SQL) =>
  sql`(case ${column} when 'complaint' then 4 when 'hard-bounce' then 3 when 'soft-bounce' then 2 when 'unsubscribed' then 1 else 0 end)`;

const backfillLegacyHashesAndUpsert = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  orderedRows: readonly {
    readonly email: string;
    readonly emailHash: string;
    readonly id: string;
    readonly reason: SuppressionReason;
  }[]
) => {
  const payloadJson = JSON.stringify(orderedRows);

  const runAttempt = () =>
    db.transaction(() =>
      Effect.gen(function* backfillAndUpsertInTx() {
        // WARNING: lock matching legacy `email_hash IS NULL` rows in ascending `id` order to prevent 40P01 deadlocks and merge duplicates into existing hashed siblings before backfilling `email_hash` (S3A-01, S19-01).
        const { rows: legacyRows } = yield* db.execute<{
          readonly legacy_id: string;
          readonly legacy_reason: string;
          readonly target_hash: string;
        }>(sql`
          with input_rows as (
            select
              u.email,
              u."emailHash" as email_hash
            from jsonb_to_recordset(${payloadJson}::jsonb) as u(
              id text,
              email text,
              "emailHash" text,
              reason text
            )
          )
          select
            s.id as legacy_id,
            s.reason as legacy_reason,
            u.email_hash as target_hash
          from suppressions as s
          inner join input_rows as u
            on lower(s.email) = lower(u.email)
          where s.organization_id = ${organization}
            and s.email_hash is null
          order by s.id asc
          for update of s
        `);

        if (legacyRows.length > 0) {
          const targetHashes = [
            ...new Set(legacyRows.map((row) => row.target_hash)),
          ];

          const { rows: siblingRows } = yield* db.execute<{
            readonly email_hash: string;
            readonly sibling_id: string;
            readonly sibling_reason: string;
          }>(sql`
            select
              s.id as sibling_id,
              s.email_hash as email_hash,
              s.reason as sibling_reason
            from suppressions as s
            where s.organization_id = ${organization}
              and s.email_hash = any(${sql.param(targetHashes)}::text[])
            order by s.id asc
            for update
          `);

          const siblingByHash = new Map<
            string,
            { readonly id: string; reason: SuppressionReason }
          >();

          for (const sibling of siblingRows) {
            siblingByHash.set(sibling.email_hash, {
              id: sibling.sibling_id,
              reason: toSuppressionReason(sibling.sibling_reason),
            });
          }

          const duplicateLegacyIds: string[] = [];
          const siblingReasonUpgrades = new Map<string, SuppressionReason>();
          const backfillIds: string[] = [];
          const backfillHashes: string[] = [];

          for (const legacy of legacyRows) {
            const sibling = siblingByHash.get(legacy.target_hash);

            if (sibling === undefined) {
              backfillIds.push(legacy.legacy_id);
              backfillHashes.push(legacy.target_hash);
            } else {
              duplicateLegacyIds.push(legacy.legacy_id);
              const legacyReason = toSuppressionReason(legacy.legacy_reason);

              if (
                SUPPRESSION_REASON_RANK[legacyReason] >
                SUPPRESSION_REASON_RANK[sibling.reason]
              ) {
                sibling.reason = legacyReason;
                siblingReasonUpgrades.set(sibling.id, legacyReason);
              }
            }
          }

          if (siblingReasonUpgrades.size > 0) {
            const upgradeEntries = [
              ...siblingReasonUpgrades.entries(),
            ].toSorted(([leftId], [rightId]) => compareAscii(leftId, rightId));

            const upgradeIds = upgradeEntries.map(([id]) => id);
            const upgradeReasons = upgradeEntries.map(([, reason]) => reason);

            // WARNING: update only `reason` on the existing hashed sibling so GDPR-erased rows retain `email = NULL`.
            yield* db.execute(sql`
              update suppressions as s
              set reason = v.reason
              from unnest(
                ${sql.param(upgradeIds)}::text[],
                ${sql.param(upgradeReasons)}::text[]
              ) as v(id, reason)
              where s.organization_id = ${organization}
                and s.id = v.id
                and ${suppressionReasonRankSql(sql`v.reason`)} > ${suppressionReasonRankSql(sql`s.reason`)}
            `);
          }

          if (duplicateLegacyIds.length > 0) {
            yield* db.execute(sql`
              delete from suppressions
              where organization_id = ${organization}
                and id = any(${sql.param(duplicateLegacyIds)}::text[])
                and email_hash is null
            `);
          }

          if (backfillIds.length > 0) {
            yield* db.execute(sql`
              update suppressions as s
              set email_hash = v.email_hash
              from unnest(
                ${sql.param(backfillIds)}::text[],
                ${sql.param(backfillHashes)}::text[]
              ) as v(id, email_hash)
              where s.organization_id = ${organization}
                and s.id = v.id
                and s.email_hash is null
            `);
          }
        }

        const { rows: upserted } = yield* db.execute<{
          readonly email_hash: string;
          readonly id: string;
          readonly reason: string;
        }>(sql`
          insert into suppressions (id, organization_id, email, email_hash, reason)
          select
            u.id,
            ${organization},
            u.email,
            u."emailHash",
            u.reason
          from jsonb_to_recordset(${payloadJson}::jsonb) as u(
            id text,
            email text,
            "emailHash" text,
            reason text
          )
          order by u."emailHash" asc
          on conflict (organization_id, email_hash) where email_hash is not null do update
            set reason = excluded.reason
            where ${suppressionReasonRankSql(sql`excluded.reason`)} > ${suppressionReasonRankSql(sql`suppressions.reason`)}
          returning id, email_hash, reason
        `);

        return upserted;
      })
    );

  return runAttempt().pipe(
    Effect.catchIf(isLegacySuppressionRaceError, () => runAttempt())
  );
};

/**
 * Inserts or monotonically upgrades Suppressions for a batch of addresses,
 * returning each newly inserted or reason-upgraded entry (`id`, `email`,
 * `reason`) so callers can trigger downstream provider suppression sync.
 */
export const upsertSuppressionsBatchDetailed = (
  db: EffectPgDatabase,
  orgKey: Uint8Array,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  entries: readonly {
    readonly email: string;
    readonly reason: SuppressionReason;
  }[]
) =>
  Effect.gen(function* upsertSuppressionsDetailed() {
    if (entries.length === 0) {
      const empty: readonly {
        readonly email: string;
        readonly id: string;
        readonly reason: SuppressionReason;
      }[] = [];

      return empty;
    }

    const byNormalized = new Map<
      string,
      { readonly email: string; readonly reason: SuppressionReason }
    >();

    for (const entry of entries) {
      const normalized = normalizeSuppressionEmail(entry.email);
      const existing = byNormalized.get(normalized);

      if (
        existing === undefined ||
        SUPPRESSION_REASON_RANK[entry.reason] >
          SUPPRESSION_REASON_RANK[existing.reason]
      ) {
        byNormalized.set(normalized, entry);
      }
    }

    const rows: {
      readonly email: string;
      readonly emailHash: string;
      readonly id: string;
      readonly reason: SuppressionReason;
    }[] = [];

    for (const [, entry] of byNormalized) {
      const id = yield* newSuppressionId.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random)
      );

      rows.push({
        email: entry.email,
        emailHash: computeSuppressionEmailHash(orgKey, entry.email),
        id,
        reason: entry.reason,
      });
    }

    const orderedRows = rows.toSorted((a, b) =>
      compareAscii(a.emailHash, b.emailHash)
    );

    const emailByHash = new Map<string, string>(
      orderedRows.map((row) => [row.emailHash, row.email])
    );

    const upserted = yield* backfillLegacyHashesAndUpsert(
      db,
      organization,
      orderedRows
    );

    return upserted.map((row) => ({
      email: emailByHash.get(row.email_hash) ?? "",
      id: row.id,
      reason: toSuppressionReason(row.reason),
    }));
  });

/**
 * Inserts or monotonically upgrades Suppressions for a batch of addresses,
 * ordered by `email_hash` to prevent lock-order deadlocks on the partial
 * unique `(organization_id, email_hash) WHERE email_hash IS NOT NULL` index.
 *
 * Callers must resolve `orgKey` OUTSIDE any child-table transaction so
 * `organizations` is never locked after child rows (ADR 0049).
 */
export const upsertSuppressionsBatch = (
  db: EffectPgDatabase,
  orgKey: Uint8Array,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  entries: readonly {
    readonly email: string;
    readonly reason: SuppressionReason;
  }[]
) =>
  upsertSuppressionsBatchDetailed(
    db,
    orgKey,
    random,
    organization,
    entries
  ).pipe(Effect.map((upserted) => upserted.map((row) => row.id)));

/** Inserts or monotonically upgrades one Suppression using `upsertSuppressionsBatch`. */
export const upsertSuppression = (
  db: EffectPgDatabase,
  orgKey: Uint8Array,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  entry: {
    readonly email: string;
    readonly reason: SuppressionReason;
  }
) => upsertSuppressionsBatch(db, orgKey, random, organization, [entry]);

/**
 * Applies bounce and complaint Suppression rules for an address: hard bounces
 * and complaints immediately upsert a Suppression (upgrading any
 * lower-ranked reason monotonically), while soft bounces insert `soft-bounce`
 * once the address accumulates 3 soft bounces within 7 days across Campaigns,
 * confirmations, Transactional Messages, and Automations.
 */
export const suppressAddressForFeedback = (
  db: EffectPgDatabase,
  orgKey: Uint8Array,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  email: string,
  kind: ProviderFeedbackKind
) =>
  suppressAddressesForFeedbackBatch(db, orgKey, random, organization, [
    { email, kind },
  ]);

/**
 * Applies bounce and complaint Suppression rules for a batch of addresses in
 * bounded bulk statements (immediate hard-bounce/complaint upserts and 7-day
 * soft-bounce threshold checks), ordered by `email_hash` to avoid lock-order
 * deadlocks on the partial unique `(organization_id, email_hash)` index.
 *
 * Callers must resolve `orgKey` OUTSIDE any child-table transaction (ADR 0049).
 */
export const suppressAddressesForFeedbackBatch = (
  db: EffectPgDatabase,
  orgKey: Uint8Array,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  entries: readonly {
    readonly email: string;
    readonly kind: ProviderFeedbackKind;
  }[]
) =>
  Effect.gen(function* suppressBatch() {
    if (entries.length === 0) {
      return;
    }

    const immediateEntries: {
      readonly email: string;
      readonly reason: "hard-bounce" | "complaint";
    }[] = [];

    const immediateNormalized = new Set<string>();
    const softByNormalized = new Map<string, string>();

    for (const entry of entries) {
      const normalized = normalizeSuppressionEmail(entry.email);

      if (entry.kind === "soft-bounce") {
        if (!softByNormalized.has(normalized)) {
          softByNormalized.set(normalized, entry.email);
        }
      } else {
        immediateNormalized.add(normalized);
        immediateEntries.push({ email: entry.email, reason: entry.kind });
      }
    }

    if (immediateEntries.length > 0) {
      yield* upsertSuppressionsBatch(
        db,
        orgKey,
        random,
        organization,
        immediateEntries
      );
    }

    const softList = [...softByNormalized.entries()].filter(
      ([normalized]) => !immediateNormalized.has(normalized)
    );

    if (softList.length === 0) {
      return;
    }

    const softRows: {
      readonly email: string;
      readonly emailHash: string;
      readonly id: string;
    }[] = [];

    for (const [, email] of softList) {
      const id = yield* newSuppressionId.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random)
      );

      softRows.push({
        email,
        emailHash: computeSuppressionEmailHash(orgKey, email),
        id,
      });
    }

    const orderedSoftRows = softRows.toSorted((a, b) =>
      compareAscii(a.emailHash, b.emailHash)
    );

    // WARNING: counted by the address each bounced email went to, not the Contact, since a Suppression blocks an address.
    const { rows: reachedThreshold } = yield* db.execute<{
      readonly email_hash: string;
    }>(sql`
      with candidates as (
        select
          u.id,
          u.email,
          u."emailHash" as email_hash,
          lower(u.email) as email_lower
        from jsonb_to_recordset(${JSON.stringify(orderedSoftRows)}::jsonb) as u(
          id text,
          email text,
          "emailHash" text
        )
      ),
      counts as (
        select email_lower, count(*)::int as cnt
        from (
          select lower(r.email) as email_lower
          from campaign_recipients as r
          inner join candidates as c
            on lower(r.email) = c.email_lower
          where r.organization_id = ${organization}
            and r.soft_bounced_at is not null
            and r.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
          union all
          select lower(d.email) as email_lower
          from confirmation_deliveries as d
          inner join candidates as c
            on lower(d.email) = c.email_lower
          where d.organization_id = ${organization}
            and d.soft_bounced_at is not null
            and d.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
          union all
          select trf.email_lower
          from transactional_recipient_feedback as trf
          inner join candidates as c
            on trf.email_lower = c.email_lower
          where trf.organization_id = ${organization}
            and trf.soft_bounced_at is not null
            and trf.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
          union all
          select lower(t.to_email) as email_lower
          from transactional_messages as t
          inner join candidates as c
            on lower(t.to_email) = c.email_lower
          where t.organization_id = ${organization}
            and cardinality(t.cc_emails) = 0
            and cardinality(t.bcc_emails) = 0
            and t.soft_bounced_at is not null
            and t.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
            and not exists (
              select 1
              from transactional_recipient_feedback as trf
              where trf.organization_id = t.organization_id
                and trf.message_id = t.id
                and trf.email_lower = lower(t.to_email)
                and trf.soft_bounced_at is not null
            )
          union all
          select lower(a.email) as email_lower
          from automation_deliveries as a
          inner join candidates as c
            on lower(a.email) = c.email_lower
          where a.organization_id = ${organization}
            and a.soft_bounced_at is not null
            and a.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
        ) as all_soft
        group by email_lower
      )
      select c.email_hash
      from candidates as c
      inner join counts as cnt
        on cnt.email_lower = c.email_lower
      where cnt.cnt >= ${SOFT_BOUNCES_TO_SUPPRESS}
    `);

    if (reachedThreshold.length === 0) {
      return;
    }

    const thresholdHashes = new Set(
      reachedThreshold.map((row) => row.email_hash)
    );

    const toUpsert = orderedSoftRows.flatMap((row) =>
      thresholdHashes.has(row.emailHash)
        ? [{ ...row, reason: "soft-bounce" as const }]
        : []
    );

    yield* backfillLegacyHashesAndUpsert(db, organization, toUpsert);
  });

/**
 * Applies bounce and complaint Suppression rules for GDPR-erased recipients
 * (`email IS NULL`, `email_hash IS NOT NULL`), inserting or upgrading
 * keyed-hash Suppressions without ever writing plaintext email back into
 * `suppressions.email` (ADR 0049).
 */
export const suppressErasedHashesForFeedbackBatch = (
  db: EffectPgDatabase,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  entries: readonly {
    readonly emailHash: string;
    readonly kind: ProviderFeedbackKind;
  }[]
) =>
  Effect.gen(function* suppressErasedBatch() {
    if (entries.length === 0) {
      return;
    }

    const immediateByHash = new Map<string, "hard-bounce" | "complaint">();
    const softHashes = new Set<string>();

    for (const entry of entries) {
      if (entry.kind === "soft-bounce") {
        softHashes.add(entry.emailHash);
      } else {
        const existing = immediateByHash.get(entry.emailHash);

        if (
          existing === undefined ||
          SUPPRESSION_REASON_RANK[entry.kind] >
            SUPPRESSION_REASON_RANK[existing]
        ) {
          immediateByHash.set(entry.emailHash, entry.kind);
        }
      }
    }

    if (immediateByHash.size > 0) {
      const immediateRows: {
        readonly emailHash: string;
        readonly id: string;
        readonly reason: "hard-bounce" | "complaint";
      }[] = [];

      for (const [emailHash, reason] of immediateByHash) {
        const id = yield* newSuppressionId.pipe(
          Effect.provideService(SecureRandom.SecureRandom, random)
        );

        immediateRows.push({ emailHash, id, reason });
      }

      const orderedImmediate = immediateRows.toSorted((a, b) =>
        compareAscii(a.emailHash, b.emailHash)
      );

      yield* db.execute(sql`
insert into suppressions (id, organization_id, email, email_hash, reason)
select u.id, ${organization}, null, u."emailHash", u.reason
from jsonb_to_recordset(${JSON.stringify(orderedImmediate)}::jsonb) as u(id text, "emailHash" text, reason text)
order by u."emailHash" asc
on conflict (organization_id, email_hash) where email_hash is not null do update
set reason = excluded.reason
where ${suppressionReasonRankSql(sql`excluded.reason`)} > ${suppressionReasonRankSql(sql`suppressions.reason`)}`);
    }

    const softOnlyHashes = [...softHashes]
      .filter((hash) => !immediateByHash.has(hash))
      .toSorted(compareAscii);

    if (softOnlyHashes.length === 0) {
      return;
    }

    const { rows: reachedThreshold } = yield* db.execute<{
      readonly email_hash: string;
    }>(sql`
with candidates as (
select value as email_hash from jsonb_array_elements_text(${JSON.stringify(softOnlyHashes)}::jsonb) as u(value))
select r.email_hash from campaign_recipients as r
inner join candidates as c on r.email_hash = c.email_hash
where r.organization_id = ${organization}
and r.soft_bounced_at is not null
and r.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
group by r.email_hash having count(*)::int >= ${SOFT_BOUNCES_TO_SUPPRESS}`);

    if (reachedThreshold.length === 0) {
      return;
    }

    const softRows: { readonly emailHash: string; readonly id: string }[] = [];

    for (const row of reachedThreshold) {
      const id = yield* newSuppressionId.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random)
      );

      softRows.push({ emailHash: row.email_hash, id });
    }

    const orderedSoft = softRows.toSorted((a, b) =>
      compareAscii(a.emailHash, b.emailHash)
    );

    yield* db.execute(sql`
insert into suppressions (id, organization_id, email, email_hash, reason)
select u.id, ${organization}, null, u."emailHash", 'soft-bounce'
from jsonb_to_recordset(${JSON.stringify(orderedSoft)}::jsonb) as u(id text, "emailHash" text)
order by u."emailHash" asc
on conflict (organization_id, email_hash) where email_hash is not null do update
set reason = excluded.reason
where suppressions.reason in ('manual', 'unsubscribed')`);
  });
