# The ledger

`scripts/audit.py check` reads only these files inside `<audit-dir>`:
- `scope.tsv` (pins `# repo`, `# commit`, slices, hotspots, and exclusions)
- `prescan.json` (when present; `CRITICAL` hazards must be acknowledged via `TOOL prescan:`, `GAP`, or a `FIND`)
- `prior.tsv` (in `--since` follow-ups; enforces `PRIOR` coverage and blocks Release Gate on `still`/`partly` `bar` priors)
- `notes/*.txt`
- `verify/*.txt` (exclusive provenance for `VERDICT`, `SEVERITY`, `REFUTE`, `PROOF`, and `SPOT`)
- `lead.txt`
- flows (`- F<n>.`) in `map.md`

Everything else (`map.md` prose, `INVARIANTS.md`, `links.tsv`, `cycles.tsv`, `arch_metrics.tsv`, `pkg_metrics.tsv`, `perf_candidates.tsv`, `HISTORY_SEEDS.md`, `sites_counts.tsv`, `sites_truth.json`, `impact.json`, `inventory.md`, `inputs/`, `prior.txt`, `lessons.diff`) is ignored by `check`. Prose around ledger lines is allowed.

## Files

| File | Written by | Holds |
| --- | --- | --- |
| `scope.tsv` | `audit.py scope` | repo root, commit, files, slices, calibrated hotspots, exclusions |
| `prescan.json` | `audit.py scope` *(on hazards)* | pre-git hostile-repo hazards (`.git/config`, symlinks, Unicode Trojan/BiDi) |
| `links.tsv`, `cycles.tsv` | `audit.py scope` | polyglot cross-slice imports & runtime cycles |
| `arch_metrics.tsv`, `pkg_metrics.tsv` | `audit.py scope` | repo-wide RC/NCCD/PC/hub summary & per-package Ca/Ce/instability/`doud_ratio`/cycles/hubs/`mod_violations` |
| `inventory.md`, `perf_candidates.tsv` | `audit.py scope` | deps/exports/publint/auth-parity/env-drift/security/weak-test & perf leads |
| `HISTORY_SEEDS.md`, `sites_counts.tsv` | `audit.py scope` | git bug-fix hotspot seeds & factual entry/sink counts |
| `prior.tsv`, `impact.json` | `audit.py scope --since` | earlier non-refuted findings (`PRIOR` targets) & 1-hop unchanged callers |
| `map.md`, `INVARIANTS.md` | lead | architecture, trust boundaries, invariants, bar, rules/decisions, `- F<n>.` flows |
| `lead.txt` | lead | `MODE`, `BAR`, `TOOL`, `GAP`, `T-` findings, `DUP`, `CLUSTER`, `DEPENDS`, `AREA`, `DECISION`, `ROUTE`, `LESSON`, `NOLESSON`, `PRIOR`, `SUMMARY` |
| `notes/<S3>.txt`, `<F2>.txt`, `PEER-*.txt`, `SYS.txt` | reviewers | `FILE`, optional `SITE`/`ASSUME`/`ASSUME_FIND`/`META`/`INVARIANT`/`SIBLINGS`/`GUARD`/`FIXLONG`, `FIND`, `CITE`, `FIX`, `BARPOINT` |
| `notes/SWEEP-<n>.txt` | sweep agents | `SWEPT`, new `FIND`/`CITE`/`FIX` (`P<n>-1`), `LIKE <P1-1> <parent>` |
| `inputs/<group>.txt` | `verify-plan` / `sweep-plan` | exact input lines (`FIX` stripped in verifier inputs to prevent anchoring) |
| `verify/<group>.txt`, `verify/recheck-<n>.txt` | verifiers | `VERDICT`, `PROOF`, `SEVERITY`, `REFUTE`, `BARPOINT`, `CAUSE`, `SPOT` |
| `REPORT.md`, `findings.json` | `audit.py report` | human markdown report (4-wave plan + cluster cards) + minified agent handoff JSON (`--sarif` optional) |

A `verify/recheck-<n>.txt` verdict replaces earlier verdicts (`VERDICT`, `SEVERITY`, `PROOF`, `REFUTE`, `BARPOINT`, `CAUSE`) for that ID; the highest `<n>` wins.

## Line formats

```text
MODE gate
BAR B-1: no change may let one team see another team's data (CONTRIBUTING.md:41)
BAR default
TOOL typecheck: pnpm check-types -> passed (0 errors)
GAP performance of export path: needs Postgres; services not allowed
FILE src/orders.py: computes order totals and tax; checked rounding, empty carts, currency; S2-03
SITE src/orders.py:42: mutates invoice total from request payload
ASSUME A1 src/orders.py:42: order.total is initialized to 0 before fee addition
FIND S2-03 src/orders.py:42 high bug: total is null for a first order, because find() returns None
CITE S2-03 src/orders.py:42: total = order.total + fee
ASSUME_FIND S2-03 A1: create_order() inserts NULL total on first order
FIX S2-03: default order.total to 0 in create_order()
BARPOINT S2-09 B-1: any member of team A can list team B's orders via /orders?team=
VERDICT S2-03 Confirmed: ran create_order() for a new customer in a temp copy -> TypeError
PROOF S2-03: python3 -c "..." raised TypeError
CAUSE S2-03 mech=null-deref guard=default-zero-total fix=init-total-zero
VERDICT S2-05 Overstated: real, but only reachable from admin import which validates first
SEVERITY S2-05 medium: admin-only path with upstream check
VERDICT S2-04 Refuted: handler rejects unverified customers at line 77
REFUTE S2-04 src/orders.py:77: if not customer.verified: raise Forbidden()
SPOT src/tax.py: accurate: note's "rounds half-even" matches line 18
DUP S5-02 of S2-03
CLUSTER C-1 S2-09 P1-1: order routes skip tenant ownership check
DEPENDS P1-1: S2-09
AREA orders blocked solid: S2-09 (B-1 tenant leak); D1=4 D2=2 D3=4 D4=3
DECISION D-1 docs/adr/0002-floats.md:9: money stored as floats; evidence: S2-07 and S4-01 show rounding errors
ROUTE S2-03: backlog issue #41
SWEPT S2-09: rg "order_id" src/routes -> P1-1
LIKE P1-1 S2-09
LESSON L-1: handlers skip ownership check siblings make; findings S2-09 P1-1; existing rule none; guard pattern: shared load_order_for(user) helper
NOLESSON P1-4: vendored parser scheduled for removal
PRIOR S3-02: fixed: receipt=src/orders.py:42 total now defaults to 0
SUMMARY Solid architecture overall, blocked by one tenant-isolation leak in orders.
```

- `MODE`: `gate`, `quick`, `standard`, or `deep` (in `lead.txt`).
- ID prefixes: `S3-`, `S3A-`, `S3B-`, `F2-`, `PEER-`, `SYS-`, `P1-`, `T-`.
- Severities: `bar`, `high`, `medium`, `low`, `nit`. Every `bar` finding needs `BARPOINT` and `PROOF`.
- Verdicts: `Confirmed`, `Likely`, `Overstated` (needs lower `SEVERITY`), `Understated` (needs higher `SEVERITY`, plus `PROOF` + `BARPOINT` if raised to `bar`), `Refuted` (needs executable code-cited `REFUTE` — comment/type-only and bare helper-call `REFUTE` lines fail `BAD REFUTE`), `Unverified`.
- Optional structured metadata: `SITE`, `ASSUME`, `ASSUME_FIND`, `CAUSE <id> mech=<m> guard=<g> fix=<f>`, `CLUSTER <C-n> <IDs>: <summary>`, `DEPENDS <id>: <blocker-IDs>`, `META`, `INVARIANT`, `SIBLINGS`, `GUARD`, `FIXLONG`.
- `LESSON` guard types: `type`, `lint`, `check`, `fitness`, `pattern`, `config`, `mutation`, `rule`.
- Library citations: `CITE <id> <pkg>@<ver> <path-inside-pkg>:<line>: <exact code>` (package-relative path, checked in `node_modules`, `.pnpm`, `.bun`, workspace packages, or `.venv`/`venv`/`$VIRTUAL_ENV`, or flagged `UNCHECKED` if uninstalled).
- `SPOT`: `accurate` / `partly accurate` (pass) or `wrong` / `partly wrong` (fail).
- `AREA`: `ready` or `blocked`, plus health `strong`, `solid`, `debt`, or `risky` (in `lead.txt`).
