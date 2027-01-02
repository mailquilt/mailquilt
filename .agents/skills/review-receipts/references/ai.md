# LLM features, agentic systems, and AI-written code

Use `Find` to trigger investigation and `Clear` to avoid false alarms.

## Code that calls models, tools, or agents (OWASP LLM 2025 & ASI)

- **Indirect prompt & tool injection (`LLM01:2025` / `ASI01`):**
  - *Find:* untrusted user text, emails, web pages, RAG chunks, or MCP tool descriptions concatenated into system instructions or steering tool calls without an external permission gate.
  - *Clear:* strict structural separation plus server-side allowlist/authz enforced outside the model.
- **Excessive agency & MCP tool poisoning (`LLM06:2025` / `ASI02`):**
  - *Find:* agent tools executing shell, SQL, file writes, outbound HTTP, or destructive mutations without per-action confirmation, argument schemas, or least-privilege scoping; unpinned/unverified remote MCP tool definitions.
  - *Clear:* read-only tools or validated, scoped mutations behind human approval / deterministic policy checks.
- **Insecure output handling (`LLM05:2025`):**
  - *Find:* model output passed directly into SQL, shell, `eval`, HTML/markdown renderers, file paths, or URLs without schema validation and sink-appropriate encoding.
  - *Clear:* strict parser/schema validation plus parameterized queries or sanitized rendering.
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

Universal AI-written-code checks (hallucinated APIs/slopsquatted packages, hollow/self-mocking tests, weakened checks/suppression creep, silent fail-open `catch` fallbacks, parallel re-implementation, and lying comments/leftovers) apply to **every** PR and are enforced in [hunting.md](hunting.md) Step 3. When reviewing LLM/agent code, pay extra attention to hallucinated SDK parameters/model IDs and unverified MCP server schemas.
