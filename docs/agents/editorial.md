# Editorial, copy, docs, and SEO guide

Mailquilt's public writing (marketing pages, docs, comparison pages, free tools, changelogs, blog posts, `README.md`, and user-facing UI/email microcopy) follows the same craft bar as its code and UI (`docs/agents/design.md`). Clean but generic AI prose erodes trust among technical buyers and flatlines in zero-click search. This page is the operational playbook for every agent and human writing or reviewing Mailquilt copy.

Product facts, positioning, voice samples, pricing numbers, and audience context live in `.agents/product-marketing.md`. Voice-of-Customer (VoC) rules, switch-interview prompts, and verified buyer quotes live in `.agents/voc-ledger.md`. Product terminology lives in `GLOSSARY.md`. Read all three before drafting or editing public copy.

## Rule precedence

When guidelines disagree, resolve conflicts in this order:

1. **Mailquilt docs** (`docs/agents/editorial.md`, `.agents/product-marketing.md`, `.agents/voc-ledger.md`, `docs/agents/design-decisions.md`, `docs/product.md`, `GLOSSARY.md`, `apps/docs/src/facts.ts`) always win.
2. **`writing-receipts` skill** — surface playbooks, register-aware anti-AI-slop craft, Cold Reader checks, and deterministic verification (`writing.py scan`, `writing.py fidelity` on edits/rewrites, and `writing.py drift` on code-linked docs).
3. **`seo-receipts` skill** — technical SEO, local repo/build scans (`seo.py repo`), robots/canonical/hreflang/JSON-LD verification, AI-search raw-HTML extractability, and before/after `seo.py diff`.

## Workflow by content type

Follow the matching passes in order. Do not skip the pre-draft brief, evidence packet, deterministic skill checks, or final editorial passes.

| Content type | Required inputs before drafting | Skill & editorial workflow | Automated checks |
| --- | --- | --- | --- |
| **Marketing, landing & pricing pages** (`apps/docs/pages/*.astro`) | 5-line **Single-Page Job Map**, target buyer, one primary CTA, verified facts from `.agents/product-marketing.md` and `apps/docs/src/facts.ts`. Write copy before styling layout. | Surfaces 1–3 + `writing-receipts` (`--surface hero`/`copy`, `scan` + `fidelity`) -> `seo-receipts` (`repo` / `schema.ts` parity) -> `frontend-receipts` (preserving Mailquilt's Post Office visual grammar) | `bun run check`, `bun run --filter docs test` (incl. `copy-guardrails.test.ts`), `docs check-types`, `docs build`, `docs doctor` |
| **Blog posts & technical research** (`/blog/*`) | Mandatory **Raw Evidence Packet** + **Single-Page Job Map** (below). Never draft a post from a bare title or keyword alone. | Blog Archetype Matrix + `writing-receipts` (`--surface blog`, `scan` + `fidelity` + Cold Reader) -> `seo-receipts` (`repo` / metadata & extractability) | Same docs checks (`posts.test.ts` + `copy-guardrails.test.ts`) + fresh independent Pass 2 critic |
| **Comparison & migration pages** (`/compare/*`, `/docs/migrating/*`) | Live-verified facts from external vendor docs, per-tool `checkedDate`, dated pricing for the other product, plus exact Mailquilt shipped vs. planned status. | Surface 4 + Rival Engineer live verification + `writing-receipts` (`--surface copy`, `scan` + `fidelity`) -> `seo-receipts` (`repo` / `fetch`) | `compare/data.test.ts` + `copy-guardrails.test.ts` + `geo-docs-parity.test.ts` + full docs checks |
| **Technical docs & API guides** (`/docs/*`, `README.md`) | Verified routes, scopes, error tags, and env vars from `@repo/contract`, `@repo/domain`, and `packages/runtime-node`, structured by Diátaxis (Tutorial, How-to, Reference, Explanation). | Surface 5 docs rules + `writing-receipts` (`--surface docs`, `scan` + `drift`) -> `seo-receipts` (`repo` for canonicals/indexability) | `docs-parity.test.ts` + `copy-guardrails.test.ts` + `openapi.test.ts` + full docs checks |
| **Free interactive utilities** (`/tools/*`, `/templates`) | Real domain logic (`@repo/domain`, `@mailquilt/templates`, or DNS checks), zero email wall, transparent formulas, rate limits on server endpoints. | Surface 1–2 copy + `writing-receipts` (`--surface copy`, `scan`) + `docs/agents/design.md` + `frontend-receipts` (`lint` + `verify`) | Full docs checks + responsive light/dark visual check |
| **Dashboard UI microcopy & lifecycle emails** (`apps/dashboard`, `packages/core`) | Screen job, exact system state (empty, loading, error, destructive), `GLOSSARY.md` nouns, and Tone Red Zone check (below). | `docs/agents/design.md` + Surface 5 rules + `writing-receipts` (`--surface ux`/`email`, `scan`) | `bun run verify:pr` + design review |

## Pre-draft brief: Job Map, Awareness Matrix & Evidence Packet

### 5-line Single-Page Job Map (marketing, comparison & flagship blog pages)

Write these five lines before drafting sentence one:

1. **Reader & upstream source:** Exact persona (champion, evaluator, or approver) and the query, link, or post they clicked (locks in Message Match).
2. **Awareness & sophistication:** Reader Awareness (1 Unaware -> 5 Most-Aware) and incumbent workaround, calibrated with the matrix below.
3. **Three required beliefs:** The exact mental shifts needed before the reader acts (for example, handles our volume/stack, won't damage deliverability during migration, bill stays predictable).
4. **Top three blocking objections:** Pulled from real VoC evidence (`.agents/voc-ledger.md`, tagged by Bob Moesta's _Push / Pull / Anxiety / Habit_ and Momoko Price's _Motivation / Value / Anxiety_), each paired with a non-copy proof artifact on the page.
5. **Trust-matched next action:** One clear primary CTA (plus at most one secondary door, such as live sandbox or docs) stating plainly what loads on the next screen.

### Awareness × Market Sophistication calibration (Schwartz)

| Axis level | Buyer or market state | How copy must shift | Best Mailquilt surface |
| --- | --- | --- | --- |
| **Awareness 1: Unaware** | Feels symptoms, hasn't named the cause | Open on a failure log, measurement, or story; keep Mailquilt offstage until late | Original data studies, postmortems, POV essays |
| **Awareness 2: Problem-Aware** | Names the pain; unsure what fixes exist | Mirror the pain in exact VoC wording, then introduce the mechanism category | Pain-point guides, deep technical tutorials |
| **Awareness 3: Solution-Aware** | Knows the category; weighing architectures | Lead with Mailquilt's concrete **mechanism + outcome** and why status-quo stacks break | Homepage, product pages, buyer's guides |
| **Awareness 4: Product-Aware** | Knows Mailquilt; holding specific doubts | Answer objections out loud with side-by-side diffs, live code/UI, and migration clarity | `/compare/*`, case studies, `/pricing` FAQs, `/security` |
| **Awareness 5: Most-Aware** | Ready to act; needs exact terms and low friction | Drop storytelling; show exact limits, trial terms, and an unambiguous action button | Pricing cards, signup screens, quickstart |
| **Sophistication 3–4 (Mailquilt's market)** | Claims ignored (L3) or mechanisms copied (L4) | **Lead with the mechanism, prove it live** (interactive calculator, sandbox, SQL/OpenAPI receipts, reproducible benchmarks) | Interactive tools, architecture deep dives, dated receipts |
| **Sophistication 5** | Exhausted commodity where every feature is claimed | Differentiate through engineering taste, craft, candor, and verifiable public standards | Public handbook/docs, opinionated essays, builder changelogs |

### Mandatory Raw Evidence Packet (blogs and technical articles)

Never draft a blog post from a bare title or keyword (for example, "write an article about email deliverability"). Every post starts with an evidence packet pulled from verified repo code, benchmarks, or live telemetry:

1. **Concrete thesis:** One falsifiable claim or engineering lesson in plain words.
2. **At least two first-party artifacts:** Real Mailquilt code/SQL/ADR references, reproducible benchmark tables (with hardware, OS, sample size `n`, date window, p95/p99, and command), tested scripts/configs verified on current versions, or real dashboard screenshots that an LLM cannot synthesize from search results.
3. **Explicit constraints & trade-offs:** At least two concrete limitations (`"Don't use this pattern if..."` or what was traded away), reviewed without PR dilution.
4. **Named author attribution:** Real author name and role.

If the packet lacks real data or proof for a claim, stop and flag `[NEED: ...]` rather than letting prose smooth over the gap.

## Surface-by-surface copy playbook

Apply the specific anatomy and fast diagnostic test for the surface you are editing.

### 1. Homepage & hero sections

- **Synchronize four above-the-fold elements:** (1) optional category eyebrow, (2) crisp **6–12 word H1** anchored in category + wedge or mechanism + outcome (clarity always beats cleverness), (3) **short hero `<p class="lede">` (`<= 35` words, enforced by test)** naming concrete actions and mechanisms, and (4) real product visual or live sandbox + dual-door CTA + immediate verifiable proof.
- **Never stuff the 100-word Entity Summary into `<p class="lede">`.** Spread Mailquilt's Canonical Entity Summary naturally across `kicker + H1 + crisp 2-line lede + first section`.
- **Write for the Champion first:** Address the builder, marketer, or agency lead who feels the daily pain—not a distant executive slogan.
- **Fast diagnostic test — Logo Swap Test:** Put your H1 and lede under three competitors' logos. If a peer can't identify Mailquilt, rewrite from Mailquilt's real mechanism.

### 2. Product, feature & solution pages

- **Use the 4-step Capability Bridge:** (1) **Current breaking point** (the exact workaround that fails today) -> (2) **Technical machinery** (exact primitive: live DKIM/DMARC gate, `2.0%` bounce circuit-breaker, `OFFSET 0` fence, OAuth 2.1 CIMD MCP) -> (3) **User capability** (what the reader can now do) -> (4) **Verified outcome + artifact** (real UI screenshot, runnable code, or reproducible measurement).
- **Fast diagnostic test — So What? + Prove It Sweep:** On every H2 and subhead, ask _"Why does a busy evaluator care?"_ and _"Which adjacent non-copy artifact proves this?"_ Cut or tighten any claim standing without proof.

### 3. Pricing & packaging pages

- **Legible value metric + visible entry anchor + spend-cap safety:** Name the exact billing unit (emails sent, never subscribers), show concrete starting prices, disclose third-party relay rates accurately (`Amazon SES à-la-carte $0.10/1k; SES Essentials $0.16/1k`), and answer bill-shock anxiety directly (`80%/100%` alerts, zero unconfirmed auto-overages, `10%` soft buffer for transactional/automations while new campaigns pause at 100%).
- **Restrained plan cards & forwardable procurement proof:** Keep tier cards crisp (`<= 8` lines; open higher tiers with `"Everything in [Previous], plus…"`), push full comparison grids below the cards, and link directly to `/security`, `/docs/legal/dpa`, `/docs/legal/subprocessors`, and `/docs/guides/cloud-billing-and-plans`.
- **Bot-readable canonical pricing truth:** Client-side JS sliders can hide text from crawlers. Keep static server-rendered pricing copy in `pricing.astro`, `public/pricing.md`, and `docs/guides/cloud-billing-and-plans.mdx` synchronized.
- **Fast diagnostic tests:** **"For Whom" Merge Test** (two tiers sharing the same target-buyer line signal broken packaging) and **AI Pricing Baseline** (check whether AI assistants quote official docs rather than stale forums).

### 4. Comparison & migration pages (`/compare/*`)

- **Opening verdict (`heroLead <= 42` words, enforced by test):** Deliver the architectural split and apples-to-apples dollar/volume verdict in the first 40–60 words.
- **Compact parallel table:** Keep cells brief and scannable; avoid walls of green checks vs. red Xs or generic verbatim rows cloned across unrelated competitors.
- **Radical fairness & live verification:** Always include an honest `"Choose [Competitor] if"` section, stamp per-tool `checkedDate` + `sourceUrl`, and invite PR corrections to `apps/docs/src/compare/data.ts`. **Mandatory rule:** before adding or editing _any_ competitor feature or pricing claim, verify it directly against the competitor's live official documentation or pricing page—never write competitor rows from memory.
- **Fast diagnostic test — Rival Engineer Test:** Would a competitor's product engineer agree every factual claim about their product is accurate, and would a bad-fit buyer leave knowing not to sign up?

### 5. Docs, onboarding, UI microcopy, forms, CTAs & lifecycle emails

- **Technical docs (`/docs/*`, `README.md`):** Structure strictly by **Diátaxis** (Tutorials, How-to guides, Reference, Explanation). Strip all marketing spin from reference docs. Pair plain, short sentences with exact domain terminology (`Organization`, `Subscription`, `Suppression`, `Provider Connection` per `GLOSSARY.md`)—never dumb down technical nouns for specialists.
- **Onboarding & empty states:** Never leave an unexplained blank grid. State why it is empty, what appears here once active, and offer a direct next step (connect real data or start from a template/blueprint).
- **Error messages & destructive dialogs:** Write human-readable exact cause + reassurance + constructive recovery with zero user blame (keep passive voice deliberately when it avoids blaming the user). Preserve typed form input on error, validate inline after field exit, and match destructive button labels to the exact `GLOSSARY.md` object (`Delete organization`, never `"OK"` or `"Delete workspace"` in the dashboard). **Fast diagnostic test — Dead-End Audit & Screen-State Stress Walk:** before release, trigger every form error, inspect every empty state, and check mobile/dark-mode rendering on lifecycle emails to confirm stressed users can recover without opening docs.
- **Forms & CTAs vs. Calls to Value (CTVs):** Use persistent top labels (never placeholder-only labels), mark required vs. optional fields clearly, and add inline hints or examples on technical fields (`DKIM selector`, `return-path`, `SMTP port`). Use **Calls to Value** mid-funnel (`"Open live sandbox"`, `"Calculate my bill"`) and explicit `<= 3`-word action verbs at final commitment (`"Start 14-day trial"` on marketing, `"Create organization"` in the dashboard). Obey **NN/g's Link Promise**: clicking a link must land directly on the promised artifact (for example, `editor.mailquilt.com/playground` for a live sandbox, never a generic splash page). Never use confirmshaming or bait-and-switch CTAs.
- **Lifecycle & transactional emails:** Treat customer emails like peer-reviewed code. Send onboarding/founder notes from a named human address so replies work; send system/transactional alerts from a clear system sender with strict category separation (never disguise marketing blasts as `"Service updates"`).

### 6. Changelogs, release notes & launch storytelling

- **Builder-authored changelog cadence:** Spotlight 1–3 user-meaningful improvements with real screenshots or concrete metrics, then group smaller fixes cleanly by surface. Skip internal refactors unless they produced observable speed, cost, or reliability gains.
- **Eventized launch weeks:** Only run a multi-day launch week when every day has a release an uninvested engineer would share unprompted; otherwise run a single focused Launch Day rather than padding thin tweaks.
- **Hacker News / Show HN discipline:** Flat factual title, zero superlatives (`"fastest"`, `"best"`), introduce yourself -> 1-sentence what it does -> why the technical problem is hard -> architecture and trade-offs -> modest specific differences vs. existing tools -> transparent pricing and zero-signup access -> invite specific critique and stay live in comments. Never solicit upvotes.
- **Fast diagnostic test — "Strip the Logo" Test:** Would an unrelated engineer still find this post worth forwarding if Mailquilt's logo were removed?

## Software blog archetype matrix & structural craft

Every blog post must deliver **Information Gain**—proprietary measurements, tested code, architecture receipts, or a defensible technical POV that search summaries cannot average together.

| Blog archetype | Best funnel stage | Required first-party evidence | Ideal structure | AI-resistance (1–5) | Biggest trap |
| --- | --- | --- | --- | :-: | --- |
| **1. Original research, data studies & benchmarks** | Unaware -> Solution-Aware | Reproducible benchmark repo/script, exact hardware/OS, sample size `n`, dates, p95/p99, raw methodology | Headline finding in first 100w -> Visualized data -> Methodology & caveats -> Repo/source link -> Takeaways | **5 / 5** | Vanity benchmarks (`"10× faster!"`) with cherry-picked configs |
| **2. Deep technical tutorials & how-to guides** | Problem-Aware -> Product-Aware | Copy-pasteable code tested on current SDK/CLI versions, pinned deps, real failure edge cases, expected output | Prerequisites & end state -> Numbered imperative steps -> Production gotchas -> Verification step -> Docs next step | **4 / 5** | Untested happy-path code that breaks on real stacks |
| **3. Engineering postmortems & "How we built X"** | Unaware -> Product-Aware | Exact UTC timeline, real latency/5xx charts, actual failing code/SQL trace, root cause vs. trigger, systemic fixes (Google SRE blameless) | Plain hook/apology -> Impact summary -> System context -> Debugging dead ends & root cause -> Systemic fixes | **5 / 5** | Blaming individuals, vague PR speak (`"an issue occurred"`), or `"better training"` fixes |
| **4. Opinion / POV essays & category critiques** | Unaware -> Solution-Aware | Operational war stories, concrete counter-examples, real financial/engineering trade-offs naming broken orthodoxy | Sharp claim in paragraph 1 -> Evidence where orthodoxy breaks -> Steel-manned counterargument -> Concrete alternative | **4.5 / 5** | Hot-take clickbait without receipts, or cowardly `"it depends"` hedging |
| **5. Problem-led search / Pain Point SEO guides** | Problem-Aware -> Solution-Aware | High business potential, real UI/CLI workflows showing _did_ not _could_, attributed measurements, atomic Q&A | Direct 40–60w answer upfront -> Logical H2/H3 breakdown -> Product woven naturally into workflow -> Decision table | **2.5 / 5** | Chasing generic TOFU keywords absorbed by AI Overviews |
| **6. Customer case studies** | Product-Aware -> Most-Aware | Verified before->after baselines, real migration friction & trade-offs, named buyer quotes with written permission | Outcome headline -> Context -> Failing status quo -> Decision & real setup -> Verified outcomes + caveats | **4 / 5** | Manicured PR puffery with zero friction or invented percentages |
| **7. Comparison & migration guides** | Solution-Aware -> Product-Aware | Dated rival specs & public pricing, working migration runbooks, candid rival strengths, real switcher VoC | Bottom-line verdict -> Compact table -> Theme deep dives -> `"Who should pick them"` -> Migration steps | **3.5 / 5** | Stale pricing tables or rigged checkmark matrices |
| **8. Product launch & changelog storytelling** | Product-Aware -> Retention | Live UI visual, before->after workflow, builder's architecture notes, explicit plan availability & pricing | What shipped + why it matters in sentence 1 -> Visual/demo -> Under-the-hood mechanics -> Availability & setup | **4 / 5** | Burying the release under mission-statement navel-gazing |

### Structural craft for human scanners and AI retrieval

- **Cut throat-clearing intros (Gary Provost top-cut):** Delete sentences from the top of your draft until you hit one you cannot remove without collapsing the piece. Open on a concrete failure, measurement, or sharp thesis.
- **Match inverted pyramid vs. narrative arc to arrival intent:** For search-intent, pricing, comparison, and troubleshooting pages, use an **inverted pyramid**—deliver the direct verdict or command in the first 40–60 words. Reserve the **narrative arc** (tension -> dead ends -> discovery -> fix) for postmortems, engineering deep dives, case studies, and POV essays, while still telegraphing the payoff early.
- **Front-load the first two words & end on the stress position:** F-pattern scanners fixate on the first two words of every H2, H3, and bullet—lead with concrete nouns and verbs, never coy headers (`"Down the Rabbit Hole"`). End sentences and paragraphs on their strongest piece of evidence (Williams's stress position), not a weak wrap-up clause.
- **Atomic answer blocks (without GEO stats-stuffing):** Under question-answering H2/H3 headers, open with a standalone 40–80 word paragraph pairing a direct answer with an attributed metric or mechanism. Never mechanically stuff statistics into crisp prose purely for AI crawlers; rely on query-aligned titles/H1/H2s, semantic HTML tables, and original first-party proof.
- **Visual rhythm:** Keep paragraphs to 1–3 sentences (one core idea each) and break every 250–350 words of long-form prose with a functional artifact (architecture diagram, benchmark table, SQL/CLI snippet, or real UI screenshot).
- **Calibrated closing CTA:** Engineering postmortems and deep dives close lightly (repo/docs/RSS); high-intent Pain Point guides, comparisons, and case studies close with a workflow-matched trial, sandbox, or calculator CTA.

## Writing discipline, buying committees, accessibility & container fit

- **Clarity is the floor, not the bar (Fletch 4-Point Gate):** Every commercial landing page locks four elements before polish: (1) one concrete buyer (or primary beachhead + explicit secondary doors), (2) one recognizable stand-up problem, (3) one named status-quo enemy (attacking the broken model, such as per-subscriber rent or split suppression lists, never trash-talking rival brand names in hero copy), and (4) mechanism before outcome.
- **Customer as grammatical subject:** Frame headlines and value bullets around what the reader does or gets (`"Keep one client's bounce spike from pausing another"`), not self-referential product labels (`"Mailquilt is an isolated multi-tenant platform"`). The single exception is the declarative Entity Summary sentence on `/about`, `/docs`, `README.md`, and third-party directories.
- **Mandatory Anti-ICP & disqualification copy:** Commercial pages (`/`, `/pricing`, `/agencies`) and comparison pages must state plainly **who should not choose Mailquilt today** and point them honestly to a better-fit alternative or roadmap milestone.
- **Layered shared-story architecture for buying committees:** Narrowly split pages that pitch contradictory stories to different roles hurt internal consensus. Lead above the fold with concrete workflow and architecture for the Champion, anchor the middle in one unifying problem and verified business math the Champion can paste into executive Slack unchanged, and link bottom-of-page forwardable job-completion packets (`/security`, `/pricing`, `/docs/legal/dpa`, `/docs/guides/cloud-billing-and-plans`) for Finance, Security, and Legal.
- **Quiet Utility over hype:** Never use Silicon Valley "Old Game / New Game / Promised Land" arcs, withheld proof, fake urgency, or unverified superlatives (`"world's #1"`, `"revolutionary"`, `"blazing fast"`). Lead with architecture, real product visuals, live APIs, TCO math, legal clarity, and honest trade-offs.
- **Tight container discipline (shift-left lesson):** Never cram footnotes, parenthetical caveats, or 100-word Entity Summaries into narrow UI containers. Hero `<p class="lede">` stays `<= 35` words, comparison `heroLead` stays `<= 42` words, and thermal-receipt `.sub` lines stay `<= 45` chars (all enforced by `copy-guardrails.test.ts`). Put pricing caveats (`SES Essentials is $0.16/1k`) and roadmap qualifiers (`full EU storage cutover in v1.0.0`) in the footnote below the card or table, never jammed inside a narrow line.
- **Copy–Design–Product alignment:** Write copy before locking wireframes. Enforce Message Match and Design Match end-to-end from SERP/link -> hero -> signup -> first-run dashboard screen. Keep dedicated campaign/tool landing pages close to a 1:1 attention ratio.
- **Line-level editing mechanics (Williams, Orwell, Zinsser, Provost):** Put concrete characters in subjects and actions in verbs; de-nominalize (`conduct an assessment of` -> `assess`); cut weak qualifiers (`very`, `really`, `actually`, `quite`); prefer short concrete words (`use` over `utilize`/`leverage`, `start` over `commence`, `so` over `consequently`); vary sentence length deliberately; reserve passive voice strictly to emphasize the recipient or avoid blaming the user.
- **Accessibility, typography & global readability (WCAG 2.2):** Keep body prose at 50–75 CPL (`65ch–66ch` desktop, 30–50 CPL mobile, WCAG max 80 CPL), `>= 16px` body size, `>= 1.5` line-height, left-aligned, and WCAG AA contrast (`>= 4.5:1` normal / `>= 3:1` large). Write standalone descriptive link labels (`pricing page`, `self-hosting guide` — never `"click here"`, `"read more"`, `"learn more"`, `"here"`, or raw URL paths like `/pricing`; enforced by `copy-guardrails.test.ts`). Avoid color-only or layout-relative instructions (`"click the green button on the left"`), opaque idioms (`"ballpark"`, `"back burner"`), ableist metaphors (`"crazy"`, `"crippled"`, `"blind eye"`), condescending difficulty words (`simply`, `just`, `easily`, `effortlessly`), and ambiguous temporal connectors (`once`, `since` when causal).
- **Five Tone Red Zones (zero humor):** Keep prose strictly calm, literal, and blame-free in (1) billing, invoices, and payment failures, (2) security and privacy disclosures, (3) outages and postmortems, (4) destructive actions and deletion dialogs, and (5) legal terms, pricing ceilings, and compliance docs. Tie-breaker: _"If you're unsure, keep a straight face."_

## Anti-AI-slop forensics & AI-assisted operating model

### Safe AI uses vs. banned shortcuts

| Editorial stage | Safe AI use (protects voice & accuracy) | Banned shortcut (erodes voice & trust) |
| --- | --- | --- |
| **VoC & research synthesis** | Extracting structured objections/quotes per transcript using a strict rubric | Dumping raw transcripts into a generic chat and copying vague summaries into copy |
| **Outline stress-testing** | Adversarial critique of a thesis (_"Act as a skeptical Staff Engineer on HN; name the 5 weakest assumptions"_) | Generating outlines directly from target keywords (produces copycat headings) |
| **Drafting** | Drafting strictly from a verified Evidence Packet + Job Map in Mailquilt's voice | Drafting from a bare keyword, padding missing proof, or `"sound like Stripe"` polishing |
| **Copy-editing & QA** | **Ptacek's Two Rules:** (1) forbid praise, output _located flaws only_; (2) **never paste a model-suggested phrase verbatim**—rewrite flagged lines in Mailquilt's own words | Accepting smooth rewrites that flatten rhythm variance and inject LLM syntax |
| **Production & hygiene** | Formatting, link-target verification, terminology linting, mechanical guardrail tests | Fabricating testimonials, quotes, logos, or unverified competitor specs |

Never police human writers with automated AI detectors (peer-reviewed studies show `61.22%` false positives on non-native English writers). Audit factual provenance, specificity, and structural craft instead.

### Pass 1: Line-by-line anti-slop forensic checklist

One isolated word is harmless; **three or more tells clustering inside 200 words** immediately alerts technical readers.

- **A. Lexical & vocabulary:**
  - Flag clustered AI words (`delve`, `underscore`, `showcase`, `pivotal`, `crucial`, `intricate`, `meticulous`, `comprehensive`, `tapestry`, `realm`, `testament`, `vibrant`, `boasts`, `foster`, `navigate`, `landscape`, `leverage`, `unlock`, `streamline`, `seamlessly`, `robust`, `cutting-edge`, `game-changing`, `unleash`, `embark`) and abstract metaphor nouns (`flywheel`, `paradigm`, `north star`, `substrate`, `wedge`, `vector`, `scaffolding`). Preserve literal technical senses (`robust standard errors`); cut decorative hype.
  - Replace **copula avoidance** (`serves as`, `stands as`, `acts as`, `boasts`, `represents a`) with `is` or a real verb.
  - Cut **metronomic openers** (`Furthermore,`, `Moreover,`, `Additionally,`, `In today's rapidly evolving…`, `It's worth noting that`, `It's important to remember that`, `Ultimately,`).
  - Cut **weasel attribution & placeholders** (`"studies show"`, `"experts say"`, `"many organizations"`, `"a leading enterprise"`).
  - Cut **zero-trade-off promises** (`"faster without sacrificing security"`). State what was traded away.
- **B. Syntactic & rhythmic:**
  - Hunt **trailing `-ing` participial fluff** (`..., highlighting...`, `..., underscoring...`, `..., ensuring...`, `..., keeping...`, `..., paving the way for...`).
  - Hunt **formulaic negative parallelisms** (`"It's not just X, it's Y"`, `"Not X. Not Y. Just Z."`), **symmetrical two-half aphorisms / chiasmus**, and **stacked theatrical fragments**.
  - Audit **rule-of-three padding (tricolons)** (`"fast, reliable, and scalable"`)—cut item 3 if it adds zero new information.
  - Replace **false ranges** (`"from startups to enterprises"`) with exact operational bounds (`"teams sending 10k to 10M emails/mo"`).
  - Check **sentence-length variance** across every 5-sentence block (mix dense architectural explanations with blunt 5–8 word verdicts) and use **natural contractions** (`doesn't`, `won't`, `it's`) in marketing and blog prose.
  - Keep **em dashes** out of headlines, subheads, CTAs, comparison copy, and short UI labels; use commas, colons, or periods first.
- **C. Structural & rhetorical:**
  - Break **democratic equal-length subsections** (avoid uniform 180–220 word H2 blocks with 3 parallel bullets).
  - Cut **announced structure & summary padding** (`"In this article, we will explore…"`, `"In conclusion / Overall"`).
  - Cut **hedged "both-sides" cowardice** (`"Whether you prefer X or Y…"`, `"no one-size-fits-all"`). State an opinion and exact boundary conditions.
  - Check **proper-noun density**: every 300-word block should carry concrete proper nouns—version numbers, SQL constructs, RFC/ADR numbers, endpoints, or measured values.
- **D. Proof, citation & copy-paste hygiene:**
  - **Open-every-URL fact check:** Verify every cited link, quote, metric, sample size, and year matches verbatim.
  - **Zero LLM residue:** Strip `utm_source=chatgpt.com`, uniform `**Bold Lead:**` walls, erratic Title Case headings, invisible Unicode (`U+200B`, mid-file `\uFEFF`), and leftover chat sign-offs (enforced in part by `copy-guardrails.test.ts`).
- **Three-question gate on every claim:** (1) Can the reader picture it? (2) Can it be proven true or false? (3) Could another product paste it unchanged (**Logo Swap Test**)? If yes, rewrite from Mailquilt's mechanism or delete it.

### Pass 2: 6-pass editing pipeline & independent copy review

Separate writer mode from editor mode across six discrete passes (with a fresh-context independent reviewer handling the adversarial critique on new landing pages, pricing rewrites, flagship blog posts, and comparison batches):

1. **Structural & Job-Map edit:** Verify the Job Map, execute the top-cut, front-load verdicts/answers, and remove any block failing `"So What?"`.
2. **Technical proof & live fact-check gate:** Verify every Mailquilt command, endpoint, schema field, and metric against live repo code—and verify every new or edited competitor claim against the competitor's live official docs or pricing page.
3. **Voice, clarity & actor-verb sweep:** Run Wiebe's 7 Sweeps (Clarity -> Voice & Tone -> So What -> Prove It -> Specificity -> Emotion where appropriate -> Zero Risk -> final Clarity) + Williams's subject-verb cleanup; cut 15–25% of redundant words.
4. **Anti-slop forensic critic (Ptacek's Two Rules):** Output located flaws only, ban praise, and rewrite every flagged line in Mailquilt's own words.
5. **Legal, claims & compliance check (below).**
6. **Skimmability, container fit & before-vs-after tightness check:** Read aloud; scan H1, H2s, visuals, tables, and CTAs across desktop and phone; compare **before-vs-after visible word-count deltas** on every edited hero lede, narrow card/receipt, and heading to confirm no rewrite bloated the viewport or dulled a sharper original heading.

**Mandatory copy-reviewer brief rule:** Never brief a copy reviewer only on SEO character limits (`<= 60` / `<= 155`) and parity checklists. Every copy review brief must explicitly require auditing: (a) factual parity against repo source **and** live competitor docs, (b) above-the-fold scannability and narrow-container fit, and (c) whether any edit made visible copy heavier or any heading less punchy than before.

**Blocking 1–5 Pre-Publish Rubric:** Score every flagship draft on (1) Job-Map Fit & Named Enemy, (2) First-Party Proof & Real UI/Code Evidence, (3) Technical Accuracy, (4) Anti-Slop, Interest & Doubt Handling (Wynter's 5 layers: _Clarity, Relevance, Value, Differentiation, Doubt_), and (5) Legal/Claims Safety (plus Anti-ICP Honesty on commercial and comparison pages). Any score under `4` blocks merge.

## Legal, claims, compliance & AI disclosure safety gate

- **Substantiation (FTC Act § 5):** Every objective performance or cost claim (`114× faster`, `$149 vs ≈ €1,000`) requires a reproducible benchmark command, dated public vendor pricing, or verifiable calculation _before_ publication.
- **Testimonials & reviews (FTC 16 CFR Part 255 & Part 465):** Never fabricate, synthesize, or AI-generate testimonials, logos, or review quotes (penalties up to `$53,088` per violation). Any customer performance quote must reflect typical results or state exact context beside the claim.
- **Comparative accuracy (Lanham Act § 43(a)):** Competitor comparisons must cite dated public sources (`checkedDate` + `sourceUrl`), avoid unsubstantiated disparagement, and invite factual corrections via GitHub PR.
- **Compliance phrasing (enforced by `copy-guardrails.test.ts`):** Never write `"SOC 2 certified"` (write `"SOC 2 Type II audited/attested"` once completed; until Phase 4, state explicitly that formal SOC 2 / ISO 27001 audits are planned and not claimed today). Never write `"HIPAA certified"` (write `"supports HIPAA compliance with a signed Business Associate Agreement (BAA)"` when applicable).
- **Source attribution & AI disclosure:** Explicitly credit borrowed frameworks, datasets, and open-source snippets. Never publish unedited AI prose, and avoid vague blanket `"AI-generated"` badges that signal zero human oversight; where automation assisted with benchmarks, linting, or data processing, state _specifically_ what it did and which human verified the output.

## Measurement, refresh, distribution & settled tradeoffs

### Pre-publish validation & dark-traffic measurement

- **Validate before shipping, don't split-test noise:** Below `~300–500` monthly conversions on a marketing page, do not run A/B split tests (and never peek daily on A/B tests). Use **5-second tests** (`n = 15–20`, pass if `>= 80%` identify category and buyer), **Cloze comprehension tests** (`>= 60%` correct on every-6th-word deletion), and non-customer **Verified-ICP message tests** (`n = 15` per stakeholder role, reading open-text _Doubt_ comments before scores). When traffic supports A/B tests, pre-register the hypothesis, OEC, guardrails, SRM check, and multi-week novelty window, and apply Twyman's Law to any miracle lift.
- **Truth metrics over vanity metrics:** Default web analytics misclassifies `~21%` of visits as Direct/Unknown (including 100% of Slack and Claude referrals). Judge copy on qualified activation/signups, pricing-to-activation, **free-text `selfReportedSource`**, assisted pipeline, return readers, RSS/newsletter growth, earned referring domains, and **7-day moving average / quarterly 60–100 multi-run prompt-battery AI citation frequency**—not raw pageviews or average time-on-page.

### Refresh cadence, barbell publishing & zero-click distribution

- **Barbell publishing cadence:** Keep chronological release notes indexed on `/changelog` and pair them with 1–2 standalone, version-free flagship posts per month (`4–5/5` AI resistance) plus fast engineering notes whenever the team uncovers something genuinely new.
- **Lean approval path (avoid the 14-stakeholder trap):** Route technical drafts through 1–2 technical reviewers with fast turnaround—never let non-technical committees sand off exact metrics, code traces, and honest trade-offs.
- **Zero-click distribution spin-out:** Treat each flagship post as one evidence spine adapted natively per channel instead of dropping bare links:

| Channel | Native format | Adaptation rule |
| --- | --- | --- |
| **Docs (`/docs/*`)** | Diátaxis how-to or reference entry | Strip narrative framing; extract exact commands, schemas, and constraints |
| **Email newsletter** | 250–400 word standalone dispatch | Deliver one complete insight or war story inside the inbox; link full study optionally |
| **LinkedIn / X** | 3–5 linkless native posts | Isolate one chart, SQL snippet, or before/after rewrite per post (`~4–5` value posts per `1` link) |
| **Hacker News / Lobsters** | Direct technical artifact or Show HN | Flat factual title, zero sales spin, stay live in comments answering critique openly |
| **YouTube / Video** | 3–5 minute live screen walkthrough | Show real CLI, benchmark run, or dashboard workflow—not slide decks |
| **Procurement / Sales** | 1-page forwardable brief | Distill TCO math, security/DPA packet, or comparison takeaways for internal champions |

- **No scaled content abuse & no self-ranked "Top 10" listicles:** Never bulk-generate thin programmatic template swaps (Google QRG 4.6.5/4.6.6). Stage new commercial/comparison batches to 10–20 pages, submit via IndexNow/sitemaps, and confirm `>80%` clean indexation before expanding.
- **No fake freshness:** Update visible "Last updated" dates, `checkedDate`, and `dateModified` only after substantive factual changes—never for cosmetic typos or template rebuilds.
- **6-trigger Dual SEO + AEO refresh loop:** Audit key URLs monthly for (1) organic traffic drop `>20%` over 90 days, (2) primary rank drop `>5`, (3) CTR drop on flat impressions, (4) quarterly AI citation/accuracy drop, (5) conversion drop on steady traffic, or (6) zero new referring domains/mentions in `6+` months. Route each URL to **Refresh**, **Consolidate (301)**, or **Prune**, and run quarterly micro-refreshes across `/pricing` and all `/compare/*` pages.
- **Off-site entity consensus over `/llms.txt` theater:** Keep `blume.config.ts` (`llms.txt`) clean as low-effort parity hygiene, not a growth engine. Invest in synchronized third-party profiles (G2, TrustRadius, Capterra, AlternativeTo, European Alternatives, GitHub, PaaS catalogs), verified customer reviews naming the replaced tool and outcome, YouTube walkthroughs, and original primary research.

### Mailquilt's 7 settled editorial tradeoffs

Discard debunked marketing folklore (such as the fake 8-second goldfish attention span or "red buttons always convert best"). Follow Mailquilt's explicit stance on the seven contested copywriting tradeoffs:

1. **Short vs. long pages:** Chaptered medium-to-long on `/`, `/pricing`, `/agencies`, and `/compare/*` (scannable stamps/receipts up top, architectural and legal depth below); short and direct on Most-Aware flows.
2. **Capabilities vs. outcomes:** Lead with **Mechanism + Concrete Outcome** (Schwartz L3–4)—never abstract benefit fluff or contextless spec lists.
3. **Opinionated vs. neutral voice:** Sharp founder-engineer POV in essays and social; strictly calm, literal precision in docs, `/security`, billing, legal, and the Five Tone Red Zones.
4. **Gated vs. ungated:** 100% ungated guides, research studies, comparisons, and free interactive tools (`/tools/*`) so humans share and AI engines cite cleanly.
5. **Transparent vs. "Contact sales" pricing:** Full public pricing transparency, caps, and billing docs (reserve custom quotes strictly for Enterprise VPC / high-volume contracts).
6. **AI disclosure:** Human-owned public writing with named bylines and primary receipts; never ship unedited AI prose or blanket `"AI-generated"` labels.
7. **EffortPosts vs. casual notes:** **Barbell cadence**—1–2 flagship first-party pieces/month + clean `/changelog` dispatches + fast candid engineering notes.

## Cross-surface parity & mandatory Blind Spots receipt

- **Cross-surface fact & vocabulary parity:** Whenever pricing, plan limits, supported providers, OpenAPI counts, canonical Entity Summary, or shipped milestones change, update `.agents/product-marketing.md`, `GLOSSARY.md`, `apps/docs/src/facts.ts`, `apps/docs/src/schema.ts`, `apps/docs/blume.config.ts`, `apps/docs/public/*.md`, `apps/docs/docs/index.mdx`, `apps/docs/docs/quickstart.mdx`, `README.md`, and affected comparison docs in the same PR so `bun run --filter docs test` stays green.
- **Blind spots receipt:** Every marketing, SEO, blog, or docs PR summary must explicitly list what was verified (tests, build, `blume doctor`, live competitor doc checks, forensic anti-slop pass, visual/OG inspection) and what was **not** verified (for example, live browser screenshots across desktop/phone, Search Console indexation, or unedited sibling pages).
