# Follow-up audits and fix-regression checks

A follow-up audits **only files changed since an earlier audit plus their 1-hop `impact.json` callers**, mechanically verifies every earlier finding has a structured `PRIOR` receipt, and explicitly hunts **fix-induced regressions**.

**Stopping rule:** after fixing blockers from an audit, run a `--since` follow-up (never a fresh full-repo audit). Once verified `bar` findings reach `0` (`Release gate: READY`), stop broad auditing and switch to diff reviews for future PRs.

## Workflow differences

1. **Scope (`--since`) + bounded 1-hop impact expansion:** locate the earlier `<old-audit-dir>` (confirm with the user) and run:
   ```sh
   python3 -I -S -B <skill-dir>/scripts/audit.py scope --out <new-audit-dir> --since <old-audit-dir> [--runtime-only]
   ```
   `scope --since` keeps files changed between `<old-audit-dir>`'s pinned commit and `HEAD` **plus bounded 1-hop unchanged callers directly in `scope.tsv` (tagged `impact`)** so slice reviewers and `check` cover caller regressions, writes `prior.tsv` with every earlier non-refuted finding (carrying forward any `still`/`partly` priors from chained follow-ups), writes `impact.json`, and restricts `cycles.tsv` to cycles touching scoped files. If `--since` pulls in more than half the repo, warn the user and offer `--runtime-only` (`gate` mode) or narrowed paths.

2. **Map & flows:** copy the earlier bar, invariants, rules, and decisions, updating what changed. Keep only flows passing through changed files or their `impact.json` 1-hop callers.

3. **Run `fix_diff_guard.py` + hunt the 7 post-fix regression patterns:**
   Run `python3 -I -S -B <skill-dir>/scripts/fix_diff_guard.py --base <old-commit> --head HEAD` on the fix diff to catch test-assertion deletion, `@skip`/`xit`, `sys.exit(0)` cheats, lint-suppression creep, broad error swallowing, or dropped guard anchors. Then specifically hunt:
   1. **Ad-hoc scanner/regex patches** fixing one edge case while opening bypasses or O(N²) ReDoS on another.
   2. **Half-migrated wrappers/helpers** where some callers moved to the new safe helper and siblings stayed on the old one (check `impact.json` callers).
   3. **New imperative flags/guards** breaking undo/redo, keyboard focus, CSP, cross-realm usage, or concurrent saves.
   4. **Silent swallow / fail-open fallbacks** added to silence an exception rather than fixing the root cause.
   5. **Lock/transaction reordering** introducing deadlocks, nested-tx bugs, or premature commit.
   6. **Backward-compatibility / wire-format breaks** changing schema defaults, response keys, or CLI exit codes without updating callers.
   7. **Weakened or tautological regression tests** that mock the fixed unit or pass even if the fix is reverted.

4. **Two-pass claim-redacted `PRIOR` recheck (mechanically enforced by `check`):**
   Launch an independent agent (not a slice reviewer of the new diff), sharding `prior.tsv` into parallel batches of ~40–50 rows if large:
   - **Pass 1 (claim-redacted):** inspect the current code at each prior finding's path/symbol (and wherever it moved) *before* reading the fixer's commit messages or PR notes.
   - **Pass 2 (code-receipt verification):** judge each prior finding as `fixed`, `partly`, or `still`, citing concrete code/line evidence (`receipt=<path:line>` or `live=<path:line>` for `still`). `audit.py check` rejects vague `PRIOR` lines (e.g. "looks fixed", "appears resolved"), verifies `receipt=<path:line>` and `live=<path:line>` exist in range, and treats any `bar` prior marked `still` or `partly` as an active Release Gate blocker (`NOT READY` — must be cited by a `blocked` `AREA` line):
   ```text
   Recheck these earlier findings from <new-audit-dir>/prior.tsv (details in <old-audit-dir>/REPORT.md) against <repo path> at commit <commit>.
   Open the cited code (and wherever it moved) before reading commit messages, and judge each as fixed, partly, or still.
   Write one line per assigned prior.tsv finding to <new-audit-dir>/prior-<batch>.txt:
   PRIOR <old-id>: fixed: receipt=<path:line> <what code now enforces>
   PRIOR <old-id>: partly: receipt=<path:line> <what remains unfixed>
   PRIOR <old-id>: still: live=<path:line> <why defect persists>
   Also check earlier LESSON lines in <old-audit-dir>/lead.txt against changed files; if a lesson's pattern returned, raise a normal FIND/CITE in <new-audit-dir>/notes/ (do not write L-<n> into PRIOR).
   Return only a line count.
   ```
   Append all `<new-audit-dir>/prior*.txt` files unchanged into `<new-audit-dir>/lead.txt`.

5. **Area health & report:** update `AREA` lines for touched areas, run `audit.py check` until `PASS`, and run `audit.py report`. Summarize `fixed` / `partly` / `still` counts, any fix-induced regressions or `fix_diff_guard` flags, and whether `Release gate: READY` is reached.
