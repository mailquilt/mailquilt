#!/usr/bin/env python3
"""Deterministic CLI for seo-receipts (zero external dependencies, Python 3 stdlib only).

Subcommands:
  robots <url-or-file> [--path /pricing ...] [--probe <url>] [--header 'Name: Value'] [--summary] [--out file.json]
  fetch  <url> [--header 'Name: Value'] [--summary] [--out file.json]
  crawl  <url> [--limit 30] [--delay 0.2] [--probe-bots] [--header 'Name: Value'] [--summary] [--out file.json]
  repo   <path> [--no-html] [--max-html 200] [--summary] [--out file.json]
  parity <live-url> <local-path> [--path / ...] [--max-pages 10] [--header 'Name: Value'] [--summary] [--out file.json]
  gsc    <export.csv> [--summary] [--out file.json]
  diff   <before.json> <after.json> [--out file.json]
  check  <audit-dir>
  report <audit-dir>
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

from crawl_engine import check_live_local_parity, crawl_site, fetch_and_audit_page
from gsc_audit import analyze_gsc_csv
from ledger_report import check_ledger, diff_snapshots, render_report
from repo_scan import scan_repo
from robots_check import run_robots_command


def _parse_headers(raw_headers: list[str] | None) -> dict[str, str]:
    out: dict[str, str] = {}
    for item in raw_headers or []:
        if ":" not in item:
            continue
        k, v = item.split(":", 1)
        out[k.strip()] = v.strip()
    return out


def _format_summary(payload: dict) -> str:
    lines: list[str] = []
    target = payload.get("repo") or payload.get("origin") or payload.get("source") or payload.get("url") or ""
    lines.append(f"Target: {target}")
    if "frameworks" in payload:
        lines.append(
            f"Frameworks: {', '.join(payload['frameworks'])} | Files: {payload['files_scanned']} | "
            f"Built HTML audited: {payload['built_html_audited']}/{payload['built_html_total_found']}"
        )
    if "crawled_count" in payload:
        lines.append(
            f"Crawled: {payload['crawled_count']} (limit={payload['crawl_limit']}, sampled={payload['sampled']}) | "
            f"Soft-404: {payload.get('soft_404_probe', {}).get('soft_404_detected')}"
        )
    if "routes_compared" in payload:
        lines.append(
            f"Live-vs-Local Parity: {payload['routes_compared']} route(s) compared against {payload.get('local_build_root')}"
        )
    if "group_count" in payload:
        lines.append(
            f"Robots: status={payload.get('status')} | groups={payload['group_count']} | "
            f"sitemaps={len(payload.get('sitemaps', []))} | policy={payload.get('rfc9309_policy')}"
        )
    if "word_count_raw_html" in payload and "crawled_count" not in payload:
        lines.append(
            f"Fetch: status={payload.get('status')} | html_bytes={payload.get('html_bytes')} | "
            f"words={payload['word_count_raw_html']} | main_words={payload.get('main_word_count_raw_html')} | "
            f"title='{payload.get('title', '')[:60]}'"
        )
    if "rows_parsed" in payload:
        lines.append(f"GSC rows: {payload['rows_parsed']} | Summary: {payload['summary']}")
    elif "summary" in payload:
        lines.append(f"Summary: {payload['summary']}")

    all_issues: list[dict] = []
    default_loc = payload.get("url") or payload.get("source") or payload.get("origin") or "-"
    if isinstance(payload.get("issues"), list):
        all_issues.extend(payload["issues"])
    if isinstance(payload.get("robots"), dict):
        all_issues.extend({**i, "file": i.get("url") or i.get("file") or "robots.txt"} for i in payload["robots"].get("issues", []))
    for sm in payload.get("sitemaps", []):
        if isinstance(sm, dict):
            all_issues.extend({**i, "file": i.get("url") or sm.get("url", "sitemap.xml")} for i in sm.get("issues", []))
    for si in payload.get("site_issues", []):
        all_issues.append({**si, "file": si.get("url") or si.get("file") or si.get("target") or payload.get("origin", "site")})
    for p in payload.get("pages", []):
        all_issues.extend({**i, "file": i.get("file") or p.get("url", "")} for i in p.get("issues", []))

    sev_rank = {"blocker": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
    all_issues.sort(key=lambda i: (sev_rank.get(i.get("severity", "info"), 9), i.get("code", "")))
    for i in all_issues:
        loc = i.get("file") or i.get("target") or i.get("url") or default_loc
        lines.append(f"- [{i.get('severity','info').upper()}] {i.get('code')} ({loc}): {i.get('message')}")
    if payload.get("pruning_4_gate"):
        pg = payload["pruning_4_gate"]
        if pg.get("prune_candidates"):
            lines.append("4-Gate Prune Candidates: " + ", ".join(x["target"] for x in pg["prune_candidates"]))
        if pg.get("keep_or_refresh"):
            lines.append("4-Gate Keep/Refresh: " + ", ".join(x["target"] for x in pg["keep_or_refresh"]))
        if pg.get("needs_manual_check"):
            lines.append("4-Gate Manual Check: " + ", ".join(x["target"] for x in pg["needs_manual_check"][:8]))
    if payload.get("striking_distance_top"):
        top_sd = payload["striking_distance_top"][:5]
        lines.append(
            "Striking Distance (pos 4-20): "
            + "; ".join(f"{x['target']} (pos {x['position']}, {x['impressions']} impr)" for x in top_sd)
        )
    if payload.get("cannibalization_top"):
        top_can = payload["cannibalization_top"][:5]
        lines.append(
            "Cannibalization: "
            + "; ".join(
                f"'{x['query']}' ({len(x['pages'])} URLs, {x['total_impressions']} impr)"
                for x in top_can
            )
        )
    return "\n".join(lines)


def _emit(payload: dict, out_path: str | None, summary_only: bool = False) -> None:
    text = json.dumps(payload, indent=2, ensure_ascii=False)
    if out_path:
        p = Path(out_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text + "\n", encoding="utf-8")
        if summary_only:
            print(_format_summary(payload))
            print(f"\nFull JSON: {p}")
        else:
            summary = payload.get("summary") or {"issues": len(payload.get("issues", []))}
            print(f"Wrote {p} ({summary})")
    elif summary_only:
        print(_format_summary(payload))
    else:
        print(text)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="seo.py", description="Deterministic SEO & AI-search receipt engine.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_rob = sub.add_parser("robots", help="Parse robots.txt per RFC 9309 and evaluate 15 search/AI bots.")
    p_rob.add_argument("target", help="Domain, URL, or local robots.txt path")
    p_rob.add_argument("--path", action="append", dest="paths", help="Path(s) to evaluate (default: /)")
    p_rob.add_argument("--probe", default=None, help="Live URL to probe with search/AI bot User-Agents")
    p_rob.add_argument("--header", action="append", help="Extra HTTP header 'Name: Value' (never printed)")
    p_rob.add_argument("--summary", action="store_true", help="Print concise issue summary to stdout")
    p_rob.add_argument("--out", default=None, help="Write JSON output to file")

    p_fetch = sub.add_parser("fetch", help="Fetch and audit a single live URL.")
    p_fetch.add_argument("url")
    p_fetch.add_argument("--header", action="append", help="Extra HTTP header 'Name: Value' (never printed)")
    p_fetch.add_argument("--summary", action="store_true", help="Print concise issue summary to stdout")
    p_fetch.add_argument("--out", default=None)

    p_crawl = sub.add_parser("crawl", help="Run bounded live crawl (robots, sitemap, soft-404, pages, link/hreflang graph).")
    p_crawl.add_argument("url")
    p_crawl.add_argument("--limit", type=int, default=30)
    p_crawl.add_argument("--delay", type=float, default=0.2)
    p_crawl.add_argument("--probe-bots", action="store_true")
    p_crawl.add_argument("--header", action="append")
    p_crawl.add_argument("--summary", action="store_true", help="Print concise issue summary to stdout")
    p_crawl.add_argument("--out", default=None)

    p_repo = sub.add_parser("repo", help="Scan a local codebase and built HTML output offline.")
    p_repo.add_argument("path")
    p_repo.add_argument("--no-html", action="store_true", help="Skip built HTML directory scanning")
    p_repo.add_argument("--max-html", type=int, default=200)
    p_repo.add_argument("--summary", action="store_true", help="Print concise issue summary to stdout")
    p_repo.add_argument("--out", default=None)

    p_par = sub.add_parser("parity", help="Compare live production URLs against local built HTML for undeployed commits or edge drift.")
    p_par.add_argument("live_url")
    p_par.add_argument("local_path")
    p_par.add_argument("--path", action="append", dest="paths", help="Specific route(s) to compare (default: auto-sampled key routes)")
    p_par.add_argument("--max-pages", type=int, default=10)
    p_par.add_argument("--header", action="append")
    p_par.add_argument("--summary", action="store_true")
    p_par.add_argument("--out", default=None)

    p_gsc = sub.add_parser("gsc", help="Analyze a Google Search Console CSV export (Sep 2025 &num=100, decoupling, crashes, 4-gate pruning, cannibalization).")
    p_gsc.add_argument("csv_path")
    p_gsc.add_argument("--summary", action="store_true", help="Print concise issue summary to stdout")
    p_gsc.add_argument("--out", default=None)

    p_diff = sub.add_parser("diff", help="Diff two crawl or repo JSON outputs to prove fixes landed.")
    p_diff.add_argument("before")
    p_diff.add_argument("after")
    p_diff.add_argument("--out", default=None)

    p_chk = sub.add_parser("check", help="Validate <audit-dir>/ledger.txt receipts and Search Gate consistency.")
    p_chk.add_argument("audit_dir")

    p_rep = sub.add_parser("report", help="Generate <audit-dir>/REPORT.md from a verified ledger.")
    p_rep.add_argument("audit_dir")

    args = parser.parse_args(argv)

    if args.cmd == "robots":
        _emit(
            run_robots_command(args.target, test_paths=args.paths, probe_url=args.probe, extra_headers=_parse_headers(args.header)),
            args.out,
            summary_only=args.summary,
        )
        return 0
    if args.cmd == "fetch":
        _emit(fetch_and_audit_page(args.url, extra_headers=_parse_headers(args.header)), args.out, summary_only=args.summary)
        return 0
    if args.cmd == "crawl":
        _emit(
            crawl_site(
                args.url,
                limit=args.limit,
                delay=args.delay,
                extra_headers=_parse_headers(args.header),
                probe_bots=args.probe_bots,
            ),
            args.out,
            summary_only=args.summary,
        )
        return 0
    if args.cmd == "repo":
        _emit(scan_repo(args.path, scan_built_html=not args.no_html, max_html_files=args.max_html), args.out, summary_only=args.summary)
        return 0
    if args.cmd == "parity":
        _emit(
            check_live_local_parity(
                args.live_url,
                args.local_path,
                sample_paths=args.paths,
                max_pages=args.max_pages,
                extra_headers=_parse_headers(args.header),
            ),
            args.out,
            summary_only=args.summary,
        )
        return 0
    if args.cmd == "gsc":
        _emit(analyze_gsc_csv(args.csv_path), args.out, summary_only=args.summary)
        return 0
    if args.cmd == "diff":
        _emit(diff_snapshots(args.before, args.after), args.out)
        return 0
    if args.cmd == "check":
        ok, errors, _ = check_ledger(args.audit_dir)
        if ok:
            print("PASS")
            return 0
        for err in errors:
            print(f"FAIL {err}")
        return 1
    if args.cmd == "report":
        try:
            render_report(args.audit_dir)
        except ValueError as exc:
            print(str(exc), file=sys.stderr)
            return 1
        print(f"Wrote {Path(args.audit_dir) / 'REPORT.md'}")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
