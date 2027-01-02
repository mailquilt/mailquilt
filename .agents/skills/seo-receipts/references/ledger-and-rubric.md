# Receipt Ledger Format, Search Readiness Gate & Area Health Rubric

Every audit writes its structured findings to `<audit-dir>/ledger.txt`, validated mechanically by `python3 <skill-dir>/scripts/seo.py check <audit-dir>`, and renders `<audit-dir>/REPORT.md` via `seo.py report <audit-dir>`. Never invent a `/100` SEO score or present an unverified guess as a proven defect.

## 1. Binary Search Readiness Gate + Area Health

Replace arbitrary `/100` scores with two clear signals:

1. **Search Readiness Gate (computed by `seo.py report`):**
   - **`BLOCKED`** — one or more verified `blocker` findings exist (crawling/indexing/rendering self-sabotage, accidental `noindex` on revenue/docs pages, catch-all HTTP `200` soft 404s, `hreflang`/canonical contradictions deleting locales, staging leaks, hidden prompt-injection/spam violations, or active pruning plans driven by a telemetry artifact).
   - **`READY`** — zero `blocker` findings verified in scope.
2. **Area Health (one `AREA` line per audited area):**
   - Standard areas (include only those in scope): `Crawl & Bot Access`, `Indexation & Canonicals`, `Rendering & AI Extractability`, `Metadata & On-Page`, `Structured Data & Entity Graph`, `Content, Freshness & E-E-A-T`, `Architecture & Internal Links`, `Measurement & Compliance`.
   - Health tiers:
     - `strong` — clean, verified, no `blocker` or `high` findings
     - `solid` — minor `medium`/`low` improvements only
     - `debt` — `high` findings or systemic template debt that limits growth
     - `risky` — active `blocker` findings or serious compliance/spam exposure

## 2. Severity Bar

| Severity | Definition | Required in Ledger |
| --- | --- | --- |
| `blocker` | Active or imminent loss of crawling, indexation, or healthy search traffic: accidental `noindex` / `X-Robots-Tag: noindex`, default-deny `robots.txt` blocking search/AI search, catch-all HTTP `200` soft 404s, cross-locale canonicals deleting locales, public staging leaks, hidden prompt-injection/cloaking, or an active plan proposing to prune healthy high-traffic sections based on a telemetry artifact (e.g., Sep 12, 2025 `&num=100`). **Cannot use provenance `INFERRED`.** | `RECEIPT`, `FIX`, `VERIFY`, cited by at least one `blocked` `AREA` |
| `high` | Material template-scale defect or policy/legal exposure that degrades visibility or trust without fully deindexing the site: CSR-only blank pricing/docs pages, >2MB uncompressed HTML risking truncation, broken/noindex sitemap entries, one-way `hreflang`, paginated canonical-to-page-1, dynamic `new Date()` fake freshness, scaled thin-content bloat, or **FTC 16 CFR Part 465 / Google review-snippet violations** (scraped third-party ratings, undisclosed employee reviews). | `RECEIPT`, `FIX`, `VERIFY` |
| `medium` | Meaningful optimization, schema, or measurement hygiene gap: title >70 chars, duplicate titles, missing `SoftwareApplication.offers`, self-serving `Organization.aggregateRating`, RFC 9309 named-group private-path omission, orphan sitemap URLs, HTML >500KB, build-stamp `<lastmod>`, or **flawed KPI/measurement methodology** (single-run AI rank tracking, unverified conversion multiples). | `RECEIPT` (and `FIX`/`VERIFY` when actionable) |
| `low` | Minor hygiene (missing `x-default`, generic anchors, missing `alt` on non-hero images, `<title>` brackets). Never prioritize over `blocker`/`high`. | `RECEIPT` |
| `info` | Policy confirmations, retired schema notices (`FAQPage`/`HowTo`), deliberate `noindex` checks, or benign reporting artifacts already neutralized. | `RECEIPT` |

## 3. Provenance Tags

Every `FINDING` must declare how it was established:
- `SCRIPT` — output of `seo.py` (`robots`, `fetch`, `crawl`, `repo`, `gsc`, `diff`)
- `HTTP` — direct `curl`/HTTP header or status observation
- `CODE` — verified file and line in the local repository
- `GSC` — Google Search Console, Bing Webmaster Tools, GA4, or server logs provided by the user
- `TOOL` — external tool output (Lighthouse, CrUX, Rich Results Test, Screaming Frog, Firecrawl, Ahrefs/Semrush MCP)
- `INFERRED` — analyst judgment or sampled pattern needing confirmation (**forbidden on `blocker` findings**)

## 4. Exact `ledger.txt` Line Formats

```text
MODE audit|codebase|drop|ai-search|strategy
TARGET https://example.com (or /path/to/repo)
SUMMARY One-sentence verdict naming the gate outcome and top 1-2 moves.

COVERAGE Crawl & raw HTML | 30 URLs crawled from sitemap + homepage | Raw HTML only; JS-rendered DOM not executed
COVERAGE Local repo | Next.js App Router (src/app, public/) | Staging CDN headers outside repo not inspected

GAP Search Console / GA4 | Not connected in this session; traffic drops and indexation counts unverified
GAP Field Core Web Vitals | No CrUX API access; LCP/INP/CLS field pass status unverified

DECISION AI crawler policy | Disallow GPTBot/ClaudeBot/Google-Extended for training while keeping OAI-SearchBot/Claude-SearchBot/PerplexityBot open

AREA Crawl & Bot Access | blocked | risky | R-01 blocks Bingbot and AI search crawlers via wildcard Disallow
AREA Rendering & AI Extractability | ready | debt | Pricing table is CSR-only (P-01); marketing copy is SSR

FINDING R-01 blocker SCRIPT robots.txt:1-4: Default-deny robots.txt blocks Bingbot and all AI search crawlers
RECEIPT R-01: seo.py robots reported Bingbot=False, OAI-SearchBot=False, Claude-SearchBot=False, PerplexityBot=False via wildcard:* (Disallow: / at line 2)
FIX R-01: Switch User-agent: * to default-allow, disallow only private paths (/app/, /api/internal/), and opt out of training bots individually
VERIFY R-01: python3 <skill-dir>/scripts/seo.py robots https://example.com --path /pricing

FINDING P-01 high HTTP https://example.com/pricing: Pricing page ships 18 visible words and zero prices in raw HTML (CSR-only)
RECEIPT P-01: seo.py fetch reported word_count_raw_html=18 and visible_prices_raw_html=[] on HTTP 200 (html_bytes=42100)
FIX P-01: Server-render tier names, monthly/annual prices, and limits in initial HTML so non-JS AI crawlers and Bingbot can extract them
VERIFY P-01: python3 <skill-dir>/scripts/seo.py fetch https://example.com/pricing
```

## 5. Checker Failure Codes (`seo.py check`)

| Code | Meaning & Fix |
| --- | --- |
| `BAD FINDING / RECEIPT / VERIFY / FIX / AREA / COVERAGE` | Syntax mismatch — follow the exact pipe/colon templates above. |
| `NO MODE / NO TARGET / NO SUMMARY / NO COVERAGE / NO AREA` | Required top-level header missing from `ledger.txt`. |
| `NO RECEIPT <id>` | Finding has no `RECEIPT <id>:` line citing observed output. |
| `DUPLICATE FINDING ID <id>` | Two `FINDING` lines share the same ID; give every finding a unique ID. |
| `BLOCKER UNPROVEN <id>` | `blocker` finding used `INFERRED`; verify via `SCRIPT`/`HTTP`/`CODE`/`GSC`/`TOOL` or lower severity. |
| `NO VERIFY <id>` / `NO FIX <id>` | `blocker` or `high` finding is missing a concrete fix or verification command. |
| `GATE MISMATCH` | At least one `blocker` exists, but no `AREA` is marked `blocked`. |
| `BLOCKED AREA UNNAMED` | An `AREA` is marked `blocked` without citing a verified `blocker` ID in its notes. |
| `READY AREA CITES BLOCKER` | An `AREA` marked `ready` cites a `blocker` ID — either mark the area `blocked` or correct the citation. |
