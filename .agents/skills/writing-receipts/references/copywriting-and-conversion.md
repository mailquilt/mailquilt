# Copywriting, Conversion Surfaces, Emails & Measurement

High-converting software copy rests on three mechanics that generic templates miss: **verifiable operational specificity**, **differentiation anchored in a real technical mechanism**, and **extractable clarity** for both impatient human scanners and AI answer engines. *(For universal Hook Levers, Option 0, Cross-Cultural *réactance*, Dilution Effect, Two-Sided Refutation, and 5 Strict Red Zones, see `craft-and-anti-slop.md`.)*

## 1. Core Empirical Principles

- **Interchangeability kills homepages, not confusion:** Across 32 Wynter B2B SaaS homepage tests, clarity averaged `3.68/5` while buyer interest averaged `3.26/5` (trailing clarity in `28/32` tests); only **`12.1%`** of average B2B homepage claims are unique to one vendor.
- **Shortlists form before Google:** In TrustRadius's 2026 survey (`n=1,862`, vendor-sponsored), `79%` of buyers already knew the tool they bought, `83%` shortlisted `<=3` tools (avg `2.7`), and `67%` bought their first choice; `51%` started research in an AI chatbot (G2 2026).
- **Concise, scannable, objective prose lifts usability:** Morkes & Nielsen (NN/g) measured `79%` scanning vs. `16%` word-for-word reading; cutting word count and boastful "marketese" lifted usability **`+124%` to `+159%`**. Domain experts still want short sentences paired with exact technical nouns — never dumbed-down synonyms.
- **Specificity & legal compliance hold; pressure tactics repel:** Classic Hopkins/Ogilvy specificity transfers directly; fake countdowns, manufactured scarcity (`"Only 3 demo slots left!"`), confirmshaming, unmethodologized `"10x faster"` claims, and hidden prices destroy trust. Under **FTC `16 CFR Part 465`**, fake/AI-fabricated testimonials and review suppression carry penalties up to `$53,088` per violation — and **every customer quote you publish legally counts as a brand claim** requiring substantiation/typicality (`evidence-legal-and-research.md`).
- **Schwartz's Two Diagnostic Axes (calibrate BEFORE drafting):**

| Axis Level | Reader / Market State | How Copy Must Shift | Best Surface |
| --- | --- | --- | --- |
| **Awareness 1 (Unaware)** | Feels symptoms; hasn't named cause | Open on relatable failure log, anomaly, or benchmark; keep product offstage until late | Original research, postmortems, POV essays |
| **Awareness 2 (Problem-Aware)** | Names pain; unsure what fixes exist | Mirror pain verbatim in VoC wording, then introduce the fix category | Problem-led JTBD guides, tutorials |
| **Awareness 3 (Solution-Aware)** | Knows category; weighing approaches | Lead with differentiated mechanism & why rival architectures break on their workflow | Homepage, product/solution pages, buyer's guides |
| **Awareness 4 (Product-Aware)** | Knows you; holds specific doubts | Answer objections out loud; lead with proof, side-by-side diffs, migration clarity | Comparison pages, case studies, pricing FAQs |
| **Awareness 5 (Most-Aware)** | Ready to act; needs clean terms | Drop persuasion storytelling; state exact offer, free limits, unambiguous CTA | Pricing cards, signup screens, launch offers |
| **Sophistication 1–2** | Novel primitive or early claim bidding | Plain promise (L1) or quantified boundary (L2: `"in 72 hours"`, never `"faster"`) | Rare outside genuinely new primitives |
| **Sophistication 3–4** | Claims ignored / mechanisms copied *(most SaaS)* | Prove the unique mechanism live (L3) or show superior ergonomics, edge cases & reproducible proof (L4) | Interactive sandboxes, deep dives, reproducible benchmarks |
| **Sophistication 5** | Exhausted commodity | Shift to **worldview, operational taste & craft receipts** (opinionated trade-offs, live public artifacts, sharp enemy-of-bloat stance — not another feature grid) | Brand essays, design craft, public handbooks, changelogs |

## 2. Decompose & Lock + Three-Question Gate + Ration the Punch

Never draft a full conversion page in one blur. Break it into named units (H1, subhead, primary CTA, proof strip, each section H2 + body), draft 2–3 distinct candidates for high-leverage units, and pass every line through the **Three-Question Gate**:
1. **Picturable?** Can the reader picture the exact screen, command, or moment?
2. **Falsifiable?** Could an engineer or rival test whether the claim is true?
3. **Logo Swap Test:** Drop the line under three competitors' logos. If a non-marketer can't tell whose page it is, rewrite.

**Ration the Punch:** Allow at most 1–2 punchy/rhetorical moments per page so devices never stack into synthetic rhythm. Pair with the **"Now you can..." Test** (translate every feature through *"which means now you can..."* to verify concrete capability).

## 3. Surface-by-Surface Copy Playbook

### 3.1 Homepage & Hero Sections (`--surface hero`)
- **Job:** Orient the daily champion (not the distant executive!) in `<5` seconds on category, concrete workflow, and differentiated edge.
- **4-Element Above-the-Fold Sync (`<=1` em dash total):**
  1. *Optional Category Eyebrow* (plain category anchor if H1 leads with mechanism/outcome).
  2. *H1 (`6–12` words):* Clarity beats cleverness. Use category + wedge (`"The open-source Firebase alternative"`), infrastructure + outcome (`"Financial infrastructure to grow your revenue"`), mechanism (L3–4 markets), or audience/workflow.
  3. *Subhead (`1–2` clean sentences, `<=25–30` words — never comma-stuffed):* Split cleanly into two crisp sentences if needed: name the concrete mechanism/workflow plus one specific fact the hero visual cannot tell you (setup time, scale boundary, or constraint) — zero filler adjectives.
  4. *Real Visual + Dual-Door CTA + Proof Strip:* Real UI, live sandbox, or CLI command — never decorative blobs. Hybrid PLG + enterprise brands offer two explicit doors (`Deploy Now` + `Talk to Sales`, or signup + `Docs` one click away), adjacent friction reducers (free tier quota, `"No credit card required"`), and hard scale numbers (`14ms median ingest`, `SOC 2 Type II audited`, named logos).
- **Multi-Persona Buying Committees (Layered Shared-Story Architecture):** B2B deals average 13 stakeholders; Gartner found individual-tailored contradictory pages hurt consensus (`-59%`) while shared-story framing lifted it (`+20%`). Lead above the fold for the **technical champion**, anchor mid-page in one unifying business metric they can paste into an executive Slack thread, and link bottom-of-page to ungated forwardable **job-completion assets** (security packet, pricing/TCO docs, implementation checklist).
- **Social Proof Architecture & Final CTA:** Place each customer quote or metric **directly beside the exact objection it answers** (e.g., migration speed quote next to onboarding section) — never dump generic `"Love this tool!"` praise carousels. Close the page with a crisp `How It Works` (3 concrete steps max) and a **Final CTA** that restates the single concrete payoff + friction reducer without repeating the hero verbatim.

### 3.2 Product, Feature & Solution Pages (`--surface copy`)
- **Capability Bridge (4 moves — vary structure across sections to avoid equal-length templates):** (1) **Current Breaking Point** (exact workaround & failure: ephemeral CI disks wiping cache, manual CSV joins) → (2) **Technical Feature** (exact primitive: `content-addressed remote cache`, `Postgres Row Level Security`) → (3) **User Capability** (what the user does now) → (4) **Verified Outcome + Artifact** (annotated UI, working config/snippet, interactive tour, or dated baseline→after metric). Give the core differentiating section `2–3x` depth and keep supporting blocks compact.
- **Sophistication-Level-5 Craft:** When every rival claims the same feature list, lead with an explicit architectural trade-off or opinionated craft choice (`"No WYSIWYG canvas — pure versioned React components"`), backed by a live interactive artifact.
- **Perception Gap & Diagnostic:** Calibrate proof to buyer risk tolerance (startups care about speed to first result & exit ramp; enterprises care about failure modes, VPC/data residency, auditability, and migration risk). Run **So What?** + **Prove It** on every subhead; cut or downgrade any claim standing without adjacent proof.

### 3.3 Pricing & Packaging Pages (`--surface copy`)
- **Five Essentials:**
  1. *Legible value metric + visible anchor:* Name exact billing unit (`per seat`, `per 100K events`) + starting anchor (`Free`, `From $25/mo`). Include interactive cost sliders for usage models AND explicit overage rates + **hard spend caps** to kill CFO bill-shock anxiety.
  2. *One-sentence "For Whom" label per tier* before bullets. Keep cards `<=8` lines (`"Everything in Pro, plus..."`); move exhaustive feature matrices below. **Merge Test:** if two tiers share the same "For Whom" sentence, packaging is broken.
  3. *Define proprietary units inline* (what counts as a "block" or "active user") and express limits as outcomes; show explicit annual savings (`Save 20%`).
  4. *Forwardable Enterprise Card:* Never write only `"Custom / Contact sales"`. List SSO/SAML, SCIM, audit logs, SOC 2 Type II report access, BAA signing, custom SLAs, PO/invoicing, and dedicated support.
  5. *Trust sequence + real objection FAQ + server-rendered billing docs:* Answer billable-seat rules, accidental spike/overage handling, export/cancellation, and tier selection. Maintain **static, server-rendered billing docs** so AI chatbots cite official terms instead of angry forums (test via **AI Pricing Baseline**).

### 3.4 Comparison, "X vs. Y," and Alternatives Pages (`--surface copy`)
- **Structure (Radical Fairness):**
  1. *Bottom-line verdict in first 100 words:* State the architectural/audience split cleanly for humans and AI answer engines.
  2. *Compact comparison table (`<=5` options):* Brief parallel values (no full sentences, no biased green-check walls).
  3. *3–5 theme-grouped switching stories* mined from 2-to-4-star competitor reviews (TrustRadius/G2/Reddit), backed by side-by-side UI or dated public pricing math.
  4. *Honest "Where [Competitor] Wins / Who Should Pick Them" section:* Disqualify bad fits explicitly — builds asymmetric trust with evaluators who stay and prevents HN/community backlash.
  5. *Migration path & dated verification:* Importers, parallel-run guides, `"Last verified [Month Year]"`, and invitation to submit corrections. Store competitor specs in centralized data files once managing 10+ pages.
- **Diagnostic (Rival Engineer Test):** Would a competitor's engineer concede every factual row is accurate?

### 3.5 Lifecycle Email Sequences & Cold Outbound (`--surface email`)
- **Write for AI Inbox Summaries First:** Subject line + first `20` words must carry the complete concrete point (Apple Intelligence / Gmail compress emails to 1–2 lines). Treat subject + preview text as complementary (never duplicate).
- **Lifecycle Email Playbook (Named Human Sender, Plain-Text First for Onboarding/Activation):**
  - *Welcome (Day 0):* Confirm exact next concrete win (`<5` min setup link) + invite direct replies (`"Hit reply if anything breaks — goes straight to Maya"`).
  - *Behavioral Activation (Trigger-Based, Not Calendar Spam):* Fire only when a user stalls on a specific milestone (e.g., created API key, zero calls after 48h); link the exact snippet/doc that unblocks that step.
  - *Honest Trial-Ending (T-3d / T-1d):* State exact date, what happens to existing data (zero hostage tactics), concrete plan math, and zero fake urgency — honor the Billing Red Zone.
  - *Feature Launch:* Lead with the old broken workaround + 2-line before→after + single link to changelog/docs.
  - *Winback (30–60d dormant):* Name 1 concrete bottleneck fixed since they left; keep `<=75` words; respect silent opt-out.
  - Keep transactional alerts on a clear system address and **never** disguise promos as transactional `"Service updates"`.
- **Cold Outbound (Anti-AI-SDR Spam):**
  - *Three-Word Verbatim Rule + Signal-to-Relevance Bridge:* Anchor in `>=3` exact words from the prospect's filing, job post, repo, or quote — **and bridge explicitly to the operational bottleneck it signals** (never creepy mail-merge `"Saw you wrote 'Postgres locks' — we're 10x faster!"`).
  - *Segment Swap Test:* If the email works unchanged for an unrelated industry, it is too generic.
  - Peer tone, `<=100` words, **soft-interest CTA** (`"Worth sending a 3-line benchmark?"` outperforms hard `"Grab 15 mins on my calendar"` on cold prospects), deliverability hygiene (secondary domains, no open-tracking pixels, plain text).

## 4. Pre-Publish Validation, Measurement & 7 Disputed Tradeoffs

- **Pre-Publish Tests (before spending traffic):**
  - *5-Second Test* (5–10 target evaluators): What does it do? Who is it for? What single detail stuck?
  - *Cloze Test* (delete every 6th word of a 125–250w excerpt): Target **`>=60%` correct** (synonyms accepted) to verify real comprehension.
  - *Structured ICP Message Test (Wynter):* Non-customer ICP buyers (`n=15` qualitative saturation; `n=30–50` comparing 2–3 value props, where `n=30` has `±18 pp` margin). Read open-text comments before scores; tag Clarity / Relevance / Value / Differentiation / Doubt.
- **Measurement Hygiene:**
  - Default GA4 misses **`21.3%`** of traffic as `"Direct"` (SparkToro 2026: `100%` of Slack and `100%` of Claude referrals appeared dark). Pair analytics with free-text `"How did you hear about us?"`, assisted CRM pipeline, activated signups, and 7-day moving average AI citation checks.
  - **A/B Testing Reality Check:** At `3%` baseline conversion, detecting a `20%` relative lift (`80%` power, `α=0.05`) needs **`13,914` visitors/variant** (`27,828` total). Daily peeking inflates `5%` false positives to **`27.7%`** at 28 peeks. Below **`300` monthly conversions** on the tested page (`<10K` visitors), skip routine split tests and use qualitative ICP testing + bold VoC rewrites. Above `1,500` monthly conversions, pre-register hypothesis, OEC, guardrails, SRM check (`p < 0.001`), and fixed horizon (or sequential alpha-spending).
- **Discard Copywriting Myths:** Never repeat debunked myths (`"red/orange buttons always convert best"` — visual contrast & hierarchy matter, not hue; see `scripts-b2c-and-ads.md` §5 for the canonical debunked-myths list).
- **7 Disputed Tradeoffs — Decide Explicitly by Context:**
  1. *Short vs. Long pages:* Scale length to price, risk, and novelty (short for Most-Aware/low-cost; chaptered long-form for unfamiliar mechanisms or `$20K+` ACV).
  2. *Capabilities vs. Outcomes:* Outcomes only when fresh/quantified (L1–2); **Capability + Mechanism + concrete outcome** in crowded L3–4 SaaS.
  3. *Opinionated voice vs. Neutral precision:* Bold/opinionated in POV essays, brand narratives, and social (if founder-authentic); calm/literal in the 5 Strict Red Zones (billing, security, outages, destructive actions, legal) and API reference.
  4. *Gated vs. Ungated:* Put **knowledge in the open** (HTML for humans + AI crawlers); gate only high-utility extras (working templates, raw CSVs, workshops, live demos).
  5. *Transparent vs. "Contact Sales" pricing:* Default to hybrid transparency (entry tiers, billing unit, overage rules, spend caps, `"Starting at $X"`; reserve `"Custom"` for bespoke enterprise volume).
  6. *AI disclosure:* Never ship unedited AI prose or vague blanket `"AI-generated"` badges; specify exact tool role + named human verifier when automation materially assisted.
  7. *EffortPosts vs. High-cadence notes:* Run a **barbell cadence** — 1–2 flagship first-party-evidence pieces/month alongside fast, candid engineering notes and weekly changelogs.
