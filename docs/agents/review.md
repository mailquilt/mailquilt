# Reviewing code

A review with an open brief always finds more, because each one looks harder than the last, and fixing everything it finds at once brings in new bugs. This page keeps every review to one question, with a bar and an end.

## Name the question first

A review answers one question. If the request doesn't say which, ask.

- **What's wrong with this change?** Review the diff and the code it touches, nothing else, using `review-receipts`. This is the review that runs on every pull request.
- **Is it ready to ship?** Run `audit-receipts` against the release bar. Report only findings at the release bar. Start with "ready" or "not ready".
- **How well is it written?** One reviewer reads the whole of a package or app as a design. Score each area out of 10, give the reason for every point lost, then the three to five changes that would raise the score most.

A broad review of the whole codebase runs only at the checkpoints in `ROADMAP.md`, or when the maintainer asks for one.

## Review each change before it merges

- Read the diff and the code it touches. For a refactor, compare what the old code did with what the new code does.
- Check each sentence the pull request adds to the docs or the API descriptions against the code, by running it or by a test.
- Check the change against `docs/agents/decisions.md` and `docs/adr/`. A change that goes against one of them says so and updates it.
- When renaming an action label or shipping a new capability, grep the repo for the old label or claim (including READMEs and routes) so sibling pages and docs stay true.
- Check response domain schemas against their input schemas and Postgres `CHECK` constraints so stored columns and API responses reuse input rules without optional keys (L-40).
- Post-`v0.7.0` audit shift-left checks (`L-1`–`L-10`):
  - **Picker naming & validation (`L-1`):** custom picker triggers compose `aria-labelledby` (label + value IDs), forward `name` and `aria-invalid`, and keep combobox `aria-controls` pointing only to a mounted listbox.
  - **Client schema decoding (`L-2`):** decode dashboard form payloads through shared `@repo/domain` schemas before calling `HttpApiClient` so trimming and validation rules match the API.
  - **Clean-draft sync (`L-3`):** reconcile clean local editor drafts (`!isDirty`) with TanStack Query background refetches through `useSyncedDraft`.
  - **Cross-Org billing cache & role errors (`L-4`):** call `invalidateAllBillingQueries` on Organization create/delete/rename or `PlanVolumeLimitReached`, and format `InsufficientRole` with the required role.
  - **ARIA ownership & layering (`L-5`):** avoid un-roled intermediate `<div>` wrappers inside `role="listbox"`, `role="rowgroup"`, and `role="menu"` widgets (use `role="presentation"` / `role="none"`), and ensure floating popovers layer above fixed bottom sheets.
  - **Import consent & magic-byte sniffing (`L-6`):** keep monotonic consent precedence (`opted_out` / `unsubscribed` > `pending` > `subscribed`) within and across import batches, preserve existing address hygiene flags, and buffer at least 4 magic bytes before sniffing ZIP signatures.
  - **Billing Account owner auth (`L-7`):** verify `billingAccount.ownerUserId === currentUser.id` (not just Organization `owner` role) on every mutating hosted Billing Account operation.
  - **Billing Account cross-Org isolation (`L-8`):** restrict cross-Organization fields (`organizationCount`, `ownerUserId`, `combinedSentCount`) and account-wide alert emails strictly to the Billing Account owner.
  - **Shutdown layer ordering (`L-9`):** layer `pg-boss` worker lifecycle above batched flushers, `AsyncSystemMailer`, and dedicated direct Postgres pools so `SIGTERM` drains in-flight jobs before teardown.
  - **Zero-downtime migration safety (`L-10`):** avoid non-concurrent hot-table index DDL, live `SET UNLOGGED` rewrites, and unbounded single-transaction backfills; scope `lock_timeout = '0'` strictly around `CONCURRENTLY` index statements.
  - **Liquid syntax detection (`L-11`):** check both `{{` and `{%` via one shared `hasLiquidSyntax` helper in `@repo/domain` (never ad-hoc `.includes("{{")`).
  - **Server-streamed CSV exports (`L-12`):** never build dashboard CSV exports by sequentially paging 50-row API endpoints under the 300/min rate limit; expose a bounded server streaming endpoint.
  - **Total MCP update mappers (`L-13`):** map every existing Campaign/Template field exhaustively (`satisfies`-checked) in MCP update helpers so new fields like `replyTo` or `text` are never silently wiped.
  - **Shared HTML5 RCDATA/RAWTEXT sanitization (`L-14`):** route archive scrubbing and template import sanitization through one shared HTML5-aware scanner in `@repo/domain/shared/html-scan.ts` without fixed-length tag-slice fallbacks.
  - **Bounded streaming MIME splitting (`L-15`):** enforce `MAX_MIME_PARTS` while scanning multipart boundaries instead of allocating all parts first.
  - **Recipient-scoped transactional feedback (`L-16`):** store and query transactional bounces/complaints per `(message_id, recipient_email)` rather than message-level columns keyed only by `to_email`.
  - **Public-route rate limits & changed-only webhooks (`L-17`):** rate-limit every unauthenticated token endpoint and emit Outbound Webhooks only when the underlying DB mutation actually changed state.
  - **PgBouncer direct-URL contract (`L-18`):** fail fast or use transaction-scoped locks/timeouts when `DATABASE_PREPARE=false` without `DATABASE_DIRECT_URL`, keeping runtime behavior and troubleshooting docs aligned.
  - **CI filter & Turbo input parity (`L-19`):** keep `.github/workflows/ci.yml` change filters and `turbo.json` task `inputs` aligned with every cross-package file read by parity tests (`skills/**`, `infra/paas/**`, `capture-built.mjs`, `docs/telemetry.md`, `README.md`, `ROADMAP.md`).
  - **Multilingual variant parity (`L-20`):** iterate all `localeVariants` with each variant's own `locale` (via one shared domain collector) across preflight, preview, clip meter, format switch, MCP, and CLI pull/push (`satisfies`-checked total mappers).
  - **Locked-region completeness (`L-21`):** enforce `validateLockedRegions` + server-side re-render across all visual-document write paths (Templates, Campaigns including all A/B variants, Content Blocks update/sync) and guard visibility/layout/plainText overrides (`condition`, `loop`, `showOn`, `customType`, column widths/order, `settings.plainText`).
  - **Ownership transfer privilege hygiene (`L-22`):** atomically demote all non-target pre-transfer owners and revoke all pending invitations inside `OrganizationTransfersLive.accept`, and protect `billing_accounts.owner_user_id` from removal/demotion in `MembersLive`.
  - **Transactional proofing invariants (`L-23`):** run draft writes, proofing version snapshots, and approval invalidation inside a single Postgres transaction, hash all envelope/content fields shown on `/proof/:token` (`from`, `replyTo`, `utmConfig`, `name`, `requiredVariables`), and strip query strings/tokens from public live-report URLs.
  - **Bounce webhook & SES multi-connection parity (`L-24`):** route sync SMTP bounces and IMAP bounce polling through the same outbound-webhook emitter as provider webhooks, and never claim bare `(organization_id, message_id)` in `sns_messages` before matching connection tenant/region.
  - **Read-only revocation symmetry (`L-25`):** keep link/key/archive revocation and disable endpoints accessible under hosted `BillingAccountReadOnly`, and fail closed on unauthenticated public mutations/surfaces when read-only.
  - **Cross-org navigation & FK safety (`L-26`):** route cross-org open actions (`CloneToOrganizationDialog`) through `requestLeaveWithUnsavedChanges`, and acquire `FOR KEY SHARE` on parent `contacts` rows before background child-table inserts.
  - **Exhaustive recipient projections & tracking privacy (`L-27`):** use `satisfies`-checked total mappers when projecting `QueuedRecipient` to `DeliverableRecipient` so per-contact tracking overrides (`openPixelAllowed`, `clickProfilingAllowed`) are never stripped, and keep tracking consent monotonic (`false` never overwritten by CSV imports).
  - **Public-route, proxy & scrubber registry (`L-28`):** derive `isSharedPublicStaticPath`, Vite dev proxies, `log-scrub.ts` URL/secret redaction patterns, and `public-archive.ts` recipient-path stripping from one shared registry tested against every mounted public route and `TokenPurpose`.
  - **Cross-org 2FA & owner-survival invariants (`L-29`):** enforce `requireTwoFactor` on target and sibling Organizations across cross-org clone and hosted Billing Account endpoints, and assert at least one remaining owner has enrolled 2FA before enabling `requireTwoFactor`, transferring ownership, or removing/demoting an owner.
  - **Double opt-in mutation deferral & CASL expiry guards (`L-30`):** defer all org-wide Contact mutations (tracking opt-in, `locale`, custom fields, `field_changed` triggers) on unauthenticated double opt-in `/subscribe/:slug` submissions until `/confirm`, never upgrade expired CASL implied consent on unauthenticated single opt-in or blank CSV cells, and never emit `list_joined` triggers when `consentExpiresAt <= now()`.
  - **Canonical parent-before-child lock ordering (`L-31`):** lock parent `contacts` and `lists` rows (`FOR KEY SHARE`) before updating `subscriptions` or inserting `contact_consent_events` across all mutation and retention paths (`confirmations`, `reconfirmations`, `preferences`, `unsubscribes`, `signup-forms`, `retention`) to prevent AB-BA `40P01` deadlocks with `ContactsLive.remove`/`ListsLive.remove`.
  - **Post-sleep send-slot re-validation & feedback parity (`L-32`):** abort on `takeSendSlot === Option.none()` and re-check opt-out, suppression, subscription, suspension, and billing read-only after sleeping for a rate-limit slot; persist `confirmation_deliveries` and catch `SendBounced` on re-confirmation sends; route all suppression-producing paths (sync SMTP, IMAP, imports, re-confirmations, preference center) through one shared outbound-webhook + downstream provider suppression sync dispatcher.
  - **Keyed-hash suppression correlation & rotation (`L-33`):** hash or store `email_hash` on snapshotted `campaign_recipients` so mid-send email changes and GDPR contact deletions still match erased suppressions and delayed provider bounces/complaints, query `Suppressions.reasonByEmail` (never plaintext `listSuppressions`) for exact checks, and register every `ENCRYPTION_KEYS`-sealed column in an in-place key-rotation re-seal job before advertising key retirement.
  - **Pre-signature IP rate limiting (`L-34`):** on unauthenticated HMAC webhooks (`/consent/withdrawals`), rate-limit by client IP before signature verification and enforce per-Organization quotas only after signature validation.
  - **Durable report aggregates (`L-35`):** persist tracking-privacy delivery counts and A/B metrics into `campaign_totals` during send recording instead of scanning `campaign_recipients` live on `Campaigns.report()`.
  - **Expand-then-contract column nullability (`L-36`):** never drop `NOT NULL` and write `NULL` in the same release on a table read by draining previous-version replicas (`suppressions.email`); ship the backfill/dual-read expand release first and harden batch upserts against colliding legacy + hashed rows.
- For a change to the dashboard, also run the checklist in `docs/agents/design.md` and verify any newly settled visual or UX pattern is recorded in `docs/agents/design-decisions.md` in the same pull request.
- For a change to public copy, blog posts, comparisons, docs, or `README.md` (`apps/docs/`, `README.md`), also review against `docs/agents/editorial.md`: verify every technical claim against repo source and every new or edited competitor claim against live external vendor docs, check before-vs-after visible word-count deltas, above-the-fold scannability, narrow-container fit (hero ledes, thermal receipts, cards), and confirm no edit made headings weaker or copy heavier than before.
- Check new tests against `docs/agents/testing.md`: extend an existing test or add a pure unit case instead of duplicating full-page mounts, and reuse shared fixtures (`endpoint-matrix.ts`, `test-turnstile.ts`, `test-*.ts`, `*.fixture.ts`). Mechanical guards (CSS class assertions, `setTimeout`, URL substring checks, ReDoS regexes, line ceilings, env manifests, Docker image hygiene) are tracked in `AGENTS.md` under **Rule → Enforcement table**.
- A change to the public API contract, a stored format, or a migration that isn't expand-then-contract is a breaking change, and the pull request says "Breaking".
- Wait for every check to pass before merging. Nobody merges around a failed or unfinished check, admins included.

## The release bar

A finding blocks a merge or a release only if it:

- sends email to someone who must not get it: no subscribed Subscription, an Opt-out, a Suppression, or a second copy of the same Campaign
- loses or damages an Organization's data: Contacts, Subscriptions, Templates, Campaigns, delivery events or settings
- lets data cross between Organizations
- opens a security hole, as described in `docs/security.md`
- stops keyboard or screen reader users from doing something
- makes the code do something other than what the docs, the API contract or the UI promises
- breaks an upgrade: a self-hoster can't move to the new version without losing data or downtime the release notes didn't announce

A red `main` blocks a release too, whatever made it red, a flaky test or a broken workflow included.

Anything else goes in one backlog issue, unless the maintainer asks for it.

## Briefing reviewers

- Don't limit how many findings to report, and don't say "look harder". "Nothing found" is a good answer.
- Give each reviewer the release bar, `docs/agents/decisions.md` and the ADRs.
- Split the work by package only to look for bugs. Judging design needs one reviewer who sees the whole package, because problems like Organization scoping or token handling cross files.
- Ask for each finding's severity against the bar, not only whether it's true.

## Reporting

- Start with the verdict: ready or not, and the score if one was asked for.
- Then the findings at the bar. Then everything else in one short list, headed "Not for this release".
- "Safe to ship" and "well written" are separate answers. Don't give one as the other.
- A finding being true doesn't make it worth doing. Say which ones are.

## Fixing what a review found

- **A bug:** the smallest fix at its root cause, with a test that fails without it.
- **A design problem:** one change per theme, with a short ADR in `docs/adr/`. Not a patch at every place it shows.
- **One fix per pull request,** each reviewed before the next one merges in the same area. Twenty fixes merged in a day add bugs of their own.
- A pull request that reverses anything in `docs/agents/decisions.md` says so, with the reason, and updates that page.
- Change a test only when the code it checks changes, or when the test is wrong.

## Before the pull request

- Run `review-receipts` once, when the work is finished. For a change to the dashboard or public UI, run the fresh design review (`docs/agents/design.md`, step 8) at the same time. Run either again only when the fixes changed more than the findings asked.
- Run the full test suite once before opening the pull request. It takes about a minute here, and a failure caught on your machine costs less than a failed CI run and another push.

## On a pull request

CodeRabbit reviews a pull request once, when it opens, and a later push isn't reviewed again unless someone asks with `@coderabbitai review`. Each extra round took 3 to 6 minutes, plus a fix and a push, and the last round on #180 found nothing. Fixes pushed a few minutes apart also cancelled CI runs before they finished.

- Open the pull request ready for review, not as a draft, as CodeRabbit doesn't review a draft.
- Wait for CodeRabbit's review and CI, then check each finding against the code, as for any review.
- Fix the findings worth doing in one commit and one push. A finding below the release bar goes in that commit if it's quick, or in the backlog issue. It never starts another round.
- Answer a pre-merge check's warning in a comment on the pull request. Push a change for it only when the code or a doc is wrong.
- Merge once the required checks pass. Don't wait for CodeRabbit to review the fix, or ask it to, unless the fix changed more than the findings asked.

## Stopping

Stop when a review finds nothing at the bar. Don't start another broad review because of what the last one found below it.
