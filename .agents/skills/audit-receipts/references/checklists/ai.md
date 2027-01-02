# LLM features, agentic systems, and AI-written code

Use `Find` to trigger investigation and `Clear` to avoid false alarms.

## Code that calls models, tools, or agents (OWASP LLM 2025 & ASI)

- **Indirect prompt & tool injection (`LLM01:2025` / `ASI01`):**
  - *Find:* untrusted user text, emails, web pages, RAG chunks, or MCP tool descriptions concatenated into system instructions or steering tool calls without an external permission gate.
  - *Clear:* strict structural separation plus server-side allowlist/authz enforced outside the model.
- **Excessive agency, confused deputy & MCP tool poisoning (`LLM06:2025` / `ASI02`):**
  - *Find:* agent tools executing shell, SQL, file writes, outbound HTTP/SSRF (to internal/metadata IPs), or destructive mutations using service/admin credentials instead of the caller's own permissions, without per-action confirmation, argument schemas, or least-privilege scoping; unpinned/unverified remote MCP tool definitions.
  - *Clear:* read-only tools or validated, caller-scoped mutations behind human approval / deterministic policy checks.
- **Insecure output handling & markdown exfiltration (`LLM05:2025`):**
  - *Find:* model output passed directly into SQL, shell, `eval`, HTML/markdown renderers (allowing `![](https://attacker/...)` zero-click data exfiltration), file paths, or URLs without schema validation and sink-appropriate encoding.
  - *Clear:* strict parser/schema validation, blocked external markdown images/raw HTML, plus parameterized queries or sanitized rendering.
- **RAG cross-tenant ACL leakage (`LLM02:2025` / `LLM08:2025`):**
  - *Find:* vector/hybrid retrieval querying a shared index without mandatory tenant/ACL metadata filters before context assembly, or returning chunks a caller cannot read.
  - *Clear:* per-tenant index or mandatory pre-retrieval ACL filter verified against the caller's identity.
- **Memory & state poisoning (`ASI06`):**
  - *Find:* untrusted session/tool outputs written verbatim into persistent agent memory, cross-user caches, or system-prompt profiles.
  - *Clear:* user-isolated ephemeral memory with validated structured fields.
- **Unbounded loops, fan-out & cost (`LLM10:2025` / `ASI08`):**
  - *Find:* agent/retry/subagent loops lacking hard caps on iterations, token budgets, wall-clock timeouts, or per-user rate limits; missing handling for timeouts, refusals, or truncated JSON.
  - *Clear:* explicit `max_steps`/`max_tokens`/timeout bounds and graceful degraded failure paths.
- **Data & secret leakage (`LLM02:2025`):**
  - *Find:* PII, credentials, or internal tokens sent to external model APIs or logged verbatim in prompt/completion telemetry.
  - *Clear:* redaction/scrubbing before outbound calls and logs.

## AI-written code failure modes

Check every claim against installed code and versions — never trust comments or familiar-looking APIs.

- **Hallucinated APIs & slopsquatted packages:** *Find:* method names, options, flags, or newly added packages that do not exist in installed source/types or look like typosquats. *Clear:* verified in installed package source/lockfile.
- **Hollow or self-mocking tests:** *Find:* tests mocking the unit under test, tautological assertions (`assert True`, `expect(true).toBe(true)`), unawaited `.resolves`/`.rejects`, or `try { ... } catch {}` swallowing `AssertionError`. *Clear:* test fails if the guarded production branch is mutated.
- **Weakened checks & suppression creep:** *Find:* loosened types (`any`, `as unknown as`), added `@ts-ignore`/`noqa`/`eslint-disable`, or widened regexes/validators introduced just to make a check pass. *Clear:* justified narrowing with runtime guard.
- **Silent failure & fail-open fallbacks:** *Find:* broad `catch` blocks returning `null`/`[]`/`{}`/default values that hide broken dependencies, auth failures, or partial writes. *Clear:* explicit expected error type handled intentionally with telemetry or safe fail-closed behavior.
- **Parallel re-implementation:** *Find:* a new helper/parser/auth check written when the repo already has a canonical shared utility. *Clear:* genuinely distinct contract or documented replacement.
- **Lying comments & leftovers:** *Find:* comments claiming "constant-time", "atomic", or "thread-safe" that the code contradicts; debug prints, hardcoded placeholders, or live `TODO` stubs on runtime paths. *Clear:* comment matches executable code.
