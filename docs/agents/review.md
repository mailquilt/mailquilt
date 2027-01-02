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
- Check response domain schemas against their input schemas and Postgres `CHECK` constraints so stored columns and API responses reuse input rules without optional keys (`L-40`).
- For dashboard or public UI changes, also run `docs/agents/design.md` (with `frontend-receipts`) and sync `docs/agents/design-decisions.md` in the same PR.
- For public copy, blog, comparison, or docs changes, also run `docs/agents/editorial.md` (with `writing-receipts` + `seo-receipts`): verify technical claims against repo source, verify competitor claims against live vendor docs, and check word-count deltas and container fit.
- Check new tests against `docs/agents/testing.md` (extend existing tests, reuse shared fixtures). Mechanical guards live in `AGENTS.md` under **Rule → Enforcement table**.
- A change to the public API contract, a stored format, or a non-expand-then-contract migration is a breaking change — mark the PR "Breaking".
- Wait for every check to pass before merging. Nobody merges around a failed or unfinished check, admins included.

### Shift-left audit invariants (`L-1`–`L-36`)

Check changed code against the relevant domain bucket below:

**UI & Accessibility**

- **Picker naming & validation (`L-1`):** Custom picker triggers compose `aria-labelledby` (label + value IDs), forward `name` and `aria-invalid`, and emit combobox `aria-controls` only while the listbox is mounted.
- **Client schema decoding (`L-2`):** Decode dashboard form payloads through shared `@repo/domain` schemas before calling `HttpApiClient` so trimming and validation match the API.
- **Clean-draft sync (`L-3`):** Reconcile clean local editor drafts (`!isDirty`) with TanStack Query refetches via `useSyncedDraft`.
- **ARIA ownership & layering (`L-5`):** Use `role="presentation"`/`"none"` on intermediate wrappers inside `listbox`/`rowgroup`/`menu`, and layer floating popovers above fixed bottom sheets.
- **Cross-org navigation & FK safety (`L-26`):** Route cross-org open actions (`CloneToOrganizationDialog`) through `requestLeaveWithUnsavedChanges`, and acquire `FOR KEY SHARE` on parent `contacts` rows before background child-table inserts.

**Auth, Billing & Multi-Org**

- **Cross-Org billing cache & role errors (`L-4`):** Call `invalidateAllBillingQueries` on Organization create/delete/rename or `PlanVolumeLimitReached`, and format `InsufficientRole` with the required role.
- **Billing Account owner auth (`L-7`) & isolation (`L-8`):** Verify `billingAccount.ownerUserId === currentUser.id` (not just Org `owner` role) on every mutating hosted Billing Account operation, and restrict cross-Org fields (`organizationCount`, `ownerUserId`, `combinedSentCount`) and account-wide alert emails strictly to the Billing Account owner.
- **Ownership transfer privilege hygiene (`L-22`):** Atomically demote all non-target pre-transfer owners and revoke all pending invitations inside `OrganizationTransfersLive.accept`, and protect `billing_accounts.owner_user_id` from removal/demotion in `MembersLive`.
- **Read-only revocation symmetry (`L-25`):** Keep link/key/archive revocation and disable endpoints accessible under hosted `BillingAccountReadOnly`, and fail closed on unauthenticated public mutations/surfaces when read-only.
- **Cross-org 2FA & owner-survival invariants (`L-29`):** Enforce `requireTwoFactor` on target and sibling Organizations across cross-org clone and hosted Billing Account endpoints, and assert at least one remaining owner has enrolled 2FA before enabling `requireTwoFactor`, transferring ownership, or removing/demoting an owner.

**Sending, Deliverability & Content**

- **Liquid syntax detection (`L-11`):** Check both `{{` and `{%` via `hasLiquidSyntax` in `@repo/domain` (never ad-hoc `.includes("{{")`).
- **Total MCP update mappers (`L-13`):** Map every existing Campaign/Template field exhaustively (`satisfies`-checked) in MCP update helpers so new fields (`replyTo`, `text`) are never silently wiped.
- **Shared HTML5 RCDATA/RAWTEXT sanitization (`L-14`):** Route archive scrubbing and template import sanitization through `@repo/domain/shared/html-scan.ts` without fixed-length tag-slice fallbacks.
- **Bounded streaming MIME splitting (`L-15`):** Enforce `MAX_MIME_PARTS` while scanning multipart boundaries instead of allocating all parts first.
- **Recipient-scoped transactional feedback (`L-16`):** Store and query transactional bounces/complaints per `(message_id, recipient_email)` rather than message-level columns keyed only by `to_email`.
- **Multilingual variant parity (`L-20`):** Iterate all `localeVariants` with each variant's own `locale` via one shared domain collector across preflight, preview, clip meter, format switch, MCP, and CLI pull/push (`satisfies`-checked mappers).
- **Locked-region completeness (`L-21`):** Enforce `validateLockedRegions` + server re-render across all visual-document write paths (Templates, Campaigns incl. A/B variants, Content Blocks update/sync) and guard visibility/layout/plainText overrides (`condition`, `loop`, `showOn`, `customType`, column widths/order, `settings.plainText`).
- **Transactional proofing invariants (`L-23`):** Run draft writes, proofing version snapshots, and approval invalidation inside one Postgres transaction; hash all fields shown on `/proof/:token` (`from`, `replyTo`, `utmConfig`, `name`, `requiredVariables`); strip query strings/tokens from public live-report URLs.
- **Bounce webhook & SES multi-connection parity (`L-24`):** Route sync SMTP bounces and IMAP bounce polling through the same outbound-webhook emitter as provider webhooks, and never claim bare `(organization_id, message_id)` in `sns_messages` before matching connection tenant/region.
- **Post-sleep send-slot re-validation & feedback parity (`L-32`):** Abort on `takeSendSlot === Option.none()` and re-check opt-out, suppression, subscription, suspension, and billing read-only after sleeping for a rate-limit slot; persist `confirmation_deliveries` and catch `SendBounced` on re-confirmation sends; route all suppression-producing paths through one shared outbound-webhook + downstream provider suppression sync dispatcher.
- **Durable report aggregates (`L-35`):** Persist tracking-privacy delivery counts and A/B metrics into `campaign_totals` during send recording instead of scanning `campaign_recipients` live on `Campaigns.report()`.

**Privacy, Consent & Webhooks**

- **Import consent & magic-byte sniffing (`L-6`):** Keep monotonic consent precedence (`opted_out`/`unsubscribed` > `pending` > `subscribed`) within and across import batches, preserve address hygiene flags, and buffer >= 4 magic bytes before sniffing ZIP signatures.
- **Public-route rate limits & changed-only webhooks (`L-17`):** Rate-limit every unauthenticated token endpoint and emit Outbound Webhooks only when the underlying DB mutation actually changed state.
- **Exhaustive recipient projections & tracking privacy (`L-27`):** Use `satisfies`-checked total mappers when projecting `QueuedRecipient` -> `DeliverableRecipient` so per-contact tracking overrides (`openPixelAllowed`, `clickProfilingAllowed`) are never stripped, and keep tracking consent monotonic (`false` never overwritten by CSV imports).
- **Public-route, proxy & scrubber registry (`L-28`):** Derive `isSharedPublicStaticPath`, Vite dev proxies, `log-scrub.ts` redaction patterns, and `public-archive.ts` recipient-path stripping from one shared registry tested against every mounted public route and `TokenPurpose`.
- **Double opt-in deferral & CASL expiry guards (`L-30`):** Defer org-wide Contact mutations (tracking opt-in, `locale`, custom fields, `field_changed` triggers) on unauthenticated double opt-in `/subscribe/:slug` submissions until `/confirm`, never upgrade expired CASL implied consent on unauthenticated single opt-in or blank CSV cells, and never emit `list_joined` triggers when `consentExpiresAt <= now()`.
- **Keyed-hash suppression correlation & rotation (`L-33`):** Store `email_hash` on snapshotted `campaign_recipients` so mid-send email changes and GDPR deletions still match erased suppressions and delayed bounces/complaints; query `Suppressions.reasonByEmail` (never plaintext `listSuppressions`) for exact checks; register every `ENCRYPTION_KEYS`-sealed column in the in-place key-rotation re-seal job.
- **Pre-signature IP rate limiting (`L-34`):** On unauthenticated HMAC webhooks (`/consent/withdrawals`), rate-limit by client IP before signature verification and enforce per-Organization quotas only after signature validation.

**Database, Runtime & CI**

- **Shutdown layer ordering (`L-9`):** Layer `pg-boss` worker lifecycle above batched flushers, `AsyncSystemMailer`, and dedicated direct Postgres pools so `SIGTERM` drains in-flight jobs before teardown.
- **Zero-downtime migration safety (`L-10`):** Avoid non-concurrent hot-table index DDL, live `SET UNLOGGED` rewrites, and unbounded single-transaction backfills; scope `lock_timeout = '0'` strictly around `CONCURRENTLY` index statements.
- **Server-streamed CSV exports (`L-12`):** Expose bounded server streaming endpoints instead of sequentially paging 50-row dashboard API calls under the 300/min rate limit.
- **PgBouncer direct-URL contract (`L-18`):** Fail fast or use transaction-scoped locks/timeouts when `DATABASE_PREPARE=false` without `DATABASE_DIRECT_URL`, keeping runtime and troubleshooting docs aligned.
- **CI filter & Turbo input parity (`L-19`):** Keep `.github/workflows/ci.yml` change filters and `turbo.json` task `inputs` aligned with every cross-package file read by parity tests (`skills/**`, `infra/paas/**`, `capture-built.mjs`, `docs/telemetry.md`, `README.md`, `ROADMAP.md`).
- **Canonical parent-before-child lock ordering (`L-31`):** Lock parent `contacts` and `lists` rows (`FOR KEY SHARE`) before updating `subscriptions` or inserting `contact_consent_events` across all mutation and retention paths (`confirmations`, `reconfirmations`, `preferences`, `unsubscribes`, `signup-forms`, `retention`) to prevent AB-BA `40P01` deadlocks with `ContactsLive.remove`/`ListsLive.remove`.
- **Expand-then-contract column nullability (`L-36`):** Never drop `NOT NULL` and write `NULL` in the same release on a table read by draining previous-version replicas (`suppressions.email`); ship the backfill/dual-read expand release first and harden batch upserts against colliding legacy + hashed rows.

## The release bar

A finding blocks a merge or a release only if it:

- sends email to someone who must not get it: no subscribed Subscription, an Opt-out, a Suppression, or a second copy of the same Campaign
- loses or damages an Organization's data: Contacts, Subscriptions, Templates, Campaigns, delivery events or settings
- lets data cross between Organizations
- opens a security hole, as described in `docs/security.md`
- stops keyboard or screen reader users from doing something
- makes the code do something other than what the docs, the API contract or the UI promises
- breaks an upgrade: a self-hoster can't move to the new version without losing data or downtime the release notes didn't announce

A red `main` blocks a release too, whatever made it red, a flaky test or a broken workflow included. Anything else goes in one backlog issue, unless the maintainer asks for it.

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

- Run `review-receipts` once, when the work is finished. For a change to the dashboard or public UI, run the fresh design review (`docs/agents/design.md`, step 7) at the same time. Run either again only when the fixes changed more than the findings asked.
- Run the full test suite (`bun run verify:pr` + affected Docker/docs suites) once before opening the pull request.

## On a pull request

CodeRabbit reviews a pull request once, when it opens, and a later push isn't reviewed again unless someone asks with `@coderabbitai review`.

- Open the pull request ready for review, not as a draft, as CodeRabbit doesn't review a draft.
- Wait for CodeRabbit's review and CI, then check each finding against the code, as for any review.
- Fix the findings worth doing in one commit and one push. A finding below the release bar goes in that commit if it's quick, or in the backlog issue. It never starts another round.
- Answer a pre-merge check's warning in a comment on the pull request. Push a change for it only when the code or a doc is wrong.
- Merge once the required checks pass. Don't wait for CodeRabbit to review the fix, or ask it to, unless the fix changed more than the findings asked.

## Stopping

Stop when a review finds nothing at the bar. Don't start another broad review because of what the last one found below it.
