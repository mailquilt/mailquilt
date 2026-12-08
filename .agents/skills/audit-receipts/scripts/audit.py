#!/usr/bin/env python3
"""Scope a codebase audit, check its ledger against the code, and write its report.

    python3 audit.py scope  --out <dir> [--max-lines 4000] [--months 12] [--exclude <glob>] [--include <glob>] [--since <old dir>] [path ...]
    python3 audit.py spots  <dir>
    python3 audit.py dedupe-candidates <dir> [--window 10]
    python3 audit.py verify-plan <dir> [--verify-size 15] [--batch-size 40] [--write-inputs]
    python3 audit.py sweep-plan <dir> [--batch-size 40] [--include-low] [--write-inputs]
    python3 audit.py check  <dir>
    python3 audit.py report <dir>

`scope` lists every tracked text file to audit, and leaves out vendored, generated and installed code with
the reason. It splits the rest into slices, marks hotspots from git history and pins the commit. It also
writes `links.tsv`, which slices import which, and `cycles.tsv`, the import cycles that exist at run time.
With `--since` it keeps only the files changed since an earlier audit, and lists that audit's findings in
`prior.tsv`, so each can be rechecked where it was.

`spots` lists the files whose notes a verifier spot-checks. `verify-plan` says which findings get a
verifier of their own and which go in one batch.

`check` reads `scope.tsv`, `notes/*.txt`, `verify/*.txt` and `lead.txt` (and the flow list in `map.md`).
It fails until the ledger is complete: every slice and flow returned, every file noted, every lens checked,
every finding quoted from the code and given a verdict, and proof if it's at the bar.

`report` writes REPORT.md from the ledger, so nothing is dropped between the agents and the report.

Uses only the standard library. The code is in the modules beside this file:

    scope.py      the scope command: which files, which slices, hotspots, follow-up audits
    links.py      imports between files, for links.tsv and cycles.tsv
    inventory.py  inventory.md: dependency uses, package surface, unimported files, same-body tests
    ledger.py     the ledger's line formats, and reading an audit folder into a ledger
    quotes.py     checking a quote against the code at the scoped commit or an installed library
    check.py      the check command
    verifiers.py  the spots and verify-plan commands
    report.py     the report command
    shared.py     helpers they all use
"""

import argparse
import sys
from pathlib import Path

# Python puts this file's folder on the import path itself, except under `python3 -I` or PYTHONSAFEPATH,
# so it's added here as well. No bytecode is written: a __pycache__ folder in a skill installed inside a
# repo would show up to `scope` as an uncommitted change.
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

from check import check
from report import report
from scope import DEFAULT_MAX_LINES, scope
from verifiers import DEFAULT_BATCH_SIZE, DEFAULT_DEDUPE_WINDOW, DEFAULT_VERIFY_SIZE, dedupe_candidates, spots, sweep_plan, verify_plan

COMMANDS = {
    "scope": scope,
    "spots": spots,
    "dedupe-candidates": dedupe_candidates,
    "verify-plan": verify_plan,
    "sweep-plan": sweep_plan,
    "check": check,
    "report": report,
}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("scope", help="list and slice the files to audit, and write links.tsv and cycles.tsv")
    p.add_argument("--out", required=True, help="the audit folder to create")
    p.add_argument("--max-lines", type=int, default=DEFAULT_MAX_LINES)
    p.add_argument("--months", type=int, default=12, help="history used for hotspots")
    p.add_argument("--exclude", action="append", default=[], help="glob of tracked files to leave out, such as third-party copies; repeatable")
    p.add_argument("--include", action="append", default=[], help="glob or folder to put back from the default exclusions; repeatable")
    p.add_argument("--since", help="an earlier audit folder: audit only the files changed since its commit, and list its findings in prior.tsv")
    p.add_argument("paths", nargs="*", help="limit the audit to these paths")
    p = commands.add_parser("spots", help="list each slice's files whose notes a verifier checks")
    p.add_argument("dir")
    p = commands.add_parser("dedupe-candidates", help="list nearby findings on the same file that may be duplicates")
    p.add_argument("dir")
    p.add_argument("--window", type=int, default=DEFAULT_DEDUPE_WINDOW, help="max line distance within a file")
    p = commands.add_parser("verify-plan", help="say which findings and spot checks each verifier gets")
    p.add_argument("dir")
    p.add_argument("--verify-size", type=int, default=DEFAULT_VERIFY_SIZE, help="target medium+ findings per verifier group")
    p.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help="max low/nit findings per batch verifier")
    p.add_argument("--write-inputs", action="store_true", help="write inputs/<group>.txt for each verifier group")
    p = commands.add_parser("sweep-plan", help="group unswept verified findings into parallel sweep batches")
    p.add_argument("dir")
    p.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help="max findings per sweep agent")
    p.add_argument("--include-low", action="store_true", help="also include verified low findings (medium+ only by default)")
    p.add_argument("--write-inputs", action="store_true", help="write inputs/SWEEP-<n>.txt for each sweep agent")
    p = commands.add_parser("check", help="check the ledger")
    p.add_argument("dir")
    p = commands.add_parser("report", help="write REPORT.md from the ledger")
    p.add_argument("dir")
    p.add_argument("--force", action="store_true", help="write it even if check fails, marked incomplete")
    args = parser.parse_args()
    return COMMANDS[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
