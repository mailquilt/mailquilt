# Release gate and area health

Numeric `/10` scores built by subtracting points per finding break on real codebases: every fresh pass finds more edge cases, pinning scores at `7.5–8.5/10` forever and trapping maintainers on an endless audit treadmill.

This skill separates two distinct questions into **two independent answers**:
1. **Can we ship?** — a **binary Release Gate** computed mechanically from verified `bar` findings.
2. **How healthy is the architecture?** — a **4-dimension quantitative-floor Area Health** tier evaluated per package/subsystem, decoupled from raw bug count.

## 1. Release Gate (computed automatically)

`audit.py report` computes the overall Release Gate from verified findings:

- **`READY`**: `0` verified `bar` findings (including `0` open `still`/`partly` prior `bar` blockers, and required project checks green). **Stop auditing the whole repo here.**
- **`INCOMPLETE`**: `0` verified `bar` findings, but `1+` `Unverified` `bar` findings remain pending verification (e.g., under Tier-3 static-only isolation).
- **`NOT READY`**: `1+` verified `bar` findings (or open `still`/`partly` prior `bar` blockers), each with mandatory `PROOF` and `BARPOINT`.

Every `AREA` line carries its own local gate:
- `ready`: `0` verified `bar` findings in this area.
- `blocked`: `1+` verified `bar` findings in this area. **Must cite the verified `bar` finding ID(s)** — `audit.py check` rejects `blocked` without a verified `bar` ID, and rejects all-`ready` when verified `bar` findings exist.

## 2. Structural Health: 4-Dimension Quantitative Floor + Bounded Override

Evaluate each package, app, service, or infra area on 4 structural dimensions (`1`–`4` scale, where `4 = strong`, `3 = solid`, `2 = debt`, `1 = risky`), anchored by `arch_metrics.tsv`, `pkg_metrics.tsv`, `inventory.md`, and verified structural findings:

| Dimension | `4` (Strong) | `3` (Solid) | `2` (Debt) | `1` (Risky) |
| --- | --- | --- | --- | --- |
| **D1. Coupling & Boundaries** (`pkg_metrics.tsv`, `cycles.tsv`; repo context from `arch_metrics.tsv`) | `0` package cycles (`in_pkg_cycle=0`), `doud_ratio = 0`, `arcan_hubs = 0`, clean public boundary (repo `NCCD <= 1.1`) | Minor localized coupling, `0` cross-layer inversions, low `doud_ratio` (repo `NCCD <= 1.4`) | Recurring boundary leaks, elevated `doud_ratio` / `mod_violations`, or multi-file cycle (repo `NCCD > 1.4`) | Pervasive tangling, core/adapter inversion, or broken trust boundary (repo `NCCD > 1.8`) |
| **D2. Contracts & Safety Invariants** (verified `CLUSTER`s, `inventory.md`) | Clear schemas/exports, consistent guards across siblings | Isolated bug with clean local fix; contracts mostly aligned | Duplicated ad-hoc parsers/guards or repeated sibling omissions (`CLUSTER`) | Missing systemic auth/tenant/validation boundary across handlers |
| **D3. Testability & Verification** (`inventory.md`, `TOOL` runs) | Fast, trustworthy tests covering failure paths; `0` hollow/self-mocking leads | Good core coverage; minor weak-test leads | Hollow/self-mocking/skipped tests on risky paths or untested critical flows | Critical runtime paths untested or tests mask failures |
| **D4. Maintainability & Operability** (`arch_metrics.tsv`, `perf_candidates.tsv`) | Clean hotspots, bounded I/O, accurate docs/config | Localized complexity or minor perf/doc drift | Co-located smells (high churn + hub + N+1/env drift) slowing safe edits | Unbounded hot paths, opaque failures, or fragile deploy/migration state |

### Computing the floor tier (Power Mean `p = -2` + co-location caps)
Compute the conservative floor via the power mean `M = ( (D1^-2 + D2^-2 + D3^-2 + D4^-2) / 4 )^(-1/2)` (which penalizes a single weak pillar instead of letting three `4`s hide a `1`):
- `M >= 3.4` → `strong`
- `2.6 <= M < 3.4` → `solid`
- `1.7 <= M < 2.6` → `debt`
- `M < 1.7` → `risky`

**Co-location / hotspot cap:** if any single critical module combines **3+ structural smells** (e.g., top hotspot + runtime cycle/Hub + verified `CLUSTER` or hollow tests), cap that area at `debt` (never `strong`/`solid`) until untangled.

**Bounded receipted override (`±1` tier max):** the lead may adjust the computed floor by at most **1 tier** (e.g., `solid` → `strong` or `solid` → `debt`) **only** with concrete code/metric evidence named directly in the `AREA` reason. Never override `risky` → `solid` or skip two tiers.

## Format and rules

Write one `AREA` line per package or area in `<audit-dir>/lead.txt`:

```text
AREA @acme/core blocked solid: S1-02 (B-1 sanitizer bypass); D1=4 D2=3 D3=4 D4=3 — schemas, types, and boundaries are clean
AREA @acme/cli ready strong: 0 bar findings; D1=4 D2=4 D3=4 D4=4 — clean command boundaries, exit codes, and tests
AREA @acme/renderer blocked debt: S4-01 (B-1 XSS); D1=3 D2=2 D3=2 D4=2 — ad-hoc HTML regex duplicated across 5 files (C-1)
```

Rules enforced by `audit.py check`:
- `AREA` lines belong only in `lead.txt`, with no duplicate area names.
- Refuted and `Unverified` findings **never** justify `blocked` or degrade health (`audit.py check` rejects them).
- Isolated edge-case bugs do **not** disqualify an area from `strong` when its 4 structural dimensions are strong.
- A planned, unbuilt feature is never a blocker or health downgrade unless docs/UI already promise it works.
