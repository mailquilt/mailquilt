# Fixing findings

Use this only when asked to make fixes. Change only the findings you were asked to fix.

## Phase 0 — Pre-edit lock & sanctioned escalation

1. **Verify against current `HEAD`:** re-read every cited file/line before editing. If a finding is stale, already fixed, invalid, or contradicts an existing test/spec, **do not force a patch or weaken tests** — mark it `skipped` or `blocked` (`ESCALATE: SPEC_CONFLICT`) with a 1-line reason and ask the human.
2. **Lock Semantic Anchors:** list every pre-existing guard, auth/tenant check, lock, validation, or error-raising invariant in the functions you will touch (`ANCHORS_PRESERVED`). Never drop an anchor to satisfy a finding or linter.
3. **Keep pre-existing test files read-only by default:** add new regression tests rather than weakening existing assertions. Any edit to an existing test assertion requires explicit human sign-off.
4. **State scope clearly:** name what must change, what must stay identical, and which callers/siblings share the broken invariant.

## Phase 1 — Decoupled test-first reproduction (`Lax-Init`)

1. **Write and run failing test `t0` BEFORE editing production code (`Lax-Init`):** author `t0` strictly from the finding specification against the public interface — without peeking at or coupling to your planned patch, and avoiding mocks of the unit under test — so test and fix do not share correlated assumptions. Record the raw failing command and error (`REPRO_BEFORE`).
2. **Add 2–3 bypass probes on security/boundary/auth findings:** test distinct bypass variants beyond the literal reproducer (e.g., sibling-prefix path lacking trailing `/`, alternate encoding, `null`/empty/negative input, cross-tenant ID) and keep every case that triggers.

## Phase 2 — Root-cause, producer-first sibling repair

- **Fix at the owning boundary:** make the smallest change that eliminates the root cause for *all* callers and siblings (check the callers and sibling modules listed under `Siblings / Guard:` or `diff_context.py` first; repair producer invariants before consumers).
- **Avoid stacking band-aids:** if a bug comes from a brittle regex/string scanner, duplicated guard, or scattered bypass flag (`skip_*`, `bypass_*`, `use_legacy_*`), consolidate or fix the shared primitive once.
- **Keep every check intact:** never weaken types (`as any`, `Any`), validation, lint rules (`# noqa`, `eslint-disable`, `@ts-ignore`), permissions, or error handling (no broad catch-log-return swallowing).
- **Preserve intentional contracts:** verify whether public consumers, stored data, or rolling deploys require compatibility; if temporary compatibility is needed, isolate it at one boundary.

## Phase 3 — Verify, perturb, counterfactually prune, and guard

1. **Run `t0`, bypass probes, and the repo test suite** (`REPRO_AFTER`).
2. **Diff-scoped predicate perturbation sanity check:** temporarily invert 1–3 modified predicates/boundaries (`<=` -> `<` or remove the new guard) in a throwaway check and confirm `t0` actually fails before reverting.
3. **Decoupled counterfactual minimality pruning:** after tests are green, map every changed production hunk to a finding ID, sibling, or caller. For any extra hunk (defensive generalization, unrequested refactor, data-flow rewrite), revert it and re-run tests — keep only hunks required to stay green and satisfy the finding.
4. **Run the deterministic 4-layer fix guard on the final pruned diff:**
   ```sh
   python3 -I -S -B <skill-dir>/scripts/fix_diff_guard.py --base <pre-fix-sha> --state-file <tmp>/fix-state.json
   ```
   `fix_diff_guard.py` inspects tracked, renamed, and untracked files (full AST checks for Python + token/regex test-assertion-drop, suppression, and empty-catch checks for JS/TS/Go/Rust/Java/C#). Resolve any `CRITICAL`/`HIGH` flag (test tampering, dropped semantic anchors, suppression creep, error swallowing, 2-cycle oscillation hash, or round > 3 → emit `ESCALATE: NON_CONVERGENT`).

## Phase 4 — Claim-redacted re-review & structured handoff

Review the final diff cold (hiding your own fix prose), tracing changed inputs, outputs, errors, and callers. Return a compact 7-key handoff receipt per finding:

```text
FINDING_ID: <id> (resolved | skipped | blocked)
ANCHORS_PRESERVED: <pre-existing guards kept>
SIBLINGS_CHECKED: <N> (<files/symbols or none>)
REPRO_BEFORE: <cmd -> failing exit/assertion>
REPRO_AFTER: <cmd -> passing exit>
BYPASS_VARIANTS_TESTED: <2-3 distinct inputs or N/A>
GUARD_SCRIPT: fix_diff_guard.py exit=0 (round=<1..3>, hash=<16-hex>)
```
