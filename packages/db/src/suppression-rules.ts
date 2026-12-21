import type { ProviderFeedbackKind } from "@repo/core";
import { newSuppressionId } from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";

const SOFT_BOUNCES_TO_SUPPRESS = 3;

const SOFT_BOUNCE_DAYS = 7;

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
  Effect.gen(function* suppressAddress() {
    const id = yield* newSuppressionId.pipe(
      Effect.provideService(SecureRandom.SecureRandom, random)
    );

    if (kind !== "soft-bounce") {
      yield* db.execute(sql`
        insert into suppressions (id, organization_id, email, reason)
        values (${id}, ${organization}, ${email}, ${kind})
        on conflict (organization_id, lower(email)) do update
          set reason = excluded.reason
          where suppressions.reason in ('manual', 'unsubscribed')
      `);

      return;
    }

    // WARNING: counted by the address each bounced email went to, not the Contact, since a Suppression blocks an address.
    yield* db.execute(sql`
      insert into suppressions (id, organization_id, email, reason)
      select ${id}, ${organization}, ${email}, 'soft-bounce'
      where (
        (
          select count(*)
          from campaign_recipients r
          where r.organization_id = ${organization}
            and r.soft_bounced_at is not null
            and r.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
            and lower(r.email) = lower(${email})
        ) + (
          select count(*)
          from confirmation_deliveries d
          where d.organization_id = ${organization}
            and d.soft_bounced_at is not null
            and d.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
            and lower(d.email) = lower(${email})
        ) + (
          select count(*)
          from transactional_messages t
          where t.organization_id = ${organization}
            and t.soft_bounced_at is not null
            and t.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
            and lower(t.to_email) = lower(${email})
        ) + (
          select count(*)
          from automation_deliveries a
          where a.organization_id = ${organization}
            and a.soft_bounced_at is not null
            and a.soft_bounced_at > now() - make_interval(days => ${SOFT_BOUNCE_DAYS})
            and lower(a.email) = lower(${email})
        )
      ) >= ${SOFT_BOUNCES_TO_SUPPRESS}
      on conflict (organization_id, lower(email)) do update
        set reason = excluded.reason
        where suppressions.reason in ('manual', 'unsubscribed')
    `);
  });
