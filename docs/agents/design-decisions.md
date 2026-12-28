# Dashboard UI & UX Design Decisions (Active Spec)

This is the active, scannable specification of settled visual and UX rules across Mailquilt's dashboard. Check it before proposing any redesign, relocation, or removal so new passes build on deliberate choices instead of undoing them. Reversing a settled rule requires naming why circumstances changed and getting maintainer approval.

> **Historical PR log:** Full per-PR rationale and superseded entries live in [`docs/agents/design-decisions-archive.md`](design-decisions-archive.md). Keep this file concise: when a new PR supersedes an older rule, **update or replace the rule in place** rather than appending contradictory history.

---

## 1. Visual grammar, surfaces & breakpoints

- **Quilt blocks & square chips (never pill badges):** Use `QuiltStatusBlock` and `SquareChip` (`4px` radius) everywhere. Kumo `<Badge>` (`rounded-full`) is banned via `oxlint`.
- **`LayerCard` boundaries:** Every signed-in screen already sits inside a rounded light canvas set into the ink frame. Use `LayerCard` only for bounded data tables (`TableRegion`), interactive checklists (`CampaignPreflight`, `SampleFirstCard`, SES readiness/preflight), and explicit destructive guardrails (`Delete organization`). Never wrap ordinary page sections, forms, tag groups, or read-only status rows in `LayerCard`.
- **Open sections, metric grids & hairlines:** Keep page sections open on the canvas with horizontal hairlines. Use CSS Grid (`4` columns desktop, `2×2` on `<40rem` phones) for summary stat strips—never `flex-wrap`. Never double-stack hairlines (`divide-y` with `last:border-b-0` inside `SettingsSection`).
- **Two-tone Space Grotesk titles & breadcrumbs:** Two-tone page titles (`Contacts 12,480`) are intentional brand grammar. Omit breadcrumbs on top-level sidebar destinations (including Contacts sub-items and `Tracking domain`); reserve `crumbs` for drill-down/create/edit pages.
- **Row selection:** Use `bg-kumo-tint` + inset `1px` `var(--color-kumo-line)` hairline (never a chunky `3px` left border stripe).
- **`rem`-aligned responsive breakpoints:** Never use pixel width media queries in TS/TSX or `styles.css` (enforced in `design-system.test.ts`). Use `MIN_SM_QUERY` (`40rem`), `MIN_LG_QUERY` (`64rem`), `MIN_XL_QUERY` (`80rem`), `MAX_BELOW_SM_QUERY`, `MAX_BELOW_XL_QUERY` (`src/layout/virtual-list.tsx`), and key mobile-bar shell offsets off `:has(.mq-frame-bar)`.
- **Dark-mode contrast tokens:** Selected dark radio cards use `--color-kumo-tint` (`4.84:1` AA, not `--color-kumo-fill-hover`). Dark-surface `.mq-frame` / `.mq-frame-bar` declare `--text-color-kumo-danger` so sidebar danger labels (`Suspended`) stay AA in light and dark mode.

---

## 2. Controls, inputs, buttons & loading states

- **Touch input sizing (`16px` / `44px`):** Touch inputs are always `16px` (`max-sm:text-lg pointer-coarse:text-lg`) to prevent iOS Safari auto-zoom. Never pair `<Input>` with `.mq-inline-mono`. Small `<Input>`s (`size="sm"`/`"xs"`) must pair `max-sm:text-lg` with `max-sm:h-11` and `pointer-coarse:text-lg` with `pointer-coarse:h-11` (enforced in `design-system.test.ts`).
- **Adjacent control height parity:** Controls on the same horizontal row match painted height (`h-9` / `36px` or `h-8` / `32px` desktop; `44px` phone/touch beside `44px` inputs) and outer `1px` `ring` geometry (wrap scrollable segmented `Tabs` in `-m-px max-w-[calc(100%+2px)] p-px`). Row-remove `×` icon buttons beside `h-9` inputs use `size-9.5 max-sm:size-11.5 pointer-coarse:size-11.5` (matching `TemplateVariablesPanel`).
- **Phone button sizing & centering:** Full-width mobile buttons (`max-sm:w-full` / `max-sm:flex-1`) must include `max-sm:justify-center` (enforced in `design-system.test.ts`). Compact desktop `size="sm"` buttons stretched to `40px`/`44px` on mobile must bump text to `14px` (`max-sm:text-base` / `pointer-coarse:text-base`). Render `SettingsSection` footer buttons directly (as a fragment, not wrapped in a `<div>`) so `.mq-form-end` applies centered `44px` mobile styling.
- **Width-stable loading buttons (`BusyButton`):** Never pass Kumo `<Button loading={...}>` (enforced in `design-system.test.ts`) and never swap visible button text to `"Saving…"` / `"Trying again…"`. Use `BusyButton` / `BusyButtonContent` (`src/layout/busy-button.tsx`) and `ActionDialog` submit buttons, which overlay a centered `currentColor` spinner in a `1×1` CSS Grid over invisible resting content (`0px` width delta, focus preserved, `aria-busy`, `sr-only` `busyLabel`).
- **Wrapped Kumo primitives (enforced via `oxlint`):**
  - `Radio` / `RadioGroup` / `CardRadioGroup` (`src/layout/radio.tsx`) — left-side indicators (`controlPosition="start"`) everywhere.
  - `Tabs` / `UnderlineTabs` (`src/layout/tabs.tsx`) — non-clipping underline tabs (`mt-6` panel wrapper) and segmented tabs (size `.mq-auto-tabs` to content with `w-fit self-start`).
  - `Table` (`src/layout/table.tsx`) — unified `13px` `font-medium` `text-kumo-subtle` on `bg-kumo-elevated`.
  - `LabeledSelect` (`src/audience/labeled-select.tsx`) — global `min-w-0 max-w-full` width bounds and opt-in `touchTall`. Never wrap `<LabeledSelect>` or `<SearchablePicker>` in `max-w-xs` (enforced in `design-system.test.ts`).
- **DropdownMenu & Select popups:** Pass `href` (never `render=`) on navigation `<DropdownMenu.Item>`s. Separate `variant="danger"` items with `<DropdownMenu.Separator />`, include icons on action menu items, cap non-switcher popups at `min(20rem, var(--available-height))`, and elevate portaled popups (`z-62`) above both `[role="dialog"]` and `[role="alertdialog"]`. Never duplicate an already-visible top-bar button inside `⋯` on the same breakpoint.
- **Copyable URLs & code blocks:** Use `CopyableUrlRow` (`src/layout/copyable-url-row.tsx`, `role="group"` on wrapper, single-line ellipsis by default, `breakable` opt-in) for public/non-secret read-only URLs and `MaskedCopyAddress` for secret-token URLs. Use lightweight `<pre><code>` (no Shiki) with `min-w-0 max-w-full overflow-x-auto` (enforced in `design-system.test.ts`).
- **Consistent copy labels:** Standardize settings section submit buttons on **`Save changes`**. Use calm `variant="secondary" size="sm"` for table/list row actions (`Remove`, `Unsubscribe`, `Revoke`).

---

## 3. Dialogs, overlay sheets & error feedback

- **Modal dialogs (`ActionDialog` / `LayerDialog`):** Use `useDialog` (`src/layout/action-dialog.tsx`) for mount/exit stability. Keep `keepRootMounted` on delete dialogs that transition in-place to a `409 InUse` blocker (`DeleteListDialog`, `DeleteSegmentDialog`). `styles.css` constrains Base UI's `ScrollArea.Content` (`min-width: 0 !important; max-width: 100%`) around `.mq-dialog-body` so wide children never clip dialog borders or buttons (enforced in `design-system.test.ts`).
- **Overlay detail sheets (`Drawer.Root`):** Use flush-right desktop (`>=40rem`, `440–480px`, `swipeDirection="right"`, `border-l border-kumo-line`, `bg-(--mq-scrim)`) + swipeable phone bottom sheets (`<40rem`, `max-h-[86dvh]`, `swipeDirection="down"`, `36×4` handle, `40×40` `×`) for inspection/secondary drawers so tables and canvases never reflow (`TemplateVariablesSheet`, `TransactionalInspector`, `RunHistoryInspector`). Layer sheets at `z-55`/`z-56` strictly below sibling `ActionDialog`s (`z-60`/`z-61`), retain displayed content during exit transitions, and restore `finalFocus` cleanly. Keep Automations `StepInspector` docked (`.mq-auto-inspector`) for canvas editing.
- **Inline `<Banner variant="error">` vs. `useProblemToast`:**
  - Use **`useProblemToast`** (`src/layout/toast.tsx`) for refused single-click row/page actions (retries, replays, enable/verification toggles, session/invite revokes, pause/resume, exports, accepts, unsuspends) so errors never stack or push tables down.
  - Keep **inline `<Banner variant="error">` / `NoticeBanner`** for modal/page form submission errors, persistent entity/DNS/billing/SES alerts, and recovery banners with inline CTAs (`Try again`, `RecentSignInRequired`).
- **Shell banners:** Render via `NoticeBanner` / `ShellBanner` (inset rounded Kumo `<Banner>`, never flush full-bleed slabs), aligned to `.mq-setup-column` (`44rem`), `.mq-capped` (`54rem`), or full page width.

---

## 4. Navigation, sidebar & per-screen settled choices

- **Sidebar footer & update indicator:** Keep only org-scoped `Settings` (and hosted `Billing`) in `SidebarFooterNav` so `Tracking domain` stays above the fold on `1440×900`. Self-hosted `/instance` lives in `AccountMenu` (`Instance settings` for `instanceAdmin`), with a `6px` `--mq-accent` square pip on the top-right corner of `.mq-avatar` + `■ {latestVersion}` on `Instance settings` when an undismissed update exists, paired with the `.mq-capped` dismissible `UpdateAvailableBanner` at the top of `/instance`.
- **Single row-entry pattern on tables:** Clicking a row's title opens its detail/edit page (including Provider names on `/providers` for `admin`/`owner`, plain `<span>` for `member`); secondary actions live in `⋯`.
- **Charts & analytics (`/growth` and `/transactional?tab=analytics`):**
  - Lazy-load `@cloudflare/kumo/components/chart` + `echarts/core` (`echarts@6`) via `React.lazy` so non-chart routes pay `0 KB`.
  - Always normalize computed CSS Color 4 (`oklch`) tokens via `readChartColor` / `toZRenderColor` (`src/analytics/chart-colors.ts`, enforced in `design-system.test.ts`) and set explicit `emphasis.itemStyle.color` on bars so ZRender never erases hovered fills.
  - Reuse `<DateRangePicker />` (`src/layout/date-range-picker.tsx`, single-month `428px` desktop popover + phone `Drawer.Root` sheet with `Quick range` select) with viewer local IANA timezone (`Intl.DateTimeFormat().resolvedOptions().timeZone`, validated against Postgres `pg_timezone_names`).
  - Keep stacked chart headers symmetric (title + subtitle left, legend flush-right; collapsible `<Table>` disclosure left + optional drill-down link flush-right in `<figcaption>`). On `/transactional`, align `<DateRangePicker />` onto the `UnderlineTabs` row (`sm:min-h-[calc(2.75rem+1px)]`, `sm:pb-2`) for `0px` tab-switch jump.
- **Template Editor & `EmailClipMeter`:** Single calm `StudioTopBar` (`Templates /` inline title + unified status + `Save` / `Publish` with one primary ink CTA + `⋯` holding `Copy template ID`, `Versions`, `Use in campaign`, `Read the guide`). Code formats use a 50/50 `lg:grid-cols-2` split (`Subject` left; `Preview | Variables (N)` right; 1-row `PreviewToolbar` honoring light email canvas in dark chrome; `Write | Preview | Variables (N)` on phone). Visual templates open `TemplateVariablesSheet` (flush-right desktop / bottom sheet phone) with 3-row phone variable cards and deferred blank-row validation. `EmailClipMeter` renders a single surface everywhere: quiet tabular text when healthy, escalating to one `<Banner>` on warning/clipping (zero progress bar).
- **Onboarding, Billing, Domains & Providers:**
  - Home Setup is 2-track (`Campaigns` default vs. `Transactional API`, switched via footer link below Step 5), with Step 1 optional 4-tile goal picker (`null` default), inline `PostalAddressDialog`, and post-first-send `HomeOverview` (`WhatsNextStrip` 1/2/3-col grid without trailing arrows; self-hosted admin-only `SupportMailquiltStrip` only after first send and never with `What’s next`).
  - Hosted billing gates all mutating Billing Account CTAs on `organization.role === "owner" && account.isBillingAccountOwner`, supports 4 tiers (`Starter`/`Pro`/`Agency`/`Scale`), and keeps `New organization` dialog name-only.
  - Sending Domain live-check preflight stays advisory on stale checks (ADR 0020); Domain Connect 1-click DNS card appears when enabled while preserving manual DNS rows and self-hosted one-time token fallback; SES shows degraded health alerts (`SHUTDOWN`/`PROBATION`), bounce-loop preflight, and 5-part AWS brief; Cloudflare/Resend/Brevo SMTP presets carry `<SquareChip>Transactional only</SquareChip>`.
- **Intentional UX features (do not remove during cleanup):**
  - Transactional raw `tpl_...` fallback when a template was deleted; API key scope `SquareChip`s (4 + `+N more`); Instance Organizations raw `org_...` IDs; Contact Import `Finish later` vs. `Discard import` + CSV-only suppressions callout; Suppressions header `Export CSV`; Home overview caps (`5` campaigns, `5` lists, `4` domains); Automation `Simulate` hiding version toggle when clean live (`!hasUnpublishedVersionChanges`); `IncomingWebhookPage` framed masked `Signing secret` box + `LayerCard` `<Table>` `Recent deliveries`; Org-scoped `localStorage` via `src/layout/org-storage.ts`.
