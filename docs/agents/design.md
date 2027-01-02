# Designing and Building UI

Mailquilt's first product principle is polish that matches the paid tools (`docs/product.md`). Clean but generic doesn't meet it. Settled visual and UX rules live in [`docs/agents/design-decisions.md`](design-decisions.md) — check it before proposing any redesign, relocation, or removal so new passes don't undo intentional work.

## Skill-First Rule & Precedence

- **Invoke `frontend-receipts` first** for all UI, UX, frontend, and animation work (`frontend.py inspect`, `lint --brownfield`, `verify`, plus its UX, accessibility, data-viz, and motion references).
- **Use `dashboard-screens`** as the primary visual capture & Review Studio harness for `apps/dashboard` (contract-validated zero-DB `capture-built.mjs`, live `screens.mjs`, `audit-dom.mjs`, `build-review-studio.mjs`). Use `frontend-receipts` (`frontend.py verify`/`lint`) for `apps/docs` public pages, static a11y/CSS/motion linting, and general surfaces.
- **When rules disagree, resolve in this strict order:**
  1. **Mailquilt docs** (`docs/agents/design.md`, `docs/agents/design-decisions.md`, `apps/dashboard/README.md`) — always win.
  2. **`kumo-design` skill** — component defaults and styling rules, minus Mailquilt's overrides (`16px` touch inputs, lightweight `<pre>` over Shiki, `QuiltStatusBlock`/`SquareChip` instead of Kumo `<Badge>`).
  3. **`frontend-receipts` skill** — craft, UX, accessibility, motion, and verification; never overrides Mailquilt's two-tone Space Grotesk titles, quilt grammar, Post Office marketing system, or settled layouts.

## The Bar

- **Start from the brand concept, not stock grids:** A quilt of envelope blocks, sent through your own provider.
- **One job per screen:** Write down who arrives, in what state, what they need to know, and what they do next before styling.
- **Plain, true copy:** Use `GLOSSARY.md` nouns and invoke `writing-receipts` (`--surface ux`) + `docs/agents/editorial.md` for empty states, errors, destructive dialogs, forms, and CTAs. Never fake an unbuilt feature or flash `"you have none"` before data loads.

## Process

1. **UX & reuse first (zero "UI later" debt):** Check existing workspace and `@mailquilt/*` packages before designing anything new. Define every state (loading, empty, error, success, disabled, role variants) and its copy upfront; UX changes must meet visual grammar, tokens, and lint rules in the same PR.
2. **Render real-component previews for every state upfront, then hard-stop before coding (never fake HTML mockups):** Every new screen, component, menu, dialog, or sheet requires **rendered PNG previews** across desktop and phone (`1440` and `390` px), light and dark, covering **all key states in v1**, rendered through Mailquilt's **actual Vite + React + Kumo components** (`Frame`, `SettingsSection`, `StepBlock`, `QuiltStatusBlock`, `TableRegion`, `ActionDialog`, `LabeledSelect`, `CardRadioGroup`, `BusyButton`, `src/icons/icons.tsx`, and `@cloudflare/kumo` primitives) and **real server-rendered `packages/api/src/public-pages/shell.ts` templates** backed by fixture data in a disposable scratch preview harness (zero tracked repo edits). **Never hand-code approximate standalone HTML/CSS mockups** trying to imitate the dashboard — they drift in Kumo cascade, spacing, and control geometry and waste review rounds. For redesigns or multi-screen comparisons, pack the captures (with `audit-dom.mjs` telemetry attached) into a **single offline `file://`-safe HTML Review Studio** with Before/After views, click-to-pin export, and an independent critic naming where **Before** is stronger; run one automatic fresh critic pass after revision pins before asking for build sign-off. **Never create implementation branches/worktrees before explicit build approval** (holds on `ready-for-agent` tickets too). Only copy, spacing, and token tweaks inside an existing component skip this.
3. **Pre-edit sweep (multi-screen changes):** Run a codebase-wide sibling pattern sweep and an independent second-opinion critique before editing.
4. **Inspect Kumo defaults before building:** Check `apps/dashboard/node_modules/@cloudflare/kumo/dist` and `apps/dashboard/src/layout/` so you reuse Mailquilt wrappers instead of hand-rolling parallel controls. Known Kumo pitfalls to avoid:
   - `Dialog` pins near the top of the window; `LayerDialog` nests its desktop card inside the phone drawer, lacks z-index over dark scrims, keeps body padding when empty, focuses its frame (no `initialFocus`/`finalFocus`), and throws on `LayerDialog.Alert` without `Actions`. Use `ActionDialog` + `useDialog` (`src/layout/action-dialog.tsx`).
   - Overriding Kumo's dialog backdrop `opacity` kills its fade — override only its color.
   - Kumo `<Button loading>` disables itself, drops keyboard focus, and injects spinner text into the accessible name. Use `BusyButton` (`src/layout/busy-button.tsx`).
   - Never key a dialog on `open` or assign a new `key` in the open render (breaks entrance/exit motion).
   - Kumo inputs are `14px` at every size (triggers iOS Safari zoom — Mailquilt requires `16px` on touch).
   - Menu radio items keep `closeOnClick` off; Kumo bundles its own Base UI (never import `@base-ui/react` separately).
5. **Build to approved preview spec:** Match the approved real-component preview screen by screen (name any deliberate improvement). Never wrap ordinary sections in `LayerCard` and never import Kumo `<Badge>` (banned via `oxlint`).
6. **Verify on the actual built UI:** Run `bun run verify:pr`, `frontend-receipts` (`frontend.py lint --brownfield` / `--git-diff <base>`), and capture real-browser evidence (pre-build scratch previews never substitute for post-build verification):
   - Responsive widths (`320`, `390`, `768`, `1024`, `1280×720`, `1440`, `1920`, `2560` px + `844×390` landscape & `200%` zoom for full audits), light and dark, populated + stress-test data (80-char emails, long names, high counts), every dialog/sheet/menu open (`--expect-visible`, `--interact` on charts).
   - Automated DOM/geometry audits (`dashboard-screens` `audit-dom.mjs` / `frontend-receipts` `verify`): WCAG AA contrast, `>=16px` touch inputs, sibling control height parity (`<=2px`), zero page or overlay horizontal overflow, zero dual borders.
   - 120ms-latency load recording (nothing already drawn jumps or changes), real-browser keyboard/focus paths, and frame-by-frame motion checks. Pack multi-screen reviews (or pre-release sweeps after 5+ UI PRs) into a Review Studio `index.html`.
7. **Fresh independent design review:** Give a fresh reviewer this doc, `docs/agents/design-decisions.md`, `kumo-design`, `frontend-receipts`, the code, and the captures (not your conclusions). Ask explicitly for **visual symmetry across sibling elements and adjacent screens** (chart headers, tab hairlines, header vs `⋯` duplicates, `Save changes` parity, inline banners vs `useProblemToast`). A code review (`review-receipts`) is not a design review.
8. **Sync ledger & report Blind Spots:** Update `docs/agents/design-decisions.md` **in place** for newly settled patterns, and end the PR summary with what was verified, what review found, and an explicit **Not Verified / Blind Spots** list.

## Mailquilt Anti-Slop Rubric

Reject these recurring failure modes:

- **Box-in-box `LayerCard` walls** wrapping ordinary forms, sections, or read-only rows inside a page that is already an inset card.
- **Dense miniature email preview grids** — show a calm list/split pane with one legible preview at a time.
- **Pill badges (`<Badge>`, `rounded-full`)** or round status dots instead of `QuiltStatusBlock` / `SquareChip`.
- **Chunky left-border selection stripes** (`border-l-3`) instead of `bg-kumo-tint` + subtle inset hairline.
- **Stacked dual hairlines** (`border-y` inside `SettingsSection`, or missing `last:border-b-0`).
- **Ragged `flex-wrap` stat strips** instead of CSS Grid (`4`-col desktop, `2×2` phone).
- **Mismatched sibling control heights** on the same toolbar/input row (`44px` input next to `36px` button; `h-8` tabs next to `h-9` input).
- **Template copy tells:** middot chains (`A · B · C`), prose em-dashes (`—`) or arrow glyphs (`→`/`←`) in UI labels, internal jargon (`BYO`, `max depth 2`), or redundant headings under an active tab.

## Brand Rules

- Official logos live in `docs/brand/` (copied to `apps/dashboard/public/` and `apps/dashboard/src/brand/`) — never redraw, recolor, stretch, or rearrange them.
- **Dashboard palette & type:** Ink `#111113`, accent `#D4380F`, quilt grey `#71717A` (tokens in `apps/dashboard/src/styles.css`); Space Grotesk display headings (two-tone wordmark titles like `Contacts 12,480`), Instrument Sans body; icons exclusively from `apps/dashboard/src/icons/icons.tsx` (ADR 0013).
- **Action hierarchy:** Primary actions are ink (accent is reserved for brand moments, costs, and the single next step). Destructive confirms are flat danger red (`--mq-danger-button`, `#b91c1c`, 6.5:1 with white).
- **Quilting stays in visuals; copy stays plain** (no sewing puns). Public marketing pages (`apps/docs/pages/*`) use the separate Post Office visual system documented in `docs/agents/design-decisions.md`.

## Review checklist

Verify against `frontend-receipts` (states, WCAG 2.2 AA & APCA contrast, keyboard/focus restoration on unmount/inert, `prefers-reduced-motion`, responsive reflow, semantic HTML, bundle/perf) **plus** Mailquilt specifics:

1. **States & edge cases:** Loading, empty, error, success, disabled, long strings, refresh/back, double submits.
2. **Focus & a11y:** One `<main>`, labeled controls/errors, `>=24px` targets, explicit focus handoff when modals/menus/retry buttons unmount or go inert.
3. **Layout & tokens:** Single-column pages capped and centered; table pages full width; zero sideways scroll; tokens only (no hard-coded colors/sizes); Mailquilt wrapped primitives (`Radio`, `Tabs`, `Table`, `LabeledSelect`, `BusyButton`, `ActionDialog`).
4. **Bundle, security, copy & tests:** Note gzipped JS delta for any new dep; animate `transform`/`opacity` only; no PII in URLs/logs; no open redirects; `rel="noopener noreferrer"` on external links; consistent `GLOSSARY.md` copy; behavior tests (`docs/agents/testing.md`).

Explain every finding in plain words (what a user sees go wrong, not only the rule name).
