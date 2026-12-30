# ADR 0048: Revocable Purpose-Bound Public Share Tokens, Zero-Seat Client Proofing, and Signed Live Campaign Reports

- **Status:** Accepted
- **Date:** 2026-12-31
- **Issue:** #854 (W3-A3: Zero-seat Client Proofing links & signed live Campaign report links)

## Context

Agencies and internal marketing teams need two passwordless, zero-seat sharing workflows:

1. **Client Proofing links** for draft Campaigns and draft Templates so external stakeholders can inspect numbered draft versions, leave email-level or block-anchored review comments, and record an immutable timestamped sign-off without needing a Mailquilt account or paid seat.
2. **Signed Live Campaign Report links** so teams can share a Campaign's live aggregate performance metrics (delivered, Verified Human CTR vs. raw CTR, bounces, complaints, unsubscribes, per-link clicks, and mailbox-provider breakdown) with zero Contact PII.

Stateless signed tokens alone (ADR 0016) cannot be revoked immediately before key rotation. At the same time, public share links must still bind their cryptographic purpose, Organization, target record, and generation so tokens cannot be forged, replayed across purposes, or swapped across Organizations or Campaigns.

## Decision

### 1. Revocable Purpose-Bound Signed Tokens

- Add two dedicated HKDF-SHA-256 token purposes to `SignedTokens` (`packages/core/src/security/signed-tokens.ts`, ADR 0016), expanding the exhaustive cross-purpose refusal matrix from `19×19` to `21×21`:
  - `"client-proofing"` — payload `${organizationId}.${shareLinkId}.${targetKind}.${targetId}.${tokenGeneration}`
  - `"campaign-live-report"` — payload `${organizationId}.${shareLinkId}.${campaignId}.${tokenGeneration}`
- Back every issued share link with a row in `public_share_links` (`shl_…`), storing `organization_id`, `kind` (`'proofing' | 'live_report'`), `target_kind` (`'campaign' | 'template'`), `target_id`, `token_generation`, optional `expires_at`, `created_by_user_id`, `revoked_at`, and `revoked_by_user_id`, with a partial unique index enforcing at most one active (`revoked_at IS NULL`) link per `(organization_id, kind, target_kind, target_id)`.
- Verification performs two steps in fail-closed order:
  1. Cryptographic HMAC-SHA-256 verification under the dedicated HKDF purpose key (`InvalidToken` -> `404`).
  2. Database lookup confirming the `public_share_links` row exists, matches `(organization_id, kind, target_kind, target_id, token_generation)`, belongs to a non-suspended Organization, and has `revoked_at IS NULL` and `(expires_at IS NULL OR expires_at > now())` (plus `status = 'draft'` for Campaign proofing links). Revoked, expired, or non-draft Campaign proofing rows immediately return `410 Gone` with a calm zero-leakage page; missing, mismatched, forged, or suspended-Organization tokens return `404 Not Found` with the same zero-leakage page.
- Revoking a link sets `revoked_at = now()` and `revoked_by_user_id`. Re-enabling sharing creates a new `shl_…` row (leaving historical revoked rows dead forever) while preserving all proofing versions, comments, and approval history.

### 2. Numbered Proofing Versions, Canvas Comments, and Auto-Invalidating Approvals

- `proofing_versions` (`pfv_…`) records numbered snapshots (`1, 2, 3, …`) of a Campaign or Template draft (`content_sha256`, `subject`, `preheader`, `html`, and `block_anchors_json`).
- `proofing_comments` (`pfc_…`) stores email-level (`target_type = 'email'`, `block_id IS NULL`) and element-anchored (`target_type IN ('row', 'block')`, `block_id IS NOT NULL`) threads and replies (`parent_comment_id`), shared seamlessly between the cookieless proofing page (`author_kind = 'client'`) and `<mailquilt-editor>`'s native canvas comments (`author_kind = 'team'`).
- `proofing_approvals` (`pfa_…`) stores immutable timestamped sign-off records (`version_id`, `content_sha256`, `approver_name`, optional `approver_email`, optional `note`, `approved_at`) with a partial unique index ensuring at most one active (`invalidated_at IS NULL`) approval per `(organization_id, target_kind, target_id)`.
- **Automatic invalidation on edit:** Any material edit to an approved Campaign or Template draft (via `updateCampaign`, `updateTemplate`, `rollbackTemplateVersion`, `syncVisualContentBlock`, or MCP draft-update tools which route through `updateCampaign`/`updateTemplate`) marks the active approval `invalidated_at = now()`, `invalidated_reason = 'edited' | 'content_block_synced' | 'rolled_back'` and records a new proofing version snapshot whenever proofing history or an active proofing link exists so a fresh sign-off is required on the new version.

### 3. Cookieless Public Routes & Aggregate-Only Live Reports

- Serve `/proof/:token` (`GET`), `/proof/:token/comments` (`POST`), `/proof/:token/approve` (`POST`), and `/report/:token` (`GET`) as cookieless public pages on `PUBLIC_PAGES_URL` (`PUBLIC_PAGES_ONLY_PREFIXES`, `TOKEN_PUBLIC_PREFIXES`, `NON_DASHBOARD_PREFIXES`):
  - Zero auth cookies read or set.
  - `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and strict CSP.
  - Per-IP rate limiting on public reads (`120/min`) and public mutations (`20/min` on comments/replies and approvals).
  - Sandboxed `<iframe sandbox="" srcdoc="...">` preview of sanitized email HTML (zero script execution, light `#ffffff` inbox canvas in both light and dark modes, stripped merge-tag/tracking/unsubscribe tokens).
  - Live Campaign reports query strictly aggregate counts (`campaigns`, `campaign_totals`, `campaign_link_clicks`, ISP breakdown) and never query `contacts` or per-recipient emails.

## Consequences

- Agencies can collect zero-seat client feedback and auditable sign-off and share live Campaign reports without risking cross-tenant leakage or stale approvals after last-minute edits.
- Every Organization share-link and comment management endpoint enforces `asMemberOf` / `asWritableMemberOf` (`BillingAccountReadOnly`), API-key scopes, and cross-Organization isolation in `ENDPOINT_MATRIX`.
- Proofing and live-report page-specific layout styles are emitted inline only on `/proof/*` and `/report/*` responses, preserving the `public-pages.css <= 32 KiB` raw size budget for all existing public pages.
