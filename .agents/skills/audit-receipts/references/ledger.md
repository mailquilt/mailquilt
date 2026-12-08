# The ledger

The ledger is every line the agents and you write. `scripts/audit.py check` reads only these:

- `scope.tsv`
- `notes/*.txt`
- `verify/*.txt`
- `lead.txt`
- the flows in `map.md`

Everything else in the audit folder is for agents to read, and the check ignores it. That includes `map.md`'s prose, `links.tsv`, `cycles.tsv`, `inventory.md`, `inputs/`, `prior.tsv`, `prior.txt` and `lessons.diff`. Prose around the lines is allowed, and the check reads only the lines.

## Files

| File | Written by | Holds |
| --- | --- | --- |
| `scope.tsv` | `audit.py scope` | files, slices, hotspots and what was left out |
| `links.tsv` | `audit.py scope` | which slices import which |
| `cycles.tsv` | `audit.py scope` | the import cycles at run time |
| `inventory.md` | `audit.py scope` | dependencies, package entry points, unimported files and same-body tests to check |
| `prior.tsv` | `audit.py scope`, in a follow-up | the earlier findings |
| `map.md` | you | the system, the bar, rules, decisions, and flows as `- F<n>.` items |
| `lead.txt` | you | `MODE`, `BAR`, `TOOL`, `GAP`, your `T-` findings, `DUP`, `SCORE`, `DECISION`, `ROUTE`, `LESSON`, `NOLESSON`, `PRIOR`, `SUMMARY` |
| `notes/<S3>.txt`, `notes/<F2>.txt` | each slice and flow reviewer | `FILE`, `FIND`, `CITE`, `FIX`, `BARPOINT` |
| `notes/<S3>-a.txt`, `-b` (`-c`) | the two readers of a hotspot slice in Deep mode (plus optional reader c if asked), or readers a and b of any slice when the user asked for two readers | the same |
| `notes/SYS.txt` | the system reviewer, in Deep mode | the same |
| `notes/SWEEP-<n>.txt` | each sweep agent | `SWEPT` for each verified finding at `medium` and above; `FIND`, `CITE`, `FIX`; and `LIKE <P1-n> <id>` for the finding each repeats |
| `verify/SWEEP.txt` | the sweep findings' verifier | verdicts |
| `inputs/<group>.txt` | `audit.py verify-plan --write-inputs` (or you) | what one verifier checks, for each packed group `verify-plan` prints (`verify-<n>`, solo slice/flow name, or `batch-<n>`): the `FIND`, `CITE`, `FIX` and `BARPOINT` lines, copied, and the spot files' `FILE` lines |
| `verify/<group>.txt`, `verify/recheck-<n>.txt` | each verifier | `VERDICT`, `PROOF`, `SEVERITY`, `REFUTE`, `BARPOINT`, `SPOT` |

A recheck's verdict replaces the earlier one, with its `SEVERITY`, `PROOF`, `REFUTE` and `BARPOINT` lines. So a recheck that leaves a finding at the bar writes its own `BARPOINT`. The highest recheck number wins.

## Lines

```text
MODE standard
BAR B-1: no change may let one team see another team's data (CONTRIBUTING.md:41)
BAR default
TOOL pip-audit: pip-audit -r requirements.txt -> no known vulnerabilities
GAP performance of the export path: needs Postgres, and services weren't allowed
FILE src/orders.py: computes order totals and tax; checked rounding, empty carts, currency; S2-03
FIND S2-03 src/orders.py:42 high bug: total is null for a first order, because find() returns None and line 42 adds a fee to it
CITE S2-03 src/orders.py:42: total = order.total + fee
FIX S2-03: default order.total to 0 where the order is created, in create_order()
BARPOINT S2-09 B-1: any member of team A can list team B's orders through /orders?team=
VERDICT S2-03 Confirmed: ran create_order() for a new customer in a temp copy and got a TypeError
PROOF S2-03: python -c "from orders import create_order; create_order(new_customer())" raises TypeError
VERDICT S2-05 Overstated: real, but only reachable from the admin import, which validates totals first
SEVERITY S2-05 medium: an admin would see one wrong total, and the import's check catches it
VERDICT S2-04 Refuted: the handler rejects unverified customers before this code runs
REFUTE S2-04 src/orders.py:77: if not customer.verified: raise Forbidden()
SPOT src/tax.py: accurate: the note's "rounds half-even" is line 18
DUP S5-02 of S2-03
SCORE orders 7/10: S2-03 (-2, every first order), S2-05 and S2-06 (-1 together)
DECISION D-1 docs/adr/0002-floats.md:9: money is stored as floats; evidence: S2-07 and S4-01 are rounding errors this causes
ROUTE S2-03: existing issue #41 plans this fix
SWEPT S2-09 S2-11: grep -rn "def .*order_id" src/routes, read each for an owner check -> P1-2
SWEPT S2-03: grep -rn "\.total +" src -> only orders.py:3
LIKE P1-2 S2-09
LESSON L-1: handlers skip the ownership check their siblings make; findings S2-09 P1-2; existing rule none; guard pattern: one load_order_for(user) helper, recorded in an ADR
NOLESSON P1-4: the vendored parser it repeats in is replaced in the planned upgrade (ROADMAP.md:12)
PRIOR S3-02: fixed: src/orders.py:42 now reads total = (order.total or 0) + fee
SUMMARY Sound core with two cross-team leaks in the order routes.
```

- `MODE` is `quick`, `standard` or `deep`. A follow-up uses the mode of its depth.
- Finding IDs start with the slice or flow (`S3-`, `F2-`; `S3A-`, `S3B-`, `S3C-` for the readers of slice S3). They start `SYS-` for the system reviewer, `P1-`, `P2-` for the sweep agents, and `T-` for your own findings from tools.
- Severities are `bar`, `high`, `medium`, `low` and `nit`, defined in [severity.md](severity.md). Every finding whose final severity is `bar` has a `BARPOINT` line naming one of the `BAR` lines, or a point of the default bar.
- Verdicts are `Confirmed`, `Likely`, `Overstated` (with a `SEVERITY` line, lower than the finding's), `Understated` (with a `SEVERITY` line, higher than the finding's, plus `PROOF` and `BARPOINT` if raised to `bar`), `Refuted` (with a `REFUTE` line quoting the code that disproves it) and `Unverified`.
- A severity changes only through a verifier (`Overstated` to lower, `Understated` to raise). You never change a verdict or a severity yourself.
- `FILE <path>:` may say which lines were read, as `FILE <path> (lines 1-80):`. A note on a file outside the scope, such as one a flow followed a call into, is kept but counts for nothing.
- A `CITE` or `REFUTE` of installed library code names the package, its version and the file inside the package, then the line: `CITE S11-01 nodemailer@10.5.0 dist/esm/smtp-connection/index.js:980: const err = this._formatError(`. Always give a line number, never a function name in its place. The check reads the quote from the installed copy (`node_modules`, pnpm's `node_modules/.pnpm`, or a `.venv`). If the package isn't installed where the audit runs, the quote is kept, and the report says it wasn't checked.
- `SPOT` is `accurate`, `partly accurate` (the note is right about what the file does, with small slips), `partly wrong` or `wrong`. The check treats `partly accurate` as accurate and `partly wrong` as wrong.
- `PRIOR <old-id>`, in a follow-up only, is `fixed`, `partly` or `still`, for each earlier finding and each earlier lesson.
