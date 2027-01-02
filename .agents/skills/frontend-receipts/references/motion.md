# Disciplined UI Motion & Animation Performance

Load this reference when adding, polishing, reviewing, or removing UI animations, transitions, gestures, or scroll choreography.

## 1. Frequency × Purpose Gate & Mandatory Removal Zones

Motion must serve one of 4 concrete purposes: **spatial continuity**, **direct tactile feedback**, **focus guidance**, or **structural hierarchy**. Decorative motion on routine controls should be deleted.

- **Productive vs. Expressive:** Productive (crisp, fast, unnoticeable) governs routine product UI. Expressive motion (deliberate overshoot/softer settle) is budgeted to **at most 1 focal moment per screen** (hero, onboarding milestone, or major confirmation).
- **5 Mandatory `0ms` Removal Zones (zero animation):**
  1. Keyboard navigation & shortcuts (arrow-key roving focus, `J`/`K` selection, focus rings, shortcut tab flips).
  2. Command palettes & quick launchers (`⌘K`, instant search overlays, app switchers).
  3. High-frequency data entry (spreadsheet cells, bulk table checkboxes, rapid filter toggles, live feeds).
  4. Subsequent peer tooltips (`0ms` delay + `0ms` transition once any peer tooltip is already open).
  5. Decorative entrance loops, bouncing CTAs, and blocking splash intros.
- **Hover gate:** Scope hover animations inside `@media (hover: hover)` (or `@media (any-hover: hover)` for hybrid touch laptops) to prevent sticky hover on phones without breaking touch laptops with attached mice.
- **Remedial hierarchy:** Delete unnecessary motion → Reduce distance/duration → Fix easing → Fix origin & scale floor → Make interruptible → Move to compositor → Verify `prefers-reduced-motion`.

## 2. Duration, Easing, Springs & Interruptibility

| Interaction Class | Enter | Exit (`0.5–0.75×`) | Easing / Physics |
| --- | --- | --- | --- |
| Keyboard / instant controls | `0ms` | `0ms` | Instant state swap |
| Micro-feedback (`:active scale(0.97)`, hover tint, toggle) | `100–150ms` | `70–100ms` | `cubic-bezier(0.16, 1, 0.30, 1)` |
| UI overlays (popovers, menus, tabs, tooltips) | `150–250ms` | `100–180ms` | `cubic-bezier(0.23, 1, 0.32, 1)` |
| Drawers, modals, sheets, toasts (`>30%` viewport) | `200–350ms` | `150–240ms` | `cubic-bezier(0.23, 1, 0.32, 1)` or spatial spring |
| Route / View transitions | `150–250ms` | `150–220ms` | `≤300ms` morph cap |
| Backdrop scrim | `200–350ms` | `150–200ms` | Critically damped / opacity ease-out |

- **Easing bans:** Avoid CSS built-in `ease-out` (sluggish initial velocity) and ban `ease-in` on enters and in-place exits (reserve `ease-in` strictly for full-edge off-screen ejections `≥200px`). Use `linear` only for spinners, shimmers, and scroll-driven timelines.
- **Spatial vs. Effects springs (M3 split):**
  - *Spatial springs* (position/size/rotation): M3 Standard Fast (`k=1400, ζ=0.90`, `~155ms`), Default (`k=700, ζ=0.90`, `~219ms`), Slow (`k=300, ζ=0.90`, `~334ms`).
  - *Effects springs* (opacity/color/elevation): **Always critically damped (`ζ=1.0`, `0%` overshoot)** — Fast (`k=3800`), Default (`k=1600`), Slow (`k=800`).
- **Origin & scale floor:** Anchor trigger-bound popovers/menus to their trigger (`--radix-*-content-transform-origin` / `--transform-origin`). Enter 2D surfaces from **`scale(0.92–0.97)` + `opacity: 0`** (ban uniform 2D `scale(0)` pops; **1D `scaleX(0→1)` / `scaleY(0→1)` IS allowed** for GPU progress bars, tab underlines, and bar fills).
- **Interruptibility & gestures:**
  - Prefer CSS transitions (or live JS springs for drags/rapid retargeting) over `@keyframes` on toggleable controls (`@keyframes` jumps back to `0%` on interruption).
  - Track drags 1:1 with raw `transform` (never springs during track, never inherited parent CSS variables which trigger descendant style-recalc storms); seed release springs with actual release velocity (zero velocity if pointer rested `>50ms`; handle `pointercancel`).
  - On closed popovers/menus animated via `opacity: 0`, also transition `visibility: hidden` so hidden elements cannot receive `Tab` focus.
  - On WAAPI, call `animation.commitStyles()` + `animation.cancel()` on finish to avoid `fill: 'forwards'` memory leaks.

## 3. Choreography & Modern Platform APIs

- **Stagger caps:** `20ms` dense tables, `30–50ms` menus/grids (`≤60ms`/item), capping **total stagger spread at `≤200–250ms`** (e.g., `min(i, 6) * 35ms` or asymptotic `200 * (1 - e^(-0.25*i))`). Never stagger primary navigated content, live feeds, re-renders, or large tables.
- **View Transitions API:** Keep document-scoped transitions `150–250ms` (blocks pointer events while active), never await slow network fetches inside the update callback, wrap SPA framework state changes in `flushSync()` / `await nextTick()` / `await tick()`, set `object-fit: cover` on `::view-transition-old/new` to prevent stretching, restore focus in `updateCallbackDone`, and clean up dynamic `view-transition-name` in `finished.finally()`.
- **`@starting-style` & `allow-discrete`:** Place `transition-behavior: allow-discrete` *after* the `transition` shorthand (shorthand resets it), include `overlay allow-discrete` when animating `<dialog>`/`[popover]` top-layer exits so the element stays in the top layer until the exit finishes, and keep a plain fallback `transition` line ahead of it because Firefox lacks `display` discrete transitions.
- **Scroll-driven animations (`scroll()` / `view()`):** Place `animation-timeline` and `animation-range` *after* the `animation` shorthand, keep resting visible styles outside `@keyframes`, use `linear` easing, and gate inside `@supports (animation-timeline: view())` + `@media (prefers-reduced-motion: no-preference)`.

## 4. Compositor Frame Budget & `will-change`

- **Universal GPU compositor properties:** `transform` (`translate`, `scale`, `rotate`), `opacity`, and `offset-*`. Ban animating layout properties (`width`, `height`, `top`, `left`, `margin`, `padding`, `gap`, `font-size`) and `transition: all`.
- **Paint & filter caveats:** Avoid animating `blur()` or `backdrop-filter` radius (falls back to main thread and invalidates cached surfaces) or large-surface `box-shadow` (for large cards, animate `::after` `opacity` inside `isolation: isolate`; small single controls can transition `box-shadow` directly). Avoid animating inherited CSS variables on ancestors.
- **`will-change` discipline:** Off by default (CSS transitions/WAAPI auto-promote). Each promoted layer costs `W × H × DPR² × 4 bytes` VRAM and creates a stacking context + `position: fixed` containing block. Apply transiently via JS *only* for measured drag/rAF bottlenecks and clear to `auto` once `el.getAnimations().length === 0`.

## 5. Reduced Motion (Opt-In Progressive Motion Standard)

- **WCAG 2.2 criteria:** `2.3.1` (`≤3` flashes/sec), `2.2.2` (Pause/Stop/Hide on auto-motion `>5s` even without reduced motion), `2.3.3` (interaction motion), plus W3C WCAG PR #4040 (**blur transitions are no longer exempt** — only pure `color` and `opacity` remain exempt).
- **Standard pattern:** Author fully visible resting states (`opacity: 1; transform: none`) and calm `100–150ms` opacity crossfades (or instant swap) as the **default baseline**. Wrap ALL spatial travel (`translate`/`scale`/`rotate`), `blur` transitions, staggers, `scroll-behavior: smooth`, `@view-transition`, and `animation-timeline` inside **`@media (prefers-reduced-motion: no-preference)`**.
- **Never** use `* { animation-duration: 0s !important; transition-duration: 0s !important; }` (deadlocks `transitionend` unmount hooks, freezes spinners, and strands elements invisible if visible styles live only in `@keyframes to {}`). Slow/fade spinners instead of freezing them, and listen to `matchMedia('(prefers-reduced-motion: reduce)')` `'change'` events in JS.

## 6. Specialized Motion Workflows

Select the workflow that matches the user's request — never mix subtraction-only cleanup or read-only opportunity discovery with unrequested edits.

### A. Find Animation Opportunities (Read-Only)
When asked *"what could be animated here?"* or *"make this feel more alive"*, do **not** edit code — inspect components/routes and propose only high-value additions:
1. **Hunt 5 genuine continuity gaps:** (a) abrupt popovers/drawers/dialogs popping in without trigger origin, (b) segmented tabs/active indicators jumping across tracks without sliding continuity, (c) list/filter insertions or deletions teleporting siblings, (d) stateful micro-controls (copy checkmark, toggle thumb, disclosure chevron, async button swap) giving zero tactile feedback, (e) view/step swaps losing directional orientation.
2. **Explicitly reject everything that should stay `0ms`:** list the candidate surfaces you intentionally *rejected* (all 5 Mandatory `0ms` Removal Zones, primary reading content, live feeds, decorative ambient loops) so the user sees restraint.
3. **Output exact specs:** for each approved opportunity, give `file:line`, `trigger`, `purpose` (one of the 4), exact `property`, `duration/spring`, `easing`, `transform-origin`, `interruption rule`, and `prefers-reduced-motion` fallback.

### B. Remove Motion (Subtraction-Only)
When asked *"feels slow"*, *"over-animated"*, or *"tone down the motion"*, **only subtract** — never add new animations or spend cycles retuning decorative motion that should be deleted:
1. Delete animations inside all 5 Mandatory `0ms` Removal Zones, unrequested entrance staggers on navigated content, blocking splash/reveal delays, and decorative hover/float/pulse loops.
2. **Clean up every trace left behind:** remove orphaned exit-delay state (`isClosing`, `shouldRender`, `setTimeout` unmount timers), dead `onTransitionEnd`/`onAnimationEnd` handlers, unused `@keyframes`, stray `will-change`, redundant wrapper `<div>`s created solely for animation, and unused animation-library imports.
3. Verify zero broken unmount/focus flows and run `frontend.py lint` + `verify` (`diff` before/after).

### C. Multi-Part Choreography Playbook
When coordinating 2+ moving elements (hero entrance, icon + pill + label, drawer + content, list removal, view swap):
- **Pick 1 primary actor and anchor the frame:** keep container chrome, nav bars, and background chrome still so motion reads as one gesture instead of competing parts.
- **Overlap by `20–40%`:** start the next element while the prior one is still decelerating (never sequential end-to-end chains that feel sluggish/mechanical); keep total entrance completion `≤450ms` (`≤250ms` in `Operate`).
- **View swaps inside a container:** crossfade overlapping content (`position: absolute` exiting layer / `popLayout`) when sizes match; use exit-before-enter (`exit 80–120ms → enter 150–200ms`) only when geometries collide. Animate container height/width only via compositor-friendly FLIP/scale or short `180ms` transitions (never animating `height` inside dense lists).
- **Sibling-gap closure on delete:** fade/scale the removed row (`80–120ms`, `scale(0.97)`) while siblings smoothly slide into place (`150–200ms` ease-out); never leave a dead gap waiting for a slow exit.

### D. Codebase-Wide Motion Audit → Prioritized Fix Plan
When auditing motion across a whole repo (read-only unless asked to fix), run `frontend.py lint` first, inspect custom JS/CSS animations, and group findings into 4 ordered execution waves:
1. **Wave 1 (Blockers — Perf & A11y):** layout-property animations (`height`/`width`/`top`/`left`/`transition: all`), missing `prefers-reduced-motion`, `0s !important` kills, blur/backdrop-filter animations, WCAG 2.2.2 auto-motion `>5s` without pause.
2. **Wave 2 (Subtraction):** animations inside the 5 Mandatory `0ms` Removal Zones.
3. **Wave 3 (Correctness):** uninterruptible `@keyframes` on toggles, `scale(0)` pops, missing popover `transform-origin`, non-dismissible hidden focusable popovers, stale WAAPI `fill: 'forwards'`.
4. **Wave 4 (Craft):** asymmetric exit timing (`0.5–0.75×`), easing upgrades, stagger capping, and sibling choreography polish.
