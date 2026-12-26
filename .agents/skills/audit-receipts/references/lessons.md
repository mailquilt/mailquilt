# Variant sweeps and lessons

Finding one bug in one file often means the same mistake sits in sibling files. A **variant sweep** searches the repo for repeats of high-impact root causes, and a **lesson** proposes one concrete guard (check, shared helper, or rule) so the mistake doesn't recur. Lessons are proposed, never applied.

## 1. Lead: run variant sweeps on high-impact findings only

In `gate` mode, sweep **verified `bar` findings only**. In `standard` and `deep`, sweep **verified `bar` and `high` findings** (sweeping `medium`/`low` noise has negligible ROI on large repos; pass `--include-medium` or `--include-low` only if asked).

Don't sweep in your own context — run `sweep-plan` and hand batches to fresh agents (a fast worker model works well) in waves of 8–12:

```sh
python3 <skill-dir>/scripts/audit.py sweep-plan <audit-dir> --write-inputs
```

Give each sweep agent:

```text
Sweep <repo path> at commit <commit> for more instances of each verified finding's root cause.
Your findings are in <audit-dir>/inputs/SWEEP-<n>.txt.
Read "2. Sweep agent" in <skill-dir>/references/lessons.md and follow it.
Write SWEPT lines plus any new FIND/CITE/FIX/LIKE lines (IDs P<n>-1, P<n>-2...) to <audit-dir>/notes/SWEEP-<n>.txt, and return only a count.
```

Verify any new `P<n>-` findings via `verify-plan --write-inputs`, then re-run `audit.py check <audit-dir>`.

## 2. Sweep agent: search for repeats of each cause

For each finding (or group sharing one root cause), identify the searchable code pattern (an idiom, call, regex/scanner, missing guard, or misused API) starting from its `CITE` lines, grep the repo, and read every match in context.

Write one `SWEPT` line per finding (or group):

```text
SWEPT S2-09 S2-11: grep -rn "order_id" src/routes, checked each for owner check -> P1-1
SWEPT S2-03: grep -rn "\.total +" src -> no more
```

If a cause cannot be grepped, explain why after `->`. For every real repeat, write `FIND`, `CITE` (exact verbatim line or contiguous lines — no `...` ellipses), `FIX`, and `LIKE <new-id> <parent-id>` to `<audit-dir>/notes/SWEEP-<n>.txt`. Safe matches aren't findings.

## 3. Lead: write lessons (`standard` and `deep`)

Group verified findings (`Confirmed`, `Likely`, `Overstated`, `Understated` at `low+`, never `nit`/`Refuted`/`Unverified`) by **shared root cause and fix** (not broad category labels). A lesson needs **2+ verified findings of one pattern, or 1 `bar` finding**. Every `LIKE` cluster qualifying for a lesson needs a `LESSON` or `NOLESSON <id>: <why>` line in `lead.txt`.

1. **Check existing rules first:** grep instruction files, lint configs, CI, and ADRs. Record `existing rule <path:line>` or `existing rule none`. If a rule exists and was broken, propose **enforcing** it — never restate it.
2. **Pick the strongest cheap guard:**
   - `check`: automated lint rule, type, test, or CI step (preferred).
   - `pattern`: one shared helper/primitive replacing duplicated ad-hoc logic, recorded in an ADR.
   - `rule`: a short line in project instruction files (only when neither fits; replace stale lines where possible).

Write one line per lesson in `lead.txt`:

```text
LESSON L-1: handlers skip ownership check siblings make; findings S2-09 P1-1; existing rule none; guard pattern: one loadOrderForUser() helper in src/orders/access.ts
```

Write `<audit-dir>/lessons.diff` (unified diff, never applied) for any proposed config/ADR/instruction edits.
