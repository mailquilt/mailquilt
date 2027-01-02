# Mailquilt Editorial, Copy, Docs & SEO Rules

Mailquilt delegates generic positioning/CRO strategy, writing craft, anti-AI-slop forensics, legal substantiation, and technical SEO mechanics to three installed skills — **`positioning-receipts`**, **`writing-receipts`**, and **`seo-receipts`** — and keeps **only Mailquilt-specific facts, limits, and overrides** here.

## Mandatory Skill-First Rule & Precedence

1. **Always invoke skills first:**
   - **Positioning, pricing/packaging, strategic CRO, competitive strategy, launches, or AI brand visibility:** invoke **`positioning-receipts` first** (`positioning.py inspect`/`scan`/`voc`/`ai-vis`/`stats`), using `.agents/product-marketing.md` as Mailquilt's canonical positioning blueprint (do not create a parallel `POSITIONING.md`).
   - **Any new or edited copy** (marketing pages, `/blog/*`, `/compare/*`, `/tools/*`, `/changelog`, `/docs/*`, `README.md`, dashboard microcopy, lifecycle emails): invoke **`writing-receipts` first** to draft or edit, then run `writing.py scan` (plus `fidelity` on edits and `drift` on code-linked docs).
   - **Any SEO-facing page** (both **writing** and **reviewing** — landing, pricing, comparisons, docs, blog, `schema.ts`, `blume.config.ts`, `robots.txt`, sitemaps): invoke **`seo-receipts` first** (`seo.py repo` locally; `crawl`/`fetch`/`robots`/`diff` when checking live URLs).
   - **Visual layout / responsive checks** on `apps/docs/pages/*` and `/tools/*`: pair with **`frontend-receipts`** (`frontend.py lint`/`verify`), preserving Mailquilt's Post Office visual grammar (`docs/agents/design-decisions.md`).
2. **Conflict precedence:** **Mailquilt docs & facts** (`docs/agents/editorial.md`, `.agents/product-marketing.md`, `.agents/voc-ledger.md`, `docs/agents/design-decisions.md`, `GLOSSARY.md`, `apps/docs/src/facts.ts`) **always win** over generic skill defaults.

## Workflow by Surface

| Surface | Required Mailquilt inputs | Skills & checks | Automated verification |
| --- | --- | --- | --- |
| **Marketing, landing & pricing** (`apps/docs/pages/*.astro`) | 5-line Single-Page Job Map + `.agents/product-marketing.md` + `apps/docs/src/facts.ts` (copy before layout) | `positioning-receipts` (positioning/CRO/pricing strategy) -> `writing-receipts` (`--surface hero`/`copy`, `scan` + `fidelity`) + `seo-receipts` (`repo`) + `frontend-receipts` | `bun run check`, `bun run --filter docs test`, `docs check-types`, `docs build`, `docs doctor` |
| **Blog & technical research** (`/blog/*`) | Mandatory first-party **Raw Evidence Packet** (real Mailquilt code/SQL/ADR/benchmarks/screenshots, named author, explicit trade-offs; never draft from a bare keyword) + Job Map | `writing-receipts` (`--surface blog`, `scan` + `fidelity` + Cold Reader) + `seo-receipts` (`repo`) | Same docs checks (`posts.test.ts` + `copy-guardrails.test.ts`) + independent review |
| **Comparisons & migration** (`/compare/*`, `/docs/migrating/*`) | Live-verified facts from competitor's official docs/pricing page, `checkedDate` + `sourceUrl`, honest `"Choose [Tool] if"` section | `positioning-receipts` (competitive/battlecard checks) -> `writing-receipts` (`--surface copy`, `scan` + `fidelity`) + `seo-receipts` (`repo`/`fetch`) | `compare/data.test.ts`, `copy-guardrails.test.ts`, `geo-docs-parity.test.ts` + full docs checks |
| **Technical docs & README** (`/docs/*`, `README.md`) | Verified routes/scopes/errors/env vars from `@repo/contract`, `@repo/domain`, `packages/runtime-node`; Diátaxis structure; exact `GLOSSARY.md` nouns | `writing-receipts` (`--surface docs`, `scan` + `drift`) + `seo-receipts` (`repo`) | `docs-parity.test.ts`, `copy-guardrails.test.ts`, `openapi.test.ts` + full docs checks |
| **Free interactive tools** (`/tools/*`, `/templates`) | Real domain logic (`@repo/domain`, `@mailquilt/templates`, DNS checks), zero email wall, transparent formulas | `writing-receipts` (`--surface copy`, `scan`) + `seo-receipts` (`repo`) + `frontend-receipts` (`lint`/`verify`) | Full docs checks + responsive light/dark visual check |
| **Dashboard microcopy & lifecycle emails** (`apps/dashboard`, `packages/core`) | Screen job, exact state (empty/loading/error/destructive), `GLOSSARY.md` object labels | `writing-receipts` (`--surface ux`/`email`, `scan`) + `docs/agents/design.md` | `bun run verify:pr` + design review |

## Mailquilt Hard Guardrails (Test-Enforced & Non-Negotiable)

- **Tight container & surface limits (`copy-guardrails.test.ts`, `compare/data.test.ts`, `blog/posts.test.ts`):**
  - Hero `<p class="lede">` **`<= 35` words** — spread Mailquilt's Canonical Entity Summary across kicker + H1 + crisp lede + opening section, never stuffed into `<p class="lede">`.
  - Comparison `heroLead` **`<= 42` words**; comparison copy bans em dashes (`—`, overriding `writing-receipts`'s prose em-dash allowance), middots (`·`), `BYO`, `Phase N`, `DAG`, `Monotonic`, lowercase `december`, `|` in titles, `title > 60` chars, and `ogTitle > 50` chars.
  - Blog posts require `title <= 48` chars, `description <= 155` chars, `envelopeHeading <= 45` chars, `>= 3` H2 headings, explicit `width`/`height` on `<img>` tags, a matching `pages/blog/<slug>.astro` route, and ban `"Ready to [a-z]"` CTAs.
  - Thermal-receipt `.sub` lines **`<= 45` chars** — put pricing/roadmap caveats (e.g., `SES Essentials is $0.16/1k`, full EU storage cutover in `v1.0.0`) in footnotes below the card, never jammed into narrow lines.
- **Compliance & link guardrails (`copy-guardrails.test.ts`):**
  - Never write `"SOC 2 certified"` (use `"SOC 2 Type II audited/attested"` once completed; until Phase 4 state explicitly that formal audits are planned, not claimed today) or `"HIPAA certified"` (`"supports HIPAA compliance with a signed BAA"`).
  - Never use non-descriptive links (`"click here"`, `"read more"`, `"learn more"`, `"here"`) or raw URL paths as link text (WCAG 2.2 SC 2.4.4).
  - Zero banned AI-tells or LLM residue (`utm_source=chatgpt.com`, invisible Unicode).
- **Truth, voice & product boundaries (`.agents/product-marketing.md`):**
  - **Live competitor check:** Before adding or editing any competitor feature or price, verify it directly against the competitor's live official docs/pricing page — never write rival specs from memory.
  - **EU wording boundary:** Public marketing pages say `"Hosted in the EU"` / `"European Union"` with zero hosting vendor, country, or city names; specific vendors/regions live strictly on `/docs/legal/dpa` and `/docs/legal/subprocessors`.
  - **No sewing/quilting puns:** Quilting stays strictly in visuals; words stay plain engineer-founder prose.
  - **No fabricated proof or fake tiers:** Never invent customer quotes, logos, scores, SLAs, or a hosted free tier (self-hosting is the `$0` option). Mark missing proof inline as `[NEED: ...]`. Always state Anti-ICP honestly on commercial/comparison pages.
  - **Five Tone Red Zones (zero humor):** Billing/invoices, security/privacy, outages/postmortems, destructive dialogs, and legal/compliance copy.
  - **Measurement discipline:** Below ~300–500 monthly conversions on a marketing page, validate with 5-second/Cloze/ICP message tests rather than noisy A/B split tests; avoid scaled programmatic SEO filler and self-ranked "Top 10" listicles.
  - **No fake freshness:** Bump `checkedDate`, `dateModified`, or visible "Last updated" dates only after substantive factual changes.

## Cross-Surface Fact Sync & Blind Spots Receipt

- Whenever pricing, plan limits, providers, OpenAPI counts, canonical Entity Summary, or shipped milestones change, update **all** of these in the same PR: `.agents/product-marketing.md`, `GLOSSARY.md`, `apps/docs/src/facts.ts`, `apps/docs/src/schema.ts`, `apps/docs/blume.config.ts`, `apps/docs/public/*.md`, `apps/docs/docs/index.mdx`, `apps/docs/docs/quickstart.mdx`, `README.md`, and affected `/compare/*` / `/docs/*` pages.
- Every copy/editorial review brief must check: (a) factual parity against repo code and live competitor docs, (b) before-vs-after visible word-count deltas and container fit, and (c) heading punchiness.
- Every PR touching copy, docs, blog, or SEO must end with a **Not Verified / Blind Spots** list (e.g., live browser screenshots, Search Console indexation, unedited sibling pages).
