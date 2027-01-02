# UX Microcopy, Product Writing, Accessibility, Tone & Social Media

Interface copy, product states, and social dispatches operate under tight character budgets and high emotional stakes. Every string must communicate exact system state without jargon, fake cheerfulness, or hidden traps. *(For newsletters/Substack long-form dispatches, see `blogs-and-editorial.md`; for formal PRDs/specs, see `technical-docs-and-specs.md`; for executive memos, see `executive-business-and-crisis.md`.)*

## 1. UX Microcopy Patterns, State Honesty & Budgets

Follow the 4-pass microcopy order (**Purposeful → Concise → Conversational → Clear**), keeping natural articles/prepositions so strings never turn telegraphic. **Keep em dashes at `0` in UX labels, buttons, errors, and tooltips.**

| Element | Standard Pattern | Length Budget | Non-Negotiable Rules |
| --- | --- | --- | --- |
| **Buttons / Actions** | `[Verb] [object]` (`Save changes`, `Delete workspace`) | 2–4 words (`15–25` ch) | Read each label alone. `"Send"` must send; `"Save"` must save. Leave price, count, and pitch *outside* the button unless they change the action. Never use `"OK"`, `"Yes"`, `"Submit"`, or `"Click here"`. |
| **Headings / Modal Titles** | `[Action] [result]` or direct question | 3–6 words (`<=40` ch) | Match the triggering button label so users confirm they landed in the right dialog. |
| **Empty States** | `[Why empty]` + `[What appears here]` + `[2 clear paths]` | 1–2 short sentences | Never leave an unexplained blank grid. Offer two paths: connect real data OR explore preloaded demo data. |
| **Error Messages** | `[What failed]. [Why]. [Smallest concrete fix].` | `12–18` words incl. fix | Zero user blame. Never `"Error 400"` or `"Invalid input"`. Pair payment failures with explicit reassurance (`"You haven't been charged"`). Validate inline after field exit and **never clear typed input**. Say plainly when cause/result is unknown; **never assume success**; name affected items on retry (`Retry 3 failed uploads`). |
| **Destructive Dialogs** | Name exact object + irreversible consequence + matching verb button | 1–2 sentences | Name what disappears (`"Delete production-db and 14 backups"`), state whether recovery is possible, provide an obvious safe exit, and match the confirm verb (`Delete workspace`, never `Confirm`). |
| **Forms & Tooltips** | Persistent top labels + upfront constraints | Short hint `<=12w` | Mark **both** required and optional fields (Baymard: `32%` miss required fields when only optional ones are labeled). Use auto-formatting masks; add inline visual hints (`CVV`/`CID`); place risk reversals beside submit. Never use placeholder-only labels. |
| **Onboarding & First-Run** | `[What you'll finish]` + `[Time/step count]` + `[Safe skip]` | 1–2 short sentences | Orient around the user's first concrete win, never a 7-step feature tour. Show progress (`Step 2 of 3`) and let users explore without mandatory setup walls. |
| **Loading, Async & Partial Failures** | `[Active operation]` + `[Scope/ETA if >5s]` + `[Safe cancel/retry]` | `4–14` words | Never hang on a silent spinner past 5s (`"Indexing 1,400 rows..."`). On partial batch failures, name exact succeeded vs. failed counts (`"18 sent, 2 failed"`) and retry only the failed subset. |
| **Upgrade, Paywall & Quota Limits** | `[Exact limit reached]` + `[What still works]` + `[Clear unlock path]` | 1–2 sentences | Never block existing data silently or confirmshame (`"No thanks, I prefer slow deploys"`). State exact usage (`"500 / 500 monthly sends used"`), what keeps working, and exact tier cost before clicking upgrade. |
| **Notifications & Banners** | `[Event]` + `[Impact/scope]` + `[1 action or dismiss]` | `<=20` words | Reserve persistent banners for degraded service, billing holds, or breaking deadlines — never promotional clutter. Never auto-dismiss errors that require reading or copying an ID. |
| **AI-Feature UX Copy** | `[Capability scope]` + `[Source ground]` + `[Human override]` | Crisp, literal | Avoid fake personhood (`"I'm thinking!"` / `"I feel sure..."`). State calibrated uncertainty and link sources directly; make outputs editable/reversible and give a plain manual fallback when generation fails. |
| **CTAs vs. Calls to Value** | Mid-funnel CTV (`"I want to ____"`) → Final UX action (`<=3w`) | 2–4 words | Mid-funnel: `"See live sandbox"`, `"Get benchmark PDF"`. Final commitment: `"Create free account"`, `"Pay $25/mo"`. Obey NN/g's Link Promise — load the promised asset immediately. |
| **Data / Chart Copy** | Main finding + denominator check | 1–2 sentences | State the main finding; explain when counts and rates diverge; verify denominators; round once from raw counts; leave secondary numbers in the chart. |

## 2. Tone & Humor Calibration (The 5 Strict Red Zones)

Evaluate tone along **NN/g's four spectra** (defined canonically in `craft-and-anti-slop.md`: **Formal ↔ Casual**, **Serious ↔ Funny**, **Respectful ↔ Irreverent**, **Matter-of-fact ↔ Enthusiastic**). Brand **voice** stays constant; **tone** shifts to match emotional stakes.

Subtle wit works only in low-stakes moments (friendly onboarding, changelog sign-offs). **Humor is strictly forbidden in five red zones:** (1) Billing, invoices & payment failures; (2) Security incidents & privacy disclosures; (3) Production outages & postmortems; (4) Destructive actions & data deletion; (5) Legal terms, pricing ceilings & compliance docs. *Mailchimp tie-breaker:* **"If you're unsure, keep a straight face."**

## 3. Accessibility, Localization & Copy–Design Alignment

- **Screen-Reader Mechanics (WCAG 2.2):**
  - Write field errors so linear announcement (`Field label` + `Error text`) reads coherently together; ban context-free `"this"`/`"that"`.
  - Meet WCAG SC 2.4.4 (Level A) and target SC 2.4.9 (Level AAA): every link label must stand alone out of context (`"Review our SOC 2 security overview"`, never `"Read more"` or `"Click here"`).
  - Never rely on color or layout position alone (`"click the green button on the left"` → pair color + icon + explicit label).
  - Check images for descriptive `alt` text (essential for both screen readers and LLM agents).
- **Typography & Reading Load:** Optimal body line length **`50–75` characters** (`max-width: 65ch` desktop; `30–50` CPL mobile; WCAG SC 1.4.8 `<=80` CPL), `>=16px` body, line-height `>=1.5`, left-aligned, contrast `>=4.5:1` body / `>=3:1` large text in **both light and dark modes**.
- **Localization & Global English:** Plan UI expansion headroom (**German `+30–40%`**, French/Spanish `+15–20%`, Italian/Portuguese `+20–25%`; **`150–200%` width budget for buttons**). Ban culturally opaque idioms (`ballpark`, `back burner`), ableist metaphors (`crazy`, `crippled`, `blind eye`, `sanity check`), condescending difficulty words (`simply`, `just`, `it's easy`), and ambiguous temporal words (`once`, `since`). Match target-locale formality register deliberately (e.g., consistent `du` vs. `Sie` in German).
- **Copy–Design–Product Alignment:** Enforce **Message Match** verbatim from ad/SERP/email → landing hero → signup → first-run screen (`69%` of B2B buyers notice contradictions). Keep dedicated campaign landing pages near a **1:1 attention ratio**. Draft copy hierarchy *before* locking wireframes.

## 4. Developer Tickets & Lightweight Team Updates

- **Bug Tickets & Engineering Replies:** Title = concrete outcome/symptom. Answer first in PR/issue replies; drop boilerplate empathy; vary review comment lengths (some are `"nit: typo"`); empty `"N/A"` beats padded template prose.
- **Lightweight Team 3P Updates:** Calibrate to a `30–60s` scan (**Progress / Plans / Problems**); lead with blockers or asks; never recap agreed context in thread replies. *(For full PRDs/RFCs, use `technical-docs-and-specs.md`; for org-wide decision memos, use `executive-business-and-crisis.md`.)*

## 5. Social Media & Zero-Click Ghostwriting (`--surface social`)

### 5.1 Extraction Gate & Anti-Slop Bans
- **Extraction Gate (Refuse to Invent Thought Leadership):** Require concrete raw material *before* drafting — at least **1 real scene, metric, commit, or failure**, **1 non-obvious insight**, and **1 specific mechanism**. Never fabricate `"I learned this the hard way last week"` stories.
- **Four Hard Social Anti-Slop Bans:**
  1. **No LinkedIn broetry:** Never format every sentence on its own blank line (`1-line staggered spacing`) to manufacture fake profundity. Group related thoughts into clean `2–3` line visual blocks.
  2. **No fake-anecdote / humblebrag hooks:** Ban `"I fired my top performer today..."`, `"Unpopular opinion:"` paired with safe consensus, and `"Everyone is talking about X. Nobody is talking about Y."`
  3. **No engagement-bait closers:** Ban `"Agree? 👇"`, `"Thoughts?"`, `"Repost to help your network"`, and `"Comment 'GUIDE' and I'll DM you"` unless explicitly requested as a campaign mechanic.
  4. **No padded X threads:** Never stretch one 2-sentence observation into a 9-tweet thread padded with `"1/ Here's why 🧵👇"` and `"9/ Like & bookmark this!"`. If it fits in one post, ship one post.
- **Protect Engineered Hooks:** Use the 5 Hook Levers and Cross-Cultural *réactance* calibration (`craft-and-anti-slop.md`); when scrubbing body prose, protect the structural tension of the opening hook.

### 5.2 Platform-Native Playbooks & Four Proven Post Archetypes
- **LinkedIn (`210`-char `"See more"` fold):** Land the concrete anomaly, receipt, or sharp claim inside the **first 2 lines (`~140–210` chars)** before the truncation fold. Target `120–250` words of tight substance, use custom charts/code screenshots (never auto link-preview cards), keep links out of main copy (or `~4–5` value posts per `1` link), and **never use Unicode mathematical bold/italic** (breaks screen readers — caught by `writing.py scan`).
- **X / Twitter:** Single standalone posts (`<=280` chars or concise long-form notes) beat bloated threads. Only thread (`3–6` posts max) when each post carries an independent receipt (chart, trace, before/after). Lead Post 1 with the conclusion + exhibit, never `"A thread 🧵"`.
- **Hacker News / Reddit (`Show HN` / `Launch HN` / Practitioner Subreddits):** Flat factual title (`"Lessons from a 6-month SQLite WAL bug"`), zero marketing adjectives, barrier-free access without signup walls. For **Show HN / Launch HN** top comment: (1) introduce yourself in 1 sentence, (2) 1 flat sentence on what it does, (3) why the underlying technical problem is genuinely hard, (4) architecture & honest trade-offs/limitations, (5) transparent pricing + barrier-free demo; stay online `3+` hours answering critiques non-defensively; never solicit upvotes.
- **Four Concrete Zero-Click Post Archetypes:** (1) *Teardown* (1 specific system/page failure + root fix), (2) *Single Receipt / Chart* (1 dated metric + why it surprised you), (3) *Before → After* (real code/copy/query diff + concrete delta), (4) *Candid Failure* (what broke, exact cost, systemic fix — competence first, scars not open wounds).
- **Formatting Hygiene:** When pasting Markdown into GitHub Gists, Discussions, or chat, strip raw YAML frontmatter and wrap Markdown-containing code blocks in a 4-backtick outer fence.
