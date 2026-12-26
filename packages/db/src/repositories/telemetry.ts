import { TelemetrySnapshot } from "@repo/core";
import type { TelemetryDbSnapshot, TelemetryProvider } from "@repo/core";
import type { TemplateFormat } from "@repo/domain";
import { SignUpPolicySchema } from "@repo/domain";
import { Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

const decodeSignUp = Schema.decodeUnknownEffect(SignUpPolicySchema);

const TelemetryProviderSchema = Schema.Literals([
  "smtp",
  "ses",
  "mailgun",
  "postmark",
  "sendgrid",
  "lettermint",
]);

const TemplateFormatSchema = Schema.Literals(["visual", "html", "mjml"]);

const decodeProviders = Schema.decodeUnknownEffect(
  Schema.Array(TelemetryProviderSchema)
);

const decodeTemplateFormats = Schema.decodeUnknownEffect(
  Schema.Array(TemplateFormatSchema)
);

const decodeOptionalProvider = Schema.decodeUnknownEffect(
  Schema.NullOr(TelemetryProviderSchema)
);

interface HeartbeatAggregateRow {
  readonly activeProviders: readonly string[];
  readonly campaignSentTotal: number;
  readonly contactCount: number;
  readonly customFieldCount: number;
  readonly hasApiKeys: boolean;
  readonly hasCustomTrackingDomain: boolean;
  readonly hasDoubleOptInList: boolean;
  readonly hasEnabledSignupForm: boolean;
  readonly hasSavedSystemMailer: boolean;
  readonly hasTwoFactorUsers: boolean;
  readonly hasVerifiedSendingDomain: boolean;
  readonly listCount: number;
  readonly memberCount: number;
  readonly orgCount: number;
  readonly savedSystemMailerProvider: string | null;
  readonly signUpPolicy: string;
  readonly templateCount: number;
  readonly templateFormatsUsed: readonly string[];
}

/**
 * Single read-only aggregate query backing the daily `instance_heartbeat`
 * telemetry event (ADR 0024). Reads only counts, existence booleans, and
 * distinct enum values—never emails, names, domains, or tenant content.
 */
export const TelemetrySnapshotLive = Layer.effect(
  TelemetrySnapshot,
  Effect.gen(function* makeTelemetrySnapshot() {
    const sql = yield* SqlClient.SqlClient;

    return {
      read: Effect.gen(function* readSnapshot() {
        const [row] = yield* sql<HeartbeatAggregateRow>`
          select
            i.sign_up as "signUpPolicy",
            (i.system_mailer_from_email is not null) as "hasSavedSystemMailer",
            i.system_mailer_provider as "savedSystemMailerProvider",
            (select count(*)::int from organizations) as "orgCount",
            (select count(*)::int from members) as "memberCount",
            coalesce(
              (
                select case
                  when c.reltuples <= 0 then (
                    select count(*)::int
                    from (select 1 from contacts limit 50) bounded
                  )
                  else least(2147483647, round(c.reltuples))::int
                end
                from pg_class c
                where c.oid = 'contacts'::regclass
              ),
              0
            ) as "contactCount",
            (select count(*)::int from lists) as "listCount",
            (select count(*)::int from contact_fields) as "customFieldCount",
            (select count(*)::int from templates) as "templateCount",
            (select count(*)::int from campaigns where status = 'sent') as "campaignSentTotal",
            coalesce(
              (select array_agg(distinct provider order by provider) from provider_connections),
              array[]::text[]
            ) as "activeProviders",
            coalesce(
              (select array_agg(distinct format order by format) from templates),
              array[]::text[]
            ) as "templateFormatsUsed",
            exists(
              select 1
              from sending_domains
              where last_check->>'status' in ('ready', 'warning')
            ) as "hasVerifiedSendingDomain",
            exists(
              select 1 from lists where signup_form_enabled = true
            ) as "hasEnabledSignupForm",
            exists(
              select 1 from lists where double_opt_in = true
            ) as "hasDoubleOptInList",
            exists(
              select 1 from api_keys where revoked_at is null
            ) as "hasApiKeys",
            exists(
              select 1 from two_factors
            ) as "hasTwoFactorUsers",
            exists(
              select 1 from organizations where tracking_domain is not null
            ) as "hasCustomTrackingDomain"
          from instance i
          where i.id = true
            and i.telemetry_enabled = true
        `.withoutTransform.pipe(Effect.orDie);

        if (row === undefined) {
          return Option.none<TelemetryDbSnapshot>();
        }

        const signUpPolicy = yield* decodeSignUp(row.signUpPolicy).pipe(
          Effect.orDie
        );

        const activeProviders: readonly TelemetryProvider[] =
          yield* decodeProviders(row.activeProviders).pipe(Effect.orDie);

        const templateFormatsUsed: readonly TemplateFormat[] =
          yield* decodeTemplateFormats(row.templateFormatsUsed).pipe(
            Effect.orDie
          );

        const savedSystemMailerProvider = yield* decodeOptionalProvider(
          row.savedSystemMailerProvider
        ).pipe(Effect.orDie);

        return Option.some<TelemetryDbSnapshot>({
          activeProviders,
          campaignSentTotal: row.campaignSentTotal,
          contactCount: row.contactCount,
          customFieldCount: row.customFieldCount,
          hasApiKeys: row.hasApiKeys,
          hasCustomTrackingDomain: row.hasCustomTrackingDomain,
          hasDoubleOptInList: row.hasDoubleOptInList,
          hasEnabledSignupForm: row.hasEnabledSignupForm,
          hasSavedSystemMailer: row.hasSavedSystemMailer,
          hasTwoFactorUsers: row.hasTwoFactorUsers,
          hasVerifiedSendingDomain: row.hasVerifiedSendingDomain,
          listCount: row.listCount,
          memberCount: row.memberCount,
          orgCount: row.orgCount,
          savedSystemMailerProvider,
          signUpPolicy,
          templateCount: row.templateCount,
          templateFormatsUsed,
        });
      }),
    };
  })
);
