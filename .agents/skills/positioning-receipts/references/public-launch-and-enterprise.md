# Public Launch Channels, PR, Crisis & Enterprise Trust Surfaces

Load this reference when crafting or auditing public launches (Show HN, Reddit, Product Hunt), executive/founder social (LinkedIn, X), developer surfaces (GitHub/Docs), PR/media kits, crisis comms, or enterprise proof surfaces (G2/Peer Insights/TrustRadius, Analyst Relations, Trust Centers, Case Studies, Hyperscaler Marketplaces, Video/Interactive Demos, Employer/IR alignment).

---

## 1. Community & Launch Playbooks (2025–2027 Platform Rules)

Run `positioning.py scan <file> --surface <show-hn|product-hunt|linkedin|x|reddit|github|pr|crisis>` to enforce exact character/word limits and anti-slop rules before shipping.

### Hacker News (`show-hn`)
- **Title:** Strictly **`≤ 80` characters**, prefixed with `Show HN:`, plain noun phrase describing what it does — zero hype words, zero exclamation marks, zero emoji.
- **Zero-Auth Runnable Demo:** Link directly to a working interactive demo, repo, or technical walkthrough accessible **without login or credit card**.
- **Aged Personal Account:** Post from a real founder/builder account with prior non-promotional comment history (never a fresh brand account or upvote ring).
- **Founder Comment (`≥ 300` words):** Post immediately explaining *why* you built it, concrete architectural trade-offs, where it breaks/doesn't fit, and how it compares honestly to the status quo. Zero AI-generated fluff or marketing superlatives.

### Reddit
- **Account Standing & Ratio:** Require healthy **Contributor Quality Score (CQS)**, earned in-subreddit karma, and **`≥ 9:1`** genuine helpful contributions to self-mentions.
- **Title / Bio Limits:** Title `≤ 300` chars; profile bio `≤ 200` chars.
- **Plain Disclosure & Anti-Spam:** State affiliation in the first sentence (`"I built this"` / `"Full disclosure: founder"`). Never cross-post identical copy across multiple subreddits (`cross-sub paste` triggers sitewide spam filters and moderator bans). Follow each subreddit's flair/self-promo day rules verbatim.

### Product Hunt (`product-hunt`)
- **Strict Field Limits:** Name **`≤ 40`** chars, Tagline **`≤ 60`** chars, Description **`≤ 500`** chars, Offer **`≤ 25`** chars, Promo Code **`≤ 15`** chars.
- **Visual Gallery:** `1270×760` px slides with **`≥ 3` real UI screenshots** showing concrete workflow states (not abstract gradient mockups).
- **2025–2026 Reality:** Manual curation features only **`~10%`** of launches (`~16/day`). **Self-hunting** performs on par with external hunters when the maker brings an engaged community; never pay for upvote services.
- **5 Launch Stop-Gates (Abort / Postpone PH if any hold):**
  1. No working self-serve product or interactive sandbox ready today.
  2. Target buyers are strictly enterprise procurement committees (`>$100K` ACV) who do not browse PH (treat PH as a minor backlink/PR asset, not a GTM milestone).
  3. Zero existing warm audience (`< 100` opted-in supporters) to trigger early legitimate discussion.
  4. Broken onboarding or unfixed P0 signup/billing bugs.
  5. Unprepared to answer technical comments live for 16–24 hours post-midnight PT.

### LinkedIn (`linkedin`) & X (`x`)
- **LinkedIn Limits & Mar 2026 Algorithm Rules:**
  - Headline **`≤ 220`** chars (first **`65`** chars visible in comment feeds); About **`≤ 2,600`** chars; Post **`≤ 3,000`** chars; fold clip at **`140`** chars mobile / **`210`** chars desktop.
  - **Engagement Pods & Comment-Gates Penalized (Mar 2026):** Automated engagement pods and `"Comment 'GUIDE' and I'll DM you"` lead-bait suffer heavy reach suppression (observed `-47%` reach drop on comment-gate bait).
  - **Format & Hashtags:** Native **Document Carousels (PDF)** outperform (`~1.39×` benchmark) vs Native Video (`~0.86×` benchmark) for B2B educational breakdowns. Use **`0` hashtags** (hard ceiling `≤ 5`; hashtags no longer expand distribution and signal spam).
  - **Hot-Take Risk Gate:** Contrarian claims must attack a broken *mechanism or assumption* backed by first-party data — never punch down on customers, specific individuals, or unverified rival claims.
- **X (`x`):** Free post **`≤ 280`** chars (Premium `≤ 25,000`), Bio **`≤ 160`** chars. Front-load the hook + any `@mentions` inside the first `280` chars. Avoid dropping an external URL inside a self-reply on high-reach threads (`≥ 1k` followers) when testing organic reach; put context/proof natively in-thread and link cleanly in bio or final note.

### GitHub & Technical Docs (`plg-devtool-ai`)
- Repo description **`≤ 350`** chars, topics **`≤ 20`**.
- `README.md` top screen must deliver: one-sentence architectural definition, **copy-paste install + `< 60s` working quickstart**, explicit *"When NOT to use this"* boundaries, and reproducible benchmark methodology (never cherry-picked unverified bar charts).

---

## 2. PR, Media Kits, Founder Decoupling & Crisis Communications

### Earned PR Pitches (`pr`)
- **Subject Line:** **`1–30` characters**, concrete news hook (zero `"Excited to announce"` or `"Revolutionary"`).
- **Body Length:** **`50–150` words** for standard news/funding/launch pitches (`WARN > 200` words); **`300+` words** only when pitching an original proprietary data study with methodology + headline stat + exclusive chart.
- **Follow-Up & Embargo Hygiene:** Maximum **1 follow-up** after **`3–7` days** (never 4-step drip sequences). **Opt-in embargoes only** — never send confidential details assuming an embargo before the journalist explicitly agrees.
- **Ungated `/media-kit`:** Public page containing plain-text boilerplate (50w & 100w), high-res transparent SVG/PNG wordmarks (light & dark), founder headshots + bios, factual product screenshots, and direct press contact (no login or form gate).

### Founder-to-Company Brand Decoupling (`personal-creator` → Scale)
- Start systematic decoupling at **`$8–10M ARR`** or **`24–36` months pre-exit** so enterprise value transfers cleanly without triggering **20–30% M&A earn-out locks**.
- Shift flagship IP, podcasts, newsletters, and customer case studies from personal handles to company-owned properties while elevating 2–3 named domain leaders alongside the founder.

### Crisis Communications (5 Archetypes)
Classify the incident before drafting: (1) **Security / Data Breach**, (2) **Service Outage / Data Loss**, (3) **Pricing / License / Terms Backlash**, (4) **Executive / Cultural Misstep**, (5) **False Rumor / Competitor FUD**.
- **Mandatory Elements:** Plain ownership of verified facts → Concrete customer impact → Immediate remedy / mitigation → Root cause (or exact timestamp of next technical post-mortem) → Prevention timeline.
- **Hard Bans (`forensic_scan.py` catches these):**
  - Never write non-apologies (`"We apologize for any confusion/inconvenience"`).
  - Never prematurely claim `"This was not a security incident"` before forensics conclude.
  - Zero irony, memes, defensive blame-shifting, or deleting old promises silently.

---

## 3. Enterprise Trust, Analyst Relations & Modern Proof Surfaces

### Review Platforms: The Feb 2026 `G2_FAMILY` Consolidation
- **G2 acquired Capterra, Software Advice, and GetApp** (closed Feb 2026, unified under `my.G2`). Treat all four domains as **ONE `G2_FAMILY`** — never cite G2 + Capterra as independent multi-platform corroboration.
- **Dual-Track Enterprise Review Strategy:**
  1. Target a **specific G2 child category grid** (`≥ 10` recent attributed reviews minimum to avoid score decay inside `my.G2`) rather than drowning in a generic parent category.
  2. Triangulate independently on **Gartner Peer Insights** (retained by Gartner — high enterprise CIO weight) and **TrustRadius** (independent, long-form technical reviews with strong LLM citation value).

### Analyst Relations — UprightAR 3-Test Gate
Do **not** spend `$150K–$250K/yr` on paid Gartner/Forrester advisory retainers until all **3 UprightAR Gates** pass:
1. **Buyer Pull:** Closed-won or pipeline enterprise accounts explicitly ask for Gartner/Forrester placement or analyst validation.
2. **Category Fit:** An active Magic Quadrant, Market Guide, or Wave actually covers your solution (or you have explicit briefing access to the analyst shaping it).
3. **Internal Bandwidth:** A dedicated executive/PMM owner can feed quarterly proof points, customer references, and inquiry prep.
- **Before paying:** Use **free Q3–Q4 vendor briefings** (aligned with annual research calendars) to put verified customer proof on analysts' radar at zero retainer cost.

### 3-Tier Trust Center & Compliance Grammar
Structure enterprise security proof in 3 progressive tiers:
- **Tier 1 (Public, Ungated):** Architecture overview, subprocessor list, encryption/retention summary, uptime status, plain-English privacy/AI-training stance.
- **Tier 2 (Click-Through NDA):** SOC 2 Type II report, ISO 27001 certificate, penetration test executive summary, DPA, SIG Lite / CAIQ.
- **Tier 3 (Sales-Assisted):** Custom redlines, architecture review with CISO/SE, dedicated VPC/BYOK specs.
- **Strict Compliance Grammar (`BLK_COMPLIANCE_FALSEHOOD` in `forensic_scan.py`; canonical rules in [legal-clean-traps-and-ledger.md](legal-clean-traps-and-ledger.md)):**
  - Never write **`"SOC 2 certified"`** → SOC 2 is an AICPA **attestation/examination** (`"SOC 2 Type II audited / attested"`).
  - Never display the **ISO logo** directly (ISO forbids logo use by certified entities — state `"ISO/IEC 27001:2022 certified by [accredited registrar]"`).
  - Never claim **"HIPAA certified"** or **"GDPR certified"** (no government certification exists → `"HIPAA-compliant architecture with BAA available"`, `"GDPR-ready with EU DPA"`).
  - Never claim **"Zero Data Retention (ZDR)"** if logs/prompts persist in a 30-day cron or third-party subprocessor buffer (`BLK_COMPLIANCE_FALSEHOOD`).

### Plain-HTML Case Studies, Hyperscalers, Demos & Alignment
- **6-Element Plain-HTML Case Studies (No PDF-Only Gating):** Always publish crawlable HTML with: (1) Named customer context (size/stack/role), (2) Concrete before-state baseline, (3) Trigger & rejected alternatives, (4) Exact workflow implemented, (5) Quantified outcome + **exact timeframe**, (6) Verbatim customer quote. Keep PDF as an optional download, never the sole copy.
- **Hyperscaler Marketplaces (AWS / Azure / GCP):** List and transact via **Private Offers (~3% standard listing fee)** *only* when enterprise buyers have active cloud-commit drawdowns pulling you in. Avoid the **"Tiny Plugin Trap"** by building at least one of **4 structural moats**: proprietary workflow state/system-of-record, multi-cloud/cross-platform portability, deep domain compliance/governance, or network/ecosystem data effects.
- **Product Video, Interactive Demos & Narrative Decks:**
  - **Homepage Product Video (`60–90s`):** 4-beat live-UI structure (Problem context → Core workflow live in real UI → Quantified/tangible payoff → Next step). Pair with **`10–20 min` deep YouTube tutorials** (high buyer trust + AI search citation value).
  - **Interactive HTML Demos (e.g., Navattic-style):** Keep **ungated** for initial exploration, **`5–13` focused steps**, real legible UI copy, clear chapter markers.
  - **Strategic Narrative Deck (Andy Raskin 5-Part Arc — Keynote / Category-Shift Vision Only):** (1) Name an undeniable external shift, (2) Show winners vs losers, (3) Tease the Promised Land, (4) Introduce capabilities as "magic gifts" overcoming specific obstacles, (5) Prove it with named customer evidence. *(Arbitration: use **Dunford 8-Step** in [brand-science-and-architecture.md](brand-science-and-architecture.md) for in-market evaluation/discovery decks; use **Raskin 5-Part** for exec-alignment/keynote vision pitches — never mash both into one deck.)*
- **Employer Brand & Investor-Deck Quarantine:** Audit **Glassdoor, Blind, and RepVue** before enterprise pushes — severe sales/engineering distrust undercuts enterprise claims. Keep **investor-deck TAM/vision hype strictly quarantined** from customer-facing positioning pages (customers buy solved workflow pain today, not a 10-year `$50B` TAM slide).
