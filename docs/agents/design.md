# Designing and building UI

Mailquilt's first product principle is polish that matches the paid tools (`docs/product.md`). A screen that is clean but generic doesn't meet it. This page sets the bar, the process, and the checklist every UI change passes before it's called done.

Settled visual and UX decisions live in `docs/agents/design-decisions.md`. Check it before proposing any redesign or removal so new passes don't undo intentional work.

## Rule precedence

When design skills or defaults disagree, resolve conflicts in this order:

1. **Mailquilt docs** (`docs/agents/design.md`, `docs/agents/design-decisions.md`, `apps/dashboard/README.md`) — always win.
2. **`kumo-design` skill** — component defaults and styling rules, except Mailquilt's documented overrides (`16px` touch inputs, lightweight `<pre>` over Shiki, `QuiltStatusBlock`/`SquareChip` instead of Kumo `Badge`).
3. **`frontend-receipts` skill** — brownfield discovery (`frontend.py inspect`), static CSS/a11y/motion/security linting (`frontend.py lint --brownfield`), UX/data-viz/motion craft, and live Chrome verification (`frontend.py verify`) for public pages and general UI; never overrides Mailquilt's two-tone Space Grotesk titles, quilt grammar, Post Office marketing system, or settled layouts.

## The bar

- **Start from a concept, not from components.** The brand already has one: a quilt of envelope blocks, sent through your own provider. Carry it through type, layout, illustration and motion. A stock sidebar plus a checklist plus a card grid is not a design on its own.
- **Every screen has one job.** Before drawing it, write down who arrives there, in what state, what they need to know, and what they do next.
- **Content is design.** Every heading, label and sentence is specific and true. Name things the way users think of them, in `GLOSSARY.md` terms. For empty states, error messages, destructive dialogs, forms, CTA wording, and lifecycle emails, also follow Surface 5 and the Five Tone Red Zones in `docs/agents/editorial.md`.
- **Never promise what isn't built.** A section that doesn't work yet is shown as coming, or left out. It is never filled with placeholders that look real.
- **Never draw a guess.** A screen waits for what it needs rather than drawing a state and changing it a moment later. "Not loaded yet" is never shown as "you have none".
- **Ask "would a senior designer sign this?",** not "is it clean?".

## Process

1. **UX first (with no "UI later" debt).** Check existing workspace and `@mailquilt/*` packages (`package.json`) before designing new components or templates from scratch. Write down the screen's job, who arrives and in what state, every state it has (loading, empty, error, success, disabled, role variants), and its copy, before any styling. UX changes must follow Mailquilt's visual grammar, design tokens, and UI lint rules in the same pull request — never ship visual regressions assuming a later UI audit will clean them up.
2. **Mock up every state up front, then stop.** Every new screen, component, menu, dialog or sheet is shown as **rendered PNG mockups** before it is built: desktop and phone (`1440` and `390` px), light and dark, **every key state from step 1 in v1** (never a single happy-path view). When mocking an existing route, inspect its actual TSX/CSS first and reuse its real layout primitives (`.mq-section`, Kumo card `Radio.Group`, `FormField` inline errors without duplicate alert banners) — never invent a parallel layout. Never hand the maintainer raw HTML files as mockups. For redesigns of existing screens or multi-screen comparisons, generate a **single self-contained HTML Review Studio** (all screenshots and fonts embedded as `data:` URIs so it works offline over `file://`) with **Before vs. After** views, click-to-pin feedback export, and an independent critic's verdict naming where **Before** is stronger. After revising mockups from maintainer feedback, run **one automatic independent UI/UX critic pass** on the revised deck before asking for final build sign-off. **Hard stop before coding:** never create implementation branches or worktrees until the maintainer explicitly approves building (phrases like _"will see mockup and decide"_ mean mockups only). This holds on a `ready-for-agent` ticket too. Only copy, spacing and token changes inside an existing component skip this step.
3. **Pre-edit second-opinion + sibling sweep (multi-screen changes).** Before implementing a multi-screen UI/UX fix plan, run a codebase-wide sibling pattern sweep and an independent second-opinion critique on the proposed fixes to catch flawed proposals and missed sibling sites upfront.
4. **Inspect installed libraries and question every default first.** Before designing or mocking any widget (charts, date pickers, drawers, dialogs, selects), inspect `apps/dashboard/node_modules/@cloudflare/kumo/dist` and `apps/dashboard/src/layout/` so you reuse existing Kumo/Mailquilt primitives instead of hand-rolling parallel ones. For each Kumo component the design uses, check how it renders on a phone, where it sits, its type sizes, its focus and its motion. Keep a default only when it is right for this screen, and say which ones you kept. Defaults that cost a round on #6, the redesign (#69), and post-v0.8 sweeps:
   - Kumo pins `Dialog` near the top of the window, and `LayerDialog` puts its desktop card inside the phone drawer.
   - `LayerDialog` focuses its own frame when it opens, not its field, and takes no `initialFocus` or `finalFocus`, nor does Kumo's `Dialog`.
   - `LayerDialog`'s window has no z-index, so above the dark scrim it would sit under it, and its body keeps its padding when empty.
   - Kumo's dialog backdrop is a pale wash that greys out the ink frame. Overriding its `opacity` stops its fade; override only its colour.
   - Kumo's loading `Button` disables itself, and the browser then drops keyboard focus to the page, even inside a dialog.
   - A dialog given a new `key` in the same render that opens it mounts already open and skips its entrance; one keyed by `open` unmounts as it closes and skips its exit. Use `useDialog` (`src/layout/action-dialog.tsx`).
   - Kumo inputs are 14px at every size, so Safari on iPhone and iPad zooms into them.
   - Menu radio items stay open after a click (`closeOnClick` is off).
   - A loading `Button`'s accessible name includes its spinner's label.
   - Kumo bundles its own copy of Base UI, so importing `@base-ui/react` ships a second one.
5. **Build** with the dashboard's tokens and building blocks (`apps/dashboard/README.md`, "Design"). Use `docs/agents/design-decisions.md` for settled patterns and the `kumo-design` skill for component rules.
   - The picked mockup is the visual spec. The build, or a later move onto Kumo, matches it screen by screen, and any visible difference fails unless it's named as better. Don't redesign while porting.
   - Use Kumo where it serves the design, at its default sizes, with the smallest override that works. Never wrap content in a Kumo container, such as `LayerCard`, just because it's there.
   - Never use Kumo `<Badge>` (`rounded-full` pills) — use `QuiltStatusBlock` or `SquareChip`.
6. **Review** against `kumo-design`, `frontend-receipts` (`frontend.py lint --brownfield` / `--git-diff`), the anti-slop rubric below, and the checklist below. Where a rule is deliberately broken, the code or `docs/agents/design-decisions.md` says why. A correctness review (`review-receipts`) is not a design review.
7. **Make the evidence and look at it, to find faults.** Before calling UI done, run `bun run verify:pr` (which runs the UI lint and CSS token checks) and produce and inspect:
   - screenshots at 320, 390, 768, 1024, 1280×720, 1440, 1920 and 2560 px wide (plus `844×390` mobile landscape and `200%` text-scale zoom for full audits), in light and dark, for every state, including errors and stress-test data (80-char emails, long names, high counts);
   - automated DOM/geometry checks from the `dashboard-screens` skill: computed WCAG AA text contrast (`>= 4.5:1` normal / `>= 3:1` large), `>= 16px` touch inputs (portrait and landscape), horizontal toolbar/control height parity (`<= 2px` delta) and icon-button row alignment (`iconRowMisalignments`), `scrollWidth <= clientWidth` on both the page and open dialogs/sheets (`overlayOverflows`), and adjacent dual-border detection;
   - every dialog, sheet and menu open, on a phone and on desktop, using populated fixtures (never empty-state-only captures when an edit/detail screen exists), `--expect-visible` in-viewport assertions so labels always match the screenshot, and `--interact` chart/hover probes when touching charts or interactive surfaces;
   - a frame-by-frame recording of the screen loading with 120 ms of network latency, in which nothing already drawn moves or changes;
   - focus and keyboard paths checked in a real browser with real clicks and keys. Component tests run in happy-dom, where a scripted click doesn't move focus as a person's does;
   - motion, such as every open and close animation and scrim fade, checked frame by frame in the working build.

   While you iterate, shoot only the state you changed, at 390 and 1440 px. Shoot the full set on the **actual built dashboard** when the build is finished (static pre-build mockups do not satisfy post-build verification — use `capture-built.mjs` in worktrees when Postgres isn't booted, or `screens.mjs` against a live server), before the design review in step 8, and again for any state a review fix changes. For multi-screen reviews (or before cutting a release when 5+ UI PRs landed since the last tag), pack the captures into a single self-contained Review Studio `index.html` using `dashboard-screens` (`build-review-studio.mjs`) with an interactive click/hover sweep so sibling screens are compared side-by-side.

   The `dashboard-screens` skill makes all of these for `apps/dashboard` (using Mailquilt's contract-validated fixtures); use `frontend-receipts` (`frontend.py verify` / `lint`) for `apps/docs` public pages, static a11y/CSS/motion checks, and non-dashboard surfaces. Tests passing is not evidence of design, and neither are screenshots alone: on the redesign (#69) several bugs passed in screenshots and showed only in the working build.

8. **Get a fresh design review.** Give a reviewer agent that hasn't seen your work this page, `docs/agents/design-decisions.md`, the brand docs, the `kumo-design` and `frontend-receipts` skills, the code and the evidence, but not your conclusions. Explicitly ask the reviewer to inspect **visual symmetry across sibling elements on the same screen and adjacent screens** (e.g., stacked chart headers, tab hairline clearance, header buttons vs. `⋯` menu duplicates, `Save changes` label parity, inline banners vs. `useProblemToast`) — not only the PR's bullet list. Fix each finding or say why it stays. On #6 this found seven defects the author's own review had passed.
9. **Sync the active spec and report what was checked — and what was NOT verified — in the pull request:** update `docs/agents/design-decisions.md` **in place** (editing or replacing superseded rules rather than appending conflicting history) so the active spec stays concise, list each checklist item with what showed it, what the design review found, what changed, and an explicit **"Not Verified / Blind Spots"** list (any unseeded state, browser not run, or fix not re-photographed). Images go in only when a human reviewer needs to see a visual change, such as a before and after; attach them by hand. The value is in making and inspecting them, not in attaching them.

## Mailquilt anti-slop rubric

Treat "looks clean" as suspicious. Actively reject these patterns that have repeatedly crept into AI-authored UI passes here:

- **Box-in-box `LayerCard` walls** wrapping ordinary sections, forms, or read-only rows inside a page that is already an inset card.
- **Dense miniature preview card grids** (e.g. 6 scaled-down full HTML emails fighting for attention on one screen). Show a calm list/split pane with **one full-size legible preview at a time**.
- **Rounded pill badges (`<Badge>`, `rounded-full`)** or round status dots clashing with Mailquilt's square quilt blocks and 4px `SquareChip`s.
- **Chunky left-border selection stripes** (`border-l-3` / `3px` solid bars) instead of `bg-kumo-tint` + subtle inset hairline.
- **Stacked dual hairlines** (`border-y` inside `SettingsSection`, or missing `last:border-b-0` on rows above a section divider).
- **Ragged `flex-wrap` stat grids** where 4 metrics misalign into uneven rows or 3+1 orphans on phones (use CSS Grid).
- **Mismatched sibling control heights** on the same toolbar or input row (e.g. `44px` phone input beside a `36px` button, or `h-8` segmented tabs beside an `h-9` input).
- **Template copy tells:** middot chains (`A · B · C`), prose em-dashes (`—`) or arrow glyphs (`→`/`←`) inside UI labels, raw internal jargon (`BYO`, `max depth 2`), or redundant headings repeated right under an active tab.

## Brand

The official logo kit is in `docs/brand/` (see its README). Copies of the files the dashboard uses are in `apps/dashboard/public/` and `apps/dashboard/src/brand/`. Use these files as they are; never redraw, recolour, stretch or rearrange the logo.

- **Colours:** ink `#111113`, accent `#D4380F`, quilt grey `#71717A`. The dashboard's light and dark values for each live in `apps/dashboard/src/styles.css`.
- **Type:** Space Grotesk for display headings, Instrument Sans for everything else.
- **The frame:** every signed-in page is one light block set into the plain ink frame; the quilt is kept for the sign-in pages. Page titles use the wordmark's two tones ("Contacts **12,480**"). The navigation uses one icon per page from `apps/dashboard/src/icons/icons.tsx`: the current page is highlighted, and an unbuilt page has a dimmed icon and "Soon".
- **Primary actions are ink.** The accent is close to error red, so it is kept for brand moments (the logo, the quilt, a cost) and the single next step.
- **Destructive confirmations are danger red.** The button that confirms something that can't be undone, such as deleting a connection, is danger red (`ActionDialog`'s `destructive`), so the final step is the strongest warning, as the red menu item before it was. It is flat `--mq-danger-button` (`#b91c1c`, 6.5:1 with white), not Kumo's lighter gradient, and not the accent.
- **Quilting stays in the pictures; the words stay plain.** No sewing puns in the copy.

## Review checklist

Run this on every UI change, and explain each finding in plain words: what a user would see go wrong, not only the name of the rule.

1. **UI states:** loading, empty, error, success and disabled are all handled. Try long names and emails, missing data, back and refresh, redirects and double submits.
2. **Accessibility (WCAG 2.2 AA):**
   - One `<main>` per page and a sensible heading order.
   - Every control has a name and a label. Errors are tied to their fields and announced.
   - Keyboard focus is visible, and everything works with keys alone.
   - When the focused element becomes inert or unmounts, such as the phone navigation or a menu closing, or Try again swapping for a loader, focus moves somewhere on purpose. Otherwise it drops to the page, and a keyboard user starts again from the top. Review caught this four times on the redesign (#69).
   - Text contrast is at least 4.5:1; icons and borders at least 3:1.
   - Targets are at least 24 px.
   - Motion respects reduced motion. Decorative graphics are hidden from screen readers.
3. **Responsive:** the widths above, with no sideways scroll. A page that reads as one column, such as a form or settings, is capped at the form width and centred on wide screens, never left-aligned with an empty gap on the right. Table pages, such as Contacts, Lists and Providers, keep the page's full width.
4. **Theming:** light and dark both use design tokens. No hard-coded colours or one-off sizes; add a token instead.
5. **Reuse and structure:**
   - Repeated markup or logic becomes one component or hook.
   - Each component has one job, a small props API, and no dead code.
   - Names say what things are.
6. **React and types:** no needless casts. Effects clean up and have the right dependencies. Keys are stable, and hooks follow the rules.
7. **Performance:** watch what each font, icon set and library adds to the bundle. A new dependency states its cost: the gzipped JavaScript total from a build before and after. Avoid needless re-renders. Animate `transform` and `opacity` only.
8. **Privacy and security:** no personal data in URLs or logs. External links use `rel="noopener noreferrer"`. No open redirects.
9. **Copy:** plain and true, with the same name for an action everywhere it appears. Nothing on screen promises a feature that doesn't exist.
10. **Tests:** behaviour tests at the right level (`docs/agents/testing.md`), each seen failing without its code.

Check each finding against the code before reporting it. For an independent read, give a fresh reviewer the code and this checklist, not your own conclusions.
