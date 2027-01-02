# VoC Discovery, Awareness/Sophistication, Buying Committees & Competitive Intelligence

Load this reference for customer research, JTBD/VoC synthesis, Schwartz diagnosis, B2B buying committees, win-loss analysis, battlecards, or comparison pages.

## 1. JTBD Switch Interview & Mom Test Protocol

1. **Strict Recall Windows & 3-Pool Symmetry:** Interview within **30–90 days** of switching (**2–6 weeks** for B2B win-loss). Always sample across **3 pools**: `Switched In` (`≥5`, reveals Push/Pull), `Switched Away` (churn/downgrade), and `Almost Switched` (stalled trials/closed-lost; combined `≥3`, reveals binding Anxiety/Habit). **Exclude AEs** from buyer calls (suppresses candor).
2. **Documentary Timeline + Mom Test Hygiene:** Rewind chronologically from purchase back to *true* First Thought (`First Thought → Passive Looking → Event 1 → Active Looking → Event 2 → Deciding → First Use → Ongoing Use`). Ask only dated past specifics; ban hypothetical `"would you buy?"`; keep interviewer talk time `<1/3`; deflect compliments; ask *"What would you have done if this option hadn't existed?"* to surface true status-quo alternatives. For new-to-world products with zero switchers, observe real manual workarounds directly — **never simulate a customer**.
3. **Sample-Size Floors (Per Homogeneous Segment — Never Pool Distinct Roles):**
   - `<6`: strictly `WORKING_HYPOTHESIS` (refuse ranked conclusions).
   - `9`: Code saturation (Hennink et al. 2017; `9–17` empirical narrow-objective range, Hennink & Kaiser 2022).
   - `16–24`: **Meaning saturation** (required before locking core homepage positioning).
   - `20–40`: Cross-segment / multi-site meta-themes; `25–30`/segment: B2B win-loss stability.
   - `N < 20` on surveys/reviews: label **`directional only`**; never report percentages without raw counts (`4 of 18`).
4. **Prospective Stopping Rule (Guest, Namey & Chen 2020):** Pre-register `Base Size = 4`, `Run Length = 2 or 3`, `New Information Threshold ≤ 5%` (`0%` for high-stakes repositioning). Report exact notation (e.g., `6+2` at `≤5%`).

## 2. VoC Coding, Bias Mitigation & 2×2 Cohort-Lift Filter

- **6+2 Coding Taxonomy (Cap Codebook at 20–30 Codes; Hard Cap 40):**
  - Core 6: `PAIN` (concrete symptom/cost), `LIMIT` (functional blocker), `FAIL` (failed prior solution), `TRIGGER` (why act *now*), `DESIRE` (concrete outcome), `OBJECTION` (fear/hesitation).
  - Review-mining +2: `PROOF` (customer-stated outcomes), `SWITCH` (why they left rival/status quo).
  - Pair with immutable verbatim response IDs (`R001`, `R002`...). **Strip PII/PHI first** (`positioning.py voc` flags unredacted emails/phones/SSNs). Never polish buyer language into corporate prose — output a **Customer Language Bank + Swap List** (`theme | verbatim phrase + ID | count | current internal term | verdict: Adopt / Bridge / Refuse`).
- **Source Independence & `G2_FAMILY` Deduplication (Post-Feb 2026 Consolidation):**
  - G2 acquired **Capterra, Software Advice, and GetApp** (closed Feb 5, 2026) and unified `my.G2` review pools. **All 4 domains count as ONE `G2_FAMILY`** (`positioning.py voc` automatically flags G2+Capterra-only sourcing as single-family). Triangulate with independent sources: **TrustRadius**, **Gartner Peer Insights**, PeerSpot, Trustpilot, App Store/Play, Reddit, or internal call transcripts.
  - Account for corpus bias: G2/Capterra skew happy month-3 incentivized cohorts (stratify to **2–4★ [especially 3★] and ≥1-year tenure**); Trustpilot applies a 7-review × 3.5★ Bayesian prior; support tickets skew acute pain; sales calls echo rep framing; Reddit skews vocal complaints (never use Reddit alone for prevalence).
- **Chance-Corrected Intercoder Reliability + Prevalence-Paradox Guard (`positioning.py stats icr`):** Double-code `10–25%` subsample (`≥30` comparisons/code). Target per-code Cohen's `κ ≥ 0.70` (public claims `≥0.80`). For rare codes (`prevalence < 15%` or `> 85%`), kappa collapses even at 94% agreement — evaluate jointly with raw agreement (`≥85%`) and **Gwet's AC1 (`≥0.80`)**.
- **2×2 Cohort-Lift Filter (`positioning.py stats winloss`):** High complaint frequency ≠ switching trigger. Compare Lost/Churned vs. Won/Retained: promote a theme to a **Genuine Switch Trigger** only when **`Risk Ratio (RR) ≥ 2.0` AND two-sided Fisher's exact `p < 0.05`**. Themes with `RR ≈ 1.0` are **Loud Minorities** — do not build hero positioning around them.
- **Proven-ICP Discipline (`positioning.py stats icp`):** Derive ICP from populated closed-won revenue + retention (never CRM guesswork). Disqualify segments with `<2` distinct accounts, flag whale concentration (`≥25%` from 1 account), and route high-churn segments (`≥30%`) to **Anti-ICP** despite bookings. Verify **Acquisition Uniformity**: an ICP is invalid unless both value and reachability channel are uniform.

## 3. Eugene Schwartz 5 Awareness × 5 Sophistication Matrix

Diagnose **Market Sophistication** empirically by auditing H1s and ads of the top 5–10 *actual* buyer alternatives (never founder intuition):

| Sophistication Stage | Core Strategic Move | Unaware → Problem Aware | Solution → Product Aware | Most Aware |
| --- | --- | --- | --- | --- |
| **1. Virgin Market** | Plain direct claim | Vivid symptom → plain promise | Category + direct outcome; clear price/trial | Direct CTA |
| **2. Claims Copied** | Quantified / enlarged claim | Latent cost metric → sharper timeframe proof | Quantified claim ("in 72h") + peer proof | CTA + clear guarantee |
| **3. Claims Disbelieved** | **New Unique Mechanism** | Unexpected root cause → why prior fixes failed | Mechanism headline + live UI/sandbox; ease migration | CTA + deployment timeline |
| **4. Mechanism Copied** *(Most B2B SaaS)* | **Elaborated Mechanism + Narrow ICP** | Underserved role friction → sharp sub-segment fit | **Name real alternative + elaborated mechanism + honest Us-vs-X** | CTA + switching offer/migration |
| **5. Saturated** | **Identity, Trust & Worldview** | Editorial POV (product off-stage) → insider solidarity | Peer community + stance + 3rd-party advocacy + risk reversal | CTA + peer membership cue |

**Buyer Scepticism Archetypes:** *Long Sufferer* (validate failed prior attempts before mechanism), *Acute Crisis* (lead with speed/availability, not education), *Researcher* (honest comparison & verifiable specs), *Reluctant Returner* (explain why prior category experience failed + new mechanism).

## 4. Multi-Stakeholder B2B Buying Committees (Fighting the `-59%` Personalization Paradox)

- **Empirical Context (2025–2026 Industry Benchmarks):** Complex B2B committees span 5–13 internal stakeholders; ~59% of the buying journey finishes before sales contact; ~94% of buyers fact-check AI answers.
- **The Personalization Paradox (Gartner May 2025):** **Individual-level persona personalization cuts buying-group consensus by `-59%`** by fueling internal confirmation bias. **Buying-group relevance lifts consensus `+20%`**, and website-to-rep alignment lifts consensus `+62%`.
- **Architectural Rule (`positioning.py inspect` verifies `sha256` thesis parity on internal specs):**
  1. Lock **ONE Buying-Group Consensus Thesis per product line** (or per marketplace side) in internal specs (`POSITIONING.md`, deck brief, battlecard header) and express it in natural, semantically consistent buyer language across website, sales deck, and battlecards — never copy-paste robotic boilerplate or invent conflicting value pillars per persona.
  2. Attach **4 MEDDPICC Role-Specific Proof Modules** — reorder/swap proof per role, **never invent a different core pillar per role**:
     - **Champion:** 1-page shareable internal business case (cost of inaction, KPI, total cost, named risk) + Finance/IT/Legal Q&A.
     - **Economic Buyer (CFO/Procurement):** Editable-assumption conservative ROI/TCO ledger (including onboarding/rework) + public pricing range + verified stats.
     - **Technical / Security Blocker (CTO/CISO/IT/Legal):** Ungated Trust Center, architecture/data-flow spec, API limits, and candid failure bounds.
     - **End User:** Self-serve sandbox/interactive tour, real UI screenshots, and habit-bridge migration plan.
- **Behavioral Champion Gate (`positioning.py stats winloss`):** Never count a stakeholder as a `champion` from verbal praise alone — require a logged concrete action (made an executive intro, shared internal buying criteria, or pushed a committee meeting). Flag single-threaded deals (`<2` active contacts in 30d) and dark contacts (in meetings/emails, missing from CRM).

## 5. Live Competitive OSINT, Battlecards & Honest Comparison Pages

- **No-Decision Split (*JOLT* 2.5M calls):** 40–60% of qualified deals end in No Decision — **56% Indecision / Fear of Messing Up** vs **44% Status Quo Preference**. Pushing FUD/cost-of-inaction against indecisive buyers hurts win rates (`84%` of the time); counter indecision with **narrowed options, a clear recommendation, and risk reversal**. Never trust CRM closed-lost dropdowns alone (Clozd 1,000-deal audit: `85%` wrong/incomplete; rival tags miss `65–70%`).
- **Evidence Discipline & NATO Admiralty Provenance:**
  - Store **Source Reliability (`A–F`)** and **Information Credibility (`1–6`)** separately. Public comparison pages require `A–B` AND `1–2`; internal battlecards allow `C3` tagged `LOW_CONFIDENCE`.
  - **Confidence Stacking:** 1 channel = Watch; 2 independent channels = Working Hypothesis; 3+ = Actionable Intelligence; **conflict between channels = dig**. *"Treat announcements as intent until hiring, pricing gates, or contracts corroborate them."*
  - *"Never state motive"* (log *"moved SSO to Enterprise"*, not *"squeezing upmarket"*); *"One look is a snapshot"*; *"Not observed ≠ absent"*; **Track pricing structure/gates over headline price** (gate shifts telegraph strategy months early).
  - **Ethical OSINT Only:** Ban fake demos, pretexting, and NDA-violating ex-employee docs. For gated competitor pricing, triangulate ethically via AWS/Azure/GCP Marketplace listings, dated Vendr medians, SEC filings, or `≥3` buyer win-loss quotes (logging `n` + quarter).
- **Pricing Volatility & Strict Freshness TTLs:** Top SaaS vendors average `λ = 3.60` pricing/packaging changes/year (PricingSaaS 2025) → a 90-day audit cycle carries **58.8% staleness risk**. Enforce TTLs: **`14d`** pricing (`30d` hard-expire), **`30d`** battlecard/packaging, **`60d`** feature claim, **`90d`** comparison page.
- **Battlecards (`≤600 words`, 1-page scannable, plus mandatory Status-Quo card):** (1) 2–3 sentence frame, (2) 2–3 bullets *Where They Honestly Win* + disqualify/redirect, (3) *Where We Win* (Fact + Impact + Dated Proof), (4) 2–3 non-disparaging *Landmine Questions* ("never ask what you cannot evidence"), (5) Call-verified objection counters + `Do Not Say` list, (6) Verified pricing mechanics + confidence/date.
- **Mandatory Status-Quo Battlecard Structure (Defeating 40–60% No-Decision):** Because *JOLT* shows `56%` of No-Decision losses stem from buyer indecision rather than status-quo loyalty: (1) **3 Status-Quo Breaking Triggers** (exact event that makes spreadsheets/manual/DIY fail — audit, headcount threshold, outage), (2) **Risk-of-Staying vs. Risk-of-Switching Table** (quantify hidden failure/rework cost without FUD), (3) **Indecision De-Risker** (1 clear recommended starting tier + concrete time-boxed pilot/risk-reversal rather than 5 confusing options), (4) **Honest Walk-Away Trigger** (when staying on status quo actually makes sense — builds instant credibility).
- **Public Comparison Pages (Global Legal Floor = EU MCAD `2006/114/EC` Art. 4):**
  - Strictly ban discrediting/denigrating rivals (EU Art. 4(d)), all-green checkmark propaganda, and undated pricing.
  - Pass **Peep Laja's CEO Test** (every claim verifiable; safe if the rival's CEO reads it).
  - Include a candid `"Choose [Competitor] When..."` block (`≥2` real scenarios, capped at `≤20–25%` page weight, conceding a strength negatively correlated with your own and never a core ICP dealbreaker).
  - Open with a ~50-word fit verdict, render comparisons in **native server-rendered HTML `<table>`**, normalize billing units/minimums, and print a visible `Last Verified: YYYY-MM-DD` date.
