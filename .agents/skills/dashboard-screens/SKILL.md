---
name: dashboard-screens
description: Screenshots, automated DOM/geometry audits, load recordings, and self-contained HTML Review Studios for the Mailquilt dashboard, as required by docs/agents/design.md before UI work is done. Use whenever you change, mockup, or review anything in apps/dashboard, or are asked for screenshots, the screenshot matrix, phone screenshots, dark mode screenshots, a load recording, a filmstrip, Before/After comparisons, or a Review Studio HTML.
---

# Dashboard screens

Produces the visual and automated DOM evidence required by `docs/agents/design.md`:

- **Zero-DB post-build capture harness** (`capture-built.mjs`): serves the actual built `apps/dashboard/dist/client` on an ephemeral local port with contract-valid Playwright `/api/*` mocks, runs `audit-dom.mjs` on every route/viewport/theme, and builds an offline Review Studio — **no Postgres or `apps/server` needed**, ideal for worktree workers verifying built UI PRs.
- **Screenshot matrix against a live server** across desktop, tablet, phone, short-laptop (`1280x720`), and landscape (`844x390`) widths in light and dark modes (`screens.mjs`).
- **Automated DOM & pixel-geometry audit** (`audit-dom.mjs`, built into `screens.mjs --audit true` and usable from Playwright Chromium/WebKit): checks page and dialog/sheet overlay horizontal overflow (`overflowPx`, `overlayOverflows`), WCAG 2.2 AA text contrast (`oklch`/`rgb`/`color-mix` normalized via Canvas 2D), `<16px` touch inputs on portrait & landscape phones (iOS Safari zoom), horizontal sibling control height parity (`<= 2px` delta) and icon-button row alignment (`iconRowMisalignments`), stacked/touching dual hairlines, `<24px` interactive targets, stray `rounded-full` pill badges, and AI-slop DOM tells.
- **120ms-latency load filmstrip** (`filmstrip.mjs`) to catch layout shift and mid-load flashing.
- **Self-contained offline HTML Review Studio** (`build-review-studio.mjs`, or `screens.mjs --studio true`): embeds every screenshot (lossless WebP or PNG) and Mailquilt's Space Grotesk / Instrument Sans fonts directly as `data:` URIs so it works offline over `file://` with click-to-pin coordinate annotations, Before/After comparison, audit inspector, and Markdown feedback export.

The CDP scripts drive headless Chrome with zero extra dependencies. Set `CHROME_PATH` if Chrome isn't at its usual location.

## 0. Fast path: zero-DB post-build capture (no Postgres or server needed)

Use this in isolated worktrees or on any dashboard PR so post-build visual verification is never skipped:

```bash
S="$(git rev-parse --show-toplevel)/.agents/skills/dashboard-screens/scripts"
bun --filter dashboard build

# Render real built routes with contract-valid API fixtures + automated DOM audit + offline Review Studio
node "$S/capture-built.mjs" --out /tmp/built-review \
  --routes /,/providers/new,/templates \
  --widths 390,1280x720,1440 \
  --themes light,dark --mode hosted --studio

# Signed-out auth screens
node "$S/capture-built.mjs" --out /tmp/auth-review \
  --routes /sign-up,/sign-in --widths 390,1440 --mode hosted --signed-out --studio
```

Pass `--fixtures <custom-routes.mjs>` (exporting `handleRoute(route, url, defaultHandler)`) to override specific API responses for error, empty, or stress-test states, `--expect-visible <selector-or-text>` (e.g. `text=Recent deliveries`) to verify the intended target is actually visible inside the viewport (`✓ Verified in frame`), `--interact` to hover `<canvas>` charts and verify rendered bars never vanish on hover, and `--fail-on-issues` to exit non-zero on any DOM/contrast/height/overflow/in-frame/interaction defect. Default fixtures include populated Incoming Webhook (`/settings/webhooks/whk_01h455vb4pex5vsknk084sn02q`) and Provider Edit (`/providers/pcn_01h455vb4pex5vsknk084sn02q/edit`) records validated against `@repo/domain`.

## 1. Run the live app (for real end-to-end DB & 120ms load filmstrips)

In the background, from the repository root:

```bash
bun --filter dashboard build          # the server serves apps/dashboard/dist/client
(cd apps/server && bun --env-file=.env src/main.ts)
```

Wait for it with one command that ends when it answers (`until curl -fs localhost:$PORT/health; do sleep 1; done`). If another agent's app is running, give yours its own `PORT`, `APP_URL`, and database, set `MAILQUILT_URL` to match, and stop only your own server.

## 2. Sign in

A fresh database sends signed-out pages to first-run setup (`/setup`), creating a verified instance admin. Sign-in is rate-limited (5 tries/min per IP), so get a session once and reuse it:

```bash
S="$(git rev-parse --show-toplevel)/.agents/skills/dashboard-screens/scripts"
export MAILQUILT_SESSION=$(node "$S/session.mjs" --email you@example.com --password '…')
```

Seed any states the screen needs through the API with that cookie (empty, populated, long 80-char emails/names, errors).

## 3. Capture screenshots + run automated DOM/geometry audits

```bash
# Full matrix + automated DOM audit + self-contained Review Studio HTML
node "$S/screens.mjs" --out /tmp/shots --name home --path / \
  --widths 320,390,768,1024,1280x720,1440,1920,2560 \
  --audit true --studio true

# Fast iteration on one changed state
node "$S/screens.mjs" --out /tmp/shots --name home --path / --widths 390,1440 --audit true

# Interactive steps (click=<selector or text=Label>, type=<text>, press=Enter|Escape|Tab)
node "$S/screens.mjs" --out /tmp/shots --name new-org-error --widths 390,1440 --audit true \
  --step 'click=[aria-label^="Organization:"]' \
  --step 'click=text=New organization' \
  --step 'press=Enter'

# Error state (block an API call; --wait covers TanStack Query retries)
node "$S/screens.mjs" --out /tmp/shots --name session-failed --block '*/api/auth/get-session' --wait 3000 --audit true

# Frame-by-frame load recording with 120ms latency
node "$S/filmstrip.mjs" --out /tmp/shots --name home-load --path / --width 1280
```

Below 1024px, the sidebar is a full-screen sheet, so open it first before clicking items inside it:

```bash
node "$S/screens.mjs" --out /tmp/shots --name switcher-phone --widths 320,390 --audit true \
  --step 'click=[aria-label="Open navigation"]' --step 'click=[aria-label^="Organization:"]'
```

## 4. Build a self-contained HTML Review Studio (pre-build previews & multi-screen reviews)

Never hand the maintainer raw HTML files, hand-coded approximate HTML mockups imitating the dashboard, or an HTML page with relative `screenshots/*.png` paths (which fail to load over `file://` or isolated viewers). For pre-build previews, render through Mailquilt's **actual Vite + React + Kumo components** (and real `packages/api/src/public-pages/shell.ts` for public pages) backed by fixture data in a scratch preview harness with `auditDomInPage` telemetry attached — then pack captures with `build-review-studio.mjs`, which embeds every image and font directly as `data:` URIs and includes click-to-pin coordinate annotations + Markdown feedback export:

```bash
# From a custom Playwright audit manifest.json (multi-screen / multi-state / WebKit / CLS / 200% zoom)
node "$S/build-review-studio.mjs" --dir /tmp/review-studio --out /tmp/review-studio/index.html

# From any folder of rendered real-component PNG captures (<name>-<viewport>-<theme>.png)
node "$S/build-review-studio.mjs" --shots /tmp/preview-shots --out /tmp/preview-shots/studio.html --title "Preview Review"

# Before vs. After comparison studio from two folders of matching PNGs
node "$S/build-review-studio.mjs" --compare /tmp/before,/tmp/after --out /tmp/compare-studio.html --title "Before vs After"
```

When writing a custom multi-screen Playwright sweep (for complex mocked contract states, WebKit, or 200% zoom), import `auditDomInPage` from `$S/audit-dom.mjs` and pass it directly to `await page.evaluate(auditDomInPage)` so every capture gets the full overflow, WCAG AA contrast, `<16px` phone input, horizontal control height parity, dual-border, pill-badge, and AI-slop audit automatically.

## 5. Inspect to find faults (and report blind spots honestly)

Open every image yourself looking for what is **wrong**, not confirming that it works:

- **Automated audit output:** target `0px` overflow, `0` WCAG AA contrast issues, `0` `<16px` phone inputs, `0` toolbar height mismatches, `0` stacked dual hairlines, `0` pill badges, and `0` AI-slop signals.
- **Filmstrip:** after the first full frame, nothing may appear, disappear, move, or re-wrap when fonts or data arrive.
- **Phone & landscape:** dialogs are bottom sheets with full-width actions, fields are 16px, adjacent buttons match 44px input height, and nothing clips at `844x390` or `1280x720`.
- **Fresh review & Blind Spots receipt:** hand the code, `docs/agents/design.md`, `docs/agents/design-decisions.md`, and the evidence to a fresh reviewer, and always end your summary/PR with an explicit **"Not Verified / Blind Spots"** list naming any unseeded state, browser not tested, or fix not re-photographed.
