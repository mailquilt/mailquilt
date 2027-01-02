<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": true` in the root `turbo.json` or `turbo.jsonc` to opt in; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for `mailquilt/mailquilt` via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the default label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Before building

Read `docs/architecture.md`, `docs/security.md` and the ADRs for the area you touch. Follow the pattern an ADR or existing code already sets. If a ticket needs a new pattern that other code will copy, such as a new port, error shape or way of scoping, write a short ADR for it before using it a second time.

### Tests

Before writing or changing tests, read `docs/agents/testing.md`.

### Reviews

Before reviewing code, or acting on a review, read `docs/agents/review.md`. Use `review-receipts` for PR, diff, branch, and file reviews, and `audit-receipts` for whole-repo or subsystem release-gate audits. `docs/agents/review.md` sets the bar a finding must meet and when to stop; decisions already taken are in `docs/agents/decisions.md` — don't raise them again unless something has changed since.

On a pull request, CodeRabbit reviews once, and its findings are fixed in one push. `docs/agents/review.md` has the steps. These project rules come before an installed skill's own steps, such as `implement`'s, as a skill can be updated from upstream.

### Design and UI

Before designing or changing any screen, read `docs/agents/design.md`, `docs/agents/design-decisions.md`, and `apps/dashboard/README.md`. Follow this strict precedence when rules disagree:

1. **Mailquilt docs** (`docs/agents/design.md`, `docs/agents/design-decisions.md`, `apps/dashboard/README.md`) — always win. Never revert a settled visual or UX decision recorded in `docs/agents/design-decisions.md` without checking why it exists and getting maintainer approval.
2. **`kumo-design` skill** — component system rules, minus Mailquilt's documented exceptions (16px touch inputs, lightweight `<pre>` over Shiki, `QuiltStatusBlock`/`SquareChip` instead of Kumo `Badge`).
3. **`frontend-receipts` skill** — brownfield token/primitive discovery (`frontend.py inspect`), static UI/a11y/motion linting (`frontend.py lint --brownfield`), UX/data-viz/motion craft, and live browser verification (`frontend.py verify`) for public pages and general UI; never overrides Mailquilt's two-tone Space Grotesk titles, quilt grammar, Post Office marketing system, or settled layouts. Keep `dashboard-screens` primary for contract-validated dashboard captures and Review Studios.

Three gates apply to every UI or UX ticket, `ready-for-agent` ones included:

- **Stop at rendered mockups.** Any new screen, component, menu, dialog or sheet is shown as rendered PNG mockups (or a self-contained Review Studio HTML with embedded images and Before/After comparison for redesigns) across desktop and phone (`1440` and `390` px), light and dark, **every key state in v1** (default, error, empty, busy, role variants), reusing Mailquilt's real stylesheet and component patterns, and waits for the maintainer's pick before any code. Only copy, spacing and token changes inside an existing component skip this.
- **No "UX now, UI later" debt.** UX changes must pass Mailquilt's UI lint rules, CSS token tests, and visual checks in the same PR. Check existing workspace and `@mailquilt/*` packages before designing new features. Before implementing a multi-screen fix plan, run a codebase-wide sibling sweep and an independent second-opinion critique.
- **Done means checked (with post-build screenshots, ledger sync & Blind Spots receipt).** Static pre-build mockups do not count as post-build verification: verify the **actual built dashboard** with the `dashboard-screens` skill (using the zero-DB `capture-built.mjs` harness in worktrees when Postgres isn't booted, or `screens.mjs` against a live server), pass a fresh design review, record any newly settled UI/UX pattern in `docs/agents/design-decisions.md` in the same PR, and list what was checked and what was **not** visually verified.

### Editorial, copy, docs, and SEO

Before writing or changing **any** public writing (`apps/docs/pages/`, `/blog/*`, `/compare/*`, `/tools/*`, `/changelog`, `/docs/*`, `README.md`, or SEO/AI-discovery files `schema.ts`, `blume.config.ts`, `public/*.md`) or user-facing dashboard microcopy (empty states, error messages, destructive dialogs, onboarding/lifecycle emails), read `docs/agents/editorial.md` (plus `.agents/product-marketing.md`, `.agents/voc-ledger.md`, and `GLOSSARY.md` for public copy). Pair `docs/agents/editorial.md` with `writing-receipts` (drafting, editing, anti-slop `writing.py scan`, edit `fidelity`, and doc `drift` checks) and `seo-receipts` (technical SEO, `seo.py repo`/`crawl`, schema, and AI-search extractability), always keeping Mailquilt docs first in precedence. Require a 5-line Single-Page Job Map (and a first-party Raw Evidence Packet before any blog post), verify every new or edited competitor claim against live external vendor docs, keep hero `<p class="lede">` (`<= 35` words) and narrow receipt/card lines tight (spread the 100-word Entity Summary across kicker + H1 + lede + opening section, never crammed into one paragraph), keep facts synchronized across `facts.ts`, `schema.ts`, `llms.txt`, `public/*.md`, and comparison/docs pages, and verify with `bun run --filter docs test && bun run --filter docs check-types && bun run --filter docs build && bun run --filter docs doctor`.

### Running commands

In a shell without a terminal (TTY), `turbo run` can finish and then hang, because `turbo.json` uses the interactive UI. Run `./node_modules/.bin/turbo run <task> --ui=stream`, `bun run verify:pr` for repo-wide format/lint/regex-safety/knip/migrations/types, dashboard build/budgets, and the zero-Docker unit & dashboard test suites (plus affected Docker-backed `@repo/api`, `@repo/db`, `@repo/runtime-node`, `@repo/providers` tests or `bun run --filter docs build && bun run --filter docs doctor` when touching those areas), and `bun check`, `bun lint`, `bun fmt`, or call `vitest` directly from `node_modules/.bin`.

### Merging

One behaviour per pull request. Merge only after every check has passed, never around a failed or unfinished check, and in each area merge one pull request at a time, each reviewed against the bar first. When running multi-PR wave plans, merge shared contract-schema (`InstanceStatus`, OpenAPI) or Drizzle-migration PRs ahead of dependent parallel waves to avoid mock and migration-snapshot collisions, and prune temporary `subagent-*` / merged `pr/*` local branches on wrap-up.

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
| Dashboard UI primitives (`src/layout/{radio,tabs,table}.tsx`, `src/audience/labeled-select.tsx`, `Badge`/`Dialog`/`Code`/`Select` bans, `Button loading` & `max-w-xs` picker bans, `toZRenderColor` chart color normalization), org-scoped storage (`src/layout/org-storage.ts`), icon barrel (ADR 0013), `updateQueryData`, and `matchApiError` | Architecture / Lint / Test | `oxlint.config.mts` (`no-restricted-imports`, `no-restricted-properties`), `apps/dashboard/src/design-system.test.ts`, `apps/dashboard/src/layout/{radio,tabs,table,org-storage,busy-button}.tsx`, `apps/dashboard/src/audience/labeled-select.tsx` |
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
| Release bar, mockups, design ledger, editorial/SEO bar, ADRs, consent/billing/shutdown judgment | Prose | `docs/agents/review.md`, `docs/agents/design.md`, `docs/agents/editorial.md`, `.agents/product-marketing.md`, `docs/agents/decisions.md` |

# Ultracite Code Standards

This project uses **Ultracite**, a zero-config preset that enforces strict code quality standards through automated formatting and linting.

## Quick Reference

- **Dashboard & repo pre-push gate**: `bun run verify:pr` (format, lint, regex safety, knip, migrations, type-check across all packages, dashboard build & budgets, and zero-Docker unit + dashboard tests; when touching Postgres-backed packages or `apps/docs`, also run those affected package tests / `docs build` & `docs doctor`)
- **Format and fix**: `bun run fix` (`bun fmt && bun lint --fix`)
- **Check for issues**: `bun run check` (`bun fmt --check && bun lint`)
- **Type-check**: `./node_modules/.bin/turbo run check-types --ui=stream` (`bun check --no-script` per package)

Bun's built-in `bun lint` and `bun fmt` read `oxlint.config.mts` and `oxfmt.config.mts` natively (keeping the Ultracite, `@interfere/landmines`, and `@shadcn/lint` presets and custom guardrails). Most issues are automatically fixable.

---

## Core Principles

Write code that is **accessible, performant, type-safe, and maintainable**. Focus on clarity and explicit intent over brevity.

### Type Safety & Explicitness

- Use explicit types for function parameters, and let TypeScript infer return types on function bodies (only annotate type predicates or `never`, as enforced by `landmines-types/no-explicit-return-types`)
- Prefer `unknown` over `any` when the type is genuinely unknown
- Use const assertions (`as const`) for immutable values and literal types
- Leverage TypeScript's type narrowing instead of type assertions
- Use meaningful variable names instead of magic numbers - extract constants with descriptive names

### Modern JavaScript/TypeScript

- Write functions as arrow functions assigned to `const`, and define them above where they're used
- Prefer `for...of` loops over `.forEach()` and indexed `for` loops
- Use optional chaining (`?.`) and nullish coalescing (`??`) for safer property access
- Prefer template literals over string concatenation
- Use destructuring for object and array assignments
- Use `const` by default, `let` only when reassignment is needed, never `var`

### Async & Promises

- Always `await` promises in async functions - don't forget to use the return value
- Use `async/await` syntax instead of promise chains for better readability
- Handle errors appropriately in async code with try-catch blocks
- Don't use async functions as Promise executors

### React & JSX

- Use function components over class components
- Call hooks at the top level only, never conditionally
- When a hook dependency rule fires, first check whether the effect is needed, and whether adding the dependency changes when it runs
- Use the `key` prop for elements in iterables (prefer unique IDs over array indices)
- Nest children between opening and closing tags instead of passing as props
- Don't define components inside other components
- In JSX, work out a multi-way condition in a variable or helper above the `return`, not in a chain of ternaries

### Accessibility

- Use semantic HTML first; add ARIA only when no native element fits
- Provide meaningful alt text for images
- Use proper heading hierarchy
- Add labels for form inputs
- Make anything clickable a `<button>` or a link, so it works from the keyboard; don't add key handlers to a `<div>`
- Use semantic elements (`<button>`, `<nav>`, etc.) instead of divs with roles

### Error Handling & Debugging

- Remove `console.log`, `debugger`, and `alert` statements from production code
- Throw `Error` objects with descriptive messages, not strings or other values
- Use `try-catch` blocks meaningfully - don't catch errors just to rethrow them
- Prefer early returns over nested conditionals for error cases

### Code Organization

- Keep functions focused and under reasonable cognitive complexity limits
- Extract complex conditions into well-named boolean variables
- Use early returns to reduce nesting, and put braces around every `if` body, including a one-line guard
- Use a single ternary for a choice between two values. For three or more outcomes, use early returns or a lookup; never nest ternaries
- Group related code together and separate concerns
- Avoid import cycles; move shared code into a module both sides import
- Don't leave TODO or FIXME comments in new code. For an existing one, do the task, delete it if it's done, or leave it; never reword it to get past the linter

### Security

- Add `rel="noopener noreferrer"` when using `target="_blank"` on links
- Avoid `dangerouslySetInnerHTML` unless absolutely necessary
- Don't use `eval()` or assign directly to `document.cookie`
- Validate and sanitize user input

### Performance

- Avoid spread syntax in accumulators within loops
- Use top-level regex literals instead of creating them in loops
- Avoid barrel files (index files that only re-export other modules) inside an app; a package's entry point is fine
- Use proper image components (e.g., Next.js `<Image>`) over `<img>` tags

### Framework-Specific Guidance

**Next.js:**

- Use Next.js `<Image>` component for images
- Use `next/head` or App Router metadata API for head elements
- Use Server Components for async data fetching instead of async Client Components

**React 19+:**

- Use ref as a prop instead of `React.forwardRef`

**Solid/Svelte/Vue/Qwik:**

- Use `class` and `for` attributes (not `className` or `htmlFor`)

---

## Testing

- Write assertions inside `it()` or `test()` blocks
- Avoid done callbacks in async tests - use async/await instead
- Don't use `.only` or `.skip` in committed code
- Keep test suites reasonably flat - avoid excessive `describe` nesting

## When Oxlint + Oxfmt Can't Help

Oxlint + Oxfmt will catch most mechanical issues automatically. Focus your attention on:

1. **Business logic correctness** - Oxlint + Oxfmt can't validate your algorithms
2. **Meaningful naming** - Use descriptive names for functions, variables, and types
3. **Architecture decisions** - Component structure, data flow, and API design
4. **Edge cases** - Handle boundary conditions and error states
5. **User experience** - Accessibility, performance, and usability considerations
6. **Documentation** - Prefer self-documenting code and JSDoc on exported declarations; inline comments are restricted by `landmines-style/no-comments` to `// WARNING:` (subtle invariants) and `// SAFETY:` (justifying type assertions)

---

Most formatting and common issues are automatically fixed by Oxlint + Oxfmt. Run `bun run fix` before committing to ensure compliance.
