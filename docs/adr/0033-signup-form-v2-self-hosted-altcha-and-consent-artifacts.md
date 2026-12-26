# Signup Form v2, self-hosted ALTCHA proof-of-work, and immutable consent artifacts

Hosted signup pages (`/subscribe/:slug`) and embeddable forms collect Organization-defined Contact custom fields, optional multi-list opt-in checkboxes, bounded UTM attribution, optional HTTPS post-signup redirects, and explicit consent wording, while offering a self-hosted zero-cookie ALTCHA proof-of-work challenge and linking every public signup and double opt-in confirmation to a content-addressed SHA-256 `consent_artifacts` snapshot included in per-Contact GDPR exports.

## Immutable SHA-256 `consent_artifacts` registry

Proving lawful consent under GDPR Art. 7(1), Germany's UWG / BGH I ZR 164/09 (ad-free double opt-in confirmation email), and India's DPDPA Rule 3 (itemized notice of collected personal data) requires showing the exact wording, collected fields, and confirmation email a person saw at the moment they consented—not whatever the List's signup form or confirmation email was later edited to say.

We record immutable, content-addressed snapshots in `consent_artifacts` (`art_…` TypeID per [ADR 0006](0006-ids-follow-the-typeid-format.md)):

1. **Canonical JSON + SHA-256 deduplication per Organization.** Each snapshot serializes a versioned payload (`version: 1`, `kind: "signup_form" | "double_opt_in"`, `listId`, `listName`, `locale`, exact `consentText`, itemized `collectedFields` starting with `email` plus configured custom fields, optional `additionalLists`, the active localized ad-free `confirmationEmail` copy when double opt-in applies, and the Organization's `legalFooter`) with recursively sorted object keys and UTF-8 encoding, then hashes it with SHA-256 (`64` lowercase hex characters). `consent_artifacts` enforces `UNIQUE (organization_id, sha256)` so repeated signups against an unchanged form reuse the same immutable row instead of duplicating JSONB per subscriber.
2. **Referential immutability via `ON DELETE RESTRICT`.** `contact_consent_events` carries a nullable composite foreign key `(organization_id, consent_artifact_id) REFERENCES consent_artifacts (organization_id, id) ON DELETE RESTRICT`, preventing accidental deletion of referenced consent proof while Organization deletion drains `contact_consent_events` before `consent_artifacts`.
3. **UTM attribution stays on `contact_consent_events`.** Bounded attribution metadata (`utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `referrer`) varies per submission and lives on `contact_consent_events.utm`, keeping `consent_artifacts` strictly content-addressed to the form and email notice.
4. **Included in per-Contact GDPR exports.** `GET /api/organizations/:organizationId/contacts/:contactId/export` resolves every distinct `consent_artifacts` row referenced by the Contact's `consentEvents` into `consentArtifacts`, alongside `consentArtifactId` and `utm` on each `ConsentEvent`.

## Self-hosted zero-cookie ALTCHA proof-of-work challenge

Many EU/DACH and privacy-focused senders cannot load third-party US CAPTCHA scripts (Cloudflare Turnstile, hCaptcha, reCAPTCHA) on public signup pages without consent banners or subprocessor disclosures. Mailquilt therefore ships a first-class, self-hosted ALTCHA v1-compatible proof-of-work option (`spamProtection: "altcha"`) alongside the existing honeypot and optional hosted Turnstile:

1. **Zero external dependencies, zero third-party network requests, zero cookies.** Challenges are minted and verified server-side using SHA-256 and Mailquilt's existing `SignedTokens` HKDF-SHA-256 key derivation from `ENCRYPTION_KEYS` ([ADR 0016](0016-links-in-emails-carry-tokens-signed-with-keys-derived-from-encryption-keys.md), purpose `"altcha-challenge"`), so key rotation works automatically with no new environment variables.
2. **Short expiry + atomic single-use replay protection.** Each challenge embeds a random salt with a 5-minute expiry (`?expires=<unix-seconds>`), signs the challenge hash with `SignedTokens`, and records every verified `challenge` hash atomically in `altcha_consumed_challenges` (`INSERT ... ON CONFLICT DO NOTHING RETURNING challenge_hash`, pruned in `OperationalRetention`), preventing replay across single-node and multi-replica deployments.
3. **Strict CSP and WCAG 2.2 AA accessibility.** The lightweight solver script is served from Mailquilt at a content-hashed immutable URL (`/public-signup-altcha.<hash12>.js`) with a pure-JS chunked SHA-256 implementation so it runs under Mailquilt's strict `'self'` CSP with zero `'unsafe-inline'` and works on both HTTPS and plain-HTTP self-hosted LAN installs. The widget uses a native keyboard-operable checkbox/button control, `aria-live="polite"` status announcements, and localized strings across all 50 recipient locales in light, dark, and RTL layouts.
4. **Public challenge endpoint.** `GET /subscribe/:slug/challenge` (rate-limited per IP, `Cache-Control: no-store`, zero cookies) issues fresh challenges for published Lists with `spamProtection: "altcha"`, supporting both hosted `/subscribe/:slug` pages and cross-site HTML embeds when configured.

## Signup Form v2 validation and safety

- **Custom fields & multi-list ownership:** Configured `fields` are validated against the Organization's `contact_fields` and `additionalListIds` are validated against Lists owned by the same Organization (excluding the primary List). On submission, Contacts are upserted with submitted custom field values and subscribed to the primary List plus any checked `additionalListIds`, preserving single vs. double opt-in rules and never lifting Opt-outs or Suppressions.
- **Strict HTTPS post-signup redirects:** `redirectUrl` accepts only absolute `https://` URLs with no embedded credentials, no control characters, and a bounded length (2,048 characters), rejecting `http:`, `javascript:`, `data:`, and protocol-relative URLs both at save time and before emitting `303 See Other`.
- **Safe query pre-fill & UTM capture:** `GET /subscribe/:slug` pre-fills `email` and configured custom fields from query parameters and populates hidden UTM inputs when `captureUtm` is enabled; every pre-filled value is rendered through React's HTML escaping and disables shared public response caching when query parameters are present so one visitor's pre-filled values are never cached for another visitor.

## Considered Options

- **Store a full copy of consent wording on every `contact_consent_events` row:** simpler schema, but duplicates kilobytes of wording and confirmation email copy on every signup and loses a single content-addressed SHA-256 hash auditors can cross-check.
- **Bundle the upstream `altcha` / `altcha-lib` npm packages:** adds external runtime dependencies subject to supply-chain churn and `minimumReleaseAge`, whereas the ALTCHA v1 SHA-256 challenge/verify protocol is small enough to implement directly over Mailquilt's `SignedTokens` and Postgres replay table.
- **Allow `http://` redirect URLs:** convenient for local testing, but weakens transport integrity and opens mixed-content / downgrade risks on public lead-capture forms; requiring `https://` matches the security bar.

## Consequences

- `TokenPurpose` gains `"altcha-challenge"` (16 total purposes, verified across the 16×16 cross-purpose refusal matrix).
- `lists` gains backward-compatible Signup Form v2 columns (`signup_form_fields`, `signup_form_redirect_url`, `signup_form_additional_list_ids`, `signup_form_capture_utm`, `signup_form_spam_protection`, `signup_form_consent_text`). Existing signup forms continue working unchanged with `fields: []`, `redirectUrl: null`, `additionalListIds: []`, `captureUtm: true`, `spamProtection: "none"`, `consentText: null`.
- `consent_artifacts` and `altcha_consumed_challenges` are added via zero-downtime migrations (`L-10`). `OperationalRetention` prunes expired `altcha_consumed_challenges` rows; `consent_artifacts` rows are never pruned automatically while their Organization exists.
