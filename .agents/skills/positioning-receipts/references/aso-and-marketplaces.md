# App Store Optimization (ASO) & Marketplace Positioning (2025–2027)

Load this reference when auditing or optimizing Apple App Store, Google Play, Amazon Seller Central, Shopify App Store, Chrome Web Store, Slack Marketplace, VS Code Marketplace, MCP Registry, ChatGPT Apps/Plugins, or Agent Skills listings.

Always run `python3 -I -S -B <skill-dir>/scripts/positioning.py aso <meta.json> --store <apple|google|play|both|amazon|shopify|slack|mcp|chatgpt|chrome> --summary` first to enforce exact character, UTF-16, UTF-8 byte, cross-locale, and policy limits from `scripts/limits_data.py` (VS Code Marketplace and Agent Skills rules below are verified manually via checklist).

---

## 1. Apple App Store (iOS / macOS — 2025–2027 Rules)

### Indexed Metadata & Exact Limits
| Field | Hard Limit | Warn / Guidance | Indexing & Rule |
| --- | --- | --- | --- |
| **App Name** | `2–30` chars | Warn `> 25` chars (home-screen/search clip) | Highest keyword weight. Brand + primary category/job anchor. |
| **Subtitle** | `≤ 30` chars | Unique terms only | Second highest weight. **Never repeat** words already in App Name. |
| **Keywords Field** | **FAIL `> 100` chars** | **WARN `> 100` UTF-8 bytes** (protects CJK/API limits) | Comma-separated, **no spaces after commas**, no plurals already covered, **zero filler words** (`app, apps, free, iphone, ipad, ios, best, new, top, official`). |
| **Promotional Text** | `≤ 170` chars | Not indexed | Editable **without an app binary release** — use for seasonal offers/proof. |
| **Description** | `≤ 4,000` chars | Not indexed for organic search | First 3 lines carry the fold; drives conversion & Apple AI review/summary context. |
| **What's New** | `≤ 4,000` chars | Not indexed | Lead with user-visible improvements, not `"Bug fixes and performance improvements"`. |
| **App Review Notes** | **FAIL `> 4,000` UTF-8 bytes** | Include demo login & review steps | Exceeding `4,000` UTF-8 bytes causes App Store Connect API rejection. |
| **IAP Display Name / Desc** | **FAIL `> 35` / `> 55`** | **WARN `> 30` / `> 45`** (stricter API/Help bar) | Min `2` chars; IAP names index for exact-match searches. |

### 2025–2027 Apple Platform Shifts
- **70 Custom Product Pages (CPPs) + Organic Keyword Routing (Oct 2025):** Doubled from `35` → **`70` CPPs**. CPPs can now attach to **organic search keywords** (drawn strictly from your **Keywords Field** — each keyword maps uniquely to one CPP, never duplicated across CPPs) in addition to Apple Ads.
- **In-App Events:** Up to **`10` live** simultaneously (`15` approved in Connect), duration `15 min` to `31 days`, promo up to `14 days` in advance. Limits: Ref Name `≤ 64`, Event Name `2–30`, Short Desc `2–50`, Long Desc `2–120`. Indexed by App Store search!
- **50 Localizations & Cross-Localization Indexing (Mar 2026):** Apple supports **`50` localizations**. Multiple locales index in a single storefront — **never duplicate keywords** across cross-indexed locales:
  - **US Storefront (10 locales):** `en-US`, `es-MX`, `ru`, `zh-Hans`, `ar`, `fr-FR`, `pt-BR`, `zh-Hant`, `vi`, `ko`.
  - **GB:** `en-GB`, `en-AU` | **DE:** `de-DE`, `en-GB` | **ES:** `es-ES`, `en-GB`, `ca` | **HK:** `zh-Hant`, `en-GB`, `yue` | **CA:** `en-CA`, `fr-CA`, `en-GB` | **AU:** `en-AU`, `en-GB`.
- **Product Page Optimization (PPO):** Up to **`3` treatments** running up to **`90` days**; requires clean traffic and single-variable creative hypotheses.
- **Screenshot & Creative Format Shifts:** **6.3" Dynamic Island** required baseline screenshot size (Oct 2026) and **iOS 27 Creative Assets** (`3:2` Search Asset replacing the classic 3-portrait strip in select surfaces — **always PPO-test** before rolling out globally).
- **Ratings API & AI Review Summaries:** **`SKStoreReviewController` is deprecated** (iOS 18+) — migrate to StoreKit 2 **`AppStore.requestReview(in:)`** (max **`3` prompts per 365 days**, triggered *after* a verified core aha moment, never on first launch or after an error). Optimize actual product reliability because **Apple AI Review Summaries** surface recurring complaints right above your screenshots.

---

## 2. Google Play (Android — 2025–2027 Rules)

### Indexed Metadata & Exact UTF-16 Limits
- **Title:** **`≤ 30` UTF-16** code units. **Hard Policy Ban:** zero promotional calls (`"Free"`, `"#1"`, `"Best"`, `"Sale"`, `"Download Now"`), zero ALL-CAPS spam, zero emoji/special symbols (`aso_check.py` blocks these).
- **Short Description:** **`≤ 80` UTF-16** code units. High keyword + above-the-fold conversion weight.
- **Full Description:** **`≤ 4,000` UTF-16** code units. **Indexed by Play search**, but **keyword stuffing triggers rejection/demotion** — keep target keyword density natural (`~2%–3%`; `aso_check.py` flags `> 4%` density with `≥ 8` occurrences as `PLAY_KEYWORD_DENSITY`).
- **Developer Name:** **WARN `> 50`**, **FAIL `> 64`** chars.
- **What's New:** `≤ 500` chars | **Review Reply:** `≤ 350` chars | **Tags:** max `5` | **Custom Store Listings (CSLs):** max `50`.
- **Promotional Content (LiveOps, manual checklist):** Tagline `≤ 80`, Spotlight `≤ 48`, Description `≤ 500`.

### Store Listing Experiments, Android Vitals & Ask Play
- **Store Listing Experiments:** Maximum **`2` experimental variants** (NOT 3–4) with a **6-month auto-stop** ceiling.
- **Android Vitals Bad-Behavior Thresholds (Algorithmic Demotion + Store Warning Banner):**
  - **User-Perceived Crash Rate:** **`> 1.09%`** overall (or `> 8.0%` phone / `> 4.0%` watch per-device).
  - **User-Perceived ANR Rate:** **`> 0.47%`** overall (or `> 8.0%` phone / `> 5.0%` watch per-device).
  - **Excessive Partial Wake Locks (enforced Mar 1, 2026):** **`≥ 2.0` hours** cumulative background partial wake locks in 24h occurring in **`> 5.0%`** of sessions.
  - **Watch Battery Drain:** `> 4.44%/hr` in `> 1.0%` of sessions.
  - *Rule:* Never spend budget tweaking icons/copy while Android Vitals breaches any bad-behavior ceiling — Play actively suppresses visibility and displays red warning text on your store listing.
- **Ask Play (AI Q&A on Listings):** Users query Play's AI directly about pricing, cancellation, privacy, and missing features; contradictory or vague Full Descriptions generate hostile AI answers.

### Empirical Rules for Screenshots 1–3 (iOS & Android)
1. **Screenshot 1** carries the search-results impression: show **ONE clear outcome headline (≤ 5–7 words)** + **high-contrast real UI** readable at thumbnail size (`< 3s` comprehension).
2. **Screenshots 2 & 3** prove the differentiated mechanism and social/credibility proof (or core job workflow) — never bury core product UI behind abstract lifestyle photography on slides 1–3.
3. Localize **both UI text and cultural/currency examples** inside screenshots (not just English captions translated over USD screens).

---

## 3. E-Commerce & SaaS / Ecosystem Marketplaces

### Amazon Seller Central (2025–2026 Policy Overhaul)
- **Title:** **`≤ 75` chars for non-media** (warn `> 70`; Jul 2026 rule — titles over 75 chars risk automated AI rewriting by Amazon), `≤ 200` chars for media; **max `2` occurrences** of any non-exempt word; no banned promo words/symbols.
- **Item Highlights:** **`≤ 125` chars** (newly searchable field — front-load primary benefit & compatibility).
- **Bullet Points:** `5` bullets, `10–255` chars each (warn if combined `> 1,000` bytes).
- **Description:** `≤ 2,000` chars | **Backend Search Terms:** Single field **`≤ 249` bytes** (US/UK/EU; `500` B JP; `200` B IN) — zero punctuation, zero duplicate words from title/bullets, zero competitor brand names.
- **Visuals & A+ Content:** Main image must be **pure white (`#FFFFFF`) background** filling ≥85% frame with zero text badges/props; GS1 Mobile Ready Hero Image (MRHI) 4Ws legible at `180×180px` for CPG; note Amazon is retiring A+ image alt-text SEO reliance — rely on structured text/tables.

### Shopify App Store
- **Strict Limits:** App Name **`≤ 30`**, Card Subtitle **`≤ 62`**, App Intro **`≤ 100`**, App Details **`≤ 500`**, Features max **`5`** (`≤ 80` chars each), Search Terms max **`5`**, Integrations max **`6`**.
- **Strict Policy Bans:** Zero pricing/discount mentions, customer quotes, percentages, or unverified stats **outside the dedicated Pricing section** (`aso_check.py` flags these).
- **Economics & Built for Shopify (BFS, manual checklist for CWV/installs):** `0%` revenue share applies to the **first `$1M` lifetime** (annual reset ended Jun 2025). **BFS Badge Gates:** `≥ 50` paid installs, `≥ 5` reviews, embedded Admin performance **`LCP ≤ 2.5s`**, **`CLS ≤ 0.1`**, **`INP ≤ 200ms`**.

### Chrome Web Store, Slack & VS Code
- **Chrome Web Store:** **Manifest V3 (`manifest_version: 3`) mandatory**; Name `≤ 75` (warn `> 45`), Short Name `≤ 12`, Description `≤ 132`, Detailed Description `≤ 16,000`. Note: **Featured badge was retired Dec 16, 2026** — do not build GTM plans around applying for it.
- **Slack Marketplace:** Name `≤ 35`, Short Desc **`≤ 10` words** (`≤ 140` chars), Long Desc `≤ 4,000`. Requires **`≥ 10` active workspaces** over trailing 28 days to apply, and enforces a **Jul 2026 ban on MCP-only wrapper apps** (must deliver native Slack workflow/UI value).
- **VS Code Marketplace:** Max **`30` keywords**; **no SVG icons** (use PNG — VS Code rejects SVG icon URLs for security).

### AI Ecosystem Directories (MCP Registry, ChatGPT Apps/Plugins, Agent Skills)
- **Official MCP Registry (`server.json` Draft 2020-12):** Name `3–200`, Title `≤ 100`, Description `≤ 100`. **Tool-Bloat Guard:** Warn at **`> 8` tools**, hard-warn at **`> 20` tools** (excess tool schemas degrade agent selection accuracy and burn context). Note: `run.tools` (Smithery) shut down Oct 31, 2026 — do not target dead directories.
- **ChatGPT Apps / Plugins:** Display Name `≤ 30`, Short Desc `≤ 30`, Long Desc `≤ 4,000`, Default Prompts max `3` (`≤ 128` chars each), Capabilities max `20` (`≤ 120` chars each). **Policy Ban:** Do not append **`"MCP"`** or **`"Plugin"`** suffixes to the display name.
- **Agent Skills Directory:** Name `≤ 64` (lowercase alphanumeric + single hyphens), Description `≤ 1,024` (**warn `> 200`** if targeting Claude web ZIP upload truncation), `SKILL.md` body `≤ 500` lines and `≤ 5,000` tokens.

---

## 4. Marketplace Coverage Gate

When a `scorecard` weight array is supplied, if fewer than **`50%`** of a store's material listing weight (metadata + visual gallery + vitals/policy checks) is assessed, **`aso_check.py` refuses a composite pass/fail score** and returns `REFUSED_INSUFFICIENT_COVERAGE` (`INCOMPLETE_COVERAGE` in the Positioning Readiness Gate). Never certify a listing `"READY"` from title/subtitle text alone.
