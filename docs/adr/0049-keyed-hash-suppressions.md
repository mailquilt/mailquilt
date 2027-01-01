# GDPR-erased suppressions are retained as per-Organization keyed HMAC-SHA256 hashes

When an Organization deletes a Contact under GDPR Article 17 (right to erasure), Mailquilt must erase the Contact's plaintext email address while continuing to block future sends, CSV imports, API upserts, and public signup forms from reaching that address if it was opted out, unsubscribed, complained, or bounced (GDPR Article 17(3)(b) / ePrivacy suppression duty).

Previously, deleting an opted-out Contact kept a plaintext email address in `suppressions` (`reason = 'unsubscribed'`). That satisfied send blocking, but retained personal data in plaintext after erasure.

We now retain GDPR-erased Suppressions using a **per-Organization random 32-byte key** (`suppression_hash_key`) sealed at rest with AES-256-GCM under `CredentialCipher` (ADR 0009), bound to its row via additional authenticated data `organizations_suppression_hash_key:<organizationId>`. Normalized email addresses (`email.trim().toLowerCase()`) are digested with HMAC-SHA256 using the unsealed 32-byte key and stored as 64-character lowercase hex in `suppressions.email_hash` (with `suppressions.email = NULL`).

- `organizations.suppression_hash_key_ciphertext` and `organizations.suppression_hash_key_version` are nullable paired columns (`CHECK ((ciphertext IS NULL) = (version IS NULL))`), lazily provisioned on first use via an atomic conditional `UPDATE ... WHERE suppression_hash_key_ciphertext IS NULL` so concurrent writers always agree on one key per Organization.
- `suppressions.email` is nullable, guarded by `CHECK (email IS NOT NULL OR email_hash IS NOT NULL)` and `CHECK (email_hash IS NULL OR email_hash ~ '^[0-9a-f]{64}$')`, with a partial unique index `UNIQUE (organization_id, email_hash) WHERE email_hash IS NOT NULL`.
- `contacts.email_hash` stores the same HMAC-SHA256 digest (indexed on `(organization_id, email_hash) WHERE email_hash IS NOT NULL`) and is populated on Contact creation, email update, import, identify, incoming webhook, and signup-form writes. SQL joins and `NOT EXISTS` suppression checks match `lower(s.email) = lower(c.email) OR (s.email_hash IS NOT NULL AND c.email_hash IS NOT NULL AND s.email_hash = c.email_hash)` with zero runtime cryptography inside Postgres.
- Explicit-email checks (CSV import, Transactional sends, signup forms, incoming webhooks) compute HMAC-SHA256 digests in the application layer using the Organization's key so both plaintext and keyed-hash Suppressions block identically.
- On GDPR Contact deletion (`ContactsLive.remove`):
  - Existing `suppressions` rows matching the Contact's email or hash are consolidated into one row with `email = NULL`, `email_hash = <hmac>`, keeping the highest-ranked reason (upgrading `manual` to `unsubscribed` if the Contact had an Opt-out or any unsubscribed Subscription).
  - If no `suppressions` row existed and the Contact had an Opt-out or any unsubscribed Subscription, a new row is inserted with `email = NULL`, `email_hash = <hmac>`, `reason = 'unsubscribed'`.
  - `campaign_recipients.email` and matching `contact_import_skipped_rows.email` are nulled; `confirmation_deliveries` and `automation_deliveries` cascade on Contact deletion. `transactional_messages` is left unchanged (ADR 0025, ADR 0037).
- Erased keyed-hash rows (`email IS NULL`) are permanently non-removable via `DELETE /suppressions/:id` (returning `409 SuppressionNotRemovable`), regardless of reason.
- API responses and the dashboard never expose the raw key or the full 64-character hex digest. Erased rows return `email: null`, `erased: true`, and a non-reversible truncated display prefix (`hmac:<first 6 hex>…<last 4 hex>`). CSV exports emit `[erased:hmac:<first 6 hex>…<last 4 hex>]` (or `[erased]` when absent).

## Considered Options

- **Unsalted SHA-256 of the email address:** trivial to reverse via rainbow tables or dictionary attacks across the small space of real email addresses; unsuitable for GDPR erasure.
- **HMAC-SHA256 key derived directly from `ENCRYPTION_KEYS` via HKDF (as in ADR 0016):** rotating `ENCRYPTION_KEYS` would change the derived HMAC key and immediately orphan every erased-contact hash, breaking suppression matching after key rotation (or requiring plaintext emails to recompute hashes — which no longer exist).
- **Keeping plaintext emails in `suppressions`:** blocks sends, but leaves erased personal data readable in database rows, backups, and API responses.
- **Postgres `pgcrypto` HMAC inside queries:** sends the unsealed key into SQL queries and risks leaking it in Postgres logs or slow-query traces (rejected for the same reason as ADR 0009).

## Consequences

- **Key-rotation stability:** rotating `ENCRYPTION_KEYS` (stopping any `v1`-only replicas on multi-replica installs before booting with `2:<NEW>,1:<OLD>`, so no running replica lacks key `2`) automatically re-wraps `organizations.suppression_hash_key_ciphertext` (alongside every other `ENCRYPTION_KEYS`-sealed column via `resealEncryptionKeysOnBoot`) under the new key version using `CredentialCipher.open` followed by `CredentialCipher.seal` (ADR 0009). The underlying 32-byte HMAC key never changes, so erased-contact digests remain permanently matchable across rotations and old key versions can be retired cleanly once startup re-sealing completes.
- **Crypto-shredding on Organization deletion:** deleting an Organization deletes its sealed `suppression_hash_key` alongside its `suppressions` rows, leaving zero linkable digests.
- **Upgrade requirement (`v0.12.0` -> `v0.13.0`):** stop all `v0.12.0` replicas before running the `v0.13.0` migration rather than running a mixed-version `v0.12.0`/`v0.13.0` rolling deploy. Because `v0.13.0` drops `NOT NULL` on `suppressions.email` and writes `email = NULL` on GDPR-erased rows, a draining `v0.12.0` replica reading `suppressions` would reject `NULL` emails. Legacy plaintext rows (`email_hash IS NULL`) continue matching by `lower(email)` after upgrade and receive `email_hash` on upsert.
- **Downstream provider suppression sync:** syncing erased suppressions to BYO Email Providers is tracked separately and out of scope for this ADR.
