#!/usr/bin/env python3
"""Scope a codebase audit, check its ledger against the code, and write its report.

    python3 audit.py scope  --out <dir> [--runtime-only] [--max-lines 4000] [--months 12] [--exclude <glob>] [--include <glob>] [--since <old dir>] [path ...]
    python3 audit.py slices <dir>
    python3 audit.py spots  <dir>
    python3 audit.py dedupe-candidates <dir> [--window 40]
    python3 audit.py verify-plan <dir> [--verify-size 12] [--batch-size 40] [--verify-low] [--write-inputs]
    python3 audit.py sweep-plan <dir> [--batch-size 10] [--include-medium] [--include-low] [--write-inputs]
    python3 audit.py summary <dir> [--sev bar,high] [--all]
    python3 audit.py check  <dir> [--pre-verify]
    python3 audit.py report <dir> [--force]

Uses only the standard library. Modules beside this file:

    scope.py      the scope command: risk-weighted slicing, hotspots, follow-up audits, budget circuit breaker
    links.py      imports between files (with comment stripping & tsconfig aliases), links.tsv and cycles.tsv
    inventory.py  inventory.md: dependency uses (npm/pnpm/yarn), package surface, unimported files, duplicate & weak tests
    ledger.py     the ledger's line formats, and reading an audit folder into a ledger
    quotes.py     checking a quote against the code at the scoped commit or an installed library
    check.py      the check command
    verifiers.py  the slices, spots, dedupe-candidates, verify-plan, sweep-plan and summary commands
    report.py     the report command (binary Release Gate + Area Health)
    shared.py     helpers they all use
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

from check import check
from report import report
from scope import DEFAULT_MAX_LINES, scope
from verifiers import (
    DEFAULT_BATCH_SIZE,
    DEFAULT_DEDUPE_WINDOW,
    DEFAULT_SWEEP_BATCH_SIZE,
    DEFAULT_VERIFY_SIZE,
    cluster_plan,
    dedupe_candidates,
    slices_cmd,
    spots,
    summary_cmd,
    sweep_plan,
    verify_plan,
)

COMMANDS = {
    "scope": scope,
    "slices": slices_cmd,
    "spots": spots,
    "dedupe-candidates": dedupe_candidates,
    "cluster-plan": cluster_plan,
    "verify-plan": verify_plan,
    "sweep-plan": sweep_plan,
    "summary": summary_cmd,
    "check": check,
    "report": report,
}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("scope", help="list and slice the files to audit, and write links.tsv, cycles.tsv and inventory.md")
    p.add_argument("--out", required=True, help="the audit folder to create")
    p.add_argument("--runtime-only", action="store_true", help="focus on runtime source, manifests and READMEs (skips tests, docs sites and locale data tables; ideal for Gate mode)")
    p.add_argument("--max-lines", type=int, default=None, help="target lines per slice (default 4000; 8000 with --runtime-only)")
    p.add_argument("--months", type=int, default=12, help="history used for hotspots")
    p.add_argument("--exclude", action="append", default=[], help="glob of tracked files to leave out; repeatable")
    p.add_argument("--include", action="append", default=[], help="glob or folder to put back from exclusions; repeatable")
    p.add_argument("--since", help="an earlier audit folder: audit only files changed since its commit, and list its findings in prior.tsv")
    p.add_argument("paths", nargs="*", help="limit the audit to these paths")
    p = commands.add_parser("slices", help="print each slice's file list, line count and hotspot tag from scope.tsv")
    p.add_argument("dir")
    p = commands.add_parser("spots", help="list sampled files whose notes a verifier spot-checks (capped globally)")
    p.add_argument("dir")
    p = commands.add_parser("dedupe-candidates", help="list nearby same-file findings and cross-file citation overlaps that may be duplicates")
    p.add_argument("dir")
    p.add_argument("--window", type=int, default=DEFAULT_DEDUPE_WINDOW, help="max line distance within a file")
    p = commands.add_parser("cluster-plan", help="group verified findings sharing CAUSE (mech, guard, fix) blocks for cross-slice Verified Merge")
    p.add_argument("dir")
    p = commands.add_parser("verify-plan", help="say which findings and spot checks each verifier gets")
    p.add_argument("dir")
    p.add_argument("--verify-size", type=int, default=None, help="target medium+ findings per verifier group (default 12; 24 on 1-slice repos)")
    p.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help="max low findings per batch verifier")
    p.add_argument("--verify-low", action="store_true", help="also plan batch verifiers for low findings (medium+ only by default)")
    p.add_argument("--write-inputs", action="store_true", help="write inputs/<group>.txt for each verifier group")
    p = commands.add_parser("sweep-plan", help="group unswept verified findings (bar+high by default) into parallel sweep batches")
    p.add_argument("dir")
    p.add_argument("--batch-size", type=int, default=DEFAULT_SWEEP_BATCH_SIZE, help="max findings per sweep agent")
    p.add_argument("--include-medium", action="store_true", help="also include verified medium findings")
    p.add_argument("--include-low", action="store_true", help="also include verified low findings")
    p.add_argument("--write-inputs", action="store_true", help="write inputs/SWEEP-<n>.txt for each sweep agent")
    p = commands.add_parser("summary", help="print verdict counts and non-refuted findings grouped by severity")
    p.add_argument("dir")
    p.add_argument("--sev", help="comma-separated severities to list (default: bar,high)")
    p.add_argument("--all", action="store_true", help="list all severities")
    p = commands.add_parser("check", help="check the ledger")
    p.add_argument("dir")
    p.add_argument("--pre-verify", action="store_true", help="check returns, coverage, syntax, duplicates and CITE quotes before verification")
    p = commands.add_parser("report", help="write REPORT.md and minified findings.json from the ledger")
    p.add_argument("dir")
    p.add_argument("--force", action="store_true", help="write it even if check fails, marked incomplete")
    p.add_argument("--pretty-json", action="store_true", help="pretty-print findings.json instead of minified output")
    p.add_argument("--sarif", help="optional path to also emit a SARIF 2.1.0 report for CI/IDE upload")
    p.add_argument("--emit-wave", type=int, choices=(1, 2, 3, 4), help="also emit to_fix_wave<N>.json for a specific remediation wave")
    args = parser.parse_args()
    return COMMANDS[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
