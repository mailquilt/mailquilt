# Hosts and models

The workflow runs in any agent host and on any model. It relies on a few capabilities, never on one host's tool names. For each, use the host's own way of doing it. Where the host has none, use the fallback and say so in the report.

| It needs | Where the host has it | Where it doesn't |
| --- | --- | --- |
| Subagents | the host's own tool for starting an agent | review each slice yourself, one at a time, rereading from the start each time, once for each reader the slice needs, in its order. Say so in the report: a second reading of your own isn't independent of the first |
| A subagent that writes its own notes file | it writes the file, and returns only a count | save its return into the file exactly as it came back. Never retype, merge, or summarize it |
| Waiting for subagents | follow the host's wait model: wait in the same turn on blocking hosts, or yield on reactive-wakeup hosts until completions arrive | never poll in a loop with `sleep`; on blocking hosts, never end your turn to wait |
| A different model family for verifying | offered in step 1, used only on a yes | a fresh agent on the same model verifies |
| `python3` for `scripts/audit.py` | run the script | stop at step 1 and say the ledger check can't run here. Never claim a check that didn't run |

## Concurrency, waiting and cleanup

- **Cap concurrency on large repos.** Run agents in parallel waves (or a sliding window) of **8–12 concurrent subagents** (lower to 5–8 if requests time out or saturate the network). Launching 50–100 streaming subagents simultaneously causes timeouts, stalls, and host/network saturation.
- **Wait natively, don't busy-poll.** Wait for each wave using the host's native wait mechanism (in-turn wait on blocking hosts, or reactive wakeup on async hosts — never busy-poll with `sleep`). On reactive-wakeup hosts, keep intermediate status notes terse (or silent while a wave is draining) so repeated wakeups don't bloat the lead's context. If the host can't run them in parallel, run them one after another.
- **Reap finished subagents.** On hosts where subagents stay alive until explicitly terminated (`kill` / `kill_all`), terminate finished subagents after each step (Step 4, Step 5, Step 7) once their files are saved and verified, so idle subagents don't accumulate.
- **Resume cleanly.** Before going on, run `audit.py check`: its first lines, `NO RETURN`, list any slice or flow with no notes file yet. If a run stops partway, for example at a usage limit, don't start over; resume as [step 6 of SKILL.md](../SKILL.md#6-check-the-ledger) says.

## Tiered models on large repos

Running every subagent on a flagship high-reasoning model burns quota fast on large repos (>20k lines or >8 slices). When the host supports choosing a model per subagent, offer this split in Step 1 (confirming once; never switch to another vendor without approval):

| Role | Recommended model tier | Why |
| --- | --- | --- |
| Lead, Flow reviewers (`F1`–`F8`), Hotspot readers, `SYS` reviewer, `medium+` verifiers | Strong / high-reasoning model | Flows, hotspots, and `medium+` verification find and prove nearly all `bar` and `high` defects |
| Cold regular slices, `[tests]` slices, `low`/`nit` batch verifiers (`batch-*`), sweep agents (`SWEEP-*`) | Faster / cheaper worker model | High volume, structured reading/grep work where a fast model cuts cost 50–80% |

## Calibration across models

Models differ in how readily they rate something serious. The examples in [severity.md](severity.md) set the line between `bar`, `high` and `medium`, so every model rates against the same examples rather than its own habits. Give every reviewer and verifier the same `BAR` lines, whatever model it runs on.
