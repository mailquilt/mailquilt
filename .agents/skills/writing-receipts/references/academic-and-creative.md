# Academic Papers, Funding Grants & Long-Form Creative Writing

Scholarly prose, grant proposals, and fiction follow opposite register rules from SaaS marketing and developer docs. Applying generic "punchy copy" or blanket anti-slop rules here actively damages the work.

## 1. Academic Papers & Peer Review

### 1.1 Register Preservation ("Do NOT Over-Correct")
When drafting or editing scholarly manuscripts, theses, or peer-review rebuttals, **explicitly protect**:
- **Evidence-tied hedging:** `suggests`, `is consistent with`, `may indicate`, `under these assumptions` — stripping calibrated hedges turns honest science into unsupported overclaiming.
- **Appropriate passive voice in Methods:** `"Samples were normalized to..."` keeps experimental objects in topic position.
- **Scholarly conventions:** First-person plural `"we"`, semicolons joining closely balanced clauses, domain terms of art (`robust standard errors`, `significance`), and **verbatim preservation of every number, p-value, equation, table/figure reference, and citation key** (`\cite{...}`, `(Author, 2025)`).
- Always run `python3 <skill-dir>/scripts/writing.py fidelity <orig> <rev>` after editing to prove zero silent number, citation, or hedge mutations.

### 1.2 Claim–Evidence Calibration
- Every empirical claim requires (a) an **explicit evidence pointer** (figure, table, exact statistic, or citation) and (b) a **verb matched to evidence strength**: downgrade `proves` / `demonstrates conclusively` → `shows`, `improves F1 by 4.2 points (95% CI ...)` compared against the **strongest relevant baseline**, never a cherry-picked weak baseline.
- Separate **Observation**, **Interpretation**, and **Limitation** cleanly; never sneak in fabricated limitations or unsupported doubts just to sound "balanced" (anti-fabricated-caveat rule).
- Check undefined acronyms on first use and verify quoted text exists verbatim in cited/referenced passages.

### 1.3 Peer-Review & Re-Review Discipline
- **Three Lenses:** Evaluate every paper on (1) **Internal Validity** (do methods/math/experiments actually support the claims?), (2) **External Validity** (scope, generalizability, baseline fairness), and (3) **Contribution** (what genuinely changes in the field?).
- **Symmetric Evidence Standards:** Praise and criticism carry the exact same evidence burden — zero manufactured balance ("here are 3 strengths and 3 weaknesses" when a fatal methodological flaw invalidates the result).
- **Blind Pre-Commitment & Evidence-Before-Persuasion Re-Review:**
  - Commit evaluation criteria *before* reading the draft so you cannot rationalize standards downward.
  - On revisions/rebuttals, inspect the **original vs. revised manuscript diff FIRST** (with the author's Response Letter withheld) to render an evidence verdict; read the Response Letter second and require a manuscript anchor before revising any verdict.
  - **Goalpost Guard:** Separate `regression` (introduced by revision — moves verdict) from `previously_missed` (existed in Round 1 — advisory only).
  - **Categorical, Non-Compensatory Verdicts:** Rate dimensions (`EXCEEDS / MEETS / PARTLY_MEETS / DOES_NOT_MEET / NOT_ASSESSED`); eloquent prose never cancels a broken experiment.

## 2. Funding & Grant Proposals (NSF / NIH / Research Grants)

Grant proposals invert several paper-writing rules — **switch register deliberately**:
- **Swap `Claim ↔ Evidence` for `Claim ↔ Feasibility`:** Vision and ambition language (`transformative`, `long-term goal`, `high-impact`) is expected in grants when anchored to concrete feasibility receipts (preliminary data, classical theorem lineage, pilot benchmarks, PI/team track record — **never invented**).
- **First-3-Pages Primacy (Specific Aims / Project Summary):** Reviewers form their mental verdict in the first 1–3 pages. State the concrete gap, central hypothesis, independent aims, expected payoff, and why *this team now* immediately.
- **Four Deadly Grant Anti-Patterns to Catch:**
  1. *Method-as-Aim:* Aim states a technique (`"Run single-cell RNA-seq"`) instead of a scientific question/hypothesis.
  2. *Dominoed Aims:* Aim 2 and Aim 3 completely collapse if Aim 1 fails — design aims with independent fallback value.
  3. *Hedged Central Hypothesis:* Over-hedging the core testable claim so reviewers cannot tell what falsifies it.
  4. *Boilerplate Broader Impacts:* Generic outreach paragraphs detached from the actual research mechanism and local institutional infrastructure.

## 3. Long-Form Fiction, Books & Creative Storytelling

### 3.1 Anti-Convergence Brainstorming (Defeating LLM Averaging)
1. **Human Sparks First:** Extract 2–3 raw user sparks, images, tensions, or `"definitely nots"` *before* pitching polished concepts so LLM defaults don't anchor the room.
2. **Exhaust & Ban the Default Path:** Explicitly name the 3–5 most predictable plot/essay directions *and their shared hidden assumption*, then ban that assumption before generating alternatives.
3. **Two-Stage Selection:** Shortlist for **spark/originality first** (setting feasibility aside), then screen for **structural reality second**.
4. **Reality Premortem (Scrap, Don't Patch):** Stress-test the bare premise with a cold reader; if the core premise breaks, scrap and re-derive rather than bolting on patches.

### 3.2 Narrative Architecture, Pacing & Continuity
- **Five Reader-Reward Channels:** Balance *Transportation* (immersion), *Aesthetic* (prose texture), *Social Simulation* (believable human minds), *Flow* (momentum), and *Curiosity/Prediction* (questions & payoffs). Over-optimizing one (e.g., purple aesthetic prose killing flow) breaks the page.
- **Scene/Sequel & Tension Math:** Track scene outcomes (`yes` / `no` / `yes-but` / `no-and`). Flag 3+ consecutive `yes` outcomes (zero tension), 4+ high-action scenes without a reflective sequel (no breath), or 3+ tidy resolution endings in a row (zero forward pull). Every clue payoff needs an earlier plant; check timeline/travel math and character knowledge boundaries.
- **POV-Bounded Context & Character Agency:** When drafting or auditing a character scene, restrict knowledge strictly to what that POV character actually observed (no omniscient leaks). Audit post-draft for forced plot beats where a character acts out-of-character to serve the outline.
- **Bounded-Scene Fact vs. Authorized-Invention Split:** Before drafting a chapter/scene inside an existing canon, list settled canon facts separately from authorized new details; check every sentence against both so continuity never drifts.
- **Memoir / Personal Essay Protection:** Never strip reflective framing (`"I realized that X"`) into flat declarative assertions (`"X"`) — the speaker's shift in perception *is* the substance.

### 3.3 Scaling Long-Form Drafts & Structural Revision
- **Chapter 1 Voice Pilot:** On multi-chapter books/series, nail Chapter 1's voice, cadence, and register with the author *before* drafting Chapters 2..N.
- **Log Retcons Forward (Don't Backtrack Mid-Draft):** When Chapter 7 discovers a better turn, record the retcon in a lightweight canon ledger and brief Chapter 8+ on the new truth; reconcile earlier chapters in one clean structural pass at the end rather than stalling mid-book.
- **Non-Uniform Length Budgeting & Removability Audit ("Darling-Killing"):** When cutting length, protect openings, turns, and climaxes — cut slack chapters, redundant scenes, and dead subplots instead of uniformly shaving 20% off every scene.
- **Preserve Narrative Texture During Editing:** Use `writing.py scan --surface fiction` (relaxed paragraph/em-dash budgets, zero SaaS legal flags). Never strip evocative imagery, dialogue subtext, or intentional sentence rhythm to mimic corporate plain-English brevity.
