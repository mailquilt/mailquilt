# Dashboard

The Mailquilt dashboard: a static single-page app built with TanStack Start (SPA mode), Cloudflare Kumo on Tailwind v4, and TanStack Query. It has no server of its own and talks only to the API through the typed client generated from `@repo/contract` (`src/api.ts`).

## Develop

```bash
bun run --filter server dev     # API on http://localhost:3000
bun run --filter dashboard dev  # Dashboard on http://localhost:3001
```

`vite dev` forwards `/api/*`, `/health`, `/images/*`, `/mcp`, `/.well-known/*`, and server-rendered public pages (`/abuse`, `/archive`, `/confirm`, `/legal/*`, `/onboarding-unsubscribe`, `/preferences`, `/public-signup-altcha.*`, `/public-signup-typo.*`, `/subscribe`, `/t/*`, `/unsubscribe`) to `http://localhost:3000` (`server.proxy` in `vite.config.ts`). Port `3001` is fixed: if taken, `vite dev` exits instead of picking another.

## Architecture & Shared Primitives

Design process, brand rules, and review gates live in [`docs/agents/design.md`](../../docs/agents/design.md); **per-screen settled UI/UX rules live in [`docs/agents/design-decisions.md`](../../docs/agents/design-decisions.md)** (single source of truth); logos live in [`docs/brand/`](../../docs/brand/).

- **Theme & tokens (`src/styles.css`):** Sets Kumo light/dark tokens (`data-theme="mailquilt"`), `text-display*` sizes, quilt radii, ink-frame tokens (`--mq-frame-*`), `--mq-scrim`, `--mq-warning-text`, `--mq-danger-button`, and `--mq-control-border` (`:focus-visible` halos). Kumo declares tokens unlayered on `:root`, so Mailquilt token overrides stay unlayered too.
- **Status blocks & chips (`src/brand/quilt-block.tsx`):** Use `QuiltStatusBlock` (12px quilt blocks), `StepBlock`, and `SquareChip` (`4px` radius). Kumo `<Badge>` (`rounded-full`) is banned via `oxlint`, and `src/design-system.test.ts` checks compiled Kumo tokens and forbidden utility patterns.
- **Icons (`src/icons/icons.tsx`):** Single icon module aliasing `@phosphor-icons/react` to Hugeicons in `vite.config.ts`/`vitest.config.ts` ([ADR 0013](../../docs/adr/0013-every-dashboard-icon-comes-from-one-module.md)). Never import `@phosphor-icons/react` or `@hugeicons/*` directly; `icons.test.tsx` catches missing Kumo icon mappings after upgrades.
- **Signed-out & signed-in shells:**
  - `AuthLayout` (`src/layout/auth-layout.tsx`) pairs the centered light form block with `FlyingGeeseQuilt` (`src/brand/flying-geese-quilt.tsx`). `SetupGate` redirects fresh installs to `/setup`.
  - `Frame` / `AppShell` / `SignedInApp` (`src/layout/{frame,app-shell,signed-in-app}.tsx`) set every signed-in page inside one light block in the ink frame (`Sidebar` `inset` variant on desktop; full-screen mobile drawer below `64rem`). `FrameLoading` and `PageLoading` prevent layout shift and never flash empty states before data loads.
  - `useOrganizations()` scopes API calls to `active.id` per tab ([ADR 0007](../../docs/adr/0007-tenant-endpoints-name-the-organization-in-the-path.md)); `OrganizationPatch` derives a stable 2×2 patch from org ID.
- **Page layout & forms:**
  - `PageFrame` (`src/layout/page-frame.tsx`) + `PageHeader` (`src/layout/page-header.tsx`) enforce shared gutters and two-tone display titles. Table pages run full width (up to `96rem`), form/settings pages cap at `--mq-form-width` (`54rem`, centered `.mq-capped`), and Home Setup uses `.mq-setup-column` (`44rem`).
  - Forms use TanStack Form + `@repo/domain` (`Schema.toStandardSchemaV1`), `noValidate`, `submitForm` (`src/forms/submit-form.ts`), `FormField` (`src/forms/form-field.tsx`, enforcing `16px` touch inputs to prevent iOS Safari zoom), and `SettingsSection` (`src/layout/settings-section.tsx`).
- **Wrapped Kumo primitives (enforced by `oxlint` & `design-system.test.ts`):**
  - `BusyButton` / `BusyButtonContent` (`src/layout/busy-button.tsx`) — width-stable spinner overlay (`0px` shift, focus preserved); never use Kumo `<Button loading>` or swap visible button text while submitting.
  - `Radio` / `RadioGroup` / `CardRadioGroup` (`src/layout/radio.tsx`), `Tabs` / `UnderlineTabs` (`src/layout/tabs.tsx`), `Table` (`src/layout/table.tsx`), and `LabeledSelect` (`src/audience/labeled-select.tsx`).
- **Dialogs, sheets, toasts & states:**
  - `ActionDialog` + `useDialog` (`src/layout/action-dialog.tsx`) wraps desktop `LayerDialog` and phone `Drawer.Root` with stable entrance/exit transitions, focus handoff, and flat danger-red confirms (`destructive`).
  - Secondary detail/inspection panels use flush-right desktop / bottom-sheet phone `Drawer.Root` (`z-55`/`z-56`, strictly below `ActionDialog` at `z-60`/`z-61`).
  - `useConfirmationToast()` and `useProblemToast()` (`src/layout/toast.tsx`) handle non-blocking confirmations and single-click action refusals; `NoticeBanner` / `ShellBanner` (`src/layout/notice-banner.tsx`) handle form/persistent banners; `Crash` (`src/layout/crash.tsx`) handles router errors; `EmptyState` / `LoadFailed` / `PatchLoader` (`src/layout/empty-state.tsx`, 300ms delay) standardize states.
- **Tables, URL state & virtualization:**
  - `DataTable` (`src/audience/data-table.tsx`, TanStack Table 9), `TableRegion`, `SelectionBar`, and `CursorPager` (`src/layout/{table-region,cursor-pager}.tsx`) keep filter/page state in URL search params decoded by Effect schemas ([ADR 0008](../../docs/adr/0008-long-collections-are-paged-by-id.md), [ADR 0012](../../docs/adr/0012-a-page-reads-only-the-search-its-route-decodes.md)) and restack cleanly on phones with explicit ARIA `row`/`cell` roles. Define `columns` once at module scope (reading row action state from row data) so re-renders never remount cells and close open row dialogs.
  - `VirtualList` (`src/layout/virtual-list.tsx`, `@tanstack/react-virtual`) and `SearchablePicker` (`src/layout/searchable-picker.tsx`) handle large lists and pickers with full keyboard/ARIA navigation.
  - `src/layout/org-storage.ts` namespaces per-organization `localStorage` keys.
- **Email preview & editor:** `MailquiltEditorHost` (`src/templates/mailquilt-editor-host.tsx`) hosts `<mailquilt-editor>` across Campaigns, Templates, and Automations; `EmailPreview` renders HTML inside `<iframe sandbox="allow-same-origin">` preserving light email colors in dark mode.

## Build

```bash
bun run --filter dashboard build
```

Outputs static files to `dist/client` (`index.html` SPA shell). `apps/server` serves them from boot-indexed memory/disk routes (`makeSharedPublicStaticRoutes`, `makeCachedDashboardStaticRoutes` in `apps/server/src/server.ts`) with precompressed `br`/`gzip` sidecars and strong `ETag`s. Extensionless non-API paths fall back to `index.html`; API routes live under `/api` ([ADR 0004](../../docs/adr/0004-api-routes-live-under-api.md)).

## Test

```bash
bun run --filter dashboard test
```
