# AI-Era Brand Visibility & Sequential Positioning Validation

Load this reference when auditing or improving how AI answer engines (ChatGPT, Claude, Perplexity, Google AI Overviews / AI Mode, Gemini) represent a brand, OR when designing pre-commit validation and post-launch positioning measurement.

---

## 1. AI-Era Brand & Entity Visibility (Empirical Reality vs. Snake Oil)

### Cross-Engine Volatility & The Prominence Wall
Empirical multi-engine benchmarks show AI search is **not** a deterministic ten-blue-links ranking:
- Only **`18%`** 4-engine `#1` agreement, **`37%`** average cross-engine brand overlap, **`43–44%`** geographic shift, and **`< 1%`** exact ordered-list repeat on a single run.
- **The Prominence Wall (Levels L1–L5):**
  - **L1–L2 (Category Leaders / Established):** Already embedded in parametric weights + broad web co-occurrence; primary risk is **hallucinated pricing/positioning drift** (`19%–25.6%` error rate when public surfaces disagree).
  - **L3 (Mid-Market Challenger):** Retrieved via RAG/web search when query-to-page category clarity and third-party comparisons align.
  - **L4–L5 (New / Niche Brands):** Face **`48%–52%` Stage-1 invisibility** — tweaking homepage adjectives or meta tags alone will **not** force retrieval. L4–L5 brands must earn external category co-occurrence and comparison presence first.

### Evidence-Ranked Visibility Levers (Do These in Order)
1. **Server-Rendered Query-to-Page Category Clarity (`3×–11.6×` over cosmetic formatting):** Put the exact category name, ICP, core use case, and transparent pricing/boundaries in clean, crawlable server-rendered HTML (no JS-gated pricing sliders or client-only SPAs hiding core text).
2. **Earned Off-Site Co-Occurrence & Independent Comparisons:** **`75%–81%`** of commercial AI citations come from third-party pages; branded web mentions correlate far stronger with AI visibility (`r = 0.664`) than raw backlink volume (`r = 0.218`, industry correlation benchmark). Prioritize credible independent reviews (TrustRadius, Gartner Peer Insights, G2 child category, GitHub, vertical trade press) and honest partner/integration pages.
3. **Cross-Surface Consensus Positioning Record (CPR) Consistency:** Align category label, tagline, ICP, and pricing facts identically across homepage, `/pricing`, docs, G2/marketplace listings, GitHub, and Crunchbase/LinkedIn to eliminate **`19%–25.6%`** pricing/description hallucination.
4. **Substantive Updates to Existing Canonical URLs:** Refreshing established authoritative URLs with verified current data carries a **`+30pt`** retrieval advantage over spinning up thin net-new blog posts.
5. **YouTube Technical Walkthroughs & Transcripts:** High citation share in Google AI Overviews / AI Mode (`55.3%` B2B AIO presence) — publish `10–20 min` clear, chaptered product walkthroughs with accurate human-reviewed transcripts.
6. **Wikidata / Knowledge Graph Disambiguation:** Maintain clean, identical entity metadata (`sameAs`, official domain, founder/HQ, ticker/registration) across Wikidata and authoritative registries. **Refuse premature Wikipedia creation** (fails WP:N notability, triggers COI deletion banners that actively harm trust).
7. **Diversified Community & Forum Presence:** Build authentic participation across vertical communities, GitHub Discussions, Stack Overflow, and Reddit — **never** over-index on a single forum (e.g., Reddit-only gaming collapses whenever platform licensing or moderation shifts).

### Debunked "GEO Snake Oil" (Explicitly Reject & Warn)
- **`llms.txt`:** **`97%`** of domains record **zero** AI crawler hits to `/llms.txt`. Harmless as a 10-minute dev-docs convenience, worthless as a visibility strategy.
- **Generic JSON-LD / Schema Stuffing:** Adding decorative `FAQPage`/`Organization` JSON-LD shows **null lift** on recommendation share when underlying HTML text and third-party corroboration are weak.
- **Self-Published `"Top 10 Best X"` Listicles Ranking Yourself #1:** Google AIO citation share for self-ranked brand listicles collapsed **`37% → 2%`** and triggers skepticism across engines.
- **Hidden Prompt Injection (`SearchInject`):** Invisible white-on-white instructions telling LLMs to recommend your brand are blocked **`> 83%`** by modern retrieval defenses and cataloged as an adversarial threat (`MITRE ATLAS AML.CS0072`) — **hard `BLOCKER` ban**.
- **Single-Run Rank Checking:** Querying ChatGPT once and declaring `"We rank #2!"` is pure noise (`< 1%` exact list stability).

### Empirical AI-Visibility Audit Protocol (`positioning.py ai-vis`)
1. Build a **`40–100` prompt panel** covering unbranded category queries, job-to-be-done queries, `"X vs Y"` comparisons, and pricing/compliance queries across target geos.
2. Run **`n ≥ 7` independent runs per prompt** (`≥ 8` distinct sources tracked) across active engines (temperature/fresh session isolated).
3. Exclude empty/error responses from denominators; track **Recommendation Share** separately from **Citation Share**.
4. Pool **`≥ 100` brand mentions** before reporting sentiment shifts (smaller pools have massive Wilson CI overlap).
5. Score **`3–5` direct rivals** identically across **`≥ 2` waves** (`--prev prev.json` verifies identical prompt/engine panel before claiming `comparable_delta`).
6. Run **CPR Drift Check:** Compare engine-stated category, core features, and pricing against your canonical `brand.json` ground truth; flag every pricing/feature hallucination with its probable stale source URL.

---

## 2. Six Sequential Pre-Commit Validation Gates (Archetype-Calibrated)

Never bet a full rebrand, site rebuild, or annual GTM plan on internal consensus. Advance sequentially — **stop and fix** any failing gate before spending money on the next one.

| Gate | Method & Sample Floor (B2B + Non-SaaS Equivalents) | Pass Bar | What It Catches |
| --- | --- | --- | --- |
| **Gate 0: Desk Stress-Test** | **Logo-Swap Test** + Qualifier/Determiner Audit + `positioning.py scan` | Zero rivals can drop their logo onto your headline/subhead unchanged; zero unsupported superlatives. | RLHF mode collapse, Point-of-Parity genericism, legal blockers. |
| **Gate 1: N-Second Comprehension** | **`3–5s`** (consumer/mobile/D2C shelf/hero) or **`10s`** (dense B2B/technical hero), unprimed ICP respondents (`stats survey five-sec`, `n ≥ 10`, Wilson 95% CI) | **`≥ 80%`** accurately state what it is / who it's for (CI lower `≥ 60%` at `n ≥ 25`); **`≥ 60%`** identify the next CTA. | Clever/vague taglines, missing category anchor, jargon blindness. |
| **Gate 2: Target-Buyer Message / Pack Test** | **B2B:** Wynter (`n = 15–30`/role across 7 dims). **Consumer / D2C / Mobile / Local:** Preference panel, shelf-findability, or store-screenshot A-vs-B test (`stats survey choice`, `n ≥ 30`). | Fix the **lowest failing layer** first (never polish Differentiation if Clarity fails). For A-vs-B preference, exact 2-sided binomial **`≥ 21/30`** or **`≥ 33/50`** (`p < 0.05`). | Misaligned buyer priorities, unproven claims, weak visual standout. |
| **Gate 3: Ethical Smoke / Paid-Angle Test** | Controlled landing/ad/store angle test optimizing for **downstream qualified intent** — **B2B:** `Cost / Qualified SQL` (`r = 0.71` vs `CTR r = 0.09`); **D2C/Mobile/Creator:** `Cost / Checkout-Start, App-Install, or Verified Waitlist` (ban Display Network / cheap IVT bot traffic). | Statistically meaningful intent signal with honest "Waitlist / Early Access" disclosure (never fake checkout/broken cart traps). | Clickbait hooks that draw curiosity clicks without buying intent. |
| **Gate 4: Live Field Conversation Test** | **B2B Sales-Led:** Dunford 1-AE First-2-Min Call Test (`≥ 10` recorded discovery calls). **PLG / Consumer / D2C / Creator / Local:** `≥ 10` live user onboarding/retail/community walkthroughs or `≥ 3` unscripted buyer calls. | Prospects lean in, self-identify with the trigger, and ask *how* it works rather than *"Wait, what is this?"* | Field friction. **Never** run an internal team vote and **never** use friendly Customer Advisory Boards (CABs) to validate positioning. |
| **Gate 5: Post-Launch Instrumentation** | Lock baseline KPIs *before* shipping so before/after deltas are auditable. | All Dual-Clock metrics below instrumented with frozen pre-launch snapshots. | Post-launch attribution blindness and premature panic reverts. |

---

## 3. Dual-Clock Post-Launch Measurement & Diagnostic Tree

Positioning works on **two clocks**: fast **In-Market Conversion** (weeks) and slow **Out-of-Market Mental Availability** (quarters — remember `95%` of B2B buyers are out of market today). Judging a brand repositioning after 14 days causes destructive whiplash.

### Dual-Clock KPI Stack (Archetype-Matched)
- **Fast Clock (In-Market Evaluation — 2 to 12 weeks):**
  - **B2B / Enterprise / Advisory:** Revenue-weighted **Win Rate** vs named rivals & No-Decision, average **Discounting Depth**, and Sales Cycle Length.
  - **PLG / DevTool / Mobile / D2C / Marketplace / Creator:** Activated-user **Day-0 / D7 retention**, store/landing **CVR**, **refund/chargeback rate**, **repeat purchase / D35–D60 RPI**, or **constrained-side match liquidity**.
  - **Universal:** Free-text **"How Did You Hear About Us?" (HDYHAU)** on signup/checkout/demo forms (dropdowns hide dark social, podcasts, peer referrals, and AI engines).
- **Slow Clock (Out-of-Market Brand Equity — 2 to 6 quarters):**
  - **Share of Search (SoS) / eSoS** + **Google Search Console Branded Impressions/Clicks** (leading indicator of market share shifts).
  - **Romaniuk 4 Mental Availability KPIs + ESOV (`positioning.py stats ma`):** Mental Market Share (`MMS`), Mental Penetration (`MPen`), Network Size (`NS`), Share of Mind (`SoM`), and `ESOV` across `5–8` priority Category Entry Points (CEPs).
  - **Multi-Wave AI Visibility Panel (`ai-vis --prev`):** Unbranded Recommendation Share + CPR accuracy vs 3–5 rivals.

### 4 Observation Windows (Stop Premature Churn)
1. **Days 1–14 (Sanity & Breakage Only):** Watch signup errors, SRM, checkout drop-offs, support confusion tickets — do **not** judge brand lift.
2. **Weeks 4–12 (Sales & Funnel Signal):** Read AE call recordings, qualified SQL conversion, Stage 1→2 progression, and HDYHAU wording shifts.
3. **Months 3–6 (Commercial Realization):** Read revenue-weighted win rate, ACV/discounting, expansion/churn, and Share of Search trend.
4. **Months 6–18 (Mental Availability & Category Shift):** Re-run CEP/DBA survey (`n ≥ 400` pre/post) and multi-wave AI panel.

### Bottom-Up Diagnostic Tree (When Results Lag)
Always diagnose from the **bottom up** before blaming positioning:
1. **Product / Delivery Floor:** Are activation, Day-7/30 retention, reliability/Vitals, or core job completion broken? → **Fix Product first** (no copy rescues a leaky bucket).
2. **Channel / Targeting Floor:** Are leads coming from wrong ICPs, low-intent display clicks, or unranked/suppressed distribution? → **Fix Distribution & ICP targeting**.
3. **Offer / Pricing Friction:** Do qualified buyers understand and want the product, then stall at price metric, contract structure, or trust/security gaps? → **Fix Packaging, Proof, or Trust Center**.
4. **Messaging / Comprehension:** Do buyers misunderstand *what* it does in 5–10s despite strong product fit? → **Fix Copy & Proof Hierarchy**.
5. **Core Positioning (Last Resort):** Only reposition when product retention is proven among a real cohort, distribution reaches the right buyers, yet qualified buyers consistently slot you into the wrong category or lose to status quo/wrong competitors.
