# UX Microcopy, Product Writing, Accessibility, Tone & Social/Newsletters

Interface copy, product specs, and social/newsletter dispatches operate under tight character budgets and high emotional stakes. Every string must communicate exact system state without jargon, fake cheerfulness, or hidden traps.

## 1. UX Microcopy Patterns, State Honesty & Budgets

Follow the 4-pass microcopy order (**Purposeful → Concise → Conversational → Clear**), keeping natural articles/prepositions so strings never turn telegraphic.

| Element | Standard Pattern | Length Budget | Non-Negotiable Rules |
| --- | --- | --- | --- |
| **Buttons / Actions** | `[Verb] [object]` (`Save changes`, `Delete workspace`) | 2–4 words (15–25 ch) | Read each label alone. `"Send"` must send; `"Save"` must save. Leave price, count, and pitch *outside* the button unless they change the action. Never use `"OK"`, `"Yes"`, `"Submit"`, or `"Click here"`. |
| **Headings / Modal Titles** | `[Action] [result]` or direct question | 3–6 words (≤40 ch) | Match the triggering button label so users confirm they landed in the right dialog. |
| **Empty States** | `[Why empty]` + `[What appears here]` + `[2 clear paths]` | 1–2 short sentences | Never leave an unexplained blank grid. Offer two paths: connect real data OR explore preloaded demo data. |
| **Error Messages** | `[What failed]. [Why]. [Smallest concrete fix].` | 12–18 words incl. fix | Zero user blame. Never `"Error 400"` or `"Invalid input"`. Pair payment failures with explicit reassurance (`"You haven't been charged"`). Validate inline after field exit and **never clear typed input**. Say plainly when the cause or result is unknown; **never assume success**; name affected items on retry buttons (`Retry 3 failed uploads`). |
| **Destructive Dialogs** | Name exact object + irreversible consequence + matching verb button | 1–2 sentences | Name what disappears (`"Delete production-db and 14 backups"`), state whether recovery is possible, provide an obvious safe exit, and match the confirm button verb (`Delete workspace`, never `Confirm`). |
| **Forms & Tooltips** | Persistent top labels + upfront constraints | Short hint ≤12w | Mark **both** required and optional fields (Baymard: 32% miss required fields when only optional ones are labeled). Use auto-formatting input masks; add inline visual hints on confusing inputs (`CVV`/`CID`); place risk reversals beside the submit button. Never use placeholder-only labels. |
| **CTAs vs. Calls to Value** | Mid-funnel CTV (`"I want to ____"`) → Final UX action (≤3w) | 2–4 words | Mid-funnel: `"See live sandbox"`, `"Get benchmark PDF"`. Final commitment: `"Create free account"`, `"Pay $25/mo"`. Obey NN/g's Link Promise — load the promised asset immediately; never confirmshame (`"No thanks, I prefer slow deploys"`). |
| **Data / Chart Copy** | Main finding + denominator check | 1–2 sentences | State the main finding; explain when counts and rates move apart; verify denominators; round once from raw counts; leave secondary numbers in the chart. |

## 2. Tone & Humor Calibration (The 5 Strict Red Zones)

Evaluate tone along **NN/g's four spectra** (Formal vs. Casual, Serious vs. Funny, Respectful vs. Irreverent, Matter-of-fact vs. Enthusiastic). Brand **voice** stays constant; **tone** shifts to match the reader's emotional stakes.

Subtle wit works in low-stakes moments (POV essays, friendly onboarding, changelog sign-offs). **Humor is strictly forbidden in five red zones:**
1. **Billing, Invoices & Payment Failures** (maximum precision, zero jokes).
2. **Security Incidents & Privacy Disclosures** (calm, factual, direct).
3. **Production Outages & Postmortems** (plain apology + exact engineering root cause).
4. **Destructive Actions & Data Deletion** (plain object + irreversible consequence).
5. **Legal Terms, Pricing Ceilings & Compliance Docs** (unambiguous, translatable English).

*Tie-breaker (Mailchimp):* **"If you're unsure, keep a straight face."**

## 3. Accessibility, Localization & Copy–Design Alignment

- **Screen-Reader Mechanics (WCAG 2.2):**
  - Write field errors so linear announcement (`Field label` + `Error text`) reads coherently together; ban context-free `"this"`/`"that"`.
  - Meet WCAG SC 2.4.4 (Level A) and target SC 2.4.9 (Level AAA): every link label must stand alone out of context (`"Review our SOC 2 security overview"`, never `"Read more"` or `"Click here"`).
  - Never rely on color or layout position alone (`"click the green button on the left"` → pair color + icon + explicit label).
  - Check images for descriptive `alt` text (essential for both screen readers and LLM agents).
- **Typography & Reading Load:** Optimal body line length **50–75 characters** (`max-width: 65ch` desktop; 30–50 CPL mobile; WCAG SC 1.4.8 ≤80 CPL), ≥16px body, line-height ≥1.5, left-aligned, contrast ≥4.5:1 body / ≥3:1 large text in **both light and dark modes** (light mode yields higher reading acuity for normal vision; offer a crisp toggle on docs/blogs).
- **Localization & Global English:** Plan UI expansion headroom (**German +30–40%**, French/Spanish +15–20%, Italian/Portuguese +20–25%; **150–200% width budget for buttons**). Ban culturally opaque idioms (`ballpark`, `back burner`), ableist metaphors (`crazy`, `crippled`, `blind eye`, `sanity check`), condescending difficulty words (`simply`, `just`, `it's easy`), and ambiguous temporal words (`once`, `since`). Match target-locale formality register deliberately (e.g., consistent `du` vs. `Sie` in German).
- **Copy–Design–Product Alignment:** Enforce **Message Match** verbatim from ad/SERP/email → landing hero → signup → first-run screen (69% of B2B buyers notice contradictions). Keep dedicated campaign landing pages near a **1:1 attention ratio**. Draft copy hierarchy *before* locking wireframes.

## 4. Product / PM Docs, Internal Comms & Developer Tickets

- **PRDs & 1-Pagers:** State the concrete user problem, measurable success metric, explicit **Non-goals**, constraints, dependencies, and edge-case states (empty, loading, error, permissions) — zero vague adjectives (`"intuitive"`, `"seamless"`).
- **Bug Tickets & Engineering Replies:** Title = concrete outcome/symptom. Answer first in PR/issue replies; drop boilerplate empathy; vary review comment lengths (some are `"nit: typo"`); empty `"N/A"` beats padded template prose.
- **Internal Comms (3P Updates, Memos, Newsletters):** Calibrate depth to audience size (30–60s scan for team 3P: Progress / Plans / Problems; scannable decision-first bullets for org-wide updates). Lead with the decision or ask; never recap agreed context in thread replies.

## 5. Social Media, Newsletters & Ghostwriting

- **Extraction Gate (Refuse to Invent Thought Leadership):** Before ghostwriting LinkedIn, X, or Substack posts, require concrete raw material — at least 1 real scene/metric/event, 1 non-obvious insight, and 1 specific mechanism. Never fabricate `"I learned this the hard way last week"` anecdotes.
- **Protect Engineered Hooks:** When running an editing/anti-slop pass over social or newsletter copy, scrub the body prose while protecting the structural tension of the engineered opening hook.
- **Platform-Native Constraints:**
  - *LinkedIn / X:* Native zero-click posts (one sharp chart, before/after rewrite, or candid failure per post); short scannable paragraphs on mobile; **never use Unicode mathematical bold/italic** (breaks screen readers — caught by `writing.py scan`); keep external links out of main copy or follow a ~4–5 value posts per 1 link ratio.
  - *Substack / Newsletters:* Treat subject line + preview text as a complementary pair (never repeat the subject in preview text). Keep code blocks ≤10 lines in email-first dispatches (longer blocks belong on the web version). Deliver a complete insight inside the inbox without forcing a click.
  - *Formatting Hygiene:* When pasting Markdown into GitHub Gists, Discussions, or chat, strip raw YAML frontmatter and wrap Markdown-containing code blocks in a 4-backtick outer fence.
