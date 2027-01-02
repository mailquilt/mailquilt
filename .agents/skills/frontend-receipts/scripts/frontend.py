#!/usr/bin/env python3
"""Zero-dependency CLI engine for frontend-receipts.

Subcommands:
  inspect <repo> [--scope dir] [--format md|json] [--summary] [--out file]
  query   "<brief>" [--surface operate|persuade|read|dataviz|experience] [--exclude x] [--seed N] [--stateless] [--format md|json] [--out file]
  icons   "<query>" [--family id] [--limit N] [--format md|json]
  lint    <path> [--brownfield [fp.json]] [--git-diff base] [--summary] [--out file]
  verify  <url-or-html> [--viewports 1440,390] [--themes light,dark] [--deep] [--state name]
          [--step action]... [--block pattern]... [--expect-visible sel] [--wait ms]
          [--states states.json] [--studio] [--title text] [--summary] [--out dir]
  studio  [--verify dir | --shots dir | --compare before after] [--out file.html] [--title text]
  diff    <before.json> <after.json>
  check   <audit-dir>
  report  <audit-dir>
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from _inspect_repo import format_fingerprint_md, inspect_repo
from _ledger import check_ledger, diff_receipts, render_report
from _lint_static import format_lint_summary, lint_path
from _query_design import format_icons_md, format_query_md, query_design, query_icons
from _studio import write_studio


def _write_out(out_path: str | None, data: object) -> None:
    if not out_path:
        return
    p = Path(out_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def cmd_inspect(args: argparse.Namespace) -> int:
    try:
        fp = inspect_repo(args.repo, args.scope)
    except ValueError as exc:
        print(f"FAIL {exc}")
        return 2
    _write_out(args.out, fp)
    if args.format == "json":
        print(json.dumps(fp, separators=(",", ":")))
    else:
        print(format_fingerprint_md(fp, summary=args.summary))
    return 0


def cmd_query(args: argparse.Namespace) -> int:
    res = query_design(
        args.brief,
        surface=args.surface,
        excludes=args.exclude,
        seed=args.seed,
        stateless=args.stateless,
    )
    _write_out(args.out, res)
    if args.format == "json":
        print(json.dumps(res, separators=(",", ":")))
    else:
        print(format_query_md(res))
    return 0


def cmd_icons(args: argparse.Namespace) -> int:
    res = query_icons(args.query, family=args.family, limit=args.limit)
    if args.format == "json":
        print(json.dumps(res, separators=(",", ":")))
    else:
        print(format_icons_md(res))
    return 0


def _find_repo_root(start: Path) -> Path:
    cur = start if start.is_dir() else start.parent
    for _ in range(8):
        if (cur / ".git").exists() or (cur / "package.json").is_file():
            return cur
        if cur.parent == cur:
            break
        cur = cur.parent
    return start if start.is_dir() else start.parent


def cmd_lint(args: argparse.Namespace) -> int:
    bf = None
    try:
        if args.brownfield == "AUTO":
            tpath = Path(args.target).resolve()
            bf = inspect_repo(_find_repo_root(tpath))
        elif args.brownfield:
            bf = json.loads(Path(args.brownfield).read_text("utf-8"))
        res = lint_path(args.target, brownfield_fp=bf, git_diff_base=args.git_diff)
    except (OSError, ValueError) as exc:
        print(f"FAIL {exc}")
        return 2
    _write_out(args.out, res)
    if args.summary:
        print(format_lint_summary(res))
    else:
        print(json.dumps(res, indent=2))
    return 1 if res["gate"] == "BLOCKED" else 0


def cmd_verify(args: argparse.Namespace) -> int:
    node = shutil.which("node")
    verifier = SCRIPTS_DIR / "verify_browser.mjs"
    out_dir_str = args.out
    out_file_str: str | None = None
    if out_dir_str and out_dir_str.endswith(".json"):
        out_file_str = out_dir_str
        out_dir_str = None

    if args.studio and not out_dir_str:
        print("FAIL --studio requires a directory --out <dir> (not omitted or a .json file)", file=sys.stderr)
        return 2

    if not node or not verifier.exists():
        payload = {
            "tool": "frontend.py verify",
            "tier": "L1_UNAVAILABLE",
            "gate": "COULD_NOT_LOOK",
            "reason": "node runtime or verify_browser.mjs not found; fall back to L1 static lint and log browser verification in GAP",
        }
        if out_file_str:
            of = Path(out_file_str)
            of.parent.mkdir(parents=True, exist_ok=True)
            of.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        elif out_dir_str:
            out_dir = Path(out_dir_str)
            out_dir.mkdir(parents=True, exist_ok=True)
            (out_dir / "verify.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(payload, indent=2))
        return 2

    cmd = [node, str(verifier), args.target, "--viewports", args.viewports, "--themes", args.themes]
    if args.deep:
        cmd.append("--deep")
    if args.summary:
        cmd.append("--summary")
    if args.allow_mutations:
        cmd.append("--allow-mutations")
    if out_dir_str:
        cmd.extend(["--out", out_dir_str])
    if out_file_str:
        cmd.extend(["--out-file", out_file_str])
    if args.state:
        cmd.extend(["--state", args.state])
    for s in args.step:
        cmd.extend(["--step", s])
    for b in args.block:
        cmd.extend(["--block", b])
    if args.expect_visible:
        cmd.extend(["--expect-visible", args.expect_visible])
    if args.wait:
        cmd.extend(["--wait", str(args.wait)])
    if args.states:
        cmd.extend(["--states", args.states])
    proc = subprocess.run(cmd)
    if args.studio and out_dir_str and proc.returncode in (0, 1):
        out_dir = Path(out_dir_str)
        if (out_dir / "verify.json").exists():
            try:
                studio_path = write_studio(out_dir / "review-studio.html", verify_dir=out_dir, title=args.title)
                if args.summary:
                    print(f"Review Studio: {studio_path}")
            except ValueError as exc:
                print(f"FAIL studio: {exc}", file=sys.stderr)
    return proc.returncode


def cmd_studio(args: argparse.Namespace) -> int:
    try:
        if args.compare:
            out_path = Path(args.out) if args.out else Path("compare-studio.html")
            written = write_studio(
                out_path,
                compare_dirs=(Path(args.compare[0]), Path(args.compare[1])),
                title=args.title,
            )
        elif args.shots:
            s_dir = Path(args.shots)
            out_path = Path(args.out) if args.out else s_dir / "review-studio.html"
            written = write_studio(out_path, shots_dir=s_dir, title=args.title)
        elif args.verify_dir:
            v_dir = Path(args.verify_dir)
            out_path = Path(args.out) if args.out else v_dir / "review-studio.html"
            written = write_studio(out_path, verify_dir=v_dir, title=args.title)
        else:
            print("FAIL provide --verify <dir>, --shots <dir>, or --compare <before-dir> <after-dir>")
            return 1
    except (OSError, ValueError) as exc:
        print(f"FAIL {exc}")
        return 1
    print(f"WROTE {written}")
    return 0


def cmd_diff(args: argparse.Namespace) -> int:
    try:
        d = diff_receipts(Path(args.before), Path(args.after))
    except (OSError, ValueError) as exc:
        print(f"FAIL {exc}")
        return 2
    print(
        f"DIFF {d['beforeGate']} -> {d['afterGate']} | "
        f"fixed={d['fixedCount']} introduced={d['introducedCount']} remaining={d['remainingCount']}"
    )
    if d["introduced"]:
        for f in d["introduced"][:10]:
            print(f"  + REGRESSION [{f.get('severity')}] ({f.get('rule')}): {f.get('msg')}")
    return 1 if d["introducedCount"] > 0 else 0


def cmd_check(args: argparse.Namespace) -> int:
    ok, errs, _ = check_ledger(Path(args.audit_dir))
    if not ok:
        for e in errs:
            print(f"FAIL {e}")
        return 1
    print("PASS")
    return 0


def cmd_report(args: argparse.Namespace) -> int:
    try:
        out = render_report(Path(args.audit_dir))
    except ValueError as exc:
        print(f"FAIL {exc}")
        return 1
    print(f"WROTE {out}")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="frontend.py", description="Deterministic UI/UX & frontend receipts CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    sp_ins = sub.add_parser("inspect", help="Extract brownfield Design System Fingerprint (static, zero config execution)")
    sp_ins.add_argument("repo")
    sp_ins.add_argument("--scope", default=None)
    sp_ins.add_argument("--format", choices=("md", "json"), default="md")
    sp_ins.add_argument("--summary", action="store_true")
    sp_ins.add_argument("--out", default=None)
    sp_ins.set_defaults(func=cmd_inspect)

    sp_q = sub.add_parser("query", help="Query anti-convergence design indexes (fonts, OKLCH, layouts, icons, dataviz)")
    sp_q.add_argument("brief")
    sp_q.add_argument("--surface", default="operate", choices=("operate", "persuade", "read", "dataviz", "experience"))
    sp_q.add_argument("--exclude", action="append", default=[])
    sp_q.add_argument("--seed", type=int, default=1)
    sp_q.add_argument("--stateless", action="store_true")
    sp_q.add_argument("--format", choices=("md", "json"), default="md")
    sp_q.add_argument("--out", default=None)
    sp_q.set_defaults(func=cmd_query)

    sp_ic = sub.add_parser("icons", help="Look up verified icon concepts & RTL mirroring flags across families")
    sp_ic.add_argument("query")
    sp_ic.add_argument("--family", default=None)
    sp_ic.add_argument("--limit", type=int, default=12)
    sp_ic.add_argument("--format", choices=("md", "json"), default="md")
    sp_ic.set_defaults(func=cmd_icons)

    sp_l = sub.add_parser("lint", help="Run Tier 1 zero-browser static UI/a11y/CSS/motion/security/copy/test linter")
    sp_l.add_argument("target")
    sp_l.add_argument("--brownfield", nargs="?", const="AUTO", default=None, help="Path to inspect JSON fingerprint (or bare flag to auto-inspect)")
    sp_l.add_argument("--git-diff", default=None, help="Base git ref to scan removed a11y/test signals")
    sp_l.add_argument("--summary", action="store_true")
    sp_l.add_argument("--out", default=None)
    sp_l.set_defaults(func=cmd_lint)

    sp_v = sub.add_parser("verify", help="Run Tier 2 zero-dep headless Chrome CDP DOM/contrast/a11y/screenshot receipt")
    sp_v.add_argument("target", help="http://localhost:... URL or local HTML file/directory")
    sp_v.add_argument("--viewports", default="1440,390")
    sp_v.add_argument("--themes", default="light,dark")
    sp_v.add_argument("--deep", action="store_true")
    sp_v.add_argument("--allow-mutations", action="store_true", help="Allow non-GET HTTP mutations during --step actions (blocked by default)")
    sp_v.add_argument("--summary", action="store_true")
    sp_v.add_argument("--out", default=None)
    sp_v.add_argument("--state", default="default", help="Label for single-state capture")
    sp_v.add_argument("--step", action="append", default=[], help="Interactive step: click=<sel|text=...>, type=<txt>, press=<Key>, wait=<ms>")
    sp_v.add_argument("--block", action="append", default=[], help="URL pattern to block via CDP to force error states")
    sp_v.add_argument("--expect-visible", default=None, help="Fail closed if selector or text=... is not visible in viewport")
    sp_v.add_argument("--wait", type=int, default=0, help="Post-load settle wait in ms (<=10000)")
    sp_v.add_argument("--states", default=None, help="JSON file listing multi-state capture jobs in one Chrome session")
    sp_v.add_argument("--studio", action="store_true", help="Also generate offline self-contained review-studio.html in --out")
    sp_v.add_argument("--title", default=None, help="Title for generated Review Studio")
    sp_v.set_defaults(func=cmd_verify)

    sp_st = sub.add_parser("studio", help="Pack screenshots or verify outputs into a self-contained offline HTML Review Studio")
    sp_st.add_argument("--verify", dest="verify_dir", default=None, help="Directory produced by `frontend.py verify --out`")
    sp_st.add_argument("--shots", default=None, help="Directory of PNG/WebP screenshots or mockups")
    sp_st.add_argument("--compare", nargs=2, metavar=("BEFORE_DIR", "AFTER_DIR"), default=None, help="Before vs. After comparison folders")
    sp_st.add_argument("--out", default=None, help="Output HTML path")
    sp_st.add_argument("--title", default=None)
    sp_st.set_defaults(func=cmd_studio)

    sp_d = sub.add_parser("diff", help="Compare before/after JSON receipts")
    sp_d.add_argument("before")
    sp_d.add_argument("after")
    sp_d.set_defaults(func=cmd_diff)

    sp_c = sub.add_parser("check", help="Validate <audit-dir>/ledger.txt")
    sp_c.add_argument("audit_dir")
    sp_c.set_defaults(func=cmd_check)

    sp_r = sub.add_parser("report", help="Render <audit-dir>/REPORT.md from validated ledger.txt")
    sp_r.add_argument("audit_dir")
    sp_r.set_defaults(func=cmd_report)

    args = p.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
