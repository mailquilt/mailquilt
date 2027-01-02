#!/usr/bin/env python3
"""Deterministic CLI for positioning-receipts (zero external dependencies, Python 3 stdlib only).

Subcommands:
  inspect <path-or-url> [--deprecated STR ...] [--url URL ...] [--summary] [--out file.json]
  scan    <file-or-dir> [--surface STR] [--stage 0to1|growth|scale] [--glossary file.json] [--withdrawn file.json] [--summary] [--out file.json]
  aso     <metadata.json> [--store apple|google|both|amazon|shopify|slack|mcp|chatgpt|chrome] [--storefront US] [--summary] [--out file.json]
  map     <map.json> [--evidence evidence.json] [--summary] [--out file.json]
  name    <candidates.json> [--check-live] [--oss] [--pharma] [--summary] [--out file.json]
  dba-vis <spec.json> [--summary] [--out file.json]
  voc     <artifact.md> [--corpus path] [--hooks hooks.json] [--summary] [--out file.json]
  ai-vis  <answers.json> --brand <brand.json> [--prev prev.json] [--summary] [--out file.json]
  stats   abcheck|survey|dba|ma|pricing|icp|winloss ...
  diff    <before.json> <after.json>
  check   <audit-dir>
  report  <audit-dir>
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

from ai_vis import analyze_ai_visibility
from aso_check import run_aso_audit
from forensic_scan import scan_path
from ledger_report import check_ledger, diff_snapshots, render_report
from map_and_name import audit_dba_visuals, audit_positioning_map, lint_names
from stats_and_voc import (
    analyze_icp_csv,
    analyze_winloss_csv,
    audit_dba_survey,
    audit_mental_availability,
    audit_pricing_math,
    audit_voc,
    run_abcheck,
    run_survey_check,
)
from surface_inspect import inspect_target


def _format_summary(payload: dict) -> str:
    lines: list[str] = []
    target = payload.get("target") or payload.get("source") or payload.get("brand") or ""
    if target:
        lines.append(f"Target: {target}")
    if "decision" in payload:
        lines.append(
            f"Decision: {payload['decision']} | Monthly conv: {payload['monthly_conversions']} | "
            f"N/var: {payload['n_per_variant']} | Planned days: {payload['planned_days']} | "
            f"28d MDE: {payload['detectable_28d_rel_mde']*100:.1f}% | FPR: {payload['bayesian_fpr']*100:.1f}%"
        )
    if "recommendation_share" in payload:
        lines.append(
            f"AI Visibility ({payload['valid_answers']} answers): Rec={payload['recommendation_share']*100:.1f}% | "
            f"Cite={payload['citation_share']*100:.1f}% | Drifts={len(payload['cpr_drifts'])}"
        )
    if "summary" in payload:
        lines.append(f"Summary: {payload['summary']}")

    issues = payload.get("issues", [])
    sev_rank = {"blocker": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
    for i in sorted(issues, key=lambda x: (sev_rank.get(x.get("severity", "info"), 9), x.get("code", ""))):
        loc = i.get("file") or i.get("location") or "-"
        ln = f":{i['line']}" if i.get("line") else ""
        lines.append(f"- [{i.get('severity', 'info').upper()}] {i.get('code')} ({loc}{ln}): {i.get('message')}")
    if not issues:
        lines.append("✓ Zero deterministic issues found.")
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
            print(f"Wrote {p} ({payload.get('summary') or {'issues': len(payload.get('issues', []))}})")
    elif summary_only:
        print(_format_summary(payload))
    else:
        print(text)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="positioning.py", description="Deterministic positioning-receipts CLI.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ins = sub.add_parser("inspect", help="Extract positioning surfaces and detect cross-surface drift/stragglers.")
    p_ins.add_argument("target")
    p_ins.add_argument("--deprecated", action="append", default=[])
    p_ins.add_argument("--url", action="append", default=[])
    p_ins.add_argument("--summary", action="store_true")
    p_ins.add_argument("--out", default=None)

    p_sc = sub.add_parser("scan", help="Run forensic positioning, legal, dark-pattern, and channel-limit scanner.")
    p_sc.add_argument("target")
    p_sc.add_argument(
        "--surface",
        default="general",
        choices=["general", "web", "positioning-doc", "show-hn", "product-hunt", "linkedin", "x", "pr", "aso", "crisis"],
    )
    p_sc.add_argument("--stage", default="growth", choices=["0to1", "growth", "scale", "scale-reposition"])
    p_sc.add_argument("--glossary", default=None)
    p_sc.add_argument("--withdrawn", default=None)
    p_sc.add_argument("--summary", action="store_true")
    p_sc.add_argument("--out", default=None)

    p_aso = sub.add_parser("aso", help="Validate App Store, Google Play, Android Vitals, or marketplace metadata.")
    p_aso.add_argument("metadata")
    p_aso.add_argument(
        "--store",
        default="both",
        choices=["apple", "google", "play", "both", "amazon", "shopify", "slack", "mcp", "chatgpt", "chrome"],
    )
    p_aso.add_argument("--storefront", default="US")
    p_aso.add_argument("--summary", action="store_true")
    p_aso.add_argument("--out", default=None)

    p_map = sub.add_parser("map", help="Validate 2x2 positioning map geometry and evidence IDs.")
    p_map.add_argument("map_file")
    p_map.add_argument("--evidence", default=None)
    p_map.add_argument("--summary", action="store_true")
    p_map.add_argument("--out", default=None)

    p_nam = sub.add_parser("name", help="Lint brand name candidates (+ optional live RDAP/registry probe).")
    p_nam.add_argument("candidates")
    p_nam.add_argument("--check-live", action="store_true")
    p_nam.add_argument("--oss", action="store_true")
    p_nam.add_argument("--pharma", action="store_true")
    p_nam.add_argument("--summary", action="store_true")
    p_nam.add_argument("--out", default=None)

    p_dbv = sub.add_parser("dba-vis", help="Check CIEDE2000 Delta E00 color drift/collision, WCAG AA, and PBCM cohesion.")
    p_dbv.add_argument("spec")
    p_dbv.add_argument("--summary", action="store_true")
    p_dbv.add_argument("--out", default=None)

    p_voc = sub.add_parser("voc", help="Verify VoC verbatim provenance, PII, G2_FAMILY dedup, and distinct hooks.")
    p_voc.add_argument("artifact")
    p_voc.add_argument("--corpus", default=None)
    p_voc.add_argument("--hooks", default=None)
    p_voc.add_argument("--summary", action="store_true")
    p_voc.add_argument("--out", default=None)

    p_ai = sub.add_parser("ai-vis", help="Analyze empirical AI answers for Recommendation/Citation Share & CPR drift.")
    p_ai.add_argument("answers")
    p_ai.add_argument("--brand", required=True)
    p_ai.add_argument("--prev", default=None)
    p_ai.add_argument("--summary", action="store_true")
    p_ai.add_argument("--out", default=None)

    p_st = sub.add_parser("stats", help="Run deterministic statistical, pricing, DBA, MA, ICP, or Win-Loss checks.")
    st_sub = p_st.add_subparsers(dest="stat_cmd", required=True)

    p_ab = st_sub.add_parser("abcheck")
    p_ab.add_argument("--baseline", type=float, required=True)
    p_ab.add_argument("--mde", type=float, required=True)
    p_ab.add_argument("--weekly-visitors", type=float, required=True)
    p_ab.add_argument("--alpha", type=float, default=0.05)
    p_ab.add_argument("--power", type=float, default=0.80)
    p_ab.add_argument("--arms", type=int, default=2)
    p_ab.add_argument("--prior", type=float, default=0.15)
    p_ab.add_argument("--control-n", type=int, default=None)
    p_ab.add_argument("--variant-n", type=int, default=None)
    p_ab.add_argument("--summary", action="store_true")
    p_ab.add_argument("--out", default=None)

    p_sv = st_sub.add_parser("survey")
    p_sv.add_argument("mode", choices=["five-sec", "choice", "wave"])
    p_sv.add_argument("--k1", type=int, required=True)
    p_sv.add_argument("--n1", type=int, required=True)
    p_sv.add_argument("--k2", type=int, default=None)
    p_sv.add_argument("--n2", type=int, default=None)
    p_sv.add_argument("--summary", action="store_true")
    p_sv.add_argument("--out", default=None)

    for cname in ("dba", "ma", "pricing", "icp", "winloss"):
        pc = st_sub.add_parser(cname)
        pc.add_argument("file")
        pc.add_argument("--summary", action="store_true")
        pc.add_argument("--out", default=None)

    p_df = sub.add_parser("diff", help="Compare before/after JSON snapshots.")
    p_df.add_argument("before")
    p_df.add_argument("after")
    p_df.add_argument("--out", default=None)

    p_ck = sub.add_parser("check", help="Validate <audit-dir>/ledger.txt.")
    p_ck.add_argument("audit_dir")

    p_rp = sub.add_parser("report", help="Render <audit-dir>/REPORT.md from validated ledger.txt.")
    p_rp.add_argument("audit_dir")

    args = parser.parse_args(argv)

    if args.cmd == "inspect":
        _emit(inspect_target(args.target, args.deprecated, args.url), args.out, args.summary)
    elif args.cmd == "scan":
        _emit(
            scan_path(
                Path(args.target),
                args.surface,
                args.stage,
                Path(args.glossary) if args.glossary else None,
                Path(args.withdrawn) if args.withdrawn else None,
            ),
            args.out,
            args.summary,
        )
    elif args.cmd == "aso":
        _emit(run_aso_audit(Path(args.metadata), args.store, args.storefront), args.out, args.summary)
    elif args.cmd == "map":
        _emit(audit_positioning_map(Path(args.map_file), Path(args.evidence) if args.evidence else None), args.out, args.summary)
    elif args.cmd == "name":
        _emit(lint_names(Path(args.candidates), args.check_live, args.oss, args.pharma), args.out, args.summary)
    elif args.cmd == "dba-vis":
        _emit(audit_dba_visuals(Path(args.spec)), args.out, args.summary)
    elif args.cmd == "voc":
        _emit(audit_voc(Path(args.artifact), Path(args.corpus) if args.corpus else None, Path(args.hooks) if args.hooks else None), args.out, args.summary)
    elif args.cmd == "ai-vis":
        _emit(analyze_ai_visibility(Path(args.answers), Path(args.brand), Path(args.prev) if args.prev else None), args.out, args.summary)
    elif args.cmd == "stats":
        if args.stat_cmd == "abcheck":
            _emit(run_abcheck(args.baseline, args.mde, args.weekly_visitors, args.alpha, args.power, args.arms, args.prior, args.control_n, args.variant_n), args.out, args.summary)
        elif args.stat_cmd == "survey":
            _emit(run_survey_check(args.mode, args.k1, args.n1, args.k2, args.n2), args.out, args.summary)
        elif args.stat_cmd == "dba":
            _emit(audit_dba_survey(Path(args.file)), args.out, args.summary)
        elif args.stat_cmd == "ma":
            _emit(audit_mental_availability(Path(args.file)), args.out, args.summary)
        elif args.stat_cmd == "pricing":
            _emit(audit_pricing_math(Path(args.file)), args.out, args.summary)
        elif args.stat_cmd == "icp":
            _emit(analyze_icp_csv(Path(args.file)), args.out, args.summary)
        elif args.stat_cmd == "winloss":
            _emit(analyze_winloss_csv(Path(args.file)), args.out, args.summary)
    elif args.cmd == "diff":
        _emit(diff_snapshots(Path(args.before), Path(args.after)), args.out, False)
    elif args.cmd == "check":
        ok, errs = check_ledger(Path(args.audit_dir))
        if ok:
            print("PASS")
            return 0
        for e in errs:
            print(f"FAIL: {e}")
        return 1
    elif args.cmd == "report":
        out_p = render_report(Path(args.audit_dir))
        print(f"Wrote {out_p}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
