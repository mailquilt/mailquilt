import type { ProviderFeedbackKind } from "@repo/core";
import { newSuppressionId } from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";

const SOFT_BOUNCES_TO_SUPPRESS = 3;

const SOFT_BOUNCE_DAYS = 7;

const compareAscii = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

/**
 * Applies bounce and complaint Suppression rules for an address: hard bounces
 * and complaints immediately upsert a Suppression (upgrading only `manual` or
 * `unsubscribed` rows), while soft bounces insert `soft-bounce` once the
 * address accumulates 3 soft bounces within 7 days across Campaigns,
 * confirmations, Transactional Messages, and Automations.
 */
export const suppressAddressForFeedback = (
  db: EffectPgDatabase,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  email: string,
  kind: ProviderFeedbackKind
) =>
  suppressAddressesForFeedbackBatch(db, random, organization, [
    { email, kind },
  ]);

/**
 * Applies bounce and complaint Suppression rules for a batch of addresses in
 * up to two bulk statements (immediate hard-bounce/complaint upserts and
 * 7-day soft-bounce threshold checks), ordered by lowercase email to avoid
 * lock-order deadlocks on the unique `(organization_id, lower(email))` index.
 */
export const suppressAddressesForFeedbackBatch = (
  db: EffectPgDatabase,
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

    const immediateByLower = new Map<
      string,
      { readonly email: string; readonly kind: "hard-bounce" | "complaint" }
    >();

    const softByLower = new Map<string, string>();

    for (const entry of entries) {
      const lower = entry.email.toLowerCase();

      if (entry.kind === "soft-bounce") {
        if (!softByLower.has(lower)) {
          softByLower.set(lower, entry.email);
        }
      } else if (!immediateByLower.has(lower)) {
        immediateByLower.set(lower, { email: entry.email, kind: entry.kind });
      }
    }

    const immediateList = [...immediateByLower.entries()].toSorted(([a], [b]) =>
      compareAscii(a, b)
    );

    if (immediateList.length > 0) {
      const immediateRows: {
        readonly email: string;
        readonly id: string;
        readonly reason: "hard-bounce" | "complaint";
      }[] = [];

      for (const [, entry] of immediateList) {
        const id = yield* newSuppressionId.pipe(
          Effect.provideService(SecureRandom.SecureRandom, random)
        );

        immediateRows.push({
          email: entry.email,
          id,
          reason: entry.kind,
        });
      }

      yield* db.execute(sql`
        insert into suppressions (id, organization_id, email, reason)
        select
          u.id,
          ${organization},
          u.email,
          u.reason
        from jsonb_to_recordset(${JSON.stringify(immediateRows)}::jsonb) as u(
          id text,
          email text,
          reason text
        )
        order by lower(u.email) asc
        on conflict (organization_id, lower(email)) do update
          set reason = excluded.reason
          where suppressions.reason in ('manual', 'unsubscribed')
      `);
    }

    const softList = [...softByLower.entries()]
      .filter(([lower]) => !immediateByLower.has(lower))
      .toSorted(([a], [b]) => compareAscii(a, b));

    if (softList.length === 0) {
      return;
    }

    const softRows: {
      readonly email: string;
      readonly id: string;
    }[] = [];

    for (const [, email] of softList) {
      const id = yield* newSuppressionId.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random)
      );

      softRows.push({ email, id });
    }

    // WARNING: counted by the address each bounced email went to, not the Contact, since a Suppression blocks an address.
    yield* db.execute(sql`
      with candidates as (
        select
          u.id,
          u.email,
          lower(u.email) as email_lower
        from jsonb_to_recordset(${JSON.stringify(softRows)}::jsonb) as u(
          id text,
          email text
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
          select lower(t.to_email) as email_lower
          from transactional_messages as t
          inner join candidates as c
            on lower(t.to_email) = c.email_lower
          where t.organization_id = ${organization}
            and t.soft_bounced_at is not null
            and t.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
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
      insert into suppressions (id, organization_id, email, reason)
      select c.id, ${organization}, c.email, 'soft-bounce'
      from candidates as c
      inner join counts as cnt
        on cnt.email_lower = c.email_lower
      where cnt.cnt >= ${SOFT_BOUNCES_TO_SUPPRESS}
      order by c.email_lower asc
      on conflict (organization_id, lower(email)) do update
        set reason = excluded.reason
        where suppressions.reason in ('manual', 'unsubscribed')
    `);
  });
