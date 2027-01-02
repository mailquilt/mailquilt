# Spoken-Word Scripts, B2C E-Commerce PDPs & Paid Ads

Spoken-word scripts, consumer product pages, and paid social/search ads obey distinct cognitive, platform, and regulatory physics. Reading an essay aloud sounds robotic; writing a product page like a SaaS spec sheet kills conversion; running cosmetic ad variants starves algorithmic retrieval. *(For non-tech essays, reported features, and creator newsletters, see `blogs-and-editorial.md`.)*

## 1. Spoken-Word Psycholinguistics ("Written for the Ear")

Silent reading and listening run on incompatible cognitive budgets:
- **Pace gap (`~1.69x`):** Adults read nonfiction silently at `238 wpm` (`175–300`) and fiction at `260 wpm`, versus `183 wpm` oral reading (Brysbaert, 2019; `N=18,573` silent / `N=5,965` oral) and **`141 wpm` median live stage pace** (`120–160 wpm` with 10% pause margin). Listeners receive an irreversible audio stream with zero backward eye regressions.
- **Intonation-unit chunking & right-branching SVO syntax:** Natural speech segments into intonation units averaging **`4.84 words`** (at most one new idea per unit; Chafe, 1994). Under Dependency Locality Theory (Gibson, 1998/2000), center-embedded clauses, stacked modifiers, and double negatives overload auditory working memory. Put **subject + verb up front** (short-before-long, right-branching).
- **Why raw LLM scripts sound robotic:** Instruction-tuned models overproduce participial clauses (`481%–527%`), `that`-clauses (`263%–331%`), and nominalizations (`209%–214%`) while suppressing contractions (`60%–63%`) and second-person pronouns (`52%–63%`), collapsing sentence-length CV to `0.15–0.25` vs `0.40–0.70` in human speech (Reinhart et al., *PNAS* 2025). Combined with read-aloud prosody (listeners spot read vs. spontaneous speech at `77%` accuracy; Blaauw, 1995), unedited LLM scripts trigger instant fatigue.
- **Teleprompter pause & delivery notation:** Mark vocal beats with `[BEAT]`, `/`, or line breaks and bold the single stressed word — **never rely on stacked em dashes** to fake spoken pauses.

### Six Broadcast Ear-Stumble Traps (Audit Before Recording)

| Ear-Stumble Trap | Why It Fails Aloud | Spoken-Word Fix |
| --- | --- | --- |
| **Print back-attribution** | `"We're cutting prices 40%," said CEO Maya Lin.` Forces listener to hold an unanchored quote. | Lead with the speaker: `CEO Maya Lin says they're cutting prices 40%.` |
| **Unrounded precision numbers** | `"$1,984,312.40"` overloads echoic memory and breaks vocal rhythm. | Round and verbalize (`"nearly two million dollars"`) unless exact digits carry the punchline *(note intentional rounding when repurposing from written prose)*. |
| **Sibilant / plosive clusters** | Stacked `s/sh/z` spikes 4–10 kHz ear fatigue; hard `p/b` bursts pop mics. | Rewrite `"sixty-six successful subscription systems"` → `"more than sixty recurring plans"`. |
| **Distant anaphors / written pointers** | `"It"`, `"the former"`, `"as mentioned above"` force memory search in linear audio. | Repeat the concrete noun (`"the retention curve"`, `"the refund rule"`). |
| **Multi-thought breath traps** | Sentences past `~20–22` words force mid-clause inhales that fracture meaning. | Cap spoken sentences at `<=20–22` words; mix 3-word punch beats with 18-word right-branching lines. |
| **Formal written lexis** | `"utilize"`, `"commence"`, `"delve"`, `"underscore"` sound alien spoken aloud. | Read aloud at performance speed (NPR Rule #9 / Paul Graham friend test); rewrite every tongue-catch. |

## 2. Script Playbooks by Format

### 2.1 YouTube Long-Form Scripts
- **Realistic retention calibration:** Partner telemetry across `13,784` long-form videos / `302` channels (AIR Media-Tech, Oct 2026) puts median Average Percentage Viewed (APV) at **`27%` for 10–15 min** (top quartile `>=34%`) and **`25%` for 15–60 min** (top quartile `>=32%`). Benchmark against YouTube Studio's own channel band, not folklore `60%` targets.
- **0–30s Hook-to-Packaging Contract (`~55–75` spoken words at `140–150 wpm`; target `>=60%` at `0:30`):** Deliver four jobs seamlessly without robotic timestamp filler — (1) **Frame-1 Click Confirmation** (validate title + thumbnail immediately; zero logo stings, zero `"Hey guys, welcome back"`), (2) **Stakes / Tension** (what breaks or contradicts expectation), (3) **Compressed Proof** (one concrete receipt, never a bio), and (4) **Governing Question** bridging straight into Act 1.
- **Acts 1–3 Long-Form Architecture (Preventing Mid-Video Collapse):** Pick one structural spine before scripting minutes `0:30` to close:
  - *Investigation / Mystery:* Anomaly → Hypothesis 1 (fails) → Deeper constraint → Turning point / proof → Resolution.
  - *Teardown / Case Study:* Surprising outcome → Hidden mechanism → 2–3 escalating receipts (put **2nd-best insight early**, **best insight at climax**) → Trade-off / takeaway.
  - *Build / Experiment:* Goal + constraint → Real failure mid-build → Pivot & test → Result + honest caveat.
  - Chain **nested micro-payoffs every 2–3 minutes** with clean causal transitions (`"but"` / `"therefore"` — never repetitive `"and then"` or fake `"wait, it gets worse"` hype).
- **Two-column scripting & Visual-Carries-the-Noun:** Format as **Spoken VO (left) | Visual Anchor / Text Super (right)**. Never narrate what the viewer already sees on screen (if the B-roll shows a `4.9` pH meter, talk about *why* it matters, not `"as you can see on screen, the pH is 4.9"`). Trigger visual cuts on *new information or emotional turns*, never a mechanical 1.5s timer (MrBeast slowed mid-video cuts from ~38 to ~23 cuts/min to protect story flow).
- **Retention-cliff diagnostics (YouTube Studio graph):** *`0:00–0:30` cliff (`<55%`)* → promise mismatch / preamble; *smooth curve, low impressions* → fix title/thumbnail CTR; *sharp mid-video dip* → cut tangent/jarring sponsor break; *sudden spike* → replay-worthy beat OR confusing wording; *final 20–30s cliff* → delete verbal farewells (`"In conclusion"`, `"Thanks for watching"`).
- **Mid-roll sponsors & end-screen CTAs:** Never put a sponsor inside minute 1. Place 60–90s mid-rolls at `25%–45%` runtime *after* a mini-payoff with required FTC/YouTube disclosure, launching straight into high momentum after. Reserve **8–12s** at the close for **one** problem-extension verbal bridge into the end-screen card — zero stacked like/comment/subscribe begs.

### 2.2 Short-Form Video Scripts (Reels, YouTube Shorts, TikTok)
- **0–3s distribution gate:** `63%` of top-CTR TikTok ads surface their core message/product in `0–3s`; on YouTube Shorts, judge hooks by **`Stayed to watch`** (`70%+` breakout, `~50%` average, `<30%` stall) and **`Engaged views`** (excludes loops).
- **Four mechanical fixes in `0:00–0:02`:** (1) trim all dead air before syllable 1; (2) open *in motion* on a visual result or close-up action; (3) place a **4–7 word hook caption** in the upper safe zone from Frame 1 for sound-off scrollers; (4) cut filler (`"Have you ever wondered..."`).
- **Structure & word count:** One idea, one proof beat, one payoff. At `150–170 wpm`, a **30–45s clip** holds **`75–115` words** (extend to `60–180s` only when substance earns it). Script a purposeful visual shift every `3–5s` as new points land; place payoff at `80%–90%` runtime.
- **Loop endings (`[Disputed]`):** Deleting verbal sign-offs (`"follow for more"`) unambiguously protects completion. Engineered infinite loops have **no controlled proof** of algorithmic bonus (YouTube Engaged views exclude loops); use a loop only when the final line naturally recontextualizes Frame 1.

### 2.3 Podcasts, Interviews, Product Demos & Keynotes
- **Podcasts & Interviews (audio-only):** Half of shows stop at `<=14` episodes (Castbox `674,566` shows); track verified listeners, hours listened, and completion (`80%+` daily briefs, `70%–85%` 15–30m solo, `50%–70%` 45–90m interviews). Because multitasking listeners cannot scan headings, **use explicit verbal signposting** — structural previews (`"There are three causes..."`), topic shifters, mid-stream recaps, emphasis markers (Jung, 2003; Flowerdew & Tauroza, 1995) — paired with a pitch reset and post-cue pause *(explicitly exempt from print anti-signposting rules)*. Cut host small-talk from the first 60s; in multi-speaker interviews, ask single-clause open questions (never 4-part compound questions), reset context briefly after long tangents, and name speakers when shifting turns. For narrative episodes, use Rob Rosenthal's **"e" structure** (cold-open mid-climax → rewind to start → pass through opening scene → resolve).
- **Product Demo Videos:** How-to videos outperform average business video engagement (`74%` vs `43%` at 3–5 min; `82%` under 1 min; Wistia `13M+` videos). Follow the 4-step **JTBD sequence**: (1) `0:00–0:10` Outcome proof on screen; (2) `0:10–0:45` Minimal active-present path (zero menu tours); (3) `0:45–1:15` Live #1 real-world edge-case resolution; (4) One frictionless next step.
- **Keynotes & Talks:**
  - *Slide-vs-speech decoupling:* Never put prose paragraphs or verbatim script sentences on slides (cognitive redundancy split-attention). Place **one visual exhibit, chart, or 3–6 word keyword anchor** on screen (Mayer & Johnson, 2008: `d=0.47–0.70` retention lift) while spoken delivery supplies tension and causal meaning.
  - *Duarte Sparkline (*Resonate*):* Oscillate between **"What Is"** (painful status quo) and **"What Could Be"** (concrete future), alternating evidence and human stories before closing on the vivid Better Future (never a flat summary slide). Budget **`1,250–2,300` words for a 10–18 min talk** at `140 wpm` (`~10%` open, `~75%` body, `~15%` close).

## 3. B2C E-Commerce Product Pages (PDPs) & Consumer Landing Pages

Campaign landing pages convert at `6.6%` median (`4.2%` e-commerce, `11.4%+` top quartile; Unbounce `41K` pages / `57M` conversions, `~83%` mobile), whole-store Shopify CVR sits at `1.3%`, and cart abandonment averages **`70.22%`** (Baymard `50` studies). *(For hero above-the-fold sync, 5-Second/Cloze tests, and A/B power math, see `copywriting-and-conversion.md`.)*

### Five PDP Persuasion & Conversion Disciplines
1. **PDP Persuasion Narrative & Material-to-Benefit Translation (Not Just a Logistics Sheet):** Open with a concrete job-anchored title + 1-line tactile/outcome subtitle (ban `"elevate your daily ritual"` lifestyle fluff). Translate every raw material, ingredient, or spec directly into the lived routine moment (`"260 gsm 17.5-micron merino -> zero collar itch on bare skin, packs flat for four flights"`). For bundles/subscriptions, state exact per-unit math, delivery cadence, and 1-click pause/cancel friction removal right beside the toggle.
2. **Sensory & Linguistic Concreteness:** Increasing linguistic concreteness by `1 SD` raised customer satisfaction **`+9%`** and 90-day spending **`>=+13%`** (Packard & Berger, *JCR* 2021; `1,000+` interactions). Multisensory copy (sight, texture, smell, sound, taste) lifts perceived quality over single-sense copy *only when cognitive load stays low* (Elder & Krishna, *JCR* 2010). Use simple concrete nouns (difficult vocabulary correlates **`-24.3%`** with landing-page CVR; Unbounce).
3. **Baymard Objection-Killing PDP Microcopy (`250,000+` research hrs):**
   - **Scannable Highlights + Spec Table:** Only `22%` of stores format descriptions as scannable highlights — pair concise benefit-anchored highlight bullets with a structured spec table + 3–5 real objection FAQs (care, compatibility, durability, sizing edge cases).
   - **Fit & Sizing Clarity:** `58%` of apparel sites omit vital measurements; publish exact garment measurements, model height/weight/size worn, and candid fit notes (`"Runs narrow in the toe box — size up half a size"`).
   - **Shipping Beside the Buy Box:** `64%` of shoppers check shipping costs on the PDP; state fees, thresholds, and **estimated arrival dates** (never conflate `"ships in 24h"` with `"arrives in 24h"`).
   - **Upfront Returns Policy:** `13%` abandoned checkout over return-policy dissatisfaction; state return window, whether return labels are prepaid/free, and printerless/drop-off options directly under Add to Cart.
4. **60-Minute VoC Review-Mining Protocol (Copyhackers Beachway benchmark: verbatim Amazon review headline lifted CTA clicks `>400%`):** Pull `40–60+` verbatim snippets from your reviews, 2 rivals, support tickets, and ad comments — prioritize **2-, 3-, and 4-star reviews** (remember J-shaped selection bias — use as a *phrase/hypothesis bank*, never market-share stats). Copy **word-for-word** without LLM sanitization; map `Motivators` → cold hooks, `Objections` → PDP microcopy/retargeting, verifying every claim against fulfillment and FTC typicality.
5. **FTC Consumer Reviews Rule (`16 CFR Part 465`, effective Oct 2024; up to `$53,088` civil penalty per knowing violation):** `§ 465.2` bans fake/AI-fabricated reviews or altering a real quote's meaning; `§ 465.4` bans sentiment-conditioned incentives (Google Maps bans *any* incentive/gating); `§ 465.5` requires disclosure on insider/employee/relative reviews; `§ 465.6` discloses brand-owned comparison sites; `§ 465.7` bans sentiment-biased suppression; `§ 465.8` bans bought bot engagement.

## 4. Paid Social & Search Ads (Meta, TikTok, YouTube ABCD, Google RSAs)

### 4.1 Awareness-Matched Hooks & Native Ad Copy Craft
Match the opening angle to Schwartz Awareness (`Unaware` = story/symptom curiosity; `Problem-Aware` = validate pain + educate; `Solution-Aware` = contrast mechanisms; `Product-Aware` = demo + VoC proof + objection kill; `Most-Aware` = clean offer & guarantee) — **never output mechanical awareness labels inside live ad copy**:
- **Meta Primary-Text `125`-Char Fold:** Everything before `"...See more"` (~125 characters on mobile) must carry the concrete pain, contrast, or proof hook; follow with 2–3 short concrete beats and one clear offer/CTA.
- **UGC 3-Beat Video Script (Anti-Brand-Polish):** (1) `0–3s` **Real-Life Friction Moment** in plain first-person speech (never an announcer voice), (2) `3–18s` **Hands-On Mechanism Demo** showing texture/use/before-after honestly, (3) `18–30s` **Skeptic-Killing Proof + Risk Reversal** (`"30-night empty-jar refund"`).
- **Static Ad Visual-vs-Headline Hierarchy:** Put **1 bold 4–8 word claim or Us-vs-Them visual** on the image (readable at phone thumb size) and let primary text handle specifics — never duplicate the exact headline verbatim across image, primary text, and link headline.
- **TikTok Native Cadence:** Match creator-camera directness; cut corporate taglines, studio polish clichés, and brand-first intros.

### 4.2 Meta & TikTok Algorithmic Physics & Fatigue
- **Benchmarks & 4-Step Diagnostics:** Meta cold-feed 3s Hook Rate `18%–28%` (Reels `24%–36%`, retargeting `30%–45%`); cross-industry Link CTR `1.18%` (e-com `2.51%`). Creative winners are rare (`3.85%` hit rate across Motion's `578,750` creatives / `$1.29B` spend). Diagnose sequentially: **`Hook (0–3s) -> Watch (15s hold) -> Click (outbound CTR) -> Convert (LP alignment)`**.
- **Placement physics:** Stories split videos past `15–16s` into multi-card taps — land brand, product, and core promise inside `0–15s` with burned-in mobile captions.
- **Meta Andromeda Conceptual Diversity & Early Fatigue:** Andromeda collapses cosmetic headline/crop variants into shared learning. Diversify across **persona, pain point, awareness level, proof angle, and native format** (demo, founder, UGC, comparison). Conversion drops **`~45%` after 4 repeated exposures** (Meta), and winners decay via falling spend share (`-32%`) and **rising CPM (`+23%`)** *before* Link CTR falls (Biddyco 23-brand dataset).

### 4.3 YouTube ABCD Ads, Google Search RSAs & Message Match
- **YouTube ABCD (Kantar Link AI `11,000` ads: `+30%` short-term sales likelihood, `+17%` brand lift; 95% sound-on, 5s skip):** **Attention** (tight framing, `2+` shots in `0–5s`, faces to camera) → **Branding** (visual + spoken brand inside `0–5s`) → **Connection** (functional proof + one emotional lever) → **Direction** (explicit VO + onscreen CTA card).
- **Google Search RSAs (Optmyzr `~20K` accounts; Adalysis `~1M` ad groups):**
  1. **Ignore Google's `"Ad Strength"` badge** — it grades asset permutation count, not CPA or ROAS.
  2. Write a **non-redundant headline matrix** (split slots cleanly across: 3 exact-intent/category headlines, 3 differentiated mechanism/benefit headlines, 2 concrete proof/metric headlines, 2 friction-killing offer/CTA headlines) so pinned combinations never repeat the same claim twice.
  3. Keep headlines **`<20` characters in Sentence case** (beat Title Case on CTR `13.35%`, CVR `12.50%`, ROAS `346.30%`), target **`61–70` char descriptions** (`81–90` chars hurt CPC/CPA), and use **partial pinning** (2–3 core intent headlines in Pos 1; unpinned `15x4` RSAs spawn `50,235` combinations that starve statistical power).
- **Post-click Message Match (Oli Gardner):** Mirror the ad's exact headline promise, offer terms, and primary visual above the landing-page fold.

### 4.4 Regulated Vertical Compliance (Health, Beauty, Finance)

| Vertical | Governing Standard | High-Risk Triggers (Avoid) | Compliant High-Converting Pivot |
| --- | --- | --- | --- |
| **Health & Supplements** | FTC Health Products Compliance Guidance (Dec 2022; CARSE); BBB NAD (`~40%` caseload). | Disease cure/prevention claims; animal/in-vitro or ingredient-only studies claimed for finished product; `"results not typical"`. | Back objective health claims with randomized, double-blind human RCTs on exact marketed dose/formula; otherwise highlight sensory taste/texture, dosages, third-party testing, and routine support. |
| **Beauty & Cosmetics** | FDA FD&C Act `§ 201(i)` vs `§ 201(g)(1)` + MoCRA; Meta Personal Attributes & Body-Image policies. | Structure/function drug words (`"repairs collagen"`, `"stimulates cell renewal"`, `"treats acne/rosacea"`, `"anti-inflammatory"`, `"cosmeceutical"`); zoomed-in flaws; `"Do you have acne?"`; anti-aging before/afters. | Anchor strictly in appearance (`"hydrates and smooths the look of fine lines"`); film texture/ritual on healthy skin; shift `"your"` to the routine (`"your evening routine"`). **Audit shared customer reviews — they legally count as brand claims.** |
| **Finance & Earnings** | Meta Special Ad Categories (Financial Products & Services); Google G2RS verification + national regulators (RBI/SEBI/FCA); FTC Earnings rules. | Implied distress (`"Are you buried in debt / bankrupt?"`); atypical income/return screenshots; launching without G2RS verification. | Complete G2RS verification matching regulator registries; frame copy around product mechanics, clear APR/fee terms, and practical utility. |

## 5. Six Debunked Myths & Six Disputed Operational Tradeoffs

### Debunked Myths (Canonical Reference — Do Not Repeat or Optimize For)
1. **"8-second goldfish attention span":** Fabricated 2015 citation (BBC *More or Less*, 2017). Real data is Gloria Mark's **47-second self-interrupted screen switch** (high-choice *filtering*, not inability to watch 2-hour films).
2. **"Zeigarnik Effect doubles memory for open loops":** Refuted by Ghibellini & Meier's 2025 meta-analysis (`59` studies, `0.99` recall ratio; `d=0.15`). Only **Ovsiankina resumption pull (`~67%`)** holds — and *only* after prior viewer involvement.
3. **"Target 6th–8th grade Flesch-Kincaid":** Competing formulas diverge by 2–3 grades (Zhou et al., 2017); mechanically chopping sentences destroys cohesion without raising comprehension (Jarrett & Redish, 2019). Cut jargon and run read-aloud tests instead.
4. **"1.5-second cuts + infinite loops guarantee viral Shorts":** Rapid-cut copycats trigger fatigue; YouTube excludes loops from Engaged views and AVD/APV.
5. **"Google RSAs need 'Excellent' Ad Strength":** Measures asset permutation volume, not CPA/ROAS.
6. **"Audiences always spot AI writing":** Blind lay readers detected AI poetry *below chance* (`46.6%`, Porter & Machery, 2024), yet explicit AI disclosure triggers a **`-6.2%` authenticity penalty** (Raj et al., 2026, `N=27,491`). Your moat is proprietary proof, lived stakes, and direct audience trust.

### Six Disputed Tradeoffs (`[Disputed]` — Resolve by Context)

| Tradeoff | Operational Resolution Rule |
| --- | --- |
| **1. Curiosity Gap vs. Clickbait Trust Loss** | **Specificity over hype:** Open bounded, concrete gaps (`"The 1 setting costing $400/mo"`), never vague teasers (`"You won't believe #3"`). Clickbait formatting damages credibility *most* on factually accurate content (Craig et al., *PLoS ONE* Nov 2026). |
| **2. Verbatim Teleprompter vs. Bulleted Speech** | **Hybrid scripting:** Script verbatim (written for the ear) your `0–30s` hook, transitions, stats/disclaimers, and closing bridge; deliver middle examples from tracked bullets or rehearse aloud with a voice-following prompter. |
| **3. Short Punchy vs. Long Story Ads/Pages** | **Match length to belief gap:** Shoot one master and cut 3 lengths (`9–15s` Stories/retargeting; `20–45s` demos; `45–90s` cold high-consideration). Judge by Cost Per Purchase / Paid Sign-Up, never raw hold rate. |
| **4. Vulnerability vs. Cringe Oversharing** | **Competence first, scars-not-wounds second:** Establish mastery before admitting a flaw (Pratfall Effect hurts unproven speakers; Bazarova 2012); share processed lessons framed for the audience's takeaway. |
| **5. Open-Loop Retention vs. Frustration** | **Nested hook-deliver cycles:** Hold one macro question across the piece while closing micro-loops every `60–120s` with genuinely earned payoffs. |
| **6. AI Ideation Support vs. Homogenization / Trust** | **Human-first, AI-audit pipeline:** Gather primary reporting, lived scenes, and verbatim VoC *before* prompting; use AI to cluster raw research and flag bloat, never to draft your opening hook or voice. |
