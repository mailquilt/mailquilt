# Hosted billing attaches to a Billing Account rather than directly to an Organization

Mailquilt Cloud sells three flat-priced Plans (`docs/product.md`, `docs/pricing-research.md`): Pro ($39/mo, 1 Organization, 1M emails/mo), Scale ($149/mo, 1 Organization, 10M emails/mo + $150/mo per extra 10M block), and Agency ($99/mo + $15/mo per extra Organization, starting with 5 isolated Organizations sharing a 10M/mo combined send pool and 1M/mo per Organization). Meanwhile Mailquilt's tenancy model isolates every Organization completely (ADR 0007), with no parent entity above `organizations` in P1. Putting Creem billing columns directly on `organizations` would force a painful schema and billing rewrite to support Agency's multi-Organization bundle and pooled volume metering.

We introduce a `Billing Account` (`bac_…`) layer above `organizations` for hosted installs only:

1. **Hosted-only billing ownership.** `billing_accounts` (`bac_…`) holds the Merchant of Record (Creem) customer/plan identifiers, Plan tier (`pro`, `scale`, `agency`), status (`trialing`, `beta`, `active`, `past_due`, `read_only`), trial/grace/cancellation timestamps, extra-Organization and extra-10M-block quantities, and `high_volume_verified_at` (one-time admin check before purchasing blocks past 10M/mo). `organizations.billing_account_id` is nullable and unused on self-hosted installs (`MAILQUILT_HOSTED=false`), where all billing, trial, and volume checks are inert.
2. **Seamless 1:1 UX for Pro and Scale, native N:1 for Agency.** When a user creates their first Organization on hosted Pro or Scale, Mailquilt creates a 1:1 `Billing Account` automatically and renders it in the dashboard simply as Organization Billing. On Agency, one `Billing Account` owns all 5+ isolated client Organizations, manages their combined Creem checkout/upgrades, and enforces both the 1M/mo per-Organization cap and the 10M/mo (+extra blocks) combined pool without breaking strict cross-Organization tenant isolation (ADR 0007): Organizations under the same Billing Account still share zero Contacts, Templates, Credentials, or Campaigns.
3. **Merchant of Record behind a `BillingProvider` port.** All Creem API calls and signed webhook verification sit behind a `BillingProvider` port in `@repo/core` (matching `Provider` ports in ADR 0015), keeping Paddle viable as the documented fallback without changing core billing state transitions or usage metering.
4. **Predictable lifecycle and soft volume buffers.** Hosted signups start on a cardless 14-day `trialing` Plan (10,000-send cap); instance admins can mark hosted beta Organizations `beta`; payment failures enter a 7-day `past_due` grace window with sending preserved; cancelled or expired accounts enter a 30-day `read_only` export window before the daily maintenance job permanently deletes their Organizations and object-storage images. Monthly accepted sends (Campaigns, Automations, Transactional Messages, confirmations; excluding test sends) increment `billing_usage_periods`, alerting owners at 80% and 100%, finishing in-flight Campaigns while blocking new ones at 100%, and granting Transactional Messages and active Automations a 10% soft buffer so live app emails do not break abruptly.

## Considered Options

- **Store Creem plan columns directly on `organizations` and defer Agency pooling to P4:** avoids one table in `v0.4.0`, but fails the P2 Paid Launch requirement to ship Pro, Scale, and Agency together and requires migrating live paid Creem records in P4.
- **Attach billing directly to `users`:** breaks the moment an Organization transfers ownership or has multiple owners managing billing.
- **Hard-stop every send at exact 100.0% usage or silently auto-charge overages:** hard-stopping mid-Campaign leaves half a newsletter unsent and breaks password-reset emails; silent auto-charging violates Mailquilt's "no surprise overages" positioning.

## Consequences

- `GLOSSARY.md` distinguishes **Billing Account** and **Plan** from **Subscription** (which always means a Contact's List membership).
- Self-hosted Docker installs remain completely free of billing state, license keys, or volume limits (`organizations.billing_account_id` stays `null`).
- Agency Organizations remain strictly isolated at the repository level (`CurrentOrganization` in ADR 0007); only billing administration and aggregate usage metering read across Organizations belonging to the same `Billing Account`.
- P4's agency governance and `ee/` features build directly on `billing_accounts` without schema migration.
