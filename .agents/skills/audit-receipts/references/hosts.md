# Hosts and models

The workflow runs in any agent host and on any model. It relies on a few capabilities, never on one host's tool names. For each, use the host's own way of doing it. Where the host has none, use the fallback and say so in the report.

| It needs | Where the host has it | Where it doesn't |
| --- | --- | --- |
| Subagents | the host's own tool for starting an agent | review each slice yourself, one at a time, rereading from the start each time, once for each reader the slice needs, in its order. Say so in the report: a second reading of your own isn't independent of the first |
| A subagent that writes its own notes file | it writes the file, and returns only a count | save its return into the file exactly as it came back. Never retype, merge, or summarize it |
| Waiting for subagents | follow the host's wait model: wait in the same turn on blocking hosts, or yield on reactive-wakeup hosts until completions arrive | never poll in a loop with `sleep`; on blocking hosts, never end your turn to wait |
| A different model family for verifying | offered in step 1, used only on a yes | a fresh agent on the same model verifies |
| `python3` for `scripts/audit.py` | run the script | stop at step 1 and say the ledger check can't run here. Never claim a check that didn't run |

## Waiting

Start every agent of a step at once, in parallel where the host allows. Then wait for all of them before the next step using the host's native wait mechanism (in-turn wait on blocking hosts, or reactive wakeup on async hosts — never busy-poll with `sleep`). If the host can't run them in parallel, run them one after another. Before going on, run `audit.py check`: its first lines, `NO RETURN`, list any slice or flow with no notes file yet.

If a run stops partway, for example at a usage limit, don't start over. Resume as [step 6 of SKILL.md](../SKILL.md#6-check-the-ledger) says.

## Calibration across models

Models differ in how readily they rate something serious. The examples in [severity.md](severity.md) set the line between `bar`, `high` and `medium`, so every model rates against the same examples rather than its own habits. Give every reviewer and verifier the same `BAR` lines, whatever model it runs on.
