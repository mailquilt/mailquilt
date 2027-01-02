# Technical Documentation, Specs, ADRs, Runbooks, Changelogs & Dual Human + AI-Agent Docs

Engineering documentation now serves two first-class consumers simultaneously: human engineers (`58.9%` cite official docs as #1 learning source; Stack Overflow Oct 2026, `n>30,000`) and AI coding agents (crossing `>50%–80%` of hosted-docs HTTP traffic by late 2026; Mintlify telemetry across `20,000+` sites). Docs fail when they drift from `HEAD`, scatter exceptions across pages, ship untested snippets, hide content behind client-side JavaScript, or bloat `AGENTS.md` with auto-generated directory dumps.

## 1. Empirical Reading & Abandonment Spine

- **Accuracy & disambiguation beat visual polish:** Across `323` IBM professionals (`72` APIs, Uddin & Robillard, *IEEE Software* 2015), content defects — **ambiguity (`51.9%` #1 budget priority)**, incompleteness, incorrectness — caused API abandonment, whereas presentation smells received **`0%`** top-priority votes. Stack Overflow 2026 (`n=12,374`) confirms top barriers are incomplete info (`63%`), head-trapped tribal context (`61%`), and outdated info (`56%`).
- **Examples are non-negotiable:** In Sohan et al. (*VL/HCC* 2017; `n=26`, `539` REST calls), engineers without usage examples omitted required `Content-Type` headers in **`14 of 15`** attempts and failed complex tasks (`p=0.0003`) vs. engineers given just 3 explained examples. Concise inline explanations paired with code matter as much as the code itself (Nasehi et al., *ICSM* 2012).
- **Opportunistic foraging & concepts-on-demand:** Developers spend `~19%` of prototyping time foraging online (`78%` reminding vs `22%` learning), copy-pasting and running code **within 90 seconds** before reading prose (Brandt et al., *CHI* 2009), and `5 of 11` engineers in eye-tracking trials spent `0%–5.6%` on standalone Concept pages even when missing concepts caused later bugs (Meng et al., 2019/2020). Embed concise **concepts on demand** inside task snippets and link outward to deep explanations.
- **Co-locate preconditions, limits & exceptions at the point of action:** Across `11,000+` agent journeys on `20+` docs sites (Mintlify/Ora, Dec 2026), agents missed critical facts **`8.5x` more often** when exceptions lived on another page (`27.5% vs 0%`), two pages disagreed (`22% vs 3%`), or limits lived only in generated API references (`16% vs 2%`).
- **Errors are primary documentation portals:** Developers spend `13%–25%` of debugging time reading error messages (Barik et al., *ICSE* 2017). Bind every machine-readable error code directly to structured remediation docs (Rust `rustc --explain E0382`, Twilio `more_info`, Stripe `code + doc_url + request_log_url`, RFC 9457).

## 2. Epistemic Spine & 5-Kind Edit Rules

Before writing or editing any technical doc:
1. **Read first, then write:** Inspect up to 2 sibling docs and existing directory conventions (`.adr-dir`, `docs/adr/`, numbering, headings) before applying defaults. Extend the owning doc rather than spawning a rival; update directory `README.md` when adding files.
2. **State the 1-line checkpoint:** `Kind | Audience | Purpose | Non-goals`.
3. **Rule Precedence:** `Truth & safety > Active doc-type exception > Hard rules > Repo conventions > Style preferences`.
4. **5-Kind Classification — Never Blindly "Update Docs to Match Code":**

| Document Kind | Examples | What Happens When Code & Doc Disagree? |
| --- | --- | --- |
| **Normative** | Specs, SLAs, security policies, API contracts | **Do NOT silently weaken the doc to match buggy code.** Record the violation / file an issue, or confirm an explicit contract change first. |
| **Descriptive** | Architecture guides, READMEs, tutorials, overviews | Update the doc to match verified `HEAD` code (and run `writing.py drift`). |
| **Historical** | Accepted ADRs, reviewed postmortems, past changelog releases | **Append-only / immutable.** Never rewrite history; add a dated `Superseded by` link or follow-up addendum. |
| **Runbook** | Incident procedures, migrations, deploy checklists | Verify against a **real run**; label unrun branches explicitly as `DRAFT (unverified)`. |
| **Reference** | CLI flags, config keys, wire schemas, error codes | Ground 100% in source/serializer/generated OpenAPI — never hand-duplicate generated field tables. |

5. **Evidence Tiers & Lifecycle States:** Label load-bearing figures as `Measured` (pinned commit/date), `Sourced` (`file:line` or primary doc), or `Estimated`. Distinguish `written`, `shipped`, and `externally verified` — write `"PASS (checked X and Y)"`, never a bare checkmark. Pin version & freshness metadata (`applies_to`, `api_version`, `last_verified` / `reviewed: YYYY-MM-DD`) at the top of reference/quickstart/migration pages. Use `[source wanted: <what>]` rather than inventing citations.

## 3. Diátaxis as an Authoring Compass (And Its 4 Real-World Failure Modes)

Use Diátaxis's four intents (**Tutorials** = guided safe learning; **How-to Guides** = imperative task steps; **Reference** = neutral exact specs; **Explanation** = architecture/trade-offs) as a *writing compass*, not a rigid 4-folder prison:
1. **Deep quality != functional quality:** Reorganizing stale docs into 4 folders shuffles broken content. Fix OpenAPI generation, compiled doctests, and link CI *first*; refactor incrementally.
2. **Category collapse on languages/frameworks (Hillel Wayne, 2023):** Django's `"Using Django"` explanation PDF ballooned to `500` pages vs `70` Tutorials; Python and *The Rust Book* require sequential textbooks weaving concept, code, and syntax (note: targeted prose rewrites on *The Rust Book*'s quiz telemetry lifted accuracy `+20%` across `10/12` items; Crichton & Krishnamurthi, 2024).
3. **Missing operational genres:** Pure Diátaxis omits Conceptual Overviews, Router/Landing Pages, Copy-Paste Snippets, Changelogs, Branching Troubleshooting Trees, and Unsupported Configurations. Follow Cloudflare's model: operationalize concrete content types (`Overview`, `Get started/`, `How-to`, `Configuration`, `Reference`, `Troubleshooting`, `Changelog`, `Reference architecture`) while keeping page intent crisp.
4. **Fragmentation penalty:** Never banish critical limits, preconditions, or caveats out of task pages into Reference/Explanation alone — restate governing constraints inline (**strategic redundancy**) and link outward.
- **Learning-Graph Invariant:** Every concept must be a declared prerequisite or introduced before any later section leans on it (zero forward-mention cycles).

## 4. Document-Type Playbooks & Operational Contracts

### 4.1 Quickstarts, Tutorials, Explanations, End-User Help Centers & READMEs
- **Quickstarts & Zero-Friction TTFHW:** Remove credential walls before the first working call (`<5` min target via embedded/ephemeral sandboxes; measure provisioning and post-auth first meaningful call separately). Pass the **60-Second Cold-Reader Test**: (1) what it does + neighboring capability it is *not* for, (2) why use it + honest limitations, (3) pinned install + complete ellipsis-free runnable snippet with expected `stdout` (verified in a clean temp dir, or logged in `GAP`), (4) inline common-first-call error triage table + where to go next.
- **Tutorials (Pedagogical Craft — Not Command Checklists):** Teach by doing along **one unbroken safe path** with zero mid-tutorial branching tangents (`"Or if you prefer Kubernetes..."`). State exact starting state + end state upfront, **narrate state transitions** (`"Saving this file registers the webhook route; next we'll trigger a test event"`), and insert explicit **verification checkpoints** every 2–3 steps so a stuck learner knows the exact step that failed.
- **Conceptual / Architecture Explanations (Mental Model First):** Open with the **governing mental model and invariants** (what problem shape forced this design), trace one concrete end-to-end data/control flow (including the failure path!), and close with explicit architectural trade-offs and rejected alternatives. Never turn an Explanation page into a bare command list.
- **End-User / Non-Developer Help Center Docs:** Match on-screen UI labels **verbatim** in bold (`Settings → Billing → Spend cap`), anchor instructions to stable text landmarks rather than brittle full-page screenshots that rot on every UI tweak, list required permission roles upfront (`"Requires Workspace Admin"`), and write plain non-technical troubleshooting branches (symptom → likely cause → click-by-click fix).

### 4.2 API, SDK, CLI & Six-Question Self-Contained Capability Pages
Pair **task/use-case tracks** (multi-call orchestration) with **plural-noun REST references** + sticky multi-language panels. Every capability page must answer all **6 questions locally** (API-Bank, Gorilla, Wu et al. ACL 2026) with pinned `api_version` & `last_verified`:
1. **Purpose** in job language.
2. **Preconditions** (auth scopes + required entity state, e.g., `status: "active"`).
3. **Inputs & provenance** (wire types, units — e.g., integer minor units not floats — tri-state `required/optional/conditional`, `omitted vs null`, and *which prior endpoint returns each ID*).
4. **Shape of success** (exact HTTP status + enumerated response `status` values to branch on).
5. **Named failure modes** with machine-readable codes and explicit `retryable` rules.
6. **Neighbouring capability** (what this endpoint is *not* for and which sibling to call instead).

**Eight Mandatory Operational Contracts:**
1. **Auth & Scoping:** Header vs query transport, token TTL/refresh, OAuth 2.0/2.1 scopes, test vs live prefixes (`sk_test_`), least-privilege defaults; never print plausible dead keys.
2. **Pagination & Expansion:** Cursor/keyset (`starting_after`, `has_more`, sort tie-breakers), defaults/maxima, `expand[]` depth caps; warn against deep `OFFSET` cliffs & N+1 expansions.
3. **Rate Limits & Backoff:** Quota windows, partition keys, `429`/`503` (and legacy `403`), `Retry-After` (RFC 9110 + clock-skew), IETF `RateLimit-Policy` / `RateLimit` (`draft-ietf-httpapi-ratelimit-headers-12` uses `a`/`w`), jittered exponential backoff.
4. **Webhooks & Replay Protection:** Document 4 sequential receiver gates: (1) signing headers, (2) RFC 3339 timestamp freshness window, (3) constant-time HMAC-SHA256 over **raw unparsed bytes** (warn that JSON parsers break HMAC), (4) event-ID dedup before returning `2xx`; provide local forwarding (`stripe listen --forward-to`).
5. **Idempotency:** `Idempotency-Key` (`draft-ietf-httpapi-idempotency-key-header-09`, UUIDv4), key TTL (e.g., 24h), payload-fingerprint conflict (`422`/`409`), in-flight lock handling, explicit retryable vs fatal table.
6. **Error Catalogs (`RFC 9457 Problem Details`):** Use `application/problem+json` (`type`, `title`, `status`, `detail`, `instance`, plus stable `code`, `param`, `retryable`) or typed JSON with `doc_url`. **Explicitly warn never to parse human `message`/`detail` strings programmatically.**
7. **CLI Reference (`clig.dev` / `clispec.dev`):** `--help` to `stdout`; data to `stdout`, logs & structured error envelopes to `stderr`; versioned exit codes; machine-readable `--output json` / `ndjson`.
8. **Breaking Changes & Deprecations:** Open with a **30-Second `"Am I Affected?"` Triage Block** (exact version/endpoint/feature flag check + `"Skip this guide if..."`). Emit runtime **RFC 9745 `Deprecation`** + **RFC 8594 `Sunset`** headers, OpenAPI `deprecated: true`, upfront Compatibility Gate + `"When to Wait"`, executable codemods + explicit list of **AST edge cases the codemod skips**, Old→New mapping tagging **`SILENT` vs `Loud` failure risk**, and **Mandatory Boundary Verification Tests** (cutting silent wrong LLM migration repairs from **`41.0% -> 6.5%`**; Chen et al., 2026).

### 4.3 PRDs, RFCs, ADRs, Runbooks, Postmortems, Changelogs & Legacy Codebases
- **PRDs & Technical 1-Pagers:** State the concrete user problem, measurable success metric, explicit **Non-goals**, constraints, dependencies, and edge-case states (empty, loading, error, permissions) — zero vague adjectives (`"intuitive"`, `"seamless"`).
- **RFCs / Design Docs:** Open with `Why & What`, **steelmanned alternatives** (incl. `"do nothing"`), explicit **Benefits AND Costs**, and rollback plan. Eliminate 5 vagueness defects (`TBD`/`[TK]`, missing acceptance criteria, undefined acronyms, no verifiable metric, *what* without *how* on risky boundaries). Draft highest-unknowns section first; run a Fresh-Context Cold Reader check.
- **ADRs:** Match repo convention (`.adr-dir`, Nygard: `Title / Status / Date / Context / Decision / Consequences`). Mandatory non-empty **Negative / Trade-off** consequences. Immutable once accepted; supersede via new ADR.
- **Runbooks:** Write from a **real execution** (or mark `UNVERIFIED DRAFT`). Risk Legend up front, wrong-order warnings inline before irreversible steps, concrete **rollback command per step** + expected verification output.
- **Internal Incident Postmortems (Google SRE):** Zero individual names in narrative (name missing guards/alerts/processes). Anatomy: plain apology & impact → evidence-only UTC timeline → system context → root cause vs trigger → **wrong turns during response** → tracked systemic P0/P1 issues (never `"be more careful"`). Immutable once reviewed. *(If publishing externally to customers/investors, also apply the crisis & SEC Form 8-K rules in `executive-business-and-crisis.md` §2.5.)*
- **Changelogs:** `100%` claim-to-diff traceability + Explicit Exclusion List for internal refactors. Derive outward from tightest constraint (`CHANGELOG.md` → GitHub release → hosted changelog → email/store). *(For Launch HN / Show HN announcements, see `ux-product-and-social.md` §5.2.)*
- **Legacy Codebases & Diagrams:** Pass the **Refactor Test** (survive symbol renames; avoid brittle `file:line` churn), prove **Alive / Dead / Dormant** wiring from entry points, ship `coverage.md` + `unknowns.md`. Keep diagrams in text (`Mermaid`/`PlantUML` in git) drawing **behavior, error paths, and quirks** (not class dumps).

## 5. Dual Human + AI Coding Agent Architecture (2025–2026)

### 5.1 Four Measured Agent Failure Modes & Six Structural Anti-Patterns
- **Pretraining anachronisms & slopsquatting:** LLMs hallucinated non-existent packages in `>=5.2%` commercial / `21.7%` OSS outputs (`205,474` unique fabricated packages; Spracklen et al., *USENIX Security* 2025) and drop `7–10 pp` on evolving vs stable APIs (LibEvoBench / GitChameleon 2.0, 2026). Fix: pin exact versions at page top, steer off deprecated APIs in `/llms.txt`, and use exact versioned install commands (avoid `@latest`).
- **Naive RAG chunking:** Fixed/structure-aware Markdown header splitting (`256–512` tokens, keeping code blocks & tables intact) matched or beat semantic chunkers without their `~14x` indexing slowdown (Qu et al., *NAACL* 2025; FloTorch 2026). Upgrade via Anthropic **Contextual Retrieval** (50–100 token doc context prefix + BM25 + reranking → `-67%` top-20 retrieval failures).
- **Contradictions & silent test passes:** Microsoft Dev Proxy's audit found `79` contradictions across `3,827` facts (`+38%` token overhead even on loud recovery); typical-input tests silently accepted `41.0%` of wrong LLM migration repairs (Chen et al., 2026).
- **Six anti-patterns to ban:** (1) JS-only SPAs & unlabeled `<Tabs>` (OpenAI, Anthropic, Perplexity, Meta bots execute **`0%` client-side JS** across `~1.3B` monthly fetches; Vercel/MERJ — always ship SSR/SSG HTML + labeled Markdown fallbacks); (2) cross-page exception punts (`8.5x` miss rate); (3) bare `.md` twins lacking an `/llms.txt` nav pointer (`1.42` vs `0.11` 404s/task across `2,400` Mintlify runs); (4) unpinned versions/units/IDs; (5) monolithic `llms-full.txt` dumps truncated at `3%`–`35%` (slashing discovery `95% -> 54%`); (6) stale `SKILL.md` overlays (Wix `250`-run eval: fixing core docs lifted completion `67% -> 87%`, beating standalone skills at `78%`, where stale skills spiked tokens `+94%`).

### 5.2 Clean `.md` Twins, `/llms.txt` Truth & `AGENTS.md` Rules
- **`.md` twins & `Accept: text/markdown`:** Cuts token overhead `50%–80%` (`~7x` real-world docs; raises page discovery `74% -> 85%`). **Three production rules:** (1) Always emit **`Vary: Accept`** (omitting it poisons CDN caches and serves Markdown to browsers); (2) advertise via `<link rel="alternate" type="text/markdown">` and emit `rel="canonical"` back to HTML; (3) link `/llms.txt` in every `.md` header/footer and keep clean SSR HTML (only a subset of coding agents send `Accept: text/markdown`, and Cloudflare removed `x-markdown-tokens` in Nov 2026).
- **Exact `/llms.txt` split:** **Open-web AI-search/GEO lift = `0%`** (`97%` of `137,210` domains got 0 requests, Ahrefs May 2026; `0` citation correlation across `~300K` domains, SE Ranking Oct 2026). Use `/llms.txt` strictly as a **build-time auto-generated coding-agent index**: place deprecation steering (`PaymentIntents` over `Charges`) + top `20–50` URLs inside the **first `~2 KB`**, splitting huge sites into descriptive secondary indexes.
- **`AGENTS.md` Empirical Rules (Gloaguen / Lulla / Vercel / Tsuchida):**
  1. **Start empty; never commit LLM `/init` directory dumps:** Auto-generated `/init` files *lowered* solve rates in `5/8` configs while raising cost `+20%–23%` (Gloaguen et al., 2026), whereas lean curated `AGENTS.md` cut median runtime `-28.6%` and output tokens `-16.6%` (Lulla et al., *ICSE JAWs* 2026; `n=124` PRs), and a compact `~8 KB` local docs pointer index hit `100%` on Vercel's Next.js 16 eval.
  2. **Use direct prescriptive imperatives + positive replacements + CI backstops:** Conditional phrasing (`"If you modify X..."`) scored lowest and bare prohibitive phrasing (`"You must not..."`) fell to **`17.3%`** vs **`71.6%`** for direct prescriptive imperatives on `claude-sonnet-5` (Tsuchida et al., Nov 2026, `n=86` CTXbench tasks). Because frontier models still ignore static policy lines `~14%–36%` of the time, backstop every hard invariant in linters/tests.
  3. **Fix core docs first;** reserve `SKILL.md` for explicit user-triggered vertical workflows CI-tested against verified docs.

### 5.3 MCP vs. Vector RAG vs. Static `.md` vs. Code Mode
- **Query economics (Infragistics July 2026, `96` valid head-to-head queries):** MCP beat AWS Bedrock vector RAG on exact API/type lookups (`52% vs 38%`; `4.5 vs 2.2` citations), but averaged `11` turns/query, ran **`151%` slower** (`31.9s vs 12.7s`), cost **`~36x` more** (`$0.1691 vs $0.0047`), and *lost* on stable how-to/styling questions. On REST docs, fetching one complete `.md` page was `31%` faster with `33%` fewer turns than fragmented MCP (Wix).
- **Code Mode for `>20` tools:** Naive 1-tool-per-endpoint catalogs bloat context (`88K–1.17M` tokens). Exposing typed SDK defs via `search()` + sandboxed `execute()` cut tokens **`96%–99.9%`** (Cloudflare `~1,000` tokens across `2,500+` endpoints; Last9 `-98%`; COLM 2026 `-56.3%` cost).
- **Security (OAuth 2.1):** Enforce per-user OAuth 2.1 downscoping (preserving DB RLS) on remote MCP servers, and keep every mutating write tool outside Code Mode sandboxes behind explicit human approval.
- **Routing rule:** SSR HTML + `.md` twins + `/llms.txt` baseline → Vector RAG for high-volume how-to/support chat → OAuth-scoped MCP (Code Mode above ~20 tools) for live versioned type lookups, compatibility matrices, and sandbox execution.

## 6. Code Hygiene, Docs Testing, Drift Prevention & Support Deflection

- **Snippet, placeholder & anonymization hygiene:** Target `<=80` cols, `<=25` lines per snippet; always add a language tag; **zero ellipsis stubs (`// ...`)** — fold boilerplate or include runnable regions; include `Content-Type` + auth/idempotency headers on mutating `curl` examples; use double-click-selectable `snake_case` placeholders (`your_api_key_here`) and env vars (`process.env.*`), banning `<TOKEN>`/`xxx`; never leak secrets, internal hostnames, unreleased codenames, client names, or personal usernames (`example.com`, `Jane Smith`, `Acme Corp`).
- **Four Mechanical Docs CI Gates:**
  1. **Compiled / executed doctests:** `rustdoc --test` / `mdbook test`, Go `Example*()` (`// Output:`), Python `pytest --doctest-modules` / `Sybil`, plus multi-language sample repos tested on weekly CI.
  2. **Single-source OpenAPI pipeline:** Commit & lint OpenAPI 3.1/3.2 (`Spectral`/`redocly`), run `oasdiff breaking --fail-on ERR` against committed base (never circularly validate a server against its own freshly emitted spec), add runtime fuzzing + hand-authored boundary tests, and require human sign-off on regenerated prose.
  3. **Link, anchor & migration CI (Cloudflare split):** Hard-fail PRs on broken internal links, **ban relative parent links (`../`)** in favor of absolute `/...` paths, reject internal links pointing to redirects, and lock historical URLs in a redirect manifest; run external link (`lychee`) and `#anchor` checks asynchronously. Run `writing.py drift <doc> <code-paths...>` (never claim `"current"` when shallow/untracked/dirty history returns `UNKNOWN`/`STALE`).
  4. **Stale-doc & contradiction telemetry:** Pair `owner` + `reviewed: YYYY-MM-DD` 90-day rotation (`g3doc`), atomic-fact contradiction audits, and nightly search-embedding refreshes (prevents `~5%–8%/mo` RAG decay).
- **Support Deflection Without Goodhart's Law:** Never report raw Session-Based Deflection (`80%–90%` inflated by routine lookups) standalone. Track **Confirmed Deflection** (`35%–75%` realistic tier-1; audit above `80%`) alongside 7-day repeat contacts, **Tickets per 100 Active Accounts** (segmented by error code/zero-result searches), and **Agent Retrieval Telemetry** (404s/task, `.md` share, MCP zero-grounding rate).

## 7. Four Disputed Docs Tradeoffs (`[Disputed]`)

| Tradeoff | Operational Resolution Rule |
| --- | --- |
| **1. Auto-Generated vs. Hand-Written API Docs** | **Hybrid mandate:** Generate `100%` of signatures, schemas, error envelopes, and compat tables from OpenAPI/JSON Schema/BCD; hand-author (or human-review) quickstarts, preconditions, multi-endpoint recipes, and migration edge cases. |
| **2. Versioned URLs (`/v2/`) vs. Rolling Latest** | **Rolling canonical URLs** for backward-compatible date-versioned SaaS APIs (Stripe, Cloudflare); **versioned URLs** for installed SDKs/frameworks (Next.js, Prisma, Django) with `rel="canonical"` to `/stable/`, `robots.txt` on EOL branches, and archived banners. |
| **3. Single-Page vs. Multi-Page Reference** | **Multi-page default above `~20` endpoints** (paired with `⌘K` search, `.md` twins, `/llms.txt`) to prevent DOM lag and silent agent truncation (`14K–150K` char cliffs); keep single-page only when full Markdown stays **`<~30 KB`**. |
| **4. Conceptual-First vs. Snippet-First** | **Snippet-first with inline rationale** for Quickstarts, How-Tos, and API References; **Mental-model-first** for Conceptual Explanations and sequential Tutorials where foundational understanding prevents later bugs. |
