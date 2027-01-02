# Frontend Testing Craft & Design-to-Code Handoff

Load this reference when writing or fixing **component/E2E frontend tests** or implementing a **Figma design, screenshot, mockup, or style-reference URL**.

## 1. Frontend Testing Craft (Unit, Component & E2E)

Write tests that verify user-visible behavior and accessibility contracts — never styling implementation details.

- **Query & locator priority (Testing Library & Playwright):**
  1. `getByRole` (with accessible `{ name }`) — proves both DOM presence AND accessible name/role simultaneously.
  2. `getByLabelText` / `getByPlaceholderText` / `getByText` / `getByDisplayValue`.
  3. `getByAltText` (images) / `getByTitle`.
  4. `getByTestId` strictly as a last resort when no semantic role/name exists.
  - Avoid querying by CSS class names, nested DOM tags (`div > span:nth-child(2)`), or asserting `toHaveClass` / `className` / `getAttribute("class")`.
- **Zero wall-clock flakiness:** Ban `page.waitForTimeout(...)` and raw `setTimeout(...)` waits in specs. Rely on Playwright auto-waiting web-first assertions (`await expect(locator).toBeVisible()`, `toHaveText()`, `toHaveAttribute("aria-expanded", "true")`) and Testing Library `findBy*` / `waitFor`. Use fake clocks (`page.clock.install()` / `vi.useFakeTimers()`) for debounce, toast auto-dismiss, and countdown tests.
- **Mock at the network boundary, not internal state:** Intercept HTTP at the boundary (MSW or `page.route`) rather than mocking React hooks or component internals. Keep tests resilient to refactors.
- **Mandatory high-value test coverage for every interactive UI feature:**
  1. **Happy path + URL/state sync** (including browser Back/Reload restoration for filters/tabs/pagination).
  2. **Keyboard-only journey** (`Tab` to trigger → `Enter`/`Space` opens → `Arrows`/`Tab` inside → `Esc` closes → focus returns to trigger).
  3. **Error, empty, and loading states** (500 server error preserves typed form inputs and surfaces inline/banner recovery; empty list renders clear empty state without flashing during load).
  4. **Async race & double-submit protection** (rapid typing cancels/ignores stale earlier response; rapid double-click on Save sends only one mutation).
  5. **Responsive & ARIA snapshots:** Use Playwright `expect(region).toMatchAriaSnapshot(...)` for structural accessibility regression guards and verify `390×844` mobile overflow (`scrollWidth <= clientWidth + 1`) + dark mode on key routes.

## 2. Design-to-Code / Figma & Visual Reference Handoff

When implementing a Figma frame/MCP spec, screenshot, mockup, or reference URL:

### A. Fidelity & Token-Snapping Rules (Brownfield + Greenfield)
1. **Inspect repo tokens first:** Run `frontend.py inspect <repo> --summary` before reading coordinates from Figma or a screenshot.
2. **Strict `≤2px` token-snapping threshold:**
   - If a measured spacing, radius, or font-size value is within `≤2px` of an existing design token (e.g., `15px` vs `--space-4: 16px`), **snap to the existing token** cleanly.
   - If a value differs by `>2px` or uses an off-ramp color not in the design system, **flag the discrepancy and ask or document it** rather than silently emitting magic arbitrary values (`w-[343px]`, `bg-[#2b58e6]`).
3. **Never emit absolute Figma canvas coordinates:** Translate absolute `x/y` coordinates from Figma frames into fluid CSS Grid / Flexbox layout relations (`minmax(0, 1fr)`, percentage columns, `gap`, `padding`) that reflow cleanly down to `320–390px`.
4. **Epistemic measurement tagging:** Values read from CSS/Figma API/computed styles are exact; values estimated visually from a flat PNG/JPEG screenshot MUST be marked `≈` in notes (e.g., `font-size ≈ 44px`).

### B. Complete the Missing Production Reality
Static design mocks almost always show ONLY the idealized desktop light happy path. Unless the user explicitly requests a static stub, build the missing production states faithfully in the same visual grammar:
- **Interactive states:** `:hover`, `:active`, `:focus-visible` (≥2px ≥3:1 ring), `disabled`/`aria-disabled`, selected/expanded states.
- **Data states:** Empty state, geometry-matched loading skeleton, inline/banner error recovery, and long-string truncation (`min-width: 0`, `text-overflow: ellipsis` or clean wrapping).
- **Responsive & theme states:** `390px` mobile reflow (`16px+` inputs, `44px` primary touch targets, drawer nav) and dark mode (if the repo supports dark mode).
- **Semantic HTML & WCAG 2.2 AA:** Upgrade flat mock layers into real `<header>`, `<nav>`, `<main>`, `<button>`, `<label>`, `<table>`, and `<dialog>.showModal()`. If the mock fails WCAG 2.2 AA contrast (`<4.5:1` body or `<3:1` UI), step the foreground/background to the nearest compliant token and note the adjustment clearly.

### C. Style Reference Hygiene ("Build in the Style Of…")
- Extract **structural grammar and quantitative rules** (surface polarity, neutral tint, type ratio, tracking, border radius, hairline vs shadow elevation, spacing rhythm, motion timing) — **never copy** the reference's brand name, logos, copy, photographs, or proprietary font files (substitute the closest open-license SIL OFL font from `data/fonts.jsonl` and note the swap).
- Verify the finished implementation with `frontend.py lint` and `frontend.py verify` across `1440×900` and `390×844` (light + dark), comparing rendered screenshots side-by-side against the source mock in order: **largest display scale/weight → line-height/tracking → ink hierarchy → hairlines/radii → spacing rhythm → interactive states**.
