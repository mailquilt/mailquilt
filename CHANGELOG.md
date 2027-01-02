# Changelog

All notable changes to Mailquilt are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Mailquilt uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.14.0] - 2027-01-02

Phase 2b Wave 3 Retention, Custom Public Domains & Dashboard i18n release across 22 pull requests (**311 OpenAPI operations**: +12 added, 0 removed; **2 database migrations**): Preference Center retention controls (Public Topics, Contact Snooze, and email frequency preferences), unified UTM-safe Automation Link Triggers with an in-editor picker and starter blueprint, Automated Sunset Policies backed by verified-human engagement tracking and a daily per-Organization fan-out worker, dedicated Custom Public Pages Domains with Caddy `on_demand_tls` allowlisting and strict host-header tenant isolation, full Dashboard UI internationalization across 6 locales (`en`, `de`, `fr`, `es`, `it`, `pt`), first-page Contacts query and JSON encoding optimizations, and a full pre-release security, public-pages, and dashboard hardening sweep.

### Added

- **Preference Center retention: Public Topics, Contact Snooze & email frequency (#862, #1097, #1100, #1112, #1116)**
  - Added Organization Preference Center settings (`organizations.snooze_presets_days`, `preference_center_show_frequency`, `preference_center_show_brand_logo`, `PUT /api/organizations/:organizationId/preference-center`) and opt-in Public Topics on Lists (`lists.public_topic_enabled`, `public_topic_description`) so Contacts can self-manage topic Subscriptions without exposing private Lists.
  - Added Contact Snooze (`contacts.snoozed_until`) and email frequency controls (`contacts.email_frequency`: `'all'`, `'weekly'`, `'monthly'`) in `/preferences` plus a 30-day Snooze alternative on `/unsubscribe`, excluding snoozed Contacts from Campaign counts, snapshots, batch claims, and Automation Send Steps while leaving List Subscriptions intact and Transactional Messages unaffected, alongside `snoozed`, `snooze_resumed`, and `frequency_updated` consent events and Segment predicates (used to filter `weekly`/`monthly` cadence cohorts).

- **Unified UTM-safe Automation Link Triggers (#863, #1099, #1112, #1116)**
  - Unified link-click triggers directly into Automations with UTM- and fragment-safe canonical URL matching across `link_clicked` triggers and `clicked_step` conditions, an in-editor link picker for visual, Markdown, and HTML links, a 1-click Link Trigger starter blueprint, and symmetric dry-run simulation and summary reporting.

- **Automated Sunset Policies, verified-human engagement & daily worker (#864, #1097, #1098, #1117)**
  - Added verified-human engagement tracking columns and batched backfill on `contact_engagement` (`human_opened_count`, `human_clicked_count`, `last_human_opened_at`, `last_human_clicked_at`) so Apple Mail Privacy Protection and bot scanner opens never keep inactive Contacts active.
  - Added Automated Sunset Policies (`sunset_policies` `sun_…`, `sunset_policy_runs` `snr_…`, `contact_sunset_warnings`; `GET`/`PUT .../sunset-policy`, `POST .../sunset-policy/preview`, `POST .../sunset-policy/win-back-automation`) with configurable inactivity windows (`30`–`730` days), engagement bases (`verified_human_clicks`, `human_clicks_or_non_machine_opens`, `clicks_or_opens_with_mpp_caveat`), optional win-back warning periods (`1`–`30` days), `unsubscribe_all_lists`/`opt_out`/`tag_only` actions, excluded Lists, dry-run previews, snoozed-Contact protection, `sunset_warned`/`sunset_tagged` consent events, and a daily `04:00 UTC` scheduler (`run-sunset-policies`) fanning out per-Organization jobs onto `run-sunset-policy-org` workers.

- **Custom Public Pages Domains with TLS allowlist & strict tenant isolation (#865, #1097, #1103, #1114, #1115)**
  - Added dedicated per-Organization Public Pages Domains (`organizations.public_pages_domain`, distinct from `tracking_domain`; `GET`/`PUT`/`DELETE .../public-pages-domain`, `POST .../verify`, `POST .../cloudflare-dns`) serving cookieless `/subscribe/*`, `/preferences`, `/unsubscribe`, `/confirm`, `/reconfirm`, and `/archive/*` under the Organization's own hostname with CNAME verification, 1-click ephemeral Cloudflare DNS publishing, and `/api/internal/tls-allow` allowlisting for Caddy `on_demand_tls`.
  - Enforced strict host-header tenant isolation (`CustomPublicPagesHost` / `AppOriginIsolationMiddleware`) rejecting cross-tenant tokens and dashboard or tracking routes with cookie-free `404` responses while keeping instance operator `/abuse` and `/legal/*` footer links pointed at the operator's absolute origin.

- **Dashboard UI internationalization across 6 locales (#870, #1097, #1102, #1104–#1107, #1110, #1113)**
  - Added a lazy-loaded typed dashboard i18n runtime (`apps/dashboard/src/i18n/`) across 7 namespaces (`common`, `shell`, `account`, `audience`, `homeAuth`, `sending`, `settings`) and **6 locales** (`en`, `de`, `fr`, `es`, `it`, `pt`) with synchronous English baseline, `Intl` date/number formatters, runtime `dir` (`ltr`/`rtl`) support, CI catalog key-parity tests, and per-user language persistence (`users.ui_locale`, `GET`/`PUT /api/account/ui-locale`).

### Performance

- **First-page Contacts query & JSON encoding optimization (#1101, #1111)**
  - Optimized first-page `GET /api/organizations/:organizationId/contacts` SQL execution plans and response JSON encoding, locked in with dedicated PostgreSQL query-plan regression tests (`packages/db/test/contacts-page-plans.test.ts`).

### Security & Hardening

- **Pre-release sunset, preference, public-pages, contract, MCP & dashboard hardening (#1112–#1117)**
  - Hardened sunset policy safety, per-Organization fan-out execution, and hosted `BillingAccountReadOnly` guards (`#1117`); hardened preference snooze, automation simulation, contact UI, and MCP auth (`#1116`).
  - Hardened custom public-domain host lookup, signup TOCTOU pinning, Brand Kit logo rendering, and signup GET caching (`#1115`); hardened v0.14 domain contracts, Markdown asset URLs, and partial updates (`#1112`).
  - Fixed dashboard popover focus/tab trapping, DNS polling cleanup, unsaved-change guards, French suppression terminology false friends, and `automationsPausedNotice` catalog parity (`#1113`, `#1114`).

### Changed

- **Compatibility & upgrade notes**
  - **Stop-before-upgrade (`v0.13.0` → `v0.14.0`, and `v0.12.0` → `v0.14.0`):** Stop all previous-version `app`, `api`, and `worker` replicas before starting `v0.14.0` rather than running a mixed-version rolling deploy. Once `v0.14.0` writes new `contact_consent_events` actions/sources, `contacts.snoozed_until`, or new Segment/webhook literals, draining `v0.13.0` replicas fail strict schema decoding on those rows and `v0.13.0` workers ignore `snoozed_until` (and direct upgrades from `v0.12.0` or earlier also execute `v0.13.0`'s `suppressions.email` `DROP NOT NULL` migration).
  - **Database migrations:** 2 migrations run automatically on boot behind the Postgres advisory lock (`20270102072752_v014_schema_foundations` and `20270102095241_drop_unused_v014_link_triggers_and_lead_magnets`, which removes unused pre-release tables/columns after unifying link triggers into Automations and touches no `v0.13.0` data).
  - **Environment variables:** No new required or optional environment variables. Reverse proxies using `GET /api/internal/tls-allow` (`TLS_ALLOW_SECRET`) automatically allow verified custom `public_pages_domain` hostnames alongside `tracking_domain`, and CNAME verification/Cloudflare DNS publishing reuses `TRACKING_CNAME_TARGET`.
  - **OpenAPI & SDK:** **311 operations across 240 paths** (`+12` added, `0` removed; `149` `bearerAuth`, `157` `cookieAuth`, `5` public). `@mailquilt/sdk` (`0.14.0`) covers all `149` `bearerAuth` operations across 17 namespaces (adding `sunsetPolicies`, `329` exported types and schemas in total). All new fields and endpoints are strictly additive.

## [0.13.0] - 2027-01-02

Phase 2b Wave 3 Global Privacy & Statutory Compliance release across 18 pull requests (**299 OpenAPI operations**: +8 added, 0 removed; **10 database migrations**; **1 new ADR**: [0049](docs/adr/0049-keyed-hash-suppressions.md)): per-Contact default-off open/click tracking for Quebec Law 25 and French CNIL, CASL implied-consent expiry timers with cookieless re-confirmation and automatic marketing exclusion, India DPDPA Rules 2025 readiness (365-day default security/consent log retention, Consent Manager withdrawal webhook, and privacy notice / Grievance Officer disclosures), GDPR-erased keyed HMAC-SHA256 Suppression retention with automatic `ENCRYPTION_KEYS` in-place boot re-sealing, durable downstream BYO-provider Suppression sync across Amazon SES, Mailgun, Postmark, and SendGrid, Organization-required two-factor authentication policy enforcement, hCaptcha spam protection alongside self-hosted ALTCHA and Turnstile, and a full pre-release security, database, Redis, and dashboard hardening sweep.

### Added

- **Per-Contact default-off tracking for Quebec Law 25 & French CNIL (#858, #1078, #1084, #1087, #1088)**
  - Added Organization tracking privacy profiles (`organizations.tracking_privacy_profile`: `'standard'` or `'strict_default_off'`, `PUT /api/organizations/:organizationId/tracking-privacy`) plus per-Contact `open_pixel_allowed` and `click_profiling_allowed` flags (`20270101094304_contact_tracking_privacy`) that govern open-pixel and click-profiling behavior at send time (`campaign_recipients.open_tracking_enabled`, `click_tracking_enabled`).
  - Added optional signup-form tracking opt-in checkboxes (`lists.signup_form_show_tracking_opt_in`), Preference Center tracking toggles, `tracking_consent_updated` consent events with structured JSON `metadata`, and separate `tracked_delivered` vs. `untracked_delivered` report counters (`20270101133312_v013_schema_foundations`).

- **CASL implied-consent expiry, re-confirmation & automatic exclusion (#859, #1082, #1083, #1086, #1089, #1092)**
  - Added `legal_basis` (`express`, `implied_purchase`, `implied_inquiry`, `legitimate_interest`) and `consent_expires_at` on `subscriptions` (`20270101113714_casl_consent_expiry`), defaulting `implied_purchase` to +24 months and `implied_inquiry` to +6 months, enforcing monotonic consent rules on CSV imports, and excluding expired implied subscriptions from Campaign counts, snapshots, batch claims, Automations, and Growth Analytics while leaving Transactional Messages unaffected.
  - Added bearer-authenticated consent management (`PUT .../contacts/:contactId/subscriptions/:listId/consent`, `POST .../contacts/:contactId/lists/:listId/reconfirm`), cookieless `GET`/`POST /reconfirm` public pages (`en`, `fr`, `fr-CA`) backed by a 22nd HKDF-isolated signed-token purpose, automatic upgrade to `express` consent on DOI or preference resubscribe, and a bounded idempotent `consent_expired` retention audit sweep.

- **India DPDPA Rules 2025 readiness (#860, #1080, #1083, #1084, #1090, #1093)**
  - Raised default security and consent log retention to **365 days** (`SECURITY_LOG_RETENTION_DAYS`, configurable `90`–`3650` days) and added `privacy_notice_url` and `grievance_officer_contact` disclosures on Organizations (`20270101105439_dpdpa_readiness`), surfaced automatically in `consent_artifacts`, signup forms, confirmation emails, the Preference Center, and per-Contact GDPR/DPDPA JSON exports.
  - Added an extensible DPDPA Rule 4 Consent Manager withdrawal endpoint (`POST /api/organizations/:organizationId/consent/withdrawals`) accepting HMAC-SHA256 (`x-mailquilt-signature` + `x-mailquilt-timestamp`, managed via `GET/POST .../consent-manager/secret[/rotate]`) or a scoped `contacts:write` API key, with atomic deduplication in `consent_manager_withdrawals`, `consent_manager_linked` consent events (`20270101151829_consent_manager_linked_action`), and newer-opt-in protection.

- **GDPR keyed-hash Suppression retention ([ADR 0049](docs/adr/0049-keyed-hash-suppressions.md); #861, #1079, #1084, #1085, #1088, #1090, #1091, #1093)**
  - Replaced plaintext email retention on GDPR-erased Suppressions with a per-Organization random 32-byte key sealed under `CredentialCipher` (`organizations.suppression_hash_key_ciphertext`, row-bound AAD `organizations_suppression_hash_key:<organizationId>`) and 64-char hex HMAC-SHA256 digests in `suppressions.email_hash` (`email = NULL`), `contacts.email_hash`, and `campaign_recipients.email_hash` (`20270101103735_keyed_hash_suppressions`, `20270101133312_v013_schema_foundations`, `20270101163543_v013_followup_indexes`).
  - Added automatic, idempotent, batched startup `ENCRYPTION_KEYS` in-place re-sealing (`resealEncryptionKeysOnBoot`, #1090) across all 11 sealed columns so rotating `ENCRYPTION_KEYS` preserves erased-contact hash matching without changing the underlying HMAC key, plus Redis Pub/Sub cache invalidation for suppression hash keys (#1093) and non-removable redacted display (`hmac:<6 hex>…<4 hex>`).

- **Durable downstream BYO-provider Suppression sync (#861b, #1081, #1091, #1093)**
  - Added opt-in per-connection durable downstream Suppression sync (`20270101112329_provider_suppression_sync`, `suppressionSync.enabled` and `includeUnsubscribes`) pushing Mailquilt bounces, complaints, manual suppressions, and optional unsubscribes/opt-outs to **Amazon SES**, **Mailgun**, **Postmark**, and **SendGrid** via `SyncProviderSuppression` background jobs with retry tracking and dashboard status reporting.

- **Organization-required two-factor authentication policy (#866, #1076, #1085, #1086, #1092)**
  - Added `organizations.require_two_factor` (`20270101081302_organization_require_two_factor`, `GET`/`PUT .../security-policy`) with owner lockout guards, cross-Organization session gating, Member self-leave (`DELETE .../members/me`), MCP OAuth grant revocation on policy mismatch, security audit events, and dedicated dashboard 2FA enforcement and billing UX.

- **hCaptcha spam-protection adapter alongside ALTCHA & Turnstile (#867, #1077, #1086, #1087)**
  - Added multi-provider CAPTCHA verification supporting **hCaptcha** (`AUTH_CAPTCHA_PROVIDER`, `HCAPTCHA_SITE_KEY`, `HCAPTCHA_SECRET_KEY`) alongside **self-hosted ALTCHA** and **Cloudflare Turnstile** on auth routes (`x-captcha-token` with backward-compatible `x-turnstile-token`) and per-List Signup Forms (`20270101092223_hcaptcha_spam_protection`), routed through `OutboundGuard` (`5s` fail-closed timeout) with active-provider-only CSP directives and dark/light theme sync across all Compose overlays and 6 PaaS templates.

### Security & Hardening

- **Pre-release security, privacy, database, Redis & dashboard hardening (#1083–#1093)**
  - Hardened cross-org 2FA enforcement, owner lockout guards, MCP OAuth token revocation and code burn, and suppression hash key eviction and Redis Pub/Sub invalidation (`#1085`, `#1093`).
  - Hardened public signup privacy, hCaptcha routing, double opt-in confirmation state (`subscriptions.pending_signup_state`), tracking consent enforcement, report caching, and retention locks (`#1084`, `#1087`, `#1088`).
  - Hardened CASL re-confirmation sends, monotonic CSV imports, expiry triggers, list lock ordering, Consent Manager withdrawal deduplication and Postgres `now()` timestamps, legacy hash backfills, ascending suppression lock ordering, and MCP diagnostics (`#1089`–`#1091`, `#1093`).
  - Polished dashboard 2FA billing/error UX, Command Palette gating, re-confirmation cache invalidation, unassigned segment field summaries, hCaptcha embed errors, CASL consent views, and DPDPA/CASL docs parity (`#1083`, `#1086`, `#1092`).

### Changed

- **Compatibility & upgrade notes**
  - **Mandatory stop-before-migrate upgrade (`v0.12.0` → `v0.13.0`):** Stop all `v0.12.0` `app`, `api`, and `worker` replicas **before** running the `v0.13.0` migrations rather than performing a mixed-version `v0.12.0`/`v0.13.0` rolling deploy. Migration `20270101103735_keyed_hash_suppressions` drops `NOT NULL` on `suppressions.email` and writes `email = NULL` for GDPR-erased keyed-hash rows, which draining `v0.12.0` replicas reject.
  - **Database migrations:** 10 migrations run automatically on boot (`20270101081302_organization_require_two_factor`, `20270101092223_hcaptcha_spam_protection`, `20270101094304_contact_tracking_privacy`, `20270101103735_keyed_hash_suppressions`, `20270101105439_dpdpa_readiness`, `20270101112329_provider_suppression_sync`, `20270101113714_casl_consent_expiry`, `20270101133312_v013_schema_foundations`, `20270101151829_consent_manager_linked_action`, and `20270101163543_v013_followup_indexes`).
  - **New optional environment variables:** `SECURITY_LOG_RETENTION_DAYS` (default `365`, range `90`–`3650`), `AUTH_CAPTCHA_PROVIDER` (`turnstile` or `hcaptcha`), `HCAPTCHA_SITE_KEY`, and `HCAPTCHA_SECRET_KEY`. When rotating `ENCRYPTION_KEYS` on multi-replica installs, stop all `v1`-only replicas before booting with `2:<NEW>,1:<OLD>` so startup re-sealing (`resealEncryptionKeysOnBoot`) does not break running `v1`-only replicas.
  - **OpenAPI & SDK:** **299 operations across 232 paths** (`+8` added, `0` removed; `145` `bearerAuth`, `149` `cookieAuth`, `5` public). `@mailquilt/sdk` (`0.13.0`) covers all `145` `bearerAuth` operations across 16 namespaces (`314` exported types and schemas). All new fields and endpoints are strictly additive.

## [0.12.0] - 2027-01-01

Phase 2b Agency Multi-Org Suite release across 56 pull requests (**291 OpenAPI operations**: +25 added, 0 removed; **7 database migrations**; **1 new ADR**: [0048](docs/adr/0048-revocable-public-share-tokens-and-client-proofing.md)): AWS SES Tenant Isolation with per-tenant suppressions and EventBridge status handling, unified Multi-Org Health Dashboard and configurable per-Organization monthly send quotas, zero-seat canvas Client Proofing links and signed live Campaign report links, cross-Organization cloning with locked brand regions, first-class Multilingual Template and Campaign variants across 50 locales with RTL `<bdi>` isolation, self-serve Organization ownership transfer across Billing Accounts, A/B sample-power & copy-clarity preflight guardrails, zero-setup transactional sandbox onboarding, fenced campaign dispatch consent plans and inlined ISP totals, free client-side deliverability/cost/clip tools, 9 new migration guides, 2 new competitor comparisons, and a full pre-release backend and dashboard hardening sweep.

### Added

- **AWS SES Tenant Isolation, per-tenant suppressions & EventBridge status handling (#1019, #1029, #1048)**
  - Added per-Organization AWS SES Tenant Isolation (`20261230143403_ses_tenant_isolation`) passing SESv2 `TenantName` on sends, syncing per-tenant suppressions, and handling EventBridge `SendingStatusAggregate` (`ENABLED`, `REINSTATED`, `DISABLED`) alerts and auto-pause (`pause_reason = 'ses-tenant-disabled'`) so one client's bounce or complaint spike cannot jeopardize sibling Organizations.
  - Updated 1-click CloudFormation IAM policies, tenant status deduplication, and SES provider alerts in the dashboard.

- **Unified Multi-Org Health Dashboard & per-Organization monthly send quotas (#1020, #1031, #1034, #1048)**
  - Added a Billing Account-wide Multi-Org Health Dashboard (`GET /api/organizations/:organizationId/billing/organizations-health`) surfacing bounce/complaint rates, DNS/DMARC readiness, paused Campaigns, and monthly volume across all sibling Organizations under one login.
  - Added optional per-Organization monthly soft and hard send quotas (`20261230154726_org_monthly_send_quotas`, `PUT .../billing/organizations/:targetOrganizationId/quota`) with soft alert notices and live quota enforcement across Campaign dispatch, Automations, and Transactional sends.

- **Zero-seat Client Proofing links & signed live Campaign reports ([ADR 0048](docs/adr/0048-revocable-public-share-tokens-and-client-proofing.md); #1024, #1032, #1033, #1047)**
  - Added revocable HKDF-bound public share links (`20261230192248_client_proofing_and_live_reports`, `public_share_links`, `proofing_versions`, `proofing_comments`, `proofing_approvals`) served on cookieless `/proof/:token` and `/report/:token` routes (`Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, sandboxed `<iframe srcdoc>` preview).
  - External stakeholders inspect numbered draft versions, leave email-level or `<mailquilt-editor>` element-anchored comments, and record immutable timestamped sign-offs that automatically invalidate on any material edit, block sync, or rollback; live Campaign reports expose aggregate metrics and ISP/link clicks with zero Contact PII.

- **Cross-Organization cloning & locked brand regions (#1021, #1030, #1035, #1047)**
  - Added cross-Organization cloning for Templates (`POST .../templates/:templateId/clone`), Segments (`POST .../segments/:segmentId/clone`), and Automations (`POST .../automations/:automationId/clone`, always landing in Draft) for callers with `admin`/`owner` access in both Organizations, with cross-org image scrubbing.
  - Added locked brand regions (`canLock` / `canUnlock` in `<mailquilt-editor>` plus server-side validation and locked-region restoration) so agency headers, footers, and legal blocks stay protected while client teams edit body copy.

- **Multilingual Template & Campaign variants across 50 locales (#1023, #1036, #1037, #1039, #1047, #1049)**
  - Added first-class `defaultLocale` and up to 20 per-locale variants on Templates, immutable Template Versions, and Campaigns (`20261230171841_multilingual_variants`, plus `contacts.locale` and `campaign_recipients.resolved_locale`), automatically matching each Contact's locale at dispatch time with fallback to `defaultLocale` and RTL `<bdi>` isolation across 50 locales.
  - Added multilingual variant sync to the `mailquilt` CLI (`#1039`) and unified locale switchers across Campaign Studio, Templates, and Audience screens.

- **Self-serve 1-click Organization ownership transfer across Billing Accounts (#1022, #1028, #1048)**
  - Added signed, revocable Organization ownership transfers (`20261230165716_organization_ownership_transfers`, `GET/POST/DELETE .../ownership-transfer`, `GET /api/transfers/preview`, `POST /api/transfers/accept`) so agencies can hand over an isolated client Organization cleanly to a client's Billing Account with privilege and lock-ordering checks.

- **A/B sample-power guardrails, copy-clarity preflight & onboarding upgrades (#1038, #1044, #1045, #1053, #1056)**
  - Added statistical sample-power and confidence guardrails to Campaign A/B testing (`#1045`) and non-blocking copy-clarity and generic link-text preflight info checks in `@repo/domain` (`#1044`).
  - Enabled zero-setup transactional sandbox testing during onboarding (`#1053`), added hosted billing feedback (`POST .../billing/feedback`), and routed optional hosted attribution and feedback to PostHog (`#1056`).

- **Public marketing site, free tools, migration guides & SEO upgrades (#1018, #1025–#1027, #1042, #1043, #1046, #1050, #1051, #1054, #1055, #1057–#1064, #1066, #1068–#1073)**
  - Launched free interactive tools at `/tools` (`/tools/dns-deliverability-check` client-side DNS deliverability checker, `/tools/email-cost-calculator`, and `/tools/gmail-clip-checker`), a 16-platform email cost study, Mailcoach and Keila comparison pages (16 total comparisons), and 9 new migration guides (Resend, Loops, MailerLite, Mailcoach, Keila, Plunk, Mautic, Notifuse, useSend).
  - Added `/changelog`, static blog/author pagination, IndexNow deployment pings, product-page desktop/mobile WebP screenshots, root `wrangler.json` (`drop-trailing-slash`, `workers.dev` disabled), refreshed PaaS catalog metadata and `latest` defaults, and automated shift-left copy guardrails in `apps/docs`.

### Performance

- **Fenced campaign dispatch consent plans & inlined ISP totals (#1065, #1067)**
  - Fenced campaign dispatch consent-check query plans and inlined per-ISP totals in `packages/db` and `packages/core` (`#1065`), and warmed W6 contacts burst benchmarks at full test concurrency (`#1067`).

### Security & Hardening

- **Pre-release backend, agency isolation, MCP, CLI & dashboard hardening (#1028–#1037, #1039–#1041, #1047–#1049, #1074)**
  - Hardened SES tenant status dedupe, suppression sync, and CloudFormation IAM policies (`#1029`); hardened ownership transfer privileges and lock ordering (`#1028`); wired live quotas on usage flush, `intendedCount`, and MCP preflight (`#1031`); hardened proofing transactions, `BillingAccountReadOnly` gates, and schedule locking (`#1033`).
  - Enforced send quotas and lock checks on A/B sends, webhook backoff, and locale defaults (`#1034`); hardened locked-region restoration, synced content blocks, and cross-org image scrubbing (`#1035`); preserved explicit `defaultLocale` on dispatch and hardened locale normalization and segment `NULL` semantics (`#1039`); hardened automation post-send commits, webhook/trigger parity, and MCP argument validation (`#1041`).
  - Completed a focused dashboard hardening and UI polish pass across cloned automation drafts, proofing dialogs, locale switchers and RTL rendering, preflight drawers, template multilingual editing, billing org health, SES provider alerts, transfer missing-token screens, audience locale controls, and the automation step inspector (`#1030`, `#1032`, `#1036`, `#1037`, `#1047`–`#1049`).

### Changed

- **Compatibility & upgrade notes**
  - **Database migrations:** 7 migrations run automatically on boot (`20261230143403_ses_tenant_isolation`, `20261230154726_org_monthly_send_quotas`, `20261230165716_organization_ownership_transfers`, `20261230171841_multilingual_variants`, `20261230192248_client_proofing_and_live_reports`, plus `20261231063426_billing_acquisition_attribution` and `20261231132834_drop_billing_acquisition_attribution` which add and remove the temporary attribution column now routed to PostHog). All new schema changes are backward-compatible with `v0.11.0`.
  - **AWS SES CloudFormation stacks (existing connections):** Existing Amazon SES connections continue sending with zero changes. To enable AWS SES Tenant Isolation, per-tenant suppression sync, and EventBridge `SendingStatusAggregate` alerts on an existing stack, update your CloudFormation stack from the updated `v1` templates in `infra/cloudformation/` (or add `events.amazonaws.com` `sns:Publish` to your SNS feedback topic policy plus `ses:GetTenant`, `ses:GetReputationEntity`, `ses:PutSuppressedDestination`, and `ses:DeleteSuppressedDestination` to your IAM policy).
  - **OpenAPI & SDK:** **291 operations across 225 paths** (`+25` added, `0` removed; `143` `bearerAuth`, `143` `cookieAuth`, `5` public). `@mailquilt/sdk` (`0.12.0`) covers all `143` `bearerAuth` operations across 16 namespaces (`310` exported types and schemas). All new fields and endpoints are strictly additive.

## [0.11.0] - 2026-12-30

Phase 2b Studio & SaaS UX release across 27 pull requests (**266 OpenAPI operations**: +9 added, 0 removed; **6 additive database migrations**; **1 new ADR**: [0047](docs/adr/0047-campaign-ab-testing.md)): writing-first visual Campaign Studio with flexible drafts and autosave, full `@mailquilt/editor` capability wiring (living Brand Kit defaults, Check Mode, synced visual blocks, and optional BYO-API-key AI writing assistant), `Cmd/Ctrl+K` Command Palette and Contact quick-inspect drawers, 60-second create-first onboarding, universal billing webhooks v2 with 1-click Stripe sync and SaaS automation blueprints, Verified-Human-Click Campaign A/B testing with auto-winner selection, major hot-path database and rate-limiter performance speedups, official Openship self-hosting template, redesigned Post Office marketing site with 14 comparison pages and 12 engineering/release blog posts, and a comprehensive pre-release backend, webhook, AI, and dashboard hardening sweep.

### Added

- **Writing-first visual Campaign Studio, flexible drafts & autosave (#989, #998, #1008, #1009)**
  - Added native visual document (`BlocksDocument`) authoring directly on Campaigns (`20261228141017_campaign_visual_studio_and_flexible_drafts`) powered by `<mailquilt-editor>` in calm `simple` writing-sheet mode or full `studio` mode alongside Markdown and HTML, with an inline Subject + Preheader bar, automatic debounced draft autosave, a calm Settings drawer, and a Review & Send flow.
  - Made Campaign drafts flexible so authors can start writing before choosing Lists, Segments, or a Sending Domain, validating required delivery fields only at schedule/send time.

- **Living Brand Kit guardrails, synced visual blocks, Check Mode & optional BYO-API-key AI writing assistant (#993, #994, #1000, #1001, #1005, #1006)**
  - Wired Organization Brand Kit defaults, live `<mailquilt-editor>` Check Mode guardrails, `personas`, `sendTest`, `compatibility`, and `checkLinks` across Campaigns and Templates.
  - Added synced reusable visual blocks (`20261229064244_synced_visual_blocks`) so updating a saved header, footer, or callout block propagates across referencing Templates and draft Campaigns (including A/B Variant B documents; #1000).
  - Added an optional, opt-in BYO-API-key AI writing assistant (`20261229080432_organization_ai_integrations`) supporting OpenAI-compatible and Anthropic endpoints through an SSRF-guarded server proxy (`OutboundGuard`), with inline diff previews and zero forced AI vendor lock-in (#994, #1001).

- **Campaign A/B testing with Verified-Human-Click auto-winner ([ADR 0047](docs/adr/0047-campaign-ab-testing.md); #995, #1004, #1009, #1010, #1012)**
  - Added two-variant (`A`/`B`) Campaign A/B testing (`20261229095954_campaign_ab_testing`) across subject line, preheader, and visual/HTML/Markdown body, splitting an initial test slice, scoring strictly on Verified Human clicks (or opens) with configurable wait duration, and automatically dispatching the winning variant to the remaining audience (with manual winner pick and stale-job pause safety; #1004, #1010).

- **Universal billing webhooks v2, 1-click Stripe sync & SaaS automation blueprints (#990, #1002)**
  - Extended Incoming Webhooks (`20261228160709_universal_incoming_webhooks_v2`) with native Stripe (`Stripe-Signature` HMAC-SHA256 + timestamp tolerance), Paddle, Lemon Squeezy, Creem, and generic JSON presets, mapping billing lifecycle events (`customer.subscription.created`, `invoice.payment_failed`, `customer.subscription.deleted`, etc.) straight onto Contacts, Tags, and Events alongside ready-to-use SaaS onboarding, dunning, and win-back Automation blueprints.

- **Command Palette (`Cmd/Ctrl+K`), Contact quick-inspect drawers & create-first onboarding (#991, #992, #1007)**
  - Added a global `Cmd/Ctrl+K` Command Palette with keyboard navigation and server-backed Campaign and Template search (#991).
  - Added a slide-over Contact quick-inspect drawer, sidebar shortcut, and create-and-preview-first onboarding flow so new operators draft and preview a real email within 60 seconds (#992).

- **Official Openship 1-click self-hosting template & Post Office marketing site + blog (#1014, #1015, #1016)**
  - Added an official validated [Openship](https://github.com/oblien/openship) template (`infra/paas/openship/mailquilt.json`) and guide (`/docs/self-hosting/openship`) with auto-generated secrets, internal PostgreSQL 18, HTTPS domain routing, and persistent local disk storage (#1015).
  - Launched the redesigned public marketing site on `mailquilt.com` (14 factual competitor comparison pages with interactive cost receipts, dedicated product pages, 12 release/engineering blog posts with Post Office exhibits, Shiki syntax highlighting + Copy button, Astro `<ClientRouter />` SPA navigation, full blog sitemap indexing, RSS 2.0 feed at `/blog/rss.xml`, and immutable edge asset caching headers; #1014, #1016).

### Performance

- **Tracking batch CTE collapse, unanalyzed contacts plan fences & rate-limit coalescing (#997, #999)**
  - Collapsed click/open micro-batch flushing in `packages/db/src/repositories/tracking.ts` from 10 SQL statements to 3 (`2` ordered locks + `1` data-modifying CTE), cutting `/t/o` and `/t/c` bursts to `0.02` DB queries/req at `10,745`–`10,849 RPS` on single-node Apple Silicon (`darwin/arm64`).
  - Added `OFFSET 0` optimization fences and a single-statement `loadFirstContactsPage` CTE, accelerating unanalyzed 50k-row `GET /contacts` queries `114×` (`366.6 ms → 3.23 ms`, `668–722 RPS`).
  - Added zero-delay in-flight single-key coalescing in `RateLimiterLive` (`packages/db/src/repositories/rate-limiter.ts`), cutting concurrent rate-limit burst DB time `163×` (`280.15 ms → 1.72 ms`) while remaining fail-closed, and added `20261229135200_recipients_pruning_started_and_drop_redundant_indexes` plus mandatory server bundle budgets in `verify:pr` (#999).

### Security & Hardening

- **Pre-release backend, webhook, AI, MCP, quota & dashboard hardening (#998, #1000–#1013)**
  - Hardened Incoming Webhooks v2 signature checks, payload bounds, and concurrent locks (#1002); hardened AI endpoint SSRF validation, verification state, and response parsing (#1001); enforced `4 MiB` Campaign/Automation body caps and rate-limit headers (#1003); enforced volume quota, automation size limits, sample deduplication, and scoped `minimatch` overrides (#1013).
  - Rejected paused MCP activation approvals, tracked `ab_test_count` per chunked snapshot, hardened A/B stale-job pauses, retention pruning, and `boss.upsert` (#1004, #1010).
  - Hardened native dialog overlays, global shortcuts, studio bars, Variant B sync, Brand Kit defaults, template editor host, and mobile responsiveness across 6 targeted dashboard PRs (#998, #1005–#1009, #1011, #1012).

### Changed

- **Compatibility & upgrade notes**
  - **Database migrations:** 6 additive migrations run automatically on boot (`20261228141017_campaign_visual_studio_and_flexible_drafts`, `20261228160709_universal_incoming_webhooks_v2`, `20261229064244_synced_visual_blocks`, `20261229080432_organization_ai_integrations`, `20261229095954_campaign_ab_testing`, `20261229135200_recipients_pruning_started_and_drop_redundant_indexes`).
  - **OpenAPI:** **266 operations** (`+9` added, `0` removed; 129 `bearerAuth`, 132 `cookieAuth`, 5 public). All new fields and endpoints are strictly additive.

## [0.10.0] - 2026-12-28

Phase 2b Wave 2 release across 77 pull requests (**257 OpenAPI operations**: +57 added, 0 removed; **11 additive database migrations**; **11 new ADRs**: [0036](docs/adr/0036-template-draft-published-versioning-and-required-variables.md)–[0046](docs/adr/0046-domain-connect-one-click-dns-setup.md)): native EU-sovereign Lettermint dual-stream provider, progressive multi-day warm-up send ramps, remote OAuth 2.1 CIMD MCP server with human approval gates, single-binary `mailquilt` CLI, MIT-licensed `@mailquilt/sdk` and Agent Skills, transactional parity with 0-day body redaction and drop-in SMTP relay, Domain Connect 1-click DNS setup, Template Draft/Published versioning with a safe bounded Liquid engine, Markdown authoring, Brand Kit, Saved Reusable Blocks, Preflight Checker, Auto UTM tagging, automatic image optimization, signed Outbound Webhooks with delivery/failed-job retry UI, per-Contact Activity Timeline, Growth & Transactional Analytics, sandboxed Public Web Archive with RSS, official 1-click PaaS templates, live-API and CSV/HTML migration importers, and a comprehensive pre-release security, database, runtime, and dashboard polish sweep.

### Added

- **Native EU-sovereign Lettermint dual-stream Provider & transactional-only SMTP preset guidance ([ADR 0039](docs/adr/0039-lettermint-eu-provider.md); #869)**
  - Added native `"lettermint"` Provider Connections (`20261226170807_add_lettermint_provider`) supporting isolated Broadcast and Transactional routes, domain discovery, HMAC-SHA256 bounce/complaint/unsubscribe webhooks (`POST /api/webhooks/lettermint`), and Lettermint as a 6th instance System Mailer (`SYSTEM_MAILER_LETTERMINT_*`).
  - Flagged Cloudflare Email, Resend, and Brevo SMTP presets as transactional-only across presets, dashboard guidance, and documentation.

- **Progressive multi-day Campaign warm-up send ramps ([ADR 0040](docs/adr/0040-campaign-warmup-ramps.md); #875, #882)**
  - Added optional multi-day `warmupRamp` scheduling on Campaigns (`20261226173307_campaign_warmup_ramps`) with configurable initial volume, daily multiplier, ceiling, and `intervalHours` so migrated audiences warm fresh domains safely without Day-1 volume spikes.

- **Domain Connect 1-click DNS setup ([ADR 0046](docs/adr/0046-domain-connect-one-click-dns-setup.md); #969)**
  - Added Domain Connect Sync UX endpoints (`.../sending-domains/:sendingDomainId/domain-connect/{start,complete}` and `.../tracking-domain/domain-connect/{start,complete}`) so admins on supported DNS providers (Cloudflare, GoDaddy, IONOS, Porkbun) can approve DKIM, DMARC, SPF, and Tracking CNAME records without sharing API tokens, falling back cleanly to ephemeral Cloudflare tokens or manual records.

- **Transactional Messages parity, 0-day body redaction, drop-in SMTP relay & Transactional Analytics ([ADR 0037](docs/adr/0037-transactional-parity-and-zero-day-body-redaction.md), [ADR 0038](docs/adr/0038-drop-in-smtp-relay.md); #848, #851, #883, #905, #975)**
  - Added binary attachments and inline CID images, `cc`/`bcc`, safe custom headers (`In-Reply-To`, `References`, `X-Entity-Ref-ID`), batch sending (`POST .../transactional/send-batch`), scheduled sends with reschedule/cancel (`PATCH .../schedule`, `POST .../cancel`), 1-click replay (`POST .../replay`), dry-run `sandbox: true` validation, and configurable `0–365 day` message-body retention (`PUT .../transactional-settings`, `bodyRetentionDays: 0` wiping `html`, `text`, and `attachments` on terminal delivery; `20261226151834_transactional_parity_and_body_redaction`).
  - Added per-recipient transactional feedback tracking (`20261227062504_transactional_recipient_feedback`), partial SMTP rejection handling, and live Transactional Analytics (`GET .../analytics/transactional` and dashboard Analytics tab; #975).
  - Added an optional, opt-in authenticated SMTP submission relay (`SMTP_RELAY_PORT`, `STARTTLS`, `AUTH PLAIN`/`AUTH LOGIN` backed by `transactional:send` API keys) in `all` and `api` runtime modes with zero extra dependencies (#851).

- **Remote OAuth 2.1 CIMD MCP server, single-binary CLI, TypeScript SDK & Agent Skills ([ADR 0044](docs/adr/0044-remote-oauth-cimd-mcp-server.md), [ADR 0045](docs/adr/0045-typescript-sdk-and-agent-skills.md); #847, #879, #881, #898, #907)**
  - Added a stateless Streamable HTTP MCP server at `/mcp` (`20261226193000_mcp_oauth_cimd_and_approvals`) using OAuth 2.1 with Client ID Metadata Documents (CIMD), 9 composite diagnostic/authoring tools, read-only default scopes, and mandatory human approval gates (`GET/POST .../mcp/approvals`, `GET/DELETE .../mcp/grants`) before bulk sends or Automation activation.
  - Added the **`mailquilt` CLI** (`packages/cli`, published to npm as `mailquilt` for Node 20+/Bun, via `https://mailquilt.com/install.sh`, and as signed standalone Linux/macOS/Windows binaries on GitHub Releases) with GitOps `templates pull`/`push` optimistic revision locking, local `webhooks listen`, and `agent-context` discovery (#847).
  - Added the MIT-licensed, zero-dependency **`@mailquilt/sdk`** (`packages/sdk`, published to npm via OIDC Trusted Publishing with provenance, covering all 126 `bearerAuth` operations across 16 namespaces, raw binary uploads, idempotency-gated retries, `paginateCursor`, `MailquiltApiError` `_tag` helpers, and Web Crypto `verifyWebhookSignature`) and four validated MIT-licensed **Agent Skills** (`skills/mailquilt-{api,sdk,cli,mcp}`; #881).

- **Template Draft/Published versioning, safe bounded Liquid engine, Markdown authoring, Brand Kit, Saved Blocks, Preflight Checker, Auto UTM & automatic image optimization ([ADR 0036](docs/adr/0036-template-draft-published-versioning-and-required-variables.md), [ADR 0042](docs/adr/0042-content-authoring-brand-kit-blocks-and-utm.md); #841, #842, #843, #876, #901, #902)**
  - Added immutable Draft vs. Published Template versioning (`tpv_…`), optimistic revision locking, rollback, and `requiredVariables` schema validation (`20261226135437_template_draft_published_versioning`; #843).
  - Added a safe bounded Liquid engine supporting `{% if %}`/`{% for %}` loops, date/currency formatters, nested `TransactionalVariables` (up to depth 4, 64 KiB JSON), and shared `hasLiquidSyntax` detection across Templates, Campaigns, and Automations (#842, #901).
  - Added XSS-safe Markdown email authoring across Templates, Campaigns, and Automation Send Steps, Saved Reusable Blocks (`.../blocks`), Organization Brand Kit (`PATCH .../brand-kit`), Campaign Preflight Checker (`POST .../campaigns/:campaignId/preflight`), and automatic UTM tagging (`20261226174653_content_authoring_markdown_blocks_brandkit_utm`; #876, #902).
  - Added automatic image compression, resizing, and EXIF metadata stripping on upload (#841).

- **Signed Outbound Webhooks, Operations Retry UI, Contact Activity Timeline, Growth Analytics & Public Web Archive with RSS ([ADR 0041](docs/adr/0041-outbound-webhooks-and-ops-retry-ui.md), [ADR 0043](docs/adr/0043-growth-analytics-and-public-web-archive.md); #844, #877, #878, #968, #974)**
  - Added signed Outbound Webhooks (`owh_…`, `owd_…`, `X-Mailquilt-Signature` HMAC-SHA256, secret rotation, test pings, exponential backoff retries via `OutboundGuard`), Org-scoped Incoming Provider Webhook delivery logs (`pwd_…`), and an admin/owner Operations Failed-Jobs inspection and 1-click safe retry surface (`20261226190000_outbound_webhooks_and_deliveries`; #877).
  - Added the unified per-Contact Activity Timeline (`GET .../contacts/:contactId/timeline`) and Segment-compatible `/identify` and `/track` aliases (#844).
  - Added List-Growth & Engagement Analytics (`GET .../analytics/growth` with lazy ECharts v6 charts, Kumo `DateRangePicker`, and user local timezone support) and a sandboxed server-rendered Public Web Archive with RSS 2.0 (`20261226191500_public_web_archive_and_growth_analytics`; #878, #968, #974).

- **Official 1-click PaaS templates, live-API & CSV/HTML importers, and 2026–2027 migration/comparison docs (#839, #840, #845, #846, #849, #908)**
  - Added official validated 1-click deployment templates and guides for **Coolify**, **Dokploy**, **Cloudron**, **Railway**, and **PikaPods** (`infra/paas/*`; #839).
  - Added Klaviyo, Beehiiv, and Brevo CSV contact/suppression importers (`20261226164444_contact_imports_klaviyo_beehiiv_brevo`; #849), ephemeral live-API importers for Mailchimp, Kit, and listmonk (`.../contact-imports/live/{lists,pull}`; #845), an HTML/MJML template migration importer for Mailchimp and Klaviyo (`POST .../templates/import`; #846), and server-streamed CSV exports for Suppressions and Contact import skipped rows (#908).
  - Added migration guides (Mailchimp post-Bending Spoons, Dittofeed Cloud, AWS Pinpoint), 9 side-by-side comparison pages, and automated `llms.txt` / GEO parity tests (#840).

### Security

- **Pre-release security hardening across MCP, public routes, HTML5 sanitization, webhooks, imports & providers (#880, #897, #899, #900, #903, #905, #907, #909–#913, #919, #929)**
  - Closed MCP human-approval TOCTOU races, `contacts:read` scope bypasses, and draft validation gaps (#907); enforced secret scrubbing across core/MCP/SDK errors (#911, #909).
  - Hardened shared HTML5 RCDATA/RAWTEXT and long-tag sanitization (`html-scan.ts`) and 63-char archive slugs (#900); capped streaming MIME part splitting (#899); blocked forged multi-recipient IMAP DSNs (#905); enforced Mailgun replay protection and public-route rate limits (#903, #912, #913).
  - Preserved consent revocations on import field errors and failed closed on empty listmonk lists (#897); scoped transactional placeholder data and gated preflight tracking domains (#929).

### Changed

- **Database, queue `LISTEN`/`NOTIFY`, PgBouncer & shutdown hardening (#899, #904, #915, #960, #962)**
  - Added zero-downtime indexes, foreign keys, and deterministic webhook ordering (`20261227072615_db_indexes_fks_and_webhook_ordering`; #915), resolved tracking lock deadlocks and ISP bot-click accounting (#904), and hardened state transitions, advisory locking, and graceful shutdown drains (#960).
  - Enabled PostgreSQL `LISTEN`/`NOTIFY` wakeups with 30s fallback polling on `pg-boss` background queues (`QUEUE_LISTEN_NOTIFY=true`; #962), and required `DATABASE_DIRECT_URL` whenever `DATABASE_PREPARE=false` (#899).

- **Release workflow fix & dashboard UX/visual polish (#850, #906, #914, #916–#920, #963–#967, #970–#973, #976–#987)**
  - Fixed `.github/workflows/release.yml` so experimental Bun AOT images tag `latest-aot` instead of overwriting `latest` (#850).
  - Completed two full dashboard bug-fix and UI polish passes across Home, Templates (1-bar 2-pane editor, single-surface `EmailClipMeter`, visual variables side sheet), Campaigns, Transactional (flush-right desktop / bottom phone `Drawer` inspector), Automations (`Drawer` run history inspector, Markdown send steps), Growth Analytics, Audience, Webhooks, Brand Kit, Providers (flattened open-canvas bounce and manual webhook setup forms), Domains (host-gated Cloudflare one-time token action and concentric `CopyValue` geometry), Billing, and Instance updates (update pip moved onto `AccountMenu`), plus width-stable `BusyButton` spinners, `useProblemToast` row-action feedback, shared `CopyableUrlRow`, and hardened visual-audit guardrails.

- **Compatibility & upgrade notes**
  - **Database migrations:** 11 additive migrations run automatically on boot (`20261226135437_template_draft_published_versioning`, `20261226151834_transactional_parity_and_body_redaction`, `20261226164444_contact_imports_klaviyo_beehiiv_brevo`, `20261226170807_add_lettermint_provider`, `20261226173307_campaign_warmup_ramps`, `20261226174653_content_authoring_markdown_blocks_brandkit_utm`, `20261226190000_outbound_webhooks_and_deliveries`, `20261226191500_public_web_archive_and_growth_analytics`, `20261226193000_mcp_oauth_cimd_and_approvals`, `20261227062504_transactional_recipient_feedback`, `20261227072615_db_indexes_fks_and_webhook_ordering`).
  - **PgBouncer (`DATABASE_PREPARE=false`):** `DATABASE_DIRECT_URL` is now strictly required across `all`, `api`, and `worker` runtime modes whenever `DATABASE_PREPARE=false` (startup fails fast before boot migrations if unset). Standard Postgres installs (`DATABASE_PREPARE=true`) are unaffected.
  - **OpenAPI:** **257 operations** (`+57` added, `0` removed; 126 `bearerAuth`, 126 `cookieAuth`, 5 public). All new fields and endpoints are strictly additive.
  - **Optional SMTP relay & Lettermint System Mailer:** The SMTP submission relay stays disabled until `SMTP_RELAY_PORT` is set. Set `SYSTEM_MAILER_LETTERMINT_API_TOKEN` to use Lettermint for instance account emails.
  - **0-day transactional body redaction:** Setting `bodyRetentionDays: 0` wipes `html`, `text`, and `attachments` on terminal delivery; `subject` remains in delivery metadata, so never place OTPs, reset tokens, or PHI in `subject`.

## [0.9.0] - 2026-12-26

Phase 2b Wave 1 release across 27 pull requests (**200 OpenAPI operations**: +2 added, 0 removed; **8 additive database migrations**; **4 new ADRs**: [0032](docs/adr/0032-fast-ack-provider-webhooks-ses-health-polling-and-bounce-preflight.md)–[0035](docs/adr/0035-automations-v2-event-waits-exit-goals-and-steps.md)): deliverability & SES survival hardening, lifted content limits with a 102 KiB Gmail clip meter and preheader support, 50 recipient locales with RTL and customizable legal footers, Signup Form v2 with self-hosted ALTCHA and immutable `consent_artifacts`, per-event NHI bot-click filtering with Verified Human CTR, Automations v2 and Segments v2, updated Cloud pricing tiers with +1M burst packs, dashboard UI/UX primitive guardrails, and an OpenAPI 3.1 docs overhaul.

### Added

- **Fast-ack provider webhook queue, SES health polling & bounce-loop preflight ([ADR 0032](docs/adr/0032-fast-ack-provider-webhooks-ses-health-polling-and-bounce-preflight.md); #833)**
  - Refactored `POST /api/webhooks/{ses,postmark,mailgun,sendgrid,smtp}` to verify signatures, tokens, body caps, and schemas synchronously, enqueue verified feedback onto a durable `webhook-feedback` `pg-boss` queue for an immediate `200 OK`, and apply deduplicated, strictly monotonic delivery-state transitions (`soft-bounce` < `hard-bounce` < `complaint`) in Postgres.
  - Added hourly Amazon SESv2 `GetAccount` health polling (`schedule-ses-health-polls` / `poll-ses-health`) tracking `EnforcementStatus` (`HEALTHY`, `PROBATION`, `SHUTDOWN`) and `SendingEnabled`, alerting Organization owners once per degradation transition while degrading gracefully on narrow send-only IAM credentials.
  - Added the guided SES bounce-loop simulator preflight (`POST /api/organizations/{organizationId}/provider-connections/{providerConnectionId}/ses-bounce-preflight`, `20261226100126_ses_health_and_bounce_preflight`) sending a signed probe to `bounce@simulator.amazonses.com` without creating a Contact or permanent Suppression, alongside the in-app **Production-access readiness audit** and **5-part AWS support brief** (including the `$0.16/1k` SES Essentials vs. `$0.10/1k` À-la-carte notice).

- **Per-mailbox-provider deliverability breakdown, `List-Id`, SPF bulk warnings & Cloudflare transactional notice (#834)**
  - Added per-mailbox-provider delivery, hard-bounce, soft-bounce, complaint, and click reporting (`ispBreakdown`, persisted in `campaign_isp_totals` via `20261226102541_campaign_isp_totals`) across `gmail`, `outlook`, `yahoo`, `apple`, and `other`, highlighting any provider with `>= 25` sends exceeding `2.0%` hard bounces or `0.08%` complaints.
  - Emitted a deterministic RFC 2919 `List-Id` header on all Campaign and Automation marketing emails (strictly omitted on Transactional Messages), warned when marketing and transactional connections share a root `From:` domain, surfaced bulk-send (`>= 5,000` recipients) SPF preflight warnings citing Outlook.com `550 5.7.515` and Gmail `550 5.7.27`, and marked the Cloudflare Email SMTP preset transactional-only across presets, UI, and docs.

- **Lifted content caps, 102 KiB Gmail clip meter, `preheader` & Apple Intelligence composer lint (#832)**
  - Replaced the 60 KiB combined Template save cap with decoupled limits (`MAX_CAMPAIGN_HTML_BYTES = 256 KiB`, `MAX_TEMPLATE_SOURCE_BYTES = 512 KiB`, `MAX_TEMPLATE_TEXT_BYTES = 256 KiB`, `MAX_TEMPLATE_CONTENT_BYTES = 900 KiB`) backed by a 1 MiB content-route JSON body ceiling so rich visual and MJML newsletters save cleanly.
  - Added an optional single-line `preheader` field (up to 200 characters, merge-tag rendered) on Campaigns and Automation Send Steps (`20261226094746_campaign_preheader`), a live post-tracking **102 KiB Gmail clip meter** (`90 KiB` warning, `102 KiB` clipping threshold), and **Apple Intelligence live-text composer lint** flagging image-only heroes and view-in-browser boilerplate openers.

- **50 recipient locales, RTL layout & customizable legal footer (#831)**
  - Added Organization-level recipient locale (`50` BCP-47 locales, including `4` RTL locales: `ar`, `he`, `fa`, `ur`) and customizable `legalFooter` (supporting German `§ 5 DDG` Impressum without repealed `§ 5 TMG` or closed EU ODR links) via `PUT /api/organizations/{organizationId}/recipient-settings` (`20261226084105_organization_recipient_locale_and_legal_footer`), localizing email footers, double opt-in defaults, and `/subscribe/:slug`, `/confirm`, `/unsubscribe`, and `/preferences` pages with automatic `dir="rtl"` and `lang` attributes.

- **Signup Form v2, self-hosted ALTCHA & immutable `consent_artifacts` ([ADR 0033](docs/adr/0033-signup-form-v2-self-hosted-altcha-and-consent-artifacts.md); #835)**
  - Extended hosted and embeddable signup forms with custom Contact fields, multi-list opt-in checkboxes, strict `https://` post-signup redirects, bounded UTM capture, safe query pre-fill, and explicit consent text.
  - Added zero-cookie, zero-third-party self-hosted **ALTCHA** proof-of-work spam protection (`spamProtection: "altcha"`, `GET /subscribe/:slug/challenge`, `altcha_consumed_challenges`, `"altcha-challenge"` HKDF token purpose #16) served under Mailquilt's strict `'self'` CSP.
  - Added content-addressed SHA-256 `consent_artifacts` (`art_…`, `ON DELETE RESTRICT` from `contact_consent_events`) snapshots capturing exact form wording, itemized fields, confirmation email copy, and legal footer for per-Contact GDPR JSON exports (`20261226111919_signup_form_v2_altcha_and_consent_artifacts`).

- **Per-event NHI bot-click classifier & Verified Human CTR ([ADR 0034](docs/adr/0034-per-event-nhi-click-classification-and-verified-human-ctr.md); #836)**
  - Added multi-signal per-event click classification (`human` | `review` | `bot`) with `3,000 ms` click-settlement burst coalescing, independent verified-human deduplication (`human_clicked_at`, `first_human_clicked_at`, `human_clicked_url_hashes`), **Verified Human CTR** alongside **Raw CTR** and filtered bot/review counts on Campaign reports, and verified-human gating on `link_clicked` Automation Triggers and `clicked_step` Branches while keeping `GET /t/c` strictly Rule-Zero (`302` redirect without blocking or challenging scanners) (`20261226113937_nhi_click_classification_and_verified_human_ctr`).

- **Automations v2 & Segments v2 ([ADR 0035](docs/adr/0035-automations-v2-event-waits-exit-goals-and-steps.md); #830, #837)**
  - Added safe `{{ event.<path> }}` merge tags (scalar and nested paths up to 8 segments, prototype-pollution safe) across Automation subject, preheader, HTML, and plain text; execution-scoped `wait_for_event` steps with timeout branches correlated on `(organization_id, contact_id, automation_run_id, delivery_id)` (`aud_…`, `automation_run_waits`); goal-first `Exit-on-Event` Goals (`status = 'exited'`, `exitReason = 'goal_met'`); monotonic-consent `add_to_list` and `remove_from_list` steps; unbiased two-branch `ab_split` steps; and extended dry-run simulation (`20261226120038_automations_v2_waits_goals_and_consent`).
  - Added Campaign-activity Segment predicates (`received`, `not_received`, `opened`, `not_opened`, `clicked`, `not_clicked`) and Contact date predicates (`created_at`, `subscribed_at` with relative `within_last_days`/`more_than_days_ago` and absolute UTC `before`/`after`/`on` operators) (#830).

- **Updated Cloud pricing tiers & `+1M` burst packs (#806)**
  - Added the **Starter** ($19/mo, 1 Org, 100k/mo) tier and updated **Pro** ($49/mo, 2 Orgs, 1M/mo + optional $25/mo `+1M` burst packs), **Agency** ($149/mo, 5 Orgs, 5M/mo shared pool), and **Scale** ($249/mo, 3 Orgs, 10M/mo + optional $150/mo `+10M` blocks) with annual 2-months-free billing (`20261226043051_pricing_tiers_and_burst_blocks`).

### Security

- **Postmark compressed-body rejection, ALTCHA replay protection & schema/regex guards (#825, #827, #833, #835)**
  - `POST /api/webhooks/postmark` now rejects any non-identity `Content-Encoding` header before reading the body with `415 Unsupported Media Type` so compressed payloads cannot bypass body-size caps (#833).
  - Enforced atomic single-use ALTCHA challenge consumption (`altcha_consumed_challenges`), strict `https://`-only signup redirects (no credentials or control characters), and 16×16 cross-purpose `SignedTokens` refusal tests (#835).
  - Added `Schema.Record` key guards, JSONB codec validation tests, Billing Account cross-Organization isolation matrix coverage, and deterministic ReDoS regex checks (`bun run check:regex`) (#825, #827).

### Changed

- **Tightened Campaign auto-pause & Sample-first defaults (#834)**
  - Lowered default Campaign auto-pause and Sample-first health ceilings from `0.2%` complaints / `5.0%` hard bounces to **`0.08%` complaints** and **`2.0%` hard bounces** (retaining the 100-sent live minimum floor).

- **Dashboard UI/UX polish & primitive wrapper guardrails (#796–#805, #828)**
  - Standardized card radio indicators to the left, aligned underline tabs, toolbar rings, header actions, and mobile touch heights, fixed blank Automation menu items and virtualized table hover gaps, capped Select popup height, removed redundant top-level breadcrumbs, made Template Studio full width and Tracking Domain submit inline, and polished dialogs, popovers, banners, tables, action copy, and `ClipboardText`.
  - Introduced lint-enforced Kumo primitive wrappers (`apps/dashboard/src/layout/{radio,tabs,table}.tsx`), org-scoped storage (`org-storage.ts`), and a hardened zero-DB visual capture and DOM audit harness.

- **Documentation overhaul, OpenAPI 3.1 reference & Cloud-first roadmap alignment (#795, #823, #824)**
  - Fixed factual drift across guides, added missing self-hosting and feature docs, upgraded the Blume API reference to OpenAPI 3.1, and aligned Cloud-first positioning with the Phase 2b–4 roadmap.

- **Engineering, lint, parity & release guardrails (#825, #826, #827, #829)**
  - Shifted lint, ReDoS (`bun run check:regex`), zero-Docker unit suites, and safe release tagging (`scripts/release-tag.ts`) left into `bun run verify:pr`; added automated docs, OpenAPI, retention-table, and 4xx error-tag contract parity checks (`apps/docs/src/docs-parity.test.ts`); and updated installed agent skills.

- **Compatibility & upgrade notes**
  - **Database migrations:** 8 additive zero-downtime migrations run automatically on boot (`20261226043051_pricing_tiers_and_burst_blocks`, `20261226084105_organization_recipient_locale_and_legal_footer`, `20261226094746_campaign_preheader`, `20261226100126_ses_health_and_bounce_preflight`, `20261226102541_campaign_isp_totals`, `20261226111919_signup_form_v2_altcha_and_consent_artifacts`, `20261226113937_nhi_click_classification_and_verified_human_ctr`, `20261226120038_automations_v2_waits_goals_and_consent`).
  - **OpenAPI:** **200 operations** (`+2` added: `PUT /api/organizations/{organizationId}/recipient-settings` and `POST /api/organizations/{organizationId}/provider-connections/{providerConnectionId}/ses-bounce-preflight`; `0` removed; 94 `bearerAuth`, 101 `cookieAuth`, 5 public). All new fields (`preheader`, `ispBreakdown`, Verified Human CTR metrics, SES health/preflight status, Signup Form v2 settings, `consentArtifacts`, and Automation `goal`/`exitReason`) are strictly additive.
  - **Deliverability guardrails & Postmark webhooks:** Default Campaign auto-pause and Sample-first ceilings are now `0.08%` complaints and `2.0%` hard bounces (down from `0.2%` / `5.0%`). `POST /api/webhooks/postmark` now returns `415 Unsupported Media Type` on compressed (`Content-Encoding` other than `identity`) webhook bodies.
  - **`List-Id` & legacy backward compatibility:** Campaigns and Automation marketing emails now include a deterministic RFC 2919 `List-Id` header (never emitted on Transactional Messages). Existing Campaigns, Templates, Signup Forms, pre-migration `delivery_events` click rows (`click_classification IS NULL`), and saved Automation JSONB definitions without `goal` continue decoding and running unchanged.

## [0.8.1] - 2026-12-25

Broad post-v0.8.0 security, reliability, database, billing, and dashboard hardening pass across 40 pull requests (0 new or removed OpenAPI operations — **198 operations** total; 5 additive database migrations), plus zero-config local disk image storage with built-in S3 migration for single-node self-hosting ([ADR 0031](docs/adr/0031-local-disk-image-storage-for-single-node-self-hosting.md)) and a self-hosted GitHub star/sponsor prompt.

### Added

- **Zero-config local disk image storage & S3 sync for self-hosting ([ADR 0031](docs/adr/0031-local-disk-image-storage-for-single-node-self-hosting.md); #792)**
  - Added local disk storage behind the `Storage` port for single-node self-hosted installs (`MAILQUILT_HOSTED=false` and `MAILQUILT_RUNTIME_MODE=all`) using a persistent `storage` volume mounted at `/var/lib/mailquilt/storage` in [compose.yaml](compose.yaml) and [compose.coolify.yaml](compose.coolify.yaml) (pre-created in `Dockerfile` for both JIT and AOT images), or an explicit absolute path via `STORAGE_LOCAL_DIR`.
  - Protected against accidental ephemeral writes with mountpoint detection (`/proc/self/mountinfo` + `stat.dev` fallback), startup writability probes, strict `realpath` prefix containment, symlink refusal (`O_NOFOLLOW`), and atomic temp-file writes. `S3_*` always takes precedence over the default mount.
  - Added the `sync-local-to-s3` server subcommand (`bun apps/server/dist/main.mjs sync-local-to-s3` on JIT, `./mailquilt-server sync-local-to-s3` on AOT) to migrate local images to S3/R2 while preserving all existing `/images/:organizationId/:imageId` URLs, plus admin-only `InstanceSettings.imageStorage` and `pendingLocalStorageSync` readiness warnings on `/instance`.
  - Added `has_local_storage` to anonymous `instance_heartbeat` telemetry while keeping `has_s3` strictly S3-only.

- **Self-hosted GitHub star & sponsor prompt (#790)**
  - Added a dismissible GitHub star and sponsor prompt on self-hosted Home Overview (`MAILQUILT_HOSTED=false`), a persistent link in Instance Settings, and `.github/FUNDING.yml`.

### Security

- **2FA step-up, Contact PII API-key scopes, Turnstile & public rate limits (#739, #770)**
  - Enforced 2FA on step-up confirmation: `POST /api/account/step-up` now rejects password-only confirmation with `403 TwoFactorSignInRequired` when 2FA is enabled (`StepUpStatus.twoFactorEnabled` added).
  - Required the `contacts:read` scope in addition to `campaigns:read` / `automations:read` for API-key calls to `GET .../campaigns/:campaignId/issues` and `GET .../automations/:automationId/runs`, which return Contact email PII.
  - Enforced Turnstile on verification email resends, attached token-safe headers on `/invitations/accept`, and added bounded rate limiting and per-Organization upload concurrency caps across Contact import uploads, public tracking routes, preferences, and image endpoints.
  - Allowed defensive security actions (revoking API keys, deleting incoming webhooks, integrations, invitations, members, and provider connections) while a hosted Billing Account is `read_only`.

### Changed

- **Database, boot migrations, Suppressions & unsubscribe integrity (#738, #740, #767, #772, #781, #782)**
  - Hardened boot migrations for zero-downtime upgrades: scoped `lock_timeout` clearing strictly to `CONCURRENTLY` DDL, converted remaining `v0.8.0` index migrations to `CREATE INDEX CONCURRENTLY`, removed the live-table `SET UNLOGGED` rewrite from `rate_limits`, and fixed partition and AB-BA lock ordering.
  - Added 5 additive migrations: `20261225022149_billing_missed_schedule_reasons`, `20261225025256_automation_branch_facts_and_run_steps_index`, `20261225065240_campaign_opt_out_on_unsubscribe`, `20261225070946_clamp_wait_duration_schedule`, and `20261225071353_confirmation_delivery_claims`.
  - Preserved Organization-wide Opt-out on unsubscribe from any Campaign with an included Segment (`campaigns.opt_out_on_unsubscribe`), enforced monotonic Suppression ranks, deduplicated double opt-in confirmation sends via `confirmation_delivery_claims`, checked Suppressions against snapshotted `campaign_recipients.email`, ignored transient SendGrid `deferred` webhook events, and guarded Tag deletion with `409 TagInUse` when referenced by an Incoming Webhook mapping.

- **Sending, Automations, Webhooks & Contact Imports reliability (#742, #749, #771, #777, #780)**
  - Hardened Campaign/Transactional lifecycle guardrails (adding `"billing-read-only"` and `"plan-volume-limit-reached"` to `MissedScheduleReason`), fixed plain-text merge tags, fixed inline `startSending` clearing `sampleFirst` when `sampleSize` is null, and improved sample-health and outcome flushing.
  - Hardened Automations execution with `DateTimeUtc` wire codecs, two-phase send claims, per-unit 365-day wait duration clamping, branch facts (`human_opened_at`, `clicked_url_hashes`), and Contact Import precedence and durability.

- **Hosted Billing & multi-Organization isolation (#744, #747, #778, #781, #783)**
  - Enforced Billing Account owner authorization on billing mutations (`BillingAccount.isBillingAccountOwner`), exposed `BillingAccount.organizationReadOnly` with a dedicated non-owner excess-Organization banner, enforced cross-Organization redaction, pinned Creem webhooks with replay-window guards and add-on preservation, tightened checkout add-on schema validation (`extraOrganizations: 0`, `extraVolumeBlocks: 0`), preserved single-Org Scale volume, and fixed usage rollover durability.

- **Runtime, graceful shutdown, Providers, Redis & Compose hardening (#743, #745, #768, #776, #788)**
  - Hardened sequential shutdown drain ordering and interruptible flushers across API and worker modes, raising `stop_grace_period` to `90s` in [compose.yaml](compose.yaml), [compose.coolify.yaml](compose.coolify.yaml), and [compose.cloud.yaml](compose.cloud.yaml).
  - Hardened `OutboundGuard` deferral, tenant queue grouping, Redis invalidation/send-slot fallback, S3 error handling, SMTP/IMAP/Postmark/Mailgun adapters, and Cloudflare DNS 30-second response-body timeouts.
  - Required `VALKEY_PASSWORD` (`--requirepass`) and digest-pinned `pgbouncer` and `valkey` images in [compose.cloud.yaml](compose.cloud.yaml), and synchronized OpenAPI metadata and ops documentation.

- **Dashboard UI/UX, accessibility & responsive polish (#741, #746, #748, #750, #751, #752, #769, #773, #774, #775, #779, #785, #789)**
  - Unified dashboard alert and billing banners on rounded `NoticeBanner` and aligned JS/CSS media queries onto Tailwind v4 `rem` breakpoints.
  - Completed two dashboard quality sweeps across Home, Campaigns, Templates, Transactional, Audience, Segments, Automations, Providers, Sending Domains, Tracking Domains, Billing, Organizations, Auth, and Instance settings—fixing focus traps, `SearchablePicker` ARIA, clean-draft sync, live Sending Domain preflight, SES poll cache races, and dialog focus behavior.

- **Engineering guardrails & test hygiene (#786, #787, #791)**
  - Pruned redundant tests, unified shared test harnesses, enforced test-hygiene lint rules and file-size budgets, and added zero-Docker migration guardrails (`bun run check:migrations`) with live schema parity checks.

- **Compatibility & upgrade notes**
  - **OpenAPI:** 0 added and 0 removed operations (**198 operations**). Additive response fields: `InstanceSettings.imageStorage`, `InstanceSettings.pendingLocalStorageSync`, `BillingAccount.isBillingAccountOwner`, `BillingAccount.organizationReadOnly`, `StepUpStatus.twoFactorEnabled`, and two new `MissedScheduleReason` literals.
  - **API key scopes & 2FA step-up:** API keys calling `GET .../campaigns/:campaignId/issues` or `GET .../automations/:automationId/runs` must now also hold `contacts:read`. Accounts with 2FA enabled can no longer satisfy `POST /api/account/step-up` with password-only confirmation (`403 TwoFactorSignInRequired`).
  - **Self-hosted Docker & Coolify upgrades:** All 5 new migrations run automatically on boot. Existing Compose stacks without the new `storage:/var/lib/mailquilt/storage` volume continue working unchanged (image uploads stay disabled until you mount the volume or set `S3_*`). Existing `S3_*` configs keep using S3 automatically.
  - **Cloud Compose (`compose.cloud.yaml`):** Set `VALKEY_PASSWORD` in `.env` before upgrading `compose.cloud.yaml` stacks.

## [0.8.0] - 2026-12-24

Horizontal scaling & Cloud runtime stack (`MAILQUILT_RUNTIME_MODE` `all`/`api`/`worker` split, optional `REDIS_URL` backend, transaction-mode PgBouncer support, and `compose.cloud.yaml`), async `preparing` snapshotting for large Campaigns (>20,000 recipients), operational metrics (OTLP + internal Prometheus), deterministic performance budgets & nightly benchmark guard, bounded retention pruning, **198 OpenAPI operations** (+1 new endpoint, 0 removed), 7 database migrations (including non-transactional `CREATE INDEX CONCURRENTLY`), a broad hot-path performance pass, and a 20-PR structural refactor sweep.

### Added

- **Horizontal scaling, Redis backend, PgBouncer readiness & Cloud Compose stack (#675, #689, #690, #691)**
  - Added `MAILQUILT_RUNTIME_MODE` (`all` default, `api` HTTP + enqueue-only `pg-boss`, `worker` queue workers + rate-limit pruner + minimal `/health` and `/api/internal/metrics` probe server) to scale web and worker replicas independently.
  - Added optional `REDIS_URL` (`redis://`/`rediss://`) backend for atomic fail-closed rate limiting (`RATE_LIMITER_BACKEND=redis` auto-selected when `REDIS_URL` is set, plus opt-in single-replica `memory`), Lua `send_slots` pacing with Postgres fallback, and Pub/Sub cache invalidation for public images and Tracking Domains. When `REDIS_URL` is unset, Mailquilt stays 100% Postgres-only.
  - Added `DATABASE_DIRECT_URL` and `DATABASE_PREPARE` so pooled traffic can run behind transaction-mode PgBouncer while boot migrations, `pg-boss` `LISTEN`/`NOTIFY`, `REINDEX INDEX CONCURRENTLY`, and monthly partition detachment route directly to Postgres.
  - Added [compose.cloud.yaml](compose.cloud.yaml) (split `api`/`worker`, PgBouncer, Valkey, PostgreSQL 18) and [apps/docs/docs/self-hosting/scaling.mdx](apps/docs/docs/self-hosting/scaling.mdx).

- **Async `preparing` snapshotting for large Campaigns (#692, #699)**
  - Campaigns over 20,000 recipients now return `status: "preparing"` while background chunks build the snapshot before transitioning to `"sending"` (`20261224113118_campaign_preparing_snapshot` adds `snapshot_cursor_contact_id`, `snapshot_next_batch`, and `'preparing'` to `campaigns_status_check`). Small Campaigns (≤20,000 recipients) continue snapshotting inline to `"sending"`.
  - `cancel` stops a `preparing`, `sending`, or `paused` Campaign; `pause` and `resume` remain scoped to `sending`/`paused`. `ListInUse` and `SegmentInUse` also protect `preparing` Campaigns.

- **Operational metrics, performance budgets & benchmark harness (#676, #721)**
  - Added OTLP operational metrics export and Bearer-protected `GET /api/internal/metrics` for internal Prometheus scraping (enabled by `METRICS_SECRET`, disabled when unset).
  - Added a local benchmark harness (`scripts/bench/run.ts`), deterministic query/bundle budget checks (`scripts/check-budgets.ts`, `bun run check:budgets` in `verify:pr` and CI), `packages/api/test/query-budgets.test.ts`, and nightly `.github/workflows/perf-guard.yml`.

- **Bounded retention pruning & Public API (#675, #688, #696, #698)**
  - Added bounded background pruning for terminal `campaign_recipients`, link clicks, automation run history, and contact import skipped rows (`20261224093231_retention_columns_partition_indexes_and_storage_tuning`).
  - Added session-only `GET /api/organizations/:organizationId/sidebar-counts` (caps large resource badge counts at 10,000), expanding the OpenAPI 3.1 contract from 197 to **198 operations** (0 removed).

### Changed

- **Database, queue, provider & hot-path performance pass (#677–#687, #693–#698, #700)**
  - **Postgres & migrations:** Added `btree_gin` tenant-scoped GIN/partial/trigram indexes, hot-table `fillfactor` and autovacuum tuning, `to_regclass()` partition-creation guards (`20261224033203_postgres_performance_indexes_and_partition_guards`), `UNLOGGED` `rate_limits` (`20261224043929_rate_limits_unlogged`), expiry/retention indexes (`20261224054100_sns_messages_expires_at_index`, `20261224061316_campaigns_terminal_retention_index`), and the first `-- mailquilt:no-transaction` migration for constraint validation, `CREATE INDEX CONCURRENTLY`, and dropping superseded indexes (`20261224093345_concurrent_high_scale_indexes_and_contraction`). Added `automation_step_counts.failed` with backfill.
  - **Queue & pools:** Enabled `pg-boss` burst mode, `LISTEN`/`NOTIFY`, org fair-share groups, configurable `DATABASE_POOL_MAX`/`DATABASE_POOL_MIN`/`QUEUE_POOL_MAX` and `QUEUE_LISTEN_NOTIFY`, non-blocking partition detach, and `pg-boss` reindex maintenance. Fixed `localGroupConcurrency` queues to keep `batchSize=1` (#700).
  - **Providers, delivery & tracking:** Added bounded IP-pinned SMTP connection pooling (#680), SES send-rate caching & STS `AssumeRole` deduplication (#677), Postmark batch sends and IMAP bounce-polling optimizations (#694), batch-leased send slots with parallelized campaign batches (#684), micro-batched open/click tracking (#682), batched webhook feedback writes (#683), and hardened tracking flusher, webhook auth, TLS-allow, and public SSR (#695).
  - **Runtime, assets & API:** Hoisted Better Auth singleton, coalesced API-key writes, fused org guards, and optimized OTLP/log scrubbing (#685); added LRU + configurable-TTL `ImageCache` with streaming fallback, precompressed assets, split/compressed public CSS, sync native crypto, lazy Redis `EVALSHA`, and cached signup MX lookups (#679, #689, #693).
  - **Audience, imports & dashboard:** Optimized segment compilation, streamed ZIP imports, chunked campaign snapshots, collapsed contact hydration, capped large list totals with `totalCapped` (`PAGE_TOTAL_CAP`) across API and UI (#686, #687), consolidated sidebar counts, tuned query caching, lazy-loaded the org dialog, and debounced template previews (#698).
  - **Compose defaults:** Raised `stop_grace_period` from `45s` to `60s` and tuned Postgres with `max_connections=200` and `work_mem=16MB` in [compose.yaml](compose.yaml) and [compose.coolify.yaml](compose.coolify.yaml).

- **Structural refactor sweep (#701–#720)**
  - Organized `packages/domain`, `packages/core`, `packages/db`, and `apps/dashboard/src/audience` into feature folders; split large repositories and UI components (`campaigns`, `billing-accounts`, `contact-imports`, `automations`, `contact-import-page`, `connection-form`, `step-inspector`); consolidated single-class DTO/error/job/config files; and deduplicated shared helpers (`compareAscii`, `boundedBodyText`, HTTP ETag/encoding negotiation, and Postmark webhook payload parsing).

- **Compatibility & upgrade notes**
  - Zero removed OpenAPI operations. Clients that switch exhaustively on `Campaign.status` should handle the new additive `"preparing"` state returned for Campaigns exceeding 20,000 recipients.
  - Self-hosted upgrades run 7 migrations automatically on boot, including `CREATE EXTENSION IF NOT EXISTS "btree_gin"`, `ALTER TABLE "rate_limits" SET UNLOGGED`, and a `-- mailquilt:no-transaction` `CREATE INDEX CONCURRENTLY` migration.

## [0.7.0] - 2026-12-23

Five-provider **System Mailer** parity via a unified `sendThrough` seam ([ADR 0015](docs/adr/0015-use-cases-send-through-a-provider-connection-with-one-function.md)), end-to-end hosted onboarding with lifecycle emails and trial controls, starter Template & Automation blueprint browsers (`@mailquilt/templates`, `@mailquilt/renderer`), top-level `/billing` and `/transactional` workflows, **197 OpenAPI operations** (+17 new endpoints, 0 removed), 6 additive DB migrations, and a repo-wide dashboard UI/UX, accessibility, and safety pass.

### Added

- **Five-provider System Mailer parity & unified `sendThrough` seam ([ADR 0015](docs/adr/0015-use-cases-send-through-a-provider-connection-with-one-function.md); #651, #660, #661)**
  - Extended the System Mailer beyond SMTP and Amazon SES to support **Mailgun**, **Postmark**, and **SendGrid** through the shared `sendThrough` adapter dispatch seam while keeping `instance:system_mailer` settings and row-bound credentials separate from Organization `provider_connections`.
  - Expanded `instance_system_mailer_provider_check` (`20261223153242_system_mailer_all_providers`), added `POST /instance/settings/system-mailer/test` for in-place test emails, added `SYSTEM_MAILER_MAILGUN_*`, `SYSTEM_MAILER_POSTMARK_*`, and `SYSTEM_MAILER_SENDGRID_*` to `compose.hosted.yaml`, and added a provider account-email shortcut in the dashboard.

- **Hosted onboarding, trials, lifecycle emails & activation telemetry ([ADR 0024](docs/adr/0024-anonymous-usage-telemetry.md), [ADR 0028](docs/adr/0028-hosted-billing-attaches-to-a-billing-account-rather-than-an-organization.md); #639, #641, #643, #644, #645, #646, #649, #650, #651, #652, #654, #655)**
  - Started the hosted 14-day trial when a user creates their first Organization (allowing up to 2 trial Organizations), added one-time 7-day trial extension (`POST /organizations/:organizationId/billing/extend-trial`, `billing_accounts.trial_extended_at`), tracked `billing_accounts.first_send_at`, enforced trial send-cap blocking, and dropped the `billing_usage_periods` foreign key to `organizations` (`20261223091749_onboarding_foundations`) so deleting an excess Organization (now allowed while `read_only`) preserves send-cap metering.
  - Allowed creating Campaign drafts without a Provider Connection yet and persisted Amazon SES sandbox/production access (`provider_connections.ses_production_access_enabled`) for accurate diagnostics.
  - Added hosted onboarding lifecycle emails (Welcome, Stalled Setup, Trial Ending) with RFC 8058 one-click unsubscribe (`onboarding_email_preferences`, `onboarding_lifecycle_emails`, `GET`/`PUT /account/onboarding-emails`, public unsubscribe routes, and optional `OPERATOR_POSTAL_ADDRESS` footer env var).
  - Overhauled hosted `/sign-up` with social auth, trial terms, legal links, and auto-sign-in after email verification; added optional Step 1 onboarding goal selection (`organizations.onboarding_goal`, `PUT /organizations/:organizationId/onboarding-goal`), 2-track non-sequential Home Setup, CSV suppressions reminder, upgraded Home Overview, shared `PostalAddressDialog`, and self-hosted instance readiness checks.
  - Added hosted-only onboarding activation telemetry events with opaque non-PII `user_id` and `billing_account_id` properties strictly when `MAILQUILT_HOSTED=true` (zero effect on self-hosted installs).

- **Starter Template browser & Automation blueprints (#647, #657, #659)**
  - Added `@mailquilt/templates` and `@mailquilt/renderer` to power unified split-pane browser dialogs for starter Templates and Automation starter blueprints, plus a Step 4 test-contact quick-win (`testContact` on Contact creation).

- **Developer, Automation, Campaign, Audience & Billing workflows (#603, #608, #611, #612, #613, #615, #616, #617, #619, #622, #623, #624, #625, #626, #642, #654)**
  - **Billing & account security:** Promoted `/billing` to a top-level route, added in-place step-up re-authentication (`GET`/`POST /account/step-up`), and added `>10M` volume decision emails.
  - **Transactional Messages:** Added the top-level `/transactional` route with a cursor-paged activity feed (`GET /organizations/:organizationId/transactional`), message inspector, developer quickstart, in-browser transactional test send, and dedicated Transactional default Provider badges.
  - **Automations & Events:** Added Automation dry-run simulator (`POST .../automations/:automationId/simulate`), builder test-send (`POST .../automations/:automationId/test-send`) and step reordering, run version/step filters with failed counts, and Event name discovery (`GET /organizations/:organizationId/events/names`).
  - **Campaigns:** Added a Template Picker, draft Campaign deletion (`DELETE /organizations/:organizationId/campaigns/:campaignId`), pre-flight checklist, delivery issues drill-down (`GET .../campaigns/:campaignId/issues`), resend confirmation, and a shared unsaved-changes leave guard.
  - **Audience, Webhooks & Deliverability:** Added `incoming_webhook_deliveries` and delivery logs (`GET .../incoming-webhooks/:webhookId/deliveries`), Contact Import history, `contact_imports.pending_count`, discard (`DELETE .../contact-imports/:importId`), and skipped CSV export, Suppressions filtering and CSV export, double opt-in confirmation resend (`POST .../lists/:listId/subscriptions/:contactId/resend-confirmation`), Organization rename (`PUT /organizations/:organizationId/name`), provider-first `/providers/new`, and bundled hosted tracking CNAME setup in Step 4 DNS.

- **Public API**
  - OpenAPI 3.1 contract and interactive docs expanded to **197 operations** (+17 new endpoints, 0 removed; `GET /api/openapi.json`).

### Changed

- **Dashboard UI/UX unification, accessibility & safety fixes (#596–#602, #604–#607, #609, #614, #618, #620, #621, #627, #628, #658)**
  - Unified the quilt UI language and responsive layouts across dashboard routes, standardized mobile button sizing and `aria-disabled` states, added destructive Automation step delete/exit confirmations with Undo, persisted visual documents on Automation send steps, preserved unsubscribes on 0-list imports, fixed the verification pause toggle and 10-minute re-auth recovery, surfaced webhook setup/health diagnostics, handled `BillingAccountReadOnly` and `OrganizationLimitReached` states, and aligned `feedbackTracked` / Sample-first gating on Mailgun, Postmark, and SendGrid with `webhookConfigured` ([ADR 0030](docs/adr/0030-smtp-delivery-feedback-and-metrics.md)).
  - Polished public signup, confirmation, unsubscribe, and preferences pages, billing downgrade previews, Agency scope copy, and Settings/Billing sidebar navigation.

- **API contract compatibility notes**
  - Zero removed endpoints and zero destructive or narrowing database migrations. `Organization.onboardingGoal` (`null | OnboardingGoal`) was added as a field on Organization responses, and `deleteOrganization` no longer returns `BillingAccountReadOnlyError`.

- **Build, CI & docs (#610, #629, #648, #653, #656)**
  - Added manifest-first layer caching to `Dockerfile`, sharded CI test jobs against shared test Postgres containers, added zero-DB visual capture and UI design-ledger tooling, and updated documentation, roadmap, and `llms.txt`.

### Security

- **Patched `domutils` advisory (#640):** Overrode `domutils` to `4.1.2` in root `package.json` to resolve GHSA advisories.

## [0.6.0] - 2026-12-21

Native **Mailgun**, **Postmark**, and **SendGrid** sending providers, three-channel SMTP delivery feedback and honest reporting ([ADR 0030](docs/adr/0030-smtp-delivery-feedback-and-metrics.md)), MillionVerifier and Bouncer BYO address verification, split self-host and hosted Compose overlays, and pinned workspace dependency upgrades.

### Added

- **Native Mailgun, Postmark, and SendGrid sending providers (#557, #559, #560, #562)**
  - Generalized `DeliveryFeedback` beyond Amazon SES and added direct-REST (zero vendor SDK) Provider Connections alongside Amazon SES and SMTP:
    - **Mailgun:** US (`api.mailgun.net`) and EU (`api.eu.mailgun.net`) regions, 1-click verified domain and DKIM discovery, automatic additive HMAC-SHA-256 webhook registration, and graceful fallback for narrow Domain Sending Keys.
    - **Postmark:** Broadcast and Transactional Message Streams (`api.postmarkapp.com`), 1-click Message Stream discovery with `UnsubscribeHandlingType` detection, 1-click Broadcast stream creation, and secret-header (`X-Mailquilt-Webhook-Secret`) bounce, spam-complaint, and `SubscriptionChange` unsubscribe sync webhooks.
    - **SendGrid:** Email API v3 (`api.sendgrid.com`), 1-click API key scope and authenticated-domain/DKIM selector discovery, dedicated ECDSA P-256 signed Event Webhooks without overwriting unrelated SendGrid webhooks, and graceful fallback for narrow `mail.send` keys.
  - Wired all four native API providers (Amazon SES, Mailgun, Postmark, and SendGrid) into automatic hard-bounce/complaint Suppressions, Sample-first sending, automatic Campaign pause, the unified dashboard `<Select>` provider picker, and dedicated setup guides in `apps/docs/docs/providers/`.

- **SMTP delivery feedback, IMAP bounce polling & signed feedback webhook ([ADR 0030](docs/adr/0030-smtp-delivery-feedback-and-metrics.md); #563, #564, #565, #566)**
  - **Synchronous `5xx` bounce classification (`SendBounced`):** Classifies RFC 3463 recipient status codes (`5.1.1`/`5.1.2`/`5.1.3`/`5.1.6`/`5.1.10` hard; `5.2.2`/`5.3.1` soft) and explicit `RCPT TO` recipient-error phrases while keeping `5.7.x` policy, auth, and relay refusals as plain `SendFailed`. Tracks `campaign_totals.sync_bounced` so synchronous bounces feed Suppressions, bounce rates, and auto-pause without inflating `sent`, double-subtracting `delivered` (`max(0, sent - (bounced - syncBounced))`), or counting toward hosted billing.
  - **Optional IMAP bounce & ARF complaint mailbox polling (`smtp_bounce_mailboxes`):** Zero-dependency, Bun AOT-safe RFC 3501 IMAP client over `OutboundGuard` (read-only `EXAMINE` + bounded `BODY.PEEK`, TLS/STARTTLS/plain, `UIDVALIDITY` reset + UID watermark tracking, exponential failure backoff, 2-minute `pg-boss` `poll-smtp-bounces` schedule) parsing RFC 3464 DSN and RFC 5965 ARF reports with three-tier correlation—opt-in HKDF-signed VERP (`<local>+<token>@<domain>`), automatic IDs-only `X-Mailquilt-Feedback` header, and bracket-normalized `Message-ID` fallback—plus mandatory case-insensitive `Final-Recipient` verification.
  - **Optional signed inbound SMTP feedback webhook (`POST /api/webhooks/smtp`):** Signed-token URL (`smtp-notifications`), write-only row-bound AES-256-GCM signing secret (works even on unauthenticated SMTP relays), 256 KiB payload cap, constant-time HMAC-SHA-256 verification over `${timestamp}.${rawBody}` (`X-Mailquilt-Timestamp` ±15 min + `X-Mailquilt-Signature`), 1–100 events per request, and 24-hour replay deduplication.
  - **Connection-level guardrails, dashboard UI & honest reporting:** Gated Sample-first sending per Provider Connection (`isFeedbackCapableConnection`: SES, Mailgun, Postmark, SendGrid, or SMTP with an IMAP bounce mailbox or feedback webhook), added `failed` and `feedbackTracked` to `CampaignReport` with honest notices when plain SMTP lacks async bounce tracking, added the SMTP bounce-mailbox and webhook setup UI under **Bounces and complaints**, and verified parity across a 5-Provider × 4-Surface metrics test matrix.

- **MillionVerifier & Bouncer BYO address verification (#555)**
  - Added **MillionVerifier** (`api.millionverifier.com`) and **Bouncer** (`api.usebouncer.com`, EU) alongside **ZeroBounce** behind the vendor-neutral `AddressVerifier` port (shared `OutboundGuard` requester with `redirect: "manual"`, 64 KiB cap, and 10-second timeout), with generalized Organization Settings UI, pre-import credit estimates, Contact detail flags, and Segment labels.

- **Public API**
  - OpenAPI 3.1 contract and interactive docs expanded to **180 operations** (`GET /api/openapi.json`).

### Changed

- **Split Docker Compose self-host and hosted overlays (#567)**
  - Streamlined `compose.yaml` (21 core self-host variables) and `compose.coolify.yaml` (22 including `SERVICE_URL_MAILQUILT_3000`), moving multi-tenant hosted and operator variables (`MAILQUILT_HOSTED`, `PUBLIC_PAGES_URL`, `TRACKING_CNAME_TARGET`, `TLS_ALLOW_SECRET`, `ABUSE_EMAIL`, `POSTHOG_*`, `HOSTED_AWS_*`, `SES_CFN_ROLE_TEMPLATE_URL`, `CREEM_*`, `SYSTEM_MAILER_*`, and `OTEL_*`) into a dedicated `compose.hosted.yaml` overlay (`docker compose -f compose.yaml -f compose.hosted.yaml up -d`).
  - Removed the redundant `SYSTEM_MAILER_PROVIDER` environment variable; `SYSTEM_MAILER_*` now infers `smtp` or `ses` automatically from the provider variables set (leaving `SYSTEM_MAILER_PROVIDER` in an existing `.env` is harmlessly ignored).

- **Workspace dependency upgrades (#568)**
  - Upgraded 31 pinned packages in `workspaces.catalog` (including `effect` / `@effect/*` `4.2.1`, `better-auth` `1.7.30`, `pg-boss` `12.42.0`, `nodemailer` `10.6.7`, `redis` `6.4.0`, `@cloudflare/kumo` `2.20.0`, `@tanstack/react-*`, `blume` `2.3.0`, `vite` `8.4.2`, `vitest` `5.1.2`, `turbo` `2.11.14`, and `@playwright/test` `1.66.0`).

### Removed

- **Breaking: Retired native beta Cloudflare Email sending provider (#556)**
  - Removed the beta native `provider: "cloudflare"` adapter from Organization Provider Connections and System Mailer and replaced it with a one-click **Cloudflare Email** SMTP preset (`smtp.mx.cloudflare.net`, port `465`, implicit TLS, username `api_token`). On upgrade, migration `20261220161910_remove_cloudflare_email_provider` deletes legacy `provider = 'cloudflare'` rows from `provider_connections` and clears `system_mailer_*` if set to `cloudflare`; reconnect via the Cloudflare Email SMTP preset after upgrading. Cloudflare DNS 1-click record publishing, Cloudflare Turnstile, and Cloudflare R2 storage are unchanged.
- **Breaking (`-aot` image): Removed temporary `/usr/local/bin/node` healthcheck shim from `runtime-aot` (#567)**
  - Removed the one-release compatibility shim shipped in `v0.5.0` from the experimental `-aot` Docker image ([ADR 0029](docs/adr/0029-mailquilt-runs-on-bun-1-5-aot.md)). Custom compose files targeting `-aot` must use `wget -qO /dev/null http://127.0.0.1:3000/health` (the default in `compose.yaml` and `compose.coolify.yaml` since `v0.5.0`).

## [0.5.0] - 2026-12-20

Bun 1.5 runtime, dual JIT/AOT container images, native Bun S3/PostgreSQL adapters, and unified Bun developer toolchain ([ADR 0029](docs/adr/0029-mailquilt-runs-on-bun-1-5-aot.md)).

### Changed

- **Bun 1.5 server runtime & dual Docker images (#551, #552)**
  - Migrated `apps/server` from Node.js 24 (`NodeHttpServer`, `NodeRuntime`, `tsdown`) to Bun 1.5 (`@effect/platform-bun` `BunHttpServer` with `idleTimeout: 120`s, `BunRuntime`, and `bun build --target=bun`), delivering ~2×–2.5× 1-vCPU throughput on the default JIT image.
  - Published two interchangeable multi-arch (`linux/amd64`, `linux/arm64`) Cosign-signed and SPDX-SBOM-attested container variants on every release:
    - **Default (`latest`, `0.5.0`, `0.5`):** standard Bun 1.5 JIT on `oven/bun:1.5.0-alpine` (~243 MB image).
    - **Opt-in experimental (`latest-aot`, `0.5.0-aot`, `0.5-aot`):** single AOT-compiled native executable (`bun compile`) on bare `alpine:3.21` (~165 MB image, ~37 MB idle / ~70–80 MB peak RAM, ~3× 1-vCPU throughput, ~209 ms warm boot) for tight 256–512 MB containers.
  - Switched container healthchecks in `Dockerfile`, `compose.yaml`, and `compose.coolify.yaml` to Alpine's built-in `wget -qO /dev/null` while keeping a one-release `node` compatibility path (`oven/bun`'s fallback in JIT and a `/usr/local/bin/node` shim in AOT) so existing `v0.4.0` compose files stay healthy across upgrades.
  - Documented the JIT vs AOT trade-offs and single-tag switching workflow in `apps/docs/docs/self-hosting/docker.mdx`, `apps/docs/docs/self-hosting/coolify.mdx`, and `README.md`.

- **Native Bun runtime adapters (#553)**
  - Replaced `aws4fetch` + `HttpClient` in `@repo/runtime-node`'s S3 `Storage` adapter with Bun's native Zig `S3Client` (path-style SigV4 for AWS S3, Cloudflare R2, and MinIO), preserving 30-second timeouts, `NoSuchKey` handling, error classification, and URL/PII redaction.
  - Wired the long-running runtime `pg-boss` queue pool (`BossLive`) to `fromBunSql(new Bun.SQL(...))` with scoped graceful shutdown, while keeping boot-time `migratePgBoss` on `pg-boss`'s built-in `pg` adapter so `setSessionStatements` continues to clear `statement_timeout = 0` on migration connections.

- **Unified Bun 1.5 workspace toolchain (#549, #550, #551)**
  - Migrated workspace package management from `pnpm` to `bun install` (`bunfig.toml` with 7-day `minimumReleaseAge`, `workspaces.catalog`, `bun.lock`, and `bun audit` in CI).
  - Migrated type-checking, linting, and formatting to `bun check --no-script`, `bun lint` (keeping Ultracite, `@interfere/landmines`, and `@shadcn/lint`), and `bun fmt`, and moved workspace Vitest/Vite/Blume scripts to run under `bun --bun` (removing `actions/setup-node` from CI).

## [0.4.0] - 2026-12-20

Final Phase 2 Core release (Paid Hosted Launch): priority `pg-boss` sending queues and bounded sliding-window fair Campaign dispatch, hosted Billing Accounts with Creem billing and Plan lifecycle, monthly send-volume metering with owner alerts, soft buffers, and `>10M` admin verification, Paid Launch GDPR legal pages, switcher and feature documentation guides, and Phase 2 security and E2E verification.

### Added

- **Priority `pg-boss` queues & fair Campaign dispatch (ADR 0027)**
  - Four priority `pg-boss` sending queues—`send-transactional` (concurrency 4), `send-automation` (concurrency 4), `send-campaign-scale` (concurrency 4), and `send-campaign` (concurrency 2)—plus a drain-only legacy `mailquilt` worker for zero-downtime upgrades from `v0.3.0`.
  - Bounded 4-batch sliding-window Campaign dispatch (`CAMPAIGN_DISPATCH_WINDOW_SIZE = 4`, tracked via `campaigns.next_dispatch_batch`) refilling one batch at a time as batches finish so one large Campaign cannot starve other Organizations, with `CampaignDispatchLaneResolver` routing `active` and `past_due` hosted Scale Plans onto `send-campaign-scale` while staying inert on self-hosted installs.

- **Hosted Billing Accounts, Creem integration & Plan lifecycle (ADR 0028)**
  - Hosted Billing Accounts (`bac_…`) behind a vendor-neutral `BillingProvider` port with a Creem Merchant of Record adapter (`POST /api/organizations/:organizationId/billing/checkout`, `POST /api/organizations/:organizationId/billing/portal`, `PUT /api/organizations/:organizationId/billing/plan`) and signed webhook handler (`POST /api/webhooks/creem`, 256 KiB payload cap, constant-time HMAC-SHA256 `creem-signature` verification, atomic `(provider, event_id)` replay deduplication in `billing_webhook_events`, `OutboundGuard`, redirect refusal, and secret redaction).
  - Full hosted Plan lifecycle for **Pro** ($39/mo, 1M sends/mo), **Scale** ($149/mo, 10M sends/mo, priority lane, optional +10M blocks), and **Agency** ($99/mo, 5 isolated Organizations, optional extra Organizations and +10M combined blocks): cardless 14-day `trialing` (10,000-send cap), instance-admin `beta` overrides, 7-day `past_due` grace period preserving sends and the Scale lane with owner email alerts, and a 30-day `read_only` export window with Day 1, Day 23, and Day 29 owner reminders before automated database and S3/R2 image purge (`maintainBillingLifecycle`).
  - Completely inert self-hosted bypass (`MAILQUILT_HOSTED=false`): zero billing database queries, license keys, or Organization limits; `GET /api/organizations/:organizationId/billing` reports `hosted: false`, billing mutations return `503 BillingNotConfigured`, and `POST /api/webhooks/creem` returns `404`.
  - Dashboard Organization Billing tab (`/settings?tab=billing`) with Plan chooser, checkout/portal/plan-change dialogs, and Instance Settings (`/instance`) Billing Accounts management for `beta` and high-volume verification controls.

- **Hosted monthly send-volume metering, alerts, soft buffers & `>10M` verification**
  - Atomic PostgreSQL send-volume metering (`billing_usage_periods`) counting accepted sends across Campaigns, Automation Send Steps, Transactional Messages, and double opt-in confirmations (excluding Provider/Campaign test sends and System Mailer account emails) over the 14-day trial window or UTC calendar months.
  - Idempotent 80% and 100% owner email alerts via the System Mailer, in-flight Campaign completion (new and scheduled Campaigns blocked at 100% with `409 PlanVolumeLimitReached`), and a 10% soft buffer (`floor(allowance × 11 / 10)`) for Transactional Messages, active Automation Send Steps, and double opt-in confirmations, enforced independently per Agency Organization (1M/mo) and combined pool.
  - One-time `>10M/month` admin verification gate (`409 HighVolumeVerificationRequired`) with owner request flow (`POST /api/organizations/:organizationId/billing/high-volume-verification-request`) and instance-admin approval (`PUT /api/instance/billing-accounts/:billingAccountId/high-volume-verification`).
  - Dashboard Monthly Sends section with a dashed-slot usage meter (`.mq-usage-meter`, extending `.mq-meter`) and soft-buffer zone, Agency per-Organization usage breakdown table scoped to the caller's Organizations, and a 4-level global billing banner stack (`read_only`, `past_due`, `usage_100`, dismissible `usage_80`).

- **Paid Launch legal pages, documentation & Phase 2 verification**
  - Cookieless GDPR legal pages (`/legal/dpa` Data Processing Agreement and `/legal/subprocessors` public Subprocessor list) on hosted public pages (`PUBLIC_PAGES_URL`) and mirrored in `apps/docs`.
  - Migration guides for Mailchimp, Kit, Substack, Sendy, and listmonk, plus feature guides for Segments & Tags, Events & Incoming Webhooks, Transactional Messages, Core Automations, Tracking Domains & Caddy TLS, and Cloud Billing & Plans.
  - OpenAPI 3.1 contract and interactive docs expanded to **163 operations** (`GET /api/openapi.json`), accompanied by the documented Phase 2 OWASP ASVS Level 2 security delta in `docs/security.md`, expanded cross-Organization isolation coverage, and an extended Playwright Docker + Mailpit E2E smoke test proving the full Phase 2 switcher import, Segment, Automation, click-tracking, and Transactional Message exit criteria.

### Fixed

- Materialized bounded streaming upload bodies to `Uint8Array` (without `duplex`) in the dashboard HTTP client so Chromium over HTTP/1.1, Safari, and Firefox complete CSV/ZIP and image uploads reliably instead of failing with `ERR_ALPN_NEGOTIATION_FAILED`.
- Cached immutable list-only target IDs during `CampaignsLive.claim` for active sending Campaigns (preserving live Segment reloads for Segment-targeted Campaigns) to remove two redundant database round-trips per recipient.
- Blocked unbilled add-ons during Creem checkout creation so extra Organizations and extra 10M volume blocks are added only through active subscription updates after checkout.

## [0.3.0] - 2026-12-19

Second Phase 2 Core release: per-link click reporting, guided Tracking Domain CNAME verification and Caddy on-demand TLS support, Contact Events API and Segment event predicates, Incoming Webhooks with HMAC presets and visual JSON-path mapping, Transactional Messages API, and Core Automations with a visual flowchart builder and Run reporting.

### Added

- **Per-link click reporting & guided Tracking Domains**
  - Per-link click reporting recording clicked URLs on `delivery_events`, permanent `campaign_link_clicks` (unique and total clicks) and recipient-link dedupe tables, a `links` breakdown ordered by unique clicks on the Campaign report API, and a per-link click ledger on the Campaign report page.
  - Guided Tracking Domain CNAME verification against `TRACKING_CNAME_TARGET` (`POST /api/organizations/:organizationId/tracking-domain/verify`), atomic verification reset on hostname change or removal, 1-click ephemeral Cloudflare DNS CNAME publishing, verified-domain enforcement on hosted click/open tracking, secret-gated `GET /api/internal/tls-allow` endpoint for Caddy `on_demand_tls`, and inline Tracking Domain status and DNS setup UI in Organization Settings.

- **Events API & Segment event predicates**
  - Contact Events API (`evt_…`, `POST /api/organizations/:organizationId/events`, `GET /api/organizations/:organizationId/contacts/:contactId/events`) supporting lookup by `contactId` or `email` (auto-creating unknown Contacts with zero List Subscriptions), optional 24-hour per-Organization `idempotencyKey`, bounded shallow JSON properties (up to 32 keys, 4 KiB UTF-8) stored in monthly-partitioned `contact_events` (`EVENT_RETENTION_MONTHS`), retained events in Contact GDPR JSON exports, and `events:read` / `events:write` scopes.
  - Segment `event` predicates (`has occurred` / `has not occurred`, optional `withinDays` window `1–3650`, and optional property equality filter) compiled into live parameterized Segment SQL and editable in the Segment rule builder.

- **Incoming Webhooks**
  - Organization-scoped Incoming Webhooks (`whk_…`) with HMAC-SHA256 verification presets (**Typeform**, **Tally**, **Cal.com**, **Calendly**, and **Custom**), shared-secret header fallback, replay protection, secret rotation, 24-hour 5-payload sample capture (`whs_…`), and visual JSON-path mapping to Contact upserts, Lists, Tags, typed custom fields, or Events with no custom code.

- **Transactional Messages API (ADR 0025)**
  - Single-recipient Transactional Messages API (`trx_…`, `POST /api/organizations/:organizationId/transactional/send` → `202 Accepted`, `GET /api/organizations/:organizationId/transactional/:messageId`) delivering over the priority `send-transactional` queue with synchronous validation, optional 24-hour `Idempotency-Key`, 15-minute cached Sending Domain DNS checks, dedicated `defaultForTransactional` Provider Connection routing, bounce/complaint-only Suppression checks (bypassing marketing Opt-outs), SES bounce/complaint feedback matching, and `transactional:send` / `transactional:read` scopes.

- **Core Automations engine & visual flowchart builder (ADR 0026)**
  - Acyclic DAG Automations (`aut_…`) with immutable published versions (`auv_…`), Postgres and `pg-boss` execution runtime (`automation_runs` `aur_…`, `automation_run_steps`, `automation_deliveries`, `automation_step_counts`), `draft` / `active` / `paused` / `archived` states (pausing halts both new Triggers and waiting Runs), `409 ListInUse` List deletion guards for active Automations, and `automations:read` / `automations:write` scopes.
  - Triggers for joined List, Tag added or removed, custom field changed, Contact Event, link clicked (any or chosen URL), and email opened (with machine-open warnings and an optional "exclude likely automatic opens" filter), configurable re-entry (`once`, `when_not_active`, `always` capped at 10 active concurrent Runs), and a 5-hop cross-Automation loop guard.
  - Steps for **Send email** (owning its content copy, checking consent/Suppressions at send time, attaching `List-Unsubscribe` headers and the postal-address footer, and deduplicating per `(run_id, step_id)`), **Wait** (duration or until date/time via `pg-boss` `startAfter`), **Branch on condition** (clicked, opened, has Tag, custom field), **Add/Remove Tag**, **Update custom field**, and **Exit**.
  - Dashboard Automations index (`/automations`), vertical flowchart visual builder (`/automations/:automationId`) with step inspector, Send-step template picker and sandboxed previews, versioned draft publish/discard controls, per-step counts (`entered`, `waiting`, `sent`, `exited`), and Runs reporting with step-by-step history.

- **Public API**
  - OpenAPI 3.1 contract and interactive docs expanded to **155 operations** (`GET /api/openapi.json`).

## [0.2.0] - 2026-12-19

First Phase 2 Core release: full Contact and List management, append-only consent audit trails and GDPR JSON exports, Tags, live-SQL Segments, platform file-export importers, built-in and optional BYO ZeroBounce address checks, Sample-first sending, automatic Campaign pause guardrails, and Campaign duplication.

### Added

- **Contact & List management, consent logs & GDPR export**
  - Dedicated Contact detail page (`/contacts/:contactId`) with case-insensitive email editing (409 conflict checks while preserving Subscriptions, Tags, and Opt-outs), manual List Subscription add/unsubscribe actions (never overriding `unsubscribed` or Opt-outs), and Contact deletion that preserves a non-removable `unsubscribed` Suppression and anonymizes `campaign_recipients.email` while keeping `campaign_totals` and ID-only `delivery_events` intact.
  - Dedicated List detail page (`/lists/:listId`) with rename, subscriber counts, member listing, table row action menus on Contacts and Lists, and hard List deletion guarded by `409 ListInUse` when referenced by active (`scheduled`, `sending`, or `paused`) Campaigns or Segments.
  - Append-only `contact_consent_events` audit log recorded transactionally across dashboard actions, imports, signup forms, double opt-in confirmations, unsubscribes, preference centers, and the Public API, paired with per-Contact GDPR JSON data export (`GET /api/organizations/:organizationId/contacts/:contactId/export`).

- **Tags & live-SQL Segments**
  - Organization-scoped flat Tags (`tag_…`, case-insensitive unique, up to 500 per Organization and 50 per Contact), dedicated `/tags` management page, Contact detail tagging, bulk Contact tag attach/detach actions, and `tags:read` / `tags:write` API scopes.
  - Two-level `all`/`any` rule-based Segments (`seg_…`, up to 25 predicates) compiled to a single parameterized live SQL query with zero materialized cache, supporting email, typed custom fields, Tags, List Subscriptions, Opt-outs, `address_flags`, and engagement summaries, plus `segments:read` / `segments:write` scopes.
  - Segment-targeted Campaigns supporting up to 10 target Segments and 10 excluded Segments alongside 20 included/excluded Lists (with Unsubscribe on Segment-only Campaigns recording an Opt-out).

- **Platform importers & address hygiene**
  - Platform file-export importers on top of the staged import pipeline for **Mailchimp** (multi-CSV audience ZIP and individual CSV exports), **Kit**, **Substack**, **Sendy**, and **listmonk** alongside standard CSV, preserving Subscription statuses, Tags, typed custom fields, Opt-outs, and Suppressions.
  - Built-in Organization-configurable address checks (`Block`, `Flag`, or `Off`) across signup forms, imports, and the API: syntax enforcement, signup typo suggestions, RFC 7505 null-MX / RFC 5321 mail-server checks (cached per import batch, zero port-25 probing), bundled throwaway-domain detection, and role-address flagging stored in `contacts.address_flags`.
  - Optional customer-owned **ZeroBounce** address verification Integration (`int_…`, AES-256-GCM encrypted write-only key, outbound SSRF guard, 90-day result reuse cache on Contacts, pre-import credit estimate in Step 2 of the import wizard, non-blocking background verification on signup forms, and `vendor-invalid` / `vendor-catch-all` / `vendor-unknown` Segment predicates).

- **Sending safety nets & Campaign workflows**
  - **Duplicate a Campaign** (`POST /api/organizations/:organizationId/campaigns/:campaignId/duplicate`) cloning subject, content, sender settings, and List/Segment targets into a clean draft with reset schedule and delivery counts.
  - **Sample-first sending** for feedback-capable Providers (defaulting ON for newly imported Lists): sends a 5% sample (clamped 100–1,000, skipped under 200 recipients) and evaluates bounce/complaint rates 30 minutes later before dispatching the remaining 95%.
  - **Automatic Campaign pause** past 100 sends when complaint rate reaches ≥ 0.2% or hard-bounce rate reaches ≥ 5%, recording `pause_reason` / `pause_detail`, alerting Organization owners via the System Mailer, and allowing manual resume or cancellation.

- **Dashboard performance & Public API**
  - Windowed virtualization (`@tanstack/react-virtual`) across large and unpaginated dashboard tables and searchable pickers (Contacts, Lists, Tags, Custom Fields, Imports, Segments, and Campaign targeting).
  - OpenAPI 3.1 contract and interactive docs expanded to **129 operations** (`GET /api/openapi.json`).

## [0.1.0] - 2026-12-18

First open-source release (Phase 1 MVP): self-host Mailquilt on Docker and PostgreSQL and send real, verified Campaigns through your own sending Provider.

### Added

- **Deployment & operations**
  - Single non-root multi-arch (`linux/amd64`, `linux/arm64`) Alpine Docker image (`ghcr.io/mailquilt/mailquilt`) bundled with the API, dashboard SPA, public pages, and `pg-boss` background workers—no Redis or separate worker container required.
  - Ready-to-run [compose.yaml](compose.yaml) and Coolify stack [compose.coolify.yaml](compose.coolify.yaml) backed by PostgreSQL 18.
  - Automatic expand-then-contract boot migrations behind a PostgreSQL advisory lock, `/health` endpoint, graceful 45-second shutdown, structured JSON logs, optional OpenTelemetry OTLP/HTTP trace and log export, optional S3-compatible object storage (`S3_*`), GitHub release update check (`DISABLE_UPDATE_CHECK=true` to disable), and anonymous server-side usage telemetry (`DISABLE_TELEMETRY=true`, `DO_NOT_TRACK=1`, or Instance Settings toggle to disable; see [docs/telemetry.md](docs/telemetry.md)).
  - Keyless Cosign image signatures, signed per-architecture SPDX SBOM attestations, and `SHA256SUMS` verification bundles on GitHub Releases.

- **Accounts, Organizations & security**
  - One-time first-run setup creating the Instance admin account, invite-only sign-up by default, Instance Settings, and an instance-level System Mailer supporting SMTP, Amazon SES, or Cloudflare Email.
  - Better Auth behind a strict endpoint allow list with email/password (including Have I Been Pwned k-anonymity breach checks and email verification), magic links, password reset, optional Google and GitHub OAuth, session management, and optional TOTP two-factor sign-in with encrypted backup codes.
  - Multi-Organization tenant isolation with `owner`, `admin`, and `member` roles, signed 7-day email invitations (including one-step new-account acceptance and in-app pending invites), 10-minute re-confirmation with owner email alerts on sensitive actions, a 90-day security event log, and hosted mode (`MAILQUILT_HOSTED=true`) with Organization suspension, Turnstile, and separate cookieless public-pages origin (`PUBLIC_PAGES_URL`).
  - Shared PostgreSQL-backed rate limiting across auth, dashboard, public forms, and API keys; AES-256-GCM row-bound credential encryption (`ENCRYPTION_KEYS`) with key rotation; HKDF-derived HMAC-SHA-256 signed links; and DNS-verified outbound SSRF protection.

- **Audience (Contacts, Lists & Suppressions)**
  - Contacts with unique case-insensitive email addresses, up to 100 typed custom fields (`text`, `number`, `date`, `boolean`), substring email search, and typed field filtering.
  - Two-step streaming CSV import (up to 10 MiB, 100 columns, 100,000 rows) with column mapping, deduplication, and skipped-row reports, plus formula-injection-escaped CSV export.
  - Lists and Subscriptions with optional per-List double opt-in and editable confirmation emails, server-rendered hosted signup pages (`/subscribe/:slug`) and embeddable forms (Cloudflare Turnstile or honeypot), Contact Opt-outs, and Organization-wide Suppressions (manual, CSV, hard bounce, 3 soft bounces within 7 days, and spam complaints).

- **Content & Templates**
  - Visual drag-and-drop Template editor (`@mailquilt/editor@1.0.0`), browser-compiled MJML editor, and raw HTML editor with Liquid merge tags (HTML-escaped in HTML bodies), automatic plain-text generation, S3-backed image uploads (PNG/JPEG/GIF/WebP magic-byte checked, SVG blocked), sandboxed desktop/mobile/dark-mode previews, and test sends.

- **Sending, Providers & deliverability**
  - **Amazon SES** Provider Connections with 1-click least-privilege AWS CloudFormation templates (`infra/cloudformation/`), live identity/quota discovery, automatic `MaxSendRate` throttling, and signed Amazon SNS bounce/complaint webhooks.
  - **SMTP** Provider Connections with presets (Postmark, Mailgun, Resend, Brevo, SendGrid, Microsoft 365) and custom relays (`tls`, `starttls`, `none`), plus **Cloudflare Email (beta)**.
  - Sending Domain live DNS verification for DKIM, DMARC, SPF, and custom return paths (blocking sends on failing DKIM or missing DMARC), BIND zone export, and 1-click ephemeral Cloudflare DNS publishing.
  - Multi-List Campaigns with excluded Lists, deduplicated recipient snapshots, IANA time-zone scheduling, pause/resume/cancel, per-connection PostgreSQL rate throttling, required physical postal-address footers, RFC 8058 one-click `List-Unsubscribe` / `List-Unsubscribe-Post` headers, and server-rendered unsubscribe and preference-center pages.

- **Analytics, Public API & docs**
  - Campaign reports with sent, delivered, opens (flagged for Apple Mail Privacy Protection inflation), clicks, hard/soft bounces, complaints, and unsubscribes, backed by monthly partitioned `delivery_events` (`EVENT_RETENTION_MONTHS`, default 13 months) and permanent aggregate totals.
  - Generated OpenAPI 3.1 HTTP API (`GET /api/openapi.json`, 100 operations) with scoped SHA-256 hashed `mq_…` API keys, TypeID identifiers, and cursor pagination.
  - Documentation and marketing site (`apps/docs`) covering Docker Compose, Coolify, Amazon SES, SMTP, Cloudflare Email, Sending Domain DNS, consent/suppressions, and interactive OpenAPI reference.
