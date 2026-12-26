# Follow-up audits and fix-regression checks

A follow-up audits **only files changed since an earlier audit**, mechanically verifies every earlier finding has a `PRIOR` verdict, and explicitly hunts **fix-induced regressions**.

**Stopping rule:** after fixing blockers from an audit, run a `--since` follow-up (never a fresh full-repo audit). Once verified `bar` findings reach `0` (`Release gate: READY`), stop broad auditing and switch to diff reviews for future PRs.

## Workflow differences

1. **Scope (`--since`):** locate the earlier `<old-audit-dir>` (confirm with the user) and run:
   ```sh
   python3 <skill-dir>/scripts/audit.py scope --out <new-audit-dir> --since <old-audit-dir> [--runtime-only]
   ```
   `scope --since` keeps only files changed between `<old-audit-dir>`'s pinned commit and `HEAD`, writes `prior.tsv` with every earlier non-refuted finding, and restricts `cycles.tsv` to cycles touching changed files. If `--since` pulls in more than half the repo, warn the user and offer `--runtime-only` (`gate` mode) or narrowed paths.

2. **Map & flows:** copy the earlier bar, rules, and decisions, updating what changed. Keep only flows passing through changed files (plus any new risk introduced by the changes). Flow reviewers read unchanged files only when following a call.

3. **Hunt changed files + fix-induced regressions:**
   When auditing changed files after a wave of audit fixes, specifically hunt the #1 source of post-audit regressions:
   - **Ad-hoc scanner/regex patches** that fix one edge case while opening bypasses or O(N²) ReDoS on another.
   - **Half-migrated wrappers/helpers** where some callers migrated to a new safe helper and others stayed on the old one.
   - **New imperative flags/guards** that break undo/redo, keyboard focus, CSP, cross-realm usage, or concurrent saves.

4. **Recheck every earlier finding (`prior.tsv` — mechanically enforced by `check`):**
   Launch an independent agent (not a slice reviewer of the new diff). If `prior.tsv` has more than ~40–50 rows, shard it into parallel batches of ~40–50 rows (`prior-1.txt`, `prior-2.txt`, ...) so no single agent loses focus:
   ```text
   Recheck these earlier findings from <new-audit-dir>/prior.tsv (details in <old-audit-dir>/REPORT.md) against <repo path> at commit <commit>.
   Open the cited code (and wherever it moved) and judge each as fixed, partly, or still, quoting the code now there or stating what removed it.
   Write one line per assigned prior.tsv finding — `PRIOR <old-id>: <fixed|partly|still>: <evidence>` — to <new-audit-dir>/prior-<batch>.txt (or prior.txt for a single batch).
   Also check earlier LESSON lines in <old-audit-dir>/lead.txt against the changed files; if a lesson's pattern returned, raise a normal FIND/CITE in <new-audit-dir>/notes/ (do not write L-<n> into PRIOR).
   Return only a line count.
   ```
   Append all `<new-audit-dir>/prior*.txt` files unchanged into `<new-audit-dir>/lead.txt`. `audit.py check` enforces `NO PRIOR` for any missing ID from `prior.tsv`.

5. **Area health & report:** update `AREA` lines for touched areas, run `audit.py check` until `PASS`, and run `audit.py report`. Summarize how many earlier findings are `fixed` / `partly` / `still`, whether any fix introduced a regression, and whether `Release gate: READY` is reached.
