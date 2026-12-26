# The ledger

`scripts/audit.py check` reads only these files inside `<audit-dir>`:
- `scope.tsv` (pins `# repo`, `# commit`, slices, hotspots, and exclusions)
- `prior.tsv` (in `--since` follow-ups; enforces `PRIOR` coverage)
- `notes/*.txt`
- `verify/*.txt`
- `lead.txt`
- flows (`- F<n>.`) in `map.md`

Everything else (`map.md` prose, `links.tsv`, `cycles.tsv`, `inventory.md`, `inputs/`, `prior.txt`, `lessons.diff`) is ignored by `check`. Prose around ledger lines is allowed.

## Files

| File | Written by | Holds |
| --- | --- | --- |
| `scope.tsv` | `audit.py scope` | repo root, commit, files, slices, hotspots, exclusions |
| `links.tsv`, `cycles.tsv`, `inventory.md` | `audit.py scope` | cross-slice imports, runtime cycles, deps/exports/dead-file/dup-test/weak-test leads |
| `prior.tsv` | `audit.py scope --since` | earlier non-refuted findings (each must get a `PRIOR` line) |
| `map.md` | lead | architecture, trust boundaries, bar, rules/decisions, `- F<n>.` flows |
| `lead.txt` | lead | `MODE`, `BAR`, `TOOL`, `GAP`, `T-` findings, `DUP`, `AREA`, `DECISION`, `ROUTE`, `LESSON`, `NOLESSON`, `PRIOR`, `SUMMARY` |
| `notes/<S3>.txt`, `<F2>.txt`, `<S3>-a.txt`, `<S3>-b.txt`, `SYS.txt` | reviewers | `FILE`, `FIND`, `CITE`, `FIX`, `BARPOINT` |
| `notes/SWEEP-<n>.txt` | sweep agents | `SWEPT`, new `FIND`/`CITE`/`FIX` (`P<n>-1`), `LIKE <P1-1> <parent>` |
| `inputs/<group>.txt` | `verify-plan` / `sweep-plan --write-inputs` | exact input lines for each verifier or sweep agent |
| `verify/<group>.txt`, `verify/recheck-<n>.txt` | verifiers | `VERDICT`, `PROOF`, `SEVERITY`, `REFUTE`, `BARPOINT`, `SPOT` |

A `verify/recheck-<n>.txt` verdict replaces earlier verdicts (`VERDICT`, `SEVERITY`, `PROOF`, `REFUTE`, `BARPOINT`) for that ID; the highest `<n>` wins.

## Line formats

```text
MODE gate
BAR B-1: no change may let one team see another team's data (CONTRIBUTING.md:41)
BAR default
TOOL typecheck: pnpm check-types -> passed (0 errors)
GAP performance of export path: needs Postgres; services not allowed
FILE src/orders.py: computes order totals and tax; checked rounding, empty carts, currency; S2-03
FIND S2-03 src/orders.py:42 high bug: total is null for a first order, because find() returns None
CITE S2-03 src/orders.py:42: total = order.total + fee
FIX S2-03: default order.total to 0 in create_order()
BARPOINT S2-09 B-1: any member of team A can list team B's orders via /orders?team=
VERDICT S2-03 Confirmed: ran create_order() for a new customer in a temp copy -> TypeError
PROOF S2-03: python3 -c "..." raised TypeError
VERDICT S2-05 Overstated: real, but only reachable from admin import which validates first
SEVERITY S2-05 medium: admin-only path with upstream check
VERDICT S2-04 Refuted: handler rejects unverified customers at line 77
REFUTE S2-04 src/orders.py:77: if not customer.verified: raise Forbidden()
SPOT src/tax.py: accurate: note's "rounds half-even" matches line 18
DUP S5-02 of S2-03
AREA orders blocked solid: S2-09 (B-1 tenant leak); core domain and tests are otherwise clean
AREA billing ready strong: 0 bar findings; clean retry idempotency and strict types
DECISION D-1 docs/adr/0002-floats.md:9: money stored as floats; evidence: S2-07 and S4-01 show rounding errors
ROUTE S2-03: backlog issue #41
SWEPT S2-09: grep -rn "order_id" src/routes -> P1-1
LIKE P1-1 S2-09
LESSON L-1: handlers skip ownership check siblings make; findings S2-09 P1-1; existing rule none; guard pattern: shared load_order_for(user) helper
NOLESSON P1-4: vendored parser scheduled for removal
PRIOR S3-02: fixed: src/orders.py:42 now defaults total to 0
SUMMARY Solid architecture overall, blocked by one tenant-isolation leak in orders.
```

- `MODE`: `gate`, `quick`, `standard`, or `deep` (in `lead.txt`).
- ID prefixes: `S3-`, `S3A-`, `S3B-`, `F2-`, `SYS-`, `P1-`, `T-`.
- Severities: `bar`, `high`, `medium`, `low`, `nit`. Every `bar` finding needs `BARPOINT` and `PROOF`.
- Verdicts: `Confirmed`, `Likely`, `Overstated` (needs lower `SEVERITY`), `Understated` (needs higher `SEVERITY`, plus `PROOF` + `BARPOINT` if raised to `bar`), `Refuted` (needs code-cited `REFUTE`), `Unverified`. Only verifiers change severity.
- Library citations: `CITE <id> <pkg>@<ver> <path-inside-pkg>:<line>: <exact code>` (package-relative path, checked in `node_modules`, `.pnpm`, `.bun`, workspace packages, or `.venv`/`venv`/`$VIRTUAL_ENV`, or flagged `UNCHECKED` if uninstalled). Quote one exact verbatim line or contiguous lines without `...` ellipses.
- `SPOT`: `accurate` / `partly accurate` (pass) or `wrong` / `partly wrong` (fail).
- `AREA`: `ready` or `blocked`, plus health `strong`, `solid`, `debt`, or `risky` (in `lead.txt`).
