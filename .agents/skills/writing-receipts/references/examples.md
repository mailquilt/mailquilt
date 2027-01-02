# Worked Before-and-After Craft Examples & Anti-Over-Correction Anchors

Use these illustrative examples to calibrate concrete specificity, mechanism-anchored copy, Tier-3 body prose, voice preservation, and false-positive discipline across surfaces. Every "After" example below is written to pass `writing.py scan --surface <surface>` unquoted with zero flags.

## 1. Homepage Hero (Developer Observability SaaS — `--surface hero`)

- **Before (Fails Logo Swap + 5 Slop Tells):**
  > **H1:** Elevate Your Engineering Velocity With AI-Powered Observability
  > **Subhead:** In today's complex cloud landscape, downtime isn't just an inconvenience—it's a revenue killer. Acme seamlessly empowers modern teams to monitor, debug, and optimize mission-critical applications with comprehensive, real-time insights, ensuring peak reliability at scale.
  > **CTA:** Get Started Today | Request a Demo

- **After (Mechanism-Anchored, Specific, Dual-Door CTA):**
  > **H1:** Catch production regressions in the exact commit that shipped them
  > **Subhead:** Connect GitHub and OpenTelemetry in 4 minutes. Acme links live p99 latency spikes, stack traces, and failing SQL queries directly to the pull request before customers file a ticket.
  > **CTA:** Connect GitHub (Free up to 500K spans/mo) | View Live Demo App *(no signup)*
  > **Proof strip:** Used in production by 1,400+ engineering teams · 14ms median ingest latency · SOC 2 Type II audited

- **Why:** Names the job in 10 words, specifies the exact mechanism (`GitHub` + `OpenTelemetry` → `p99`/`SQL` → `PR`), states setup time (`4 minutes`), uses a Call to Value + barrier-free sandbox, and writes `SOC 2 Type II audited` (never `certified`).

## 2. Feature Blurb — Capability Bridge (CI/CD Caching — `--surface copy`)

- **Before (Copula Avoidance + Zero-Trade-Off Cliché):**
  > **Subhead:** Unleash Blazing-Fast, Scalable Builds
  > Our innovative caching architecture serves as a cornerstone for agile teams. By leveraging intelligent orchestration, our platform streamlines CI pipelines, fostering seamless collaboration without compromising security.

- **After (Breaking Point → Primitive → Capability → Proof, Varied Cadence):**
  > **Subhead:** Stop re-running 18-minute CI builds for a one-line CSS change
  > Standard CI runners wipe local disk state after every job, so Yarn, Cargo, and Docker rebuild unchanged dependencies from scratch. Acme mounts a content-addressed remote cache inside your GitHub Actions runner with three lines of YAML. Median monorepo builds drop from 18 minutes to 2 minutes 40 seconds, and every artifact stays inside your AWS VPC.

## 3. Pricing Page FAQ (Usage-Based API — Killing Bill Shock — `--surface copy`)

- **Before (Dodges Fear + Pushes to Sales):**
  > **Q:** How does your flexible usage-based pricing scale?
  > **A:** Our transparent, scalable plans seamlessly adapt to your evolving needs, ensuring you only pay for what you use. Reach out to our sales team to explore customized options!

- **After (Names Anxiety + Operational Rules + Spend Cap):**
  > **Q:** What happens if a bug or traffic spike blows past my monthly quota?
  > **A:** We never silently run up a $10,000 surprise bill, and we never hard-kill production traffic without warning.
  > 1. You receive webhook and email alerts at 80% and 100% of your included 1M events/month.
  > 2. Overage bills at $0.40 per 100K additional events, or set a hard monthly cap in **Billing → Limits** (defaults to $200/mo on Pro).
  > 3. If a runaway retry loop caused an accidental spike, email `billing@example.com` within 14 days; we waive one loop spike per year, no negotiation required.

## 4. Technical Blog Intro (Postgres Indexing Post — `--surface blog`)

- **Before (50 Words of Throat-Clearing + 5 LLM Tells):**
  > Database performance is crucial for modern software applications. As data volumes grow exponentially, teams must delve into the intricate world of PostgreSQL indexing. It's not just about adding indexes—it's about crafting a holistic data strategy. In this comprehensive guide, we will explore how B-tree indexes work and best practices.

- **After (Drop Straight Into Anomaly + Concrete Receipts, Crisp Cadence):**
  > Adding an index to our 400-million-row checkout table slowed writes by 38%. Worse, the Postgres planner never touched the new index on reads.
  > One `EXPLAIN (ANALYZE, BUFFERS)` plan exposed why: our composite index led with a three-value boolean-like status column, so Postgres fell back to a sequential scan. Replacing it with a 12-line partial index cut p99 reads from 640ms to 11ms and shrank index disk footprint from 14.2 GB to 190 MB.

## 5. Radical-Fairness Comparison Section ("Acme vs. LegacyCorp" — `--surface copy`)

- **Before (Biased Hit Piece + Lanham Act Risk):**
  > Unlike LegacyCorp, which relies on clunky workflows and charges exorbitant hidden fees, Acme is a modern, intuitive platform with an unmatched feature set.

- **After (Credit Rival Moat First + Dated Public List Math):**
  > **Where LegacyCorp wins (pick them if this fits):** LegacyCorp ships native SAP ERP connectors and holds FedRAMP High authorization today. If your compliance team mandates FedRAMP High or bidirectional SAP sync this quarter, pick LegacyCorp; we do not offer either yet.
  >
  > **Where Acme wins (verified Nov 2026):** LegacyCorp bills $2.10/GB ingested on its public Standard tier with 30-day cold retention. Acme writes Parquet directly to your S3 bucket at $0.35/GB with zero retention markup. At 5 TB/month with 1-year retention, public list pricing comes to $10,500+/mo on LegacyCorp before retention add-ons versus $1,750/mo plus ~$115 AWS S3 storage on Acme.

## 6. UX Error & Destructive Dialog (State Honesty + Zero Jokes — `--surface ux`)

- **Before:** `"Oops! Error 400: Something went wrong. Please try again!"` / Modal: `"Are you sure?"` (`OK` / `Cancel`)
- **After:** `"Card declined by your bank. You haven't been charged. Try another card or check your billing ZIP code."` / Modal: `"Delete workspace production-api and its 14 snapshots? This cannot be undone."` (`Delete workspace` / `Keep workspace`)

## 7. Spoken-Word YouTube 0–30s Hook (`--surface script`)

- **Before (Greeting + Subscribe Beg + Participial Slop + Eye-Reading Syntax):**
  > "Hey everyone, welcome back! Today we're going to delve into a crucial topic: why cold brew tastes less acidic than drip coffee. It's not just about brew time; it's about understanding the intricate extraction mechanisms governing flavor compounds, ultimately empowering you to optimize your morning cup. Smash that subscribe button before we dive in!"

- **After (`[author-sourced brew test]` — Frame-1 Visual + Right-Branching Short Breath Units, Zero Em-Dash Clutter):**
  > **[0:00 VISUAL: pH meter dipping into cold brew vs hot drip side by side]**
  >
  > "People swear cold brew has way less acid than hot drip coffee. When we tested twelve roasts with a lab pH meter, the readings barely moved. Hot drip landed at 4.9. Cold brew landed at 5.1. So why does cold brew feel so much smoother on your stomach? Cold water leaves behind a whole family of bitter chlorogenic lactones. Here's what actually changes in the cup."

## 8. B2C E-Commerce PDP & Regulated Paid Ad (`--surface b2c` / `ad`)

- **Before (PDP Feature Fluff):** `"Elevate your wardrobe with our Premium Merino Hoodie. Ultra-soft, unmatched comfort, timeless style for discerning adventurers!"`
- **After (Sensory + Baymard Objection-Killing Microcopy):**
  > **Wear it for four flights straight. Wash it when you get home.**
  > Knit from 260 gsm fine-gauge (17.5-micron) merino wool — feels like brushed cotton against bare collarbones, with zero wool itch.
  > - **Cabin-to-street warmth:** Breathable in a 72°F terminal, warm under a rain shell at 45°F.
  > - **Zippered passport stash:** Hidden YKK zipper inside the kangaroo pouch holds a phone and passport flat.
  > **Fit & Care:** Athletic trim — size up over flannel. Model is 6'0", 178 lbs, Size L. Machine wash cold, dry flat. **Shipping & Returns:** Free US shipping (arrives 3–5 business days); free prepaid 60-day returns, even after washing.

- **Before (Non-Compliant Ad — Meta Personal Attributes + FDA Drug Claim):** `"Struggling with insomnia? SleepMax cures sleepless nights and clinically repairs your sleep cycle in 7 days!"`
- **After (`[verified customer quote — FTC Part 465 disclosure/substantiation required]` — Compliant First-Person UGC Hook):** `"Melatonin knocked me out and left me groggy until noon. I switched to 300mg magnesium glycinate with L-theanine in tart cherry tea. Warm spiced cherry, gentle on my stomach, backed by a 30-night empty-jar refund."`

## 9. Crisis Outage Notice (`--surface crisis`)

- **Before (Defensive Euphemisms + Token Waiver Trap):** `"Earlier today some customers experienced a temporary service anomaly due to an upstream configuration variance. We worked tirelessly around the clock and apologize for any inconvenience. Enjoy a $15 coffee code (redemption satisfies applicable SLA credits). We will reinforce staff procedures."`
- **After (4-Stage Non-Defensive Anatomy — Clean Prose, Zero Bold-Bullet Wall):**
  > **We failed you today, and we are sorry.** Between **09:14 and 11:42 UTC (2h 28m)** on Oct 14, our US-East-2 Billing API returned HTTP 500s, blocking invoice issuance for **1,840 of 14,200 tenants (13.0%)**.
  >
  > A 09:11 UTC schema migration missed a null check on legacy tax-ID fields. This was an internal defect, not a security breach, and zero data was lost. We initially misdiagnosed the spike as gateway throttling, which added 38 minutes to recovery before we rolled back at 11:42 UTC.
  >
  > We are still auditing 412 batch jobs queued between 09:14 and 09:22 UTC; every affected admin receives an itemized CSV by **18:00 UTC today**. Every affected tenant gets an automatic **15% credit** on November's invoice (3x contractual SLA credit), with no ticket required and no contractual rights waived. By Oct 24, CI will hard-block non-nullable migrations lacking a two-phase expand-and-contract test.

## 10. Minimal-Leverage `AGENTS.md` (`--surface docs`)

- **Before (`/init` Directory Dump + Bare Prohibitions):** 140-line directory tree + `"Write clean, modular code. If you modify handlers, you should probably update tests. You must not use Jest."`
- **After (Prescriptive Imperatives + CI Backstops + Local Docs Index):**
  > **Verified:** 2026-10-15 | **Commands:** `pnpm test` (Vitest) · `pnpm oas:check` (OpenAPI diff gate)
  > - Use `vitest` (`import { describe, expect, it } from 'vitest'`); omit Jest globals (enforced by ESLint).
  > - Write RFC 9457 `application/problem+json` errors with stable `code` + `retryable` boolean; branch on `code`, omitting `.detail.includes(...)` checks.
  > - Read linked local docs before coding rather than relying on pretraining: `docs/api/holds.md`, `docs/migrations/v4.md`.

## 11. Plain-Word Tier-3 Blog Summary → Narrative Body + Earned Ending (`--surface blog`)

- **Before (`0` lexical-slop words, yet reads like a dry docs summary with a link-dump ending):**
  > ## How Outlook breaks HTML emails
  > Outlook on Windows uses Microsoft Word's rendering engine, which causes layout issues for modern CSS. Teams need to handle several constraints carefully.
  > - **Padding on links.** Word ignores anchor padding, so buttons collapse.
  > - **Border radius.** Rounded corners fall back to square boxes without VML.
  > - **Flexbox and Grid.** Neither works in desktop Outlook; tables are required.
  > - **Dark mode inversion.** Clients invert colors unpredictably across versions.
  > ## Next steps
  > Read our [Outlook guide](https://example.com/docs/outlook), check the [compiler reference](https://example.com/docs/compiler), or [try the editor](https://example.com/demo).

- **After (Altitude Drop + Concrete Mechanism + Earned Ending, Zero Link-Dump):**
  > ## Why a two-line CSS button collapses in Outlook Windows
  > Open a modern button in classic Outlook for Windows and the clickable box vanishes, leaving blue text floating on white. Outlook 2019 still hands HTML rendering to Microsoft Word's 2007 layout engine, which silently strips `padding` from `<a>` tags and ignores `border-radius`.
  >
  > Our first fix wrapped every button in a single-cell `<table>` with `bgcolor`. That restored the rectangle, until a customer clicked 4 pixels inside the colored border and nothing happened — Word only makes the text string clickable unless you either pad the table cell with matching `border` rules or emit an explicit VML `<v:roundrect>` fallback:
  >
  > ```html
  > <!--[if mso]>
  > <v:roundrect href="https://example.com"
  >   style="height:44px;width:210px;" arcsize="10%" fillcolor="#111827">
  >   <center style="color:#ffffff;">Reset password</center>
  > </v:roundrect>
  > <![endif]-->
  > ```
  >
  > That fallback works everywhere except dark mode, where Outlook leaves the VML fill untouched while inverting the surrounding card to black — so our compiler now forces high-contrast border colors on every generated `v:roundrect`. The whole email toolchain exists because one desktop client still thinks every inbox is a Word document.

## 12. Type B Human-Voice Surgical Edit (`--surface blog`, With `Left Alone` Receipts)

- **Original (Real human voice + 1 factual hedge bug + 1 filler line):**
  > Look, I'm not saying queues are evil. We ran RabbitMQ for four years without losing a single order, and honestly half the teams ripping it out are chasing blog-post hype. That said, in today's fast-paced world, our retry dead-letter queue silently ate 100% of malformed webhooks whenever upstream sent an empty payload — it was basically a black hole.
- **Revised (Surgical Type B — preserves `"Look"`, `"honestly"`, `"black hole"`, fixes only real defects):**
  > Look, I'm not saying queues are evil. We ran RabbitMQ for four years without losing a single order, and honestly half the teams ripping it out are chasing blog-post hype. Our retry dead-letter queue still silently dropped every malformed webhook whenever upstream sent an empty payload (412 events in Q3) — it was basically a black hole.
- **Left alone (deliberately):** `"Look"`, `"honestly"`, `"black hole"`, conversational rhythm (real author voice, fails Leave-It-Alone test to sanitize). **Fixed:** deleted `"in today's fast-paced world"` (throat-clearing) and replaced unanchored `"100%"` with verified count (`412 events in Q3`).

## 13. Executive Decision Memo & SOW Scope Boundary (`--surface exec`)

- **Before (`McSlop` + Elastic SOW Trap):**
  > **Q4 Infrastructure Review:** We should modernize our data pipeline across three strategic pillars: Align, Accelerate, and Amplify. Alignment will be prioritized across teams. The vendor will provide connectors and migration support including but not limited to legacy data tasks on an as-needed basis.
- **After (Decision Header + Steelmanned Do-Nothing + Kill Trigger + Explicit Out-of-Scope):**
  > **Decision (Type 1, Decider: VP Eng Maya Lin, Deadline: Nov 15 contract notice):** Migrate nightly warehouse syncs from Vendor X ($184K/yr) to self-hosted Airbyte + DuckDB ($42K/yr infra + 0.5 FTE), stopping our Q4 BI dashboard redesign to fund engineering time.
  > **Do Nothing baseline:** Renewing Vendor X preserves zero migration risk and keeps 2 engineers on customer-facing work, at $142K higher Year-1 spend. **Kill trigger:** Abort cutover if parallel-run row parity misses 99.99% across 14 consecutive nights by Jan 10.
  > **SOW Out-of-Scope:** Custom SAP ECC extractors, pre-2023 archive cleansing, and post-cutover analyst retraining require a signed Change Order before work begins.

## 14. Academic Abstract Calibration (`--surface academic` — Preserving Hedges & Citations)

- **Before (Over-Claiming + Dropped Citation):**
  > Our method proves that sparse attention eliminates long-context degradation and outperforms every baseline by 40%.
- **After (Calibrated Verb + Baseline + Exact CI + Preserved Citations):**
  > Across three 64K-token retrieval benchmarks, our block-sparse attention mechanism improves exact-match accuracy by 4.2 points (95% CI: 3.1–5.3) over Ring Attention (Liu et al., 2024) while reducing KV-cache memory by 38%. These findings suggest that local-plus-landmark sparsity narrows long-context recall loss without full quadratic attention, though accuracy still degrades on multi-hop reasoning tasks beyond 96K tokens.

## 15. Register Preservation & Anti-Slop `Keep` Counter-Examples

Do **not** "fix" legitimate human craft into clipped slogans:
- **Keep (Factual contrast, NOT negative parallelism):** `"We didn't lose the backups. We lost the encryption keys."`
- **Keep (Evidence-tied scholarly hedge, NOT weasel wording):** `"These results suggest that batch normalization stabilizes gradients under lr > 1e-2 (Table 3, p < 0.01), though convergence degrades on sequence lengths above 8,192 tokens."`
- **Keep (Deliberate memoir perception shift):** `"I realized only after the outage cleared that our runbook assumed the primary DNS resolver was still reachable."`
- **Keep (Literal technical sense & systems role):** `"We report Huber-White robust standard errors clustered at the clinic level."` / `"PgBouncer acts as a transaction-level connection pooler."`
- **Keep (Audio verbal signposting in spoken scripts/podcasts):** `"There are three causes behind that latency cliff. First..."`
