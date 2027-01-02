# WCAG 2.2 AA/AAA & WAI-ARIA APG Engineering Beyond `axe-core`

Load this reference for accessibility audits, interactive widgets, keyboard navigation, forms, low-vision reflow, or high-contrast (`forced-colors`) work. Automated scanners (`axe-core`) catch only ~20–26% of WCAG 2.2 criteria — this reference covers the remaining ~75%.

## 1. WCAG 2.2 New & High-Impact Criteria (55 A+AA Criteria; `4.1.1` Removed)

- **SC 2.4.11 Focus Not Obscured (AA) / 2.4.12 (AAA):** Focused elements must never be 100% hidden by sticky headers, footers, chat widgets, or cookie banners (`AAA`: 0px hidden). Fix with `html { scroll-padding-top: var(--header-h); scroll-padding-bottom: var(--footer-h); }` and `Esc`-dismissible user overlays.
- **SC 2.4.13 Focus Appearance (AAA) + 1.4.11 (AA):** Require BOTH a `≥2 CSS px` perimeter area AND `≥3:1` contrast change (temporal `t0→t1`) AND `≥3:1` spatial adjacent contrast against the surrounding surface (`1.4.11`). A solid `2–3px` offset `:focus-visible` `outline` with `≥3:1` adjacent contrast satisfies `2.4.7`, `1.4.11`, and `2.4.13` simultaneously.
- **SC 2.5.7 Dragging Movements (AA):** Every drag/swipe interaction requires a **single-pointer** click/tap alternative (Move Up/Down buttons, destination menu, slider track click + steppers, `<input type="file">`). Keyboard-only alternatives do *not* satisfy `2.5.7`.
- **SC 2.5.8 Target Size Minimum (AA) / 2.5.5 (AAA):** Every target must fit `≥24×24 CSS px` (`34px` diameter for circles) OR satisfy 24px spacing clearance (`12px`-radius circle centered on target touches no neighbor target and no other undersized target's 24px circle), Inline prose link, UA Control, Equivalent, or Essential exception. Prefer `44×44px` on mobile/touch.
- **SC 3.2.6 Consistent Help (A):** Repeated help mechanisms (contact, chat, FAQ) stay in the same relative DOM order across pages at a given breakpoint.
- **SC 3.3.7 Redundant Entry (A):** Auto-populate or offer selection of data already entered in the same multi-step process; never clear valid inputs on validation error.
- **SC 3.3.8 Accessible Authentication (AA):** Never block paste or password-manager `autocomplete` on login/OTP fields; offer passkeys, magic links, or OAuth without cognitive puzzles.

## 2. Exact WAI-ARIA APG Keyboard & Focus Contracts (14 Widgets)

**Core rules:** Native HTML first (`<button>`, `<a>`, `<input>`, `<select>`, `<dialog>.showModal()`). One Tab stop per composite widget with Arrow keys inside. Use **Roving `tabindex`** (`0`/`-1`) for tabs/menus/toolbars/grids (DOM focus moves & auto-scrolls); use **`aria-activedescendant`** strictly when DOM focus must stay in a text input (combobox/`⌘K` — requires manual JS `scrollIntoView` and visual active ring). Never use positive `tabindex > 0`.

| Widget | Semantics & Focus Rules | Required Keys |
| --- | --- | --- |
| **1. Modal Dialog** | `<dialog>.showModal()` (or `role="dialog" aria-modal="true" aria-labelledby` + `inert` on background). Initial focus: Cancel (destructive), first input (form), or `h2[tabindex="-1"]` (long text). Restore focus to trigger on close. | `Tab`/`Shift+Tab` trap; `Esc` closes |
| **2. Drawer / Sheet** | Modal drawer = Modal contract + visible single-pointer close button (`2.5.7`). Non-modal = reflows main or collapses on `Esc`/blur (`2.4.11`). | Same as Modal (or `Esc` for non-modal) |
| **3. Popover** | `[popover="auto"]` supplies top-layer behavior only — add explicit `role` (`dialog`/`menu`/`listbox`). Non-modal; natural Tab order after trigger. | `Esc` + light-dismiss |
| **4. Tooltip** | `role="tooltip"` linked via `aria-describedby`. Never focusable; zero interactive children. Hoverable, persistent, and `Esc`-dismissible without moving pointer (`1.4.13`). | `Focus`/`Hover` shows; `Esc` dismisses |
| **5. Dropdown Menu** | **Site nav = Disclosure** (`<button aria-expanded aria-controls>` + `<ul hidden><a>`, normal `Tab`). **App Action Menu** = `role="menu"` + `menuitem`/`menuitemcheckbox`/`menuitemradio` (`tabindex="-1"`). | App menu: `Arrows` wrap, `Home`/`End`, `Right`/`Left` submenus, `A–Z` typeahead, `Tab` closes & exits, `Esc` restores trigger |
| **6. Tabs** | `role="tablist"` (`aria-orientation`) + `<button role="tab" aria-selected aria-controls>` (Roving `tabindex`) + `role="tabpanel" aria-labelledby` (`tabindex="0"` only if panel has no focusable children). | `Arrows` wrap, `Home`/`End`; auto-activate only if instantaneous, else `Enter`/`Space` |
| **7. Accordion** | `<h2-h6><button aria-expanded aria-controls>` (button is sole child of heading); `aria-disabled="true"` if uncollapsible. | Standard `Tab` across headers & open content (`Enter`/`Space` toggles) |
| **8. Combobox** | `role="combobox"` on input + `aria-expanded` + `aria-controls` + `aria-autocomplete` + `aria-activedescendant`. Popup & toggle button stay out of Tab order (1 Tab stop). | `Down` opens+first, `Arrows` navigate, `Enter` commits, `Esc` closes, `Left`/`Right`/`Backspace` edit input |
| **9. Select / Listbox** | Native `<select>` first; custom `role="listbox"` + `role="option"` (`aria-setsize`/`posinset` if virtualized). Use `aria-selected` (single) OR `aria-checked` (multi), not both. | `Arrows`, `Home`/`End`, typeahead; multi: `Space`, `Shift+Arrows`, `Ctrl/Cmd+A` |
| **10. Toast / Alert** | Plain-text pre-mounted `role="status"` (+ inline/log history); urgent text-only `role="alert"`; actionable/Undo → inline control or `role="alertdialog"`. | Never move focus into a toast |
| **11. Switch** | `<button role="switch" aria-checked>` or `<input type="checkbox" role="switch">`. Keep label invariant (hide visual `"On"`/`"Off"` via `aria-hidden="true"`). | `Space` (+ `Enter` on button) |
| **12. Slider** | `<input type="range">` (single); multi-thumb: `role="slider" tabindex="0"` per thumb + `aria-valuemin/max/now/valuetext` + track click/steppers (`2.5.7`). | `Arrows` (step), `PageUp/Down`, `Home`/`End` |
| **13. Data Grid** | Static tables = `<table>`; interactive grids = `role="grid"` + `row`/`columnheader`/`gridcell` + `aria-rowcount/colcount/rowindex/colindex`. 1 Tab stop; 2 modes. | Nav mode (`Arrows`, `Home/End`, `Ctrl+Home/End`, `PageUp/Down`) ↔ Edit mode (`Enter`/`F2` in, `Esc` out) |
| **14. Drag & Drop Alt** | Drop deprecated `aria-grabbed`/`aria-dropeffect`. Provide Move Up/Down buttons or destination menu (`2.5.7`); preserve focus on moved item + announce in pre-mounted polite live region. | `Space` grab → `Arrows` → `Enter` drop / `Esc` cancel |

## 3. Screen-Reader Semantics, Live Regions & `.visually-hidden`

- **ARIA 1.2 Name-Prohibited roles:** Never put `aria-label`/`aria-labelledby` on `generic` (`div`/`span`), `paragraph`, `code`, `strong`, `emphasis`, `caption`, `presentation`/`none` (invalid or ignored). Avoid global `role="application"`.
- **Pre-mounted live regions:** Mount empty `<div role="status" aria-atomic="true">` and `<div role="alert">` on initial render and inject plain text later (conditionally rendering `{msg && <div role="alert">}` stays silent in AT). Never combine `role="alert"` + `aria-live="assertive"` (iOS VoiceOver double-speaks). Never nest live regions.
- **SPA route transitions & deletions:** Update `document.title`, set `tabindex="-1"` on the new page's `<h1>`, and call `.focus()`. On row/item delete, move focus to next sibling → previous sibling → list heading (`tabindex="-1"`).
- **Accessible `.visually-hidden`:** Use `width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap;` with `:not(:focus):not(:active):not(:focus-within)` and `::before/::after { content: "\00a0"; }` (prevents word-merging in NVDA/JAWS). Avoid 1×1 `.visually-hidden` on interactive checkboxes/radios (breaks mobile Explore by Touch — use full-size `opacity: 0`). For icon buttons, prefer `<span class="visually-hidden">` inside `<button>` + `<svg aria-hidden="true">` over `aria-label` so browser auto-translation works.
- **Scrollable regions:** Any `overflow: auto` container without focusable children (code blocks, wide tables) requires `tabindex="0" role="region" aria-label="..."` so keyboard users can scroll it.
- **Tooltip on disabled control:** Native `disabled` removes Tab focus; render helper text inline or use `aria-disabled="true"`.

## 4. Reflow (`320px` / `400%`), Text Spacing & `forced-colors: active`

- **Reflow (`1.4.10`) & Text Spacing (`1.4.12`):** Page must reflow at `320 CSS px` width (`400%` zoom on 1280px) without 2D scrolling (unstick tall headers at `320px`; scope wide tables in scrollable `role="region"`). Survive simultaneous `line-height: 1.5`, `letter-spacing: 0.12em`, `word-spacing: 0.16em`, `p { margin-bottom: 2em }` without clipped text (`min-height`, `flex-wrap: wrap`, `rem`/`em`).
- **Windows High Contrast (`forced-colors: active`):** OS strips `box-shadow`, `text-shadow`, and solid `background-color` fills, while forcing `border-color` and `outline-color` (even `transparent`!) to visible system colors. Add **`border: 2px solid transparent`** on borderless buttons and **`outline: 2px solid transparent; outline-offset: 2px`** on `:focus-visible` (avoid transparent borders on unfocused flat surfaces where spurious boxes would appear). Set `svg { forced-color-adjust: auto; fill: currentColor; }`.

## 5. Automation Boundary (Honesty Disclosure)
- **Tier 1 (`frontend.py lint`):** Static markup, names/alt/labels, token WCAG+APCA contrast, focus-removal rules, reduced-motion guards, mobile `<16px` inputs, and security/copy/test hygiene (optional external `axe-core` with all 5 tags `wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa` can supplement if installed in the user's project).
- **Tier 2 (`frontend.py verify`):** `1440`/`390` (`--deep`: `768`/`320`/`844x390` + 200% font-scale reflow & `forced-colors`), composited WCAG+APCA contrast, keyboard-primed focus CSSOM diff (`2.4.7`), 9-point focus-not-obscured (`2.4.11`), read-only interactive ARIA delta, reduced-motion parity, target spacing (`2.5.8`), overlay overflow, sibling height parity, dual borders, and mobile `<16px` text inputs.
- **Mandatory Manual / AT (disclose in `GAP` unless actually tested):** Screen-reader announcement quality (NVDA+Chrome/FF, VoiceOver+Safari), logical reading sequence (`1.3.2`), captions/audio descriptions, single-pointer drag workflows (`2.5.7`), and cognitive/consistent-help judgment.
