# Hosts, capability probing, caching, and hooks

Rely on runtime capabilities, never static host-name assumptions.

## Step 0 — Runtime capability probe

1. **Fresh-context spawn check:** inspect visible tools for an isolated non-fork subagent primitive (`Agent` without fork, `spawn_agent` with `fork_turns: "none"`, `subagent`, `Task`, or named subagent tools). If absent, denied, or reviewing **any** pasted snippet with no repo, route directly to [solo-mode.md](solo-mode.md).
2. **Scratch-dir check:** prefer `${TMPDIR:-/tmp}/review-receipts-<run-id>/` outside the repo; if blocked by a CWD-only OS sandbox, fall back to `<repo>/.receipts-tmp/<run-id>/` and remove it on clean exit.
3. **Python 3 check:** run bundled scripts via `python3 -I -S -B`; if `python3` is absent, note `script_gate: skipped` and execute manual checks.

## Cross-host execution contracts

| Host | Fresh-context spawn & reap | Safe wave cap | Cache & sandbox gotchas |
| --- | --- | --- | --- |
| **Claude Code** | Fresh `Agent` only (never `fork` or `/subtask` for verifiers). Restrict tools to `Read, Grep, Glob`. | 3–5 parallel | Subagents use 5m cache TTL (keep turns `<4m`; never resume finished subagents). `/sandbox` is OFF by default. |
| **Codex CLI (V2+)** | Explicitly call `spawn_agent` with **`fork_turns: "none"`** (omitted = full fork, contaminating verification). Loop `wait_agent` until terminal and `close_agent`. | 3–4 parallel | Zero write surcharge (1.0×/0.1×). `v0.176+` omits skill descriptions by default (`$review-receipts` or `omit_skill_descriptions = false`). CI needs `--trust --subagents -s read-only`. |
| **Gemini CLI** | Blocking parallel calls in one turn; nesting hard-blocked at depth 0. | 3–5 parallel | OAuth disables token caching (API/Vertex only). Seatbelt confines writes to CWD. |
| **Cursor** | Foreground/background `Task` with `readonly: true`; max 1 nesting level. | 2–3 parallel | Fresh context per child. Headless `-p` skips `stop` hooks. |
| **OpenCode V2** | Async `subagent` tool (wakes parent on idle); runtime cap defaults to unlimited — **enforce ≤3**. | 3 parallel | **No OS sandbox** (`shell` runs as host user) — run strictly read-only commands on untrusted repos. |
| **Windsurf / Solo** | No subagents — route to [solo-mode.md](solo-mode.md). | 1 (Solo) | Never invoke nested `codex exec` or `claude -p` inside a sandboxed session. |

## Prompt-cache & verification hygiene

- **Six-part byte-identical prefixes + 5s stagger:** keep model, effort (**medium/default** for verifiers and `FRONTIER_MANDATORY` hunters; `low` only for `CHEAP_LOCALIZED` hunks), agent type, tool definitions (cap worker tools to 6–8 read tools), output schema, and `cwd` identical across sibling workers; place the shared `diff_context.py` payload **above** the pass-specific assignment at the end of the final user message and stagger worker 2..N by ~5s to avoid 1.25× parallel cache-write stampedes.
- **Verifier sharding & read-only split:** verify **≤6–8 candidates per verifier** on CLI subagent hosts (or **1 cached call per candidate** on API runners). On hosts that enforce read-only verifier tools (`Read, Grep, Glob` / `-s read-only` / `readonly: true`), verifiers perform static verification only; the lead runs any optional Tier 1/2 sandboxed execution, F2P, or mutant probes in a throwaway copy (or fails closed to static tracing).
- **Lifecycle hooks (optional host enforcement):** wire `check_review.py` into `PostToolUse` / `Stop` hooks (returning non-zero / `deny` with checker output) when your host supports deterministic hooks.
