# AI Search (GEO/AEO), Measurement, Testing & Evidence Gaps

## 1. How AI Retrieval, Query Fan-Out & Grounding Actually Work

Generative search engines (Google AI Overviews, AI Mode, ChatGPT Search, Perplexity, Claude, Copilot) run a **RAG grounding pipeline**:
- **Query fan-out:** Multi-constraint buyer prompts (Google reports AI Mode prompts average 3× classic query length) expand into multiple sub-queries across the underlying search index (Google for AIO/AI Mode/Gemini; Bing + web index for ChatGPT/Copilot; Brave + web for Claude; Perplexity index for Perplexity).
- **Passage extraction & corroboration:** Candidate passages are corroborated across top web pages, Knowledge Graph entities, and third-party sources. Clear `<h2>`/`<h3>` phrasing, concise upfront direct answers, real HTML comparison tables, and verifiable claims pointing to live HTTP `200` URLs improve extractability — without writing separate "AI-only" pages or fragmenting copy into unnatural micro-chunks.
- **Top-10 Google rankings do not guarantee AI citations:** Ahrefs (Mar 2026, 4M AIO URLs) found only 37.1% rank in Google's top 10 while 36.7% sit outside the top 100 (18% of non-ranking citations come from YouTube). Moz (2026, 40K queries) found 88% of AI Mode citations sit outside Google's organic top 10.

## 2. Ghost Citations, Citation vs. Recommendation & Off-Site Consensus

- **Ghost Citations (Semrush 2026):** **61.7%** of brand appearances in AI answers are ghost citations (linked URL with no brand name in the answer prose). Engines behave inversely:
  - **ChatGPT:** attaches URL citations in **87.0%** of appearances, names the brand in prose in only **20.7%**.
  - **Gemini:** names the brand in prose in **83.7%** of appearances, attaches a citation link in only **21.4%**.
- **Citation ≠ Recommendation:** Getting cited means your page informed the answer; getting *recommended* onto a buyer shortlist depends heavily on **third-party consensus** across off-site surfaces. Self-promotional "best [category]" listicles frequently get cited in answers that recommend competitors instead.
- **Off-site corroboration signals:** Across 75,000 brands with DR >40 (Ahrefs Dec 2025), branded web mentions correlated at Spearman `0.656–0.664` (AIO/ChatGPT) and `0.709` (AI Mode) versus `0.218` for raw backlink count, with **YouTube** showing the strongest cross-platform correlation alongside GitHub, Reddit, Wikipedia/Wikidata, G2/Capterra, and press. **Statistical discipline:** Spearman correlation is *not* proof of causation and not a "3× strength multiplier"; treat it as a strong signal to close off-site consensus gaps (consistent product description, category, and pricing across site, GitHub, YouTube, LinkedIn, and review profiles).
- **Format volatility:** Platform format preferences shift abruptly (e.g., ChatGPT updates demoting templated listicles in favor of primary/official product & doc pages). Evergreen winners across all engines are **original data/benchmarks, official product/pricing/docs pages, interactive tools, and technical walkthroughs**.

## 3. Measurement & Pipeline Attribution (No Vanity Metrics)

1. **Reject single-run "AI Rank #1" tracking:** Fishkin & O'Donnell (Feb 2026, 2,961 prompts across ChatGPT, Claude, Google AI) found **<1%** of runs returned the same brand list and **<0.1%** returned the same order. Instead, test a fixed 50–100 buyer prompt set across **multiple runs (≥3–5× per engine)** monthly and report:
   - **Brand Mention Rate** (`mentions / n` with sample size)
   - **Citation Link Rate** (separates real mentions from Ghost Citations)
   - **Shortlist Recommendation Rate** & **Share of Voice** vs. direct competitors
2. **Search Console & Bing WMT:**
   - **GSC Generative AI Performance** (clicks + CTR live Dec 2026): segment Branded vs. Non-Branded and compare AI Overviews/AI Mode against standard Search. Remember GSC excludes external assistants (ChatGPT/Claude/Perplexity).
   - **Bing Webmaster Tools AI Performance & Topics Portfolio** (2026): export Top Opportunity Queries where competitors earn citations.
   - **Sep 12, 2025 `&num=100` Guard:** Never compare pre-Sep 12, 2025 GSC impressions against post-Sep 2025 impressions without annotating the bot-impression cleanup.
3. **GA4 + CRM Pipeline Attribution:**
   - Track GA4's `AI Assistant` channel plus a custom referrer regex:
     ```regex
     .*(chatgpt\.com|chat\.openai\.com|perplexity(\.ai)?|claude\.ai|gemini\.google\.com|copilot\.(microsoft\.)?com|deepseek\.com|grok\.(x\.)?com|x\.ai|meta\.ai).*
     ```
   - Add a free-text **"How did you hear about us?"** signup field into CRM (HubSpot/Salesforce) to capture dark/delayed AI referrals.
   - Report **Revenue per Organic/AI Visit**, **Conversion Rate by Landing Template**, **Branded Search Volume**, and **Content-Influenced Pipeline** — never invent traffic-to-revenue multipliers.

## 4. Controlled SEO Testing & Operating Cadence

- **Why test:** Pinterest reported only **40%** of SEO hypotheses produced statistically significant positive results (60% neutral or negative).
- **Split-test thresholds:** Because there is one Googlebot, split statistically matched groups of templated pages server-side (Control vs. Variant). SearchPilot's standard bar is hundreds of similar URLs and **≥30,000 monthly organic sessions**; directional tests (`CausalImpact` / SEOTesting) can run down to ~50+ clicks/day and ≥100 pages with ≥2× pre-period vs. post-period (e.g., 4 weeks pre / 2 weeks post).
- **Hard testing rules:** Never run user CRO A/B tests and page-level SEO split tests concurrently on the same template. Never launch or judge SEO tests during an active Google Core Update (wait until rollout completes + 1 full week). On smaller sites, run staged rollouts on 10–20 URLs matched against untouched siblings over equal 28-day post-render GSC windows.

### Operating Cadence
- **Weekly (30 min):** Check `status.search.google.com` (freeze template tests during rollouts); check GSC Crawl Stats & CDN logs for `5xx`/`404` surges or unreachable `robots.txt`; run staging leak checks (`site:*.vercel.app "Brand"`, `site:staging.domain.com`); verify IndexNow pings and honest `<lastmod>`.
- **Monthly (2–3 hrs):** Segment GSC Branded vs. Non-Branded + Gen AI Performance; check Bing WMT AI Topics Portfolio; inspect verified server logs (`Googlebot`, `Bingbot`, `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot` crawl share, 404 waste, >500KB/>1MB HTML); review GA4 AI regex + CRM revenue-per-visit; remediate `Poor` mobile CrUX CWV templates.
- **Quarterly (Half-Day):** Run 4-Gate Content Pruning (adjusting for Sep 2025 `&num=100`); fetch top-50 commercial/docs URLs with JS disabled (`seo.py crawl`) to catch CSR regressions; full crawl for canonicals, redirect chains, orphans, `hreflang`, retired schema, and dead outbound links; re-run fixed multi-iteration AI prompt set for Mention Rate vs. Citation Rate deltas.

## 5. Contested Claims & Evidence Gaps (Never State as Proven Fact)

Always flag uncertainty honestly on these seven actively contested areas (as of late 2026 / early 2027):
1. **AI traffic conversion multiples (23× / 4.4× vs. null):** Ahrefs' 23× figure skewed heavily to homepage/product/free-tool landings; Amsive & Growth Syndicate found no universal B2B uplift. Measure your own CRM conversion rate.
2. **Headline zero-click percentages (68.01% vs. 22.4% vs. 37%):** Competing panel methodologies (mobile web + refinements vs. desktop-only excluding refinements) diverge sharply. Track segmented GSC CTR on your own site.
3. **Googlebot 2MB HTML enforcement strictness:** Documented Feb 3, 2026, yet DebugBear observed zero truncation in GSC URL Inspection. Treat <500KB–1MB as cheap risk mitigation, not a guaranteed cliff.
4. **Edge-case AI bot JS execution:** Isolated logs saw occasional `OAI-SearchBot`/`PerplexityBot` script runs and ~1/800 `Bingbot` renders, but no AI vendor guarantees JS rendering. Always SSR critical content.
5. **Long-horizon schema effects on AI citations:** Ahrefs' May 2026 null result tested 30 days across pooled schema types; slower 90–180 day entity-graph effects remain unverified.
6. **Leaked Google attribute weights:** May 2024 Content Warehouse leak and DOJ exhibits confirm existence (`NavBoost`, `T*`, `Q*`, `P*`, `siteFocus`, `clutterScore`) but not active weights. Use as architectural intuition only.
7. **Perplexity `robots.txt` compliance & Jan 2027 Core Update:** Cloudflare alleged stealth bypasses (Perplexity denied) — use WAF/IP controls for hard opt-outs. The freshness-focused Jan 2027 Core Update's real-world SaaS impact remains to be measured post-rollout.
