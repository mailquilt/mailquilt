# Editorial, copy, and SEO guide

Mailquilt's public writing (marketing pages, docs, comparison pages, changelogs, and blog posts) follows the same craft bar as its code and UI (`docs/agents/design.md`). Clean but generic AI prose erodes trust and flatlines in search. This page defines the workflow, skill order, and review gates for all public copy and content in `apps/docs` and `README.md`.

Product facts, voice samples, pricing numbers, and audience context live in `.agents/product-marketing.md`. Read it before drafting or editing any public copy.

## Rule precedence

When guidelines disagree, resolve conflicts in this order:

1. **Mailquilt docs** (`docs/agents/editorial.md`, `.agents/product-marketing.md`, `docs/product.md`, `apps/docs/src/facts.ts`) always win.
2. **Domain skills** (`content-strategy`, `copywriting`, `copy-editing`, `cro`, `seo-audit`, `ai-seo`, `docs-seo`, `schema`) set topic selection, page structure, conversion logic, editing passes, metadata, and extractability.
3. **Final scrub** (`unslop` and `.agents/skills/copywriting/references/ai-tells.md`) removes machine-written patterns before shipping.

## Skill chain by content type

Follow the matching chain in order. Do not skip the evidence step or the final `unslop` pass.

| Content type | Required inputs before drafting | Ordered skill chain | Automated checks |
| --- | --- | --- | --- |
| **Marketing, landing & pricing pages** (`apps/docs/pages/*.astro`) | Page job, target buyer, one primary CTA, verified facts from `.agents/product-marketing.md` and `apps/docs/src/facts.ts`. Write copy before styling layout. | `copywriting` -> `cro` + `ai-seo` + `schema` -> `copy-editing` -> `unslop` -> `frontend-design` (preserving Mailquilt's visual grammar) | `bun run check`, `bun run --filter docs test`, `docs check-types`, `docs build`, `docs doctor` |
| **Blog posts & technical research** (`/blog/*`) | Mandatory **Raw Evidence Packet** (below). Never draft a post from a bare title or keyword alone. | `content-strategy` (topic/cluster selection) -> `copywriting` (Situation B: real voice and facts present) -> `seo-audit` (`on-page-and-content.md`, `title-tags.md`, `ai-writing-detection.md`) + `ai-seo` -> `copy-editing` -> `unslop` | Same docs checks + fresh independent critic pass |
| **Comparison & migration pages** (`/compare/*`, `/docs/migrating/*`) | Live-verified facts and dated pricing for the other product, plus exact Mailquilt shipped vs. planned status. | `copywriting` -> `ai-seo` + `docs-seo` -> `copy-editing` -> `unslop` | `geo-docs-parity.test.ts` + full docs checks |
| **Technical docs & API guides** (`/docs/*`) | Verified routes, scopes, error tags, and env vars from `@repo/contract`, `@repo/domain`, and `packages/runtime-node`. | `docs-seo` -> `unslop` | `docs-parity.test.ts` + `openapi.test.ts` + full docs checks |
| **Free interactive utilities** (`/tools/*`, `/templates`) | Real domain logic (`@repo/domain`, `@mailquilt/templates`, or DNS checks), zero email wall, rate limits on server endpoints. | `copywriting` + `docs/agents/design.md` -> `unslop` | Full docs checks + responsive light/dark visual check |

## Mandatory Raw Evidence Packet (blogs and articles)

Never prompt or draft a blog post from a keyword alone (for example, "write an article about email deliverability"). Every post starts with a short evidence packet supplied by the author or pulled directly from verified repo code and test runs:

1. **Concrete thesis:** One falsifiable claim or engineering lesson in plain words.
2. **At least two first-party artifacts:** Real Mailquilt code/SQL/ADR references, live test measurements, benchmark tables, or real dashboard screenshots that an LLM cannot synthesize from existing search results.
3. **Target reader and decision:** Who is reading and what concrete choice or fix they walk away with.
4. **Named author attribution:** Real author name and role.

If the packet lacks real data or proof for a claim, stop and flag `[NEED: ...]` rather than filling the gap with generic advice.

## Anti-slop and two-pass review bar

The `unslop` skill has `disable-model-invocation: true`, so invoke it explicitly on every finished draft before review.

### Pass 1: Self-check before review

Run every section through `.agents/skills/unslop/SKILL.md` and `.agents/skills/copywriting/references/ai-tells.md`:

- **Zero banned structural patterns:** No contrast reveals ("It's not X, it's Y", "Not just X, but Y"), no negation lists ("No setup, no bloat, no lock-in"), no trailing `-ing` filler clauses ("ensuring...", "highlighting..."), no rhetorical self-answered questions ("The result? ..."), and no colon reveals ("The best part: ...").
- **Punctuation and rhythm:** No em dashes in headlines, subheads, CTAs, or short UI labels; at most 1–2 em dashes in a long article. Vary sentence and paragraph lengths instead of uniform 3-sentence blocks or reflexive lists of three.
- **Plain vocabulary:** Replace AI tells (`delve`, `robust`, `seamless`, `pivotal`, `crucial`, `leverage`, `landscape`, `streamline`, `foster`, `underscore`, `boasts`, `serves as`) and abstract metaphor nouns (`flywheel`, `paradigm`, `north star`, `substrate`, `wedge`, `vector`, `scaffolding`) with the plain concrete word.
- **No competitor-chasing framing:** Write from Mailquilt's own capabilities and user outcomes. Comparison pages state verified facts neutrally and include an honest "When to choose [other tool] instead" section.
- **Three-question gate on every claim:**
  1. Can the reader picture it?
  2. Can it be proven true or false?
  3. Could another product paste this exact sentence unchanged? If yes, rewrite from Mailquilt's mechanism or delete it.

### Pass 2: Fresh independent critic

For new landing pages, pricing rewrites, blog posts, and comparison batches, run a separate reviewer (fresh context, without your authoring notes) instructed to:

- Cut 15–25% of redundant words and delete generic opening paragraphs.
- Flag every unsupported, undated, or unconditioned claim.
- Flag every sentence that fails the Swap Test or violates `unslop` / `ai-tells.md`.
- Verify factual parity across `docs/product.md`, `ROADMAP.md`, `apps/docs/src/facts.ts`, `apps/docs/src/schema.ts`, and `apps/docs/blume.config.ts`.

## Search and AI-discovery discipline

- **No scaled content abuse:** Never bulk-generate thin programmatic pages that swap a noun or vertical into a static template (violates Google's Scaled Content Abuse policy and Quality Rater Guidelines Sections 4.6.5/4.6.6). Every new page must add distinct data, utility, or verified comparisons.
- **No self-ranked "Top 10" listicles:** Focus on owned official pages (product, docs, pricing, security, changelog), interactive utilities, honest 1-to-1 comparisons, and original first-party research.
- **No fake freshness:** Only update visible "Last updated" dates, per-tool `checkedDate`, and per-page `dateModified` after substantive content changes, never for template rebuilds or date swaps.
- **Staged page rollouts:** Publish new commercial or comparison pages in batches of 10–20 max, submit via IndexNow / sitemaps, and verify indexation health (>80% indexed cleanly in Google Search Console and Bing Webmaster Tools) before expanding.
- **Cross-surface fact parity:** Whenever pricing, plan limits, supported providers, or shipped release milestones change, update `apps/docs/src/facts.ts`, `apps/docs/src/schema.ts`, `apps/docs/blume.config.ts` (`llms.txt`), `apps/docs/public/*.md`, and affected comparison docs in the same PR so `bun run --filter docs test` stays green.
- **Blind spots receipt:** In every marketing, SEO, or docs PR summary, list what was verified (tests, build, `blume doctor`, `unslop` pass, live visual inspection) and what was not verified (for example, live Search Console indexation, CDN bot-access probes, or unrendered pages).
