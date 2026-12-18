# Release gate and area health

Numeric `/10` scores built by subtracting points per finding break on real codebases: every fresh pass on a large repo finds more edge cases, so scores stay pinned at `7.5–8.5/10` forever even after major hardening, and maintainers get trapped on an endless audit treadmill.

This skill separates two distinct questions into **two independent answers**:
1. **Can we ship?** — a **binary Release Gate** computed directly from verified `bar` findings.
2. **How healthy is the architecture?** — a fixed **Area Health** tier evaluated per package/subsystem, decoupled from raw bug count.

## 1. Release Gate (computed automatically)

`audit.py report` computes the overall Release Gate from verified findings:

- **`READY`**: `0` verified `bar` findings (and required project checks green). **Stop auditing the whole repo here.**
- **`NOT READY`**: `1+` verified `bar` findings (each with mandatory `PROOF` and `BARPOINT`).

Every `AREA` line carries its own local gate:
- `ready`: `0` verified `bar` findings in this area.
- `blocked`: `1+` verified `bar` findings in this area. **Must cite the verified `bar` finding ID(s)** — `audit.py check` rejects `blocked` without a verified `bar` ID, and rejects all-`ready` when verified `bar` findings exist.

## 2. Structural Health (fixed rubric — NOT `10 - bug_count`)

Rate each package, app, service, or infra area on how cleanly it is engineered and maintained, independent of isolated bugs:

| Health | Criteria |
| --- | --- |
| `strong` | Clear public API/contracts, sound security/trust boundaries, trustworthy tests, low coupling, docs match code. Isolated edge-case bugs do **not** disqualify an area from `strong`. |
| `solid` | Good overall structure that supports the next year of work; minor localized debt or a few `medium`/`high` issues that have clean, local root-cause fixes. |
| `debt` | Recurring structural friction across files — duplicated core logic (e.g. ad-hoc parsers/scanners repeated across modules), brittle guards, weak/hollow test coverage, or wide API drift that makes routine changes error-prone. |
| `risky` | Fundamental architectural or boundary failure — missing trust boundaries, pervasive coupling/cycles, or design that makes safe changes unusually hard. |

## Format and rules

Write one `AREA` line per package or area in `<audit-dir>/lead.txt`:

```text
AREA @acme/core blocked solid: S1-02 (B-1 sanitizer bypass); schemas, types, and command model are clean
AREA @acme/cli ready strong: 0 bar findings; clean command boundaries, exit codes, and test coverage
AREA @acme/renderer blocked debt: S4-01 (B-1 XSS); ad-hoc HTML regex scanning duplicated across 5 files
```

Rules enforced by `audit.py check`:
- `AREA` lines belong only in `lead.txt`, with no duplicate area names.
- Refuted and `Unverified` findings **never** justify `blocked` or degrade health (`audit.py check` rejects them).
- A planned, unbuilt feature is never a blocker or health downgrade unless docs/UI already promise it works.
- Areas compare parts of *this* codebase; fixing verified `bar` blockers moves an area cleanly from `blocked` → `ready`.
