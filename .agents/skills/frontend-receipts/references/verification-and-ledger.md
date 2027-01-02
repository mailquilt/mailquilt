# Verification Tiers, Visual Self-Critique & Receipt Ledger

Load this reference when running a **formal multi-file audit / release gate**, diagnosing verification fallbacks, or inspecting captured screenshots.

## 1. Graceful 4-Level Verification Ladder (Never Fake a Pass)

Always report the exact tier achieved — missing browser tooling is an explicit `GAP`, never an implicit pass:

| Tier | Condition | What Runs | Required Disclosure |
| --- | --- | --- | --- |
| **L3 Full** | Running dev server URL (`http://localhost:*`) + local Chromium | `frontend.py inspect` + `lint` + `verify` (`1440/390` × `light/dark`, screenshots) + advisory visual checklist | Note only unmeasured manual AT / physical iOS hardware |
| **L2 Static Harness** | Local HTML/build directory + local Chromium (no live backend) | `inspect` + `lint` + `verify` via hardened `127.0.0.1` server | Log `"live SSR/API data and authenticated flows not exercised"` in `GAP` |
| **L1 Static Only** | `verify` exits `2` (`COULD_NOT_LOOK` — no Chromium or sandboxed headless) | `inspect` + `lint` (CSS/tokens/a11y/security/motion/Google Fonts/copy/tests) | Log `"Tier 2 headless browser verification skipped (COULD_NOT_LOOK): runtime overflow, rendered contrast over media, focus visibility, and CLS unverified"` in `GAP` |
| **L0 Partial / Snippet** | Isolated code snippet or unbuilt template without repo context | `lint` on temp file in `/tmp` | Log missing repo tokens, runtime cascade, and browser rendering in `GAP` |

## 1b. Multi-State Hidden-UI Verification & Offline Review Studio

Never inspect only the initial resting screen when dialogs, drawers, dropdown menus, phone nav sheets, validation errors, or API errors exist. One persistent Chrome session walks every state cleanly:

```sh
# Open a hidden dialog, assert it is actually visible in frame, audit overlay overflow + height parity + contrast:
python3 -I -S -B <skill-dir>/scripts/frontend.py verify http://localhost:3000/billing \
  --state dialog-open --step 'click=text=Delete' --expect-visible '[role="dialog"],dialog[open]' \
  --viewports 1440,390,844x390 --themes light,dark --out <audit-dir> --studio --summary

# Batch multiple states (default, menu-open, form-error, api-error) in ONE Chrome process:
python3 -I -S -B <skill-dir>/scripts/frontend.py verify http://localhost:3000/billing \
  --states <audit-dir>/states.json --out <audit-dir> --studio --summary

# Pack Before vs. After folders or real-component preview PNGs into one offline file:// Review Studio:
python3 -I -S -B <skill-dir>/scripts/frontend.py studio --compare <before-dir> <after-dir> --out <audit-dir>/compare-studio.html
```

**Real-Component Previews vs. Fake HTML Mockups (Brownfield Rule):**
- In any brownfield repo with an existing shell, CSS pipeline, or component library, **never hand-code approximate standalone HTML/CSS mockups** to imitate the app for design sign-off. Hand-coded mockups drift in CSS cascade/specificity, component geometry, icon weights, and dark-mode tokens, forcing reviewers to debug fake CSS and then re-review the real UI later.
- Instead, render previews through the **real app's actual shell, real stylesheet, and real UI primitives** (and real server-rendered templates where applicable) backed by **mocked/fixture state** — either via a disposable scratch preview entry/harness (zero tracked repo edits) or a frontend-only draft before wiring backend APIs, DB migrations, or integration tests. Capture all states (`default`, `empty`, `error`, `loading`, open drawers/dialogs/menus, light/dark, `1440px`/`390px`) with automated DOM audit telemetry attached, and pack them into Review Studio so the reviewer approves exact pixel-for-pixel UI once.
- Reserve standalone HTML prototypes strictly for **greenfield** work where no app shell or component library exists yet, or for explicitly labeled 2-minute layout wireframes comparing fundamentally different IA structures.

`states.json` accepts an array of `{"name": "dialog-open", "path": "/billing", "steps": ["click=text=Delete"], "block": ["*/api/billing*"], "expectVisible": "text=Confirm", "wait": 200}` entries. Every capture automatically checks Check-0 blank-render (`runtime/blank-render`), page & open-overlay horizontal overflow (`layout/horizontal-overflow`, `layout/overlay-overflow`, `layout/fixed-overflow`), sibling control height parity (`layout/sibling-height-mismatch`), stacked dual borders (`layout/dual-border`), Canvas 2D CSS Color 4 + gradient-stop + scrim WCAG+APCA contrast, inert dark mode (`theme/dark-mode-inert`), modal-scoped keyboard focus, modal focus-trap escape & WCAG 2.4.11 focus-not-obscured, target size (`2.5.8`), mobile `<16px` text inputs, read-only interactive ARIA delta (blocking non-GET requests and stubbing `sendBeacon` across the session unless `--allow-mutations`), reduced-motion parity, and session-window CLS (`--deep` adds `768`/`320`/`844x390` + 200% font-scale reflow + `forced-colors: active` button-border and `:focus-visible` outline checks). Generated `review-studio.html` embeds all screenshots as `data:` URIs with zero external dependencies, global runtime-error banners, per-capture DOM audit badges (`CLEAN` / `N issue(s)` / `UNAUDITED`), click-to-pin coordinate notes, and one-click Markdown feedback export — never hand reviewers raw HTML files with broken relative `screens/*.png` paths.

## 2. Advisory 7-Point Visual Self-Critique Checklist (Tier 3)

Deterministic DOM math (Tier 1 + Tier 2) is the **binary `READY / BLOCKED` gate** — VLM screenshot inspection has high false-alarm rates when used as a blocking gate, so use screenshots strictly for structured advisory triage on defects DOM geometry cannot judge:

1. **Focal hierarchy & above-fold clarity:** Does the eye land immediately on one unmistakable primary headline/subject and one primary action, or do equal-weight boxes/CTAs compete?
2. **Macro whitespace & grid balance:** Are section margins generous and deliberate (`30–60%` breathing room on marketing; crisp consistent density on tools) without dead vertical voids beside split heroes?
3. **Spacing rhythm & proximity:** Are labels visibly closer to their own fields/values than to neighbors, and do grid rows avoid awkward orphan tails?
4. **Typographic craft:** Are headings crisp (`≤2` lines desktop), prose lines comfortable (`45–75ch`), and numeric tables/KPIs aligned cleanly (`tabular-nums`)?
5. **Imagery & icon cohesion:** Are photo crops clean (no sliced faces/heads), scrims smooth over bright spots, and all icons uniform in stroke weight and family?
6. **Dark-mode depth & comfort:** Do elevated cards step subtly lighter than canvas with crisp hairlines (no murky shadows, no glaring bright-white images, no vibrating neon-on-dark borders)?
7. **Responsive & anti-slop polish:** Does `390px` feel intentionally recomposed (not squeezed desktop), and are 1st/2nd-gen AI clichés (eyebrow pills, colored `border-left` stripes, fake stats, repetitive 50/50 splits) absent?

## 3. Formal Receipt Ledger Format (`<audit-dir>/ledger.txt`)

Write `<audit-dir>/ledger.txt` ONLY for formal audits or release gates (skip for quick edits/builds). Validate with `frontend.py check <audit-dir>` (must print `PASS`) and generate `<audit-dir>/REPORT.md` via `frontend.py report <audit-dir>` (never hand-edit `REPORT.md`).

### Allowed Values
- **Areas (`AREA` & `FINDING`):** `visual-craft`, `ux-states`, `accessibility`, `responsive-mobile`, `data-viz`, `motion-perf`, `brownfield-conformance`, `testing-security`
- **Area Status:** `READY`, `NEEDS_WORK`, `BLOCKED`, `NOT_ASSESSED`
- **Severity:** `blocker`, `high`, `medium`, `low`, `info` *(Note: `blocker` cannot rely solely on `INFERRED` receipts; any area with a `blocker` must be `BLOCKED`, any area with a `high` finding cannot be `READY`, and `check` cross-verifies sibling `lint.json`/`verify.json` receipts inside `<audit-dir>`.)*
- **Receipt Source:** `SCRIPT` (`lint`/`inspect`), `BROWSER` (`verify`), `CODE` (direct source citation), `DIFF` (`diff`/`--git-diff`), `MANUAL` (explicitly executed manual test), `INFERRED` (judgment — never sufficient for `blocker`).
- **Optional `DECISION:` lines:** Record settled design/UX tradeoffs (`DECISION: Keep native <select> on country field for iOS wheel ergonomics`) to render a **Settled Decisions** section in `REPORT.md`.

### Minimal Example
```text
MODE: audit
TARGET: ./apps/web
SUMMARY: Verified 14 files statically and rendered localhost:3000 across 1440px and 390px (light/dark). One WCAG 2.4.11 focus-obscuration blocker found on the sticky billing bar.

COVERAGE: Tier 1 static lint (`frontend.py lint`, 14 files)
COVERAGE: Tier 2 CDP browser verification (`frontend.py verify`, 1440x900 & 390x844, light + dark)
GAP: Manual NVDA/VoiceOver screen-reader walkthrough and physical iOS Safari keyboard test not executed.

AREA: accessibility | BLOCKED | Sticky footer covers focused inputs on Shift+Tab (WCAG 2.4.11)
AREA: responsive-mobile | READY | Zero horizontal overflow or clipped text at 390px
AREA: visual-craft | READY | Inherits repo OKLCH tokens; dual WCAG+APCA contrast passes
AREA: data-viz | NOT_ASSESSED | No charts on target surface

FINDING: F1 | blocker | accessibility | Sticky save bar obscures focused form inputs on Shift+Tab
RECEIPT: BROWSER | 390x844 light #billing-email | a11y/focus-obscured-2411: 0/9 hit points visible behind .sticky-footer
RECEIPT: CODE | src/styles/layout.css:14 | html lacks scroll-padding-bottom matching --sticky-bar-h (72px)
FIX: Add `scroll-padding-bottom: calc(var(--sticky-bar-h) + 16px);` on `html` in src/styles/layout.css.
VERIFY: Re-run `frontend.py verify http://localhost:3000/billing --viewports 1440,390 --summary` and confirm 0 `a11y/focus-obscured-2411` findings.
```

## 4. PR Diff Blame, 3-Proof Falsification & Before/After Diff

- **PR Diff Blame Tagging (on PR / branch reviews):** Separate every finding by origin using `frontend.py lint --git-diff <base>` and `git blame`:
  - `INTRODUCED` — defect added by the changed lines.
  - `REGRESSION` — diff removed an existing protection (`aria-*`, `role`, `tabIndex`, `focus-visible`, `prefers-reduced-motion`, `alt`, test assertion) without an equivalent replacement.
  - `PRE-EXISTING` — untouched legacy debt surfaced while inspecting the file (report in a separate short note; do not block an unrelated PR unless asked).
- **3-Proof Falsification Gate (before reporting any review finding):** Every finding must clear (1) **Contract** (which WCAG/UX/token/perf invariant breaks), (2) **Code/Runtime Proof** (exact `file:line`, `lint`, or `verify` output), and (3) **Falsification Check** (confirm it is NOT an intentional `DESIGN.md` exception or a Clean Trap like native `<select>`, `alt=""`, 1D `scaleX(0)`, `border: 2px solid transparent`, or `aria-disabled="true"`).

After fixing findings, re-run `lint` to `<audit-dir>/after-lint.json` (and `verify` to a separate `<audit-dir>/after-verify` directory or `<audit-dir>/after-verify.json` so baseline `verify.json` and `screens/` stay intact), then run:

```sh
python3 -I -S -B <skill-dir>/scripts/frontend.py diff <audit-dir>/lint.json <audit-dir>/after-lint.json
python3 -I -S -B <skill-dir>/scripts/frontend.py diff <audit-dir>/verify.json <audit-dir>/after-verify/verify.json
```

Include the `diff` line (`fixed=N introduced=0 remaining=M`) in your final reply as proof of zero regressions.
