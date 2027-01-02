# Data Visualization & Perceptual Information Design

Load this reference for **Data-Viz** surfaces, analytics dashboards, KPI cards, charts, or statistical tables. Query `frontend.py query "<brief>" --surface dataviz` to retrieve verified CVD-safe OKLCH tokens.

## 1. Analytical Task → Chart Selection Matrix & Hard Bans

| Task | Default Chart | Good Alternatives | Hard Bans |
| --- | --- | --- | --- |
| **Comparison** (`1N+1Q`) | Horizontal bar (`n>6` or labels `>12ch`) or Vertical column (`n≤6`) | Cleveland dot plot, small multiples | 3D bars, truncated bar baseline, radar charts |
| **Time Series** (`1T+1Q`) | Line or Step-After (`k ≤ 5` series) | Small multiples (`k > 5`), horizon graph | Spaghetti (`k > 5`), arbitrary dual Y-axes, dropping empty date gaps |
| **Part-to-Whole** (`100%`) | 100% horizontal stacked bar or sorted horizontal bar | Donut/Pie **strictly `k ≤ 5`** (collapse tail to `"Other"`) | Pie/Donut `k > 5`, 3D pie, nested multi-ring donut |
| **Distribution** (`1Q`) | Histogram or Raincloud (density + jittered raw points + summary) | Strip plot, ECDF | Bar+error-bar only, boxplot hiding bimodality |
| **Correlation** (`2Q`) | Scatterplot (translucent alpha, Voronoi tooltip) | 2D hexbin (`n > 5k`), connected scatter | Bubble size scaled by radius (MUST scale **area** `r ∝ √v`) |
| **Ranking & Shift** | Sorted horizontal bar / dot plot; Slope (`2T`); Bump (`≥3T`) | Highlight top 1–3 + muted gray peers | Unsorted bar chart, rainbow color per bar |
| **Flow / Funnel** | Left-aligned horizontal funnel bar w/ step `%` drop-off | Waterfall, Sankey | Trapezoidal funnels, 3D funnels |
| **Geospatial** | Classed equal-area choropleth (**normalized rates/densities only**, `5–7` bins) | Proportional symbol (raw counts) + ranked bar list | Raw-count choropleths, Web Mercator area distortion |
| **KPI + Trend/Target** | KPI card + delta + inline sparkline (`3:1–5:1` aspect) | Stephen Few Bullet Graph (2–5 monochrome bands) | Circular gauges/speedometers, red-yellow-green traffic bands |

- **Zero baseline:** Enforce `valueAxisZero: true` on all bar and area charts (switching to dot plot, deviation bar, or line chart when small deltas around a high baseline matter).
- **Dual Y-axis ban:** Ban dual axes except for locked unit conversion (`°C`/`°F`) or Pareto (`count` + cumulative `%`).

## 2. Verified CVD-Safe OKLCH Palettes & Redundant Encoding

Legacy defaults (Okabe-Ito, Tol Bright, Matplotlib Tab10, rainbow/`Jet`/`RdYlGn`, symmetric Plum-Teal) fail WCAG 3:1 or collapse under deuteranopia/protanopia/tritanopia. Always slice prefixes `0..k-1` from `data/dataviz.jsonl`:
- **Light Categorical-8 (on `#FFFFFF`/`#F8FAFC`/`--surface-subtle`):** `#105CA6`, `#BA3E30`, `#1B9690`, `#6A1F50`, `#A97E2C`, `#2F1D98`, `#E05A81`, `#121C23`
- **Dark Categorical-8 (on `#101317`/`#1A1C22`):** `#4885F2`, `#F86C59`, `#62DFE0`, `#B950AC`, `#FEE271`, `#AEADFB`, `#FCA0AA`, `#8A919D`
- **Text guardrail:** Use categorical slots strictly for **graphical marks** (bars/lines/dots), never `12–14px` text — render direct labels in high-contrast primary ink (`#141A22` light / `#E9EDF2` dark) paired with a mark swatch. Above 8 categories, highlight top 1–3 and group the remainder into muted neutral (`#7E848A` light / `#81868F` dark).
- **Sequential & Diverging ramps:** Invert luminance polarity between light (`L 0.93→0.30`) and dark (`L 0.28→0.91`), adding a `1px` `gridline` stroke around low-end cells. On diverging ramps (`vermilion-cobalt-7`, `puor-oklch-7`, `brbg-oklch-7`), anchor `stop[3]` strictly at zero/benchmark (drop unused stops on the shorter asymmetric side rather than shifting zero).
- **Redundant non-color encoding:** Pair color with equal-area scatter shapes (`circle r=4`, `square 7.09`, `up-triangle 10.77`, `diamond 5.01`, then open variants for 5–8) or `2px` line dash arrays (`none`, `8 4`, `2 4`, `10 4 2 4`, `4 3`). Support `@media (forced-colors: active)` via `CanvasText`/`Highlight` + pattern fills.

## 3. Typography, Axes, Banking & Tooltips

- **Labeling & numbers:** Direct-label desktop series (`k ≤ 5`) with 1D vertical collision avoidance and a `3px` canvas `paint-order: stroke` halo; fall back to a top-left wrapped key on collision or `< 440px`. Enforce `font-variant-numeric: lining-nums tabular-nums`, minimum `12px` chart text (never `<10.5px`), and repeat units clearly on axes and tooltips (`$`, `%`, `ms`).
- **Axes & banking:** Draw gridlines perpendicular to the value axis only (`alpha 0.10–0.20`, spacing `≥ 8px`). Pick clean ticks (`1, 5, 2, 2.5, 4, 3`). Bank line charts toward ~45° slopes clamped to `[1.25, 2.50]` aspect ratio on cards (`[3.0, 6.0]` for sparklines).
- **Tooltips & small multiples:** Anchor hover tooltips to the data mark (`10–12px` offset, `pointer-events: none`, flip/shift inside container so the tooltip never covers the active mark). Synchronize crosshairs across shared-scale small multiples.

## 4. Edge Cases, `390px` Mobile Collapse & Chart Accessibility

- **Nulls, negatives & outliers:** Never coerce `null` to `0`. On line charts, break the path (`defined()`) with a shaded `NA` band when gaps could mask outages, or draw a dashed bridge with observed point markers when interpolation is safe. Render negative bars below an explicit `1.5px` zero line using true Unicode minus `−` (`U+2212`). Avoid jagged zigzag bar breaks for extreme outliers — escalate to Overview + Inset Zoom, Log scale (`>0` only, minor ticks, never 0–100%), or `symlog`/`asinh`. Give tiny positive bars a `2px` minimum visible sliver + direct value label.
- **`390px` mobile reflow:** Never shrink a desktop SVG via `viewBox` (turns `12px` text into `6px`). Re-layout via `@container (max-width: 440px)` / `ResizeObserver`: transpose `>5`-column bar charts to horizontal bars with **label above the bar** (`0px` left gutter) and right-aligned value; switch legend to a top wrapped key; keep `3–5` X-ticks and `≥12px` font size; replace floating hover tooltips with a **docked sticky header readout** on tap/scrub; keep hit bands `≥24×24px` (`44px` preferred); collapse small multiples to 1–2 columns with shared Y-scale.
- **Chart accessibility (mandatory 4-part contract):**
  1. `<svg role="graphics-document" aria-roledescription="bar chart" aria-labelledby="chart-title chart-desc">` (mark decorative gridlines/axes `aria-hidden="true"`).
  2. `<desc>` includes **L1 (chart type & axes) + L2 (extrema/summary stats) + L3 (key trend/outlier)** in plain language (grade ≤9) — **exclude L4 speculative commentary**.
  3. Keyboard navigation (`Tab` enter, `←/→` categories/time, `↑/↓` series, `Esc` exit; lazy HTML focus overlay for `>50` marks + `aria-live="polite"` readout + `2px` focus halo).
  4. Always pair with a collapsible semantic data table (`<details><summary>View data table</summary><table>...</table></details>`) + optional CSV export.
- **Bundle hygiene:** Import modular chart runtimes (`echarts/core` + explicit chart/component registration; `Chart.register(...)` instead of `chart.js/auto`) so charting bundles stay tree-shaken.
