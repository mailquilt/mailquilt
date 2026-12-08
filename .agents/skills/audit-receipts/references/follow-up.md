# Follow-up

A follow-up audits only the files changed since an earlier audit, at Quick, Standard or Deep depth. It rechecks every earlier finding and lesson where it was. Use it when an earlier audit folder from this skill exists and the user asks to re-audit, check fixes, or audit again before a release.

## What changes in the workflow

- **Step 1.** Find the earlier audit folder (`audits/<date>-<commit>/`) and confirm with the user which one to follow. Run scope with `--since`:

  ```sh
  python3 <skill-dir>/scripts/audit.py scope --out audits/<new name> --since audits/<old name>
  ```

  It keeps only the files changed between the earlier audit's pinned commit and now, and lists every other file as unchanged. Files that only import a changed file aren't pulled back in. It writes `prior.tsv` with the earlier findings: ID, path, line, final severity and claim. `cycles.tsv` lists only cycles through a changed file. An earlier cycle that's still there is rechecked with its finding.

  If the earlier folder has no pinned commit, or its commit isn't in history, say so and offer a full audit instead. If `--since` pulls in more than half the repo's slices (for example after a wide refactor or big wave of fixes), tell the user in Step 1 and offer narrowing paths, running Quick mode, or using a tiered-model Standard audit rather than a near-full follow-up.

- **Step 2.** Copy the earlier map's bar, rules and decisions, and update what changed. Keep only the flows that pass through a changed file. Add a flow only for a new question the changes raise. A flow reviewer traces its question through the changed files, and opens unchanged files only to follow a call. It writes `FILE` lines only for files in the new scope, and so does the system reviewer in Deep mode. A note on any other file counts for nothing.
- **Steps 3 to 6** run as usual on the new scope. New finding IDs don't continue the old ones. The old IDs appear only in `PRIOR` lines.
- **Rechecking earlier findings.** Start one agent, not a reviewer of the new slices, with this brief, filled in:

  ```text
  Recheck these findings from an earlier audit of <repo path>, now at commit <commit>.
  The earlier findings: <path to prior.tsv>, with their claims in <old audit>/REPORT.md.
  The earlier lessons: the LESSON lines in <old audit>/lead.txt.
  For each finding, open the code at the place it cites, and wherever that code moved, and decide whether it's fixed, partly fixed, or still there.
  For each lesson, say whether its pattern came back in the changed files, naming new finding IDs from <new audit>/notes/ if any.
  Write one line each, `PRIOR <old-id>: <fixed|partly|still>: <evidence>`, to <new audit>/prior.txt, the only file you may write.
  Evidence quotes the code now at that place, or says what removed it. Return only how many lines you wrote.
  ```

  For a lesson, `fixed` means the pattern didn't come back, and `still` names the new findings that repeat it.

  Then append `prior.txt`'s lines to `lead.txt` unchanged, so the check and the report read them.

- **Step 7.** Score only the parts the changes touched, and say so. Lessons come from the new findings, plus any earlier lesson whose pattern came back.
- **Step 8.** The report's appendix lists the `PRIOR` results. The reply says how many earlier findings are fixed, partly fixed, and still there. It also says which earlier lessons' patterns came back.

## Done when

Every earlier finding in `prior.tsv` and every earlier lesson has a `PRIOR` line in `lead.txt`, and the check prints `PASS`.
