"""Mechanical diff between audit JSON snapshots, receipt ledger checker, and REPORT.md generator."""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path

VALID_MODES = {"full", "audit", "codebase", "drop", "ai-search", "strategy"}
LAZY_GAP_RE = re.compile(
    r"^(?:skipped|deferred|not\s+(?:checked|run|tested|verified)|todo|tbd|none|n/a|pending)(?:\b.*)?$",
    re.I,
)
VALID_GAP_CAUSE_RE = re.compile(
    r"(?:no\s+(?:access|credentials|account|api|key|token|binary|browser)|not\s+(?:connected|installed|available|provided|configured)|missing\s+(?:access|credentials|binary|browser|api)|outside\s+access|private\s+account|requires?\s+(?:login|auth|credentials|paid))",
    re.I,
)
VALID_SEVS = {"blocker", "high", "medium", "low", "info"}
VALID_PROVENANCE = {"SCRIPT", "HTTP", "CODE", "GSC", "TOOL", "INFERRED"}
VALID_GATES = {"ready", "blocked"}
VALID_HEALTH = {"strong", "solid", "debt", "risky"}

# Require ':<space>' between <location> and <title> so paths with spaces work and URLs missing a colon fail.
FINDING_RE = re.compile(
    r"^FINDING\s+([A-Z0-9_-]+)\s+(blocker|high|medium|low|info)\s+(SCRIPT|HTTP|CODE|GSC|TOOL|INFERRED)\s+(.+?):\s+(.+)$"
)
RECEIPT_RE = re.compile(r"^RECEIPT\s+([A-Z0-9_-]+)\s*:\s*(.+)$")
VERIFY_RE = re.compile(r"^VERIFY\s+([A-Z0-9_-]+)\s*:\s*(.+)$")
FIX_RE = re.compile(r"^FIX\s+([A-Z0-9_-]+)\s*:\s*(.+)$")
DISMISSED_RE = re.compile(r"^DISMISSED\s+([A-Z0-9_-]+)\s*:\s*(.+)$")
AREA_RE = re.compile(r"^AREA\s+([^|]+?)\s*\|\s*(ready|blocked)\s*\|\s*(strong|solid|debt|risky)\s*\|\s*(.+)$")
COVERAGE_RE = re.compile(r"^COVERAGE\s+([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(.+)$")
GAP_PIPE_RE = re.compile(r"^GAP\s+([^|]+?)\s*\|\s*(.+)$")
GAP_COLON_RE = re.compile(r"^GAP\s+([^:]+?):\s+(.+)$")
DECISION_PIPE_RE = re.compile(r"^DECISION\s+([^|]+?)\s*\|\s*(.+)$")
DECISION_COLON_RE = re.compile(r"^DECISION\s+([^:]+?):\s+(.+)$")


def _issue_key(item: dict) -> tuple[str, str, str, str]:
    loc = str(item.get("file") or item.get("url") or item.get("target") or "")
    detail = str(item.get("target") or item.get("message", "")[:120])
    return (
        str(item.get("severity", "")),
        str(item.get("code", "")),
        loc,
        detail,
    )


def _extract_issues(snapshot: dict) -> list[dict]:
    out: list[dict] = []
    if not isinstance(snapshot, dict):
        return out
    if "issues" in snapshot and isinstance(snapshot["issues"], list):
        for i in snapshot["issues"]:
            if isinstance(i, dict):
                out.append(i)
    if "robots" in snapshot and isinstance(snapshot["robots"], dict):
        src = snapshot["robots"].get("source", "robots.txt")
        for i in snapshot["robots"].get("issues", []):
            if isinstance(i, dict):
                out.append({**i, "url": i.get("url") or i.get("file") or i.get("target") or src})
    for sm in snapshot.get("sitemaps", []):
        if isinstance(sm, dict):
            sm_url = sm.get("url", "sitemap.xml")
            for i in sm.get("issues", []):
                if isinstance(i, dict):
                    out.append({**i, "url": i.get("url") or i.get("file") or i.get("target") or sm_url})
    for i in snapshot.get("site_issues", []):
        if isinstance(i, dict):
            out.append({**i, "url": i.get("url") or i.get("file") or i.get("target") or snapshot.get("origin", "site")})
    for p in snapshot.get("pages", []):
        if isinstance(p, dict):
            p_url = p.get("url", "")
            for i in p.get("issues", []):
                if isinstance(i, dict):
                    out.append({**i, "url": i.get("url") or i.get("file") or p_url})
    return out


def diff_snapshots(before_path: str, after_path: str) -> dict:
    """Mechanically diff two crawl or repo JSON snapshots to prove fixes landed."""
    before = json.loads(Path(before_path).read_text(encoding="utf-8"))
    after = json.loads(Path(after_path).read_text(encoding="utf-8"))

    b_issues = _extract_issues(before)
    a_issues = _extract_issues(after)

    b_counts = Counter(_issue_key(i) for i in b_issues)
    a_counts = Counter(_issue_key(i) for i in a_issues)

    resolved: list[dict] = []
    added: list[dict] = []
    unchanged_count = 0

    for key in sorted(set(b_counts) | set(a_counts)):
        bc, ac = b_counts[key], a_counts[key]
        unchanged_count += min(bc, ac)
        if bc > ac:
            sample = next(i for i in b_issues if _issue_key(i) == key)
            resolved.append({"delta": bc - ac, "severity": key[0], "code": key[1], "target": key[2], "message": sample.get("message", "")})
        elif ac > bc:
            sample = next(i for i in a_issues if _issue_key(i) == key)
            added.append({"delta": ac - bc, "severity": key[0], "code": key[1], "target": key[2], "message": sample.get("message", "")})

    return {
        "before_total": len(b_issues),
        "after_total": len(a_issues),
        "resolved_count": sum(r["delta"] for r in resolved),
        "added_count": sum(a["delta"] for a in added),
        "unchanged_count": unchanged_count,
        "resolved": resolved,
        "added": added,
    }


def _collect_raw_blockers(audit_dir: Path) -> list[dict]:
    """Read raw/*.json receipts (if present) to prevent silent omission of verified blockers."""
    raw_dir = audit_dir / "raw"
    if not raw_dir.is_dir():
        return []
    json_files = sorted(raw_dir.glob("*.json"))
    has_after = any(p.stem.startswith("after") for p in json_files)
    blockers: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for jf in json_files:
        if has_after and not jf.stem.startswith("after"):
            continue
        if jf.stem.startswith("diff"):
            continue
        try:
            data = json.loads(jf.read_text(encoding="utf-8", errors="replace"))
        except (OSError, json.JSONDecodeError):
            continue
        for iss in _extract_issues(data):
            if iss.get("severity") == "blocker" and iss.get("code"):
                code = str(iss["code"])
                loc = str(iss.get("file") or iss.get("url") or iss.get("target") or "")
                sig = (code, loc)
                if sig not in seen:
                    seen.add(sig)
                    blockers.append({"code": code, "loc": loc, "source": jf.name, "message": str(iss.get("message", ""))})
    return blockers


def parse_ledger(audit_dir: Path) -> dict:
    ledger_path = audit_dir / "ledger.txt"
    if not ledger_path.is_file():
        return {"error": f"Missing {ledger_path}"}

    mode = None
    target = None
    summary = None
    findings: dict[str, dict] = {}
    dismissed: dict[str, str] = {}
    areas: list[dict] = []
    coverage: list[dict] = []
    gaps: list[dict] = []
    decisions: list[dict] = []
    bad_lines: list[str] = []

    for lineno, raw in enumerate(ledger_path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("MODE "):
            if mode is not None:
                bad_lines.append(f"L{lineno}: DUPLICATE MODE directive")
            else:
                mode = line[5:].strip().lower()
        elif line.startswith("TARGET "):
            if target is not None:
                bad_lines.append(f"L{lineno}: DUPLICATE TARGET directive")
            else:
                target = line[7:].strip()
        elif line.startswith("SUMMARY "):
            if summary is not None:
                bad_lines.append(f"L{lineno}: DUPLICATE SUMMARY directive")
            else:
                summary = line[8:].strip()
        elif line.startswith("FINDING "):
            m = FINDING_RE.match(line)
            if not m:
                bad_lines.append(f"L{lineno}: BAD FINDING syntax: {line[:80]}")
            else:
                fid, sev, prov, loc, msg = m.groups()
                loc_clean = loc.strip().strip('"')
                if fid in findings:
                    bad_lines.append(f"L{lineno}: DUPLICATE FINDING ID {fid}")
                else:
                    findings[fid] = {
                        "id": fid, "severity": sev, "provenance": prov,
                        "location": loc_clean, "title": msg.strip(),
                        "receipts": [], "verify": None, "fix": None,
                    }
        elif line.startswith("RECEIPT "):
            m = RECEIPT_RE.match(line)
            if not m or m.group(1) not in findings:
                bad_lines.append(f"L{lineno}: BAD RECEIPT (unknown ID or syntax): {line[:80]}")
            else:
                findings[m.group(1)]["receipts"].append(m.group(2).strip())
        elif line.startswith("VERIFY "):
            m = VERIFY_RE.match(line)
            if not m or m.group(1) not in findings:
                bad_lines.append(f"L{lineno}: BAD VERIFY (unknown ID or syntax): {line[:80]}")
            elif findings[m.group(1)]["verify"] is not None:
                bad_lines.append(f"L{lineno}: DUPLICATE VERIFY for {m.group(1)}")
            else:
                findings[m.group(1)]["verify"] = m.group(2).strip()
        elif line.startswith("FIX "):
            m = FIX_RE.match(line)
            if not m or m.group(1) not in findings:
                bad_lines.append(f"L{lineno}: BAD FIX (unknown ID or syntax): {line[:80]}")
            elif findings[m.group(1)]["fix"] is not None:
                bad_lines.append(f"L{lineno}: DUPLICATE FIX for {m.group(1)}")
            else:
                findings[m.group(1)]["fix"] = m.group(2).strip()
        elif line.startswith("DISMISSED "):
            m = DISMISSED_RE.match(line)
            if not m:
                bad_lines.append(f"L{lineno}: BAD DISMISSED syntax (expected 'DISMISSED <CODE>: <reason>'): {line[:80]}")
            else:
                dismissed[m.group(1).strip()] = m.group(2).strip()
        elif line.startswith("AREA "):
            m = AREA_RE.match(line)
            if not m:
                bad_lines.append(f"L{lineno}: BAD AREA syntax (expected 'AREA <name> | <ready|blocked> | <strong|solid|debt|risky> | <notes>'): {line[:80]}")
            else:
                areas.append({
                    "name": m.group(1).strip(),
                    "gate": m.group(2).strip(),
                    "health": m.group(3).strip(),
                    "notes": m.group(4).strip(),
                })
        elif line.startswith("COVERAGE "):
            m = COVERAGE_RE.match(line)
            if not m:
                bad_lines.append(f"L{lineno}: BAD COVERAGE syntax (expected 'COVERAGE <surface> | <scope> | <limitations>'): {line[:80]}")
            else:
                coverage.append({"surface": m.group(1).strip(), "scope": m.group(2).strip(), "limitations": m.group(3).strip()})
        elif line.startswith("GAP "):
            m = GAP_PIPE_RE.match(line) if "|" in line else GAP_COLON_RE.match(line)
            if not m:
                bad_lines.append(f"L{lineno}: BAD GAP syntax: {line[:80]}")
            else:
                gaps.append({"surface": m.group(1).strip(), "reason": m.group(2).strip()})
        elif line.startswith("DECISION "):
            m = DECISION_PIPE_RE.match(line) if "|" in line else DECISION_COLON_RE.match(line)
            if not m:
                bad_lines.append(f"L{lineno}: BAD DECISION syntax: {line[:80]}")
            else:
                decisions.append({"topic": m.group(1).strip(), "choice": m.group(2).strip()})
        else:
            bad_lines.append(f"L{lineno}: UNKNOWN DIRECTIVE: {line[:80]}")

    return {
        "mode": mode,
        "target": target,
        "summary": summary,
        "findings": findings,
        "dismissed": dismissed,
        "areas": areas,
        "coverage": coverage,
        "gaps": gaps,
        "decisions": decisions,
        "bad_lines": bad_lines,
    }


def check_ledger(audit_dir: str) -> tuple[bool, list[str], dict]:
    """Validate receipt ledger integrity, raw blocker reconciliation, and binary Search Readiness Gate rules."""
    adir = Path(audit_dir)
    parsed = parse_ledger(adir)
    if "error" in parsed:
        return False, [parsed["error"]], parsed

    errors: list[str] = list(parsed["bad_lines"])
    if parsed["mode"] not in VALID_MODES:
        errors.append(f"NO MODE: set 'MODE <{'|'.join(sorted(VALID_MODES))}>' in ledger.txt")
    if not parsed["target"]:
        errors.append("NO TARGET: set 'TARGET <url-or-repo>' in ledger.txt")
    if not parsed["summary"]:
        errors.append("NO SUMMARY: set 'SUMMARY <one-sentence verdict>' in ledger.txt")
    if not parsed["coverage"]:
        errors.append("NO COVERAGE: add at least one 'COVERAGE <surface> | <scope> | <limitations>' line")
    if not parsed["areas"]:
        errors.append("NO AREA: add at least one 'AREA <name> | <ready|blocked> | <strong|solid|debt|risky> | <notes>' line")

    for g in parsed["gaps"]:
        reason = g["reason"].strip()
        if LAZY_GAP_RE.match(reason) and not VALID_GAP_CAUSE_RE.search(reason):
            errors.append(
                f"LAZY GAP ({g['surface']}): state what external access or tool is missing instead of '{reason}'"
            )

    findings = parsed["findings"]
    dismissed = parsed["dismissed"]
    blocker_ids = {fid for fid, f in findings.items() if f["severity"] == "blocker"}
    high_ids = {fid for fid, f in findings.items() if f["severity"] == "high"}

    for fid, f in findings.items():
        if not f["receipts"]:
            errors.append(f"NO RECEIPT {fid}: every finding requires at least one 'RECEIPT {fid}: <observed evidence>' line")
        if f["severity"] == "blocker" and f["provenance"] == "INFERRED":
            errors.append(f"BLOCKER UNPROVEN {fid}: blocker findings cannot use provenance INFERRED; cite SCRIPT, HTTP, CODE, GSC, or TOOL evidence")
        if f["severity"] in ("blocker", "high"):
            if not f["verify"]:
                errors.append(f"NO VERIFY {fid}: blocker/high findings require 'VERIFY {fid}: <command or check to confirm/falsify>'")
            if not f["fix"]:
                errors.append(f"NO FIX {fid}: blocker/high findings require 'FIX {fid}: <concrete fix>'")

    # Reconcile raw/*.json blocker receipts so agents cannot silently drop script-verified blockers for a READY gate.
    raw_blockers = _collect_raw_blockers(adir)
    if raw_blockers:
        undismissed_codes = {rb["code"] for rb in raw_blockers if rb["code"] not in dismissed}
        all_finding_blob = "\n".join(
            f"{f['location']} {f['title']} {' '.join(f['receipts'])}"
            for f in findings.values()
        ).lower()
        blocker_blob = "\n".join(
            f"{f['location']} {f['title']} {' '.join(f['receipts'])}"
            for f in findings.values()
            if f["severity"] == "blocker"
        ).lower()
        for code in sorted(undismissed_codes):
            sample = next(rb for rb in raw_blockers if rb["code"] == code)
            code_mentioned = code.lower() in all_finding_blob
            loc_tok = sample["loc"].rsplit("/", 1)[-1].lower() if sample["loc"] else ""
            loc_matched = bool(loc_tok and len(loc_tok) >= 4 and loc_tok in blocker_blob)
            if not code_mentioned and not loc_matched and len(blocker_ids) < len(undismissed_codes):
                errors.append(
                    f"UNRECONCILED RAW BLOCKER ({code} in raw/{sample['source']}): "
                    f"promote to a FINDING or record 'DISMISSED {code}: <evidence-backed reason>' before passing check."
                )

    # Enforce binary Search Gate & Area Health consistency across AREA lines
    blocked_areas = [a for a in parsed["areas"] if a["gate"] == "blocked"]
    if blocker_ids and not blocked_areas:
        errors.append(f"GATE MISMATCH: {len(blocker_ids)} blocker finding(s) exist ({', '.join(sorted(blocker_ids))}), so at least one AREA must be marked 'blocked'")

    cited_in_blocked: set[str] = set()
    for a in parsed["areas"]:
        cited_blockers = [bid for bid in blocker_ids if re.search(rf"\b{re.escape(bid)}\b", a["notes"])]
        cited_highs = [hid for hid in high_ids if re.search(rf"\b{re.escape(hid)}\b", a["notes"])]
        if a["gate"] == "blocked":
            cited_in_blocked.update(cited_blockers)
            if not cited_blockers:
                errors.append(f"BLOCKED AREA UNNAMED ({a['name']}): blocked areas must cite at least one verified blocker finding ID")
            if a["health"] != "risky":
                errors.append(f"AREA HEALTH MISMATCH ({a['name']}): blocked areas must have health 'risky', not '{a['health']}'")
        else:
            if cited_blockers:
                errors.append(f"READY AREA CITES BLOCKER ({a['name']}): cites blocker ID(s) {', '.join(cited_blockers)} while marked ready")
            if a["health"] == "strong" and cited_highs:
                errors.append(f"AREA HEALTH MISMATCH ({a['name']}): 'strong' area cites high finding(s) {', '.join(cited_highs)}; use 'debt' or 'risky'")
            if a["health"] == "risky" and not cited_highs:
                errors.append(f"AREA HEALTH MISMATCH ({a['name']}): 'ready' area marked 'risky' must cite a high compliance/spam finding ID")

    uncited_blockers = sorted(blocker_ids - cited_in_blocked)
    if uncited_blockers:
        errors.append(
            f"UNCITED BLOCKER: blocker finding(s) {', '.join(uncited_blockers)} are not cited in any 'blocked' AREA"
        )

    return len(errors) == 0, errors, parsed


def _esc_md(cell: str) -> str:
    return cell.replace("|", "\\|")


def render_report(audit_dir: str) -> str:
    """Generate a deterministic, zero-hallucination REPORT.md from a verified ledger."""
    ok, errors, parsed = check_ledger(audit_dir)
    if not ok:
        raise ValueError("Ledger failed check:\n" + "\n".join(errors))

    findings = list(parsed["findings"].values())
    sev_order = {"blocker": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
    findings.sort(key=lambda f: (sev_order[f["severity"]], f["id"]))

    counts = Counter(f["severity"] for f in findings)
    gate = "BLOCKED" if counts["blocker"] > 0 else "READY"

    lines: list[str] = [
        f"# SEO Receipts Report — {parsed['target']}",
        "",
        f"**Search readiness gate: {gate}** — "
        f"{counts['blocker']} blocker, {counts['high']} high, {counts['medium']} medium, "
        f"{counts['low']} low, {counts['info']} info (mode: `{parsed['mode']}`).",
        "",
        parsed["summary"],
        "",
        "## Area Health",
        "",
        "| Area | Gate | Health | Notes |",
        "| --- | --- | --- | --- |",
    ]
    for a in parsed["areas"]:
        gate_lbl = "**Blocked**" if a["gate"] == "blocked" else "Ready"
        lines.append(f"| {_esc_md(a['name'])} | {gate_lbl} | {a['health'].title()} | {_esc_md(a['notes'])} |")

    lines.extend([
        "",
        "## Coverage & Limitations",
        "",
        "| Surface | Scope Checked | Limitations |",
        "| --- | --- | --- |",
    ])
    for c in parsed["coverage"]:
        lines.append(f"| {_esc_md(c['surface'])} | {_esc_md(c['scope'])} | {_esc_md(c['limitations'])} |")

    if parsed["gaps"]:
        lines.extend(["", "### Not Measured / Unverified", ""])
        for g in parsed["gaps"]:
            lines.append(f"- **{g['surface']}:** {g['reason']}")

    if parsed["decisions"]:
        lines.extend(["", "## Architecture & Policy Decisions", ""])
        for d in parsed["decisions"]:
            lines.append(f"- **{d['topic']}:** {d['choice']}")

    if parsed.get("dismissed"):
        lines.extend(["", "## Dismissed Raw Script Alerts", ""])
        for code, reason in sorted(parsed["dismissed"].items()):
            lines.append(f"- **`{code}`:** {reason}")

    for sev_label, sev_key in (
        ("Blockers (Fix Before Shipping / Growing)", "blocker"),
        ("High Priority", "high"),
        ("Medium Priority", "medium"),
    ):
        bucket = [f for f in findings if f["severity"] == sev_key]
        if not bucket:
            continue
        lines.extend(["", f"## {sev_label}", ""])
        for f in bucket:
            lines.append(f"### {f['id']}: {f['title']}")
            lines.append(f"`{f['location']}` · `{f['severity']}` · provenance: `{f['provenance']}`")
            lines.append("")
            for r in f["receipts"]:
                lines.append(f"- **Receipt:** {r}")
            if f["fix"]:
                lines.append(f"- **Fix:** {f['fix']}")
            if f["verify"]:
                lines.append(f"- **Verify / Falsify:** `{f['verify']}`")
            lines.append("")

    minor = [f for f in findings if f["severity"] in ("low", "info")]
    if minor:
        lines.extend(["## Low & Informational Notes (Do Not Prioritize Over Blockers/High)", ""])
        for f in minor:
            rec = f["receipts"][0] if f["receipts"] else ""
            lines.append(f"- **{f['id']}** (`{f['severity']}`, `{f['provenance']}`, `{f['location']}`): {f['title']} — {rec}")
        lines.append("")

    lines.append(f"**Reconciled:** {len(findings)} findings recorded across {len(parsed['areas'])} areas.")
    out_path = Path(audit_dir) / "REPORT.md"
    out_text = "\n".join(lines) + "\n"
    out_path.write_text(out_text, encoding="utf-8")
    return out_text
