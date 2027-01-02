"""Git documentation-drift checker, receipt-ledger validator, and report renderer.

Zero external dependencies (Python 3 stdlib only).
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Git documentation drift checker (shallow-clone, rename & dirty-tree aware)
# ---------------------------------------------------------------------------

def _git(repo_dir: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(repo_dir),
        capture_output=True,
        text=True,
        check=False,
    )


def check_doc_drift(doc_path: Path, code_paths: list[Path]) -> dict[str, Any]:
    """Compare latest git commits & working-tree state of doc vs. code files.

    Never reports 'CURRENT' when shallow history, untracked files, uncommitted
    working-tree edits, outside-repo paths, or divergent ancestry make ordering
    indeterminable or stale.
    """
    doc_abs = doc_path.resolve()
    if not doc_abs.is_file():
        return {"status": "UNKNOWN", "reason": f"Doc file not found: {doc_path}", "doc": str(doc_path), "code": []}

    repo_probe = _git(doc_abs.parent, "rev-parse", "--show-toplevel")
    if repo_probe.returncode != 0:
        return {"status": "UNKNOWN", "reason": "Not inside a git repository", "doc": str(doc_path), "code": []}

    repo_root = Path(repo_probe.stdout.strip()).resolve()
    shallow_probe = _git(repo_root, "rev-parse", "--is-shallow-repository")
    is_shallow = shallow_probe.stdout.strip() == "true"

    def rel_path(p: Path) -> tuple[str, str]:
        try:
            return str(p.resolve().relative_to(repo_root)), ""
        except ValueError:
            return "", "Path is outside git repository"

    def latest_commit(p: Path) -> tuple[str, str]:
        rel, err = rel_path(p)
        if err:
            return "", err
        args = ["log", "-n", "1"]
        if p.resolve().is_file():
            args.append("--follow")
        args.extend(["--format=%H", "--", rel])
        r = _git(repo_root, *args)
        if r.returncode != 0 or not r.stdout.strip():
            return "", "No committed git history"
        return r.stdout.strip(), ""

    def is_dirty(p: Path) -> bool:
        rel, err = rel_path(p)
        if err:
            return False
        r = _git(repo_root, "status", "--porcelain", "--", rel)
        return r.returncode == 0 and bool(r.stdout.strip())

    doc_hash, doc_err = latest_commit(doc_abs)
    doc_dirty = is_dirty(doc_abs)
    if not doc_hash:
        return {
            "status": "UNKNOWN",
            "reason": f"Doc file unavailable in git: {doc_err}",
            "is_shallow": is_shallow,
            "doc": str(doc_path),
            "doc_dirty": doc_dirty,
            "code": [],
        }

    shallow_file_probe = _git(repo_root, "rev-parse", "--git-path", "shallow")
    shallow_boundaries: set[str] = set()
    if shallow_file_probe.returncode == 0:
        sf = Path(shallow_file_probe.stdout.strip())
        if not sf.is_absolute():
            sf = repo_root / sf
        if sf.exists():
            shallow_boundaries = set(line.strip() for line in sf.read_text(encoding="utf-8", errors="replace").splitlines() if line.strip())

    code_results: list[dict[str, Any]] = []
    overall = "CURRENT"
    for cp in code_paths:
        c_abs = cp.resolve()
        if not c_abs.exists():
            code_results.append({"path": str(cp), "status": "UNKNOWN", "dirty": False, "reason": "File not found"})
            if overall == "CURRENT":
                overall = "UNKNOWN"
            continue
        c_dirty = is_dirty(c_abs)
        c_hash, c_err = latest_commit(c_abs)
        if not c_hash:
            code_results.append({"path": str(cp), "status": "UNKNOWN", "dirty": c_dirty, "reason": c_err})
            if overall == "CURRENT":
                overall = "UNKNOWN"
            continue

        # Check uncommitted working-tree changes BEFORE comparing committed hashes
        if c_dirty and not doc_dirty:
            code_results.append({
                "path": str(cp),
                "status": "STALE",
                "commit": c_hash[:12],
                "dirty": True,
                "reason": "Code has uncommitted working-tree edits newer than committed doc",
            })
            overall = "STALE"
            continue
        if doc_dirty:
            reason = (
                "Both doc and code have uncommitted working-tree edits; ordering indeterminable"
                if c_dirty
                else "Doc has uncommitted working-tree edits; commit or verify manually before marking CURRENT"
            )
            code_results.append({"path": str(cp), "status": "UNKNOWN", "commit": c_hash[:12], "dirty": c_dirty, "reason": reason})
            if overall == "CURRENT":
                overall = "UNKNOWN"
            continue

        # Check shallow boundary BEFORE c_hash == doc_hash (depth=1 clones return the same graft commit for both)
        if doc_hash in shallow_boundaries or c_hash in shallow_boundaries:
            code_results.append({
                "path": str(cp),
                "status": "UNKNOWN",
                "commit": c_hash[:12],
                "dirty": False,
                "reason": "Shallow clone boundary reached; order indeterminable",
            })
            if overall == "CURRENT":
                overall = "UNKNOWN"
            continue
        if c_hash == doc_hash:
            code_results.append({"path": str(cp), "status": "CURRENT", "commit": c_hash[:12], "dirty": False, "reason": "Updated in same commit"})
            continue

        code_older = _git(repo_root, "merge-base", "--is-ancestor", c_hash, doc_hash).returncode == 0
        doc_older = _git(repo_root, "merge-base", "--is-ancestor", doc_hash, c_hash).returncode == 0
        if doc_older and not code_older:
            code_results.append({
                "path": str(cp),
                "status": "STALE",
                "commit": c_hash[:12],
                "dirty": False,
                "reason": "Code changed after doc's latest commit",
            })
            overall = "STALE"
        elif code_older and not doc_older:
            code_results.append({
                "path": str(cp),
                "status": "CURRENT",
                "commit": c_hash[:12],
                "dirty": False,
                "reason": "Doc updated after code's latest commit",
            })
        else:
            code_results.append({
                "path": str(cp),
                "status": "UNKNOWN",
                "commit": c_hash[:12],
                "dirty": False,
                "reason": "Divergent branch ancestry; order indeterminable",
            })
            if overall == "CURRENT":
                overall = "UNKNOWN"

    return {
        "status": overall,
        "is_shallow": is_shallow,
        "doc": str(doc_path),
        "doc_commit": doc_hash[:12],
        "doc_dirty": doc_dirty,
        "code": code_results,
    }


# ---------------------------------------------------------------------------
# Receipt Ledger validator & categorical Publish Readiness Gate renderer
# ---------------------------------------------------------------------------

VALID_MODES = {"draft", "edit", "review", "cowrite", "repurpose", "voice"}
VALID_SURFACES = {
    "hero", "copy", "script", "b2c", "ad", "exec", "crisis", "pr",
    "blog", "docs", "ux", "email", "social", "academic", "grant", "fiction", "general",
}
VALID_SEVERITIES = {"blocker", "high", "medium", "low", "info"}
VALID_PROVENANCES = {"SCRIPT", "FIDELITY", "DRIFT", "CODE", "SOURCE", "COLD_READER", "INFERRED"}
VALID_RATINGS = {"EXCEEDS", "MEETS", "PARTLY_MEETS", "DOES_NOT_MEET", "NOT_ASSESSED"}
VALID_CLAIM_CLASSES = {"MEASURED", "SHOWN", "SOURCED", "OPINION", "UNVERIFIED"}

# Supports paths with spaces before `: ` (e.g. `docs/my project/README.md:10: message`)
FINDING_RE = re.compile(r"^FINDING\s+([A-Z0-9_-]+)\s+(\w+)\s+(\w+)\s+(.+?):\s+(.+)$")
RECEIPT_RE = re.compile(r"^RECEIPT\s+([A-Z0-9_-]+):\s+(.+)$")
FIX_RE = re.compile(r"^FIX\s+([A-Z0-9_-]+):\s+(.+)$")
VERIFY_RE = re.compile(r"^VERIFY\s+([A-Z0-9_-]+):\s+(.+)$")
DIM_RE = re.compile(r"^DIMENSION\s+([^|]+)\|\s*([A-Z_]+)\s*\|\s*(.+)$")
CLAIM_RE = re.compile(r"^CLAIM\s+([A-Z0-9_-]+)\s+([A-Z]+)\s*\|\s*([^|]+)\|\s*(.+)$")


def _cites_id(note: str, finding_id: str) -> bool:
    return bool(re.search(rf"(?<![A-Za-z0-9_-]){re.escape(finding_id)}(?![A-Za-z0-9_-])", note))


def _esc_cell(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")


def _code_span(text: str) -> str:
    """Wrap text safely in inline Markdown backticks per CommonMark §6.1."""
    runs = [len(m.group(0)) for m in re.finditer(r"`+", text)]
    if not runs:
        return f"`{text}`"
    fence = "`" * (max(runs) + 1)
    pad = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{fence}{pad}{text}{pad}{fence}"


def parse_ledger(ledger_path: Path) -> tuple[dict[str, Any], list[str]]:
    """Parse and validate <audit-dir>/ledger.txt."""
    errors: list[str] = []
    if not ledger_path.exists():
        return {}, [f"MISSING LEDGER: {ledger_path}"]

    data: dict[str, Any] = {
        "mode": "",
        "surface": "",
        "target": "",
        "summary": "",
        "job_map": [],
        "claims": [],
        "coverage": [],
        "gaps": [],
        "dimensions": [],
        "findings": [],
    }
    findings_by_id: dict[str, dict[str, Any]] = {}
    claim_ids: set[str] = set()
    dim_names: set[str] = set()
    seen_headers: set[str] = set()

    for ln, raw in enumerate(ledger_path.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line == "MODE" or line.startswith("MODE "):
            val = line[5:].strip().lower()
            if "mode" in seen_headers:
                errors.append(f"L{ln}: DUPLICATE MODE")
            seen_headers.add("mode")
            if val not in VALID_MODES:
                errors.append(f"L{ln}: BAD MODE '{val}' (valid: {sorted(VALID_MODES)})")
            data["mode"] = val
        elif line == "SURFACE" or line.startswith("SURFACE "):
            val = line[8:].strip().lower()
            if "surface" in seen_headers:
                errors.append(f"L{ln}: DUPLICATE SURFACE")
            seen_headers.add("surface")
            if val not in VALID_SURFACES:
                errors.append(f"L{ln}: BAD SURFACE '{val}' (valid: {sorted(VALID_SURFACES)})")
            data["surface"] = val
        elif line == "TARGET" or line.startswith("TARGET "):
            val = line[7:].strip()
            if "target" in seen_headers:
                errors.append(f"L{ln}: DUPLICATE TARGET")
            seen_headers.add("target")
            if not val:
                errors.append(f"L{ln}: EMPTY TARGET")
            data["target"] = val
        elif line == "SUMMARY" or line.startswith("SUMMARY "):
            val = line[8:].strip()
            if "summary" in seen_headers:
                errors.append(f"L{ln}: DUPLICATE SUMMARY")
            seen_headers.add("summary")
            if not val:
                errors.append(f"L{ln}: EMPTY SUMMARY")
            data["summary"] = val
        elif line.startswith("JOB "):
            val = line[4:].strip()
            if val:
                data["job_map"].append(val)
        elif line.startswith("CLAIM "):
            m = CLAIM_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD CLAIM syntax (expected: CLAIM <ID> <CLASS> | <claim> | <source/artifact>)")
            else:
                cid, cls, text, src = m.group(1), m.group(2), m.group(3).strip(), m.group(4).strip()
                if cls not in VALID_CLAIM_CLASSES:
                    errors.append(f"L{ln}: BAD CLAIM CLASS '{cls}' (valid: {sorted(VALID_CLAIM_CLASSES)})")
                if not text or not src:
                    errors.append(f"L{ln}: EMPTY CLAIM FIELD on {cid}")
                if cid in claim_ids:
                    errors.append(f"L{ln}: DUPLICATE CLAIM ID {cid}")
                else:
                    claim_ids.add(cid)
                    data["claims"].append({"id": cid, "class": cls, "claim": text, "source": src})
        elif line.startswith("COVERAGE "):
            parts = [p.strip() for p in line[9:].split("|")]
            if len(parts) < 2 or not parts[0] or not parts[1]:
                errors.append(f"L{ln}: BAD COVERAGE syntax (expected: COVERAGE <area> | <checked> | <limits>)")
            else:
                data["coverage"].append(parts)
        elif line.startswith("GAP "):
            parts = [p.strip() for p in line[4:].split("|")]
            if len(parts) < 2 or not parts[0] or not parts[1]:
                errors.append(f"L{ln}: BAD GAP syntax (expected: GAP <area> | <what was not checked>)")
            else:
                data["gaps"].append(parts)
        elif line.startswith("DIMENSION "):
            m = DIM_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD DIMENSION syntax (expected: DIMENSION <name> | <RATING> | <note>)")
            else:
                dname, rating, note = m.group(1).strip(), m.group(2).strip(), m.group(3).strip()
                if not dname or not note:
                    errors.append(f"L{ln}: EMPTY DIMENSION FIELD")
                if rating not in VALID_RATINGS:
                    errors.append(f"L{ln}: BAD RATING '{rating}' (valid: {sorted(VALID_RATINGS)})")
                key = dname.lower()
                if key in dim_names:
                    errors.append(f"L{ln}: DUPLICATE DIMENSION '{dname}'")
                else:
                    dim_names.add(key)
                    data["dimensions"].append({"name": dname, "rating": rating, "note": note})
        elif line.startswith("FINDING "):
            m = FINDING_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD FINDING syntax (expected: FINDING <ID> <sev> <PROV> <loc>: <msg>)")
            else:
                fid, sev, prov, loc, msg = m.group(1), m.group(2).lower(), m.group(3).upper(), m.group(4).strip(), m.group(5).strip()
                if fid in findings_by_id:
                    errors.append(f"L{ln}: DUPLICATE FINDING ID {fid}")
                    continue
                if sev not in VALID_SEVERITIES:
                    errors.append(f"L{ln}: BAD SEVERITY '{sev}' on {fid}")
                if prov not in VALID_PROVENANCES:
                    errors.append(f"L{ln}: BAD PROVENANCE '{prov}' on {fid}")
                if sev == "blocker" and prov == "INFERRED":
                    errors.append(f"L{ln}: BLOCKER UNPROVEN {fid} (blockers cannot use INFERRED provenance)")
                rec = {"id": fid, "severity": sev, "provenance": prov, "location": loc, "message": msg, "receipt": "", "fix": "", "verify": ""}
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
                findings_by_id[m.group(1)]["receipt"] = m.group(2).strip()
        elif line.startswith("FIX "):
            m = FIX_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD FIX syntax")
            elif m.group(1) not in findings_by_id:
                errors.append(f"L{ln}: ORPHAN FIX {m.group(1)}")
            elif findings_by_id[m.group(1)]["fix"]:
                errors.append(f"L{ln}: DUPLICATE FIX {m.group(1)}")
            else:
                findings_by_id[m.group(1)]["fix"] = m.group(2).strip()
        elif line.startswith("VERIFY "):
            m = VERIFY_RE.match(line)
            if not m:
                errors.append(f"L{ln}: BAD VERIFY syntax")
            elif m.group(1) not in findings_by_id:
                errors.append(f"L{ln}: ORPHAN VERIFY {m.group(1)}")
            elif findings_by_id[m.group(1)]["verify"]:
                errors.append(f"L{ln}: DUPLICATE VERIFY {m.group(1)}")
            else:
                findings_by_id[m.group(1)]["verify"] = m.group(2).strip()
        else:
            errors.append(f"L{ln}: UNKNOWN LINE PREFIX: {line[:40]}")

    for key in ("mode", "surface", "target", "summary"):
        if not data[key]:
            errors.append(f"NO {key.upper()}")
    if not data["coverage"]:
        errors.append("NO COVERAGE")
    if not data["dimensions"]:
        errors.append("NO DIMENSION")
    elif all(d["rating"] == "NOT_ASSESSED" for d in data["dimensions"]):
        errors.append("NO ASSESSED DIMENSION: at least one DIMENSION must be assessed (not all NOT_ASSESSED)")

    blocker_ids = []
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

    # Non-compensatory gate consistency with exact token-boundary ID matching
    failing_dims = [d for d in data["dimensions"] if d["rating"] == "DOES_NOT_MEET"]
    if blocker_ids and not failing_dims:
        errors.append(f"GATE MISMATCH: blocker(s) {blocker_ids} exist, but no DIMENSION is rated DOES_NOT_MEET")
    for bid in blocker_ids:
        if failing_dims and not any(_cites_id(d["note"], bid) for d in failing_dims):
            errors.append(f"UNCITED BLOCKER: blocker {bid} is not cited by any DOES_NOT_MEET DIMENSION")
    for d in data["dimensions"]:
        if d["rating"] != "DOES_NOT_MEET":
            cited_blockers = [bid for bid in blocker_ids if _cites_id(d["note"], bid)]
            if cited_blockers:
                errors.append(
                    f"NON-FAILING DIMENSION CITES BLOCKER: '{d['name']}' rated {d['rating']} cites {cited_blockers}"
                )

    # Prevent silently shipping UNVERIFIED claims on a READY gate without a citing FINDING or GAP
    if not blocker_ids and not failing_dims:
        finding_blobs = " ".join(f"{f['message']} {f['receipt']}" for f in data["findings"])
        gap_blobs = " ".join(" ".join(g) for g in data["gaps"])
        for c in data["claims"]:
            if c["class"] == "UNVERIFIED":
                cited = _cites_id(finding_blobs, c["id"]) or _cites_id(gap_blobs, c["id"])
                if not cited:
                    errors.append(
                        f"UNRESOLVED UNVERIFIED CLAIM: {c['id']} cannot ship on a READY gate without a citing FINDING or GAP"
                    )

    return data, errors


def check_ledger(audit_dir: Path) -> tuple[bool, list[str]]:
    _, errors = parse_ledger(audit_dir / "ledger.txt")
    return len(errors) == 0, errors


def render_report(audit_dir: Path) -> Path:
    data, errors = parse_ledger(audit_dir / "ledger.txt")
    if errors:
        raise ValueError("Cannot render report — ledger.txt failed check:\n" + "\n".join(errors))

    blockers = [f for f in data["findings"] if f["severity"] == "blocker"]
    failing_dims = [d for d in data["dimensions"] if d["rating"] == "DOES_NOT_MEET"]
    gate = "BLOCKED" if (blockers or failing_dims) else "READY"

    lines: list[str] = [
        f"# Writing Receipts Report — {_code_span(data['target'])}",
        "",
        f"**Publish Readiness Gate:** `{gate}`  ",
        f"**Mode:** `{data['mode']}` | **Surface:** `{data['surface']}`  ",
        f"**Verdict:** {data['summary']}",
        "",
    ]

    if data["job_map"]:
        lines.extend(["## Single-Page Job Map", ""])
        for item in data["job_map"]:
            lines.append(f"- {item}")
        lines.append("")

    lines.extend([
        "## Categorical Scorecard (Non-Compensatory)",
        "",
        "| Dimension | Rating | Notes |",
        "| --- | --- | --- |",
    ])
    for d in data["dimensions"]:
        lines.append(f"| {_esc_cell(d['name'])} | `{d['rating']}` | {_esc_cell(d['note'])} |")

    if data["claims"]:
        lines.extend(["", "## Claim & Evidence Ledger", "", "| ID | Class | Claim | Source / Verification |", "| --- | --- | --- | --- |"])
        for c in data["claims"]:
            lines.append(f"| {c['id']} | `{c['class']}` | {_esc_cell(c['claim'])} | {_esc_cell(c['source'])} |")

    sev_rank = {"blocker": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
    sorted_findings = sorted(data["findings"], key=lambda x: (sev_rank.get(x["severity"], 9), x["id"]))
    lines.extend(["", "## Findings", ""])
    if not sorted_findings:
        lines.append("✓ Pass — zero defects reported in scope.")
    else:
        for f in sorted_findings:
            lines.append(f"### [{f['severity'].upper()}] {f['id']} — {_code_span(f['location'])} (`{f['provenance']}`)")
            lines.append(f"- **Issue:** {f['message']}")
            lines.append(f"- **Receipt:** {f['receipt']}")
            if f["fix"]:
                lines.append(f"- **Fix:** {f['fix']}")
            if f["verify"]:
                lines.append(f"- **Verify:** {_code_span(f['verify'])}")
            lines.append("")

    lines.extend(["## Coverage & Fallbacks / Not Checked", ""])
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
