# Worked Before-and-After Craft Examples & Anti-Over-Correction Anchors

Use these illustrative examples to calibrate concrete specificity, mechanism-anchored copy, register preservation, and false-positive discipline across surfaces.

## 1. Homepage Hero (Developer Observability SaaS)

- **Before (Fails Logo Swap + 5 Slop Tells):**
  > **H1:** Elevate Your Engineering Velocity With AI-Powered Observability
  > **Subhead:** In today's complex cloud landscape, downtime isn't just an inconvenience—it's a revenue killer. Acme seamlessly empowers modern teams to monitor, debug, and optimize mission-critical applications with comprehensive, real-time insights, ensuring peak reliability at scale.
  > **CTA:** Get Started Today | Request a Demo

- **After (Mechanism-Anchored, Specific, Dual-Door CTA):**
  > **H1:** Catch production regressions in the exact commit that shipped them
  > **Subhead:** Connect GitHub and OpenTelemetry in 4 minutes. Acme links live p99 latency spikes, stack traces, and failing SQL queries directly to the pull request and author before customers file a ticket.
  > **CTA:** Connect GitHub (Free up to 500K spans/mo) | View Live Demo App *(no signup)*
  > **Proof strip:** Used in production by 1,400+ engineering teams · 14ms median ingest latency · SOC 2 Type II audited

- **Why:** Names the job in 10 words, specifies the exact mechanism (`GitHub` + `OpenTelemetry` → `p99`/`SQL` → `PR`), states setup time (`4 minutes`), uses a Call to Value + barrier-free sandbox, and writes `SOC 2 Type II audited` (never `certified`).

## 2. Feature Blurb — Capability Bridge (CI/CD Caching)

- **Before (Copula Avoidance + Zero-Trade-Off Cliché):**
  > **Subhead:** Unleash Blazing-Fast, Scalable Builds
  > Our innovative caching architecture serves as a cornerstone for agile teams. By leveraging intelligent orchestration, our platform streamlines CI pipelines, fostering seamless collaboration without compromising security.

- **After (Breaking Point → Primitive → Capability → Proof):**
  > **Subhead:** Stop re-running 18-minute CI builds when you only changed one CSS file
  > Standard CI runners wipe local disk state after every job, forcing Yarn, Cargo, and Docker to rebuild unchanged dependencies from scratch. Acme mounts a content-addressed remote cache into your GitHub Actions runner via a three-line YAML change, cutting median monorepo builds from 18 minutes to 2 minutes 40 seconds while keeping all artifacts inside your AWS VPC.

## 3. Pricing Page FAQ (Usage-Based API — Killing Bill Shock)

- **Before (Dodges Fear + Pushes to Sales):**
  > **Q:** How does your flexible usage-based pricing scale?
  > **A:** Our transparent, scalable plans seamlessly adapt to your evolving needs, ensuring you only pay for what you use. Reach out to our sales team to explore customized options!

- **After (Names Anxiety + Operational Rules + Spend Cap):**
  > **Q:** What happens if a bug or traffic spike blows past my monthly quota?
  > **A:** We never silently run up a $10,000 surprise bill, and we never hard-kill production traffic without warning.
  > 1. You receive webhook and email alerts at 80% and 100% of your included 1M events/month.
  > 2. Overage bills at $0.40 per 100K additional events, or set a hard monthly cap in **Billing → Limits** (defaults to $200/mo on Pro).
  > 3. If a runaway retry loop caused an accidental spike, email `billing@example.com` within 14 days; we waive one loop spike per year, no negotiation required.

## 4. Technical Blog Intro (Postgres Indexing Post)

- **Before (50 Words of Throat-Clearing + 5 LLM Tells):**
  > Database performance is crucial for modern software applications. As data volumes grow exponentially, teams must delve into the intricate world of PostgreSQL indexing. It's not just about adding indexes—it's about crafting a holistic data strategy. In this comprehensive guide, we will explore how B-tree indexes work and best practices.

- **After (Drop Straight Into Anomaly + Concrete Receipts):**
  > Adding an index to a 400-million-row Postgres table slowed our checkout writes by 38%, and the query planner never even touched the new index on reads.
  > Here is the `EXPLAIN (ANALYZE, BUFFERS)` plan that exposed the mismatch, why Postgres skipped a composite index whose leading column had low cardinality, and the 12-line partial index that cut p99 read latency from 640ms to 11ms while shrinking index disk footprint from 14.2 GB to 190 MB.

## 5. Radical-Fairness Comparison Section ("Acme vs. LegacyCorp")

- **Before (Biased Hit Piece + Lanham Act Risk):**
  > Unlike LegacyCorp, which relies on clunky workflows and charges exorbitant hidden fees, Acme is a modern, intuitive platform with an unmatched feature set.

- **After (Credit Rival Moat First + Dated Public List Math):**
  > **Where LegacyCorp wins (pick them if this fits):** LegacyCorp ships native SAP ERP connectors and holds FedRAMP High authorization today. If your compliance team mandates FedRAMP High or bidirectional SAP sync this quarter, pick LegacyCorp; we do not offer either yet.
  > **Where Acme wins (verified Nov 2026):** LegacyCorp bills $2.10/GB ingested on its public Standard tier with 30-day cold retention. Acme writes Parquet directly to your S3 bucket at $0.35/GB with zero retention markup. At 5 TB/month with 1-year retention, public list pricing comes to $10,500+/mo on LegacyCorp before retention add-ons versus $1,750/mo plus ~$115 AWS S3 storage on Acme.

## 6. UX Error & Destructive Dialog (State Honesty + Zero Jokes)

- **Before:** `"Oops! Error 400: Something went wrong. Please try again!"` / Modal: `"Are you sure?"` (`OK` / `Cancel`)
- **After:** `"Card declined by your bank. You haven't been charged. Try another card or check your billing ZIP code."` / Modal: `"Delete workspace production-api and its 14 snapshots? This cannot be undone."` (`Delete workspace` / `Keep workspace`)

## 7. Spoken-Word YouTube 0–30s Hook (`--surface script`)

- **Before (52w, ~22s @145 wpm — Greeting + Subscribe Beg + Participial Slop):**
  > "Hey everyone, welcome back! Today we're going to delve into a crucial topic: caffeine and afternoon energy crashes. It's not just about how much coffee you drink; it's about understanding the intricate biological mechanisms governing your circadian rhythm, ultimately empowering you to optimize productivity. Smash that subscribe button before we dive in!"

- **After (70w, ~29s @145 wpm — Frame-1 Confirmation + Short Breath Units):**
  > **[0:00 VISUAL: Pouring espresso next to 7:02 AM clock; hard cut to 2:00 PM]**
  > "If you drink coffee right after waking up, you're setting a six-hour timer for a wall of brain fog. That 2 PM crash isn't because caffeine stopped working. Your morning mug trapped a flood of sleep-pressure chemicals — and dumped them all at once after lunch. I tracked my own crash for 30 days, and shifting one habit — without cutting a drop of coffee — fixed it. Here's how the trap works."

## 8. B2C E-Commerce PDP & Regulated Paid Ad (`--surface b2c` / `ad`)

- **Before (PDP Feature Fluff):** `"Elevate your wardrobe with our Premium Merino Hoodie. Ultra-soft, unmatched comfort, timeless style for discerning adventurers!"`
- **After (Sensory + Baymard Objection-Killing Microcopy):**
  > **Wear it for four flights straight. Wash it when you get home.**
  > Knit from 260 gsm fine-gauge (17.5-micron) merino wool — feels like brushed cotton against bare collarbones, with zero wool itch.
  > - **Cabin-to-street warmth:** Breathable in a 72°F terminal, warm under a rain shell at 45°F.
  > - **Zippered passport stash:** Hidden YKK zipper inside the kangaroo pouch holds a phone and passport flat.
  > **Fit & Care:** Athletic trim — size up over flannel. Model is 6'0", 178 lbs, Size L. Machine wash cold, dry flat. **Shipping & Returns:** Free US shipping (arrives 3–5 business days); free prepaid 60-day returns, even after washing.

- **Before (Non-Compliant Ad — Meta Personal Attributes + FDA Drug Claim):** `"Struggling with insomnia? SleepMax cures sleepless nights and clinically repairs your sleep cycle in 7 days!"`
- **After (Compliant First-Person UGC Hook):** `"Melatonin knocked me out and left me hungover until noon. I switched to 300mg magnesium glycinate — the chelated form that doesn't wreck your stomach — plus L-theanine in tart cherry. Warm spiced cherry tea, zero groggy fog, backed by a 30-night empty-jar refund."`

## 9. Crisis Outage Notice (`--surface crisis`)

- **Before (Defensive Euphemisms + Token Waiver Trap):** `"Earlier today some customers experienced a temporary service anomaly due to an upstream configuration variance. We worked tirelessly around the clock and apologize for any inconvenience. Enjoy a $15 coffee code (redemption satisfies applicable SLA credits). We will reinforce staff procedures."`
- **After (4-Stage Non-Defensive Anatomy):**
  > **We failed you today, and we are sorry.** Between **09:14 and 11:42 UTC (2h 28m)** on Oct 14, our US-East-2 Billing API returned HTTP 500s, blocking invoice issuance for **1,840 of 14,200 tenants (13.0%)**.
  > - **Confirmed cause:** A 09:11 UTC schema migration missed a null check on legacy tax-ID fields (internal defect — **not** a security breach; zero data loss). We initially misdiagnosed it as gateway throttling (+38m recovery) before rolling back at 11:42 UTC.
  > - **Still verifying:** Auditing 412 batch jobs from 09:14–09:22 UTC; itemized CSV to affected admins by **18:00 UTC today**.
  > - **Automatic remedy:** Every affected tenant receives an automatic **15% credit** on November's invoice (3x contractual SLA credit); **no ticket required and no contractual rights waived**.
  > - **Systemic fix:** CI now hard-blocks non-nullable migrations lacking a two-phase expand-and-contract test (target Oct 24).

## 10. Minimal-Leverage `AGENTS.md` (`--surface docs`)

- **Before (`/init` Directory Dump + Bare Prohibitions):** 140-line directory tree + `"Write clean, modular code. If you modify handlers, you should probably update tests. You must not use Jest."`
- **After (Prescriptive Imperatives + CI Backstops + Local Docs Index):**
  > **Verified:** 2026-10-15 | **Commands:** `pnpm test` (Vitest) · `pnpm oas:check` (OpenAPI diff gate)
  > - Use `vitest` (`import { describe, expect, it } from 'vitest'`); omit Jest globals (enforced by ESLint).
  > - Write RFC 9457 `application/problem+json` errors with stable `code` + `retryable` boolean; branch on `code`, omitting `.detail.includes(...)` checks.
  > - Read linked local docs before coding rather than relying on pretraining: `docs/api/holds.md`, `docs/migrations/v4.md`.

## 11. Register Preservation & Anti-Slop `Keep` Counter-Examples

Do **not** "fix" legitimate human craft into clipped slogans:
- **Keep (Factual contrast, NOT negative parallelism):** `"We didn't lose the backups. We lost the encryption keys."`
- **Keep (Evidence-tied scholarly hedge, NOT weasel wording):** `"These results suggest that batch normalization stabilizes gradients under lr > 1e-2 (Table 3, p < 0.01), though convergence degrades on sequence lengths above 8,192 tokens."`
- **Keep (Deliberate memoir perception shift):** `"I realized only after the outage cleared that our runbook assumed the primary DNS resolver was still reachable."`
- **Keep (Literal technical sense):** `"We report Huber-White robust standard errors clustered at the clinic level."`
