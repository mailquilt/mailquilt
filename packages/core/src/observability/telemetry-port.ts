import type {
  AcquisitionAttribution,
  ApiKeyScope,
  BillingAccountId,
  BillingFeedbackContext,
  BillingFeedbackReason,
  BillingInterval,
  ContactFieldType,
  ContactImportSourcePlatform,
  DnsHost,
  OnboardingEmailKind,
  OnboardingGoal,
  OrganizationId,
  Plan,
  Role,
  SignUpPolicy,
  TemplateFormat,
  UserId,
} from "@repo/domain";
import { Context, Effect, Option } from "effect";

const SECOND_MS = 1000;
const FIVE_SECONDS_MS = 5 * SECOND_MS;
const THIRTY_SECONDS_MS = 30 * SECOND_MS;
const TWO_MINUTES_MS = 120 * SECOND_MS;
const TEN_MINUTES_MS = 600 * SECOND_MS;
const ONE_HOUR_MS = 3600 * SECOND_MS;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
const HUNDRED_KB = 100 * 1024;
const ONE_MB = 1024 * 1024;

/** Persisted anonymous telemetry identity and toggle on the singleton `instance` row. */
export interface TelemetryInstanceState {
  readonly telemetryEnabled: boolean;
  readonly telemetryId: string;
}

/** Coarse bucket for integer totals so no install can be fingerprinted by exact counts. */
type CountBucket =
  | "0"
  | "1"
  | "2-5"
  | "6-20"
  | "21-100"
  | "101-1k"
  | "1k-10k"
  | "10k-100k"
  | "100k+";

type DurationBucket = "<5s" | "5-30s" | "30s-2m" | "2-10m" | "10m+";

type LeadTimeBucket = "<1h" | "1-24h" | "1-7d" | "7d+";

type ImageSizeBucket = "<100KB" | "100KB-1MB" | "1MB-5MB";

/** Provider kind union for telemetry properties. */
export type TelemetryProvider =
  | "smtp"
  | "ses"
  | "mailgun"
  | "postmark"
  | "sendgrid"
  | "lettermint";

type ProviderErrorCategory =
  | "auth"
  | "dns"
  | "deferred"
  | "network"
  | "permissions"
  | "refused"
  | "other"
  | "none";

/** Maps a non-negative count to a coarse telemetry bucket. */
export const bucketCount = (count: number) => {
  if (count <= 0) {
    return "0" as const;
  }

  if (count === 1) {
    return "1" as const;
  }

  if (count <= 5) {
    return "2-5" as const;
  }

  if (count <= 20) {
    return "6-20" as const;
  }

  if (count <= 100) {
    return "21-100" as const;
  }

  if (count <= 1000) {
    return "101-1k" as const;
  }

  if (count <= 10_000) {
    return "1k-10k" as const;
  }

  if (count <= 100_000) {
    return "10k-100k" as const;
  }

  return "100k+" as const;
};

/** Maps a duration in milliseconds to a coarse telemetry bucket. */
export const bucketDurationMs = (ms: number) => {
  if (ms < FIVE_SECONDS_MS) {
    return "<5s" as const;
  }

  if (ms < THIRTY_SECONDS_MS) {
    return "5-30s" as const;
  }

  if (ms < TWO_MINUTES_MS) {
    return "30s-2m" as const;
  }

  if (ms < TEN_MINUTES_MS) {
    return "2-10m" as const;
  }

  return "10m+" as const;
};

/** Maps a scheduled campaign lead time in milliseconds to a coarse bucket. */
export const bucketLeadTimeMs = (ms: number) => {
  if (ms < ONE_HOUR_MS) {
    return "<1h" as const;
  }

  if (ms < ONE_DAY_MS) {
    return "1-24h" as const;
  }

  if (ms < SEVEN_DAYS_MS) {
    return "1-7d" as const;
  }

  return "7d+" as const;
};

/** Maps an uploaded image size in bytes to a coarse bucket. */
export const bucketImageBytes = (bytes: number) => {
  if (bytes < HUNDRED_KB) {
    return "<100KB" as const;
  }

  if (bytes < ONE_MB) {
    return "100KB-1MB" as const;
  }

  return "1MB-5MB" as const;
};

/** Closed union of all approved server-side telemetry events and their strictly non-PII properties. */
export type TelemetryEvent =
  | {
      readonly event: "instance_heartbeat";
      readonly properties: {
        readonly active_providers: readonly TelemetryProvider[];
        readonly campaign_sent_total_bucket: CountBucket;
        readonly contact_count_bucket: CountBucket;
        readonly custom_field_count_bucket: CountBucket;
        readonly has_api_keys: boolean;
        readonly has_custom_tracking_domain: boolean;
        readonly has_double_opt_in_list: boolean;
        readonly has_enabled_signup_form: boolean;
        readonly has_local_storage: boolean;
        readonly has_oauth_github: boolean;
        readonly has_oauth_google: boolean;
        readonly has_otel: boolean;
        readonly has_s3: boolean;
        readonly has_system_mailer: boolean;
        readonly has_turnstile: boolean;
        readonly has_two_factor_users: boolean;
        readonly has_verified_sending_domain: boolean;
        readonly list_count_bucket: CountBucket;
        readonly member_count_bucket: CountBucket;
        readonly node_major: number;
        readonly org_count_bucket: CountBucket;
        readonly sign_up_policy: SignUpPolicy;
        readonly system_mailer_provider: TelemetryProvider | "none";
        readonly template_count_bucket: CountBucket;
        readonly template_formats_used: readonly TemplateFormat[];
      };
    }
  | {
      readonly event: "instance_set_up";
      readonly properties: Record<string, never>;
    }
  | {
      readonly event: "system_mailer_configured";
      readonly properties: {
        readonly provider: TelemetryProvider;
      };
    }
  | {
      readonly event: "account_signed_up";
      readonly properties: {
        readonly auth_method: "password" | "magic_link" | "google" | "github";
        readonly via_invitation: boolean;
      };
    }
  | {
      readonly event: "email_verified";
      readonly properties: Record<string, never>;
    }
  | {
      readonly event: "onboarding_goal_set";
      readonly properties: {
        readonly goal: OnboardingGoal;
      };
    }
  | {
      readonly event: "two_factor_toggled";
      readonly properties: {
        readonly enabled: boolean;
      };
    }
  | {
      readonly event: "organization_created";
      readonly properties: {
        readonly is_first_org: boolean;
      };
    }
  | {
      readonly event: "organization_deleted";
      readonly properties: Record<string, never>;
    }
  | {
      readonly event: "organization_postal_address_set";
      readonly properties: Record<string, never>;
    }
  | {
      readonly event: "organization_tracking_domain_set";
      readonly properties: {
        readonly enabled: boolean;
      };
    }
  | {
      readonly event: "member_invited";
      readonly properties: {
        readonly role: Role;
      };
    }
  | {
      readonly event: "member_joined";
      readonly properties: {
        readonly role: Role;
      };
    }
  | {
      readonly event: "api_key_created";
      readonly properties: {
        readonly scope_count: number;
        readonly scopes: readonly ApiKeyScope[];
      };
    }
  | {
      readonly event: "provider_inspected";
      readonly properties: {
        readonly error_category: ProviderErrorCategory;
        readonly provider: TelemetryProvider;
        readonly succeeded: boolean;
      };
    }
  | {
      readonly event: "ses_setup_session_started";
      readonly properties: {
        readonly auth_mode: "access-key" | "iam-role";
      };
    }
  | {
      readonly event: "provider_connection_created";
      readonly properties: {
        readonly has_rate_limit: boolean;
        readonly is_first_connection: boolean;
        readonly provider: TelemetryProvider;
        readonly ses_auth_mode: "access-key" | "iam-role" | "none";
        readonly setup_mode: "manual" | "guided_cfn";
        readonly smtp_security: "tls" | "starttls" | "none" | "n/a";
      };
    }
  | {
      readonly event: "provider_connection_deleted";
      readonly properties: {
        readonly provider: TelemetryProvider;
      };
    }
  | {
      readonly event: "provider_test_email_sent";
      readonly properties: {
        readonly error_category: ProviderErrorCategory;
        readonly provider: TelemetryProvider;
        readonly succeeded: boolean;
      };
    }
  | {
      readonly event: "sending_domain_added";
      readonly properties: {
        readonly dns_host: DnsHost;
      };
    }
  | {
      readonly event: "sending_domain_checked";
      readonly properties: {
        readonly dkim_ok: boolean;
        readonly dmarc_ok: boolean;
        readonly dns_host: DnsHost;
        readonly ready_to_send: boolean;
        readonly spf_ok: boolean;
      };
    }
  | {
      readonly event: "sending_domain_dns_published";
      readonly properties: {
        readonly record_count: number;
        readonly succeeded: boolean;
      };
    }
  | {
      readonly event: "list_created";
      readonly properties: {
        readonly double_opt_in: boolean;
      };
    }
  | {
      readonly event: "signup_form_toggled";
      readonly properties: {
        readonly enabled: boolean;
      };
    }
  | {
      readonly event: "contact_field_created";
      readonly properties: {
        readonly field_type: ContactFieldType;
      };
    }
  | {
      readonly event: "contact_import_completed";
      readonly properties: {
        readonly duration_bucket: DurationBucket;
        readonly had_skipped_rows: boolean;
        readonly imported_bucket: CountBucket;
        readonly mapped_custom_field_count: number;
        readonly skipped_bucket: CountBucket;
        readonly source_platform: ContactImportSourcePlatform;
        readonly target_list_count: number;
      };
    }
  | {
      readonly event: "contacts_exported";
      readonly properties: {
        readonly count_bucket: CountBucket;
      };
    }
  | {
      readonly event: "suppressions_added_manually";
      readonly properties: {
        readonly count_bucket: CountBucket;
      };
    }
  | {
      readonly event: "template_created";
      readonly properties: {
        readonly format: TemplateFormat;
        readonly from_starter: boolean;
      };
    }
  | {
      readonly event: "template_updated";
      readonly properties: {
        readonly format: TemplateFormat;
      };
    }
  | {
      readonly event: "transactional_message_sent";
      readonly properties: {
        readonly provider: TelemetryProvider;
      };
    }
  | {
      readonly event: "automation_activated";
      readonly properties: {
        readonly via: "publish" | "resume";
      };
    }
  | {
      readonly event: "billing_checkout_started";
      readonly properties: {
        readonly billing_interval: BillingInterval;
        readonly plan: Plan;
      };
    }
  | {
      readonly event: "billing_trial_converted";
      readonly properties: {
        readonly billing_interval: BillingInterval;
        readonly plan: Plan;
      };
    }
  | {
      readonly event: "billing_trial_expired";
      readonly properties: Record<string, never>;
    }
  | {
      readonly event: "billing_trial_extended";
      readonly properties: Record<string, never>;
    }
  | {
      readonly event: "billing_account_attributed";
      readonly properties: {
        readonly channel: AcquisitionAttribution["channel"];
        readonly landing_path?: string | undefined;
        readonly referrer_host?: string | undefined;
        readonly self_reported_source?: string | undefined;
        readonly utm_campaign?: string | undefined;
        readonly utm_medium?: string | undefined;
        readonly utm_source?: string | undefined;
      };
    }
  | {
      readonly event: "billing_feedback_submitted";
      readonly properties: {
        readonly context: BillingFeedbackContext;
        readonly note?: string | undefined;
        readonly reason_code: BillingFeedbackReason;
      };
    }
  | {
      readonly event: "onboarding_email_sent";
      readonly properties: {
        readonly email_kind: OnboardingEmailKind;
      };
    }
  | {
      readonly event: "onboarding_email_unsubscribed";
      readonly properties: {
        readonly source: "one_click_link" | "account_settings";
      };
    }
  | {
      readonly event: "test_contact_added";
      readonly properties: Record<string, never>;
    }
  | {
      readonly event: "image_uploaded";
      readonly properties: {
        readonly mime_type:
          | "image/png"
          | "image/jpeg"
          | "image/gif"
          | "image/webp";
        readonly size_bucket: ImageSizeBucket;
      };
    }
  | {
      readonly event: "campaign_created";
      readonly properties: {
        readonly from_template: boolean;
        readonly template_format: TemplateFormat | "none";
      };
    }
  | {
      readonly event: "campaign_test_sent";
      readonly properties: {
        readonly provider: TelemetryProvider;
        readonly succeeded: boolean;
      };
    }
  | {
      readonly event: "campaign_scheduled";
      readonly properties: {
        readonly lead_time_bucket: LeadTimeBucket;
        readonly recipient_bucket: CountBucket;
      };
    }
  | {
      readonly event: "campaign_schedule_missed";
      readonly properties: {
        readonly reason:
          | "provider_deleted"
          | "no_recipients"
          | "domain_not_ready"
          | "organization_suspended"
          | "billing_read_only"
          | "plan_volume_limit_reached"
          | "other";
      };
    }
  | {
      readonly event: "campaign_started";
      readonly properties: {
        readonly excluded_list_count: number;
        readonly mode: "immediate" | "scheduled";
        readonly provider: TelemetryProvider;
        readonly recipient_bucket: CountBucket;
        readonly target_list_count: number;
        readonly tracking_enabled: boolean;
      };
    }
  | {
      readonly event: "campaign_interrupted";
      readonly properties: {
        readonly action: "paused" | "resumed" | "cancelled";
      };
    }
  | {
      readonly event: "campaign_completed";
      readonly properties: {
        readonly duration_bucket: DurationBucket;
        readonly failed_bucket: CountBucket;
        readonly had_failures: boolean;
        readonly provider: TelemetryProvider;
        readonly sent_bucket: CountBucket;
      };
    };

/** Input accepted by `Telemetry.capture`. */
export type TelemetryCaptureInput = TelemetryEvent & {
  /** Optional opaque Billing Account ID (`bac_…`), attached only when `MAILQUILT_HOSTED=true`. */
  readonly billingAccountId?: BillingAccountId | undefined;
  /** Optional deterministic deduplication seed hashed into an RFC 4122 UUIDv5 (never sent raw). */
  readonly dedupKey?: string | undefined;
  /** Acting Organization ID, used as `distinct_id` only when `MAILQUILT_HOSTED=true`. */
  readonly organizationId?: OrganizationId | undefined;
  /** Optional opaque User ID, attached only when `MAILQUILT_HOSTED=true`. */
  readonly userId?: UserId | undefined;
};

/** Port: anonymous, non-PII, server-side product telemetry (ADR 0024). */
export class Telemetry extends Context.Service<
  Telemetry,
  {
    readonly capture: (input: TelemetryCaptureInput) => Effect.Effect<void>;
    readonly disabledByEnvironment: boolean;
    readonly enabled: boolean;
    readonly flush: Effect.Effect<void>;
    readonly notifyInstanceState: (
      state: TelemetryInstanceState
    ) => Effect.Effect<void>;
  }
>()("@repo/core/Telemetry") {}

/** Runs `effect` only when an active (non-no-op) `Telemetry` service is present. */
export const whenTelemetryEnabled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.serviceOption(Telemetry).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(Option.none<A>()),
        onSome: (telemetry) =>
          telemetry.enabled
            ? effect.pipe(Effect.map(Option.some))
            : Effect.succeed(Option.none<A>()),
      })
    )
  );

/** Emits a telemetry event if `Telemetry` is present in the fiber context. */
export const captureTelemetry = (input: TelemetryCaptureInput) =>
  Effect.serviceOption(Telemetry).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: (telemetry) => telemetry.capture(input),
      })
    )
  );

/** Updates the cached instance telemetry state if `Telemetry` is present in the fiber context. */
export const notifyTelemetryInstanceState = (state: TelemetryInstanceState) =>
  Effect.serviceOption(Telemetry).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: (telemetry) => telemetry.notifyInstanceState(state),
      })
    )
  );
