"""Receipt-ledger validator, snapshot diff, and non-compensatory Positioning Readiness Gate renderer (READY / NEEDS_WORK / BLOCKED / INCOMPLETE_COVERAGE).

Zero external dependencies (Python 3 stdlib only).
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

VALID_MODES = {
    "position", "reposition", "audit", "cro-pricing", "public-launch",
    "aso-marketplace", "competitive-messaging", "ai-visibility", "validation",
}
VALID_ARCHETYPES = {
    "b2b-enterprise", "plg-devtool-ai", "consumer-mobile-app", "d2c-ecom-cpg",
    "marketplace-platform", "services-local", "personal-creator", "hardware-regulated", "multi",
}
VALID_STAGES = {"0to1", "growth", "scale", "scale-reposition"}
VALID_MATURITIES = {"challenger", "established", "dominant"}
VALID_SEVERITIES = {"blocker", "high", "medium", "low", "info"}
VALID_PROVENANCES = {
    "SCRIPT", "LIVE", "VOC", "DATA", "CODE", "COLD_BUYER", "RED_TEAM", "INFERRED",
}
VALID_AREA_STATUSES = {"READY", "NEEDS_WORK", "BLOCKED", "NOT_ASSESSED"}
VALID_CLAIM_VERDICTS = {"SUPPORTED", "THIN", "UNSUPPORTED", "ASSUMPTION"}
CANONICAL_AREAS = (
    "Foundation & Market Truth",
    "Differentiation, Proof & Legality",
    "Brand Equity & Assets",
    "Commercial & Channel Fit",
    "Validation & Measurement",
)
HIGH_STAKES_MODES = {"position", "reposition", "public-launch", "cro-pricing"}
BROAD_COVERAGE_MODES = {"audit", "position", "reposition"}

FINDING_RE = re.compile(r"^FINDING\s+([A-Z0-9_-]+)\s+(\w+)\s+(\w+)\s+(.+?):\s+(.+)$")
RECEIPT_RE = re.compile(r"^RECEIPT\s+([A-Z0-9_-]+):\s+(.+)$")
FIX_RE = re.compile(r"^FIX\s+([A-Z0-9_-]+):\s+(.+)$")
VERIFY_RE = re.compile(r"^VERIFY\s+([A-Z0-9_-]+):\s+(.+)$")
AREA_RE = re.compile(r"^AREA\s+([^|]+)\|\s*([A-Z_]+)\s*\|\s*(.+)$")
CLAIM_RE = re.compile(r"^CLAIM\s+([A-Z0-9_-]+)\s+([A-Z_]+)\s*\|\s*([^|]+)\|\s*(.+)$")
SYNTHETIC_SCORE_RE = re.compile(r"\b\d{1,3}\s*/\s*100\b|\bscore\s*[:=]\s*\d{1,3}/100\b", re.IGNORECASE)
PLACEHOLDER_RECEIPT_RE = re.compile(
    r"^(?:unverified|tbd|todo|n/?a|none|pending|guessed|\.{2,}|<[^>]+>|\[(?:tbd|todo|unverified)\])\.?$",
    re.IGNORECASE,
)
STRESS_TEST_RE = re.compile(r"\b(?:red[- ]?team|cold[- ]?buyer|stress[- ]?test)\b", re.IGNORECASE)


def _cites_id(note: str, finding_id: str) -> bool:
    return bool(re.search(rf"(?<![A-Za-z0-9_-]){re.escape(finding_id)}(?![A-Za-z0-9_-])", note))


def _esc_cell(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")


def parse_ledger(ledger_path: Path) -> tuple[dict[str, Any], list[str]]:
    """Parse and deterministically validate <audit-dir>/ledger.txt."""
    errors: list[str] = []
    if not ledger_path.exists():
        return {}, [f"MISSING LEDGER: {ledger_path}"]

    data: dict[str, Any] = {
        "mode": "",
        "archetype": "",
        "stage": "",
        "maturity": "",
        "target": "",
        "summary": "",
        "decisions": [],
        "claims": [],
        "coverage": [],
        "gaps": [],
        "areas": [],
        "findings": [],
    }
    findings_by_id: dict[str, dict[str, Any]] = {}
    claim_ids: set[str] = set()
    area_names: set[str] = set()

    for ln, raw in enumerate(ledger_path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if SYNTHETIC_SCORE_RE.search(line):
            errors.append(f"L{ln}: SYNTHETIC SCORE BANNED ('{line[:80]}')")
        if line.startswith("MODE "):
            val = line[5:].strip().lower()
            if val not in VALID_MODES:
                errors.append(f"L{ln}: BAD MODE '{val}' (valid: {sorted(VALID_MODES)})")
            data["mode"] = val
        elif line.startswith("ARCHETYPE "):
            val = line[10:].strip().lower()
            if val not in VALID_ARCHETYPES:
                errors.append(f"L{ln}: BAD ARCHETYPE '{val}' (valid: {sorted(VALID_ARCHETYPES)})")
            data["archetype"] = val
        elif line.startswith("STAGE "):
            val = line[6:].strip().lower()
            if val not in VALID_STAGES:
                errors.append(f"L{ln}: BAD STAGE '{val}' (valid: {sorted(VALID_STAGES)})")
            data["stage"] = val
        elif line.startswith("MATURITY "):
            val = line[9:].strip().lower()
            if val not in VALID_MATURITIES:
                errors.append(f"L{ln}: BAD MATURITY '{val}' (valid: {sorted(VALID_MATURITIES)})")
            data["maturity"] = val
        elif line.startswith("TARGET "):
            val = line[7:].strip()
            if not val:
                errors.append(f"L{ln}: EMPTY TARGET")
            data["target"] = val
        elif line.startswith("SUMMARY "):
            val = line[8:].strip()
            if not val:
                errors.append(f"L{ln}: EMPTY SUMMARY")
            if SYNTHETIC_SCORE_RE.search(val):
                errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in SUMMARY ('{val}')")
            data["summary"] = val
        elif line.startswith("DECISION "):
            val = line[9:].strip()
            if val:
                if SYNTHETIC_SCORE_RE.search(val):
                    errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in DECISION")
                data["decisions"].append(val)
        elif line.startswith("CLAIM "):
            m = CLAIM_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD CLAIM syntax (expected: CLAIM <ID> <VERDICT> | <claim> | <source/date or NEED>)")
            else:
                cid, verdict, text, src = m.group(1), m.group(2), m.group(3).strip(), m.group(4).strip()
                if verdict not in VALID_CLAIM_VERDICTS:
                    errors.append(f"L{ln}: BAD CLAIM VERDICT '{verdict}' (valid: {sorted(VALID_CLAIM_VERDICTS)})")
                if not text or not src:
                    errors.append(f"L{ln}: EMPTY CLAIM FIELD on {cid}")
                if SYNTHETIC_SCORE_RE.search(text) or SYNTHETIC_SCORE_RE.search(src):
                    errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in CLAIM {cid}")
                if cid in claim_ids:
                    errors.append(f"L{ln}: DUPLICATE CLAIM ID {cid}")
                else:
                    claim_ids.add(cid)
                    data["claims"].append({"id": cid, "verdict": verdict, "claim": text, "source": src})
        elif line.startswith("COVERAGE "):
            parts = [p.strip() for p in line[9:].split("|")]
            if len(parts) < 2 or not parts[0] or not parts[1]:
                errors.append(f"L{ln}: BAD COVERAGE syntax (expected: COVERAGE <surface> | <checked> | <limits>)")
            else:
                data["coverage"].append(parts)
        elif line.startswith("GAP "):
            parts = [p.strip() for p in line[4:].split("|")]
            if len(parts) < 2 or not parts[0] or not parts[1]:
                errors.append(f"L{ln}: BAD GAP syntax (expected: GAP <surface> | <what was not checked>)")
            else:
                data["gaps"].append(parts)
        elif line.startswith("AREA "):
            m = AREA_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD AREA syntax (expected: AREA <name> | <STATUS> | <note>)")
            else:
                aname, status, note = m.group(1).strip(), m.group(2).strip(), m.group(3).strip()
                if not aname or not note:
                    errors.append(f"L{ln}: EMPTY AREA FIELD")
                if status not in VALID_AREA_STATUSES:
                    errors.append(f"L{ln}: BAD AREA STATUS '{status}' (valid: {sorted(VALID_AREA_STATUSES)})")
                if SYNTHETIC_SCORE_RE.search(note):
                    errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in AREA '{aname}'")
                key = aname.lower()
                if key in area_names:
                    errors.append(f"L{ln}: DUPLICATE AREA '{aname}'")
                else:
                    area_names.add(key)
                    data["areas"].append({"name": aname, "status": status, "note": note})
        elif line.startswith("FINDING "):
            m = FINDING_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD FINDING syntax (expected: FINDING <ID> <sev> <PROV> <loc>: <msg>)")
            else:
                fid, sev, prov, loc, msg = (
                    m.group(1),
                    m.group(2).lower(),
                    m.group(3).upper(),
                    m.group(4).strip(),
                    m.group(5).strip(),
                )
                if fid in findings_by_id:
                    errors.append(f"L{ln}: DUPLICATE FINDING ID {fid}")
                    continue
                if sev not in VALID_SEVERITIES:
                    errors.append(f"L{ln}: BAD SEVERITY '{sev}' on {fid}")
                if prov not in VALID_PROVENANCES:
                    errors.append(f"L{ln}: BAD PROVENANCE '{prov}' on {fid}")
                if sev == "blocker" and prov == "INFERRED":
                    errors.append(f"L{ln}: BLOCKER UNPROVEN {fid} (blockers cannot use INFERRED provenance)")
                if not loc:
                    errors.append(f"L{ln}: EMPTY LOCATION on {fid}")
                if SYNTHETIC_SCORE_RE.search(msg):
                    errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in FINDING {fid}")
                rec = {
                    "id": fid, "severity": sev, "provenance": prov, "location": loc,
                    "message": msg, "receipt": "", "fix": "", "verify": "",
                }
                findings_by_id[fid] = rec
                data["findings"].append(rec)
        elif line.startswith("RECEIPT "):
            m = RECEIPT_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD RECEIPT syntax")
            elif m.group(1) not in findings_by_id:
                errors.append(f"L{ln}: ORPHAN RECEIPT {m.group(1)}")
            elif findings_by_id[m.group(1)]["receipt"]:
                errors.append(f"L{ln}: DUPLICATE RECEIPT {m.group(1)}")
            else:
                rtxt = m.group(2).strip()
                if PLACEHOLDER_RECEIPT_RE.match(rtxt):
                    errors.append(f"L{ln}: PLACEHOLDER RECEIPT {m.group(1)} ('{rtxt}' is not concrete evidence)")
                if SYNTHETIC_SCORE_RE.search(rtxt):
                    errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in RECEIPT {m.group(1)}")
                findings_by_id[m.group(1)]["receipt"] = rtxt
        elif line.startswith("FIX "):
            m = FIX_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD FIX syntax")
            elif m.group(1) not in findings_by_id:
                errors.append(f"L{ln}: ORPHAN FIX {m.group(1)}")
            elif findings_by_id[m.group(1)]["fix"]:
                errors.append(f"L{ln}: DUPLICATE FIX {m.group(1)}")
            else:
                ftxt = m.group(2).strip()
                if SYNTHETIC_SCORE_RE.search(ftxt):
                    errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in FIX {m.group(1)}")
                findings_by_id[m.group(1)]["fix"] = ftxt
        elif line.startswith("VERIFY "):
            m = VERIFY_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD VERIFY syntax")
            elif m.group(1) not in findings_by_id:
                errors.append(f"L{ln}: ORPHAN VERIFY {m.group(1)}")
            elif findings_by_id[m.group(1)]["verify"]:
                errors.append(f"L{ln}: DUPLICATE VERIFY {m.group(1)}")
            else:
                vtxt = m.group(2).strip()
                if SYNTHETIC_SCORE_RE.search(vtxt):
                    errors.append(f"L{ln}: SYNTHETIC SCORE BANNED in VERIFY {m.group(1)}")
                findings_by_id[m.group(1)]["verify"] = vtxt
        else:
            errors.append(f"L{ln}: UNKNOWN LINE PREFIX: {line[:40]}")

    for key in ("mode", "archetype", "stage", "maturity", "target", "summary"):
        if not data[key]:
            errors.append(f"NO {key.upper()}")
    if not data["coverage"]:
        errors.append("NO COVERAGE")
    if not data["areas"]:
        errors.append("NO AREA")
    else:
        missing_areas = [ca for ca in CANONICAL_AREAS if ca.lower() not in area_names]
        if missing_areas:
            errors.append(f"MISSING CANONICAL AREAS: {missing_areas} (list all 5 canonical AREA rows; mark out-of-scope ones NOT_ASSESSED)")

    if data["mode"] in HIGH_STAKES_MODES:
        has_stress = (
            any(f["provenance"] in ("RED_TEAM", "COLD_BUYER") for f in data["findings"])
            or any(STRESS_TEST_RE.search(" ".join(c)) for c in data["coverage"])
            or any(STRESS_TEST_RE.search(" ".join(g)) for g in data["gaps"])
        )
        if not has_stress:
            errors.append(
                f"MISSING STRESS TEST: high-stakes mode '{data['mode']}' requires a RED_TEAM/COLD_BUYER finding, COVERAGE receipt, or explicit GAP"
            )

    blocker_ids: list[str] = []
    for f in data["findings"]:
        if not f["receipt"]:
            errors.append(f"NO RECEIPT {f['id']}")
        if f["severity"] in ("blocker", "high"):
            if not f["fix"]:
                errors.append(f"NO FIX {f['id']}")
            if not f["verify"]:
                errors.append(f"NO VERIFY {f['id']}")
        if f["severity"] == "blocker":
            blocker_ids.append(f["id"])

    # Non-compensatory binary gate invariants
    blocked_areas = [a for a in data["areas"] if a["status"] == "BLOCKED"]
    if blocker_ids and not blocked_areas:
        errors.append(f"GATE MISMATCH: blocker(s) {blocker_ids} exist, but no AREA is BLOCKED")
    if blocked_areas and not blocker_ids:
        errors.append("BLOCKED AREA WITHOUT BLOCKER: an AREA is BLOCKED but no blocker FINDING exists")
    for bid in blocker_ids:
        if blocked_areas and not any(_cites_id(a["note"], bid) for a in blocked_areas):
            errors.append(f"UNCITED BLOCKER: blocker {bid} is not cited by any BLOCKED AREA")
    for a in blocked_areas:
        if blocker_ids and not any(_cites_id(a["note"], bid) for bid in blocker_ids):
            errors.append(f"BLOCKED AREA MISSING BLOCKER ID: '{a['name']}' is BLOCKED but cites no blocker finding ID")
    for a in data["areas"]:
        if a["status"] != "BLOCKED":
            cited = [bid for bid in blocker_ids if _cites_id(a["note"], bid)]
            if cited:
                errors.append(f"READY AREA CITES BLOCKER: '{a['name']}' rated {a['status']} cites {cited}")

    # Honest coverage guard: if >50% of areas are NOT_ASSESSED, require explicit GAP entries
    not_assessed = sum(1 for a in data["areas"] if a["status"] == "NOT_ASSESSED")
    if data["areas"] and not_assessed > len(data["areas"]) / 2 and not data["gaps"]:
        errors.append("UNEXPLAINED LOW COVERAGE: >50% of AREA entries are NOT_ASSESSED with no GAP logged")

    return data, errors


def check_ledger(audit_dir: Path) -> tuple[bool, list[str]]:
    _, errors = parse_ledger(audit_dir / "ledger.txt")
    return len(errors) == 0, errors


def render_report(audit_dir: Path) -> Path:
    data, errors = parse_ledger(audit_dir / "ledger.txt")
    if errors:
        raise ValueError("Cannot render report — ledger.txt failed check:\n" + "\n".join(errors))

    blockers = [f for f in data["findings"] if f["severity"] == "blocker"]
    highs = [f for f in data["findings"] if f["severity"] == "high"]
    blocked_areas = [a for a in data["areas"] if a["status"] == "BLOCKED"]
    needs_work_areas = [a for a in data["areas"] if a["status"] == "NEEDS_WORK"]
    unsupported_claims = [c for c in data["claims"] if c["verdict"] == "UNSUPPORTED"]
    assessed_areas = [a for a in data["areas"] if a["status"] != "NOT_ASSESSED"]
    total_surfaces = len(data["coverage"]) + len(data["gaps"])
    surface_ratio = (len(data["coverage"]) / total_surfaces) if total_surfaces > 0 else 1.0
    area_insufficient = (
        (len(assessed_areas) < (len(data["areas"]) / 2))
        if data["mode"] in BROAD_COVERAGE_MODES
        else (len(assessed_areas) == 0)
    )
    if blockers or blocked_areas:
        gate = "BLOCKED"
    elif (data["areas"] and area_insufficient) or (total_surfaces > 0 and surface_ratio < 0.50):
        gate = "INCOMPLETE_COVERAGE"
    elif needs_work_areas or highs or unsupported_claims:
        gate = "NEEDS_WORK"
    else:
        gate = "READY"

    mat_str = f" | **Maturity:** `{data['maturity']}`" if data["maturity"] else ""
    lines: list[str] = [
        f"# Positioning Receipts Report — `{data['target']}`",
        "",
        f"**Positioning Readiness Gate:** `{gate}`  ",
        f"**Mode:** `{data['mode']}` | **Archetype:** `{data['archetype']}` | **Stage:** `{data['stage']}`{mat_str}  ",
        f"**Verdict:** {data['summary']}",
        "",
    ]

    if data["decisions"]:
        lines.extend(["## Key Positioning Decisions & Trade-Offs", ""])
        for d in data["decisions"]:
            lines.append(f"- {d}")
        lines.append("")

    lines.extend([
        "## Area Health (Non-Compensatory)",
        "",
        "| Area | Status | Notes |",
        "| --- | --- | --- |",
    ])
    for a in data["areas"]:
        lines.append(f"| {_esc_cell(a['name'])} | `{a['status']}` | {_esc_cell(a['note'])} |")

    if data["claims"]:
        lines.extend([
            "",
            "## Claim & Proof Ledger",
            "",
            "| ID | Verdict | Claim | Source / Date or Unlock Artifact |",
            "| --- | --- | --- | --- |",
        ])
        for c in data["claims"]:
            lines.append(f"| {c['id']} | `{c['verdict']}` | {_esc_cell(c['claim'])} | {_esc_cell(c['source'])} |")

    sev_rank = {"blocker": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
    sorted_findings = sorted(data["findings"], key=lambda x: (sev_rank.get(x["severity"], 9), x["id"]))
    lines.extend(["", "## Findings", ""])
    if not sorted_findings:
        lines.append("✓ Pass — zero defects reported in scope.")
    else:
        for f in sorted_findings:
            lines.append(f"### [{f['severity'].upper()}] {f['id']} — `{f['location']}` (`{f['provenance']}`)")
            lines.append(f"- **Issue:** {f['message']}")
            lines.append(f"- **Receipt:** {f['receipt']}")
            if f["fix"]:
                lines.append(f"- **Fix:** {f['fix']}")
            if f["verify"]:
                lines.append(f"- **Verify:** `{f['verify']}`")
            lines.append("")

    lines.extend(["## Coverage & Not Checked / Fallbacks", ""])
    for cov in data["coverage"]:
        extra = f" — *Limits:* {cov[2]}" if len(cov) > 2 and cov[2] else ""
        lines.append(f"- **Checked ({cov[0]}):** {cov[1]}{extra}")
    if data["gaps"]:
        for g in data["gaps"]:
            lines.append(f"- **Not Checked / Fallback ({g[0]}):** {g[1]}")
    else:
        lines.append("- **Not Checked:** None logged.")

    out_path = audit_dir / "REPORT.md"
    out_path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
    return out_path


_SEV_WEIGHT = {"blocker": 100, "high": 20, "medium": 5, "low": 2, "info": 1}


def _issue_key(item: dict[str, Any]) -> tuple[str, str, str, str, str]:
    sig = re.sub(r"\s+", " ", str(item.get("match") or item.get("message") or "")).strip().lower()[:80]
    return (
        str(item.get("severity", "info")).lower(),
        str(item.get("code", "")),
        str(item.get("file") or item.get("target") or item.get("location") or ""),
        str(item.get("line") or ""),
        sig,
    )


def diff_snapshots(before_path: Path, after_path: Path) -> dict[str, Any]:
    """Compare two JSON audit snapshots (scan/inspect/aso/voc) to prove fix progress."""
    before = json.loads(before_path.read_text(encoding="utf-8"))
    after = json.loads(after_path.read_text(encoding="utf-8"))

    b_issues = before.get("issues", []) if isinstance(before, dict) else []
    a_issues = after.get("issues", []) if isinstance(after, dict) else []

    b_counts: dict[tuple[str, str, str, str, str], int] = {}
    for item in b_issues:
        k = _issue_key(item)
        b_counts[k] = b_counts.get(k, 0) + 1

    a_counts: dict[tuple[str, str, str, str, str], int] = {}
    for item in a_issues:
        k = _issue_key(item)
        a_counts[k] = a_counts.get(k, 0) + 1

    resolved: list[dict[str, Any]] = []
    introduced: list[dict[str, Any]] = []
    persisting: list[dict[str, Any]] = []

    all_keys = sorted(set(b_counts) | set(a_counts))
    for k in all_keys:
        bc, ac = b_counts.get(k, 0), a_counts.get(k, 0)
        entry: dict[str, Any] = {"severity": k[0], "code": k[1], "location": k[2]}
        if k[3]:
            entry["line"] = int(k[3]) if k[3].isdigit() else k[3]
        if bc > ac:
            resolved.append({**entry, "delta": bc - ac})
        if ac > bc:
            introduced.append({**entry, "delta": ac - bc})
        if min(bc, ac) > 0:
            persisting.append({**entry, "count": min(bc, ac)})

    def _sev_summary(items: list[dict[str, Any]]) -> dict[str, int]:
        out = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
        for it in items:
            s = str(it.get("severity", "info")).lower()
            out[s] = out.get(s, 0) + 1
        return out

    b_sev = _sev_summary(b_issues)
    a_sev = _sev_summary(a_issues)
    b_weight = sum(_SEV_WEIGHT.get(k, 1) * v for k, v in b_sev.items())
    a_weight = sum(_SEV_WEIGHT.get(k, 1) * v for k, v in a_sev.items())

    # Compare line-independent signatures to distinguish real newly introduced critical defects from line-number shifts
    b_sig_counts: dict[tuple[str, str, str, str], int] = {}
    for item in b_issues:
        k = _issue_key(item)
        sk = (k[0], k[1], k[2], k[4])
        b_sig_counts[sk] = b_sig_counts.get(sk, 0) + 1
    a_sig_counts: dict[tuple[str, str, str, str], int] = {}
    for item in a_issues:
        k = _issue_key(item)
        sk = (k[0], k[1], k[2], k[4])
        a_sig_counts[sk] = a_sig_counts.get(sk, 0) + 1

    net_new_critical = any(
        sk[0] in ("blocker", "high") and a_sig_counts.get(sk, 0) > b_sig_counts.get(sk, 0)
        for sk in a_sig_counts
    )
    net_resolved = any(b_sig_counts.get(sk, 0) > a_sig_counts.get(sk, 0) for sk in b_sig_counts)
    net_introduced = any(a_sig_counts.get(sk, 0) > b_sig_counts.get(sk, 0) for sk in a_sig_counts)

    if net_new_critical or a_weight > b_weight:
        status = "REGRESSED"
    elif a_weight < b_weight or (net_resolved and not net_introduced):
        status = "IMPROVED"
    elif net_introduced and not net_resolved:
        status = "REGRESSED"
    else:
        status = "UNCHANGED"

    return {
        "before": str(before_path),
        "after": str(after_path),
        "before_counts": b_sev,
        "after_counts": a_sev,
        "resolved": resolved,
        "introduced": introduced,
        "persisting": persisting,
        "status": status,
    }
