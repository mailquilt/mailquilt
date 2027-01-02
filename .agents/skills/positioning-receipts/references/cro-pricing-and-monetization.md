# CRO, Pricing, Paywalls, and Statistical A/B Rigor

Load this reference when auditing or designing landing pages, checkout/onboarding conversion, pricing & packaging, AI monetization, subscription paywalls, cancellation/save flows, or A/B tests.

---

## 1. Strategic Conversion Architecture (CRO)

CRO fails when teams run micro-button tweaks on low-traffic sites or apply mobile-consumer playbooks to B2B enterprise pages. Fix comprehension and friction first, then test high-impact structural swings only where statistical power exists.

### Above-the-Fold, Visual Scanning & Attention Ratio
- **Hero height `≤ 85% vh`:** Avoid the *false floor* (`100vh` hero blocking any visual cue of content below). Users need an unmistakable cue that value proof continues beneath the fold.
- **Layer-Cake Scanning (not F-shape):** Modern eye-tracking shows users scan bold section headings first and read selectively beneath headings that match their task. Every H2 must carry a concrete takeaway (not generic labels like *"Features"* or *"Why Us"*).
- **Zero Auto-Rotating Carousels:** Auto-advancing hero/testimonial carousels suffer severe banner blindness and cognitive interruption. Use static, scannable proof blocks or user-triggered tabs.
- **Paid Landing Page Attention Ratio `≤ 3:1`:** Strip top-nav leaks and unrelated footer detours on paid-acquisition landing pages; keep clickable competing actions minimal while preserving legally required privacy/terms/contact links.
- **Above-the-fold Minimum:** State (1) What it is (category anchor), (2) Who it's for / when they need it, (3) Concrete differentiation or outcome, (4) Single primary CTA + low-friction secondary option (e.g., interactive demo or docs), and (5) Credible, verifiable proof (never unverified logo walls or fabricated numbers).

### Social Proof & Checkout Ergonomics
- **Review Sweet Spot (`4.0–4.7★`, general e-com/SaaS benchmark):** Empirical review research (Spiegel) shows purchase probability jumps sharply once a product reaches `≥ 5` verified reviews (`+270%` vs zero) and peaks between `4.0★` and `4.7★` — a spotless `5.0★` often triggers skepticism unless review count is very small and clearly authentic. *(Archetype override: for **`services-local` 6B Local**, require **`≥ 4.5★` and `≥ 20` reviews** with `< 3 mo` recency before scaling paid ads.)*
- **Baymard Checkout Ergonomics:**
  - Cap visible checkout form fields at **`≤ 7–8` fields** (`≤ 14` total form elements).
  - Use a **single Full Name** field (not split First/Last unless shipping carrier strictly requires it).
  - **Collapse** `Address Line 2` and `Coupon / Promo Code` behind a text link so shoppers don't abandon to hunt for coupon codes.
  - Place **Guest Checkout** prominently (never force account creation pre-purchase).
  - Explicitly mark **both required and optional** fields, provide **inline validation** after blur, and write **adaptive error messages** explaining how to fix the exact input.
  - Never pre-tick optional add-ons, upsells, or recurring newsletters (`BLK_BASKET_SNEAKING_PRETICKED` / `DOM_PRETICKED_CHECKBOX`).

---

## 2. Pricing, Packaging & AI Monetization

### Value Metric First, Packaging Second
Before picking a dollar number, choose a **value metric** that scales naturally with customer value and avoids punishing adoption:
- **Seat-based** works when collaboration breadth equals value (design/CRM/chat) and seat counts grow with company success.
- **Usage / Consumption** works for infrastructure, APIs, and variable workloads — require user-set **spend caps / alerts** for developer/PLG buyers (`plg-devtool-ai`).
- **Hybrid (Base Platform/Seat + Usage/Outcome Credits):** The **2026 B2B & AI default**. Captures predictable base commitment while absorbing variable compute/inference costs.

### AI Monetization 2×2 Matrix (Autonomy × Attribution)
Route AI features across **Autonomy** (human-in-the-loop vs autonomous execution) × **Outcome Attribution** (fuzzy productivity vs cleanly measurable business outcome):
- **Low Autonomy + Fuzzy Attribution (Copilot / Assistant):** Seat uplift or bundled tier differentiation (never pure outcome pricing).
- **High Autonomy + Fuzzy Attribution (Workflow Agent):** Hybrid base + metered task/run/credit packs with transparent rollover & caps.
- **High Autonomy + Clean Attribution (Resolved Ticket / Qualified Meeting / Recovered Revenue):** Outcome-based or Hybrid Base + per-outcome fee with crystal-clear attribution definitions and dispute rules.
- **AI Unit Economics & Per-Seat Margin Cliff (`stats pricing`):**
  - Mandatory **Unit Price Floor:** `Unit Price ≥ c_unit / (1 - m_target)` (e.g., if variable inference + tool cost `c_unit = $0.18` and target gross margin `m_target = 0.70`, unit floor is `$0.60`).
  - **Per-Seat Cliff:** Under pure flat-rate seat pricing `P_seat`, compute `N_max = P_seat × (1 - m_floor) / c_action`. If heavy users exceed `N_max` actions/month, flat seat pricing turns margin-negative — introduce hybrid usage meters, hard quotas, or tiered credit pools before launch.

### Transparency, Packaging Fences, Rollouts & Global Safeguards
- **ACV Transparency Thresholds:**
  - **`< $10K` ACV (PLG / SMB / Self-Serve):** Publish full transparent pricing on a public `/pricing` page. Gating `< $10K` behind `"Contact Sales"` kills self-serve conversion.
  - **`$10K–$50K` ACV (Mid-Market):** Publish starting floors, tier structure, and clear value-metric ranges even if final enterprise quotes are custom.
  - **`> $50K` ACV (B2B Enterprise):** Custom `"Contact Sales"` is a valid Clean Trap — **still publish** machine-readable packaging boundaries, deployment tiers, and starter/platform floor ranges when possible. *(Archetype boundary: **`services-local` 6A Bespoke Advisory** hides prices completely for binary pricing purity — never demand a published starter floor there.)*
- **Good / Better / Best Packaging Fences:** Anchor each tier to a distinct **buyer stage/scale** (not arbitrary feature mutilation). Fence by usage volume, team collaboration/governance, deployment/SLA, or compliance — **never** fence baseline authentication/security (`SSO`, `MFA`, basic audit logs) behind top tiers (`MED_SSO_TAX_SIGNAL`).
- **Price-Increase Rollout & Grandfathering Comms:** Announce increases **`30–60` days ahead** in plain language (zero fake apology spin), tie the change to concrete shipped value or unit-cost reality, and explicitly choose one legacy policy: **time-boxed grandfathering** (e.g., 12-month legacy lock-in with annual-lock option) or **permanent legacy tier** for early adopters — never silently raise recurring bills.
- **Archetype-Matched Risk Reversal (FTC Part 239 Compliant):** Match guarantee mechanics to the buyer's real fear with upfront terms: *B2B Enterprise* → paid pilot with clear exit/acceptance criteria or SLA credits; *PLG/DevTool* → zero-card sandbox + usage spend cap; *D2C/Hardware* → 30–60d trial + free return shipping; *Services/Advisory* → fixed-fee paid diagnostic credit applied to engagement.
- **Global PPP & Volatile-Currency Pricing Safeguards:** Straight USD FX conversion creates a **3–5× affordability shock** in emerging markets. Localize via PPP tiers or regional payment rails (**UPI Autopay** in India/SEA). For volatile/hyperinflation currencies, use regionalized USD floors + billing-country/payment-rail verification (never silently fall back to US list price on broken geo-detection).
- **AI-Agent Machine-Readable Pricing:** Keep pricing in native server-rendered HTML `<table>` or clean text — never hide core numbers solely inside interactive JS sliders, canvas widgets, or PDF-only rate cards (`surface_inspect.py` flags slider/JS-only pricing).
- **Feature Bundling Rule:** Unbundle features used by **`< 40%`** of a tier (especially if valued intensely by a distinct subset) into paid add-ons so you neither bloat core price nor leave high WTP unmonetized.
- **Year-1 Annual Break-Even Discount (`stats pricing`):** Do not copy `"20% off annual"` blindly. Given monthly churn `c`, expected months retained in Year 1 is `(1 - (1 - c)^12) / c`, so the break-even discount is:
  `d_BE = 1 - ((1 - (1 - c)^12) / c) / 12`
  Offering a discount deeper than `d_BE` destroys Year-1 cash unless annual lock-in materially lowers Year-2+ churn.

### Willingness-to-Pay (WTP) Research & Haircut Calibration
- **Hypothetical Bias Haircut (Schmidt & Bijmolt):** Stated survey WTP overestimates real purchase behavior by ~20–35%. Always apply an empirical **0.74–0.83 haircut** to raw stated WTP before projecting revenue (`stats pricing`).
- **Van Westendorp PSM (`n ≥ 100–200` per segment):** Enforce **monotonicity** across the 4 questions (`Too Cheap ≤ Cheap ≤ Expensive ≤ Too Expensive`), discard non-monotonic respondents, use **R-convention** cumulative curves (`Too Cheap` / `Cheap` inverted, `Expensive` / `Too Expensive` ascending) to locate PMC, OPP, IDP, PME, and pair with Newton-Miller-Smith purchase-probability questions for revenue optimality.
- **Choice-Based Conjoint (CBC) — Orme Sample-Size Rule:** `n × t × a / c ≥ 500` (minimum `n ≥ 300` for main effects, `n ≥ 200` per subgroup for segment comparisons), where `t` = tasks per respondent, `a` = alternatives per task (excluding None), `c` = max attribute levels (or largest pair product for interactions).

---

## 3. Paywall Architecture: Mobile Consumer vs. B2B Firewall

**Never cross-contaminate Mobile Consumer paywall tactics into B2B SaaS (or vice versa).**

| Dimension | Consumer / Mobile App (`consumer-mobile-app`) | B2B SaaS / PLG (`plg-devtool-ai`, `b2b-enterprise`) |
| --- | --- | --- |
| **Default Model** | **Hard / metered paywall** beats broad freemium (`5.1×` D35 CVR, `8.1×` D60 RPI in RevenueCat industry benchmarks) *unless* strong viral/social network effects require free distribution. | **Reverse trial / ungated sandbox / free utility wedge** — buyers evaluate workflows across teams before procurement. |
| **Onboarding Timing** | **Multi-page value-priming onboarding paywall** (`+37%` CVR benchmark) reaching aha inside **60 minutes** (55% of 3-day trial cancels occur on Day 0). | Never trap an evaluating engineer behind a Day-0 credit card wall before runnable docs/sandbox proof. |
| **Free Trials** | Test trial vs no-trial carefully — **86% of AI mobile apps skip free trials** due to inference cost & Day-0 churn. | Reverse trials (14d Pro → graceful Free fallback) or no-card sandboxes outperform hard Day-0 walls. |
| **Local Payment Rails** | Localize pricing (PPP) and payment rails (**UPI Autopay** in India/SEA, local wallets) — straight USD FX causes 3–5× price shock. | Regionalized USD floors or localized enterprise invoicing; guard against arbitrage via billing-country matching. |
| **Trial Transparency** | Visual timeline ("Today: $0 → Day 5: Reminder → Day 7: Billed") reduces chargebacks and satisfies UK/EU/CA transparency rules. | Explicit auto-renewal terms, seat-addition proration, and admin-accessible billing portal. |

### Ethical Save Flows & 2025–2027 Cancellation Law
- **Legal Reality (2025–2027):**
  - **US:** FTC Click-to-Cancel Rule was **vacated in full** (*Custom Communications v. FTC*, 8th Cir., Jul 8, 2025). Active US enforcement relies on **ROSCA (`15 U.S.C. § 8403`)**, FTC Act §5, and strict state ARLs (**CA AB 2863** eff. Jul 1, 2025; **CO SB 25-145**; **MN ARL** requiring affirmative opt-in *before* showing save offers; NY).
  - **EU:** **Directive `2023/2673` Art. 11a** (eff. Jun 19, 2026) mandates a prominent **2-step online withdrawal button** with **no mandatory exit-reason field**.
  - **UK:** **DMCC Act 2024 Subscription Regime (`SI 2026/1365`, eff. Jan 1, 2027)** mandates straightforward online cancellation, pre-contract key info, scheduled renewal reminders, and 14-day initial + post-trial/renewal cooling-off rights.
  - **India:** **`G.S.R. 789(E)` Rule 4(15)** (eff. Jan 1, 2027) makes Subscription Traps and Confirmshaming statutory violations requiring annual self-audit compliance certification.
- **Compliant Save Flow Pattern:** Cancel reachable online in the same channel as sign-up (`≤ 2` steps in EU withdrawal window); exit survey strictly **optional**; at most **one** non-manipulative pause/downgrade offer (behind affirmative opt-in where MN ARL applies); neutral button copy (`"Confirm cancellation"` — never confirmshaming like `"No thanks, I prefer losing money"`).

---

## 4. Statistical A/B Testing Rigor (`stats abcheck`)

Always run `python3 -I -S -B <skill-dir>/scripts/positioning.py stats abcheck ...` before recommending an A/B test.

### Traffic-Tiered Decision Gates
| Monthly Conversions (Baseline) | Gate Verdict | Mandatory Action |
| --- | --- | --- |
| **`< 400 / mo`** | `NO_TEST_QUALITATIVE` | **Do not run a frequentist A/B test.** Even a massive lift takes months/years at 80% power. Route to 5-second tests, Wynter message tests, session replays, and JTBD switch interviews. |
| **`400 – 999 / mo`** | `REDESIGN_BIGGER_SWING` | **Inverse-MDE check mandatory.** Only test bold structural positioning/offer/pricing swings whose expected lift exceeds your computable 4-week MDE (note: `~894/mo` is needed for a 20% relative lift in 4 weeks). |
| **`≥ 1,000 / mo`** | `GO_AB_TEST` | Recurring A/B experimentation floor. Pre-register primary metric, MDE, sample size, and exact runtime before launch. |

### Non-Negotiable Experiment Hygiene
1. **Runtime Window:** Minimum **`14 days`** (exact **7-day multiples** to cancel day-of-week periodicity), capped at **`56 days`** (beyond 8 weeks, cookie deletion & seasonality corrupt attribution).
2. **Multiple Comparisons:** Apply **Bonferroni**, **Holm-Bonferroni**, or **Benjamini-Hochberg** correction whenever testing `> 1` variant or `> 1` decision metric.
3. **Sample Ratio Mismatch (SRM):** Always run a chi-square goodness-of-fit test on actual traffic split vs intended split. Any **`p < 0.001`** (`χ² ≥ 10.828` for 1 df) invalidates the entire experiment immediately — halt and debug bucketing/bots before reading lift.
4. **No Unadjusted Peeking:** Peeking daily at `p < 0.05` inflates false positives past `25%–30%`. Either lock a fixed horizon or use **O'Brien-Fleming Group Sequential Testing (GST)** / always-valid sequential bounds.
5. **Bayesian False Positive Risk (FPR):** Even at `p = 0.05`, when prior probability of a true win is low (`10%–20%`), post-test FPR frequently exceeds **`0.20`**. Flag high-FPR "winners" and verify persistence across secondary retention/revenue metrics.
