# Editorial, copy, and SEO guide

Mailquilt's public writing (marketing pages, docs, comparison pages, changelogs, blog posts, and `README.md`) follows the same craft bar as its code and UI (`docs/agents/design.md`). Clean but generic AI prose erodes trust among technical buyers and flatlines in zero-click search. This page defines the workflow, skill order, anti-slop forensics, legal gates, and refresh cadence for all public copy in `apps/docs` and `README.md`.

Product facts, voice samples, pricing numbers, and audience context live in `.agents/product-marketing.md`. Voice-of-Customer (VoC) research rules and switch-interview prompts live in `.agents/voc-ledger.md`. Read both before drafting or editing public copy.

## Rule precedence

When guidelines disagree, resolve conflicts in this order:

1. **Mailquilt docs** (`docs/agents/editorial.md`, `.agents/product-marketing.md`, `docs/agents/design-decisions.md`, `docs/product.md`, `apps/docs/src/facts.ts`) always win.
2. **Domain skills** (`content-strategy`, `copywriting`, `copy-editing`, `cro`, `seo-audit`, `ai-seo`, `docs-seo`, `schema`) set topic selection, page structure, conversion logic, editing passes, metadata, and extractability.
3. **Final scrub** (`unslop` and `.agents/skills/copywriting/references/ai-tells.md`) removes machine-written patterns before shipping.

## Skill chain by content type

Follow the matching chain in order. Do not skip the pre-draft brief, evidence packet, or final editorial passes.

| Content type | Required inputs before drafting | Ordered skill chain | Automated checks |
| --- | --- | --- | --- |
| **Marketing, landing & pricing pages** (`apps/docs/pages/*.astro`) | 5-line **Single-Page Job Map**, target buyer, one primary CTA, verified facts from `.agents/product-marketing.md` and `apps/docs/src/facts.ts`. Write copy before styling layout. | `copywriting` -> `cro` + `ai-seo` + `schema` -> `copy-editing` -> `unslop` -> `frontend-design` (preserving Mailquilt's Post Office visual grammar) | `bun run check`, `bun run --filter docs test`, `docs check-types`, `docs build`, `docs doctor` |
| **Blog posts & technical research** (`/blog/*`) | Mandatory **Raw Evidence Packet** + **Single-Page Job Map** (below). Never draft a post from a bare title or keyword alone. | `content-strategy` (topic/cluster selection) -> `copywriting` (Situation B: real voice and facts present) -> `seo-audit` (`on-page-and-content.md`, `title-tags.md`, `ai-writing-detection.md`) + `ai-seo` -> `copy-editing` -> `unslop` | Same docs checks + fresh independent Pass 2 critic |
| **Comparison & migration pages** (`/compare/*`, `/docs/migrating/*`) | Live-verified facts, per-tool `checkedDate`, dated pricing for the other product, plus exact Mailquilt shipped vs. planned status. | `copywriting` -> `ai-seo` + `docs-seo` -> `copy-editing` -> `unslop` | `compare/data.test.ts` + `geo-docs-parity.test.ts` + full docs checks |
| **Technical docs & API guides** (`/docs/*`, `README.md`) | Verified routes, scopes, error tags, and env vars from `@repo/contract`, `@repo/domain`, and `packages/runtime-node`, structured by Diátaxis (Tutorial, How-to, Reference, Explanation). | `docs-seo` -> `unslop` | `docs-parity.test.ts` + `openapi.test.ts` + full docs checks |
| **Free interactive utilities** (`/tools/*`, `/templates`) | Real domain logic (`@repo/domain`, `@mailquilt/templates`, or DNS checks), zero email wall, rate limits on server endpoints. | `copywriting` + `docs/agents/design.md` -> `unslop` | Full docs checks + responsive light/dark visual check |

## Pre-draft brief: Single-Page Job Map & Raw Evidence Packet

### 5-line Single-Page Job Map (all marketing, comparison & flagship blog pages)

Write these five lines before drafting sentence one:

1. **Reader & upstream source:** Exact persona (champion, evaluator, or approver) and the query, link, or post they clicked (locks in Message Match).
2. **Awareness & sophistication:** Reader Awareness (1 Unaware -> 5 Most-Aware) and incumbent workaround. Email marketing sits at **Schwartz Sophistication Level 4–5**, so lead with Mailquilt's concrete **mechanism + outcome** rather than abstract category benefits.
3. **Three required beliefs:** The exact shifts needed before the reader acts (for example, handles our volume/stack, won't damage deliverability during migration, bill stays predictable).
4. **Top three blocking objections:** Pulled from real VoC evidence (`.agents/voc-ledger.md`), each paired with a non-copy proof artifact on the page.
5. **Trust-matched next action:** One clear primary CTA (plus at most one secondary door, such as live sandbox or docs) stating plainly what loads on the next screen.

### Mandatory Raw Evidence Packet (blogs and articles)

Never draft a blog post from a keyword alone (for example, "write an article about email deliverability"). Every post starts with an evidence packet pulled directly from verified repo code, benchmarks, or live telemetry:

1. **Concrete thesis:** One falsifiable claim or engineering lesson in plain words.
2. **At least two first-party artifacts:** Real Mailquilt code/SQL/ADR references, reproducible benchmark tables (with hardware, OS, sample size, and command), or real dashboard screenshots that an LLM cannot synthesize from search results.
3. **Explicit constraints & trade-offs:** At least one concrete limitation (`"Don't use this pattern if..."` or what was traded away).
4. **Named author attribution:** Real author name and role.

If the packet lacks real data or proof for a claim, stop and flag `[NEED: ...]` rather than filling the gap with generic advice.

## Structural craft, tone zones, and anti-slop forensics

### Writing & structural standards

- **Clarity is the floor, not the bar (Fletch 4-Point Gate):** Buyers frequently understand what a B2B page says and still leave indifferent. Every commercial landing page and hero must lock four elements before polish: (1) **one concrete buyer** (or primary beachhead + explicit secondary doors), (2) **one recognizable stand-up problem**, (3) **one named status-quo enemy** (attacking the broken model, such as per-subscriber rent or split suppression lists, never trash-talking rival brand names in hero copy), and (4) **mechanism before outcome**.
- **Customer as grammatical subject:** Frame headlines and value bullets around what the reader does or gets (`"Keep one client's bounce spike from pausing another"`), not self-referential product labels (`"Mailquilt is an isolated multi-tenant platform"`). The single exception is the declarative Entity Summary sentence required on `/about`, `/docs`, `README.md`, and third-party directory profiles.
- **Mandatory Anti-ICP & disqualification copy (Self-Serve Regret Prevention):** Self-serve software buyers suffer higher post-purchase regret when poor fits aren't filtered upfront. Commercial landing pages (`/`, `/pricing`, `/agencies`) and comparison pages must state plainly **who should not choose Mailquilt today** (and point them honestly to a better-fit alternative or the roadmap milestone).
- **Quiet Utility for technical, developer & UK/DACH buyers:** Never use Silicon Valley "Old Game / New Game / Promised Land" hype arcs, withheld proof, or unverified superlatives (`"world's #1"`, `"revolutionary"`, `"blazing fast"`). Lead with architecture, real product screenshots, live code/APIs, TCO math, legal certainty (`DPA`, `subprocessors`, `OWASP ASVS L2`), and honest trade-offs.
- **Canonical Entity Summary in the opening 100 words:** To avoid AI "ghost citations" (linking a page without attributing the brand) and mid-context recall drop, include Mailquilt's brand name, category, target buyer, and core mechanism inside the opening 100 words of core pages using the surface-matched summary from `.agents/product-marketing.md` (Cloud-first summary on `/` and commercial pages; open-source + Cloud summary on `/about`, `/docs`, `README.md`, and external directory profiles).
- **Cut throat-clearing intros:** Open on a concrete failure, measurement, or thesis. For search-intent pages (guides, comparisons, pricing), deliver the direct verdict or command inside the first 40–60 words; reserve narrative arcs for engineering deep dives, postmortems, and POV essays.
- **Atomic answer blocks:** Under question-answering H2/H3 headers, open with a standalone 40–80 word paragraph pairing a direct answer with an attributed metric or mechanism so both F-pattern human scanners and AI retrieval engines extract it cleanly. Never mechanically stuff statistics or rewrite crisp body prose purely for "GEO" (C-SEO Bench 2025–2026 found mechanical stats-stuffing lowered rankings in 19 of 24 setups); rely on query-aligned titles/H1/H2s, semantic HTML tables, and original first-party research instead.
- **Link clarity (WCAG 2.2 SC 2.4.4):** Write descriptive standalone link labels (`pricing page`, `self-hosting guide`, `migration guides`). Never use `"click here"`, `"read more"`, `"here"`, or raw URL paths (`/pricing`, `/self-host`) as visible anchor text.
- **Inclusive & global phrasing:** Avoid condescending difficulty words (`simply`, `just`, `easily`, `effortlessly`), opaque idioms, and unrequested filler qualifiers (`very`, `really`, `quite`).
- **Five Tone Red Zones (zero humor):** Keep prose strictly calm, literal, and blame-free in (1) billing, invoices, and payment failures, (2) security and privacy disclosures, (3) outages and postmortems, (4) destructive actions and deletion dialogs, and (5) legal terms, pricing ceilings, and compliance docs.

### Pass 1: Empirical anti-slop forensics (self-check)

Lexical blacklists age quickly while structural LLM habits persist. Audit **both** word choice and prose architecture (and **never** police drafts with automated AI detectors, which misclassify non-native English writers at high rates):

- **Zero banned structural patterns:** No contrast reveals ("It's not X, it's Y", "Not just X, but Y"), no negation lists ("No setup, no bloat, no lock-in"), no trailing `-ing` significance-puffing clauses ("..., ensuring...", "..., highlighting...", "..., keeping..."), no rhetorical self-answered questions ("The result? ..."), and no colon reveals ("The best part: ...").
- **Sentence rhythm & contractions:** Vary sentence length deliberately (follow a dense architectural sentence with a blunt 5–8 word verdict instead of uniform 25-word sentences). Use natural contractions (`doesn't`, `won't`, `it's`) in blog posts and marketing copy so editorial prose matches Mailquilt's human voice instead of stiff uncontracted LLM register.
- **Asymmetric subsection depth & proper-noun density:** Give the decisive technical argument the depth it earns and minor notes two lines (avoid uniform 200-word H2 blocks). Every 300-word block should carry concrete proper nouns—exact version numbers, SQL constructs, RFC/ADR numbers, endpoints, or measured values.
- **Punctuation restraint:** Avoid em dashes in headlines, subheads, CTAs, comparison copy, and short UI labels; use commas, colons, or periods first.
- **Plain vocabulary & active verbs:** Replace AI tells (`delve`, `robust`, `seamless`, `pivotal`, `crucial`, `leverage`, `landscape`, `streamline`, `foster`, `underscore`, `boasts`), copula avoidance (`serves as`, `stands as`, `acts as`), and abstract metaphor nouns (`flywheel`, `paradigm`, `north star`, `substrate`, `wedge`, `vector`, `scaffolding`) with plain concrete verbs and nouns. De-nominalize (`conduct an assessment of` -> `assess`).
- **No competitor-chasing framing & no zero-trade-off promises:** Write from Mailquilt's own mechanisms and user outcomes. Comparison pages state verified facts neutrally, link to the rival's public pricing page, invite PR corrections on GitHub, and include an honest "Choose [other tool] if" section.
- **Three-question gate on every claim:**
  1. Can the reader picture it?
  2. Can it be proven true or false?
  3. Could another product paste this exact sentence unchanged (Logo Swap Test)? If yes, rewrite from Mailquilt's mechanism or delete it.

### Pass 2: 6-Pass Editing Pipeline & Fresh Independent Critic

Separate writing from editing. For new landing pages, pricing rewrites, flagship blog posts, and comparison batches, run six discrete checks (with a fresh-context independent reviewer handling the adversarial critique):

1. **Structural & Job-Map edit:** Verify the Single-Page Job Map, cut throat-clearing openings, and remove any section failing the "So What?" check.
2. **Technical proof & fact-check gate:** Verify every command, endpoint, schema field, metric, and external URL against live code and source pages.
3. **Voice, clarity & actor-verb sweep:** Restore concrete subjects and active verbs; cut 15–25% of redundant words.
4. **Anti-slop forensic critic (Ptacek's Two Rules):** Instruct any LLM reviewer to (a) ban praise and output _located flaws only_, and (b) **never paste a model-suggested phrase verbatim**—rewrite every flagged line in Mailquilt's own words.
5. **Legal, claims & compliance check (below).**
6. **Read-aloud & skimmability check:** Scan H1, H2s, visuals, tables, and CTAs across desktop and phone to confirm a scanner gets the full argument in 20 seconds.

**Blocking 1–5 Pre-Publish Rubric:** Score every flagship draft on (1) Job-Map Fit & Named Enemy, (2) First-Party Proof & Real UI/Code Evidence, (3) Technical Accuracy, (4) Anti-Slop, Interest & Doubt Handling (Wynter 5 layers: _Clarity, Relevance, Value, Differentiation, Doubt_), and (5) Legal/Claims Safety (plus Anti-ICP Honesty on commercial and comparison pages). Any score under `4` blocks merge.

## Legal, claims & compliance safety gate

- **Substantiation (FTC Act § 5):** Every objective performance or cost claim (`114× faster`, `$149 vs ≈ €1,000`) requires a reproducible benchmark command, dated public vendor pricing, or verifiable calculation before publication.
- **Testimonials & reviews (FTC 16 CFR Part 255 & Part 465):** Never fabricate, synthesize, or AI-generate testimonials, logos, or review quotes. Any future customer performance claim must reflect typical results or state exact context beside the claim.
- **Comparative accuracy (Lanham Act § 43(a)):** Competitor comparisons must cite dated public sources (`checkedDate` + `sourceUrl`), avoid unsubstantiated disparagement, and invite factual corrections via GitHub PR.
- **Compliance phrasing:** Never write `"SOC 2 certified"` (use `"SOC 2 Type II audited/attested"` once completed; until Phase 4, state explicitly that formal SOC 2 / ISO 27001 audits are planned and not claimed today). Never write `"HIPAA certified"` (use `"supports HIPAA compliance with a signed BAA"` when applicable).

## Search, AI-discovery, refresh & distribution discipline

- **Barbell publishing cadence:** Keep chronological release notes indexed on `/changelog`, and pair them with 1–2 standalone, version-free flagship posts per month (original data studies, architecture deep dives, deep tutorials, POV essays, or measured Pain Point SEO guides) that pass the "strip the logo" bar.
- **Zero-click distribution spin-out:** Never publish a flagship post and drop a bare link. Re-adapt each flagship evidence spine natively into: (1) a flat-titled Hacker News / Lobsters submission (stay live in comments), (2) 3–5 linkless X/LinkedIn posts isolating one chart, SQL snippet, or before/after takeaway, (3) a standalone 250–400 word newsletter dispatch, and (4) a 3-minute live UI/CLI clip where helpful.
- **No scaled content abuse & no self-ranked "Top 10" listicles:** Never bulk-generate thin programmatic pages that swap a noun into a static template (Google Quality Rater Guidelines 4.6.5/4.6.6). Focus on owned official pages, interactive utilities, honest 1-to-1 comparisons, and original first-party research.
- **No fake freshness:** Only update visible "Last updated" dates, per-tool `checkedDate`, and per-page `dateModified` after substantive content changes, never for cosmetic typos, link-text cleanups, or template rebuilds.
- **Dual SEO + AI Entity refresh & consensus loop:** Review key pages monthly against six triggers—(1) organic traffic drop `>20%` over 90 days, (2) primary rank drop `>5` positions, (3) CTR drop with flat impressions, (4) AI Entity presence or classification-accuracy drop (evaluated quarterly via a **60–100 multi-run prompt battery** across ChatGPT, Claude, Perplexity, and Google AI Mode; never rely on single-prompt rank checks, which are statistically random), (5) conversion drop under steady traffic, or (6) zero new referring domains or off-site brand mentions in `6+` months—and route each flagged URL to **Refresh**, **Consolidate (301)**, or **Prune**. Run quarterly micro-refreshes across `/pricing` and all `/compare/*` pages.
- **Off-site entity consensus over `/llms.txt` theater:** Keep `blume.config.ts` (`llms.txt`) clean and accurate as low-effort parity hygiene, not a primary growth lever. Prioritize diversified non-owned brand consensus that drives AI citations and buyer trust: synchronized third-party profiles (G2, TrustRadius, Capterra, AlternativeTo, European Alternatives, GitHub, PaaS catalogs), verified customer reviews naming the replaced tool and concrete outcome, YouTube walkthroughs, and original primary research studies.
- **Pre-publish validation over underpowered A/B tests:** Below `~500` monthly signups/conversions on a marketing page, do not run split tests; validate messaging with 5-second comprehension tests (`n = 15–20`, pass if `>= 80%` identify category and buyer), Cloze comprehension tests (`>= 60%`), and non-customer Verified-ICP message tests (`n = 15` per stakeholder role, probing _Clarity, Relevance, Value, Differentiation, Doubt_—read open-text Doubt responses before scores), and track hosted dark-traffic acquisition via `selfReportedSource`.
- **Staged page rollouts:** Publish new commercial or comparison pages in batches of 10–20 max, submit via IndexNow / sitemaps, and verify indexation health (`>80%` indexed cleanly in Google Search Console and Bing Webmaster Tools) before expanding.
- **Cross-surface fact & vocabulary parity:** Whenever pricing, plan limits, supported providers, OpenAPI counts, canonical Entity Summary, or shipped release milestones change, update `.agents/product-marketing.md`, `GLOSSARY.md`, `apps/docs/src/facts.ts`, `apps/docs/src/schema.ts`, `apps/docs/blume.config.ts`, `apps/docs/public/*.md`, `apps/docs/docs/index.mdx`, `apps/docs/docs/quickstart.mdx`, `README.md`, and affected comparison docs in the same PR so `bun run --filter docs test` stays green and internal/AI-facing value propositions never drift.
- **Blind spots receipt:** In every marketing, SEO, or docs PR summary, list what was verified (tests, build, `blume doctor`, forensic anti-slop pass, live visual inspection) and what was not verified (for example, live Search Console indexation, CDN bot-access probes, or unrendered pages).
