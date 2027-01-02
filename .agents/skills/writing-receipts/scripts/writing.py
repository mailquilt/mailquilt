#!/usr/bin/env python3
"""Deterministic CLI for writing-receipts (zero external dependencies, Python 3 stdlib only).

Subcommands:
  scan     <file-or-dir> [--surface hero|copy|script|b2c|ad|exec|crisis|pr|blog|docs|ux|email|social|academic|grant|fiction|general] [--locale en] [--summary] [--fail-on blocker|high|medium] [--out file.json]
  fidelity <original-file> <revised-file> [--summary] [--fail-on blocker|high|medium] [--out file.json]
  drift    <doc-file> <code-path> [<code-path> ...] [--out file.json]
  check    <audit-dir>
  report   <audit-dir>
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ledger_report import check_doc_drift, check_ledger, render_report
from prose_scan import check_fidelity, scan_path

SEV_RANK = {"blocker": 0, "high": 1, "medium": 2, "low": 3, "info": 4}


def _should_fail(summary: dict[str, int], fail_on: str | None) -> bool:
    if not fail_on:
        return False
    cutoff = SEV_RANK[fail_on]
    return any(summary.get(sev, 0) > 0 for sev, rank in SEV_RANK.items() if rank <= cutoff)


def _format_scan_summary(payload: dict) -> str:
    lines: list[str] = []
    lines.append(f"Source: {payload['source']} | Surface: {payload['surface']} | Summary: {payload['summary']}")
    if "metrics" in payload:
        m = payload["metrics"]
        spoken_part = f", ~{m['spoken_minutes_145wpm']} min @145wpm" if "spoken_minutes_145wpm" in m else ""
        lines.append(
            f"Metrics: {m['words']}w{spoken_part}, {m['sentences']} sent (mean {m['sentence_words_mean']}w, sd {m['sentence_words_stdev']}w), "
            f"{m['em_dashes']} em-dashes ({m['em_dashes_per_1k']}/1k), {m['concrete_anchors_per_300w']} anchors/300w, "
            f"catalog {m['catalog_pct']}%, artifacts {m['artifacts']}"
        )
    elif "files_scanned" in payload:
        lines.append(f"Files scanned: {payload['files_scanned']}")

    locale = payload.get("locale", "en")
    if locale and not str(locale).lower().startswith("en"):
        lines.append(f"Note: English structural/lexical slop heuristics skipped for locale='{locale}'.")

    issues = payload.get("issues", [])
    if not issues:
        lines.append("✓ pass — no mechanical issues flagged (verify Tier-3 discourse, narrative depth & reader pull manually or via Cold Reader).")
        return "\n".join(lines)

    for iss in sorted(issues, key=lambda x: (SEV_RANK.get(x["severity"], 9), x.get("file", ""), x.get("line", 0))):
        loc = f"{iss.get('file', '-')}:{iss.get('line', 0)}"
        lines.append(f"- [{iss['severity'].upper()}] {iss['code']} ({loc}): {iss['message']}")
    return "\n".join(lines)


def _format_fidelity_summary(payload: dict) -> str:
    wc = payload["word_counts"]
    lines = [
        f"Fidelity: {payload['original']} -> {payload['revised']} | Words: {wc['original']} -> {wc['revised']} ({wc['delta']:+d}, {wc['delta_pct']:+.1f}%)",
        f"Summary: {payload['summary']}",
    ]
    issues = payload.get("issues", [])
    if not issues:
        lines.append("✓ pass — numbers, URLs, citations, quotes, and epistemic hedges preserved.")
        return "\n".join(lines)
    for iss in issues:
        lines.append(f"- [{iss['severity'].upper()}] {iss['code']}: {iss['message']}")
    return "\n".join(lines)


def _emit(payload: dict, out_path: str | None, summary_fn=None) -> None:
    text = json.dumps(payload, indent=2, ensure_ascii=False)
    if out_path:
        p = Path(out_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text + "\n", encoding="utf-8")
        if summary_fn:
            print(summary_fn(payload))
            print(f"\nFull JSON: {p}")
        else:
            print(f"Wrote {p}")
    elif summary_fn:
        print(summary_fn(payload))
    else:
        print(text)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="writing.py", description="Deterministic writing forensics & receipt engine.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_scan = sub.add_parser("scan", help="Markdown/MDX-masked forensic prose, structural, legal, hygiene, and rhythm scan.")
    p_scan.add_argument("target", help="Markdown/text file or directory to scan")
    p_scan.add_argument(
        "--surface",
        default="general",
        choices=[
            "hero", "copy", "script", "b2c", "ad", "exec", "crisis", "pr",
            "blog", "docs", "ux", "email", "social", "academic", "grant", "fiction", "general",
        ],
    )
    p_scan.add_argument("--locale", default="en")
    p_scan.add_argument("--summary", action="store_true", help="Print concise issue summary to stdout")
    p_scan.add_argument("--fail-on", choices=["blocker", "high", "medium"], default=None, help="Exit 1 if issues at/above severity exist")
    p_scan.add_argument("--out", default=None, help="Write full JSON output to file")

    p_fid = sub.add_parser("fidelity", help="Verify numbers, URLs, citations, quotes, and hedges survived an edit.")
    p_fid.add_argument("original", help="Original draft file")
    p_fid.add_argument("revised", help="Revised draft file")
    p_fid.add_argument("--summary", action="store_true")
    p_fid.add_argument("--fail-on", choices=["blocker", "high", "medium"], default=None, help="Exit 1 if issues at/above severity exist")
    p_fid.add_argument("--out", default=None)

    p_drift = sub.add_parser("drift", help="Shallow-clone & dirty-tree-aware git ancestry check for doc vs. code drift.")
    p_drift.add_argument("doc", help="Documentation file path")
    p_drift.add_argument("code", nargs="+", help="One or more source code paths documented by <doc>")
    p_drift.add_argument("--out", default=None)

    p_chk = sub.add_parser("check", help="Validate <audit-dir>/ledger.txt receipts and Publish Readiness Gate.")
    p_chk.add_argument("audit_dir")

    p_rep = sub.add_parser("report", help="Render <audit-dir>/REPORT.md from validated ledger.txt.")
    p_rep.add_argument("audit_dir")

    args = parser.parse_args(argv)

    if args.cmd == "scan":
        target = Path(args.target)
        if not target.exists():
            print(f"ERROR: path not found: {target}", file=sys.stderr)
            return 2
        payload = scan_path(target, surface=args.surface, locale=args.locale)
        _emit(payload, args.out, _format_scan_summary if args.summary else None)
        return 1 if _should_fail(payload["summary"], args.fail_on) else 0

    if args.cmd == "fidelity":
        orig_p, rev_p = Path(args.original), Path(args.revised)
        for p in (orig_p, rev_p):
            if not p.is_file():
                print(f"ERROR: file not found (or is a directory): {p}", file=sys.stderr)
                return 2
        payload = check_fidelity(
            orig_p.read_text(encoding="utf-8", errors="replace"),
            rev_p.read_text(encoding="utf-8", errors="replace"),
            orig_label=str(orig_p),
            rev_label=str(rev_p),
        )
        _emit(payload, args.out, _format_fidelity_summary if args.summary else None)
        return 1 if _should_fail(payload["summary"], args.fail_on) else 0

    if args.cmd == "drift":
        doc_p = Path(args.doc)
        if not doc_p.is_file():
            print(f"ERROR: doc file not found: {doc_p}", file=sys.stderr)
            return 2
        payload = check_doc_drift(doc_p, [Path(c) for c in args.code])
        _emit(payload, args.out)
        return 0

    if args.cmd == "check":
        ok, errors = check_ledger(Path(args.audit_dir))
        if ok:
            print("PASS")
            return 0
        for e in errors:
            print(f"FAIL: {e}", file=sys.stderr)
        return 1

    if args.cmd == "report":
        try:
            out = render_report(Path(args.audit_dir))
        except ValueError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 1
        print(f"Wrote {out}")
        return 0

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
