# Visual Craft, Typography, OKLCH Color, Assets & Anti-Slop

Load this reference for **Persuade**, **Read**, **Experience**, or greenfield/redesign visual direction. Always start from `frontend.py query` (greenfield) or `frontend.py inspect` (brownfield).

## 1. Surface-Mode Visual Grammar

Keep one component architecture and swap density/type/motion tokens per surface mode:

| Axis | Operate (SaaS/Tools) | Persuade (Marketing/Launch) | Read (Docs/Editorial) | Experience (Brand/Showcase) |
| --- | --- | --- | --- | --- |
| Body size (desktop / mobile) | `13–14px` / `14–16px` | `16–18px` / `16px` min | `16–18px` / `16–17px` | `16–18px` / `16px` min |
| Modular scale ratio `r` | `1.125–1.200` | `1.250` (`1.200` mobile) | `1.200–1.333` | `1.333–1.618` (display only) |
| H1 / Body ratio | `1.7×–2.3×` | `3.0×–4.0×` | `2.0×–2.7×` | `4.0×–7.5×` (clamped) |
| Body line-height | `1.30–1.45` (`1.0–1.25` labels) | `1.40–1.50` (`1.10–1.25` H1) | `1.50–1.75` (`≥1.5` SC 1.4.12) | `1.40–1.60` (`1.10–1.15` display) |
| Prose measure (`ch`) | `25–40ch` labels / `45–65ch` panels | `40–60ch` hero / `45–65ch` body | `45–75ch` (`66ch` ideal, `≤80ch`) | `40–50ch` multi-col |
| Spacing base / gaps | `4px` base (`16–24px` card gaps) | `8px` base (`20–32px` gaps) | `>=1.5×` leading between paragraphs | Intentional negative space |
| Max elevated card nesting | `1` level (prefer hairline/tonal) | `1` level | `0–1` (prefer typographic rules) | `1` level |
| Visual invention budget | Type, palette, density, **1 signature move** (keep standard nav/controls) | Full structural & editorial range | Typographic authority & calm | High art direction + 1 focal stage |

## 2. Typography Math & Fallback Overrides

- **Modular scale:** Limit screens to **4–6 distinct type sizes**. For fluid headings (`clamp(min, preferred, max)`), combine `rem + vw` inside `preferred` (pure `vw` breaks browser zoom) and keep `max / min ≤ 2.5×` so 200% zoom (WCAG 1.4.4) stays proportional.
- **Measure & wrapping:** Constrain prose with `max-width: clamp(30ch, 65ch, 75ch)`, apply `text-wrap: balance` on headings (`h1`–`h3`) and `text-wrap: pretty` on body paragraphs. Use `font-variant-numeric: lining-nums tabular-nums` (plus `slashed-zero` on IDs/codes) instead of `font-feature-settings: "tnum"` (which clobbers cascade).
- **Dynamic tracking:** Tighten display headings slightly (`-0.015em` to `-0.025em` at `≥36px`; disable manual tracking when a variable font's native `opsz` modulates side-bearings). Apply `+0.05em` to `+0.10em` tracking on uppercase Latin micro-labels (strictly single-line; **never apply positive `letter-spacing` to Arabic/cursive scripts**, as it breaks letter joining).
- **Zero-CLS fallback metrics:** Compute fallback `@font-face` overrides dividing normalized vertical metrics by `s = size-adjust / 100`: `ascent-override = (ascent_web / (UPM_web * s)) * 100%`. Include Android `local("Roboto")` alongside `local("Arial")`.
- **Pairing & dark-mode font rules:** Match x-heights (`|Δxh| ≤ 0.05`) or choose deliberate structural contrast (editorial serif + neutral sans); ban near-miss same-subclass pairings (e.g., Inter + Plus Jakarta Sans). Keep payload to `≤2` families, `≤4` weights, and `≤150 KB` WOFF2. Avoid thin `<400` weights on dark surfaces (optical halation degrades legibility).
- **Google Fonts CSS2 hygiene:** Use separate `family=` params (never v1 `|`), sort axis tags alphabetically (`ital,wght`, never `wght,ital`), and include `&display=swap`.

## 3. OKLCH Color, Dark-Mode Polarity & Dual Contrast (WCAG 2.2 + APCA)

- **Dual contrast floor:** Validate both **WCAG 2.2 AA** (`4.5:1` normal text, `3.0:1` large text `≥24px` or `≥18.67px` bold, `3.0:1` UI controls/focus rings, `0.04045` sRGB cutoff) AND **APCA `0.0.98G-4g`** (`|Lc| ≥ 75` body text, `≥ 60` fluent UI/muted/buttons, `≥ 45` headlines). Never pair `#000` onto saturated mid-tones (like `#6366F1`/`#059669`) solely to game WCAG 2.x while failing APCA, and never trust WCAG alone in dark mode (`#767676` on `#000` passes WCAG `4.62:1` at unreadable `Lc -30.1`).
- **Dark-mode polarity asymmetry:** On light canvas (`L ≈ 0.985`), `Lc 75` needs `|ΔL_OK| ≈ 0.47`. On dark canvas (`L ≈ 0.165`), `Lc 75` requires **`|ΔL_OK| ≈ 0.68` (+45% wider)**. Never invert `1 - L`; use dark canvas `L = 0.15–0.19` (avoid pure `#000`), primary ink `L = 0.91–0.94`, muted ink `L ≥ 0.77`, and step elevated dark surfaces lighter by `ΔL +0.03–0.06` plus a subtle top rim (`rgba(255,255,255,0.06–0.10)`).
- **Tinted neutrals & gamut:** Tint neutral scales with low chroma (`C = 0.003–0.008` canvas/text, `0.010–0.016` borders/muted). Keep base `oklch()` inside sRGB gamut; wrap wide-gamut P3 upgrades inside `@media (color-gamut: p3)`. Declare `color-scheme: light dark` whenever using `light-dark()`.
- **Anti-vibration rule:** Avoid placing two saturated colors (`C > 0.12`, hue delta `130°–230°`, `|ΔL_OK| < 0.25`) directly adjacent; separate with a neutral buffer (`C ≤ 0.015`) or widen `|ΔL_OK| ≥ 0.35`.

## 4. Spatial Rhythm, Optical Alignment & Elevation

- **Gestalt spacing:** Use a `4px`/`8px` rhythm where `container_padding ≥ sibling_gap` and inter-group gap is `~2×` intra-group gap.
- **Concentric border-radius:** For nested containers with padding `p ≤ 24px`, use `r_outer = r_inner + p` (or `r_inner = max(0, r_outer - p)`).
- **Optical alignment:**
  - Single-line icon + label button: `inline-flex; align-items: center; gap: 0.5em`, `flex-shrink: 0` on the icon, and slightly tighter horizontal padding on the icon side (`text-side - 2px`).
  - Multi-line callout icon: `align-items: flex-start` with icon inside a `height: 1lh; display: flex; align-items: center` wrapper so it centers optically on line 1.
  - Play triangle icon: shift optically right by `+16.7%` of icon width (`+6–8%` of circular button diameter).
- **Elevation:** Pair a tight key shadow (`alpha 10–18%`) with a wider negative-spread ambient shadow (`alpha 5–10%`), capping total cumulative shadow alpha at `≤ 25%` tinted toward the canvas hue. In dark mode, rely on tonal stepping + 1px subtle border instead of murky dark drop shadows.

## 5. Photography Scrims, Iconography & SVG Boundaries

- **Plateau-anchored contrast scrims (text over photos):** Hold peak scrim opacity flat across the `0–25%` text safe zone, then ease to `0%` over `25%→100%` (add `pointer-events: none`). Worst-case white-text-on-black-scrim floors: **`≥ 42%` AA large (`3:1`)**, **`≥ 54%` AA body (`4.5:1`)** — use **`60%` peak** for body copy (`0%: 0.60, 25%: 0.60, 39%: 0.44, 60%: 0.23, 74%: 0.11, 85%: 0.05, 100%: 0`).
- **Media framing & CLS:** Lock every media slot with CSS `aspect-ratio` + explicit HTML `width`/`height`; `object-fit: cover` for full-bleed photos (`object-position: 50% 20%` for portraits), `object-fit: contain` for logos/screenshots. Put `outline: 1px solid rgba(0,0,0,0.1); outline-offset: -1px` (white `0.1` in dark mode) on content images (`inset box-shadow` is hidden behind `<img>` pixels). In dark mode, attenuate bright photos with `filter: brightness(0.9) contrast(1.1)`. Never use dead `source.unsplash.com` URLs or guessed Unsplash photo IDs.
- **Iconography (strict 1-family lock):** Pick ONE icon library (`lucide`, `phosphor`, `tabler`, `heroicons` have 140 verified concept mappings in `frontend.py icons`; `hugeicons`, `radix`, `iconoir`, `material-symbols`, `remix` are also supported as single-family choices) — sole exception is `simple-icons` for third-party brand/OAuth marks. Use a fixed pixel scale (`16 / 20 / 24 / 32px`, or `15/30px` strictly for Radix). In Tailwind v4, write `stroke-[1.5]` (not `stroke-1.5`). Match `<svg aria-hidden="true" focusable="false">` on decorative/paired icons; standalone meaningful icons get `role="img" aria-label="..."`.
- **Hand-written SVG boundary:** Hand-code ONLY geometric/structural SVGs with `≤ 10` primitives, integer `viewBox`, and `currentColor`. Avoid hand-coded organic people, faces, mascots, or detailed device illustrations. Scope `<defs>` IDs uniquely (`useId()`).

## 6. Anti-Slop Discipline (1st-Gen & 2nd-Gen Convergence)

Reject stacked unchosen defaults across both generations:
- **1st-gen tells:** Inter + purple-to-indigo gradient text/cards + blurred mesh orbs + equal 3-up icon-topped cards + centered hero with twin competing CTAs.
- **2nd-gen over-corrections:** Unprompted `Space Grotesk`/`Fraunces`/`Instrument Serif` collapse, warm cream (`#FAF8F4`) + terracotta archival cosplay, forced `#000` terminal + neon glow, eyebrow kickers/pill badges above every heading, pulsing green `"LIVE"` dots on static blocks, colored `border-left` stripes on every card, `01 / 02 / 03` decorative indices, colored mockup glow halos, and fabricated SaaS stats (`"99.98% uptime"`, `"10x faster"`).
- **Counterfactual check (greenfield):** Before coding, verify that swapping the brand name onto a rival product would fail — anchor palette, typography, layout rhythm, and primary visual proof to *this* domain's real artifact.
