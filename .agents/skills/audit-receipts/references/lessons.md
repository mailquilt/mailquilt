# Lessons

Findings get fixed one at a time. The same kinds of mistake come back unless something changes how the code is written. A lesson turns a recurring pattern in the verified findings into one proposed guard: a check, a shared way of doing it, or a rule. Lessons are proposed, never applied.

Lessons are written in Standard and Deep mode, after the ledger check passes, so they rest only on verified findings.

## Hand the sweep to fresh agents

This section is for the lead. Before grouping findings into lessons, have the repo swept for more of each verified `medium` and above finding's cause (sweeping `low` findings has negligible ROI on large repos; pass `--include-low` if the user specifically asks to sweep `low` findings too).

Don't do the sweep yourself. By now your context holds the whole audit, and a lead sweeping at the end of it settles for the first search. Run `python3 <skill-dir>/scripts/audit.py sweep-plan <audit-dir> --write-inputs` to batch unswept verified findings at `medium` and above (about 40 each, keeping each slice's or flow's findings together) into `inputs/SWEEP-<n>.txt`, then hand each batch to a fresh agent that raised none of the findings, in parallel waves (8–12 concurrent):

```text
You're sweeping a codebase audit of <repo path> at commit <commit> for more of each verified finding's cause.
Your findings are in <audit-dir>/inputs/SWEEP-<n>.txt.
Read the section "Sweep for more of each pattern" of <skill-dir>/references/lessons.md and do what it says for each of your findings.
Write the SWEPT lines and the new findings' FIND, CITE, FIX and LIKE lines, with IDs P<n>-1, P<n>-2 and on, to <audit-dir>/notes/SWEEP-<n>.txt, the only file you may write.
Don't verify the new findings or write lessons. Return only how many lines you wrote.
```

When they're done, verify the new findings as any finding is, into `verify/SWEEP.txt` (or `verify-plan` groups), and run the check again. In Standard and Deep, the check reports any verified finding at `medium` or above with no `SWEPT` line as `NOT SWEPT`, so no serious finding's cause goes unsearched.

## Sweep for more of each pattern

This section is for a sweep agent. A reviewer who finds a mistake usually finds it once, in its own slice, though the same mistake often sits in other slices too. So take each of your findings and ask what code causes it. A docs or test finding usually has a line of code behind it too.

Where that cause is code you can search for, search the whole repo for the same thing, starting from the code its `CITE` lines quote. A searchable cause is a call, an idiom or a misused API, such as a secret compared with `==` rather than a constant-time compare, or a temporary file written and never removed.

For each finding, or each group of them with one cause, write what you searched and what it found:

```text
SWEPT <ids>: <the search, such as a grep pattern and where> -> <the matches it led to, or "no more">
```

Where the cause can't be searched for, say so and why after the `->`.

Read each match in place. Write the ones that are the same mistake to your `notes/SWEEP-<n>.txt`, as `FIND`, `CITE` and `FIX` lines with IDs `P<n>-1`, `P<n>-2` and on. Each new finding also gets a `LIKE <its id> <id of the finding it repeats>` line. A match that's safe in its context isn't a finding.

## Find the patterns

Group the verified findings (Confirmed, Likely or Overstated) by the mistake behind them, not by file or category. "Three tests that mock the function they test" is a pattern. "Three test findings" isn't. One pattern means one cause and one fix. If the findings would need different fixes, they're different patterns, however a theme such as "docs drift" or "rules not enforced" groups them. Typical patterns: exports nothing uses, tests that can't fail, docs drifting from the code, a check one handler makes and its siblings skip, the same rule written in several places.

A lesson needs at least two verified findings at `low` or above of one pattern, or one finding at the bar. Nits, Refuted and Unverified findings never count. Whether a finding is a nit is judged by its final severity, after any Overstated verdict. The check reports a lesson that rests on fewer as `WEAK LESSON`.

The sweep's `LIKE` lines join findings into groups. Every group with two or more such findings, or one at the bar, gets a lesson, or a `NOLESSON <id>: <why>` line in `lead.txt`, such as for a pattern already fixed upstream. The check reports a group with neither as `NO LESSON`.

## Look for an existing rule

Before proposing anything, search the project's instruction files, contributing guide, lint config, ADRs and review guide for a rule that already covers the pattern. If one exists and was broken, the lesson proposes enforcing it, with a lint rule, a test or a CI step. It never restates the rule. Record it as `existing rule <path:line>`, or `existing rule none`.

## Choose the guard

Take the strongest guard that's cheap to add, in this order:

1. **check:** an automated check that fails on the mistake: a lint rule, a type, a test, a CI step. Name the tool and the rule, such as "knip in CI, failing on unused exports".
2. **pattern:** one shared way of doing it, such as a helper every handler calls, recorded in an ADR so new code follows it. Name where the helper would live and which findings it replaces.
3. **rule:** a line in the project's instruction files, only when neither fits. It's short, says what to do rather than what to avoid, and names the findings it comes from.

Instruction files have a budget, because every line costs every agent that reads them. A new rule replaces an older one where it can, and the draft shows the line it removes.

## Write it

One line per lesson in `lead.txt`:

```text
LESSON L-1: tests replace the function they're named for with a mock, so they pass with it broken; findings S2-04 S5-01 S7-03; existing rule CONTRIBUTING.md:58; guard check: a lint rule banning vi.mock of the module under test, in eslint.config.js
LESSON L-2: list endpoints check the team but not the note's owner; findings S3-02 F1-01; existing rule none; guard pattern: one loadNoteForUser() in src/notes/access.ts that every route calls, recorded in a new ADR
```

Then write `audits/<name>/lessons.diff`: a draft diff, in unified format, of the changes the lessons propose to the project's instruction files, lint config or ADRs. Don't apply it. The check doesn't read it. The reply gives its path.

## Done when

- Every lesson names its findings, its existing rule or `none`, and one guard.
- The check prints no `WEAK LESSON` or `NO LESSON`.
- `lessons.diff` exists if any lesson changes a file.
