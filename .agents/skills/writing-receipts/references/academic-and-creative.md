# Academic Papers, Funding Grants & Long-Form Creative Writing

Scholarly prose, grant proposals, and fiction follow opposite register rules from SaaS marketing and developer docs. Applying generic "punchy copy" or blanket anti-slop rules here actively damages the work.

## 1. Academic Papers, Drafting & Peer Review (`--surface academic`)

### 1.1 Register Preservation ("Do NOT Over-Correct") & Hedge Calibration
When drafting or editing scholarly manuscripts, theses, or peer-review rebuttals, **explicitly protect**:
- **Evidence-tied hedging:** `suggests`, `is consistent with`, `may indicate`, `under these assumptions` — stripping calibrated hedges turns honest science into unsupported overclaiming.
- **Calibrate over-hedging vs. under-hedging:** Protect *single* evidence-tied hedges, but cut **stacked triple hedges** (`"may potentially appear to suggest"` → `"suggests"`) that obscure what the experiment actually showed.
- **Appropriate passive voice in Methods:** `"Samples were normalized to..."` keeps experimental objects in topic position.
- **Scholarly conventions:** First-person plural `"we"`, semicolons joining closely balanced clauses, domain terms of art (`robust standard errors`, `significance`), and **verbatim preservation of every number, p-value, equation, table/figure reference, and citation key** (`\cite{...}`, `(Author, 2025)`).
- Always run `python3 <skill-dir>/scripts/writing.py fidelity <orig> <rev>` after editing to prove zero silent number, citation, or hedge mutations.

### 1.2 Paper-Drafting Architecture & Claim–Evidence Calibration
- **Structured Abstract (`150–250` words):** Problem/gap (1–2 sentences) → Method/design → Headline quantitative result with baseline & uncertainty (`CI`/`p`/`n`) → Bounded implication & key limitation.
- **Introduction (Swales CARS Model):** (1) Establish territory & concrete open problem, (2) Name the exact **niche/gap** in prior work (what breaks and why), (3) Occupy the niche with falsifiable research questions/contributions mapped to specific sections/tables.
- **Related Work — Thematic Synthesis (Zero Laundry Lists):** Never write `"Author A (2022) did X. Author B (2023) did Y. Author C (2024) did Z."` Group prior work by **mechanism, assumption, or trade-off axis** and end each cluster by stating precisely where your method diverges.
- **Results vs. Discussion Separation:** Keep *Results* strictly observational (numbers, baselines, ablations, failure cases tied to Table/Fig pointers); place interpretation, broader implications, and threats to validity in *Discussion*.
- **Claim–Evidence Matching:** Every empirical claim requires (a) an **explicit evidence pointer** (figure, table, exact statistic, or citation) and (b) a **verb matched to evidence strength**: downgrade `proves` / `demonstrates conclusively` → `shows`, `improves F1 by 4.2 points (95% CI ...)` compared against the **strongest relevant baseline**, never a cherry-picked weak baseline. Never invent fake limitations just to sound "balanced" (anti-fabricated-caveat rule). Check undefined acronyms on first use and verify quoted passages verbatim.

### 1.3 Peer-Review, Rebuttals & Re-Review Discipline
- **Three Lenses:** Evaluate every paper on (1) **Internal Validity** (do methods/math/experiments actually support the claims?), (2) **External Validity** (scope, generalizability, baseline fairness), and (3) **Contribution** (what genuinely changes in the field?).
- **Symmetric Evidence Standards:** Praise and criticism carry the exact same evidence burden — zero manufactured balance ("3 strengths and 3 weaknesses" when a fatal methodological flaw invalidates the result).
- **Author Rebuttal Craft:** Quote each reviewer concern verbatim (or concise labeled summary) → state direct answer in sentence 1 (new experiment, clarification, or conceded limitation) → cite exact revised section/table/line (`"Added ablation in §4.3, Table 5"`). Cut sycophantic filler (`"We sincerely thank the reviewer for this extraordinarily insightful comment"` → `"Thank you — we ran the requested ablation:"`).
- **Blind Pre-Commitment & Evidence-Before-Persuasion Re-Review:** Commit evaluation criteria *before* reading the draft. On revisions, inspect the **original vs. revised manuscript diff FIRST** (with the Response Letter withheld); read the Response Letter second and require a manuscript anchor before revising any verdict. Separate `regression` (moves verdict) from `previously_missed` (advisory only). Use categorical non-compensatory ratings (`EXCEEDS / MEETS / PARTLY_MEETS / DOES_NOT_MEET / NOT_ASSESSED`).

## 2. Funding & Grant Proposals (`--surface grant` — NSF / NIH / Research Grants)

Grant proposals invert several paper-writing rules — **switch register deliberately**:
- **Swap `Claim ↔ Evidence` for `Claim ↔ Feasibility`:** Vision and ambition language (`transformative`, `long-term goal`, `high-impact`) is expected in grants when anchored to concrete feasibility receipts (preliminary data, classical theorem lineage, pilot benchmarks, PI/team track record — **never invented**).
- **Specific Aims / Project Summary 4-Paragraph Arc (First-3-Pages Primacy):** Reviewers form their mental verdict in pages 1–3. Structure the opening page tightly:
  1. *Paragraph 1 (Hook & Critical Gap):* Concrete domain problem, why current approaches fail, and why solving it matters now.
  2. *Paragraph 2 (Long-Term Goal, Central Hypothesis & Rationale):* State the falsifiable central hypothesis, preliminary feasibility proof, and why *this team* is uniquely positioned.
  3. *Paragraph 3 (2–3 Independent Specific Aims):* State each aim as a testable scientific objective + measurable milestone (never a bare method), ensuring Aim 2/3 still deliver value if Aim 1 surprises.
  4. *Paragraph 4 (Expected Payoff & Impact):* Exact deliverables and what field bottleneck unlocks upon completion.
- **Significance vs. Innovation vs. Approach + Pitfalls & Alternatives:** Keep *Significance* (why the gap matters), *Innovation* (what conceptual/technical paradigm shifts), and *Approach* (exact study design, power/sample calculations, timeline) cleanly separated. Every aim **must include a concrete `Potential Pitfalls & Alternative Strategies` block** naming what could fail and the exact backup experiment/design.
- **Reviewer-Fatigue Scannability:** Grant panels read 8–12 proposals back-to-back. Use bold lead-in topic sentences on key paragraphs, explicit aim-to-figure pointers, and clean summary tables so a tired reviewer can verify feasibility in 90 seconds.
- **Four Deadly Grant Anti-Patterns to Catch:** (1) *Method-as-Aim* (`"Run single-cell RNA-seq"` instead of a hypothesis), (2) *Dominoed Aims* (Aim 2–3 collapse if Aim 1 fails), (3) *Hedged Central Hypothesis* (unfalsifiable), (4) *Boilerplate Broader Impacts* detached from the actual research and local institutional infrastructure.

## 3. Long-Form Fiction, Books & Creative Storytelling (`--surface fiction`)

### 3.1 Anti-Convergence Brainstorming & Canon Control
Run **Anti-Convergence Brainstorming** (`craft-and-anti-slop.md`: human sparks first, name & ban 3–5 predictable paths + their hidden assumption, pick for spark before feasibility, cold-reader reality premortem).
- **Bounded-Scene Fact vs. Authorized-Invention Split:** Before drafting inside an existing canon, list settled canon facts separately from authorized new details; check every sentence against both so continuity never drifts.
- **POV-Bounded Context & Character Agency:** Restrict knowledge strictly to what the active POV character observed (no omniscient leaks). Audit post-draft for forced beats where a character acts out-of-character to serve the outline.

### 3.2 Scene, Prose & Dialogue Craft (Defeating Distant Summary-Telling)
- **Scene vs. Summary Dramatization:** Render high-stakes turning points in real-time **scene** (sensory anchor, physical action, subtext dialogue, immediate consequence); use crisp **summary** only to bridge low-tension time gaps. Never summarize an emotional climax from 30,000 feet (`"They argued bitterly about the betrayal for an hour"` → show the two lines where the trust actually snaps).
- **Dialogue Subtext & Anti-"As You Know, Bob" Exposition:** Characters rarely state their exact feelings or recite shared history (`"As you know, sister, ever since Father lost the mill..."`). Let each speaker pursue an oblique goal; convey tension through what they dodge, interrupt, or leave unsaid. Vary character syntax, rhythm, and vocabulary by background and temperament without phonetic dialect caricature.
- **Filter-Word & Psychic-Distance Discipline:** In close third- or first-person POV, cut distancing perceptual filters (`she saw`, `he heard`, `she felt`, `he noticed`, `she realized`) so the image hits directly (`"She saw the lock had been pried open"` → `"Fresh brass shavings dusted the sill under the pried lock"`). *(Exception: **Memoir / Personal Essay** — protect deliberate reflective framing `"I realized that X"` when the narrator's shift in perception IS the substance.)*
- **Earned Worldbuilding:** Reveal rules, history, and tech through friction inside active scenes — ban Chapter 1 encyclopedia/lore dumps.
- **LLM Fiction Cliché Blocklist (Rewrite With Specific Sensory Observation):** Cut overused model tells: *breath hitching*, *knuckles turning white*, *heart hammering/pounding against ribs*, *smell of ozone/copper*, *"something shifted between them"*, *"the weight of unspoken words"*, *"a beat of silence"*, *"let out a breath she didn't know she was holding"*, *"eyes darkening"*.

### 3.3 Narrative Architecture, Pacing & Scaling Long-Form Drafts
- **Five Reader-Reward Channels:** Balance *Transportation* (immersion), *Aesthetic* (prose texture), *Social Simulation* (believable minds), *Flow* (momentum), and *Curiosity/Prediction* (questions & payoffs). Over-optimizing one (e.g., purple prose killing flow) breaks the page.
- **Scene/Sequel & Tension Math:** Track scene outcomes (`yes` / `no` / `yes-but` / `no-and`). Flag `3+` consecutive `yes` outcomes (zero tension), `4+` high-action scenes without a reflective sequel (no breath), or `3+` tidy resolution endings in a row (zero forward pull). Verify clue plants/payoffs and timeline/travel math.
- **Chapter 1 Voice Pilot & Forward Retcon Ledger:** Nail Chapter 1's voice and cadence with the author *before* drafting Chapters 2..N. When Chapter 7 discovers a better turn, log the retcon forward and brief Chapter 8+ on the new truth; reconcile earlier chapters in one structural pass at the end rather than stalling mid-book.
- **Non-Uniform Length Budgeting & Texture Preservation:** When cutting length, protect openings, turns, and climaxes — cut slack chapters and dead subplots instead of uniformly shaving `20%` off every scene. Use `writing.py scan --surface fiction` (relaxed paragraph/em-dash budgets, zero SaaS legal flags); never flatten imagery, subtext, or intentional rhythm into corporate plain-English brevity.
