# Software SEO Architecture, Content Strategy, Docs, pSEO & Compliance

## 1. Target Selection, Search Intent & Authority Reality

Seer Interactive's Apr 2026 intent breakdown (2.43B organic impressions): AI Overviews trigger on **95.4%** of comparison queries, **85.9%** of question queries, and **36.0%** of informational queries — but only **8.0%** of commercial and **5.0%** of transactional queries. Before recommending on-page copy tweaks, check **search intent format** (does the live SERP reward interactive tools, category hubs, docs, or long-form guides?) and **competitive authority fit** (if page 1 is locked by DR 85+ incumbents, target narrower multi-constraint JTBD queries and product-led utility instead of broad head terms):

| Query Class | AIO Exposure | Primary Goal | Defensible Page Architecture |
| --- | --- | --- | --- |
| **Transactional & Pricing** (`[category] pricing`, `[product] enterprise`) | Very Low (~5%) | Direct clicks & signups | Full pricing matrices in raw SSR HTML (never JS-gated sliders/calculators), transparent tier limits, security/compliance specs, instant trial/demo CTAs. |
| **Commercial & Multi-Constraint JTBD** (`best [tool] for [stack] with [compliance]`) | Low in classic SERPs (8%); high in AI Mode | Clicks + AI Mode shortlisting | Use-case pages built from real sales/support friction answering 40–100-word multi-condition criteria (e.g., self-hosted + SOC2 + Terraform provider). |
| **Comparisons (`X vs Y`) & Alternatives** | Very High (~95.4%) | AI citations + late-stage clicks | No puffery (QRG Sec. 5.2.3 downgrades exaggerated/unbacked claims). Publish verifiable feature tables, reproducible benchmarks, dated pricing, honest "when Competitor X fits better" guidance, and switching paths. |
| **Integrations & Templates** | Low–Moderate | Programmatic clicks + activation | Scale only with real product assets: supported triggers/actions, runnable workflows, editable live templates, or copy-paste config snippets. |
| **Migration & Error-Code Docs** (`migrate from X`, `ERR_...`) | High AIO / ChatGPT | Developer trust + grounded attribution | 79% of developers verify source attribution for AI answers. Own canonical error-code and upgrade docs with exact stack traces, root causes, tested patches, and version scope. |
| **Generic Glossaries (`what is [term]`)** | Very High | Deprioritize | Never mass-publish localized glossaries (Fortinet's 5,760 localized glossary pages dropped -50.6% in 9 days). Keep only tightly linked product-specific definitions. |

## 2. Software, E-Commerce & Marketplace Surfaces

- **Versioned Docs & API References:** Serve the latest stable release at an unversioned canonical path (`/docs/...`) so GitHub/Stack Overflow links compound permanently. Put unreleased docs at `/docs/next/...` with `noindex`. Keep old published versions tight (2–3 majors); **do not** force cross-version canonicals to `/docs/` when API behavior diverges (Google ignores mismatched canonicals) — apply `noindex` to archived versions while keeping the version switcher usable. Pre-render OpenAPI/Swagger endpoints as individual SSG/ISR pages rather than one CSR bundle (avoids AI JS blindness and 2MB HTML bloat).
- **Changelogs & Interactive Tools:** Indexable changelogs with ISO dates and breaking-change details feed AI recency preference (65% of AI bot hits hit pages <1 year old in Seer data). Interactive calculators/tools convert strongly — wrap client-side widgets inside SSR explanatory HTML so non-JS crawlers can index what the tool does.
- **Enterprise Evaluation Surfaces:** Explicitly verify limits, security, compliance, self-hosting, and migration pages — they rarely rank high in raw traffic reports yet carry disproportionate B2B purchase weight.
- **E-Commerce & Marketplace Inventory:**
  - *Temporarily out-of-stock:* keep HTTP `200` with clear availability status, restock ETA/notify-me, and links to in-stock alternatives.
  - *Permanently discontinued with a close successor:* `301` redirect to the successor SKU or parent category.
  - *Discontinued with no successor & no backlink equity:* return HTTP `404`/`410` (never bulk-`301` dead SKUs to `/`).
  - *Variants:* group color/size SKUs cleanly (`ProductGroup` + `hasVariant`) rather than spinning up near-duplicate thin pages.

## 3. Internal Linking, Crawl Depth & Subdomain vs. Subfolder Tradeoffs

- **Internal link graph & crawl budget:** Keep priority commercial, template, and docs pages within **≤3 clicks** of `/` via crawlable `<a href>` links (never `#hash` catalog traps or `div onclick`). Separate **body contextual in-links** from boilerplate `<nav>`/`<header>`/`<footer>` links — pages with `0` body in-links are weak topical signals. Crawl budget rarely constrains clean sites under ~10K URLs unless wasted on infinite faceted parameters, soft-404s, or redirect chains.
- **Subfolder default:** Default to **subfolders** for marketing and public documentation (pools link equity, host-level `Q*`, `robots.txt`, and crawl signals onto the apex domain; Yandex treats subdomains strictly as separate sites):

| Surface | Default | Valid Subdomain Exception |
| --- | --- | --- |
| Marketing blog & guides | `domain.com/blog/` | Distinct editorial media brand for a separate audience. |
| Public developer docs | `domain.com/docs/` (reverse-proxied via Workers/Vercel/Nginx) | Massive legacy standalone equity on `docs.domain.com`, strict CSP/cookie isolation, or vendor SLA constraints. |
| Logged-in SaaS app | `app.domain.com` (subdomain) | Always isolate authenticated app sessions/cookies from marketing crawl space. |
| International locales | `domain.com/de/` | ccTLDs (`.de`, `.jp`) only when legal/local branding requires national domains with dedicated local link budgets. |

## 4. Programmatic SEO (pSEO): 4 Mandatory Engineering Gates

Ship programmatic page sets **only** if every generated URL passes all four gates (otherwise expect SpamBrain Scaled Content Abuse — 0 of 8 disclosed pSEO crashes recovered through Dec 2026):
1. **Headline-Strip Test:** Removing `<h1>` and the swapped keyword still leaves proprietary, verifiable data (live telemetry, API schemas, verified reviews, real integration triggers) unique to that URL.
2. **Immediate Actionable Utility:** Visitors can complete a task on-page (run a calculator, edit a template, test an API call, inspect real pricing/specs).
3. **Validated Search Pattern Demand:** Permutations reflect proven human search demand, never Cartesian-product permutations (e.g., 576 terms × 10 languages).
4. **Automated Minimum-Data Thresholds:** Emit `noindex, follow` (or HTTP `404` on empty states) whenever an entity drops below minimum data density (e.g., `<3` real items or `0` verified listings), and exclude thin pages from XML sitemaps.

Hard prohibitions: never scrape competitor sitemaps for AI rewrites, never publish faster than domain experts verify facts, and never ship competitor pages that only swap brand names.

## 5. Anti-Bloat Hygiene: 4-Gate Pruning, Pagination & Faceted Navigation

### 4-Gate Content Pruning (Ten Speed Framework)
First adjust trailing 12-month GSC baselines for the **Sep 12, 2025 `&num=100` impression drop**. Evaluate aging URLs on:
1. **Traffic Trend** (multi-quarter decline in both clicks and impressions)
2. **Topic Relevance** (still matches current product & ICP)
3. **Cannibalization** (multiple URLs splitting impressions for the same GSC query)
4. **Backlink & Conversion Equity** (referring domains, pipeline assists, internal navigational weight)

- **Keep & Refresh:** retains relevance, positions 5–20, or backlinks.
- **Consolidate (`301`):** cannibalizing URLs with equity worth merging.
- **Remove (`410`/`noindex`):** **only** when all four gates fail simultaneously (never auto-prune 0-click URLs from a GSC CSV without checking referring domains, conversions, and page age).

### Pagination Rules (Google Official)
- Give every page a unique URL (`?page=2` or `/page/2` or `/page-2`, never `#page=2`).
- Link sequentially with native `<a href>` tags (crawlers do not click JS "Load More").
- Give **every paginated page (page 2+) a self-referencing canonical** — **never** canonicalize Page 2+ to Page 1 (orphans deeper items). Canonicalizing `?page=1` to the clean root (`/blog`) is fine.
- Return HTTP `404` on out-of-range page numbers. Ignore deprecated `rel="prev/next"` (dropped by Google in 2019).

### Faceted Navigation & The Sequence Rule
Classify every filter parameter:
- **Index** single high-demand facets as clean canonical landing pages with unique copy.
- Apply **`noindex, follow`** to low-demand multi-filter combinations.
- **Disallow in `robots.txt`** zero-value sort, view-mode, items-per-page, and tracking parameters.
- Return **HTTP `404`** on zero-result filter states.
- **Mandatory Sequence Rule:** If parameter junk is *already indexed*, deploy `noindex` first, wait for GSC to purge those URLs from the index, and **only then** add `robots.txt Disallow` — blocking crawling first blinds Googlebot to `noindex` and traps bloat permanently.

### International & `hreflang` Hard Rules
- Every localized URL must **self-canonicalize** (canonicalizing `/de/` to `/en/` deletes `/de/` from search).
- Bidirectional return links are mandatory (one-way `hreflang` is ignored).
- Use valid BCP 47 ISO 639-1 2-letter language + optional ISO 15924 script + optional ISO 3166-1 Alpha-2 region (case-insensitive, e.g., `en-gb` or `en-GB`; never `en-UK`, `EU`, `UN`, or numeric UN M.49 regions like `es-419`; note `LA` is Laos, not Latin America) plus `x-default`.
- Every `hreflang` target must return HTTP `200` (no `301`/`404`/`noindex`).
- Never use Geo-IP auto-redirects that trap US-based Googlebot; use non-blocking locale banners.
- For large locale × version trees, emit `hreflang` via XML sitemaps to avoid hundreds of `<head>` tags.

## 6. Freshness, E-E-A-T & Legal Compliance (Dec 2026)

- **Honest Freshness (QRG Sec. 9.4, Dec 10, 2026 & Jan 2027 Core Update):** Google explicitly instructs Quality Raters to score bumped "Last Updated" dates for trivial edits or dynamic current-date templates (`new Date()`) as **Low / Lowest**. Update visible dates, `dateModified`, and sitemap `<lastmod>` *only* after substantive factual/technical revisions; derive `<lastmod>` from real content commit dates, never build timestamps.
- **Verifiable Entity & Author Trust (QRG Sec. 2.5.2):** Publish clear company ownership, contact details, editorial standards, and named domain-expert authors linked to `/authors/<name>` `ProfilePage` URLs. Keep brand facts (pricing, specs, category) identical across site, GitHub, LinkedIn, G2, and docs.
- **FTC Final Rule on Consumer Reviews & Testimonials (16 CFR Part 465, effective Oct 21, 2024):** Federal civil penalties apply to AI-generated/fake reviews, sentiment-conditioned review incentives, undisclosed insider/employee testimonials, selectively suppressing negative reviews while claiming completeness, buying bot followers, and **company-controlled sites masquerading as independent review/comparison portals (§ 465.6)**.
- **Discover, News & Video:** Feb 2026 Discover Core Update penalizes clickbait and back-button traps and rewards ≥1200px non-logo hero images with `max-image-preview:large`. Google Favorites replaced Preferred Sources branding in Dec 2026. Video Mode indexes only dedicated watch pages where the video is the main above-the-fold content.
