# Dashboard UI & UX Design Decisions

This ledger records settled visual and UX choices across Mailquilt's dashboard so future audits, redesigns, and PRs build on them instead of undoing deliberate work.

Before proposing to remove, relocate, or restyle an existing UI element, check this page and `docs/agents/decisions.md`. Reversing a settled decision requires naming why circumstances changed and getting maintainer approval.

## Visual grammar & primitives

- **Quilt status blocks (`QuiltStatusBlock`) and square chips (`SquareChip`, 4px radius) replace Kumo `<Badge>` (`rounded-full`) everywhere in the dashboard.** Pill badges clash with the square quilt grammar and are banned via `oxlint` (`no-restricted-imports`) in `apps/dashboard/src`.
- **When `LayerCard` IS vs. ISN'T used:** Every signed-in screen already sits inside a rounded light card set into the ink frame. Use `LayerCard` for bounded data tables (`TableRegion`), interactive checklists (`CampaignPreflight`, `SampleFirstCard`), and explicit destructive guardrails (`Delete organization`). Do **not** wrap ordinary page sections, forms, tag groups, or read-only status values (`Usage telemetry`) in `LayerCard` just to box them.
- **Open editorial vs. anchored metric grids (Home & Contact Detail):**
  - Keep sections open on the page canvas with horizontal hairlines rather than stacked cards.
  - Summary stat grids (`.mq-meta-row` on Contact Detail and Contact Import completed summaries) use a true CSS Grid (`4` columns desktop, `2×2` on phones `<640px`), never `flex-wrap` (which creates ragged 2×2 columns and 3+1 orphan wraps).
  - Never double-stack hairlines: lists/rows inside `SettingsSection` use `divide-y` with `last:border-b-0` (never `border-y` directly under a section rule).
- **Row selection uses surface tint + inset hairline, never a chunky left stripe:** Selected rows in `AutomationRunsView` and `TransactionalLookupPage` use `bg-kumo-tint` + `inset 0 0 0 1px var(--color-kumo-line)` + darkened chevron, never a 3px solid left border bar.
- **Dark-mode selected radio cards use `--color-kumo-tint` (`4.84:1` AA),** not `--color-kumo-fill-hover` (`4.39:1`).
- **Two-tone Space Grotesk page titles (`Contacts 12,480`) are intentional brand grammar,** overriding generic design skills that flag two-tone headings.
- **Touch inputs are always `16px` (`max-sm:text-lg pointer-coarse:text-lg`)** to prevent iOS Safari auto-zoom, overriding Kumo's `14px` content-text default. Never pair an `<Input>` with `.mq-inline-mono` (`0.9em`), which shrinks `16px` down to `14.4px`.
- **Adjacent controls match height:** Toolbar search inputs, selects, buttons, and segmented controls on the same horizontal row match height (`h-9` / `36px` or `h-8` / `32px` on desktop; `max-sm:h-11 pointer-coarse:h-11` / `44px` on phones beside `44px` inputs).
- **Docked `<mailquilt-editor>` outer corners:** Zero outer border radius only on docked shadow parts (`::part(workspace)`, `::part(canvas)`, `::part(left-rail)`, `::part(inspector)`, `::part(frame)`) — never zero `--mq-radius` globally, which breaks internal editor popovers and tiles.
- **Lightweight code snippets over Shiki:** `TransactionalQuickstart` uses styled `<pre><code>` without bundling `ShikiProvider` / `CodeHighlighted` to protect dashboard bundle size.

## Intentional UX features (do not remove during visual cleanup)

- **Template Studio `Copy ID`:** Developers calling `POST /api/v1/transactional` need `"templateId": "tpl_..."` in one click. Present it as a compact `Copy ID` button (positioned left of primary `Save template`), not a raw 28-char string dumped in the top bar.
- **Transactional raw `tpl_...` fallback:** `TransactionalLookupPage` renders human template names by default and falls back to `tpl_...` (in `.mq-inline-mono text-xs`) only when a template was deleted. Keep this diagnostic fallback.
- **Contact Import `Finish later` vs. `Discard import`:** Both actions are intentional — `Finish later` leaves the uploaded CSV staged in `Recent imports` (clearing `?importId` and unsaved mapping edits — never label it `"Save for later"`), while `Discard import` permanently deletes the staged upload and rows. Hide `Recent imports` while loading and when empty (`imports.length === 0`).
- **API key scopes visible in Settings:** Exact API scope strings (`transactional:send`, `contacts:write`) stay visible for security audits, rendered as 4px monospace `SquareChip`s capped at 4 + `+N more`.
- **Instance Organizations raw `org_...` IDs:** Keep visible in the instance-admin ops console because the search input explicitly searches by `org_` ID and admins correlate logs/billing by ID.
- **Providers default indicators:** Keep `Campaigns default` and `Transactional default` as `<SquareChip>`s on a spaced subline inside the `Name` cell (`mt-1.5 flex flex-wrap gap-1.5`) rather than adding a 5th/6th table column that cramps `768–1279px` screens.
- **Auth layout footer alignment:** `AuthLayout` shares one strict left edge from logo to form to footer, separated by a quiet `border-t border-kumo-hairline pt-5`.
- **Single row-entry pattern on tables:** Clicking a row's title opens its detail/editor and secondary actions live in `…`. Do not add redundant trailing `>` chevrons (Lists) or standalone `Edit` buttons next to `…` (Automations).
- **Error recovery buttons live inside their alert banner:** Place `Try again` directly inside error banners rather than detaching it below the banner.
- **Suppressions `Export CSV`:** Keep in the page header (hidden on load error).
- **Home overview caps:** Hard-capped at `5` recent campaigns, `5` top lists, and `4` domains so the screen never grows unbounded.
