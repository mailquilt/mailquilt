<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": true` in the root `turbo.json` or `turbo.jsonc` to opt in; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

## Skill-First Dispatch

Invoke the matching skill **first** (both when creating/editing and when reviewing). **Mailquilt docs and decision ledgers always win** whenever a generic skill default disagrees.

| Task | Invoke skill(s) first | Read these Mailquilt docs |
| --- | --- | --- |
| **Any new or edited copy** (marketing, blog, compare, docs, changelog, UI microcopy, emails) | `writing-receipts` (draft, edit, `scan`, `fidelity`, `drift`) | `docs/agents/editorial.md`, `.agents/product-marketing.md`, `.agents/voc-ledger.md`, `GLOSSARY.md` |
| **Brand/product positioning, pricing/packaging, strategic CRO, competitive battlecards, launches, or AI brand visibility** | `positioning-receipts` (`inspect`, `scan`, `voc`, `ai-vis`, `stats`) | `.agents/product-marketing.md`, `.agents/voc-ledger.md`, `apps/docs/src/facts.ts`, `docs/agents/editorial.md` |
| **Any SEO-facing page** (writing **or** reviewing: landing, pricing, compare, docs, blog, schema, robots, sitemap) | `seo-receipts` (`repo`, `crawl`, `fetch`, `robots`, `diff`) + `writing-receipts` | `docs/agents/editorial.md`, `.agents/product-marketing.md`, `apps/docs/src/facts.ts` |
| **Any UI, UX, frontend, or animation work** (`apps/dashboard` or `apps/docs`) | `frontend-receipts` (`inspect`, `lint`, `verify`, UX/a11y/motion) + `kumo-design` (dashboard) + `dashboard-screens` (dashboard captures/Review Studios) | `docs/agents/design.md`, `docs/agents/design-decisions.md`, `apps/dashboard/README.md` |
| **Code / PR / diff review** | `review-receipts` | `docs/agents/review.md`, `docs/agents/decisions.md` |
| **Whole-repo or subsystem release audit** | `audit-receipts` | `docs/agents/review.md`, `docs/agents/decisions.md`, `docs/security.md` |
| **SQL schemas, Drizzle migrations, Postgres queries, transactions, or PgBouncer** (`packages/db`, `packages/core`, `packages/runtime-node`) | `database-deslop` _(packs: `postgres`, `drizzle`, `pgbouncer`, `pg`; Mailquilt ADRs e.g. ADR 0006 TypeIDs win)_ | `docs/agents/decisions.md`, `docs/agents/review.md`, `docs/adr/` |
| **React component APIs / refactoring** (`apps/dashboard`) | `vercel-composition-patterns` | `docs/agents/design-decisions.md`, `apps/dashboard/README.md` |
| **Unit, API, and dashboard tests** | `vitest` (and `tdd` for test-first loops) | `docs/agents/testing.md` |
| **Playwright E2E / smoke tests** (`e2e/`) | `playwright-best-practices` | `docs/agents/testing.md` |
| **Lint / format config & troubleshooting** | `ultracite` | `oxlint.config.mts`, `oxfmt.config.mts` |
| **Manual workflow commands** _(user-invoked only)_ | `/grill-with-docs`, `/to-spec`, `/to-tickets`, `/triage`, `/implement` _(internally call `grilling`, `domain-modeling`, `tdd`)_ | `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md` |

## Project Routing & Gates

### Before building

- Read `docs/architecture.md`, `docs/security.md`, `GLOSSARY.md`, and the ADRs in `docs/adr/` for the area you touch. Write a short ADR before reusing a new pattern a second time.
- Issues live in GitHub Issues (`mailquilt/mailquilt`) via `gh` (`docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`).

### Reviews

- `docs/agents/review.md` sets the release bar and stopping rules; settled decisions live in `docs/agents/decisions.md` — don't re-raise them unless circumstances changed.
- On a PR, CodeRabbit reviews once and its findings are fixed in one push. Project rules override upstream skill steps (such as `implement`'s).

### Design and UI

Follow this precedence when rules disagree: **1. Mailquilt docs** (`docs/agents/design.md`, `docs/agents/design-decisions.md`, `apps/dashboard/README.md`) > **2. `kumo-design`** (minus Mailquilt overrides: `16px` touch inputs, lightweight `<pre>` over Shiki, `QuiltStatusBlock`/`SquareChip` instead of Kumo `<Badge>`) > **3. `frontend-receipts`** (never overrides Mailquilt's two-tone Space Grotesk titles, quilt grammar, Post Office marketing system, or settled layouts). Keep `dashboard-screens` primary for contract-validated `apps/dashboard` captures and Review Studios.

Three mandatory gates apply to every UI/UX ticket (`ready-for-agent` included):

- **Stop at real-component previews (no fake HTML mockups):** Show rendered PNG captures (or an offline Review Studio HTML with Before/After for redesigns) across desktop and phone (`1440` and `390` px), light and dark, **every key state in v1**, rendered through Mailquilt's **actual Vite/React/Kumo components and real `public-pages/shell.ts` templates** with fixture data (scratch preview harness, zero tracked repo edits) — never hand-coded approximate standalone HTML/CSS mockups — and wait for maintainer approval before creating implementation branches or coding. Only copy, spacing, and token tweaks inside an existing component skip this.
- **No "UX now, UI later" debt:** UX changes must pass Mailquilt's UI lint rules, CSS token tests, and visual checks in the same PR. Check existing workspace and `@mailquilt/*` packages first; run a sibling sweep and independent second-opinion critique before multi-screen fix plans.
- **Done means checked:** Verify the **actual built UI** in a real browser (`dashboard-screens` `capture-built.mjs`/`screens.mjs` for `apps/dashboard`, `frontend-receipts` `frontend.py verify`/`lint` for `apps/docs` and general UI), pass a fresh design review, update `docs/agents/design-decisions.md` in place in the same PR, and include a **Not Verified / Blind Spots** list.

### Editorial, copy, positioning, docs, and SEO

- Use `positioning-receipts` **first** for positioning, pricing/packaging, strategic CRO, competitive battlecards, launch strategy, or AI brand visibility (treating `.agents/product-marketing.md` as Mailquilt's canonical positioning blueprint rather than creating a separate `POSITIONING.md`), `writing-receipts` **first** to write or edit any copy (public pages, `/blog/*`, `/compare/*`, `/tools/*`, `/docs/*`, `README.md`, dashboard microcopy, lifecycle emails), and `seo-receipts` **first** to write or review any SEO-facing page (`apps/docs/pages/`, `/docs/*`, `schema.ts`, `blume.config.ts`, `public/*.md`).
- Ground every fact in `.agents/product-marketing.md`, `apps/docs/src/facts.ts`, and live repo code; verify every new or edited competitor claim against live vendor docs; keep facts synchronized across all surfaces; verify with `bun run --filter docs test && bun run --filter docs check-types && bun run --filter docs build && bun run --filter docs doctor`.

### Running commands & merging

- In non-TTY shells, run `./node_modules/.bin/turbo run <task> --ui=stream` (bare `turbo run` can hang in its interactive UI).
- **Pre-push gate:** `bun run verify:pr` (format, lint, regex safety, knip, migrations, type-check, dashboard build/budgets, and zero-Docker unit + dashboard suites). Also run affected Docker-backed package tests (`@repo/api`, `@repo/db`, `@repo/runtime-node`, `@repo/providers`) or `bun run --filter docs build && bun run --filter docs doctor` when touching those areas.
- **Quick commands:** `bun run fix` (`bun fmt && bun lint --fix`), `bun run check` (`bun fmt --check && bun lint`), `./node_modules/.bin/turbo run check-types --ui=stream`.
- **Merging:** One behavior per PR; never merge around a failed or unfinished check; merge shared contract/migration PRs ahead of dependent parallel waves; prune temporary/merged local branches on wrap-up.

## Rule → Enforcement table

Prefer mechanical enforcement over prose reminders. Keep this table current when shifting a rule left:

| Standing rule | Layer | Enforced by |
| --- | --- | --- |
| Domain validation & HTTP API contract parity | Architecture / Types | `@repo/domain`, `@repo/contract`, `turbo run check-types` |
| Formatting, lint rules, unused exports & deps | Lint / CI / Script | `bun run check`, `bun run knip` (`oxlint.config.mts`, `oxfmt.config.mts`, `knip.json`) |
| No CSS class assertions (`className`, `toHaveClass`, `getAttribute("class")`) in dashboard tests | Lint | `oxlint.config.mts` (`no-restricted-properties`, `no-restricted-syntax`) |
| No wall-clock `setTimeout` or `timers` imports in dashboard, core, API, and provider tests | Lint | `oxlint.config.mts` (`no-restricted-globals`, `no-restricted-imports`) |
| No URL substring `.includes("http(s)://...")` checks in tests (CodeQL) | Lint | `oxlint.config.mts` (`no-restricted-syntax`) |
| No ReDoS nested or unanchored trailing quantifiers in regex literals (CodeQL) | CI / Script | `bun run check:regex` (`scripts/check-regex-safety.ts`) |
| Dashboard UI primitives (`src/layout/{radio,tabs,table}.tsx`, `src/audience/labeled-select.tsx`, `Badge`/`Dialog`/`Code`/`Select` bans, `Button loading` & `max-w-xs` picker bans, `toZRenderColor` chart color normalization), org-scoped storage (`src/layout/org-storage.ts`), icon barrel (ADR 0013), `updateQueryData`, and `matchApiError` | Architecture / Lint / Test | `oxlint.config.mts` (`no-restricted-imports`, `no-restricted-properties`), `apps/dashboard/src/design-system.test.ts`, `apps/dashboard/src/layout/{radio,tabs,table,busy-button}.tsx`, `apps/dashboard/src/layout/org-storage.ts`, `apps/dashboard/src/audience/labeled-select.tsx` |
| Visual capture harness fixture parity against `@repo/domain` schemas | Test | `apps/dashboard/src/capture-fixtures.test.ts` (`bun run verify:pr`) |
| No `HttpServerResponse.jsonUnsafe`, `crypto.subtle` on core hot paths, or raw `html-to-text` `convert()` | Lint | `oxlint.config.mts` |
| Asset budgets, precompressed sidecars, `e2e/smoke.test.ts` & test file line ceilings | CI / Script | `bun run check:budgets` (`scripts/check-budgets.ts`) |
| Drizzle migration journal & schema integrity | CI / Script / Test | `bun run check:migrations`, `packages/db/test/migrate.test.ts` |
| Env var classification across Compose overlays & `turbo.json` | Test | `packages/runtime-node/test/env-manifests.test.ts` |
| API endpoint auth, scope, role, and cross-Org isolation coverage | Test / Lint | `packages/api/test/endpoint-matrix.ts`, `oxlint.config.mts` (`MailquiltApi.groups` ban) |
| Runtime Docker image hygiene (non-root, no sourcemaps, no `apps/dashboard/dist/server`) | CI / Script | `.github/workflows/ci.yml` (`smoke` job) |
| Full-history secret scanning & dependency advisories | CI / Script | `.github/workflows/ci.yml` (`secrets`, `audit`) |
| Safe release tagging (clean synced `main`, immutable tags, Verified badge preservation, CLI/SDK/`CHANGELOG.md` version parity, live S3 CloudFormation parity) | CI / Script | `scripts/release-tag.ts` |
| Local pre-push CI parity (checks + zero-Docker unit & dashboard suites) | CI / Script | `bun run verify:pr` |
| Docs, OpenAPI, legal mirror, and GEO/roadmap parity | Test | `apps/docs/src/{docs-parity,geo-docs-parity,facts,openapi}.test.ts` (`bun run --filter docs test`) |
| Public copy guardrails (hero `<p class="lede">` `<= 35`w, compare `heroLead <= 42`w, receipt `.sub <= 45`ch, WCAG link clarity, compliance phrasing, AI-tell & LLM-residue bans) | Test | `apps/docs/src/{copy-guardrails,blog/posts,compare/data}.test.ts` (`bun run --filter docs test`, `bun run verify:pr`) |
| Release bar, real-component previews, design ledger, editorial/SEO bar, ADRs, consent/billing/shutdown judgment | Prose | `docs/agents/review.md`, `docs/agents/design.md`, `docs/agents/editorial.md`, `.agents/product-marketing.md`, `docs/agents/decisions.md` |

## Code Standards (Non-Lintable Highlights)

`bun lint` and `bun fmt` enforce Ultracite, `@interfere/landmines`, and `@shadcn/lint` rules via `oxlint.config.mts` and `oxfmt.config.mts` (invoke the `ultracite` skill for config/lint troubleshooting). Keep these conventions in mind while writing code:

- **Types:** Explicit parameter types; let TypeScript infer return types (only annotate type predicates or `never`, per `landmines-types/no-explicit-return-types`). Prefer `unknown` over `any`.
- **Style:** Arrow functions (`const`) defined above use; `for...of` over `.forEach()`; braces around every `if`; no nested ternaries; no `TODO`/`FIXME` in new code; avoid barrel re-export files inside apps.
- **Comments:** Prefer self-documenting code and JSDoc on exports; inline comments are restricted by `landmines-style/no-comments` to `// WARNING:` (subtle invariants) and `// SAFETY:` (justifying type assertions).
- **React 19 & a11y:** Pass `ref` as a prop (no `React.forwardRef`); compute multi-way JSX conditions above `return`; make clickable controls native `<button>` or links (never clickable `<div>`s); add `rel="noopener noreferrer"` on `target="_blank"`.
