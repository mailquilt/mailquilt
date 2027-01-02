# Prose Craft, Anti-Slop Forensics & AI Operating Model

Prose polish fails when the underlying piece lacks concrete material, clear reasoning, or an honest stance. Fix substance and structure first; polish sentences last.

## 1. Enduring Line-Level Craft

Anchor line editing on five durable mechanics (Williams & Bizup, Orwell, Zinsser, Strunk's 6 timeless rules — omitting 1918 fossils like generic masculine `he`, split-infinitive bans, or banning `"sign up"`/`"fix"`):

1. **Characters in subjects, actions in verbs:** Unpack nominalizations — verbs trapped in abstract nouns (`conduct an assessment of` → `assess`, `perform a migration of` → `migrate`). Use active voice by default, keeping passive deliberately only when the recipient is the paragraph's topic, the actor is unknown, you need to avoid blaming the user (`Over 50 conflicts were found in the file` over `You created over 50 conflicts`), or in scientific methods.
2. **Positive form & economy:** State what *is* rather than negating (`did not remember` → `forgot`, `not honest` → `dishonest`). Cut throat-clearing phrases (`the fact that`, `used for fuel purposes`), weak qualifiers (`very`, `really`, `actually`, `quite`, `rather`), and pretentious diction (`use` not `utilize`/`leverage`; `start` not `commence`; `so` not `consequently`).
3. **Parallelism & modifier proximity:** Keep coordinated items in the same grammatical form. Keep modifiers adjacent to what they modify. If a verb takes two objects, verify it genuinely fits both.
4. **Vary sentence rhythm (Provost cadence):** Never let five consecutive sentences land in the same 14–23 word monotonous band. Put a blunt five-word verdict after a dense technical explanation. Give major arguments three paragraphs and minor notes two lines.
5. **Front-load meaning, end on the stress position:** Scanning readers fixate on the first two words of headings, paragraphs, and bullets. Put the strongest new fact or evidence at the end of a sentence or paragraph rather than tacking on a weak wrap-up clause.

## 2. Universal Cross-Surface Craft (Applies Across All Surfaces)

- **Build a Writer (mandatory Step 1 on any blank-brief draft — blogs, essays, memos, copy, scripts):** Silently lock 5 specifics *before* writing sentence 1: (1) who is speaking and from what chair, (2) what exact reader belief they are pushing against, (3) which point deserves **`3x` the space** of the others (killing democratic equal-length sections), (4) what opinion here actually costs something, (5) what concrete artifact anchors paragraph 1.
- **Anti-Convergence Brainstorming (defeating LLM averaging on POV, creative, brand, and social briefs):** (1) Extract 2–3 raw human sparks, scenes, or `"definitely nots"` before pitching concepts; (2) name the 3–5 most predictable angles *and their shared hidden assumption*, then ban that assumption; (3) pick for spark first, structural reality second; (4) run a cold-reader reality premortem on the bare premise (scrap, don't patch).
- **Hooks, Titles & Cross-Cultural Calibration:**
  - *Five Psychological Hook Levers* (strong hooks pair 2): (1) open a bounded information gap, (2) break a prediction, (3) drop into a concrete scene/anomaly, (4) promise a specific payoff, (5) borrow verifiable weight (data/primary artifact).
  - *Diversification + Option 0 + Downstream Commitment:* When proposing headline/hook options, preserve the user's original as **Option 0**, offer `>=3` genuinely distinct levers (never three flavors of contrarian), and state **what each hook commits paragraphs 2–3 to deliver**.
  - *Cross-Cultural Calibration:* US-style hype/superlative hooks trigger *réactance* (instant skepticism) in Francophone, German, and Northern European markets — lead with factual observation, understated precision, or journalistic *attaque* instead.
- **Persuasion & Quantitative Discipline:**
  - *Dilution Effect (Nisbett et al.; Tetlock & Boettger):* Weak filler arguments actively weaken your strongest proof (`92%` of trials, magnified under executive accountability). Cut secondary filler bullets ruthlessly.
  - *Refutational Two-Sided Argument (O'Keefe, 1999):* State and actively refute the strongest counterargument; unresolved pros/cons lists perform *worse* than one-sided pitches.
  - *Denominator Hygiene (Gigerenzer):* Pair every percentage with absolute counts, denominator, and time window (`3 of 4`, not bare `75%`; comprehension rises `56% -> 83%`).
- **NN/g Four Tone Spectra & 5 Strict Red Zones:** Brand **voice** stays constant; **tone** shifts along NN/g's four spectra — **Formal ↔ Casual**, **Serious ↔ Funny**, **Respectful ↔ Irreverent**, **Matter-of-fact ↔ Enthusiastic**. Subtle wit works in low-stakes moments, but **humor is strictly forbidden in five red zones**: (1) Billing, invoices & payment failures; (2) Security incidents & privacy disclosures; (3) Production outages & postmortems; (4) Destructive actions & data deletion; (5) Legal terms, pricing ceilings & compliance docs. *Mailchimp tie-breaker:* **"If you're unsure, keep a straight face."**
- **Edit-Time Claim-Leakage & Commitment Guard (check on every Edit/Rewrite):** Watch for four ways unsupported claims sneak in during rewrites — (1) dropping a condition (`"40% off annual"` → `"40% off"`), (2) stating an implication as fact (`"SOC 2 audited"` → `"bank-grade"`), (3) softer substitutes (`"#1"` → `"leading"`), (4) unsupplied credentials (`"certified"`, `"expert"`) — and verify zero unauthorized mutations in *qualification, negation, possibility vs. necessity, frequency, precision, scope, or causality* (`as`, `so`, `because`).

## 3. Three-Tier Anti-Slop Forensics

Software buyers and frequent LLM users detect AI prose far better than casual readers (Russell et al., ACL 2025: 5 regular LLM users voting together classified 299/300 articles accurately). Swapping synonyms like `delve` never fixes machine prose because training pipelines warp **discourse architecture**, **syntax**, and **cadence**.

Run diagnostics in strict order — deepest structural flaws first, lexical tells last:

### Tier 3 — Discourse & Argument Architecture (Highest Signal)
- **Structural Overcompletion:** Unearned causality, neat symmetry, emotional summing-up, and premature closure imposed on genuine uncertainty or unresolved tension.
- **Argument Self-Commentary (Rhetorical Scaffolding):** Prose with plain words that *describes* its own argument instead of making it — four subtypes:
  1. *Evidence self-rating:* `"the cleanest thing we found"`, `"the artifact that convinced me"`
  2. *Structural signposting:* `"the other half of the read"`, `"X sets the boundary on this"` *(**Spoken-audio exemption:** keep explicit verbal roadmaps, topic shifters, and mid-stream recaps in audio-only podcasts and long-form spoken scripts — listeners cannot scan headings.)*
  3. *Epistemic labeling:* `"the open question is"`, `"two things stay provisional"`
  4. *Quote characterization:* `"Mike put it best"`
  - **Deletion test & Referent test:** If deleting the clause leaves the claim intact, or its nouns point at the document (`the read`, `the section`, `the case`, `the takeaway`) rather than the subject, cut it. **Protect genuine adjudication** (claims about the world, e.g., `"the p99 spike traces to lock contention, not GC"`).
- **QUD & Outline Test:** List the implicit question each paragraph answers, or extract only each paragraph's opening sentence. If they read like an administrative sequence (`what happened → why → what resulted → what it means`) or a tidy outline summary, the skeleton is machine-shaped.
- **Middle-Third Choke Point:** Openings and endings often get human attention while the middle third flattens into uniform register and rushes past interesting details.
- **Constant Granularity (Altitude Failure):** Real expert writing changes altitude — dropping to a concrete error code, torque spec, `EXPLAIN` plan, or line number, then climbing back to principle. Uniformly mid-altitude prose reads synthetic.
- **Democratic Equal-Length Subsections:** Every H2 running 180–220 words with three parallel bullets signals machine templating. Allocate depth unevenly by argument weight (`3x` space on the core point).
- **Catalog Without Throughline & List-as-Decision:** Bullet/table catalogs substituting for a causal argument (`Bullets for an Argument` — e.g., docs-summary-as-blog) or listing pros/cons instead of stating the condition where the decision flips (`False Balance`: `"it depends on your unique needs"`).
- **Personality Only in the Bookends:** Casual personal anecdote intro → clinical AI middle → CTA close. Weave voice consistently or keep the whole piece crisp.
- **Ghost Q&A, Redundant Recaps & Link-Dump Endings:** Self-answered rhetorical questions (`"So why does this matter? Because..."`), announced structure (`"In this article, we will explore..."`), `"In conclusion"` restatements, and boilerplate `"Next steps: check [A], [B], [C]"` footers pasted onto editorial posts.

### Tier 2 — Syntactic & Rhythmic Tells
- **Trailing `-ing` Participial Puffing** (5.3× human rate, Reinhart et al. PNAS 2025): `..., underscoring its pivotal role`, `..., ensuring peak reliability`, `..., paving the way for`. Delete the tail or state the concrete downstream effect. *(Keep genuine technical causality like `"acquires a lease, ensuring at-most-once execution"`.)*
- **Formulaic Negative Parallelisms & Negation Lists:** `"It's not just X, it's Y"`, `"This isn't about X. It's about Y."`, `"No X. No Y. Just Z."`, `"Not X. Not Y. Just Z."`. State directly what the thing *is*.
- **False Agency & Personified Artifacts:** Inanimate nouns performing human verbs (`"The dashboard understands"`, `"a complaint becomes a fix"`, `"the data tells us"`). Name the human actor or exact mechanism.
- **Aphoristic Equations & Pull-Quotes ("Cut Quotables"):** `"X without Y is just Z"`, `"X is Y for Z"`, symmetrical chiasmus (`"Consistency builds trust, and trust builds loyalty"`), and bumper-sticker aphorisms (`"You can't fix what you can't see"`).
- **Deferred Subjects, Dramatic Staccato & Smug Simplicity:** `"There's one thing every founder misses: distribution."`, `"Here's the catch:"`, stacked theatrical fragments (`"Not grand gestures. Not perfect routines."`), and `"[code block] That's it. That's all you need."`
- **Rule-of-Three Padding & False Ranges:** Triplets where item 3 adds zero information (`"fast, reliable, and scalable"`); fake scales (`"from startups to enterprises"` → `"teams managing 50 to 5,000 Postgres databases"`).
- **Heading Echo & Cold-Open Body Paragraphs:** `## Uptime` followed by `"Uptime is critical."` Or a body paragraph opening with an unanchored pronoun or abrupt pivot.
- **Knowledge-Limit Guesses & Causal Guesses:** Speculating on motive when facts are missing (`"not publicly available, suggesting privacy preference"`) or sneaking unverified causation through `"as"`, `"so"`, or `"because"`.

### Tier 1 — Lexical Clusters & Hygiene (Cluster-Gated!)
- **Cluster-Gated Vocabulary (NEVER flag a single word alone):** Flag ONLY when **3+ weak AI-register words cluster within 200 words**: `delve`, `underscore`, `showcase`, `pivotal`, `crucial`, `intricate`, `meticulous`, `comprehensive`, `tapestry`, `realm`, `testament`, `vibrant`, `boasts`, `foster`, `navigate`, `landscape`, `leverage`, `unlock`, `streamline`, `seamlessly`, `robust`, `cutting-edge`, `game-changing`, `holistic`, `synergy`, `transformative`, `empower`, `elevate`, `unleash`, `cornerstone`, `paradigm`. Always preserve literal technical senses (`robust standard errors`, `fitness landscape`) and register-protected scholarly/grant terms (`academic`: `robust`, `comprehensive`, `crucial`; `grant`: `transformative`, `comprehensive`, `pivotal`, `crucial`) — do not manually strip them when `writing.py scan --surface academic|grant` clears them.
- **Copula Avoidance:** `serves as`, `stands as`, `acts as` where plain `is` or a real verb works better *(keep literal systems-architecture roles like `"PgBouncer acts as a connection pooler"`).*
- **Metronomic Openers & Zero-Trade-Off Claims:** `Furthermore,`, `Moreover,`, `Additionally,`, `"faster without compromising security"`.
- **Copy-Paste Residue:** `I hope this helps`, `utm_source=chatgpt.com`, invisible Unicode (`U+200B`, `U+FEFF`, `U+202F`), uniform bold-lead bullet walls (`- **Lead:**`, `- **Lead.**`, `- **Lead** —`), Title Case bullets, Unicode fake-bold.

## 4. Calibration & Anti-Over-Sterilization Rules

Over-aggressive de-slopping destroys good writing and creates a *new* robotic "LinkedIn bro" fingerprint. Enforce six calibration guards:

1. **Aim at the band, not the opposite pole:** Never apply blanket bans on all `-ly` adverbs, all passive voice, all `Wh-` openers, or all em dashes (Mark Twain averaged 10.13 em dashes/1k words; WP:AISIGNS moved em dashes to historical indicators). Control em dashes by *surface density* (`0` in UX/short labels, `<=1` in heroes, moderate cap in long prose).
2. **Leave slack:** Neutral LLM rewrites collapse complexity variance by 21–50%. Deliberately leave ordinary plain sentences and functional transitions unsanded.
3. **Require coinciding signs for weak tells (`Findings to leave alone`):** Keep genuine factual contrasts (`"We didn't lose the backups. We lost the encryption keys."`), deliberate single short sentences, legitimate 3-item taxonomies, terms of art, audio roadmaps in spoken scripts, and author-authored emotion/informality.
4. **Two Sharp Diagnostic Tests:**
   - **Flatten test:** Strip the rhetorical cadence (`not X but Y`, triad, zinger). If nothing specific remains, the device was masking missing substance.
   - **Relation test:** Insert `because / although / when / if / so` between adjacent sentences. If you have to invent the connection, juxtaposition was faking logic.
5. **Positive Craft Restoration & Single-Pass Cap:** Subtraction alone makes prose cold. After fixing defects, check whether source-grounded **Image, Stance, Rhythm, and Warmth** survived (never invent anecdotes or fake typos). **Run the holistic prose/anti-slop pass ONCE** — repeated convergence passes cause synonym drift and flatten voice. **Protect engineered hooks** during body scrubbing.
6. **R-37 Conflict Protocol & Multilingual Calibration:** When a user's brand guide or writing sample contains a flagged pattern (e.g., em dashes or formal cadence), name the pattern, ask once, and record the choice; in non-interactive or single-turn runs, preserve the explicit brand/voice pattern and note it in `GAP`/closing notes rather than overriding or stalling. On non-English prose (e.g., Chinese, French, German), drop English-only punctuation/length heuristics and calibrate to target-locale register. When repurposing written prose into `--surface script`, intentional rounding of large decimals (`"$1,984,312.40"` → `"nearly two million dollars"`) is expected and should be noted rather than treated as an edit-fidelity bug.

## 5. Voice Preservation & `VOICE.md` / `STYLE.md` Setup

- **Input Diagnosis before touching existing text:**
  - **A (Blank / pure AI slop):** Rebuild from Step 1 Surface Contract + Evidence Packet.
  - **B (Real human voice present):** Read taste *out of the input* — treat vocabulary (`ship/stuff` vs. `deploy/solutions`) as voice, word count as priority, and omissions as scope. Apply the **Leave-It-Alone Test**: *"Is this edit measurably clearer/truer, or merely different?"*
  - **C (Point edit):** Edit only the named line/section; skip full-document sweeps.
- **3-Tier Sample-Count Honesty:**
  - **3–5 samples:** Full voice profile.
  - **2 samples:** Keep only patterns present in *both*; disclose `"Thin profile (2 samples)"`.
  - **1 sample:** Whole-piece structural patterns only; flag single occurrences unconfirmed.
  - **0 samples:** Ask 3 quick register questions or write plain, crisp neutral prose — never claim a voice match.
  - **Never invent personal experience** (`"I got bitten by this last week"` requires the author as source; otherwise write `"This catches teams out"`).
- **Persistent Workspace Files (optional, ≤3 pages each):**
  - `VOICE.md` (wording, syntax, NN/g 4 spectra — **Formal↔Casual, Serious↔Funny, Respectful↔Irreverent, Matter-of-fact↔Enthusiastic** — leaning off-center on `>=3/4`, 3–5 `"X, never Y"` attributes with anti-examples, signature moves *plus* their caricature failure modes, banned words).
  - `STYLE.md` (claims bar, evidence rules, structure, citation standard).
  - `PROOF-LEDGER.md` (dated verified metrics, customer counts, SLAs, compliance phrasing, approved quotes).

## 6. AI-Assisted Editorial Operating Model

- **Never police human writers with automated black-box AI detectors:** Liang et al. (*Patterns*, 2023) showed 7 GPT detectors misclassified **61.22%** of human non-native English TOEFL essays as AI (97.8% flagged by ≥1 detector). Audit factual provenance, specificity, and voice instead.
- **Safe AI uses vs. Banned shortcuts:**
  - *Safe:* Per-transcript VoC extraction with explicit rubrics; hostile adversarial critique of a human outline (`"Act as a skeptical Staff Engineer on HN"`); **Ptacek's Two Rules** for copyediting (ban flattery, output only located structural/logical/style flaws; rewrite flagged lines cleanly without blind cliché injection); deterministic linting (`writing.py scan`, `writing.py fidelity`); HTML/formatting hygiene.
  - *Banned:* Bulk-summarizing 20 transcripts into generic slogans; generating outlines from raw keywords alone; fabricating testimonials, metrics, or quotes (illegal under FTC 16 CFR Part 465); `"Make this sound like Stripe"` rewrites that flatten burstiness.
- **AI Disclosure Tradeoff:** Avoid vague blanket `"AI-generated"` labels (Altay & Gilardi, *PNAS Nexus* 2024: triggers automatic credibility drop even on accurate copy). Where AI materially assisted data processing, linting, or code checks, state specifically what the tool did and which named human verified the output.
