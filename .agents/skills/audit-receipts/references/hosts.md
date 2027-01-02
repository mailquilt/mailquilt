# Hosts, portability, concurrency, and tiered models

The workflow relies on host capabilities, never one host's tool names. Run a **Step 0 capability probe** before Step 1.

## Step 0: Capability probe

Check four runtime facts silently before printing your Step 1 plan:
1. **`python3` available:** `python3 -I -S -B <skill-dir>/scripts/audit.py --help` (stop and explain if unavailable).
2. **Scratch-dir writability:** test `${TMPDIR:-/tmp}`. If the host sandboxes writes strictly to the workspace CWD, fall back to `<repo>/.receipts-tmp/audit-<date>-<commit>` and remind the user to keep `.receipts-tmp/` untracked/cleaned up.
3. **Subagent support:** can this host spawn isolated fresh-context subagents? If not, switch cleanly to [solo-mode.md](solo-mode.md).
4. **Execution sandbox tier:** Tier 1 (host sandboxed temp copy) > Tier 2 (isolated copy with no credentials/network) > Tier 3 (static-only verification).

## 5-Host execution matrix

| Host family | Subagents & waiting | Notes/verify writes | Solo fallback |
| --- | --- | --- | --- |
| **Claude Code** | Native `Agent` tool (wait natively, never `sleep`) | Subagents write directly to `<audit-dir>/notes\|verify/` | Only when subagents disabled |
| **Codex CLI / App** | Native subagent tool + `agents/openai.yaml` metadata | Direct file writes to `<audit-dir>` | Single-thread mode uses [solo-mode.md](solo-mode.md) |
| **Cursor / Windsurf / IDE agents** | Parallel agent tasks if enabled; else solo | Direct workspace or temp writes (check CWD sandbox) | [solo-mode.md](solo-mode.md) |
| **Gemini CLI / Antigravity / OpenCode** | Native subagent/delegate tool (reactive wakeups) | Direct file writes; reap finished agents per wave | [solo-mode.md](solo-mode.md) |
| **API / headless CI runner** | Orchestrator script fans out waves of 8–12 | Orchestrator writes files verbatim from stdout | Single-call loop with context resets |

## Concurrency, prefix caching, and wave stagger

- **Cap parallel waves at 8–12 subagents** (5–8 if rate limits or timeouts occur). Reap finished subagents after Steps 4, 5, and 7 on hosts where subagents stay alive until terminated.
- **Byte-identical 6-part prompt prefix:** start every worker brief in a wave with the exact same byte-identical prefix: (1) role rules, (2) repo path + commit, (3) mode rule, (4) `BAR` lines, (5) `map.md` / `INVARIANTS.md` summary, (6) output schema — putting only the per-slice/per-group file list at the **end** so provider prompt caching hits 80–90% of input tokens.
- **5-second cold-cache stagger:** launch the first worker in a new wave ~5s ahead of the rest (or launch worker 1 alone first on batch hosts) so the shared prefix populates the cache before parallel siblings fire.
- **Reasoning effort:** use low/standard reasoning effort on cold slice reading and grep sweeps; reserve high reasoning for flows, hotspots, `SYS`, and verifiers.
- **Resume cleanly:** if interrupted by a usage limit, run `audit.py check <audit-dir>` and resume from its `NO RETURN` / `NO VERDICT` lines — never restart.

## Tiered model routing (≥4× asymmetric breakeven rule)

Only split models across roles when the worker model is **≥4× cheaper** than the strong model (below ~4×, cache-prefix fragmentation and higher re-verification rates erase most savings). Never switch vendors without user approval:

| Role | Model tier | Why |
| --- | --- | --- |
| Lead, Flows (`F1`–`F6`), Hotspot slices, `PEER`, `SYS`, `medium+` verifiers | Strong / flagship model | Deepest reasoning on cross-system paths, highest-risk code, and adversarial verification |
| Cold slices, `[tests]` slices, `SWEEP-*` agents, optional `--verify-low` batches | Fast/cheap worker model (only if ≥4× cheaper) | High-volume structured reading and grep sweeps; cuts total cost 50–80% |

Always pass the exact same `BAR` lines and [severity.md](severity.md) to every reviewer and verifier so severity ratings stay calibrated across tiers.

## Optional host lifecycle hooks

On hosts that support PreToolUse/PostToolUse hooks, teams can wire two cheap guardrails:
- **Pre-audit hook:** run `python3 -I -S -B <skill-dir>/scripts/prescan.py <repo>` before opening untrusted repos.
- **Post-fix hook:** run `python3 -I -S -B <skill-dir>/scripts/fix_diff_guard.py --base <pre-fix-sha>` before committing post-audit patches.
