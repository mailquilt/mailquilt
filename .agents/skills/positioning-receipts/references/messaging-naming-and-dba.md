# Messaging Contract, Naming Science, Distinctive Brand Assets (DBAs) & Rebrand Safety

Load this reference when building or auditing `POSITIONING.md`, Messaging Houses, Proof Ledgers, brand names, verbal identity, Distinctive Brand Assets, or rebrand plans.

## 1. The `POSITIONING.md` Contract & Internal-vs-Customer Copy Firewall

Store at `POSITIONING.md` (or `.agents/brands/<slug>/POSITIONING.md` for multi-brand/agency repos). Every component carries an independent **epistemic status** (`evidence-verified | desk-researched | hypothesis-only`) that **cannot** be auto-upgraded by passing a prose anti-slop checklist. Downstream deliverables built on `hypothesis-only` components must carry an explicit hypothesis banner.

- **Stage & Archetype Scoping:**
  - **`0to1` / Pre-PMF:** Write a lean **1-page Hypothesis Card** (Classification Header, 2–3 distinct Dunford wedges, Proof/Gap register, and Top-3 Kill Assumptions) — never a bloated 8-section brand book.
  - **`growth` / `scale-reposition`:** Maintain all 8 sections below. For **two-sided marketplaces** (`marketplace-platform`) and **separate-brand M&A portfolios (`S10`)**, maintain one scoped `Consensus Thesis` per side or per distinct brand rather than forcing one contradictory sentence across both sides.
- **Internal Architecture vs. Customer Copy Firewall:** Positioning science terms (*Category Entry Point, DBA, Dunford wedge, Consensus Thesis, Schwartz Stage 4, JTBD Push/Pull, PBCM, unchecked by default*) are **internal strategy specs only**. Never leak framework jargon, messaging-house column headers, or UI compliance notes into customer-facing headlines, landing pages, pricing tables, or app-store listings.

**Required Sections (`growth` / `scale-reposition`):**
1. **Classification Header:** `Archetype`, `Stage`, `Brand Maturity`, `Last Updated (YYYY-MM-DD)`, `Document Version`.
2. **Buying-Group Consensus Thesis (Internal Contract Anchor):** 1–2 plain sentences (`Consensus Thesis: ...`) locked per product line (or per marketplace side) in internal positioning specs (`POSITIONING.md`, battlecard headers, deck brief — verified by `positioning.py inspect`). Customer-facing surfaces (homepage hero, slides, emails) must stay **semantically faithful** to this thesis in natural buyer language — never paste identical robotic boilerplate word-for-word onto every headline.
3. **Dunford 5-Component Chain:** Named Alternatives (Alternative #1 = status quo) → Unique Attributes (shipped *today*) → Differentiated Value → Best-Fit Segment + **Explicit Anti-ICP & Trade-Offs** → Market Category.
4. **Messaging House & Clarity Ladder:** 1 word → 1 phrase → 1 sentence → 1 paragraph; 3 core value pillars locked across segments (vary *entry point & proof* by role/trigger, never invent new pillars); Pain → Consequence chain; Objection-Rebuttal Matrix; Say-This-Not-That lexicon (explicitly banning **competitor-coined terms**).
5. **Capability-Claim Register & Proof Ledger:**
   - Every capability graded **`WORKS | PARTIAL | ABSENT | LIMITS`** (*"existence never rounds to works"*).
   - Every feature tagged **`current | beta | planned | unavailable`** (unreleased features must never be pitched as live — enforced by `positioning.py scan --glossary`).
   - Every quantitative/comparative claim linked to `[EV-#]` (`SUPPORTED | THIN | UNSUPPORTED | ASSUMPTION`, source URL/file, `YYYY-MM-DD`, scope) or `[NEED: <artifact>]`.
6. **Cost-Enforced Brand Values:** Every brand value requires a *"What it costs us"* line and a real enforcement citation (shipped code, refused feature, or public policy). A value with nothing in its cost line is a slogan.
7. **Voice Contrast Spec & Same-Fact Tone Invariance:** 4-part template (`We are / We are not / Sounds like / Does NOT sound like`) + ≥3 anti-references. Voice stays fixed while tone dials up/down by channel without ever altering factual promises, pricing, or legal rights.
8. **`§Corrections` (Withdrawn-Proof Blocklist) & `§Learnings` Ledger:** Log churned customer logos, revoked quotes, and retired metrics (`positioning.py scan --withdrawn` blocks regressions) plus `Date | Learning | Evidence | Status [active|watch|retired]` (cap ~20 active rows).

**5 Positioning Stress Tests (run across 2–4 genuinely distinct anchor options, not rewordings):**
1. **Swap Test:** Substitute a rival's name — if it still fits, cut it.
2. **Value Test:** Tied to verbatim buyer words showing willingness to pay/switch.
3. **Proof / Guarantee Test:** Provable *today* (`pass / partial / fail` on *"would you put money on the line to guarantee this?"*).
4. **Focus Test:** Explicitly names what you stop building or who you turn away.
5. **Durability Test:** Defensibility hierarchy (Structural advantage > Category ownership > Sprint-copyable feature).

**2×2 Positioning Map Rules (`positioning.py map`):** Require `≥4` rivals, `[0,1]` coordinates, verified `evidence.json` basis IDs (including on target position to prevent `"open but unsupported"` whitespace), non-collinear axes (`|r| ≤ 0.85`), `<70%` clustering inside `0.30` of an axis (unless evidence-backed `why`), and `≥0.15` Euclidean clearance from nearest rival.

## 2. Distinctive Brand Assets (DBAs) — Operational Protocol (Romaniuk / Ehrenberg-Bass)

1. **Asset-Type Ownership Hierarchy:**
   - Phua et al. (2026, 1,162 DBAs / 182 brands / 21 categories): overall mean **26% Fame / 54% Uniqueness**. **Shape** dominates every sector (**40% Fame / 71% Uniqueness**); **Color alone** is weakest (**12% Fame / 39% Uniqueness**; Ipsos/JKR Gold rate: Product Shape **31%**, Logos **19%**, Characters **16%**, Slogans **6%**, Color alone **4%**).
   - **Ban Pop "Color Psychology" Folklore:** `"Blue = trust"` is herd imitation (75% fintech blue). Screen candidate colors locally against category rival collisions (`ΔE00 < 5.0` = `AVOID_SOLO_USE`; `<10.0` warn via `positioning.py dba-vis`), WCAG 2.2 AA contrast (`4.5:1`), and local cultural/political/sports/mourning/scam semiotics.
   - **Portfolio Cap:** Steepest equity drop hits after asset 3–5 → concentrate investment on **3–5 priority DBAs** built sequentially.
2. **7-Step Unprompted DBA Measurement Protocol (`positioning.py stats dba`):**
   - De-brand 10–30 candidate cues (verify zero OCR/ASR brand text leakage) + 2–4 rivals + **1 fabricated decoy** to measure guessing noise.
   - Run **open-ended unprompted** elicitation (prompted lists inflate Fame up to ~20pp) across a representative sample of **category buyers including non-buyers** (`n ≥ 300` baseline, **`n ≥ 400`** pre/post rebrand [`n=388`/wave powers a 10pp drop at 80%], `effective_m ≥ 100` heuristic for Uniqueness).
   - Compute `Adjusted Fame = max(0, target_mentions / N - decoy_rate)` and `Uniqueness = target_mentions / any_brand_mentions` (Uniqueness takes precedence over Fame).
   - **50% / 50% Decision Grid:**
     - `Fame ≥ 50% & Uniq ≥ 50%` → **`USE_OR_LOSE`** (protect; never erase).
     - `Fame < 50% & Uniq ≥ 50%` → **`INVEST`** (high-leverage distinctive candidate).
     - `Fame ≥ 50% & Uniq < 50%` → **`AVOID_ALONE`** (triggers rivals; pair with brand name).
     - `Fame < 50% & Uniq < 50%` → **`IGNORE`**.
   - **Wordmark-Removal Dual Gate:** Never drop the brand wordmark or run a subtle end-frame reveal unless the isolated symbol clears **`≥80%` Adjusted Fame AND `≥80%` Uniqueness**.
3. **Channel & Packaging Execution Rules:**
   - **Static Social Feeds (Walter et al. 2026, N=1,201):** Use `50–60%` image creative + **text brand name/tagline counterprogramming** (`50%` vs `45%` recall, `p<.001`). Adding a logo alongside an already-present text brand name adds **zero lift** (`p=.648`).
   - **E-Commerce & Micro-Icons:** Mobile thumbnails render at `180×180px` — follow GS1 MRHI 4Ws (Brand, Format, Variant, Size); faces on e-commerce packs produce zero standout lift (Romaniuk et al. 2025). Verify app/favicon legibility down to `15–20px` (≤4 spot colors, 0 alpha overlaps).
   - **Portfolio Visual Cohesion (`PBCM`, Ward et al. 2024–2026):** Target **`≥80%`** (`65–79%` warn, `<65%` fail via `positioning.py dba-vis`). Hold primary color block constant across SKUs; vary accents for flavors/tiers.
   - **Creative Wear-In vs. Wear-Out:** 90% of DBA-backed ads wear *in* over 2–5+ years (`+15%/yr` recognition, System1/IPA); require lift/econometric decay proof before retiring a working campaign.

## 3. Empirical Brand Naming Science & Clearance (`positioning.py name`)

1. **Abercrombie Spectrum & Beebe-Fromer Depletion:**
   - Hard inherent-distinctiveness threshold sits between **Descriptive** (prima facie refused; rivals retain descriptive fair use; Ehrenberg-Bass double penalty because shared category words trigger rival recall) and **Suggestive / Arbitrary / Coined**.
   - Beebe & Fromer (2018, 6.7M USPTO apps): **81.3%** of top-1,000 English words and **99.8%** of top-10,000 US surnames are already congested; non-incumbents face lower refusal-overcome rates (`35.5%` vs `77.1%`).
   - **Suggestive-Name Ceiling (Keller et al. 1998; Bali et al. 2024):** Suggestive names cause output interference blocking future line extensions and yield lower Fame/Uniqueness → reserve descriptive/suggestive for single-SKU launches; default to **coined/evocative** for multi-product master brands. If using real words, pick **concrete high-imagery nouns** over abstract nouns.
2. **Metaphor-First Pipeline & Anti-Slop Filtering:**
   - Route automatically: *Generation Mode* (6 metaphor territories × cross-pollination), *Evaluation Mode* (existing name validation stress-test), or *Hybrid*.
   - Reject synthetic AI-slop names (*Nexa, Vanta, Zyra, Fluxo, Lumio, Velora*), saturated suffixes (`-ly/-ify/-ora/-ix/-hub/-labs`), filler compounds (`SmartHub`, `CloudGuard`), and OSS CLI shadowing (`positioning.py name --oss`).
   - **Name + Tagline Rule:** Name carries metaphor/recall; tagline carries category/audience clarity — never restate the name's metaphor.
   - **Phonosemantics Boundary:** Replicated front/back vowel and Bouba/Kiki effects are small in real choice, fail in Mandarin/Albanian/Turkish/Romanian, and are swamped by language familiarity (`40–50%` variance) → use phonosemantics **strictly as a final-round tiebreaker**.
3. **6-Layer Clearance & Cross-Cultural Screening:**
   - **WIPO Nice Classification 13th Edition (`NCL 13-2026`, eff. Jan 1, 2026):** Always clear **both** 12th and 13th ed. classes for shifted categories: **AIaaS = Class 42** (downloadable apps = Class 9); **eyewear/lenses = Class 10** (smart glasses = Class 9); **emergency vehicles = Class 12**; **heated clothing = Class 25**; **essential oils = split 1/3/5/30**. Run WIPO GBD / USPTO / EUIPO searches with a **positive-control query** (never trust `0` hits without verifying a known registered mark returns hits).
   - **Namespace & Prior Art:** Verisign **RDAP** (never DNS-only) + Apple App Store (globally unique) vs Google Play (allows duplicates) + GitHub org **AND GitHub stars prior-art** (free handle ≠ clear prior art) + npm (strips punctuation for anti-typosquatting) / PyPI / Maven + social handles.
   - **Cross-Cultural & Transliteration:** Screen Levenshtein (`≥0.70` fail), 2-space trigrams (`>0.20` fail / `>0.11` pharma), phonetic twins, joined-domain accidental words, religious/numerical semiotics (e.g., Japan tetraphobia 4-packs), and proactive non-Latin phono-semantic transliteration (Mandarin, Arabic, Devanagari, Cyrillic, Hangul, Kana). *(Discard the debunked Chevrolet Nova "no va" myth.)*

## 4. Rebrand Triage & The 5 Structural Rebrand Laws

Before recommending a rebrand, run **Root-Cause Triage** (*"Sales are down" → rarely brand*) and apply the **Smallest-Change Ladder**: `No Change → Messaging/Repositioning → Visual Refresh (preserving Use-or-Lose DBAs) → Full Rebrand → Rename`.

**5 Rebrand Laws (Zhao et al. 2018 [215 rebrands: >40% negative CAR]; Caruso et al. 2025 [227 pack redesigns]):**
1. **Preserve ≥1 high-Uniqueness shape/character anchor** (Tropicana 2009 `-20%` sales, Gap 2010 6-day rollback, Cracker Barrel 2025 7-day reversal all wiped core memory cues; Mailchimp/Wise/Slack preserved core cues).
2. **Ship product/strategy proof before or within `≤90 days` of identity change** (weak firms doing identity-only rebrands averaged `-0.27%` CAR vs `+3.18%` with strategy change).
3. **Stage multi-element changes sequentially** — hard stop if `≥2` *Use or Lose* cues change simultaneously without an `n≥400` findability test + 8-week pilot.
4. **Enforce Automatic Freeze Guards:** **12-month freeze** on *Use or Lose* assets after a new CMO/agency hire (marketers misclassify DBAs 56% of the time; Brus et al. 2025), and **block cosmetic rebrands** when trailing 12-month unit sales/traffic fell `>5% YoY` until operational causes are fixed.
5. **Post-Repositioning Straggler & Domain Migration Hygiene:** Run `positioning.py inspect --deprecated "<Old Name>"` across footers, docs, PDFs, email signatures, and metadata; on domain renames, keep 12-mo baseline, separate pruning by 4–6 wks, ship 100% 1:1 flattened 301s, retain old domain `≥12 mo`, and budget a `15–20%` temporary traffic dip.
