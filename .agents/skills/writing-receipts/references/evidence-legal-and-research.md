# VoC Research, First-Party Evidence Packets & Legal / Claims Safety

Elite writers spend **60–80% of project time on research and evidence assembly** before drafting. Never ask an LLM to smooth over a thin evidence packet — pause and collect receipts, or mark gaps explicitly.

## 1. Systematic Voice-of-Customer (VoC) Mining

Gather raw, verbatim buyer phrasing from six primary streams before drafting conversion copy, landing pages, or case studies:
1. **Sales Discovery & Win/Loss Transcripts:** Trigger event that ended inertia, true competitive alternative (often spreadsheets, scripts, or doing nothing), and procurement blockers.
2. **Competitor 2-to-4-Star Reviews (TrustRadius, G2, Gartner Peer Insights):** 5-star reviews blur into praise and 1-star reviews are often billing spats; 2-to-4-star reviews (especially 400+ word TrustRadius reviews) expose exact feature ceilings, migration pain, and pricing friction.
3. **GitHub Issues, Discord, Slack & Reddit Threads:** Unfiltered practitioner error strings, vocabulary, and workarounds.
4. **Support Tickets & Churn Exit Surveys:** Where pre-purchase expectations collided with first-run reality.
5. **On-Site Micro-Polls & Demo Forms:** `"What nearly stopped you from signing up?"` post-signup + free-text `"How did you hear about us?"`.
6. **Recent Customer Switch Interviews (8–12 switches within 30–90 days):** Include prospects who evaluated you and picked a rival before memory sanitizes the timeline.

**Tagging & Clustering:** Store one verbatim quote per row tagged by `Source`, `Buyer Role`, `Message Type` (*Motivation / Value Prop / Anxiety*), and **Four Forces of Progress** (*Push* of current pain, *Pull* of new outcome, *Anxiety* of the new, *Habit* of the present). Build messaging from dominant multi-buyer clusters — never one flashy outlier quote.

### The 10-Question Pre-Draft Switch Interview Bank
*(Rules: ask `"what happened next?"` instead of `"why?"`; hold up to 7 seconds of silence; never accept `"easy"`/`"better"` until the buyer names the concrete pain that disappeared.)*
1. *"Take me back to the first moment you realized your old approach wasn't going to cut it anymore. What was happening that week?"* (Struggling Moment)
2. *"What made the week you actively started searching different from the month before?"* (Trigger Event)
3. *"Before buying ours, what did you try first — including spreadsheets, internal scripts, or doing nothing?"* (True Competitive Alternatives)
4. *"Take me back to the moment you saw our pricing or tried the product. What almost made you walk away or stay where you were?"* (Anxiety & Habit)
5. *"Who else had to sign off, who could have blocked the deal, and what objections did they raise?"* (Buying-Committee Friction)
6. *"If our product disappeared tomorrow morning, what would you replace first, and which exact alternative would you switch to?"* (Core Value & Rivals)
7. *"If a peer running a similar team called you tomorrow asking whether to pick us, what would you tell them — and what would you warn them about?"* (Candid Framing & Caveats)
8. *"What was the concrete operational cost of the old workflow — hours lost, failed deploys, missed SLAs — before switching?"* (Case-Study Tension)
9. *"What felt hardest during migration and setup, and how long until the team actually trusted it in production?"* (Anti-Puffery Reality)
10. *"What specific number changed — and if you can't share the exact figure, can you share a percentage, a range, or the daily task that vanished?"* (Verifiable Outcomes)

## 2. First-Party Evidence Packet & Conversion Job Map

Compile an **Evidence Packet** before drafting any commercial page, flagship article, or claim-bearing report. Use the **5-Line Single-Page Job Map** specifically for **commercial conversion surfaces** (`hero`, `copy`, `b2c`, `ad`, `email`); for editorial, docs, exec, academic, or creative pieces, use the matching Step 1 Surface Contract in `SKILL.md`.

### Evidence Packet (5 Required Components)
| Component | Contents | Verification Bar |
| --- | --- | --- |
| **Telemetry & Experiments** | Anonymized usage metrics, median/p95/p99 timings, error rates, controlled logs | Exact date window, sample size (`n`), environment |
| **Runnable Code & Real Visuals** | Tested scripts, YAML/Docker configs, terminal output, annotated real screenshots | Executed clean on current SDK/CLI versions |
| **Internal SME Notes** | 15-min Q&A with engineer, architect, or support lead who built/debugged it | Captures dead ends, real trade-offs, failure modes |
| **Customer Receipts** | Before→after numbers cross-checked against CRM/usage, verbatim VoC quotes, written permission | No invented numbers; typicality/disclaimers checked |
| **Honest Constraints** | ≥2 explicit limitations (`"Don't use this if..."`, `"Trades write throughput for read speed"`) | Approved by engineering without PR dilution |

### 5-Line Single-Page Job Map *(Conversion Surfaces Only)*
1. **Who lands here & upstream source:** Exact persona (champion/evaluator/approver) + exact ad, SERP query, or social hook clicked (**Message Match**).
2. **Arrival state of mind:** Schwartz Awareness level (1–5), Market Sophistication (1–5), top skepticism, and incumbent/workaround being replaced.
3. **Three required beliefs:** Exact mental shifts needed before action.
4. **Top three blocking objections:** Pulled verbatim from VoC, each paired with a concrete proof element on the page.
5. **Trust-matched next action:** One clear primary goal (+ optional secondary door for hybrid PLG/sales) naming what loads on the next screen.

## 3. Epistemic Rigor, Claim Ledger & Source Tiering

- **Pre-Draft Claim Ledger:** Classify every load-bearing claim before publishing:
  - `MEASURED` — directly tested/timed/counted with instrument, sample, commit, and date
  - `SHOWN` — directly demonstrated in verified code, screenshot, or reproducible artifact
  - `SOURCED` — attributed to a verified primary source (open URL, confirm exact quote, `n`, year, and sponsorship/caveat)
  - `OPINION` — explicitly framed as author judgment/trade-off
  - `UNVERIFIED` — **cannot ship as fact**; only 3 allowed moves: (1) cut, (2) downgrade to marked opinion, or (3) insert a non-blocking gap marker (`[NEED: <exact artifact>]`, `[TK: <question>]`, `[source wanted: <what>]`) with a **Declined-Claim Unlock Path** naming what concrete evidence would unlock it.
- **4-Mode Claim-Leakage Guard (catch how unsupported claims sneak back during edits):**
  1. *Dropping a condition:* `"Up to 40% off annual plans"` → `"Up to 40% off"`
  2. *Stating an implication as fact:* `"SOC 2 Type II audited"` → `"bank-grade security"`
  3. *Softer version of a declined claim:* `"#1 platform"` → `"trusted by leading teams"`
  4. *Unsupplied credentials:* inserting `"certified"`, `"licensed"`, `"expert"`, or `"award-winning"` without proof
- **Claim-Commitment Audit (7 Mutation Dimensions):** When editing, verify zero unauthorized shifts in *qualification, negation, possibility vs. necessity, frequency, precision, scope, or causality* (audit `"as"`, `"so"`, `"because"` for unverified causal guesses).
- **Source Tiering (T1–T5) & Echo-Cluster Detection:**
  - *T1:* Primary peer-reviewed research, statutory law, official vendor docs/specs, first-party raw data/code.
  - *T2:* Reputable independent empirical studies, named industry surveys (**always label vendor-sponsored surveys explicitly**).
  - *T3:* Named practitioner case teardowns / engineering postmortems with reproducible detail.
  - *T4–T5 (Reject as sole proof):* SEO listicles, undated blog recaps, content mills.
  - **Echo-Cluster Rule:** Five blog posts summarizing one upstream study equal **one** source, not five — always trace to the primary origin.
  - **Unreachable Sources:** Never fabricate or infer content from a paywalled/404 URL; mark `UNVERIFIED (could not fetch: reason)`.
- **Refuse Folklore Statistics:** Never recycle uncited internet stats (e.g., *"62% of top repos have GIF demos"*, *"red buttons convert best"*, or the fabricated *"8-second goldfish attention span"* debunked in `scripts-b2c-and-ads.md`).

## 4. Legal, Compliance & Copyright Safety

Advertising law judges the published claim — there is **no AI exception**:
- **FTC Act § 5 (Claims Substantiation):** Every objective performance claim (`"10x faster"`, `"cuts support costs 40%"`, `"replaces analysts"`) requires a documented **reasonable basis of substantiation** *before* publication (Operation AI Comply enforcement: DoNotPay, Evolv Technologies).
- **FTC Endorsement Guides (16 CFR Part 255):** You are liable for unsubstantiated performance claims inside customer testimonials unless the result is typical or clearly disclaimed right beside the claim. **Shared customer reviews legally count as brand claims.**
- **FTC Consumer Reviews & Testimonials Rule (16 CFR Part 465):** Strictly bans fake or AI-generated testimonials, undisclosed employee/insider reviews, incentivized positive reviews, and review suppression (civil penalties up to **$53,088 per violation**).
- **Lanham Act § 43(a) (15 U.S.C. § 1125(a)(1)(B)):** Competitor comparisons must be factually accurate, dated, and substantiated; literally false claims bypass consumer-survey proof and can trigger federal injunctions.
- **Two High-Frequency Compliance Traps (caught automatically by `writing.py scan`):**
  - Never write `"SOC 2 certified"` / `"SOC 2 certification"` → write **`"SOC 2 Type II audited"`** or **`"SOC 2 Type II attested"`** (AICPA AT-C 105/205; register with AICPA before displaying SOC logos).
  - Never write `"HIPAA certified"` / `"HIPAA certification"` → write **`"supports HIPAA compliance with a signed Business Associate Agreement (BAA)"`** (HHS OCR does not certify software).
- **Copyright, Attribution & Licenses:** Credit every borrowed framework, dataset, CC-licensed guide, and open-source snippet verbatim; respect GPL vs. MIT/Apache terms; never mimic a creator in a deceptive way.
