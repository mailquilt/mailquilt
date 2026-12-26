# Hosts, concurrency, and tiered models

The workflow relies on host capabilities (subagents and native waiting), never one host's tool names.

| Capability | When available | Fallback |
| --- | --- | --- |
| Subagents | Host's subagent tool | Review each slice yourself in order; note in the report that passes weren't independent |
| Subagent file writes | Writes notes/verify file directly; returns only a count | Save subagent output verbatim to the file without summarizing |
| Waiting | Native in-turn wait (blocking hosts) or yield for reactive wakeups (async hosts) | Never busy-poll with `sleep`; keep intermediate reactive status terse |
| Second vendor for verification | Use only if user approves sending code to that vendor | Fresh agent on same vendor |
| `python3` | Run `scripts/audit.py` | Stop at Step 1 and explain the ledger check cannot run |

## Concurrency and cleanup

- **Cap parallel waves at 8–12 subagents** (5–8 if timeouts occur). Never launch 50+ streaming subagents at once. On hosts with programmatic batch/workflow fan-out, running Steps 4, 5, and 7 through a wave-capped batch script keeps parent context clean.
- **Reap finished subagents** after Steps 4, 5, and 7 on hosts where subagents remain alive until terminated (`kill` / `kill_all`).
- **Resume cleanly:** if interrupted by a usage limit, run `audit.py check <audit-dir>` and resume from its `NO RETURN` / `NO VERDICT` lines — never restart.

## Tiered model routing (critical on repos >20k LOC)

Running every subagent on a flagship high-reasoning model burns quota fast. Confirm this split in Step 1 whenever your host lets you select a model per subagent (never switch vendors without approval):

| Role | Model tier | Why |
| --- | --- | --- |
| Lead, Flows (`F1`–`F8`), Hotspot slices (stratified across packages), `SYS` reviewer, `medium+` verifiers | Strong / high-reasoning model | Deepest reasoning on cross-system paths, highest-risk code per package, and verification |
| Cold slices, `[tests]` slices, `SWEEP-*` agents, optional `--verify-low` batches | Faster / cheaper worker model | High-volume structured reading and grep sweeps; cuts cost 50–80% (for high-assurance audits, run the strong model on critical backend/data cold slices too) |

## Calibration across models

Always pass the exact same `BAR` lines and [severity.md](severity.md) to every reviewer and verifier so severity ratings stay anchored across models.
