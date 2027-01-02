# Variant sweeps, root-cause clustering, and lessons

Finding one bug in one file often means the same mistake sits in sibling files. **Root-cause clustering** collapses repeated symptoms into one actionable fix card, a **variant sweep** hunts sibling occurrences, and a **lesson** proposes one mechanical guard so the mistake does not return. Lessons are proposed, never applied.

## 1. Root-cause clustering (`CAUSE` -> `CLUSTER` -> `DEPENDS`)

When an audit has `>5` verified `medium+` findings (or in `standard`/`deep`), run:

```sh
python3 -I -S -B <skill-dir>/scripts/audit.py cluster-plan <audit-dir>
```

`cluster-plan` groups verified findings sharing the exact same `CAUSE` tuple (`mech`, `guard`, `fix`). To merge two or more verified findings into one root-cause cluster, add a `CLUSTER` line to `<audit-dir>/lead.txt`:

```text
CLUSTER C-1 S2-09 S4-03 P1-1: routes load orders by ID without tenant ownership check
DEPENDS S4-03: S2-09
```

**Verified Merge vetoes (enforced by `audit.py check`):**
- Never cluster findings with conflicting `CAUSE` (`mech`, `guard`, or `fix`) — `check` flags `BAD CLUSTER`.
- Never cluster refuted or unverified findings (`BAD CLUSTER`), and never create a `DEPENDS` cycle (`BAD DEPENDS`).
- Only findings sharing the **exact** same mechanism, missing guard, and single fix shape belong in one `CLUSTER`.

## 2. Lead: run variant sweeps (`standard` and `deep` only)

- **Mode rule:** `gate` and `quick` modes **skip variant sweeps** (2 waves total). `standard` and `deep` sweep **verified `bar` and `high` findings** (pass `--include-medium` or `--include-low` only if explicitly asked).
- Don't sweep in your own context — run `sweep-plan` and hand batches to fresh agents in waves of 8–12:

```sh
python3 -I -S -B <skill-dir>/scripts/audit.py sweep-plan <audit-dir> --write-inputs
```

Give each sweep agent:

```text
Sweep <repo path> at commit <commit> for more instances of each verified finding's root cause.
Your findings are in <audit-dir>/inputs/SWEEP-<n>.txt.
Read "3. Sweep agent" in <skill-dir>/references/lessons.md and follow it.
Write SWEPT lines plus any new FIND/CITE/FIX/LIKE lines (IDs P<n>-1, P<n>-2...) to <audit-dir>/notes/SWEEP-<n>.txt, and return only a count.
```

Verify any new `P<n>-` findings via `verify-plan --write-inputs`, then re-run `audit.py check <audit-dir>`.

## 3. Sweep agent: 4-mode neuro-symbolic sweep ladder

Start with the highest-precision deterministic search available and read every match in context:
1. **Structural AST/pattern query** (if `ast-grep`, `semgrep`/`opengrep`, or Python `ast` fits): match exact call shape or missing guard.
2. **Scoped symbol / regex grep** (`rg` / `grep -rn`): search for the API, SQL/template sink, or sibling route decorator from `CITE`.
3. **Sibling & cross-file comparison:** check every peer file in the same directory/package for the omitted check, lock, or cleanup.
4. **Negative / inverse search:** list all handlers/endpoints in a module and filter for those *missing* the guard present on peers.

Write one `SWEPT` line per finding (or group):

```text
SWEPT S2-09 S2-11: rg "order_id" src/routes, checked each for tenant check -> P1-1
SWEPT S2-03: rg "\.total \+" src -> no more
```

If a cause cannot be grepped, explain why after `->`. For every real repeat, write `FIND`, `CITE` (exact verbatim contiguous lines — no `...` ellipses), `FIX`, and `LIKE <new-id> <parent-id>` to `<audit-dir>/notes/SWEEP-<n>.txt`. Safe matches are not findings.

## 4. Lead: write lessons (`standard` and `deep`)

Group verified findings (`Confirmed`, `Likely`, `Overstated`, `Understated` at `low+`, never `nit`/`Refuted`/`Unverified`) by **shared root cause and fix**. A lesson needs **2+ verified findings of one pattern, a `CLUSTER`, or 1 `bar` finding**. Every qualifying `LIKE` group or `CLUSTER` needs a `LESSON` or `NOLESSON <id>: <why>` line in `lead.txt`.

1. **Check existing rules first:** grep instruction files, lint configs, CI, and ADRs. Record `existing rule <path:line>` or `existing rule none`. If a rule exists and was broken, propose **enforcing** it — never restate prose.
2. **5-tier guard hierarchy (pick the highest tier that fits):**
   - `type`: make the illegal state unrepresentable via branded/newtype/schema types.
   - `lint` / `check`: AST lint rule, Semgrep/ast-grep rule, CI check, or test assertion.
   - `fitness`: architectural fitness test (dependency direction, auth-parity test, export-surface test).
   - `pattern` / `config` / `mutation`: one shared safe primitive replacing duplicated logic, strict compiler/runtime config, or targeted mutation check.
   - `rule`: a short instruction-file rule (last resort only; replace stale lines where possible).

Write one line per lesson in `lead.txt`:

```text
LESSON L-1: handlers skip ownership check siblings make; findings S2-09 P1-1; existing rule none; guard pattern: one loadOrderForUser() helper in src/orders/access.ts
```

Write `<audit-dir>/lessons.diff` (unified diff, never applied) and verify proposed config/rule diffs pass 5 sanity gates: valid syntax, zero unintended existing-code breakage, minimal scope, no weakened checks, and clear failure message.
