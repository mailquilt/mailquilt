"""Receipt ledger validator, output-exfiltration guard, before/after diff, and Binary UI Readiness Gate."""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

VALID_AREAS = {
    "visual-craft", "ux-states", "accessibility", "responsive-mobile",
    "data-viz", "motion-perf", "brownfield-conformance", "testing-security",
}
VALID_STATUSES = {"READY", "NEEDS_WORK", "BLOCKED", "NOT_ASSESSED"}
VALID_SEVS = {"blocker", "high", "medium", "low", "info"}
VALID_SOURCES = {"SCRIPT", "BROWSER", "CODE", "DIFF", "MANUAL", "INFERRED"}

# Output exfiltration guard (blocks raw HTML/SVG, Markdown images, ref-links, ANSI/OSC, BiDi/ZW concealment)
EXFIL_PATTERNS = [
    (re.compile(r"!\[[^\]]*\]\("), "Markdown image syntax in report"),
    (re.compile(r"^\s*\[[^\]]+\]:\s*(?:https?:|//|<)", re.I | re.M), "Markdown reference-link URL definition in report"),
    (re.compile(r"<(?:script|iframe|img|svg|object|embed|link|style|video|audio|meta|form|input|details|a)\b", re.I), "raw HTML/SVG tag in report"),
    (re.compile(r"[\x1b\x9b]"), "ANSI/OSC terminal escape sequence in report"),
    (re.compile(r"[\u200b-\u200f\u202a-\u202e\u2066-\u2069]"), "zero-width or BiDi concealment character in report"),
]


def parse_ledger(path: Path) -> dict[str, Any]:
    data: dict[str, Any] = {
        "mode": "",
        "target": "",
        "summary": "",
        "coverage": [],
        "gaps": [],
        "areas": {},
        "dup_areas": [],
        "bad_lines": [],
        "findings": [],
        "decisions": [],
    }
    cur_finding: dict[str, Any] | None = None
    for lineno, raw in enumerate(path.read_text("utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if ":" not in line:
            data["bad_lines"].append((lineno, line[:60]))
            continue
        key, _, val = line.partition(":")
        key = key.strip().upper()
        val = val.strip()
        if key == "MODE":
            data["mode"] = val
        elif key == "TARGET":
            data["target"] = val
        elif key == "SUMMARY":
            data["summary"] = val
        elif key == "COVERAGE":
            data["coverage"].append(val)
        elif key == "GAP":
            data["gaps"].append(val)
        elif key == "DECISION":
            data["decisions"].append(val)
        elif key == "AREA":
            # AREA: accessibility | READY | notes... (split max 2 so pipes in notes survive)
            parts = [p.strip() for p in val.split("|", 2)]
            if len(parts) < 2 or not parts[0] or not parts[1]:
                data["bad_lines"].append((lineno, f"malformed AREA: {val[:60]}"))
                continue
            area_key = parts[0].lower()
            if area_key in data["areas"]:
                data["dup_areas"].append((area_key, lineno))
            data["areas"][area_key] = {"status": parts[1].upper(), "note": parts[2] if len(parts) > 2 else "", "line": lineno}
        elif key == "FINDING":
            # FINDING: F1 | blocker | accessibility | short title (max 3 splits)
            parts = [p.strip() for p in val.split("|", 3)]
            cur_finding = {
                "id": parts[0] if len(parts) > 0 and parts[0] else f"F{len(data['findings']) + 1}",
                "severity": parts[1].lower() if len(parts) > 1 else "",
                "area": parts[2].lower() if len(parts) > 2 else "",
                "title": parts[3] if len(parts) > 3 else "",
                "receipts": [],
                "fix": "",
                "verify": "",
                "line": lineno,
            }
            data["findings"].append(cur_finding)
        elif key == "RECEIPT" and cur_finding is not None:
            # RECEIPT: SCRIPT | path:line | evidence (max 2 splits so JS || / TS | survive)
            parts = [p.strip() for p in val.split("|", 2)]
            cur_finding["receipts"].append({
                "source": parts[0].upper() if parts else "",
                "loc": parts[1] if len(parts) > 1 else "",
                "detail": parts[2] if len(parts) > 2 else "",
            })
        elif key == "FIX" and cur_finding is not None:
            cur_finding["fix"] = val
        elif key == "VERIFY" and cur_finding is not None:
            cur_finding["verify"] = val
        else:
            data["bad_lines"].append((lineno, f"unknown key '{key}'"))
    return data


def check_ledger(audit_dir: Path) -> tuple[bool, list[str], dict[str, Any]]:
    ledger_path = audit_dir / "ledger.txt"
    if not ledger_path.exists():
        return False, [f"MISSING ledger.txt in {audit_dir}"], {}
    raw = ledger_path.read_text("utf-8")
    errors: list[str] = []
    for rx, desc in EXFIL_PATTERNS:
        if rx.search(raw):
            errors.append(f"EXFIL_BLOCKED: {desc}")

    d = parse_ledger(ledger_path)
    for ln, msg in d["bad_lines"]:
        errors.append(f"BAD LEDGER LINE {ln}: {msg}")
    for area_key, ln in d["dup_areas"]:
        errors.append(f"DUPLICATE AREA '{area_key}' (line {ln})")

    if not d["mode"]:
        errors.append("MISSING MODE")
    if not d["target"]:
        errors.append("MISSING TARGET")
    if not d["coverage"]:
        errors.append("MISSING COVERAGE")
    if not d["areas"]:
        errors.append("MISSING AREA entries")

    for area_name, info in d["areas"].items():
        if area_name not in VALID_AREAS:
            errors.append(f"INVALID AREA '{area_name}' (line {info['line']})")
        if info["status"] not in VALID_STATUSES:
            errors.append(f"INVALID AREA STATUS '{info['status']}' for {area_name}")

    blocker_areas: set[str] = set()
    for f in d["findings"]:
        fid = f["id"]
        if f["severity"] not in VALID_SEVS:
            errors.append(f"{fid}: INVALID SEVERITY '{f['severity']}'")
        if f["area"] not in VALID_AREAS:
            errors.append(f"{fid}: INVALID AREA '{f['area']}'")
        if not f["title"]:
            errors.append(f"{fid}: EMPTY FINDING TITLE")
        if not f["receipts"]:
            errors.append(f"{fid}: NO RECEIPT")
        else:
            for r in f["receipts"]:
                if r["source"] not in VALID_SOURCES:
                    errors.append(f"{fid}: INVALID RECEIPT SOURCE '{r['source']}'")
                if not r["loc"] or not r["detail"]:
                    errors.append(f"{fid}: EMPTY RECEIPT LOC OR DETAIL")
            if f["severity"] == "blocker" and all(r["source"] == "INFERRED" for r in f["receipts"]):
                errors.append(f"{fid}: BLOCKER UNPROVEN (cannot rely solely on INFERRED receipts)")
        if not f["fix"]:
            errors.append(f"{fid}: NO FIX")
        if not f["verify"]:
            errors.append(f"{fid}: NO VERIFY")
        if f["severity"] == "blocker":
            blocker_areas.add(f["area"])

    for ba in blocker_areas:
        st = (d["areas"].get(ba) or {}).get("status")
        if not st:
            errors.append(f"BLOCKED AREA UNNAMED: blocker in '{ba}' missing AREA row")
        elif st == "READY":
            errors.append(f"READY AREA CITES BLOCKER: area '{ba}' marked READY despite blocker finding")
        elif st != "BLOCKED":
            errors.append(f"NON-BLOCKED AREA CITES BLOCKER: area '{ba}' marked {st} despite blocker finding")

    return (len(errors) == 0), errors, d


def render_report(audit_dir: Path) -> Path:
    ok, errs, d = check_ledger(audit_dir)
    if not ok:
        raise ValueError("Ledger failed check:\n" + "\n".join(errs))

    has_blocker = any(f["severity"] == "blocker" for f in d["findings"]) or any(
        a["status"] == "BLOCKED" for a in d["areas"].values()
    )
    gate = "BLOCKED" if has_blocker else "READY"

    lines = [
        f"# Frontend Readiness Report — `{d['target']}`",
        "",
        f"**Frontend readiness gate:** `{gate}`  ",
        f"**Mode:** `{d['mode']}`",
        "",
    ]
    if d["summary"]:
        lines.extend([d["summary"], ""])

    lines.extend(["## Area Health", "", "| Area | Status | Notes |", "| --- | --- | --- |"])
    for area, info in sorted(d["areas"].items()):
        lines.append(f"| `{area}` | `{info['status']}` | {info['note']} |")

    if d["decisions"]:
        lines.extend(["", "## Settled Decisions", ""])
        for dec in d["decisions"]:
            lines.append(f"- {dec}")

    lines.extend(["", "## Findings", ""])
    if not d["findings"]:
        lines.append("No findings recorded.")
    else:
        sev_ord = {"blocker": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
        for f in sorted(d["findings"], key=lambda x: (sev_ord.get(x["severity"], 9), x["id"])):
            lines.append(f"### [{f['id']}] ({f['severity'].upper()} · `{f['area']}`) {f['title']}")
            for r in f["receipts"]:
                lines.append(f"- **Receipt ({r['source']}):** `{r['loc']}` — {r['detail']}")
            lines.append(f"- **Fix:** {f['fix']}")
            lines.append(f"- **Verify:** {f['verify']}")
            lines.append("")

    lines.extend(["## Coverage & Not Checked", ""])
    for c in d["coverage"]:
        lines.append(f"- **Verified:** {c}")
    for g in d["gaps"]:
        lines.append(f"- **Not Checked / Gap:** {g}")
    if not d["gaps"]:
        lines.append("- **Not Checked / Gap:** None declared (note: manual screen-reader AT & real iOS hardware require explicit testing).")

    out_path = audit_dir / "REPORT.md"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


def diff_receipts(before_path: Path, after_path: Path) -> dict[str, Any]:
    b = json.loads(before_path.read_text("utf-8"))
    a = json.loads(after_path.read_text("utf-8"))

    def f_key(f: dict[str, Any]) -> tuple[str, str, str, str, str, str, str]:
        return (
            str(f.get("rule", "")),
            str(f.get("file", "")),
            str(f.get("state", "")),
            str(f.get("viewport", "")),
            str(f.get("theme", "")),
            str(f.get("selector", "")),
            str(f.get("msg", ""))[:80],
        )

    b_items = b.get("findings", [])
    a_items = a.get("findings", [])
    b_cnt = Counter(f_key(f) for f in b_items)
    a_cnt = Counter(f_key(f) for f in a_items)
    b_sample = {f_key(f): f for f in b_items}
    a_sample = {f_key(f): f for f in a_items}

    fixed: list[dict[str, Any]] = []
    for k, n in (b_cnt - a_cnt).items():
        fixed.extend([b_sample[k]] * n)
    introduced: list[dict[str, Any]] = []
    for k, n in (a_cnt - b_cnt).items():
        introduced.extend([a_sample[k]] * n)
    remaining_count = sum((b_cnt & a_cnt).values())

    return {
        "beforeGate": b.get("gate"),
        "afterGate": a.get("gate"),
        "fixedCount": len(fixed),
        "introducedCount": len(introduced),
        "remainingCount": remaining_count,
        "fixed": fixed,
        "introduced": introduced,
    }
