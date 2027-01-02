# Search Engines, AI Crawlers, Rendering, Sitemaps & `robots.txt` (Late 2026)

Every platform enforces distinct JavaScript rendering limits, crawler tokens, and `robots.txt` rules. Never treat all bots as interchangeable with `Googlebot`.

## 1. Engine & Crawler Rules Matrix

| Engine / Platform | Crawlers & Control Tokens | Executes JS? | `robots.txt` & User-Fetcher Rules | AI / Snippet Controls | Key Indexing Notes |
| --- | --- | --- | --- | --- | --- |
| **Google Search, AIO, AI Mode** | `Googlebot` (Search/AIO/AI Mode/Discover), `Google-Extended` (Gemini training/non-Search grounding), `GoogleOther` (R&D), `Google-Agent` (user fetcher) | **Yes** — Evergreen Chromium (WRS), ~5s internal render snapshot clock, **2MB uncompressed HTML cap** per resource (Feb 3, 2026), 30-day JS/CSS cache | Common crawlers obey `robots.txt`; user-triggered fetchers generally ignore it. Verify via `common-crawlers.json` or fcrDNS. | GSC Search generative AI control opts out of AIO/AI Mode without hurting Search; `Google-Extended` opts out of training; `nosnippet`, `data-nosnippet`, `max-snippet` restrict AIO input; `__usage_ai-training` planned early 2027. | Uses JSON-LD for active rich results only. **Ignores `llms.txt`**. Does **not** support IndexNow. GSC Gen AI API (clicks + CTR) live Dec 2026. |
| **Bing & Microsoft Copilot** | `Bingbot` (Bing, Copilot, DuckDuckGo web backend, partner grounding) | **Selective / Unreliable** — Edge/Chromium exists, but Bing warns against CSR for critical content (~1 render per 800 loads in a 2026 log sample); ~1MB soft HTML cap | Obeys `robots.txt` **including `Crawl-delay`**. Verify via `bingbot.json` / `*.search.msn.com`. | Supports `data-nosnippet` (added Oct 15, 2025 — keeps text for ranking, limits Copilot/caption display), `nosnippet`, `noarchive`, `max-snippet`, `noindex`. | **IndexNow** push indexing (Bing/Yandex/Seznam/Naver — **not Google**); deleted Disavow tool Sep 2023; BWT AI Performance & Topics Portfolio live 2026. |
| **ChatGPT Search (OpenAI)** | `OAI-SearchBot` (Search citations), `GPTBot` (training), `ChatGPT-User` (live user fetch), `OAI-AdsBot` | **No (Measured)** — Downloads `.js` (~11.5% on `nextjs.org`) without reliable execution; `ChatGPT-User` fetches raw HTML (~5s timeout). | `OAI-SearchBot` & `GPTBot` obey `robots.txt` independently (~24h lag). `ChatGPT-User`: *"robots.txt rules may not apply."* IP JSONs at `openai.com/*bot.json`. | Allow `OAI-SearchBot` + Disallow `GPTBot` = cited in Search while opting out of training. | High 404 fetch waste (~34.8% on Vercel network); OpenSEOTest observed `ChatGPT-User` ignoring JSON-LD. |
| **Perplexity** | `PerplexityBot` (search index; states no foundation-model training), `Perplexity-User` (live user fetch) | **No (Measured)** — Failed Vercel/MERJ Dec 2024 and GSQi Oct 2026 JS rendering tests. | `PerplexityBot` obeys `robots.txt` (~24h); `Perplexity-User` generally ignores it. **Disputed:** Cloudflare (Aug 2025) logged 3–6M daily stealth Chrome/Mac bypasses; Perplexity denied. | Disallow `PerplexityBot` for index opt-out; hard opt-outs require WAF/IP enforcement. | Strong recency bias (~50% of citations from current-year pages in Seer data); always renders clickable links. |
| **Claude Search (Anthropic)** | `Claude-SearchBot` (search quality), `ClaudeBot` (training), `Claude-User` (live user fetch) | **No (Measured)** — Fetches JS (~23.8%) and images (~35.2%) without rendering; failed Oct 2026 JS tests. | All three documented as obeying `robots.txt` **including `Crawl-delay`**; `Claude-User` can be disallowed via `robots.txt`. Fixed published IPs. | Block `ClaudeBot` for training opt-out while allowing `Claude-SearchBot` & `Claude-User` for search citations. | High 404 fetch waste (~34.2%); `Claude-Code` reads `llms.txt` only when explicitly directed, never speculatively. |
| **Apple Search (Siri, Spotlight, Safari)** | `Applebot` (crawler), `Applebot-Extended` (**control token only** — never crawls) | **Yes** — Renders in a browser; keep JS/CSS/XHR unblocked in `robots.txt`. | Obeys `robots.txt`; **falls back to `Googlebot` rules** if no `Applebot` group exists; ignores `Crawl-delay`. Verify via `*.applebot.apple.com` or `applebot.json`. | Disallow `Applebot-Extended` for training opt-out without affecting Search; `nosnippet` retains title-only listing. | Any log hit claiming UA `Applebot-Extended` is spoofed. |
| **Brave Search** | `BraveSearchBot` / Brave Crawler + Web Discovery Project (100% independent index since Apr 2023) | Unverified — assume SSR required. | Obeys `robots.txt` for crawling; requires `noindex` to remove already-indexed URLs. | Standard `noindex` / `robots.txt`. | Powers Ask Brave & Brave Search API used by third-party AI apps (including Claude fallback retrieval). |
| **DuckDuckGo** | Bing web index + `DuckAssistBot/1.2` (real-time AI answers) | Inherits Bing web index limits; assume raw HTML for `DuckAssistBot`. | `DuckAssistBot` obeys `robots.txt` (72h propagation); IP JSON at `duckduckgo.com/duckassistbot.json`. | `DuckAssistBot` explicitly does **not** train AI models; blocking it opts out of AI answers only. | Bing Webmaster Tools + IndexNow directly govern most DuckDuckGo organic visibility. |
| **Meta AI** | `Meta-ExternalAgent` (crawling/training/search), `Meta-ExternalFetcher` (user fetch) | Unverified — assume SSR required. | `Meta-ExternalAgent` obeys `robots.txt`; `Meta-ExternalFetcher` handles user-triggered fetches. | Blocking `Meta-ExternalAgent` is a deliberate policy choice (similar to training bots). | Document policy explicitly in `DECISION` if user asks about Meta AI crawlers. |
| **Yandex** | `YandexBot` | Conditional/Beta — weaker than Googlebot. | Obeys `robots.txt` (500KB cap), supports **`Clean-param`** (merges GET params), `Crawl-delay`, HTTP `429` throttling. | Standard `noindex`. | Supports **IndexNow**; treats subdomains strictly as separate sites. Explicit opt-out on Western sites is a policy choice (`info`), not a blocker. |

## 2. JavaScript Rendering, `noindex` Asymmetry, HTTP Redirects & Googlebot 2MB Cutoff

- **Standalone AI crawlers do not reliably execute JS:** Shipping pricing, docs, feature matrices, or comparison tables as a client-only SPA renders those pages blank to ChatGPT, Claude, Perplexity, and most Bingbot loads. Ship SSR, SSG, or ISR raw HTML for every public acquisition and documentation route; restrict CSR to post-load interactive widgets and authenticated `/app/` dashboards.
- **Raw vs. Rendered `noindex` asymmetry:** If raw initial HTML (or `X-Robots-Tag`) contains `noindex` or `none`, Googlebot skips rendering and drops the URL — JavaScript **cannot** remove a raw-HTML `noindex`. Conversely, if JS injects `noindex` after hydration, Googlebot honors it after rendering. Always diff raw HTML vs. rendered DOM for `meta robots` and `canonical`.
- **Googlebot WRS traps:** ~5-second internal snapshot clock (timers >5s dropped), stateless execution (no cookies/`localStorage`), aggressive 30-day JS/CSS caching (use content-hashed filenames like `main.[hash].js`), and weak discovery of JS-injected navigation (always emit native `<a href>` links in initial HTML).
- **HTTP status codes & edge redirects:** Use server-side `301`/`308` for permanent moves and single-host/trailing-slash normalization; avoid `302`/`307` on permanent canonical routes (including Cloudflare Workers `html_handling: "drop-trailing-slash"`/`"force-trailing-slash"` causing unexpected `307`s on `.html` assets/iframes); use `503` + `Retry-After` for temporary maintenance; use `404`/`410` for removed URLs without a close replacement. Never use `<meta http-equiv="refresh">` for permanent redirects.
- **2MB uncompressed HTML budget (Feb 3, 2026 doc):** Googlebot Search documents crawling/indexing only the first 2MB of uncompressed HTML (64MB for PDFs; external JS/CSS get separate 2MB budgets). Note DebugBear's Feb 2026 test observed zero truncation in GSC URL Inspection on 2MB+ pages, so exact production enforcement is undisclosed — keeping raw HTML comfortably under 500KB–1MB (no Base64 images, trimmed `window.__INITIAL_STATE__`, JSON-LD in `<head>`) is cheap risk mitigation.

## 3. XML Sitemaps & IndexNow Rules

- **Protocol caps:** Maximum **50,000 URLs** and **50 MB uncompressed** per sitemap file; split larger sites under a `<sitemapindex>`. Reference the sitemap in `robots.txt` and submit it in GSC & Bing WMT.
- **Clean canonical URLs only:** Every `<loc>` must return direct **HTTP `200`** (no `301`/`302`/`307`, no `4xx`/`5xx`), be indexable (no `noindex` or `robots.txt` block), and match its own self-referencing canonical URL.
- **Ignored vs. trusted tags:** Google ignores `<priority>` and `<changefreq>`. Google uses `<lastmod>` **only** when consistently verifiable (ISO 8601) — derive `<lastmod>` from substantive content commits, never deploy timestamps (or omit it).
- **IndexNow:** Instant push indexing for **Bing, Yandex, Seznam, and Naver** (also feeds DuckDuckGo/Copilot via Bing). Google does **not** participate in IndexNow; ping only when URLs are created, substantively updated, or deleted.

## 4. Production `robots.txt` Pattern (RFC 9309)

Under RFC 9309, a bot obeys **only** the single most specific `User-agent` group matching its token and ignores `User-agent: *`. Every named `Allow` group MUST repeat **all** wildcard disallows (including private paths and parameter rules), and every public subdomain (`docs.example.com`) requires its own `/robots.txt`. Never use `robots.txt` as authentication, save without a UTF-8 BOM, and check CDN/WAF "block AI bots" toggles that silently drop `OAI-SearchBot`, `Claude-SearchBot`, and `PerplexityBot`.

```text
# Default rules for standard crawlers
# WARNING (Sequence Rule): Add /*?sort= or /*?filter= Disallow ONLY for unindexed
# parameters. If parameter URLs are already indexed, deploy `noindex` first, wait
# for GSC deindexation, and only then add robots.txt Disallow.
User-agent: *
Disallow: /app/
Disallow: /api/internal/
Disallow: /*?sort=
Disallow: /*?filter=

# Opt OUT of foundation model training (preserves Search & AI citations)
User-agent: Google-Extended
Disallow: /

User-agent: Applebot-Extended
Disallow: /

User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

# Explicitly ALLOW AI Search / Grounding crawlers (repeating ALL wildcard disallows)
User-agent: OAI-SearchBot
Disallow: /app/
Disallow: /api/internal/
Disallow: /*?sort=
Disallow: /*?filter=
Allow: /

User-agent: Claude-SearchBot
Disallow: /app/
Disallow: /api/internal/
Disallow: /*?sort=
Disallow: /*?filter=
Allow: /

User-agent: Claude-User
Disallow: /app/
Disallow: /api/internal/
Disallow: /*?sort=
Disallow: /*?filter=
Allow: /

User-agent: PerplexityBot
Disallow: /app/
Disallow: /api/internal/
Disallow: /*?sort=
Disallow: /*?filter=
Allow: /

User-agent: DuckAssistBot
Disallow: /app/
Disallow: /api/internal/
Disallow: /*?sort=
Disallow: /*?filter=
Allow: /

# Yandex duplicate-parameter consolidation (repeating ALL wildcard disallows)
User-agent: Yandex
Clean-param: utm_source&utm_medium&utm_campaign&ref
Disallow: /app/
Disallow: /api/internal/
Disallow: /*?sort=
Disallow: /*?filter=

Sitemap: https://yourdomain.com/sitemap.xml
```

## 5. `llms.txt` Reality Check

- **Evidence:** Ahrefs' May 2026 log study across 137,210 domains found 28% publish `llms.txt`, **97% received zero requests**, and zero AI bots speculatively checked for missing `llms.txt` files (77% of the 3% traffic came from non-AI tools/checkers). Google's May 2026 AI optimization guide explicitly states Google does not support `llms.txt`.
- **Policy:** Do **not** recommend `llms.txt` as an AI search ranking or citation tactic. Deploy it only when explicitly requested for developer documentation directed to coding agents — keep it strictly plain links/descriptions, version-controlled, write-restricted, and audited for indirect prompt injection.

## 6. Staging, Preview & Branch Deploy Leaks

- Platform preview domains (`*.vercel.app`, `*.pages.dev`, `*.netlify.app`) usually inject `X-Robots-Tag: noindex`, but binding a custom staging domain (`staging.example.com`) or adding custom `_headers`/header rules routinely overrides `noindex` and leaks a full duplicate site into Google.
- **Defense:** Gate staging/previews behind HTTP Basic Auth, Vercel Deployment Protection, or Cloudflare Access. If public previews are required for external review, emit `X-Robots-Tag: noindex, nofollow` on every HTTP response, verify with `curl -sI`, and **never** pair `noindex` with `robots.txt Disallow: /` (blocking crawling prevents Googlebot from reading `noindex`, trapping leaked URLs in the index).
