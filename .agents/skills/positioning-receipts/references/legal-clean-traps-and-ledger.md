# Legal Floor, Clean Traps, Adversarial Stress-Testing & Readiness Ledger

Load this reference for every **Audit**, high-stakes deliverable, legal/compliance check, Clean-Trap review, or formal `READY / NEEDS_WORK / BLOCKED / INCOMPLETE_COVERAGE` Readiness Gate report.

---

## 1. 4-Jurisdiction 2025–2027 Legal & Non-Deception Floor

Legal compliance outranks every brand framework and conversion trick. `scripts/forensic_scan.py` mechanically catches high-signal violations (`BLK_*` / `HIGH_*`), while model review verifies context and substantiation.

| Jurisdiction | Active 2025–2027 Statutes & Binding Rules | Hard Prohibitions (Auto-`BLOCKER`) |
| --- | --- | --- |
| **United States** | **FTC Reviews Rule (`16 CFR Part 465`, eff. Oct 21, 2024 — zero B2B carve-out)**; **FTC Endorsement Guides (`16 CFR Part 255`)**; **ROSCA (`15 U.S.C. § 8403`)** + FTC Act §5; **CA AB 2863** (eff. Jul 1, 2025), **CO SB 25-145**, **MN ARL** (opt-in before save offers), NY ARL; **FTC Junk Fees (`16 CFR Part 464`, tickets/lodging)** + **CA SB 478** (all-in drip-pricing ban); **Lanham Act §43(a)** (`15 U.S.C. § 1125(a)`). *(Note: FTC Click-to-Cancel was vacated in full Jul 8, 2025 in Custom Communications v. FTC — rely on ROSCA + state ARLs.)* | AI/fabricated reviews, bought reviews, suppressing negative reviews, undisclosed employee/influencer reviews, hidden mandatory drip fees, false comparative claims, pre-ticked recurring add-ons, deceptive auto-renewal cancel friction. |
| **European Union** | **EmpCo Directive `2024/825` (eff. Sept 27, 2026)** *(separate Green Claims Directive `COM(2023) 166` stalled/slated for withdrawal)*; **Directive `2023/2673` Art. 11a (eff. Jun 19, 2026)** 2-step online withdrawal button; **Omnibus Directive / UCPD** (30-day lowest prior-price rule per *Aldi Süd*); **DSA Art. 25** (dark patterns); **MCAD Art. 4** (comparative advertising). | Generic eco claims (*"eco-friendly"*, *"green"*, *"sustainable"*) without recognized excellence/same-medium proof; **offset-based carbon/climate-neutral product claims**; self-made eco badges; fake `"was/now"` discounts violating 30-day lowest price; mandatory exit-reason fields blocking withdrawal; denigrating competitor comparisons. |
| **United Kingdom** | **DMCC Act 2024 Phase 1 (eff. Apr 6, 2025)** — fake reviews + affirmative publisher review policy + drip pricing (fines up to **£300k or 10% global turnover**); **DMCC Subscription Regime (`SI 2026/1365`, eff. Jan 1, 2027)** — pre-contract key info, scheduled renewal reminders, 14-day initial & post-trial/renewal cooling-off, simple online exit; **ASA / CAP Code**. | Fake/incentivized reviews without policy controls; drip pricing excluding unavoidable fees; opaque subscription traps; unsubstantiated superiority claims (`"#1"`, `"fastest"`, `"guaranteed"`). |
| **India** | **CCPA 13 Dark Patterns Guidelines** elevated into statutory law via **`G.S.R. 789(E)` (`Consumer Protection (E-Commerce) (Amendment) Rules, 2026`, eff. Jan 1, 2027)** — **Rule 4(15)** dark patterns + mandatory annual self-audit & displayed compliance certificate, **Rule 4(13)** 30-day lowest prior-price rule, sponsored-listing separation; **CCPA / ASCI** Greenwashing & Influencer disclosure rules. | All 13 dark patterns (False Urgency, Basket Sneaking, Confirmshaming, Forced Action, Subscription Trap, Interface Interference, Bait & Switch, Drip Pricing, Disguised Ads, Nagging, Trick Question, SaaS Billing, Rogue Malwares); fake prior-price anchors; unsubstantiated environmental claims. |

### Strict Compliance Grammar & Regulated Verticals Floor
- **Security & Privacy Grammar (`BLK_COMPLIANCE_FALSEHOOD` in `forensic_scan.py`):**
  - Never write **`"SOC 2 certified"`** — SOC 2 is an AICPA CPA **attestation/examination** (`"SOC 2 Type II audited / attested"`).
  - Never display the **ISO logo** directly — state `"ISO/IEC 27001:2022 certified by [accredited registrar]"`.
  - Never claim **"HIPAA certified"** or **"GDPR certified"** (no general federal/EU government cert exists) → `"HIPAA-compliant architecture with BAA available"`, `"GDPR-ready with EU DPA"`.
  - Never claim **"Zero Data Retention (ZDR)"** if prompts/logs persist in a 30-day cron or third-party subprocessor buffer.
- **Regulated Verticals Floor (`hardware-regulated`):**
  - **Fintech / Investments:** **SEC Marketing Rule (`206(4)-1`)** (substantiated performance, net-of-fees, testimonial disclosures), **SEC AI-washing** enforcement (zero fabricated AI capability claims), **FINRA Rule 2210** (fair/balanced communications, zero promissory return guarantees).
  - **Health / MedTech / Telehealth:** **FDA** device/drug claim bounds (never imply clinical efficacy or off-label cure without clearance), **HIPAA `45 CFR § 164.508`** (explicit written authorization required before using patient testimonials/PHI in marketing), and **MedTech 3 Pillars of Reimbursement** (Coding CPT Cat I/DRG, Coverage NCD/LCD, Payment margin).
  - **Legal Services:** **ABA Model Rules 7.1–7.4** (ban false/misleading claims, unjustified result expectations, and unaccredited "specialist/certified" titles).

*(For Global PPP & volatile-currency pricing safeguards, see [cro-pricing-and-monetization.md](cro-pricing-and-monetization.md).)*

---

## 2. Clean Traps — 25+ Valid Choices You MUST NOT Falsely Flag

Great auditors distinguish real defects from **deliberate, evidence-backed strategic choices**. Verify Archetype × Stage × Maturity before raising a finding:

### Strategy, Stage & Brand Architecture Clean Traps
1. **No brand book / no rigid messaging house at `0to1` (Pre-PMF):** Loose 2–3 wedge hypotheses are *correct* pre-PMF.
2. **Skipping A/B testing below `400–1,000` conv/mo:** Correct statistical discipline — never demand A/B tests on low-traffic sites.
3. **Keeping an older, quirky, or "dated" logo/mascot/color:** Valid if it is a high-Fame/high-Uniqueness *Use or Lose* DBA (never recommend cosmetic modernization without DBA survey proof).
4. **No category creation / using a boring established category name:** Correct default (*Big Fish, Small Pond*) unless all 5 Category Creation gates pass.
5. **Narrow / seemingly "small" initial ICP or single-city marketplace launch:** Essential for liquidity and wedge penetration; never tell a seed startup to "broaden TAM copy."
6. **Keeping an acquired brand separate (`S10`):** Correct on tier/prestige clash or values-driven brand disclosure risk (`>30%` stake).
7. **Choosing a coined/arbitrary name over a descriptive name:** Correct for multi-product master brands to avoid output interference and trademark congestion.
8. **Not pursuing Wikipedia:** Correct when WP:N third-party notability is unmet (Wikidata + independent press come first).

### Pricing, Paywall & CRO Clean Traps
9. **`"Contact Sales"` on `> $50K` ACV Enterprise or Bespoke Advisory (`services-local` 6A):** Valid pricing purity — do not demand self-serve checkout on `$150K` enterprise deals. For `>$50K` B2B Enterprise SaaS, check for machine-readable packaging boundaries/starter floors when possible; for **6A Bespoke Advisory**, hiding prices completely is intentional (binary pricing purity — never demand a published starter floor).
10. **Hard Day-0 paywall / skipping free trial on Consumer / AI Mobile Apps:** Supported by industry conversion & inference-cost economics (`consumer-mobile-app`).
11. **Zero free plan on a high-COGS AI or Regulated product:** Valid margin protection when unit inference or compliance cost makes permanent free unsustainable.
12. **Zero exit-intent popups or countdown timers:** Good hygiene — never recommend fake scarcity or nagging overlays.
13. **`4.3★–4.7★` average rating displayed publicly (with real mixed reviews):** Higher conversion credibility and FTC Part 465 compliance than a curated `5.0★` wall.
14. **Visible *"When NOT to use us"* / honest competitor strengths section:** Increases technical buyer trust and MCAD/Peep Laja credibility; never flag as "weak positioning."
15. **Simple 2–3 tier table with no enterprise decoy tier:** Valid clarity; never invent fake decoys.

### Channels, Docs, Legal & Security Clean Traps
16. **Skipping Product Hunt for pure enterprise/regulated software:** Correct channel discipline under PH Stop-Gate #2.
17. **Zero hashtags on LinkedIn posts:** Correct 2025–2026 platform practice.
18. **No `llms.txt` file and minimal JSON-LD:** Correct resource prioritization (zero-evidence GEO tactics).
19. **Plain-HTML case studies instead of gated PDFs:** Best practice for both buyers and AI search retrieval.
20. **Ungated technical docs / runnable CLI quickstart ahead of marketing fluff (`plg-devtool-ai`):** Best practice for developer adoption.
21. **Conservative compliance wording (`"SOC 2 Type II audited"`, `"HIPAA-ready with BAA"`):** Legally required grammar — never "punch it up" to `"SOC 2 / HIPAA certified"`.
22. **Refusing to name a rival in a regulated/litigious sector or using Status Quo as Alternative #1:** Often stronger and legally safer (40–60% of B2B deals end in No-Decision).
23. **Policy/governance text mentioning prohibited terms in negation** (e.g., *"We never buy fake reviews or claim carbon-neutral via offsets"*): Clause-scoped negation is a Clean Trap, not a violation.
24. **Static social-feed ads omitting a redundant logo overlay when brand name/tagline is prominently displayed:** Consistent with empirical static-feed findings.
25. **Single shared Consensus Thesis across B2B pages instead of hyper-personalized role landing pages:** Protects buying-group consensus (`-59%` penalty from divergent persona messaging).
26. **Refusing paid Gartner/Forrester retainers when UprightAR 3-Test Gate fails:** Smart capital allocation (use free Q3–Q4 briefings instead).

---

## 3. Mitigating 6 LLM Positioning Failure Modes & Adversarial Stress-Testing

| LLM Failure Mode | Mandatory Defense |
| --- | --- |
| **1. Social / Framing Sycophancy** | Never open with praise (*"Great positioning!"*). Run the **Strategy Red-Team** + **Zero-Context Cold Buyer** pass below. |
| **2. RLHF Logo-Swap Mode Collapse** | Generate candidates via **Verbalized Sampling** (`k = 5` genuinely distinct angles with explicit low-probability/contrarian options `τ < 0.10`), run the **Logo-Swap Test**, and reject AI-slop clichés (`forensic_scan.py`). |
| **3. Fabricated Stats / Rivals / TAMs** | Bind every number to a provenance tag (`LIVE / VOC / DATA / CODE / SCRIPT`). Emit `[NEED: <artifact>]` rather than guessing. |
| **4. Persona Bloat** | Lock **1 Account ICP + explicit Anti-ICP** + 3–5 committee roles under 1 Consensus Thesis. |
| **5. Status-Quo Blindness** | Always treat **Do Nothing / Spreadsheets / In-House Scripts** as Competitive Alternative #1. |
| **6. Premature Micro-CRO** | Gate every test recommendation behind `stats abcheck` traffic floors. |

### Strategy Red-Team Prompt (High-Stakes Outputs)
1. **What's Well-Reasoned (Steelman):** 2–3 sentences naming the strongest evidence-backed elements so critique stays calibrated.
2. **Top 3 Load-Bearing Kill Assumptions:** Table ranked by `impact × likelihood × cheapness`:
   `Claim | Fails if ___ | Evidence needed this week | Kill criterion | Cheapest test`
3. **Verdict Impact:** Explicitly state whether any unverified kill-assumption keeps the positioning `hypothesis-only` or `BLOCKED`.

### Zero-Context Cold Buyer Pass (Fresh Subagent Protocol)
Launch a fresh read-only subagent passing **ONLY**: (a) the public page/pitch/listing text, and (b) a 1-line buyer role description — **strip all chat history, strategy rationale, and author intent**. Ask the cold buyer:
1. *"In one plain sentence, what does this product actually do and what category is it in?"*
2. *"Could 3 competitors swap their logo onto this headline unchanged? Which exact lines fail Logo-Swap?"*
3. *"What claim made you skeptical, confused, or hit the Back button?"*
4. *"What is still unanswered before you would click the CTA?"*
- **Single-Chat Fallback (when subagents are unavailable):** Explicitly declare `[FALLBACK: SINGLE-CHAT COLD-BUYER SIMULATION — lower independence; record in Not Checked]`, re-read ONLY the stripped final copy inside a clean fenced block, and answer the 4 questions strictly from that text without referencing earlier rationale.

---

## 4. Worked Before/After Calibrations (Zero Fabricated Proof)

### Calibration A — B2B DevTool Hero (Logo-Swap + Unsubstantiated Superlative → Grounded Wedge)
- **Before (`BLOCKED`):** *"The #1 AI-powered all-in-one observability platform for modern engineering teams. Cut debugging time by 80% seamlessly. SOC 2 certified!"*
  - *Defects:* Unsupported `#1` & `80%` claims (`UNSUPPORTED`), Point-of-Parity clichés (`all-in-one`, `seamlessly`), fails Logo-Swap, illegal `"SOC 2 certified"` grammar.
- **After (`READY` pending live docs check):** *"PostgreSQL query-regression tracing for backend teams shipping daily migrations. Catch N+1 spikes and lock-wait regressions in CI before merge — run locally in 45 seconds with zero agents. SOC 2 Type II audited; `[NEED: verified customer latency benchmark with timeframe]`."*
  - *Why it works:* Concrete category + trigger, runnable wedge, legally accurate compliance grammar, honest `[NEED: ...]` placeholder instead of invented `%`.

### Calibration B — EU/UK SaaS Pricing & Cancel Copy (Legal `BLOCKER` → Compliant Conversion)
- **Before (`BLOCKED`):** *"Eco-friendly carbon-neutral cloud (powered by verified offsets)! Was $99/mo, now $49/mo — ends in 02:14:09! [x] Include Priority Support ($19/mo). To cancel, call our retention team or explain why you're giving up on growth."*
  - *Defects:* EU EmpCo `2024/825` offset-carbon-neutral & generic greenwash bans (`BLK_OFFSET_CARBON_NEUTRAL`, `BLK_GENERIC_GREENWASH`), fake urgency (`BLK_FAKE_URGENCY_SCARCITY`) + unverified 30-day prior price (`HI_UNQUALIFIED_SAVINGS_ANCHOR`), pre-ticked paid add-on (`BLK_BASKET_SNEAKING_PRETICKED` / `DOM_PRETICKED_CHECKBOX`), phone-only cancel + confirmshaming + mandatory exit reason (`BLK_SUBSCRIPTION_CANCEL_TRAP`, `BLK_CONFIRMSHAMING` — violates ROSCA/CA AB 2863/EU Dir `2023/2673`/UK DMCC/India `G.S.R. 789(E)`).
- **After (`READY`):** *"Hosted in `[NEED: verified regional renewable-energy disclosure without offset-neutrality claim]`. Standard plan: `$49/mo` (or `$490/yr` billed annually). Optional Priority Support is available in billing settings for `+$19/mo`. Cancel online anytime in 2 clicks from Billing → Subscription, with an optional 1-click pause."*
  - *Internal UI Spec (not customer copy):* Keep Priority Support checkbox unticked by default; keep cancel-reason survey strictly optional.

---

## 5. Formal Readiness Gate & `ledger.txt` Schema

For formal audits or release-gate reviews, write `<audit-dir>/ledger.txt`, validate with `positioning.py check <audit-dir>` (must exit `0` / `PASS`), and render with `positioning.py report <audit-dir>`.

### Required `ledger.txt` Record Syntax (Exact Parser Contract)
```text
MODE <position|reposition|audit|cro-pricing|public-launch|aso-marketplace|competitive-messaging|ai-visibility|validation>
ARCHETYPE <b2b-enterprise|plg-devtool-ai|consumer-mobile-app|d2c-ecom-cpg|marketplace-platform|services-local|personal-creator|hardware-regulated|multi>
STAGE <0to1|growth|scale-reposition>
MATURITY <challenger|established|dominant>
TARGET <domain-or-product>
SUMMARY <1-2 sentence synthesis with ZERO /100 scores>
DECISION <optional key strategic trade-off or positioning call>
COVERAGE <surface> | <what was checked> | <limits or offline fallback>
GAP <surface_or_check> | <reason not verified & impact>
CLAIM <ID> <SUPPORTED|THIN|UNSUPPORTED|ASSUMPTION> | <claim text> | <source/date or [NEED: artifact]>
AREA Foundation & Market Truth | <READY|NEEDS_WORK|BLOCKED|NOT_ASSESSED> | <evidence note>
AREA Differentiation, Proof & Legality | <READY|NEEDS_WORK|BLOCKED|NOT_ASSESSED> | <evidence note>
AREA Brand Equity & Assets | <READY|NEEDS_WORK|BLOCKED|NOT_ASSESSED> | <evidence note>
AREA Commercial & Channel Fit | <READY|NEEDS_WORK|BLOCKED|NOT_ASSESSED> | <evidence note>
AREA Validation & Measurement | <READY|NEEDS_WORK|BLOCKED|NOT_ASSESSED> | <evidence note>
FINDING <ID> <blocker|high|medium|low|info> <SCRIPT|LIVE|VOC|DATA|CODE|COLD_BUYER|RED_TEAM|INFERRED> <location>: <concise defect>
RECEIPT <ID>: <exact tool output, file:line, or primary source — placeholders like UNVERIFIED/TBD rejected>
FIX <ID>: <concrete remediation>
VERIFY <ID>: <re-check command or acceptance check>
```

### Non-Compensatory Gate Rules (Enforced by `ledger_report.py`)
- **Required Header & 5 Canonical Areas:** `MODE`, `ARCHETYPE`, `STAGE`, `MATURITY`, `TARGET`, `SUMMARY`, `COVERAGE`, and **all 5 canonical `AREA` rows** are mandatory (mark out-of-scope areas `NOT_ASSESSED` and log a `GAP`). High-stakes modes (`position`, `reposition`, `public-launch`, `cro-pricing`) also require a `RED_TEAM`/`COLD_BUYER` finding, `COVERAGE` row, or explicit `GAP`.
- **`BLOCKED`:** Triggered by **any** open `blocker` finding or `BLOCKED` area (`blocker` findings are **rejected** if sourced only as `INFERRED`; every `BLOCKED` `AREA` must cite its blocking finding ID).
- **`INCOMPLETE_COVERAGE`:** Triggered automatically when assessed areas or observed surfaces (`COVERAGE` vs `GAP`) fall below `50%` — refuses composite `READY`.
- **`NEEDS_WORK`:** Triggered whenever zero blockers exist and coverage is `≥ 50%`, yet any `AREA` is `NEEDS_WORK`, any open `high` finding remains, or any `CLAIM` is `UNSUPPORTED`.
- **`READY`:** Requires `≥ 50%` coverage, zero open `blocker`/`high` findings, zero `BLOCKED`/`NEEDS_WORK` areas, and zero `UNSUPPORTED` live claims.
- **Hard Bans:** Zero `/100` composite scores on ANY line in `ledger.txt` or final report; zero placeholder receipts (`UNVERIFIED`, `TBD`, `N/A`); every report ends with **Coverage & Not Checked / Fallbacks**.
