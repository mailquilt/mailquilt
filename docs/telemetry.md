# Anonymous usage telemetry

Release builds of Mailquilt collect minimal, anonymous, **server-side** usage telemetry so we can understand which Providers, editors, and features people actually rely on—and where onboarding breaks.

## How to turn it off

Set either environment variable to disable telemetry completely (zero outbound requests, zero timers, zero database reads):

```sh
DISABLE_TELEMETRY=true
```

Mailquilt also honors the standard [`DO_NOT_TRACK=1`](https://consoledonottrack.com/) (or `DO_NOT_TRACK=true`) environment variable.

You can also turn telemetry off during first-run setup or anytime in **Instance settings → Usage telemetry** (backed by `POST /api/instance/setup` and `PUT /api/instance/settings/telemetry`) without restarting the server. Environment variables always take precedence over the saved setting.

Telemetry is also automatically disabled when:

- `NODE_ENV=test` or any truthy `CI` environment variable (any non-empty value other than `0` or `false`)
- `MAILQUILT_HOSTED=true` without `POSTHOG_API_KEY` set (so hosted traffic never mixes into the self-hosted project)
- `MAILQUILT_VERSION` is not a release semver (such as `dev` or `latest` local builds)
- First-run setup has not completed yet

## What is never collected

- No browser JavaScript, cookies, or session replay—telemetry is **100% server-side**
- Nothing from public recipient pages (`/unsubscribe`, `/preferences`, `/confirm`, `/subscribe/:slug`, `/t/*`, `/legal/*`, `/abuse`, `/images/*`); on hosted installs (`MAILQUILT_HOSTED=true`), `POST /onboarding-unsubscribe` is the sole public-route exception and emits an anonymous `onboarding_email_unsubscribed` count event (`source: "one_click_link"`), whereas self-hosted installs return `404` on `/onboarding-unsubscribe` and emit nothing
- No email addresses (neither accounts nor Contacts)
- No names, Organization names, List names, Template names, or Campaign subjects
- No email HTML, MJML, plain text, images, or custom field values
- No customer sending domains, `APP_URL`, tracking hostnames, or DNS records (hosted `MAILQUILT_HOSTED=true` signups may send the marketing `referrer_host` domain on `billing_account_attributed`, never on self-hosted installs)
- No Provider credentials, API keys, signed tokens, or raw Provider error replies
- No IP addresses or GeoIP lookups (`$geoip_disable: true`, and PostHog is configured to discard client IP data)
- No per-recipient email sends, opens, clicks, or bounces

## Where data goes

- **Destination:** Configurable via `POSTHOG_HOST` — defaults to PostHog US Cloud (`https://us.i.posthog.com/batch/`) for self-hosted installs, and PostHog EU Cloud (`https://eu.i.posthog.com/batch/`) or the configured `POSTHOG_HOST` on hosted Mailquilt Cloud.
- **Self-hosted identifier:** A random UUIDv4 (`telemetry_id`) generated once on the `instance` row during first-run setup. It is not linked to your domain, email, or any account.
- **Hosted (`MAILQUILT_HOSTED=true`):** Routed to a separate PostHog project configured via `POSTHOG_API_KEY` (and `POSTHOG_HOST`), keyed by opaque Organization ID (`org_…`) for organization events (falling back to `telemetry_id` for instance-level events) with zero Contact data or account email addresses. Strictly when `MAILQUILT_HOSTED=true`, events may also include opaque `user_id` and/or `billing_account_id` (`bac_…`) properties so PostHog HogQL queries can join the hosted onboarding and billing funnel without `$alias` or person profiles (`$process_person_profile: false`), first-touch marketing attribution on `billing_account_attributed`, and voluntary trial/cancellation feedback (`reason_code` and optional owner-entered `note`) on `billing_feedback_submitted`. None of these properties or events are ever sent on self-hosted installs.
- **Air-gapped / firewalled installs:** Requests time out after 5 seconds, failed batches are dropped silently without retrying, and telemetry can never slow down or fail a request or background job.

## Exact payload format

Every batch sent to `POST ${POSTHOG_HOST}/batch/` uses this structure:

```json
{
  "api_key": "phc_...",
  "sent_at": "2026-12-09T03:00:05.120Z",
  "batch": [
    {
      "event": "campaign_completed",
      "distinct_id": "a7f3c2e1-4b2c-4d9f-9e8a-1c3d5e7f9012",
      "uuid": "550e8400-e29b-41d4-a716-446655440000",
      "timestamp": "2026-12-09T03:00:01.004Z",
      "properties": {
        "$lib": "mailquilt-server",
        "$lib_version": "0.1.0",
        "$geoip_disable": true,
        "$process_person_profile": false,
        "schema_version": 1,
        "deployment_mode": "self-hosted",
        "provider": "ses",
        "sent_bucket": "1k-10k",
        "failed_bucket": "0",
        "had_failures": false,
        "duration_bucket": "30s-2m"
      }
    }
  ]
}
```

Numeric totals are grouped into coarse buckets (`0`, `1`, `2-5`, `6-20`, `21-100`, `101-1k`, `1k-10k`, `10k-100k`, `100k+`) so no installation can be fingerprinted by exact counts.

## Events collected

### Daily heartbeat (once every 24 hours)

- `instance_heartbeat`: `node_major`, `sign_up_policy`, `has_system_mailer`, `system_mailer_provider`, `has_s3`, `has_local_storage`, `has_otel`, `has_oauth_google`, `has_oauth_github`, `has_turnstile`, `has_custom_tracking_domain`, `active_providers`, `template_formats_used`, `has_verified_sending_domain`, `has_enabled_signup_form`, `has_double_opt_in_list`, `has_api_keys`, `has_two_factor_users`, and bucketed counts (`org_count_bucket`, `member_count_bucket`, `contact_count_bucket`, `list_count_bucket`, `custom_field_count_bucket`, `template_count_bucket`, `campaign_sent_total_bucket`).

### Lifecycle milestones

- **Instance & accounts:** `instance_set_up`, `system_mailer_configured`, `account_signed_up`, `email_verified`, `onboarding_goal_set`, `two_factor_toggled`
- **Organizations & team:** `organization_created`, `organization_deleted`, `organization_postal_address_set`, `organization_tracking_domain_set`, `member_invited`, `member_joined`, `api_key_created`
- **Providers & Sending Domains:** `provider_inspected`, `ses_setup_session_started`, `provider_connection_created`, `provider_connection_deleted`, `provider_test_email_sent`, `sending_domain_added`, `sending_domain_checked`, `sending_domain_dns_published`
- **Audience:** `list_created`, `signup_form_toggled`, `contact_field_created`, `contact_import_completed`, `contacts_exported`, `suppressions_added_manually`, `test_contact_added` (emitted on both self-hosted and hosted installs when a Contact is created via the setup test-contact shortcut)
- **Content & Campaigns:** `template_created`, `template_updated`, `image_uploaded`, `campaign_created`, `campaign_test_sent`, `campaign_scheduled`, `campaign_schedule_missed`, `campaign_started`, `campaign_interrupted`, `campaign_completed`
- **Transactional & Automations:** `transactional_message_sent` (activation milestone deduplicated per Organization via `first-transactional:${organizationId}`, never emitted per recipient send), `automation_activated` (`via`: `"publish"` or `"resume"`, emitted only on transition into `active`)
- **Hosted billing & onboarding (`MAILQUILT_HOSTED=true` only):** `billing_account_attributed` (`channel`, optional `landing_path`, `referrer_host`, `utm_source`, `utm_medium`, `utm_campaign`, `self_reported_source`; deduplicated per Billing Account on first organization creation), `billing_feedback_submitted` (`context`: `"trial_expired"` or `"pre_cancel"`, `reason_code`, optional owner-entered `note` up to 500 characters), `billing_checkout_started`, `billing_trial_converted` (deduplicated per Billing Account), `billing_trial_expired` (deduplicated per Billing Account), `billing_trial_extended` (one-time 7-day trial extension, deduplicated per Billing Account), `onboarding_email_sent` (`email_kind` for hosted onboarding lifecycle emails), `onboarding_email_unsubscribed` (`source`: `"one_click_link"` from `POST /onboarding-unsubscribe` or `"account_settings"` from Account Settings)

Read/list requests, health checks, routine sign-ins, public recipient pages (aside from hosted `POST /onboarding-unsubscribe` count events), and per-recipient delivery events are never sent.
